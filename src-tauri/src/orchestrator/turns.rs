// Copyright 2026 Nubi Contributors
// SPDX-License-Identifier: Apache-2.0

//! Agent turn execution: streamed and cancellable room turns, autonomous directives with
//! delegation, and parallel task dispatch.

use super::{AgentActionDirective, NubiCore};
use crate::models::*;
use crate::providers::{ CancelToken, ChatTurn};
use serde_json::json;
use std::collections::HashMap;
use std::future::Future;
use std::pin::Pin;
use std::sync::atomic::{AtomicUsize, Ordering};
use std::sync::{Arc, Mutex};
use std::time::Instant;
use tokio::task::{Id, JoinSet};
use uuid::Uuid;

/// An in-flight turn: lets the UI show progress and lets the user stop it.
#[derive(Clone)]
pub struct ActiveTurn {
    cancel: CancelToken,
    started: Instant,
    chars: Arc<AtomicUsize>,
    goal_id: Option<String>,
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
    pub goal_id: Option<String>,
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
    /// Stops every turn running in `room_id` (optionally limited to `goal_id`). Returns how many.
    pub fn pause_room(&self, room: &str) -> usize {
        self.pause_room_goal(room, None)
    }

    pub fn pause_room_goal(&self, room: &str, goal_id: Option<&str>) -> usize {
        self.active_turns
            .lock()
            .unwrap()
            .iter()
            .filter(|(k, _)| k.starts_with(&format!("{room}:")))
            .flat_map(|(_, v)| v)
            .filter(|t| goal_id.is_none_or(|gid| t.goal_id.as_deref() == Some(gid)))
            .map(|t| t.cancel.pause())
            .count()
    }

    pub fn cancel_turns(&self, room_id: Option<&str>) -> usize {
        self.cancel_turns_scoped(room_id, None)
    }

    pub fn cancel_turns_scoped(&self, room_id: Option<&str>, goal_id: Option<&str>) -> usize {
        let prefix = format!("{}:", turn_scope(room_id));
        let count = self
            .active_turns
            .lock()
            .expect("active turns mutex poisoned")
            .iter()
            .filter(|(key, _)| key.starts_with(&prefix))
            .flat_map(|(_, turns)| turns)
            .filter(|turn| goal_id.is_none_or(|gid| turn.goal_id.as_deref() == Some(gid)))
            .map(|turn| turn.cancel.cancel())
            .count();
        if let Some(rid) = room_id {
            if let Ok(list) = self.db.checkpoints(rid) {
                for raw in list {
                    let status = raw["status"].as_str();
                    let cp_id = raw["id"].as_str().unwrap_or_default();
                    let matches_goal = goal_id.is_none_or(|gid| cp_id == gid);
                    if matches_goal && matches!(status, Some("running" | "paused" | "review")) {
                        if let Ok(mut cp) =
                            serde_json::from_value::<super::session::Checkpoint>(raw)
                        {
                            let _ = self
                                .db
                                .resolve_pending_permissions_for_goal(&cp.id, "cancelled");
                            cp.status = "cancelled".into();
                            cp.pending = None;
                            let _ = self.save_run(&cp);
                        }
                    }
                }
            }
        }
        count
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
                    goal_id: turn.goal_id.clone(),
                    elapsed_ms: turn.started.elapsed().as_millis() as u64,
                    chars: turn.chars.load(Ordering::SeqCst),
                }
            })
            .collect()
    }

    /// One turn at a time per agent per scope: a queued turn re-reads the history and answers
    /// everything that arrived meanwhile, instead of racing the turn before it.
    pub(super) async fn turn_gate(&self, key: &str) -> tokio::sync::OwnedMutexGuard<()> {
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
        self.register_turn_for_goal(key, None)
    }

    pub fn register_turn_for_goal(&self, key: &str, goal_id: Option<String>) -> ActiveTurn {
        let turn = ActiveTurn {
            cancel: CancelToken::default(),
            started: Instant::now(),
            chars: Arc::new(AtomicUsize::new(0)),
            goal_id,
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
    #[allow(clippy::too_many_arguments)]
    pub(super) fn run_single_agent_in_room<'a>(
        &'a self,
        room_id: &'a str,
        agent: &'a AgentProfile,
        teammates: &'a [AgentProfile],
        trigger_query: &'a str,
        delegation_depth: u8,
        resume: Option<&'a str>,
        explicit_goal_id: Option<&'a str>,
    ) -> Pin<Box<dyn Future<Output = NubiResult<Vec<RoomMessage>>> + Send + 'a>> {
        Box::pin(async move {
            let resolved_goal_id = resume
                .or(explicit_goal_id)
                .filter(|s| !s.trim().is_empty())
                .map(str::to_owned)
                .unwrap_or_else(|| Uuid::new_v4().to_string());
            let key = format!("{room_id}:{}", agent.id);
            let mut turn = self.register_turn_for_goal(&key, Some(resolved_goal_id.clone()));
            turn.cancel.2 = resume.map(str::to_owned);

            // A delegated turn must never wait on a sibling that might be waiting for us.
            let gate = if delegation_depth == 0 {
                Some(self.turn_gate(&key).await)
            } else {
                self.turn_gates.lock().unwrap().entry(key.clone())
                    .or_insert_with(|| Arc::new(tokio::sync::Mutex::new(()))).clone().try_lock_owned().ok()
            };
            let result = if let Some(_guard) = gate {
                self.answer_in_room(
                    room_id,
                    agent,
                    teammates,
                    trigger_query,
                    &turn,
                    delegation_depth,
                    &resolved_goal_id,
                )
                .await
            } else {
                Err(NubiError::Validation("Teammate is busy".into()))
            };
            self.release_turn(&key, &turn.cancel);
            result
        })
    }

    #[allow(clippy::too_many_arguments)]
    async fn answer_in_room(
        &self,
        room_id: &str,
        agent: &AgentProfile,
        teammates: &[AgentProfile],
        trigger_query: &str,
        turn: &ActiveTurn,
        depth: u8,
        goal_id: &str,
    ) -> NubiResult<Vec<RoomMessage>> {
        self.set_phase(agent, Some(room_id), "thinking", "thinking");
        self.emit_event(
            "agent.turn",
            json!({ "roomId": room_id, "agentId": agent.id, "goalId": goal_id, "phase": "started" }),
        );

        let plan = super::coordinator::plan_request(trigger_query);
        let mut effective_agent = self.ensure_personal_capabilities(agent, room_id);
        let is_local_fast_path = depth == 0
            && !teammates.is_empty()
            && (super::goals::local_note(trigger_query).is_some()
                || super::goals::local_command(trigger_query).is_some()
                || super::recurrence::parse(trigger_query).ok().flatten().is_some());
        let (provider, effective_model) =
            match self.resolve_turn_provider(&effective_agent, &plan) {
                Ok(resolved) => resolved,
                Err(_) if is_local_fast_path => (
                    ProviderConfig {
                        id: "local-deterministic".into(),
                        display_name: "Local (no AI call)".into(),
                        category: "local_runtime".into(),
                        auth_mode: "local_no_auth".into(),
                        base_url: String::new(),
                        binary_command: String::new(),
                        default_model: "local".into(),
                        enabled: true,
                        has_secret: false,
                        official_docs_url: String::new(),
                        last_status: "local".into(),
                        last_checked_at: None,
                        idle_timeout_secs: 30,
                    },
                    "local".into(),
                ),
                Err(err) => {
                    let reason = err.to_string();
                    let failure_kind = crate::providers::classify_provider_error(&err);
                    let error_code = failure_kind.map(|k| k.code());
                    let meta = json!({
                        "error": true,
                        "errorCode": error_code,
                        "goalId": goal_id,
                        "providerId": effective_agent.provider_id,
                        "model": effective_agent.model,
                        "reason": reason,
                        "durationMs": turn.started.elapsed().as_millis() as u64
                    });
                    let message = self.db.append_message(
                        room_id,
                        "system",
                        Some(&agent.id),
                        &agent.name,
                        &reason,
                        &meta.to_string(),
                        0,
                        0,
                    )?;
                    self.emit_event("room.message", serde_json::to_value(&message)?);
                    self.set_phase(agent, Some(room_id), "idle", "alert");
                    self.emit_event(
                        "agent.turn",
                        json!({
                            "roomId": room_id,
                            "agentId": agent.id,
                            "goalId": goal_id,
                            "phase": "failed",
                            "error": reason,
                            "errorCode": error_code,
                        }),
                    );
                    return Ok(vec![message]);
                }
            };
        effective_agent.provider_id = provider.id.clone();
        effective_agent.model = effective_model;
        self.emit_event(
            "coordinator.plan",
            json!({
                "roomId": room_id,
                "agentId": agent.id,
                "goalId": goal_id,
                "plan": plan,
                "providerId": provider.id,
                "providerName": provider.display_name,
                "model": effective_agent.model,
            }),
        );

        let history = self.db.list_messages(room_id)?;
        let system_prompt = self.build_agent_system_prompt(
            &effective_agent,
            teammates,
            trigger_query,
            Some(room_id),
        )?;
        let mut turns = vec![ChatTurn {
            role: "system".into(),
            content: system_prompt,
        }];

        // The most recent 10 room messages give shared context, bounded to keep prompts lean.
        let start = history.len().saturating_sub(10);
        let slice = &history[start..];
        let mut total_history_chars = 0usize;
        const MAX_HISTORY_TOTAL: usize = 10_000;
        const MAX_MSG_CHARS: usize = 2_400;
        const MAX_TRIGGER_CHARS: usize = 12_000;
        let mut hist_turns: Vec<ChatTurn> = Vec::new();
        for (idx, message) in slice.iter().enumerate().rev() {
            if message.sender_kind == "tool" {
                continue;
            }
            let own = message.sender_kind == "agent"
                && message.sender_id.as_deref() == Some(agent.id.as_str());
            let prefix = if message.sender_kind == "user" {
                String::new()
            } else {
                format!("[{}]: ", message.sender_name)
            };
            let is_latest = idx + 1 == slice.len();
            let raw_body = &message.content;
            let cap = if is_latest { MAX_TRIGGER_CHARS } else { MAX_MSG_CHARS };
            let char_count = raw_body.chars().count();
            let body = if char_count > cap {
                if is_latest {
                    let head: String = raw_body.chars().take(MAX_TRIGGER_CHARS - 24).collect();
                    format!("{head}\n…[truncated]…")
                } else {
                    let head: String = raw_body.chars().take(1_600).collect();
                    let tail: String = raw_body
                        .chars()
                        .skip(char_count.saturating_sub(600))
                        .collect();
                    format!("{head}\n…[truncated]…\n{tail}")
                }
            } else {
                raw_body.clone()
            };
            let entry = format!("{prefix}{body}");
            let len = entry.chars().count();
            if !is_latest && total_history_chars + len > MAX_HISTORY_TOTAL {
                break;
            }
            total_history_chars += len;
            hist_turns.push(ChatTurn {
                role: if own { "assistant".into() } else { "user".into() },
                content: entry,
            });
        }
        hist_turns.reverse();
        turns.extend(hist_turns);

        if depth > 0 {
            turns.push(ChatTurn {role:"user".into(),content:trigger_query.into()});
        }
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
                        "goalId": goal_id,
                        "text": text,
                        "chars": chars.load(Ordering::SeqCst)
                    }),
                );
            }
        };

        let outcome = self.execute_goal(&effective_agent, &provider, turns, trigger_query, Some(room_id), teammates, depth, &turn.cancel, &on_delta, Some(goal_id)).await;
        match outcome {
            Ok(out) => {
                let mut content = out.content;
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
                let cp_usage = self
                    .db
                    .load_checkpoint(goal_id)
                    .ok()
                    .and_then(|raw| serde_json::from_str::<serde_json::Value>(&raw).ok());
                let goal_tokens = cp_usage
                    .as_ref()
                    .and_then(|v| v["tokens"].as_u64())
                    .unwrap_or((out.prompt_tokens + out.completion_tokens).max(0) as u64);
                let goal_usd = cp_usage
                    .as_ref()
                    .and_then(|v| v["usd"].as_f64())
                    .unwrap_or(0.0);
                let meta = json!({
                    "goalId": goal_id,
                    "goalTokens": goal_tokens,
                    "goalUsd": goal_usd,
                    "providerId": provider.id,
                    "model": effective_agent.model,
                    "transport": out.transport_used,
                    "durationMs": elapsed_ms(),
                    "firstTokenMs": out.first_token_ms,
                    "truncated": out.truncated,
                    "stopped": out.stopped,
                    "actions": []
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
                        "goalId": goal_id,
                        "phase": if out.stopped { "stopped" } else if out.truncated { "failed" } else { "completed" }
                    }),
                );
                Ok(vec![message])
            }
            Err(NubiError::Cancelled) if turn.cancel.paused() => {
                let note = "Tarefa pausada. Clique em Retomar para continuar de onde parou.";
                let meta = json!({
                    "paused": true,
                    "goalId": goal_id,
                    "providerId": provider.id,
                    "model": effective_agent.model,
                    "durationMs": elapsed_ms()
                });
                let message = self.db.append_message(
                    room_id,
                    "system",
                    Some(&agent.id),
                    &agent.name,
                    note,
                    &meta.to_string(),
                    0,
                    0,
                )?;
                self.emit_event("room.message", serde_json::to_value(&message)?);
                self.set_phase(agent, Some(room_id), "paused", "sleepy");
                self.emit_event(
                    "agent.turn",
                    json!({ "roomId": room_id, "agentId": agent.id, "goalId": goal_id, "phase": "paused" }),
                );
                Ok(vec![message])
            }
            Err(NubiError::Cancelled) => {
                let note = "Tarefa cancelada.";
                let meta = json!({
                    "stopped": true,
                    "goalId": goal_id,
                    "providerId": provider.id,
                    "model": effective_agent.model,
                    "durationMs": elapsed_ms()
                });
                let message = self.db.append_message(
                    room_id,
                    "system",
                    Some(&agent.id),
                    &agent.name,
                    note,
                    &meta.to_string(),
                    0,
                    0,
                )?;
                self.emit_event("room.message", serde_json::to_value(&message)?);
                self.set_phase(agent, Some(room_id), "idle", "idle");
                self.emit_event(
                    "agent.turn",
                    json!({ "roomId": room_id, "agentId": agent.id, "goalId": goal_id, "phase": "stopped" }),
                );
                Ok(vec![message])
            }
            Err(err) => {
                // A real diagnostic, never a made-up answer: say exactly why the provider failed.
                let reason = err.to_string();
                let failure_kind = crate::providers::classify_provider_error(&err);
                let error_code = failure_kind.map(|k| k.code());
                match failure_kind {
                    Some(crate::providers::ProviderFailureKind::BillingRequired) => {
                        let _ = self.db.update_provider_health(&provider.id, "billing_required");
                    }
                    Some(crate::providers::ProviderFailureKind::ModelBlocked) => {
                        let _ = self.db.update_provider_health(&provider.id, "blocked");
                    }
                    _ => {}
                }
                let diagnostic = if matches!(err, NubiError::Provider(_)) {
                    match failure_kind {
                        Some(crate::providers::ProviderFailureKind::BillingRequired)
                        | Some(crate::providers::ProviderFailureKind::ModelBlocked) => {
                            format!(
                                "**{}** parou imediatamente para evitar novas tentativas sem efeito ({} · `{}`).\n\n{reason}",
                                agent.name, provider.display_name, effective_agent.model
                            )
                        }
                        _ => format!(
                            "**{}** could not answer just now.\n\n{reason}\n\nOpen **AI Providers** to check **{}** (`{}`), then use **Test Conversation**.",
                            agent.name, provider.display_name, effective_agent.model
                        ),
                    }
                } else {
                    reason.clone()
                };
                let meta = json!({
                    "error": true,
                    "errorCode": error_code,
                    "goalId": goal_id,
                    "providerId": provider.id,
                    "model": effective_agent.model,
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
                    json!({
                        "roomId": room_id,
                        "agentId": agent.id,
                        "goalId": goal_id,
                        "phase": "failed",
                        "error": reason,
                        "errorCode": error_code,
                    }),
                );
                Ok(vec![message])
            }
        }
    }

    /// Executes a batch of tasks across agents in dependency waves (`tokio::task::JoinSet`).
    /// Independent tasks run in parallel; dependent tasks wait for upstream deliverables,
    /// receive authorized read-only copies via `share_dependencies`, and when any item
    /// declares `deliver`, the coordinator verifies the consolidated project folder.
    pub async fn dispatch_parallel_tasks(
        &self,
        room_id: Option<String>,
        items: Vec<ParallelTaskItemInput>,
    ) -> NubiResult<Vec<AgentTask>> {
        if items.is_empty() {
            return Err(NubiError::Validation("At least one task is required".into()));
        }

        let group_id = format!("parallel-{}", &Uuid::new_v4().to_string()[..8]);
        let concurrency = self.budget()?.parallelism;

        // Build canonical keys for dependency resolution (supports explicit id, title, or agent_id).
        let keys: Vec<String> = items
            .iter()
            .enumerate()
            .map(|(idx, item)| {
                item.id
                    .as_deref()
                    .map(str::trim)
                    .filter(|s| !s.is_empty())
                    .map(str::to_owned)
                    .unwrap_or_else(|| format!("task-{idx}"))
            })
            .collect();
        let mut key_to_idx: HashMap<String, usize> = HashMap::new();
        for (idx, k) in keys.iter().enumerate() {
            if key_to_idx.insert(k.to_lowercase(), idx).is_some() {
                return Err(NubiError::Validation(format!("Duplicate task id: {k}")));
            }
        }
        let resolve_dep = |dep: &str| -> Option<usize> {
            let needle = dep.trim().to_lowercase();
            if needle.is_empty() {
                return None;
            }
            key_to_idx.get(&needle).copied().or_else(|| {
                items.iter().position(|item| {
                    item.title.eq_ignore_ascii_case(needle.as_str())
                        || item.deliver.iter().any(|d| d.trim().eq_ignore_ascii_case(needle.as_str()))
                })
            })
        };

        let mut dep_indices: Vec<Vec<usize>> = Vec::with_capacity(items.len());
        for (idx, item) in items.iter().enumerate() {
            let mut resolved = Vec::new();
            for dep in &item.depends_on {
                let target = resolve_dep(dep).ok_or_else(|| {
                    NubiError::Validation(format!(
                        "Task '{}' depends on unknown task or artifact '{dep}'",
                        item.title
                    ))
                })?;
                if target == idx {
                    return Err(NubiError::Validation(format!(
                        "Task '{}' cannot depend on itself",
                        item.title
                    )));
                }
                if !resolved.contains(&target) {
                    resolved.push(target);
                }
            }
            dep_indices.push(resolved);
        }

        // Cycle check via topological count.
        let mut state: Vec<u8> = vec![0; items.len()]; // 0=pending, 1=running, 2=completed, 3=failed
        let mut created_tasks: Vec<(AgentProfile, AgentTask)> = Vec::with_capacity(items.len());
        let mut created_ids = Vec::with_capacity(items.len());
        for item in &items {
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
            created_tasks.push((agent, task));
        }

        let coordinator_agent = items
            .iter()
            .find_map(|item| item.consolidate_in_agent_id.as_deref().filter(|s| !s.trim().is_empty()))
            .map(|id| self.db.get_agent(id))
            .transpose()?
            .unwrap_or_else(|| created_tasks[0].0.clone());
        let any_deliverables = items.iter().any(|item| !item.deliver.is_empty());

        let mut join_set: JoinSet<(usize, String, bool)> = JoinSet::new();
        let mut active_tasks: HashMap<Id, (usize, String)> = HashMap::new();
        let mut first_error = None;

        loop {
            // Mark tasks whose dependency failed as failed immediately.
            let mut progressed = false;
            for idx in 0..items.len() {
                if state[idx] != 0 {
                    continue;
                }
                if let Some(failed_dep) = dep_indices[idx].iter().copied().find(|&d| state[d] == 3) {
                    let msg = format!(
                        "Blocked by failed dependency: {}",
                        items[failed_dep].title
                    );
                    let _ = self
                        .db
                        .update_task_state(&created_tasks[idx].1.id, "failed", Some(&msg));
                    state[idx] = 3;
                    progressed = true;
                }
            }

            // Launch ready tasks up to concurrency.
            for idx in 0..items.len() {
                if join_set.len() >= concurrency {
                    break;
                }
                if state[idx] != 0 {
                    continue;
                }
                if !dep_indices[idx].iter().all(|&d| state[d] == 2) {
                    continue;
                }
                state[idx] = 1;
                progressed = true;

                let (agent, task) = created_tasks[idx].clone();
                let item = items[idx].clone();
                let dep_artifacts: Vec<String> = dep_indices[idx]
                    .iter()
                    .flat_map(|&d| {
                        if !items[d].deliver.is_empty() {
                            items[d].deliver.clone()
                        } else {
                            vec![items[d].title.clone()]
                        }
                    })
                    .collect();

                let core = self.clone();
                let room = room_id.clone();
                let coordinator = coordinator_agent.clone();
                let group = group_id.clone();
                let task_id = task.id.clone();
                let tracked_task_id = task_id.clone();
                let handle = join_set.spawn(async move {
                    let key = format!("{}:{}", turn_scope(room.as_deref()), agent.id);
                    let _gate = core.turn_gate(&key).await;
                    let turn = core.register_turn(&key);
                    let _ = core.db.update_task_state(&task.id, "running", None);
                    core.set_phase(&agent, room.as_deref(), "thinking", "thinking");
                    core.emit_event(
                        "task.updated",
                        json!({
                            "taskId": task.id,
                            "agentId": agent.id,
                            "title": task.title,
                            "status": "running"
                        }),
                    );

                    // Share upstream authorized artifacts before running this dependent task.
                    let shared_note = if !dep_artifacts.is_empty() {
                        match core.share_dependencies(&coordinator, &agent, &group, &dep_artifacts) {
                            Ok(note) => note,
                            Err(err) => {
                                let _ = core.db.update_task_state(&task.id, "failed", Some(&err.to_string()));
                                if core.release_turn(&key, &turn.cancel) {
                                    core.set_phase(&agent, room.as_deref(), "idle", "alert");
                                }
                                core.emit_event(
                                    "task.updated",
                                    json!({
                                        "taskId": task.id,
                                        "agentId": agent.id,
                                        "title": task.title,
                                        "status": "failed"
                                    }),
                                );
                                return (idx, task_id, false);
                            }
                        }
                    } else {
                        String::new()
                    };

                    let deliver_note = if item.deliver.is_empty() {
                        String::new()
                    } else {
                        format!(
                            "\n\nRequired workspace file deliverable(s): {}. Write non-empty files with those exact relative paths.",
                            item.deliver.join(", ")
                        )
                    };
                    let full_instructions = format!("{}{}{}", task.instructions, shared_note, deliver_note);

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

                    let provider = core.resolve_agent_provider(&agent);
                    let mut finished = "failed";
                    match provider {
                        Ok((prov, effective_model)) => {
                            let mut effective_agent = agent.clone();
                            effective_agent.provider_id = prov.id.clone();
                            effective_agent.model = effective_model;
                            let result = match core.build_agent_system_prompt(
                                &effective_agent,
                                &[],
                                &full_instructions,
                                room.as_deref(),
                            ) {
                                Ok(system_prompt) => {
                                    let turns = vec![
                                        ChatTurn {
                                            role: "system".into(),
                                            content: system_prompt,
                                        },
                                        ChatTurn {
                                            role: "user".into(),
                                            content: format!(
                                                "Task: {}\n\nInstructions:\n{}",
                                                task.title, full_instructions
                                            ),
                                        },
                                    ];
                                    core.execute_goal(
                                        &effective_agent,
                                        &prov,
                                        turns,
                                        &full_instructions,
                                        room.as_deref(),
                                        &[],
                                        0,
                                        &turn.cancel,
                                        &on_delta,
                                        None,
                                    )
                                    .await
                                }
                                Err(error) => Err(error),
                            };
                            match result {
                                Ok(out) => {
                                    if out.stopped || out.truncated {
                                        let _ = core.db.update_task_state(
                                            &task.id,
                                            "failed",
                                            Some("Stopped before the answer was complete."),
                                        );
                                    } else if !item.deliver.is_empty() {
                                        match core.collect_deliverables(
                                            &coordinator,
                                            &agent,
                                            &group,
                                            &task.title,
                                            &item.deliver,
                                        ) {
                                            Ok(collected) => {
                                                finished = "completed";
                                                let note = format!(
                                                    "{}\n\nCollected artifacts: {}",
                                                    out.content,
                                                    serde_json::to_string(&collected).unwrap_or_default()
                                                );
                                                let _ = core.db.update_task_state(&task.id, "completed", Some(&note));
                                            }
                                            Err(err) => {
                                                let _ = core.db.update_task_state(&task.id, "failed", Some(&err.to_string()));
                                            }
                                        }
                                    } else {
                                        finished = "completed";
                                        let _ = core
                                            .db
                                            .update_task_state(&task.id, "completed", Some(&out.content));
                                    }
                                    if finished == "completed" {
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
                        core.set_phase(&agent, room.as_deref(), "idle", if finished == "completed" { "happy" } else { "alert" });
                    }
                    core.emit_event(
                        "task.updated",
                        json!({
                            "taskId": task.id,
                            "agentId": agent.id,
                            "title": task.title,
                            "status": finished
                        }),
                    );
                    (idx, task_id, finished == "completed")
                });
                active_tasks.insert(handle.id(), (idx, tracked_task_id));
            }

            if let Some(joined) = join_set.join_next_with_id().await {
                match joined {
                    Ok((id, (idx, task_id, ok))) => {
                        active_tasks.remove(&id);
                        state[idx] = if ok { 2 } else { 3 };
                        let _ = task_id;
                    }
                    Err(error) => {
                        let message = format!("Parallel task terminated unexpectedly: {error}");
                        if let Some((idx, task_id)) = active_tasks.remove(&error.id()) {
                            state[idx] = 3;
                            let _ = self.db.update_task_state(&task_id, "failed", Some(&message));
                        }
                        if first_error.is_none() {
                            first_error = Some(NubiError::Provider(message));
                        }
                    }
                }
            } else if state.iter().any(|&s| s == 0) {
                if !progressed {
                    return Err(NubiError::Validation(
                        "Cyclic dependency detected among parallel tasks".into(),
                    ));
                }
            } else {
                break;
            }
        }

        if let Some(error) = first_error {
            return Err(error);
        }

        if any_deliverables && state.iter().all(|&s| s == 2) {
            self.integrate_project(&coordinator_agent, &group_id, None)?;
        }

        let all = self.db.list_tasks()?;
        Ok(all
            .into_iter()
            .filter(|task| created_ids.contains(&task.id))
            .collect())
    }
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
            None => { unparsed += 1; rest = ""; break; },
        };
        let json = block.trim().trim_start_matches("json").trim();
        match super::parse_action_directive(json) {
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
    use axum::{routing::post, Json, Router};
    use serde_json::Value;
    use std::sync::atomic::AtomicUsize;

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
        assert!(directives.is_empty());
        assert_eq!(unparsed, 1);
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

    #[tokio::test]
    async fn team_and_parallel_tasks_respect_configured_concurrency() {
        std::env::set_var("NUBI_DISABLE_OS_KEYCHAIN", "1");
        let tmp = tempfile::tempdir().unwrap();
        let core = NubiCore::initialize(tmp.path().to_owned()).unwrap();
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let base_url = format!("http://{}", listener.local_addr().unwrap());
        let active = Arc::new(AtomicUsize::new(0));
        let peak = Arc::new(AtomicUsize::new(0));
        let app = Router::new().route(
            "/chat/completions",
            post({
                let active = active.clone();
                let peak = peak.clone();
                move |Json(_request): Json<Value>| {
                    let active = active.clone();
                    let peak = peak.clone();
                    async move {
                        let current = active.fetch_add(1, Ordering::SeqCst) + 1;
                        peak.fetch_max(current, Ordering::SeqCst);
                        tokio::time::sleep(std::time::Duration::from_millis(100)).await;
                        active.fetch_sub(1, Ordering::SeqCst);
                        Json(json!({"choices":[{"message":{"content":"Done."},"finish_reason":"stop"}]}))
                    }
                }
            }),
        );
        let server = tokio::spawn(async move { axum::serve(listener, app).await.unwrap() });
        let mut provider = core.db.get_provider("lm-studio", |_| false).unwrap();
        provider.base_url = base_url;
        core.db
            .update_provider(&UpdateProviderInput {
                id: provider.id.clone(),
                auth_mode: "local_no_auth".into(),
                base_url: provider.base_url.clone(),
                binary_command: String::new(),
                default_model: "parallel-test".into(),
                enabled: true,
                api_secret: None,
                idle_timeout_secs: None,
            })
            .unwrap();
        let budget = crate::orchestrator::session::Budget {
            mode: "custom".into(),
            parallelism: 2,
            ..Default::default()
        };
        core.db
            .set_setting("goal_budget", &serde_json::to_string(&budget).unwrap())
            .unwrap();

        let mut agents = Vec::new();
        for index in 0..4 {
            let mut agent = core.db.test_agent(&core.workspaces);
            agent.name = format!("Worker {index}");
            agent.provider_id = provider.id.clone();
            agent.model = "parallel-test".into();
            agents.push(
                core.db
                    .update_agent(&agent.id, serde_json::from_value(json!(agent)).unwrap())
                    .unwrap(),
            );
        }
        let items = agents
            .iter()
            .map(|agent| ParallelTaskItemInput {
                id: None,
                agent_id: agent.id.clone(),
                title: format!("Task for {}", agent.name),
                instructions: "Complete this small task.".into(),
                depends_on: Vec::new(),
                deliver: Vec::new(),
                consolidate_in_agent_id: None,
            })
            .collect();
        let tasks = core.dispatch_parallel_tasks(None, items).await.unwrap();
        assert_eq!(tasks.len(), 4);
        assert!(tasks.iter().all(|task| task.status == "completed"));
        assert_eq!(peak.load(Ordering::SeqCst), 2);

        peak.store(0, Ordering::SeqCst);
        let room = core
            .db
            .create_room(CreateRoomInput {
                title: "Parallel team".into(),
                kind: "group".into(),
                goal: String::new(),
                agent_ids: agents.iter().map(|agent| agent.id.clone()).collect(),
            })
            .unwrap();
        core.send_room_message(&room.id, "@team reply with done")
            .await
            .unwrap();
        assert_eq!(peak.load(Ordering::SeqCst), 2);
        server.abort();
    }
}
