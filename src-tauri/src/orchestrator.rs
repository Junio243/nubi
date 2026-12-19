// Copyright 2026 Nubi Contributors
// SPDX-License-Identifier: Apache-2.0

use crate::models::*;
use crate::providers::{execute_provider_turn, ChatTurn};
use crate::security::{generate_remote_token, CredentialVault};
use crate::storage::Database;
use crate::system_tools::{run_plugin_hooks, run_workspace_terminal};
use crate::workspace::WorkspaceManager;
use serde::Deserialize;
use serde_json::{json, Value};
use std::future::Future;
use std::path::{Path, PathBuf};
use std::pin::Pin;
use std::sync::atomic::{AtomicUsize, Ordering};
use std::sync::Arc;
use tokio::sync::{broadcast, RwLock};
use tokio::task::JoinSet;
use uuid::Uuid;

#[derive(Clone)]
pub struct NubiCore {
    pub app_data_dir: PathBuf,
    pub db: Arc<Database>,
    pub vault: Arc<CredentialVault>,
    pub workspaces: WorkspaceManager,
    pub event_tx: broadcast::Sender<Value>,
    pub remote_clients: Arc<AtomicUsize>,
    pub remote_config: Arc<RwLock<RemoteGatewayState>>,
}

#[derive(Debug, Clone)]
pub struct RemoteGatewayState {
    pub enabled: bool,
    pub bind_host: String,
    pub port: u16,
    pub token: String,
}

#[derive(Debug, Deserialize)]
struct AgentActionDirective {
    action: String,
    #[serde(default)]
    target_agent: Option<String>,
    #[serde(default)]
    title: Option<String>,
    #[serde(default)]
    instructions: Option<String>,
    #[serde(default)]
    path: Option<String>,
    #[serde(default)]
    content: Option<String>,
    #[serde(default)]
    command: Option<String>,
    #[serde(default)]
    category: Option<String>,
}

impl NubiCore {
    pub fn initialize(app_data_dir: PathBuf) -> NubiResult<Self> {
        std::fs::create_dir_all(&app_data_dir)?;
        let workspaces = WorkspaceManager::new(&app_data_dir)?;
        let db = Arc::new(Database::open(&app_data_dir.join("nubi.sqlite"), &workspaces)?);
        let vault = Arc::new(CredentialVault::new(&app_data_dir)?);

        // Initialize or load persistent remote access token in secure vault
        let token = match vault.get_secret("remote:gateway_token")? {
            Some(existing) if !existing.is_empty() => existing,
            _ => {
                let fresh = generate_remote_token();
                vault.set_secret("remote:gateway_token", &fresh)?;
                fresh
            }
        };

        let port: u16 = db
            .get_setting("remote_port")?
            .and_then(|p| p.parse().ok())
            .unwrap_or(1425);
        let bind_host = db
            .get_setting("remote_bind_host")?
            .unwrap_or_else(|| "127.0.0.1".to_string());
        let enabled = db
            .get_setting("remote_enabled")?
            .map(|v| v == "true")
            .unwrap_or(true);

        let (event_tx, _) = broadcast::channel(256);

        Ok(Self {
            app_data_dir,
            db,
            vault,
            workspaces,
            event_tx,
            remote_clients: Arc::new(AtomicUsize::new(0)),
            remote_config: Arc::new(RwLock::new(RemoteGatewayState {
                enabled,
                bind_host,
                port,
                token,
            })),
        })
    }

    pub fn emit_event(&self, topic: &str, payload: Value) {
        let _ = self.event_tx.send(json!({
            "topic": topic,
            "payload": payload,
        }));
    }

    /// Sends a user message into a 1:1 or group room, resolves @mentions or multi-agent collaboration,
    /// injects persistent FTS5 contextual memories + installed skills, executes agent turns (in parallel
    /// when multiple teammates are addressed), and handles autonomous agent-to-agent delegation & tools.
    pub async fn send_room_message(
        &self,
        room_id: &str,
        content: &str,
    ) -> NubiResult<Vec<RoomMessage>> {
        if content.trim().is_empty() {
            return Err(NubiError::Validation("Message cannot be empty".into()));
        }

        let room = self.db.get_room(room_id)?;
        let user_msg = self.db.append_message(
            room_id,
            "user",
            None,
            "You",
            content.trim(),
            "{}",
            0,
            0,
        )?;
        self.emit_event("room.message", serde_json::to_value(&user_msg)?);

        let all_agents = self.db.list_agents()?;
        let room_agents: Vec<AgentProfile> = all_agents
            .iter()
            .filter(|a| room.agent_ids.contains(&a.id))
            .cloned()
            .collect();

        if room_agents.is_empty() {
            return Ok(vec![user_msg]);
        }

        // Determine target agents:
        // 1. Explicit `@AgentName` mentions in message (supports multiple parallel mentions!)
        // 2. `@team` / `@all` / `@equipe` broadcasts to all agents in the room concurrently
        // 3. Default to the room's primary lead/first agent
        let lower = content.to_lowercase();
        let broadcast_all =
            lower.contains("@team") || lower.contains("@all") || lower.contains("@equipe");

        let mut responders: Vec<AgentProfile> = if broadcast_all {
            room_agents.clone()
        } else {
            room_agents
                .iter()
                .filter(|a| {
                    let mention = format!("@{}", a.name.to_lowercase());
                    lower.contains(&mention)
                })
                .cloned()
                .collect()
        };

        if responders.is_empty() {
            responders.push(room_agents[0].clone());
        }

        // Execute responding agents concurrently via JoinSet
        let mut join_set = JoinSet::new();
        for agent in responders {
            let core = self.clone();
            let r_id = room_id.to_string();
            let user_text = content.trim().to_string();
            let teammates = room_agents.clone();
            join_set.spawn(async move {
                core.run_single_agent_in_room(&r_id, &agent, &teammates, &user_text, 0)
                    .await
            });
        }

        let mut produced = vec![user_msg];
        while let Some(joined) = join_set.join_next().await {
            if let Ok(Ok(mut msgs)) = joined {
                produced.append(&mut msgs);
            }
        }

        // Fire `on_message` plugin hooks asynchronously
        let plugins = self.db.list_plugins().unwrap_or_default();
        if !plugins.is_empty() {
            let ws = self.workspaces.clone();
            let hook_payload = json!({
                "roomId": room_id,
                "userMessage": content,
                "responsesCount": produced.len().saturating_sub(1)
            });
            tokio::spawn(async move {
                let _ = run_plugin_hooks(&plugins, "on_message", &hook_payload, &ws).await;
            });
        }

        Ok(produced)
    }

    fn build_agent_system_prompt(
        &self,
        agent: &AgentProfile,
        teammates: &[AgentProfile],
        user_query: &str,
    ) -> String {
        let memories = self
            .db
            .query_memories(Some(&agent.id), Some(user_query), 6)
            .unwrap_or_default();
        let skills: Vec<SkillEntry> = self
            .db
            .list_skills()
            .unwrap_or_default()
            .into_iter()
            .filter(|s| s.installed && s.enabled)
            .collect();

        let mut prompt = format!(
            "You are {}, role: {}.\nPersonality: {}\nIsolated Workspace: {}\nAutonomy Mode: {}\n",
            agent.name, agent.role, agent.personality, agent.workspace_path, agent.autonomy_level
        );

        if teammates.len() > 1 {
            let roster: Vec<String> = teammates
                .iter()
                .filter(|t| t.id != agent.id)
                .map(|t| format!("- {} ({})", t.name, t.role))
                .collect();
            prompt.push_str(&format!(
                "\nYour Nubi teammates in this room:\n{}\n",
                roster.join("\n")
            ));
        }

        if !memories.is_empty() {
            prompt.push_str("\nRelevant Persistent Contextual Memories:\n");
            for mem in memories {
                prompt.push_str(&format!("- [{}] {}\n", mem.category, mem.content));
            }
        }

        if !skills.is_empty() {
            prompt.push_str("\nInstalled Active Skills:\n");
            for sk in skills {
                prompt.push_str(&format!("- {}: {}\n", sk.name, sk.instructions));
            }
        }

        prompt.push_str(
            "\nOptional Autonomous Actions: When you need to persist an important memory, write a workspace file, run a workspace command, or delegate a subtask to a teammate, you may include fenced `nubi-action` JSON blocks:\n\
            ```nubi-action\n\
            {\"action\": \"remember_fact\", \"category\": \"decision\", \"content\": \"...\"}\n\
            ```\n\
            or `{\"action\": \"delegate_task\", \"target_agent\": \"Aurora\", \"title\": \"...\", \"instructions\": \"...\"}`\n\
            or `{\"action\": \"write_file\", \"path\": \"notes.md\", \"content\": \"...\"}`.\n",
        );
        prompt
    }

    fn run_single_agent_in_room<'a>(
        &'a self,
        room_id: &'a str,
        agent: &'a AgentProfile,
        teammates: &'a [AgentProfile],
        trigger_query: &'a str,
        delegation_depth: u8,
    ) -> Pin<Box<dyn Future<Output = NubiResult<Vec<RoomMessage>>> + Send + 'a>> {
        Box::pin(async move {
            let _ = self.db.set_agent_status(&agent.id, "thinking", "thinking");
            self.emit_event(
                "agent.status",
                json!({ "agentId": agent.id, "status": "thinking" }),
            );

            let history = self.db.list_messages(room_id)?;
            let sys_prompt = self.build_agent_system_prompt(agent, teammates, trigger_query);
            let mut turns = vec![ChatTurn {
                role: "system".into(),
                content: sys_prompt,
            }];

            // Include recent 14 room messages for multi-agent shared context
            let start_idx = history.len().saturating_sub(14);
            for m in &history[start_idx..] {
                let role = if m.sender_kind == "agent" && m.sender_id.as_deref() == Some(&agent.id) {
                    "assistant"
                } else {
                    "user"
                };
                let prefix = if m.sender_kind == "user" {
                    String::new()
                } else {
                    format!("[{}]: ", m.sender_name)
                };
                turns.push(ChatTurn {
                    role: role.into(),
                    content: format!("{prefix}{}", m.content),
                });
            }

            let provider = self
                .db
                .get_provider(&agent.provider_id, |k| self.vault.has_secret(k))?;
            let ws_path = PathBuf::from(&agent.workspace_path);

            let mut emitted_messages = Vec::new();

            match execute_provider_turn(&provider, &agent.model, &turns, &ws_path, &self.vault).await {
                Ok(out) => {
                    let _ = self.db.record_token_usage(
                        &provider.id,
                        &agent.model,
                        &agent.id,
                        &agent.name,
                        Some(room_id),
                        out.prompt_tokens,
                        out.completion_tokens,
                    );
                    let meta = json!({
                        "providerId": provider.id,
                        "model": agent.model,
                        "transport": out.transport_used
                    })
                    .to_string();

                    let msg = self.db.append_message(
                        room_id,
                        "agent",
                        Some(&agent.id),
                        &agent.name,
                        &out.content,
                        &meta,
                        out.prompt_tokens,
                        out.completion_tokens,
                    )?;
                    self.emit_event("room.message", serde_json::to_value(&msg)?);
                    emitted_messages.push(msg);

                    // Process any embedded `nubi-action` autonomous tool / delegation blocks
                    if delegation_depth < 2 {
                        let followups = self
                            .process_agent_directives(
                                room_id,
                                agent,
                                teammates,
                                &out.content,
                                delegation_depth,
                            )
                            .await;
                        emitted_messages.extend(followups);
                    }
                    let _ = self.db.set_agent_status(&agent.id, "idle", "happy");
                }
                Err(err) => {
                    // Real diagnostic report — never fake/mock an AI answer when unconfigured!
                    let diagnostic = format!(
                        "⚠️ **{}** could not reach provider **{}** (`{}`).\n\n**Reason:** {}\n\nConfigure your account, CLI login, or API key in **AI Providers**, or assign this agent to a running local runtime (Ollama / LM Studio).",
                        agent.name, provider.display_name, agent.model, err
                    );
                    let msg = self.db.append_message(
                        room_id,
                        "system",
                        Some(&agent.id),
                        &agent.name,
                        &diagnostic,
                        &json!({ "error": true, "providerId": provider.id }).to_string(),
                        0,
                        0,
                    )?;
                    self.emit_event("room.message", serde_json::to_value(&msg)?);
                    emitted_messages.push(msg);
                    let _ = self.db.set_agent_status(&agent.id, "idle", "alert");
                }
            }

            self.emit_event(
                "agent.status",
                json!({ "agentId": agent.id, "status": "idle" }),
            );
            Ok(emitted_messages)
        })
    }

    async fn process_agent_directives(
        &self,
        room_id: &str,
        agent: &AgentProfile,
        teammates: &[AgentProfile],
        text: &str,
        depth: u8,
    ) -> Vec<RoomMessage> {
        let mut results = Vec::new();
        let directives = parse_action_blocks(text);
        if directives.is_empty() {
            return results;
        }

        let mut delegated_tasks = Vec::new();
        let ws_root = Path::new(&agent.workspace_path);

        for dir in directives {
            match dir.action.as_str() {
                "remember_fact" => {
                    if let Some(content) = dir.content {
                        let cat = dir.category.unwrap_or_else(|| "fact".into());
                        let _ = self.db.store_memory(
                            Some(&agent.id),
                            &cat,
                            &content,
                            vec!["auto-memory".into()],
                            4,
                        );
                        let _ = self.db.record_audit(
                            &agent.name,
                            "memory.store",
                            &cat,
                            &content,
                            "info",
                        );
                    }
                }
                "write_file" => {
                    if let (Some(rel_path), Some(file_content)) = (dir.path, dir.content) {
                        if agent.autonomy_level == "supervised"
                            && !self.db.is_scope_approved_for_agent(
                                &agent.id,
                                "filesystem_write",
                                &rel_path,
                            )
                        {
                            let _ = self.db.create_permission_request(
                                &agent.id,
                                &agent.name,
                                "filesystem_write",
                                &rel_path,
                                "Agent requested writing file in supervised mode",
                            );
                        } else if let Ok(written) =
                            self.workspaces.write_text_file(ws_root, &rel_path, &file_content)
                        {
                            let _ = self.db.record_audit(
                                &agent.name,
                                "workspace.write_file",
                                &rel_path,
                                &written,
                                "info",
                            );
                        }
                    }
                }
                "run_command" => {
                    if let Some(cmd) = dir.command {
                        if agent.autonomy_level != "autonomous"
                            && !self.db.is_scope_approved_for_agent(
                                &agent.id,
                                "terminal_exec",
                                &cmd,
                            )
                        {
                            let _ = self.db.create_permission_request(
                                &agent.id,
                                &agent.name,
                                "terminal_exec",
                                &cmd,
                                "Agent requested shell command execution",
                            );
                        } else if let Ok(exec) = run_workspace_terminal(ws_root, &cmd).await {
                            let _ = self.db.record_audit(
                                &agent.name,
                                "terminal.exec",
                                &cmd,
                                &format!("Exit {}", exec.exit_code),
                                "info",
                            );
                        }
                    }
                }
                "delegate_task" => {
                    if let (Some(target_name), Some(instructions)) =
                        (dir.target_agent, dir.instructions)
                    {
                        if let Some(target) = teammates
                            .iter()
                            .find(|t| t.name.eq_ignore_ascii_case(target_name.trim()))
                        {
                            let title = dir
                                .title
                                .unwrap_or_else(|| format!("Delegated from {}", agent.name));
                            delegated_tasks.push((target.clone(), title, instructions));
                        }
                    }
                }
                _ => {}
            }
        }

        // Run all delegated subtasks concurrently!
        if !delegated_tasks.is_empty() {
            let group_id = format!("pg-{}", &Uuid::new_v4().to_string()[..6]);
            let mut join_set = JoinSet::new();
            for (target_agent, title, instructions) in delegated_tasks {
                let task_rec = self
                    .db
                    .create_task(
                        None,
                        Some(room_id),
                        &target_agent.id,
                        &target_agent.name,
                        &title,
                        &instructions,
                        Some(&group_id),
                    )
                    .ok();
                let core = self.clone();
                let r_id = room_id.to_string();
                let team = teammates.to_vec();
                let from_name = agent.name.clone();
                join_set.spawn(async move {
                    if let Some(ref t) = task_rec {
                        let _ = core.db.update_task_state(&t.id, "running", None);
                    }
                    let delegation_prompt = format!(
                        "Teammate {} delegated task '{}' to you:\n{}",
                        from_name, title, instructions
                    );
                    let res = core
                        .run_single_agent_in_room(
                            &r_id,
                            &target_agent,
                            &team,
                            &delegation_prompt,
                            depth + 1,
                        )
                        .await;
                    if let Some(ref t) = task_rec {
                        match &res {
                            Ok(msgs) => {
                                let combined = msgs
                                    .iter()
                                    .map(|m| m.content.as_str())
                                    .collect::<Vec<_>>()
                                    .join("\n");
                                let _ =
                                    core.db.update_task_state(&t.id, "completed", Some(&combined));
                            }
                            Err(e) => {
                                let _ = core
                                    .db
                                    .update_task_state(&t.id, "failed", Some(&e.to_string()));
                            }
                        }
                    }
                    res
                });
            }

            while let Some(joined) = join_set.join_next().await {
                if let Ok(Ok(mut sub_msgs)) = joined {
                    results.append(&mut sub_msgs);
                }
            }
        }

        results
    }

    /// Executes a batch of tasks across multiple agents in true parallel (`tokio::task::JoinSet`).
    pub async fn dispatch_parallel_tasks(
        &self,
        room_id: Option<String>,
        items: Vec<ParallelTaskItemInput>,
    ) -> NubiResult<Vec<AgentTask>> {
        if items.is_empty() {
            return Err(NubiError::Validation("At least one task is required".into()));
        }

        let group_id = format!("parallel-{}", &Uuid::new_v4().to_string()[..8]);
        let mut created_ids = Vec::with_capacity(items.len());
        let mut join_set = JoinSet::new();

        for item in items {
            let agent = self.db.get_agent(&item.agent_id)?;
            let task = self.db.create_task(
                None,
                room_id.as_deref(),
                &agent.id,
                &agent.name,
                &item.title,
                &item.instructions,
                Some(&group_id),
            )?;
            created_ids.push(task.id.clone());

            let core = self.clone();
            let r_opt = room_id.clone();
            join_set.spawn(async move {
                let _ = core.db.update_task_state(&task.id, "running", None);
                let _ = core.db.set_agent_status(&agent.id, "working", "working");
                core.emit_event(
                    "task.updated",
                    json!({ "taskId": task.id, "status": "running" }),
                );

                let provider = core
                    .db
                    .get_provider(&agent.provider_id, |k| core.vault.has_secret(k));
                match provider {
                    Ok(prov) => {
                        let sys = core.build_agent_system_prompt(&agent, &[], &task.instructions);
                        let turns = vec![
                            ChatTurn {
                                role: "system".into(),
                                content: sys,
                            },
                            ChatTurn {
                                role: "user".into(),
                                content: format!(
                                    "Task: {}\n\nInstructions:\n{}",
                                    task.title, task.instructions
                                ),
                            },
                        ];
                        let ws = PathBuf::from(&agent.workspace_path);
                        match execute_provider_turn(&prov, &agent.model, &turns, &ws, &core.vault)
                            .await
                        {
                            Ok(out) => {
                                let _ = core.db.record_token_usage(
                                    &prov.id,
                                    &agent.model,
                                    &agent.id,
                                    &agent.name,
                                    r_opt.as_deref(),
                                    out.prompt_tokens,
                                    out.completion_tokens,
                                );
                                let _ = core.db.update_task_state(
                                    &task.id,
                                    "completed",
                                    Some(&out.content),
                                );
                                if let Some(ref rid) = r_opt {
                                    let _ = core.db.append_message(
                                        rid,
                                        "agent",
                                        Some(&agent.id),
                                        &agent.name,
                                        &format!(
                                            "✅ **Parallel Task Completed — {}**\n\n{}",
                                            task.title, out.content
                                        ),
                                        "{}",
                                        out.prompt_tokens,
                                        out.completion_tokens,
                                    );
                                }
                            }
                            Err(e) => {
                                let err_msg = e.to_string();
                                let _ =
                                    core.db.update_task_state(&task.id, "failed", Some(&err_msg));
                            }
                        }
                    }
                    Err(e) => {
                        let _ =
                            core.db
                                .update_task_state(&task.id, "failed", Some(&e.to_string()));
                    }
                }
                let _ = core.db.set_agent_status(&agent.id, "idle", "happy");
                core.emit_event("task.updated", json!({ "taskId": task.id }));
            });
        }

        while join_set.join_next().await.is_some() {}

        let all = self.db.list_tasks()?;
        Ok(all
            .into_iter()
            .filter(|t| created_ids.contains(&t.id))
            .collect())
    }

    /// Starts the background proactive & cron task scheduler loop.
    pub fn spawn_scheduler_loop(&self) {
        let core = self.clone();
        tokio::spawn(async move {
            let mut ticker = tokio::time::interval(tokio::time::Duration::from_secs(20));
            loop {
                ticker.tick().await;
                let jobs = match core.db.list_schedules() {
                    Ok(j) => j,
                    Err(_) => continue,
                };
                let now = chrono::Utc::now();
                for job in jobs.into_iter().filter(|j| j.enabled) {
                    let due = match job.last_run_at.as_deref() {
                        None => false, // wait one full interval after creation unless triggered manually
                        Some(ts) => chrono::DateTime::parse_from_rfc3339(ts)
                            .map(|last| {
                                (now - last.with_timezone(&chrono::Utc)).num_seconds()
                                    >= job.interval_seconds
                            })
                            .unwrap_or(false),
                    };
                    if due {
                        let _ = core.run_scheduled_job_now(&job.id).await;
                    }
                }
            }
        });
    }

    pub async fn run_scheduled_job_now(&self, schedule_id: &str) -> NubiResult<String> {
        let job = self
            .db
            .list_schedules()?
            .into_iter()
            .find(|s| s.id == schedule_id)
            .ok_or_else(|| NubiError::NotFound("Schedule not found".into()))?;

        let items = vec![ParallelTaskItemInput {
            agent_id: job.agent_id.clone(),
            title: format!("[Scheduled] {}", job.name),
            instructions: job.prompt.clone(),
        }];
        let results = self
            .dispatch_parallel_tasks(job.room_id.clone(), items)
            .await?;
        let summary = results
            .first()
            .and_then(|r| r.output.clone())
            .unwrap_or_else(|| "Executed scheduled task".into());

        self.db.mark_schedule_ran(&job.id, &summary)?;
        self.db.push_notification(
            &format!("Scheduled task ran: {}", job.name),
            &summary.chars().take(140).collect::<String>(),
            "schedule",
        )?;
        self.emit_event("schedule.executed", json!({ "scheduleId": job.id }));
        Ok(summary)
    }

    pub async fn get_remote_status(&self) -> RemoteAccessStatus {
        let cfg = self.remote_config.read().await;
        let preview = if cfg.token.len() > 10 {
            format!("{}••••{}", &cfg.token[..8], &cfg.token[cfg.token.len() - 4..])
        } else {
            "configured".into()
        };
        RemoteAccessStatus {
            enabled: cfg.enabled,
            bind_host: cfg.bind_host.clone(),
            port: cfg.port,
            ws_url: format!("ws://{}:{}/ws", cfg.bind_host, cfg.port),
            access_token_preview: preview,
            connected_clients: self.remote_clients.load(Ordering::Relaxed),
        }
    }
}

fn parse_action_blocks(text: &str) -> Vec<AgentActionDirective> {
    let mut out = Vec::new();
    let marker = "```nubi-action";
    let mut rest = text;
    while let Some(idx) = rest.find(marker) {
        let after = &rest[idx + marker.len()..];
        if let Some(end_idx) = after.find("```") {
            let block = after[..end_idx].trim();
            if let Ok(parsed) = serde_json::from_str::<AgentActionDirective>(block) {
                out.push(parsed);
            }
            rest = &after[end_idx + 3..];
        } else {
            break;
        }
    }
    out
}
