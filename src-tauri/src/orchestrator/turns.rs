// Copyright 2026 Nubi Contributors
// SPDX-License-Identifier: Apache-2.0

//! Agent turn execution: streamed and cancellable room turns, autonomous directives with
//! delegation, and parallel task dispatch.

use super::{AgentActionDirective, NubiCore};
use crate::models::*;
use crate::providers::{execute_provider_turn, CancelToken, ChatTurn};
use crate::system_tools::run_workspace_terminal;
use serde_json::{json, Value};
use std::future::Future;
use std::path::{Path, PathBuf};
use std::pin::Pin;
use std::sync::atomic::{AtomicUsize, Ordering};
use std::sync::{Arc, Mutex};
use std::time::Instant;
use tokio::task::JoinSet;
use uuid::Uuid;

/// An in-flight turn: lets the UI show progress and lets the user stop it.
#[derive(Clone)]
pub struct ActiveTurn {
    cancel: CancelToken,
    started: Instant,
    chars: Arc<AtomicUsize>,
}

impl ActiveTurn {
    /// Hand this to the provider call; it is what Stop flips.
    pub fn cancel_token(&self) -> &CancelToken {
        &self.cancel
    }
}

/// Snapshot of a running turn, for the UI.
#[derive(Debug, Clone, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ActiveTurnView {
    pub room_id: String,
    pub agent_id: String,
    pub elapsed_ms: u64,
    pub chars: usize,
}

/// Batches streamed text into a handful of UI events per second.
struct DeltaThrottle {
    buffered: String,
    last_emit: Option<Instant>,
}

impl DeltaThrottle {
    fn new() -> Self {
        Self {
            buffered: String::new(),
            last_emit: None,
        }
    }

    /// Returns the text to send now, once enough has piled up.
    fn offer(&mut self, piece: &str) -> Option<String> {
        self.buffered.push_str(piece);
        let due = self.buffered.chars().count() >= 48
            || self
                .last_emit
                .is_none_or(|last| last.elapsed().as_millis() >= 90);
        if !due {
            return None;
        }
        self.last_emit = Some(Instant::now());
        Some(std::mem::take(&mut self.buffered))
    }
}

/// Turns are keyed by `scope:agent`, where the scope is the room id (or `tasks`).
fn turn_scope(room_id: Option<&str>) -> &str {
    room_id.unwrap_or("tasks")
}

impl NubiCore {
    /// Stops every turn running in `room_id` (every task turn when `None`). Returns how many.
    pub fn cancel_turns(&self, room_id: Option<&str>) -> usize {
        let prefix = format!("{}:", turn_scope(room_id));
        self.active_turns
            .lock()
            .expect("active turns mutex poisoned")
            .iter()
            .filter(|(key, _)| key.starts_with(&prefix))
            .flat_map(|(_, turns)| turns)
            .map(|turn| turn.cancel.cancel())
            .count()
    }

    /// What is running right now, for a UI that just (re)connected.
    pub fn active_turn_views(&self, room_id: Option<&str>) -> Vec<ActiveTurnView> {
        self.active_turns
            .lock()
            .expect("active turns mutex poisoned")
            .iter()
            .filter(|(key, _)| room_id.is_none_or(|room| key.starts_with(&format!("{room}:"))))
            .flat_map(|(key, turns)| turns.iter().map(move |turn| (key.as_str(), turn)))
            .map(|(key, turn)| {
                let (room, agent) = key.split_once(':').unwrap_or(("", key));
                ActiveTurnView {
                    room_id: room.to_string(),
                    agent_id: agent.to_string(),
                    elapsed_ms: turn.started.elapsed().as_millis() as u64,
                    chars: turn.chars.load(Ordering::SeqCst),
                }
            })
            .collect()
    }

    /// One turn at a time per agent per scope: a queued turn re-reads the history and answers
    /// everything that arrived meanwhile, instead of racing the turn before it.
    async fn turn_gate(&self, key: &str) -> tokio::sync::OwnedMutexGuard<()> {
        let gate = self
            .turn_gates
            .lock()
            .expect("turn gates mutex poisoned")
            .entry(key.to_string())
            .or_insert_with(|| Arc::new(tokio::sync::Mutex::new(())))
            .clone();
        gate.lock_owned().await
    }

    /// Registers a running turn under `scope:agent`. Provider tests use the scope
    /// `provider-test`, so `cancel_turns(Some("provider-test"))` reaches them too.
    pub fn register_turn(&self, key: &str) -> ActiveTurn {
        let turn = ActiveTurn {
            cancel: CancelToken::default(),
            started: Instant::now(),
            chars: Arc::new(AtomicUsize::new(0)),
        };
        self.active_turns
            .lock()
            .expect("active turns mutex poisoned")
            .entry(key.to_string())
            .or_default()
            .push(turn.clone());
        turn
    }

    /// Forgets a finished turn. Returns `true` when nothing else is running for that key.
    pub fn release_turn(&self, key: &str, cancel: &CancelToken) -> bool {
        let mut active = self.active_turns.lock().expect("active turns mutex poisoned");
        let drained = match active.get_mut(key) {
            Some(turns) => {
                turns.retain(|turn| !turn.cancel.ptr_eq(cancel));
                turns.is_empty()
            }
            None => true,
        };
        if drained {
            active.remove(key);
        }
        drained
    }

    /// Records and announces an agent's phase to every open window.
    pub(crate) fn set_phase(&self, agent: &AgentProfile, room_id: Option<&str>, status: &str, mood: &str) {
        let _ = self.db.set_agent_status(&agent.id, status, mood);
        self.emit_event(
            "agent.status",
            json!({ "agentId": agent.id, "roomId": room_id, "status": status, "mood": mood }),
        );
    }

    /// One turn of `agent` in `room_id`, answering `trigger_query` with the room's history.
    /// The agent's answer streams to the room as `agent.delta` events.
    pub(super) fn run_single_agent_in_room<'a>(
        &'a self,
        room_id: &'a str,
        agent: &'a AgentProfile,
        teammates: &'a [AgentProfile],
        trigger_query: &'a str,
        delegation_depth: u8,
    ) -> Pin<Box<dyn Future<Output = NubiResult<Vec<RoomMessage>>> + Send + 'a>> {
        Box::pin(async move {
            let key = format!("{room_id}:{}", agent.id);
            let turn = self.register_turn(&key);

            // The gate only covers "read history → answer → save": delegations spawned by the
            // answer run outside it, so teammates may delegate back without deadlocking.
            let answered = {
                let _gate = self.turn_gate(&key).await;
                self.answer_in_room(room_id, agent, teammates, trigger_query, &turn)
                    .await
            };

            let (mut emitted, directives) = match answered {
                Ok(answered) => answered,
                Err(err) => {
                    self.set_phase(agent, Some(room_id), "idle", "alert");
                    self.emit_event(
                        "agent.turn",
                        json!({ "roomId": room_id, "agentId": agent.id, "phase": "failed" }),
                    );
                    self.release_turn(&key, &turn.cancel);
                    return Err(err);
                }
            };

            if let Some(directives) = directives {
                if delegation_depth < 2 {
                    let followups = self
                        .run_directives(room_id, agent, teammates, directives, delegation_depth)
                        .await;
                    emitted.extend(followups);
                }
            }

            self.release_turn(&key, &turn.cancel);
            Ok(emitted)
        })
    }

    /// Asks the provider for one answer and stores it. Returns the messages it produced plus the
    /// autonomous directives the answer contained (`None` when there is nothing left to run).
    #[allow(clippy::too_many_arguments)]
    async fn answer_in_room(
        &self,
        room_id: &str,
        agent: &AgentProfile,
        teammates: &[AgentProfile],
        trigger_query: &str,
        turn: &ActiveTurn,
    ) -> NubiResult<(Vec<RoomMessage>, Option<Vec<AgentActionDirective>>)> {
        self.set_phase(agent, Some(room_id), "thinking", "thinking");
        self.emit_event(
            "agent.turn",
            json!({ "roomId": room_id, "agentId": agent.id, "phase": "started" }),
        );

        let history = self.db.list_messages(room_id)?;
        let system_prompt = self.build_agent_system_prompt(agent, teammates, trigger_query);
        let mut turns = vec![ChatTurn {
            role: "system".into(),
            content: system_prompt,
        }];

        // The most recent 14 room messages give every agent the same shared context.
        let start = history.len().saturating_sub(14);
        for message in &history[start..] {
            let own = message.sender_kind == "agent"
                && message.sender_id.as_deref() == Some(agent.id.as_str());
            let prefix = if message.sender_kind == "user" {
                String::new()
            } else {
                format!("[{}]: ", message.sender_name)
            };
            turns.push(ChatTurn {
                role: if own { "assistant".into() } else { "user".into() },
                content: format!("{prefix}{}", message.content),
            });
        }

        let provider = self
            .db
            .get_provider(&agent.provider_id, |key| self.vault.has_secret(key))?;
        let workspace = PathBuf::from(&agent.workspace_path);
        let elapsed_ms = || turn.started.elapsed().as_millis() as u64;

        // Forward the streamed answer to the room as throttled `agent.delta` events.
        let core = self.clone();
        let chars = turn.chars.clone();
        let throttle = Mutex::new(DeltaThrottle::new());
        let on_delta = move |piece: &str| {
            if chars.fetch_add(piece.chars().count(), Ordering::SeqCst) == 0 {
                core.set_phase(agent, Some(room_id), "working", "working");
            }
            let batch = throttle.lock().expect("delta throttle poisoned").offer(piece);
            if let Some(text) = batch {
                core.emit_event(
                    "agent.delta",
                    json!({
                        "roomId": room_id,
                        "agentId": agent.id,
                        "text": text,
                        "chars": chars.load(Ordering::SeqCst)
                    }),
                );
            }
        };

        let outcome = execute_provider_turn(
            &provider,
            &agent.model,
            &turns,
            &workspace,
            &self.vault,
            &turn.cancel,
            &on_delta,
        )
        .await;

        match outcome {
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
                let (visible, directives, unparsed) = split_action_blocks(&out.content);
                let actions: Vec<Value> = directives.iter().map(describe_directive).collect();
                let mut content = if visible.is_empty() {
                    "_(The agent only performed actions, without a message.)_".to_string()
                } else {
                    visible
                };
                if out.stopped {
                    content = format!(
                        "{}…\n\n_Stopped before the answer was complete._",
                        content.trim_end()
                    );
                } else if out.truncated {
                    content.push_str(
                        "\n\n_The answer was cut short because the model went silent. Ask the agent to continue._",
                    );
                }
                let meta = json!({
                    "providerId": provider.id,
                    "model": agent.model,
                    "transport": out.transport_used,
                    "durationMs": elapsed_ms(),
                    "firstTokenMs": out.first_token_ms,
                    "truncated": out.truncated,
                    "stopped": out.stopped,
                    "actions": actions,
                    "unparsedActions": unparsed
                });
                let message = self.db.append_message(
                    room_id,
                    "agent",
                    Some(&agent.id),
                    &agent.name,
                    &content,
                    &meta.to_string(),
                    out.prompt_tokens,
                    out.completion_tokens,
                )?;
                self.emit_event("room.message", serde_json::to_value(&message)?);

                self.set_phase(agent, Some(room_id), "idle", "happy");
                self.emit_event(
                    "agent.turn",
                    json!({
                        "roomId": room_id,
                        "agentId": agent.id,
                        "phase": if out.stopped { "stopped" } else { "completed" }
                    }),
                );
                let directives = if out.stopped { None } else { Some(directives) };
                Ok((vec![message], directives))
            }
            Err(err) => {
                // A real diagnostic, never a made-up answer: say exactly why the provider failed.
                let reason = err.to_string();
                let diagnostic = format!(
                    "**{}** could not answer just now.\n\n{reason}\n\nOpen **AI Providers** to check **{}** (`{}`), then use **Test Conversation**.",
                    agent.name, provider.display_name, agent.model
                );
                let meta = json!({
                    "error": true,
                    "providerId": provider.id,
                    "model": agent.model,
                    "reason": reason,
                    "durationMs": elapsed_ms()
                });
                let message = self.db.append_message(
                    room_id,
                    "system",
                    Some(&agent.id),
                    &agent.name,
                    &diagnostic,
                    &meta.to_string(),
                    0,
                    0,
                )?;
                self.emit_event("room.message", serde_json::to_value(&message)?);
                self.set_phase(agent, Some(room_id), "idle", "alert");
                self.emit_event(
                    "agent.turn",
                    json!({ "roomId": room_id, "agentId": agent.id, "phase": "failed" }),
                );
                Ok((vec![message], None))
            }
        }
    }

    /// Runs the autonomous blocks an agent embedded in its answer: memory, workspace files,
    /// workspace commands and delegations to teammates (which run concurrently).
    async fn run_directives(
        &self,
        room_id: &str,
        agent: &AgentProfile,
        teammates: &[AgentProfile],
        directives: Vec<AgentActionDirective>,
        depth: u8,
    ) -> Vec<RoomMessage> {
        let mut results = Vec::new();
        let mut delegated_tasks = Vec::new();
        let workspace = Path::new(&agent.workspace_path);

        for directive in directives {
            let required = match directive.action.as_str() {
                "run_command" => "terminal_exec",
                action => action,
            };
            if !agent.allowed_tools.iter().any(|tool| tool == required) {
                let _ = self.db.record_audit(
                    &agent.name, "agent.tool_denied", "allowlist",
                    "Action outside agent permissions", "warning",
                );
                continue;
            }
            match directive.action.as_str() {
                "remember_fact" => {
                    if let Some(content) = directive.content {
                        let category = directive.category.unwrap_or_else(|| "fact".into());
                        let _ = self
                            .db
                            .store_memory(Some(&agent.id), &category, &content, vec!["auto-memory".into()], 4);
                        let _ = self.db.record_audit(
                            &agent.name,
                            "memory.store",
                            &category,
                            "Saved agent memory",
                            "info",
                        );
                    }
                }
                "write_file" => {
                    if let (Some(rel_path), Some(file_content)) = (directive.path, directive.content) {
                        if agent.autonomy_level == "supervised"
                            && !self
                                .db
                                .is_scope_approved_for_agent(&agent.id, "filesystem_write", &rel_path)
                        {
                            let _ = self.db.create_permission_request(
                                &agent.id,
                                &agent.name,
                                "filesystem_write",
                                &rel_path,
                                "Agent requested writing a file in supervised mode",
                            );
                        } else if let Ok(written) =
                            self.workspaces.write_text_file(workspace, &rel_path, &file_content)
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
                    if let Some(command) = directive.command {
                        if !self.db.is_scope_approved_for_agent(&agent.id, "terminal_exec", &command)
                        {
                            let _ = self.db.create_permission_request(
                                &agent.id,
                                &agent.name,
                                "terminal_exec",
                                &command,
                                "Agent requested a shell command",
                            );
                        } else if let Ok(exec) =
                            run_workspace_terminal(workspace, &command).await
                        {
                            let _ = self.db.record_audit(
                                &agent.name,
                                "terminal.exec",
                                &command,
                                &format!("Exit {}", exec.exit_code),
                                "info",
                            );
                        }
                    }
                }
                "delegate_task" => {
                    if let (Some(target_name), Some(instructions)) =
                        (directive.target_agent, directive.instructions)
                    {
                        if let Some(target) = teammates
                            .iter()
                            .find(|teammate| teammate.name.eq_ignore_ascii_case(target_name.trim()))
                        {
                            let title = directive
                                .title
                                .unwrap_or_else(|| format!("Delegated from {}", agent.name));
                            delegated_tasks.push((target.clone(), title, instructions));
                        }
                    }
                }
                _ => {}
            }
        }

        // Run all delegated subtasks concurrently.
        if !delegated_tasks.is_empty() {
            let group_id = format!("pg-{}", &Uuid::new_v4().to_string()[..6]);
            let room = room_id.to_string();
            let mut join_set = JoinSet::new();
            for (target_agent, title, instructions) in delegated_tasks {
                let task = self.db.create_task(
                    None,
                    Some(room_id),
                    &target_agent.id,
                    &target_agent.name,
                    &title,
                    &instructions,
                    Some(&group_id),
                );
                let core = self.clone();
                let room = room.clone();
                let team = teammates.to_vec();
                let from_name = agent.name.clone();
                join_set.spawn(async move {
                    let task_id = task.ok().map(|task| task.id);
                    if let Some(id) = task_id.as_deref() {
                        let _ = core.db.update_task_state(id, "running", None);
                    }
                    let delegation_prompt = format!(
                        "Teammate {from_name} delegated the task '{title}' to you:\n{instructions}"
                    );
                    let result = core
                        .run_single_agent_in_room(
                            &room,
                            &target_agent,
                            &team,
                            &delegation_prompt,
                            depth + 1,
                        )
                        .await;
                    if let Some(id) = task_id.as_deref() {
                        match &result {
                            Ok(messages) => {
                                let combined = messages
                                    .iter()
                                    .map(|message| message.content.as_str())
                                    .collect::<Vec<_>>()
                                    .join("\n");
                                let _ = core.db.update_task_state(id, "completed", Some(&combined));
                            }
                            Err(err) => {
                                let _ = core.db.update_task_state(id, "failed", Some(&err.to_string()));
                            }
                        }
                    }
                    result
                });
            }

            while let Some(joined) = join_set.join_next().await {
                if let Ok(Ok(mut sub_messages)) = joined {
                    results.append(&mut sub_messages);
                }
            }
        }

        results
    }

    /// Executes a batch of tasks across agents in parallel (`tokio::task::JoinSet`).
    /// Tasks assigned to the same agent run one after another so their answers never cross.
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
            let room = room_id.clone();
            join_set.spawn(async move {
                let key = format!("{}:{}", turn_scope(room.as_deref()), agent.id);
                let _gate = core.turn_gate(&key).await;
                let turn = core.register_turn(&key);
                let _ = core.db.update_task_state(&task.id, "running", None);
                core.set_phase(&agent, room.as_deref(), "thinking", "thinking");
                core.emit_event(
                    "task.updated",
                    json!({ "taskId": task.id, "status": "running" }),
                );

                // Stream the answer to anyone watching as `agent.delta` events.
                let stream_core = core.clone();
                let chars = turn.chars.clone();
                let throttle = Mutex::new(DeltaThrottle::new());
                let (agent_ref, room_ref, task_ref) = (&agent, &room, &task);
                let on_delta = move |piece: &str| {
                    if chars.fetch_add(piece.chars().count(), Ordering::SeqCst) == 0 {
                        stream_core.set_phase(agent_ref, room_ref.as_deref(), "working", "working");
                    }
                    let batch = throttle.lock().expect("delta throttle poisoned").offer(piece);
                    if let Some(text) = batch {
                        stream_core.emit_event(
                            "agent.delta",
                            json!({
                                "taskId": task_ref.id,
                                "roomId": room_ref,
                                "agentId": agent_ref.id,
                                "text": text,
                                "chars": chars.load(Ordering::SeqCst)
                            }),
                        );
                    }
                };

                let provider = core
                    .db
                    .get_provider(&agent.provider_id, |key| core.vault.has_secret(key));
                match provider {
                    Ok(prov) => {
                        let system_prompt = core.build_agent_system_prompt(&agent, &[], &task.instructions);
                        let turns = vec![
                            ChatTurn {
                                role: "system".into(),
                                content: system_prompt,
                            },
                            ChatTurn {
                                role: "user".into(),
                                content: format!("Task: {}\n\nInstructions:\n{}", task.title, task.instructions),
                            },
                        ];
                        let workspace = PathBuf::from(&agent.workspace_path);
                        match execute_provider_turn(
                            &prov,
                            &agent.model,
                            &turns,
                            &workspace,
                            &core.vault,
                            &turn.cancel,
                            &on_delta,
                        )
                        .await
                        {
                            Ok(out) => {
                                let _ = core.db.record_token_usage(
                                    &prov.id,
                                    &agent.model,
                                    &agent.id,
                                    &agent.name,
                                    room.as_deref(),
                                    out.prompt_tokens,
                                    out.completion_tokens,
                                );
                                if out.stopped {
                                    let _ = core.db.update_task_state(
                                        &task.id,
                                        "failed",
                                        Some("Stopped before the answer was complete."),
                                    );
                                } else {
                                    let _ = core
                                        .db
                                        .update_task_state(&task.id, "completed", Some(&out.content));
                                    if let Some(rid) = room.as_deref() {
                                        let _ = core.db.append_message(
                                            rid,
                                            "agent",
                                            Some(&agent.id),
                                            &agent.name,
                                            &format!("**Parallel task done — {}**\n\n{}", task.title, out.content),
                                            "{}",
                                            out.prompt_tokens,
                                            out.completion_tokens,
                                        );
                                    }
                                }
                            }
                            Err(err) => {
                                let _ = core.db.update_task_state(&task.id, "failed", Some(&err.to_string()));
                            }
                        }
                    }
                    Err(err) => {
                        let _ = core.db.update_task_state(&task.id, "failed", Some(&err.to_string()));
                    }
                }

                if core.release_turn(&key, &turn.cancel) {
                    core.set_phase(&agent, room.as_deref(), "idle", "happy");
                }
                core.emit_event("task.updated", json!({ "taskId": task.id }));
            });
        }

        while join_set.join_next().await.is_some() {}

        let all = self.db.list_tasks()?;
        Ok(all
            .into_iter()
            .filter(|task| created_ids.contains(&task.id))
            .collect())
    }
}

fn describe_directive(directive: &AgentActionDirective) -> Value {
    let target = directive
        .target_agent
        .as_deref()
        .or(directive.path.as_deref())
        .or(directive.command.as_deref())
        .or(directive.category.as_deref())
        .unwrap_or("");
    json!({ "action": directive.action, "target": target, "title": directive.title })
}

/// Separates the text a person should read from the agent's `nubi-action` blocks, so tool
/// calls never show up as raw JSON in the chat. Returns the visible text, the parsed directives
/// and how many blocks could not be understood.
pub(super) fn split_action_blocks(text: &str) -> (String, Vec<AgentActionDirective>, usize) {
    const MARKER: &str = "```nubi-action";

    let mut visible = String::with_capacity(text.len());
    let mut directives = Vec::new();
    let mut unparsed = 0;
    let mut rest = text;

    while let Some(start) = rest.find(MARKER) {
        visible.push_str(&rest[..start]);
        let after = &rest[start + MARKER.len()..];
        let (block, remainder) = match after.find("```") {
            Some(end) => (&after[..end], &after[end + 3..]),
            None => (after, ""),
        };
        let json = block.trim().trim_start_matches("json").trim();
        match serde_json::from_str::<AgentActionDirective>(json) {
            Ok(directive) => directives.push(directive),
            Err(_) => unparsed += 1,
        }
        rest = remainder;
    }
    visible.push_str(rest);

    (collapse_blank_lines(visible.trim()), directives, unparsed)
}

/// Leaves at most one blank line between paragraphs after blocks were cut out.
fn collapse_blank_lines(text: &str) -> String {
    let mut out = String::with_capacity(text.len());
    let mut blanks = 0;
    for line in text.lines() {
        if line.trim().is_empty() {
            blanks += 1;
            if blanks > 1 {
                continue;
            }
        } else {
            blanks = 0;
        }
        out.push_str(line);
        out.push('\n');
    }
    out.trim_end().to_string()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn action_blocks_leave_only_the_readable_text() {
        let answer = "Sure!\n\n```nubi-action\n{\"action\":\"remember_fact\",\"content\":\"likes pastel\"}\n```\n\n```nubi-action\n{not json}\n```\nAll done.";
        let (visible, directives, unparsed) = split_action_blocks(answer);

        assert_eq!(visible, "Sure!\n\nAll done.");
        assert_eq!(directives.len(), 1);
        assert_eq!(directives[0].action, "remember_fact");
        assert_eq!(unparsed, 1);
    }

    #[test]
    fn unclosed_action_block_is_still_hidden() {
        let (visible, directives, unparsed) = split_action_blocks(
            "On it.\n```nubi-action\n{\"action\":\"delegate_task\",\"target_agent\":\"Aurora\",\"instructions\":\"go\"}",
        );
        assert_eq!(visible, "On it.");
        assert_eq!(directives.len(), 1);
        assert_eq!(unparsed, 0);
    }

    #[test]
    fn plain_answers_are_untouched() {
        let (visible, directives, unparsed) = split_action_blocks("Just text\nwith ```code``` fences.");
        assert_eq!(visible, "Just text\nwith ```code``` fences.");
        assert!(directives.is_empty());
        assert_eq!(unparsed, 0);
    }

    #[test]
    fn delta_batches_are_throttled() {
        let mut throttle = DeltaThrottle::new();
        assert_eq!(throttle.offer("Hel").as_deref(), Some("Hel"), "the first piece goes out at once");
        assert_eq!(throttle.offer("lo"), None, "small pieces wait for the next batch");
        let batch = throttle.offer(&"x".repeat(60)).expect("a full batch is sent");
        assert!(batch.starts_with("lo"), "waiting text leads the batch");
    }
}
