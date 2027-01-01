// Copyright 2026 Nubi Contributors
// SPDX-License-Identifier: Apache-2.0

use crate::models::*;
use crate::orchestrator::NubiCore;
use crate::protocols::{discover_mcp_tools, invoke_mcp_tool};
use crate::providers::{execute_provider_turn, probe_provider_health, ChatTurn};
use crate::security::{constant_time_eq, generate_remote_token};
use crate::system_tools::{
    execute_authorized_computer_action, github_create_issue, github_list_repo_items,
    inspect_web_url, read_system_snapshot,
};
use axum::{
    extract::{
        ws::{Message, WebSocket, WebSocketUpgrade},
        ConnectInfo, State,
    },
    http::{header, HeaderMap, HeaderValue, Method, StatusCode},
    response::IntoResponse,
    routing::{get, post},
    Json, Router,
};
use futures_util::{SinkExt, StreamExt};
use serde::Deserialize;
use serde_json::{json, Value};
use std::collections::HashMap;
use std::net::{IpAddr, SocketAddr};
use std::path::PathBuf;
use std::sync::atomic::Ordering;
use std::time::{Duration, Instant};
use tower_http::cors::{AllowOrigin, CorsLayer};

/// Largest single RPC payload accepted over the WebSocket, in bytes.
const MAX_WS_RPC_BYTES: usize = 256 * 1024;

#[derive(Debug, Deserialize)]
pub struct RpcRequest {
    pub command: String,
    #[serde(default)]
    pub args: Value,
}

/// Unified command dispatcher shared by both Tauri IPC and the authenticated remote HTTP/WebSocket gateway.
/// Ensures 100% feature parity across desktop native and remote authenticated sessions with zero code duplication.
pub async fn dispatch_rpc_command(core: &NubiCore, cmd: &str, args: Value) -> NubiResult<Value> {
    match cmd {
        "get_system_snapshot" => Ok(serde_json::to_value(read_system_snapshot())?),
        "list_agents" => Ok(serde_json::to_value(core.db.list_agents()?)?),
        "create_first_agent" => {
            let nickname = opt_str(&args, "nickname").unwrap_or_default();
            let input: CreateAgentInput = serde_json::from_value(args)?;
            let provider = core.db.get_provider(&input.provider_id, |k| core.vault.has_secret(k))?;
            if !provider.enabled || provider.last_status != "ready" {
                return Err(NubiError::Validation("Check the provider connection first".into()));
            }
            let created = core.db.create_first_agent(input, &core.workspaces, &nickname)?;
            let _ = core.db.set_setting("default_provider_id", &provider.id);
            core.emit_event("agents.changed", serde_json::to_value(&created)?);
            Ok(serde_json::to_value(created)?)
        }
        "create_agent" => {
            let input: CreateAgentInput = serde_json::from_value(args)?;
            let created = core.db.create_agent(input, &core.workspaces)?;
            core.emit_event("agents.changed", serde_json::to_value(&created)?);
            Ok(serde_json::to_value(created)?)
        }
        "update_agent" => {
            let id = req_str(&args, "id")?;
            let input: CreateAgentInput =
                serde_json::from_value(args.get("input").cloned().unwrap_or(Value::Null))?;
            let updated = core.db.update_agent(&id, input)?;
            core.emit_event("agents.changed", serde_json::to_value(&updated)?);
            Ok(serde_json::to_value(updated)?)
        }
        "delete_agent" => {
            let id = req_str(&args, "id")?;
            core.db.delete_agent(&id)?;
            core.db
                .record_audit("user", "agent.delete", &id, "Deleted agent profile", "warn")?;
            Ok(json!({ "deleted": true }))
        }
        "generate_team_blueprint" => {
            let req: TeamBlueprintRequest = serde_json::from_value(args)?;
            let (bp, reason) = crate::creator::generate_team_blueprint(core, req).await?;
            let mut response = serde_json::to_value(bp)?;
            if let Some(reason) = reason {
                response["fallbackReason"] = json!(reason);
            }
            Ok(response)
        }
        "activate_team_blueprint" => {
            let req: ActivateBlueprintRequest = serde_json::from_value(args)?;
            let res = crate::creator::activate_team_blueprint(core, req)?;
            Ok(serde_json::to_value(res)?)
        }
        "list_providers" => Ok(serde_json::to_value(
            core.db.list_providers(|k| core.vault.has_secret(k))?,
        )?),
        "update_provider" => {
            let input: UpdateProviderInput = serde_json::from_value(args)?;
            let prev = core
                .db
                .get_provider(&input.id, |k| core.vault.has_secret(k))
                .ok();
            let secret_changed = input
                .api_secret
                .as_ref()
                .is_some_and(|s| !s.trim().is_empty());
            if let Some(ref secret) = input.api_secret {
                if !secret.trim().is_empty() {
                    core.vault
                        .set_secret(&format!("provider:{}", input.id), secret.trim())?;
                }
            }
            core.db.update_provider(&input)?;
            let config_changed = prev.as_ref().is_some_and(|p| {
                p.base_url != input.base_url
                    || p.auth_mode != input.auth_mode
                    || p.default_model != input.default_model
                    || p.binary_command != input.binary_command
            });
            if secret_changed || config_changed {
                let _ = core
                    .db
                    .delete_settings_with_prefix(&format!("provider_inference_ok:{}:", input.id));
            }
            core.db.record_audit(
                "user",
                "provider.update",
                &input.id,
                "Updated provider adapter settings",
                "security",
            )?;
            let updated = core
                .db
                .get_provider(&input.id, |k| core.vault.has_secret(k))?;
            core.emit_event("agents.changed", json!({ "providerId": input.id }));
            Ok(serde_json::to_value(updated)?)
        }
        "clear_provider_secret" => {
            let id = req_str(&args, "id")?;
            core.vault.delete_secret(&format!("provider:{id}"))?;
            let _ = core
                .db
                .delete_settings_with_prefix(&format!("provider_inference_ok:{id}:"));
            let _ = core
                .db
                .delete_settings_with_prefix(&format!("provider_models:{id}"));
            core.db.update_provider_health(&id, "unverified")?;
            core.db.record_audit(
                "user",
                "provider.clear_secret",
                &id,
                "Removed stored credential from secure vault",
                "security",
            )?;
            core.emit_event("agents.changed", json!({ "providerId": id }));
            Ok(json!({ "cleared": true }))
        }
        "probe_provider" => {
            let id = req_str(&args, "id")?;
            let provider = core.db.get_provider(&id, |k| core.vault.has_secret(k))?;
            let mut report = probe_provider_health(&provider, &core.vault).await;
            hydrate_inference_verification(core, &provider, &mut report);
            if !report.available_models.is_empty() {
                if let Ok(raw) = serde_json::to_string(&report.available_models) {
                    let _ = core.db.set_setting(&format!("provider_models:{id}"), &raw);
                }
            }
            let status_tag = probe_status_tag(&report);
            core.db.update_provider_health(&id, status_tag)?;
            core.emit_event("agents.changed", json!({ "providerId": id }));
            Ok(serde_json::to_value(report)?)
        }
        "refresh_provider_models" => {
            let id = req_str(&args, "id")?;
            let provider = core.db.get_provider(&id, |k| core.vault.has_secret(k))?;
            let mut report = crate::providers::refresh_provider_models(&provider, &core.vault).await;
            hydrate_inference_verification(core, &provider, &mut report);
            if !report.available_models.is_empty() {
                if let Ok(raw) = serde_json::to_string(&report.available_models) {
                    let _ = core.db.set_setting(&format!("provider_models:{id}"), &raw);
                }
            }
            let status_tag = probe_status_tag(&report);
            core.db.update_provider_health(&id, status_tag)?;
            core.emit_event("agents.changed", json!({ "providerId": id }));
            Ok(json!({
                "providerId": id,
                "models": report.available_models,
                "catalogSupported": report.catalog_supported,
                "modelAvailable": report.model_available,
                "status": status_tag,
                "summary": report.summary,
                "checkedAt": report.checked_at,
                "report": report,
            }))
        }
        "get_provider_models" => {
            let id = req_str(&args, "id")?;
            let models: Vec<String> = core
                .db
                .get_setting(&format!("provider_models:{id}"))?
                .and_then(|raw| serde_json::from_str(&raw).ok())
                .unwrap_or_default();
            Ok(json!({ "providerId": id, "models": models }))
        }
        "test_provider_turn" => {
            // A real one-line conversation with the provider: the only check that proves chat works.
            let id = req_str(&args, "id")?;
            let model = opt_str(&args, "model");
            let provider = core.db.get_provider(&id, |k| core.vault.has_secret(k))?;
            let effective_model = model
                .clone()
                .filter(|m| !m.trim().is_empty())
                .unwrap_or_else(|| provider.default_model.clone());
            let scratch = core.app_data_dir.join("tmp").join("provider-tests");
            std::fs::create_dir_all(&scratch)?;
            let turns = vec![
                ChatTurn {
                    role: "system".into(),
                    content: "You are a friendly assistant. Answer in one short sentence.".into(),
                },
                ChatTurn {
                    role: "user".into(),
                    content: "To prove you are listening, reply with exactly one word: pong".into(),
                },
            ];
            let started = std::time::Instant::now();
            let latency_ms = || started.elapsed().as_millis() as u64;
            // A test can take as long as any turn (a slow model, a long wait), so it is a
            // stoppable turn like the others: AI Providers offers Stop while it runs.
            let key = format!("provider-test:{id}");
            let turn = core.register_turn(&key);
            let outcome = execute_provider_turn(
                &provider,
                model.as_deref().unwrap_or_default(),
                &turns,
                &scratch,
                &core.vault,
                turn.cancel_token(),
                &|_| {},
            )
            .await;
            core.release_turn(&key, turn.cancel_token());
            Ok(match outcome {
                Ok(out) => {
                    let _ = core.db.set_setting(
                        &format!("provider_inference_ok:{id}:{}", effective_model.trim()),
                        &chrono::Utc::now().to_rfc3339(),
                    );
                    let _ = core.db.update_provider_health(&id, "ready");
                    core.emit_event("agents.changed", json!({ "providerId": id }));
                    json!({
                        "ok": true,
                        "reply": out.content,
                        "model": effective_model,
                        "transport": out.transport_used,
                        "latencyMs": latency_ms(),
                        "firstTokenMs": out.first_token_ms,
                        "promptTokens": out.prompt_tokens,
                        "completionTokens": out.completion_tokens,
                        "idleTimeoutSecs": provider.idle_timeout_secs,
                    })
                }
                Err(err) => {
                    let stopped = matches!(&err, NubiError::Cancelled);
                    let failure_kind = if stopped {
                        None
                    } else {
                        crate::providers::classify_provider_error(&err)
                    };
                    match failure_kind {
                        Some(crate::providers::ProviderFailureKind::BillingRequired) => {
                            let _ = core.db.update_provider_health(&id, "billing_required");
                            core.emit_event("agents.changed", json!({ "providerId": id }));
                        }
                        Some(crate::providers::ProviderFailureKind::ModelBlocked) => {
                            let _ = core.db.update_provider_health(&id, "blocked");
                            core.emit_event("agents.changed", json!({ "providerId": id }));
                        }
                        _ => {}
                    }
                    json!({
                        "ok": false,
                        // A test the user stopped is not a provider failure; the UI says so differently.
                        "stopped": stopped,
                        "errorCode": failure_kind.map(|k| k.code()),
                        "model": effective_model,
                        "error": err.to_string(),
                        "latencyMs": latency_ms(),
                        "idleTimeoutSecs": provider.idle_timeout_secs,
                    })
                }
            })
        }
        "is_local_request" => Ok(json!(NubiCore::is_local_request(&req_str(&args, "text")?))),
        "personal_room" => {
            if let Some(room) = existing_personal_room(core)? {
                return Ok(json!(room));
            }
            // Opening the app must never create an agent or select an unrelated room.
            if args.get("existingOnly").and_then(Value::as_bool) == Some(true) {
                return Ok(Value::Null);
            }
            let allow_pending = args.get("allowPending").and_then(Value::as_bool) == Some(true);
            let room = ensure_personal_room(core, allow_pending, None)?;
            Ok(json!(room))
        }
        "temporary_message"=>{
            let agent=core.db.get_agent(&req_str(&args,"agentId")?)?;
            let (p, effective_model)=core.resolve_agent_provider(&agent)?;
            if !matches!(p.id.as_str(),"ollama"|"openai-compatible"|"lm-studio"|"grok"|"kimi-code"){
                return Err(NubiError::Validation("Temporary chat needs an HTTP provider".into()))
            }
            let input=req_str(&args,"content")?;
            crate::storage::reject_secret(&input)?;
            let turns=[ChatTurn{role:"system".into(),content:"Temporary single-turn chat. No tools or memory available. Never claim actions.".into()},ChatTurn{role:"user".into(),content:input}];
            let key=format!("temporary:{}",agent.id);
            let active=core.register_turn(&key);
            let result=execute_provider_turn(&p,&effective_model,&turns,std::path::Path::new(&agent.workspace_path),&core.vault,active.cancel_token(),&|_|{}).await;
            core.release_turn(&key,active.cancel_token());
            Ok(json!(result?.content))
        }
        "goal_budget"=>Ok(json!(core.budget()?)),
        "set_goal_budget"=>{
            let b=serde_json::from_value::<crate::orchestrator::session::Budget>(args)?.validated()?;
            core.db.set_setting("goal_budget",&serde_json::to_string(&b)?)?;
            Ok(json!(b))
        }
        "goal_runs" => {
            let room_id = req_str(&args, "roomId")?;
            let include_finished = args
                .get("includeFinished")
                .and_then(Value::as_bool)
                .unwrap_or(false);
            if include_finished {
                Ok(json!(core.db.recent_checkpoints(&room_id, 20)?))
            } else {
                Ok(json!(core.db.checkpoints(&room_id)?))
            }
        }
        "pause_goal"=>{
            let room_id = req_str(&args, "roomId")?;
            let goal_id = opt_str(&args, "goalId");
            Ok(json!(core.pause_room_goal(&room_id, goal_id.as_deref())))
        },
        "resume_goal" => {
            let id = opt_str(&args, "id");
            let room_id = opt_str(&args, "roomId");
            Ok(json!(
                core.resume_room_or_id(id.as_deref(), room_id.as_deref())
                    .await?
            ))
        }
        "cancel_turns" => {
            let room_id = opt_str(&args, "roomId");
            let goal_id = opt_str(&args, "goalId");
            Ok(json!({ "cancelled": core.cancel_turns_scoped(room_id.as_deref(), goal_id.as_deref()) }))
        }
        "list_active_turns" => {
            let room_id = opt_str(&args, "roomId");
            Ok(serde_json::to_value(
                core.active_turn_views(room_id.as_deref()),
            )?)
        }
        "list_rooms" => Ok(serde_json::to_value(core.db.list_rooms()?)?),
        "create_room" => {
            let input: CreateRoomInput = serde_json::from_value(args)?;
            let room = core.db.create_room(input)?;
            core.emit_event(
                "rooms.changed",
                json!({ "roomId": room.id, "action": "created" }),
            );
            Ok(serde_json::to_value(room)?)
        }
        "delete_room" => {
            let room_id = req_str(&args, "roomId")?;
            core.cancel_turns_scoped(Some(&room_id), None);
            core.db.delete_room(&room_id)?;
            core.emit_event(
                "rooms.changed",
                json!({ "roomId": room_id, "action": "deleted" }),
            );
            Ok(json!({ "deleted": true }))
        }
        "list_messages" => {
            let room_id = req_str(&args, "roomId")?;
            Ok(serde_json::to_value(core.db.list_messages(&room_id)?)?)
        }
        "send_room_message" => {
            let room_id = req_str(&args, "roomId")?;
            let content = req_str(&args, "content")?;
            let msgs = core.send_room_message(&room_id, &content).await?;
            Ok(serde_json::to_value(msgs)?)
        }
        "list_memories" => {
            let agent_id = opt_str(&args, "agentId");
            let query = opt_str(&args, "query");
            let mut memories = core.db.query_memories(
                agent_id.as_deref(),
                query.as_deref(),
                50,
            )?;
            let cognitive = core.memory.query_memories(
                query.as_deref(),
                None,
                agent_id.as_deref(),
                None,
                None,
                None,
                50,
                false,
            )?;
            for item in cognitive {
                memories.push(MemoryEntry {
                    id: item.memory.id,
                    agent_id: item.memory.agent_id,
                    category: item.memory.category,
                    content: item.memory.content,
                    tags: item.memory.tags,
                    importance: item.memory.importance,
                    created_at: item.memory.created_at,
                    store: "cognitive".into(),
                    source: Some(format!("{:?}", item.memory.source).to_lowercase()),
                    memory_type: Some(item.memory.memory_type.as_str().to_string()),
                });
            }
            memories.truncate(80);
            Ok(serde_json::to_value(memories)?)
        }
        "list_memory_reviews" => {
            let items: Vec<Value> = core
                .memory
                .list_review_memories()?
                .into_iter()
                .map(|m| {
                    json!({
                        "id": m.id,
                        "content": m.content,
                        "category": m.category,
                        "createdAt": m.created_at,
                        "reason": m.metadata.pointer("/review/reason").cloned().unwrap_or(Value::Null),
                        "flaggedAt": m.metadata.pointer("/review/flagged_at").cloned().unwrap_or(Value::Null),
                    })
                })
                .collect();
            Ok(json!(items))
        }
        "resolve_memory_review" => {
            let id = req_str(&args, "id")?;
            let keep = args.get("keep").and_then(Value::as_bool).unwrap_or(false);
            core.memory.resolve_review(&id, keep)?;
            Ok(json!({ "resolved": true, "kept": keep }))
        }
        "audit_memories" => Ok(json!({ "flagged": core.memory.audit_legacy_lessons()? })),
        "store_memory" => {
            let agent_id = opt_str(&args, "agentId");
            let category = opt_str(&args, "category").unwrap_or_else(|| "fact".into());
            let content = req_str(&args, "content")?;
            let tags: Vec<String> = args
                .get("tags")
                .and_then(|v| serde_json::from_value(v.clone()).ok())
                .unwrap_or_default();
            let importance = args.get("importance").and_then(Value::as_i64).unwrap_or(3) as i32;
            let mem =
                core.db
                    .store_memory(agent_id.as_deref(), &category, &content, tags, importance)?;
            Ok(serde_json::to_value(mem)?)
        }
        "edit_memory"=>{
            let id = req_str(&args,"id")?;
            let content = req_str(&args,"content")?;
            match core.db.edit_memory(&id, &content) {
                Err(NubiError::NotFound(_)) => core.memory.update_memory(&id, crate::memory::MemoryUpdate { content: Some(content), ..Default::default() })?,
                result => result?,
            }
            Ok(json!(true))
        }
        "memory_privacy"=>{
            if let Some(off)=args["disabled"].as_bool(){core.db.set_setting("memory_off",if off{"true"}else{"false"})?}
            Ok(json!(core.db.get_setting("memory_off")?.as_deref()==Some("true")))
        }
        "delete_memory" => {
            let id = req_str(&args, "id")?;
            let _ = core.db.delete_memory(&id);
            let _ = core.memory.delete_memory(&id, true);
            Ok(json!({ "deleted": true }))
        }
        "list_skill_proposals" => Ok(serde_json::to_value(core.db.list_pending_skill_proposals()?)?),
        "resolve_skill_proposal" => {
            let id = req_str(&args, "id")?;
            let accept = args.get("accept").and_then(Value::as_bool).unwrap_or(false);
            Ok(serde_json::to_value(core.db.resolve_skill_proposal(&id, accept)?)?)
        }
        "list_tasks" => Ok(serde_json::to_value(core.db.list_tasks()?)?),
        "dispatch_parallel_tasks" => {
            let room_id = opt_str(&args, "roomId");
            let items: Vec<ParallelTaskItemInput> =
                serde_json::from_value(args.get("items").cloned().unwrap_or(Value::Array(vec![])))?;
            let res = core.dispatch_parallel_tasks(room_id, items).await?;
            Ok(serde_json::to_value(res)?)
        }
        "list_workspace_files" => {
            let agent_id = req_str(&args, "agentId")?;
            let rel_dir = opt_str(&args, "relativeDir").unwrap_or_default();
            let agent = core.db.get_agent(&agent_id)?;
            let files = core
                .workspaces
                .list_files(&PathBuf::from(&agent.workspace_path), &rel_dir)?;
            Ok(serde_json::to_value(files)?)
        }
        "download_pdf"=>{
            use base64::Engine;
            let a=core.db.get_agent(&req_str(&args,"agentId")?)?;
            let file=req_str(&args,"file")?;
            let path=core.workspaces.resolve_confined_path(std::path::Path::new(&a.workspace_path),&file)?;
            if !file.ends_with(".pdf")||path.metadata()?.len()>8*1024*1024{return Err(NubiError::Validation("Invalid PDF".into()))}
            let bytes=std::fs::read(path)?;
            if !bytes.starts_with(b"%PDF-"){return Err(NubiError::Validation("Invalid PDF".into()))}
            Ok(json!(base64::engine::general_purpose::STANDARD.encode(bytes)))
        }
        "read_workspace_file" => {
            let agent_id = req_str(&args, "agentId")?;
            let rel_path = req_str(&args, "relativePath")?;
            let agent = core.db.get_agent(&agent_id)?;
            let content = core
                .workspaces
                .read_text_file(&PathBuf::from(&agent.workspace_path), &rel_path)?;
            Ok(json!({ "content": content }))
        }
        "write_workspace_file" => {
            let agent_id = req_str(&args, "agentId")?;
            let rel_path = req_str(&args, "relativePath")?;
            let content = req_str(&args, "content")?;
            let agent = core.db.get_agent(&agent_id)?;
            let full = core.workspaces.write_text_file(
                &PathBuf::from(&agent.workspace_path),
                &rel_path,
                &content,
            )?;
            core.db
                .record_audit("user", "workspace.write", &rel_path, &full, "info")?;
            Ok(json!({ "savedPath": full }))
        }
        "upload_workspace_file" => {
            use base64::Engine;
            let agent_id = if let Some(aid) = opt_str(&args, "agentId").filter(|s| !s.trim().is_empty()) {
                aid
            } else if let Some(rid) = opt_str(&args, "roomId").filter(|s| !s.trim().is_empty()) {
                core.db
                    .get_room(&rid)?
                    .agent_ids
                    .into_iter()
                    .next()
                    .ok_or_else(|| NubiError::Validation("Room has no agent workspace".into()))?
            } else if let Some(room) = existing_personal_room(core)? {
                room.agent_ids
                    .into_iter()
                    .next()
                    .ok_or_else(|| NubiError::Validation("Personal room has no agent".into()))?
            } else {
                core.db
                    .list_agents()?
                    .into_iter()
                    .next()
                    .map(|a| a.id)
                    .ok_or_else(|| NubiError::Validation("No agent workspace exists yet".into()))?
            };
            let agent = core.db.get_agent(&agent_id)?;
            let raw_name = opt_str(&args, "relativePath")
                .or_else(|| opt_str(&args, "fileName"))
                .ok_or_else(|| NubiError::Validation("Missing fileName or relativePath".into()))?;
            let rel_path = if opt_str(&args, "relativePath").is_some() {
                raw_name
            } else {
                let safe_name: String = raw_name
                    .rsplit(['/', '\\'])
                    .next()
                    .unwrap_or(&raw_name)
                    .chars()
                    .filter(|c| c.is_alphanumeric() || matches!(c, '.' | '_' | '-' | ' '))
                    .collect();
                let safe_name = safe_name.trim().trim_matches('.');
                if safe_name.is_empty() {
                    return Err(NubiError::Validation("Invalid file name".into()));
                }
                format!("uploads/{safe_name}")
            };
            let bytes = if let Some(b64) = opt_str(&args, "contentBase64") {
                base64::engine::general_purpose::STANDARD
                    .decode(b64.trim())
                    .map_err(|e| NubiError::Validation(format!("Invalid base64 upload: {e}")))?
            } else if let Some(text) = opt_str(&args, "content") {
                text.into_bytes()
            } else {
                return Err(NubiError::Validation("Missing contentBase64 or content".into()));
            };
            let size_bytes = bytes.len();
            let saved = core.workspaces.write_bytes_file(
                &PathBuf::from(&agent.workspace_path),
                &rel_path,
                &bytes,
            )?;
            core.db
                .record_audit("user", "workspace.upload", &rel_path, &saved, "info")?;
            Ok(json!({ "relativePath": rel_path, "sizeBytes": size_bytes, "savedPath": saved }))
        }
        "delete_workspace_entry" => {
            let agent_id = req_str(&args, "agentId")?;
            let rel_path = req_str(&args, "relativePath")?;
            let agent = core.db.get_agent(&agent_id)?;
            core.workspaces
                .delete_entry(&PathBuf::from(&agent.workspace_path), &rel_path)?;
            core.db
                .record_audit("user", "workspace.delete", &rel_path, &agent.name, "warn")?;
            Ok(json!({ "deleted": true }))
        }
        "exec_workspace_terminal" => {
            let agent_id = req_str(&args, "agentId")?;
            let command = req_str(&args, "command")?;
            let agent = core.db.get_agent(&agent_id)?;
            let command_id =
                opt_str(&args, "commandId").unwrap_or_else(|| uuid::Uuid::new_v4().to_string());
            if command_id.len() > 64
                || !command_id
                    .chars()
                    .all(|character| character.is_ascii_alphanumeric() || character == '-')
            {
                return Err(NubiError::Validation("Invalid terminal command id".into()));
            }
            let key = format!("terminal:{command_id}:{}", agent.id);
            let turn = core.register_turn(&key);
            let workspace = PathBuf::from(&agent.workspace_path);
            let cwd = core
                .terminal_cwds
                .lock()
                .unwrap()
                .get(&agent.workspace_path)
                .cloned()
                .unwrap_or_else(|| workspace.clone());
            let (stdin_tx, stdin_rx) = tokio::sync::mpsc::unbounded_channel();
            core.terminal_stdin
                .lock()
                .unwrap()
                .insert(command_id.clone(), stdin_tx);
            let emit = core.clone();
            let agent_id_for_event = agent.id.clone();
            let command_id_for_event = command_id.clone();
            let result = crate::system_tools::run_workspace_terminal_session(
                &workspace,
                &cwd,
                &command,
                turn.cancel_token(),
                Some(stdin_rx),
                &move |stream, chunk| {
                    emit.emit_event(
                        "terminal.output",
                        json!({
                            "agentId": agent_id_for_event,
                            "commandId": command_id_for_event,
                            "stream": stream,
                            "chunk": chunk,
                        }),
                    );
                },
            )
            .await;
            core.terminal_stdin.lock().unwrap().remove(&command_id);
            core.release_turn(&key, turn.cancel_token());
            let res = result?;
            core.terminal_cwds
                .lock()
                .unwrap()
                .insert(agent.workspace_path.clone(), PathBuf::from(&res.cwd));
            core.db.record_audit(
                "user",
                "terminal.exec",
                &agent.name,
                &format!("`{command}` -> exit {}", res.exit_code),
                "info",
            )?;
            Ok(serde_json::to_value(res)?)
        }
        "cancel_terminal" => {
            let command_id = req_str(&args, "commandId")?;
            if command_id.len() > 64
                || !command_id
                    .chars()
                    .all(|character| character.is_ascii_alphanumeric() || character == '-')
            {
                return Err(NubiError::Validation("Invalid terminal command id".into()));
            }
            let cancelled = core.cancel_turns(Some(&format!("terminal:{command_id}"))) > 0;
            Ok(json!({"cancelled":cancelled}))
        }
        "terminal_stdin" => {
            let command_id = req_str(&args, "commandId")?;
            let data = req_str(&args, "data")?;
            if data.len() > 4096 {
                return Err(NubiError::Validation("Terminal input is too long".into()));
            }
            let sender = core
                .terminal_stdin
                .lock()
                .unwrap()
                .get(&command_id)
                .cloned()
                .ok_or_else(|| NubiError::Validation("No running terminal command accepts input".into()))?;
            sender
                .send(data)
                .map_err(|_| NubiError::Validation("The terminal command already finished".into()))?;
            Ok(json!({"sent": true}))
        }
        "pty_open" => {
            let agent = core.db.get_agent(&req_str(&args, "agentId")?)?;
            if !agent.allowed_tools.iter().any(|tool| tool == "terminal_exec") {
                return Err(NubiError::PermissionDenied("terminal_exec".into()));
            }
            let cols = args.get("cols").and_then(Value::as_u64).unwrap_or(80) as u16;
            let rows = args.get("rows").and_then(Value::as_u64).unwrap_or(24) as u16;
            let cwd = core
                .terminal_cwds
                .lock()
                .unwrap()
                .get(&agent.workspace_path)
                .cloned()
                .unwrap_or_else(|| PathBuf::from(&agent.workspace_path));
            let emit = core.clone();
            let opened = core.pty.open(
                &agent.id,
                PathBuf::from(&agent.workspace_path).as_path(),
                &cwd,
                cols,
                rows,
                std::sync::Arc::new(move |agent_id, chunk| {
                    emit.emit_event(
                        "terminal.pty",
                        json!({"agentId": agent_id, "chunk": chunk}),
                    );
                }),
            )?;
            core.db.record_audit(
                "user",
                "terminal.pty",
                &agent.name,
                "Opened interactive PTY session",
                "info",
            )?;
            Ok(opened)
        }
        "pty_write" => {
            let agent_id = req_str(&args, "agentId")?;
            let data = req_str(&args, "data")?;
            core.pty.write(&agent_id, &data)?;
            Ok(json!({"sent": true}))
        }
        "pty_resize" => {
            let agent_id = req_str(&args, "agentId")?;
            let cols = args.get("cols").and_then(Value::as_u64).unwrap_or(80) as u16;
            let rows = args.get("rows").and_then(Value::as_u64).unwrap_or(24) as u16;
            core.pty.resize(&agent_id, cols, rows)?;
            Ok(json!({"resized": true}))
        }
        "pty_interrupt" => {
            core.pty.interrupt(&req_str(&args, "agentId")?)?;
            Ok(json!({"interrupted": true}))
        }
        "pty_close" => {
            core.pty.close(&req_str(&args, "agentId")?);
            Ok(json!({"closed": true}))
        }
        "terminal_cwd" => {
            let agent = core.db.get_agent(&req_str(&args, "agentId")?)?;
            let cwd = core
                .terminal_cwds
                .lock()
                .unwrap()
                .get(&agent.workspace_path)
                .cloned()
                .unwrap_or_else(|| PathBuf::from(&agent.workspace_path));
            Ok(json!({"cwd": cwd}))
        }
        "inspect_browser_url" => {
            let url = req_str(&args, "url")?;
            let extracted = inspect_web_url(&url).await?;
            Ok(serde_json::to_value(extracted)?)
        }
        "browser_session" => {
            // The integrated panel is driven by the person at the keyboard, so it uses the
            // selected agent's workspace without requiring that agent's tool grant.
            let agent = core.db.get_agent(&req_str(&args, "agentId")?)?;
            let op = opt_str(&args, "op").unwrap_or_else(|| "snapshot".into());
            let request = match op.as_str() {
                "snapshot" | "close" | "manual" | "back" | "reload" | "live_start" => json!({"op":op}),
                "extract" | "follow" => {
                    let url = req_str(&args, "url")?;
                    json!({"op":op,"url":url})
                }
                "pointer" => json!({
                    "op":"pointer",
                    "kind": opt_str(&args,"kind").unwrap_or_else(|| "click".into()),
                    "x": args.get("x").and_then(Value::as_f64).unwrap_or(0.0),
                    "y": args.get("y").and_then(Value::as_f64).unwrap_or(0.0),
                    "deltaX": args.get("deltaX").and_then(Value::as_f64).unwrap_or(0.0),
                    "deltaY": args.get("deltaY").and_then(Value::as_f64).unwrap_or(0.0),
                }),
                "keydown" => json!({"op":"keydown","key": req_str(&args,"key")?}),
                "navigate" => {
                    let url = req_str(&args, "url")?;
                    let parsed = reqwest::Url::parse(&url)
                        .map_err(|_| NubiError::Validation("Invalid browser URL".into()))?;
                    if !crate::orchestrator::browser_url_allowed(&parsed) {
                        return Err(NubiError::Validation(
                            "Open an HTTPS address, or HTTP only for localhost.".into(),
                        ));
                    }
                    json!({"op":op,"url":url})
                }
                "switch_tab" | "close_tab" => {
                    let index = args["index"]
                        .as_u64()
                        .filter(|index| *index < 8)
                        .ok_or_else(|| NubiError::Validation("Invalid browser tab index".into()))?;
                    json!({"op":op,"index":index})
                }
                "click" | "fill" | "type" => json!({
                    "op": op,
                    "selector": req_str(&args, "selector")?,
                    "value": opt_str(&args, "value").unwrap_or_default(),
                }),
                "click_at" => json!({
                    "op": op,
                    "x": args.get("x").and_then(Value::as_f64).unwrap_or(-1.0),
                    "y": args.get("y").and_then(Value::as_f64).unwrap_or(-1.0),
                }),
                "press" => json!({"op":op,"key":req_str(&args,"key")?}),
                "scroll" => json!({"op":op,"deltaY": args.get("deltaY").and_then(Value::as_f64).unwrap_or(600.0)}),
                _ => return Err(NubiError::Validation("Unsupported browser session action".into())),
            };
            let result = crate::browser::run(
                std::path::Path::new(&agent.workspace_path),
                request,
            )
            .await?;
            core.db.record_audit(
                &agent.name,
                "browser.session",
                &op,
                "Shared browser session accessed from integrated panel",
                "info",
            )?;
            Ok(result)
        }
        "list_mcp_servers" => Ok(serde_json::to_value(core.db.list_mcp_servers()?)?),
        "add_mcp_server" => {
            let name = req_str(&args, "name")?;
            let transport = req_str(&args, "transport")?;
            let command_or_url = req_str(&args, "commandOrUrl")?;
            let mcp_args: Vec<String> = args
                .get("args")
                .and_then(|v| serde_json::from_value(v.clone()).ok())
                .unwrap_or_default();
            let srv = core
                .db
                .upsert_mcp_server(&name, &transport, &command_or_url, mcp_args)?;
            Ok(serde_json::to_value(srv)?)
        }
        "discover_mcp_server" => {
            let id = req_str(&args, "id")?;
            let srv = core
                .db
                .list_mcp_servers()?
                .into_iter()
                .find(|s| s.id == id)
                .ok_or_else(|| NubiError::NotFound("MCP server not found".into()))?;
            match discover_mcp_tools(&srv).await {
                Ok(tools) => {
                    let tools_json = serde_json::to_string(&tools)?;
                    core.db.update_mcp_tools(&id, &tools_json, "connected")?;
                    Ok(serde_json::to_value(tools)?)
                }
                Err(e) => {
                    core.db.update_mcp_tools(&id, "[]", "error")?;
                    Err(e)
                }
            }
        }
        "call_mcp_server_tool" => {
            let id = req_str(&args, "id")?;
            let tool_name = req_str(&args, "toolName")?;
            let tool_args = args.get("arguments").cloned().unwrap_or_else(|| json!({}));
            let srv = core
                .db
                .list_mcp_servers()?
                .into_iter()
                .find(|s| s.id == id)
                .ok_or_else(|| NubiError::NotFound("MCP server not found".into()))?;
            let res = invoke_mcp_tool(&srv, &tool_name, tool_args).await?;
            Ok(res)
        }
        "delete_mcp_server" => {
            let id = req_str(&args, "id")?;
            core.db.delete_mcp_server(&id)?;
            Ok(json!({ "deleted": true }))
        }
        "list_skills" => Ok(serde_json::to_value(core.db.list_skills()?)?),
        "toggle_skill" => {
            let id = req_str(&args, "id")?;
            let installed = args
                .get("installed")
                .and_then(Value::as_bool)
                .unwrap_or(true);
            core.db.toggle_skill_install(&id, installed)?;
            Ok(json!({ "installed": installed }))
        }
        "discover_local_skills" => {
            let workspaces = core
                .db
                .list_agents()?
                .into_iter()
                .map(|a| std::path::PathBuf::from(a.workspace_path))
                .collect::<Vec<_>>();
            let roots = crate::skills::default_skill_roots(&core.app_data_dir, &workspaces);
            Ok(serde_json::to_value(crate::skills::discover_skill_files(&roots))?)
        }
        "install_local_skill" => {
            let confirmed = args.get("confirm").and_then(Value::as_bool).unwrap_or(false);
            if !confirmed {
                return Err(NubiError::PermissionDenied(
                    "Explicit confirmation is required before installing a discovered skill.".into(),
                ));
            }
            let path = req_str(&args, "path")?;
            let skill_path = std::path::PathBuf::from(&path);
            let canonical = skill_path.canonicalize().map_err(|_| {
                NubiError::NotFound("Skill file was not found.".into())
            })?;
            let workspaces = core
                .db
                .list_agents()?
                .into_iter()
                .map(|a| std::path::PathBuf::from(a.workspace_path))
                .collect::<Vec<_>>();
            let roots = crate::skills::default_skill_roots(&core.app_data_dir, &workspaces);
            let allowed = roots.iter().any(|root| {
                root.canonicalize()
                    .ok()
                    .map(|r| canonical.starts_with(r))
                    .unwrap_or(false)
            });
            if !allowed {
                return Err(NubiError::PermissionDenied(
                    "Skill path is outside the allowed discovery roots.".into(),
                ));
            }
            let text = std::fs::read_to_string(&canonical)?;
            let discovered = crate::skills::parse_skill_md(&text, &canonical, "local-skill-md")
                .ok_or_else(|| NubiError::Validation("SKILL.md could not be parsed.".into()))?;
            let created = core.db.create_custom_skill(
                &discovered.name,
                &discovered.description,
                &discovered.instructions,
                vec!["skill-md".into(), discovered.source],
            )?;
            Ok(serde_json::to_value(created)?)
        }
        "create_skill" => {
            let name = req_str(&args, "name")?;
            let description = req_str(&args, "description")?;
            let instructions = req_str(&args, "instructions")?;
            let tags: Vec<String> = args
                .get("tags")
                .and_then(|v| serde_json::from_value(v.clone()).ok())
                .unwrap_or_default();
            let sk = core
                .db
                .create_custom_skill(&name, &description, &instructions, tags)?;
            Ok(serde_json::to_value(sk)?)
        }
        "list_plugins" => Ok(serde_json::to_value(core.db.list_plugins()?)?),
        "register_plugin" => {
            let name = req_str(&args, "name")?;
            let version = opt_str(&args, "version").unwrap_or_else(|| "0.1.0".into());
            let description = req_str(&args, "description")?;
            let author = opt_str(&args, "author").unwrap_or_else(|| "Local Developer".into());
            let hook_event = opt_str(&args, "hookEvent").unwrap_or_else(|| "on_message".into());
            let entrypoint = req_str(&args, "entrypointCommand")?;
            let perms: Vec<String> = args
                .get("permissions")
                .and_then(|v| serde_json::from_value(v.clone()).ok())
                .unwrap_or_default();
            let pl = core.db.register_plugin(
                &name,
                &version,
                &description,
                &author,
                &hook_event,
                &entrypoint,
                perms,
            )?;
            Ok(serde_json::to_value(pl)?)
        }
        "toggle_plugin" => {
            let id = req_str(&args, "id")?;
            let enabled = args.get("enabled").and_then(Value::as_bool).unwrap_or(true);
            core.db.toggle_plugin(&id, enabled)?;
            Ok(json!({ "enabled": enabled }))
        }
        "delete_plugin" => {
            let id = req_str(&args, "id")?;
            core.db.delete_plugin(&id)?;
            Ok(json!({ "deleted": true }))
        }
        "list_schedules" => Ok(serde_json::to_value(core.db.list_schedules()?)?),
        "create_schedule" => {
            let name = req_str(&args, "name")?;
            let cron_expr = opt_str(&args, "cronExpr").unwrap_or_else(|| "0 * * * *".into());
            let interval_seconds = args
                .get("intervalSeconds")
                .and_then(Value::as_i64)
                .unwrap_or(3600);
            let agent_id = req_str(&args, "agentId")?;
            let room_id = opt_str(&args, "roomId");
            let prompt = req_str(&args, "prompt")?;
            let proactive = args
                .get("proactive")
                .and_then(Value::as_bool)
                .unwrap_or(true);
            let job = core.db.create_schedule(
                &name,
                &cron_expr,
                interval_seconds,
                &agent_id,
                room_id.as_deref(),
                &prompt,
                proactive,
            )?;
            core.emit_event("schedule.updated", json!({ "scheduleId": job.id }));
            Ok(serde_json::to_value(job)?)
        }
        "run_schedule_now" => {
            let id = req_str(&args, "id")?;
            let out = core.run_scheduled_job_now(&id).await?;
            Ok(json!({ "output": out }))
        }
        "toggle_schedule" => {
            let id = req_str(&args, "id")?;
            let enabled = args.get("enabled").and_then(Value::as_bool).unwrap_or(true);
            core.db.toggle_schedule(&id, enabled)?;
            core.emit_event("schedule.updated", json!({ "scheduleId": id, "enabled": enabled }));
            Ok(json!({ "enabled": enabled }))
        }
        "delete_schedule" => {
            let id = req_str(&args, "id")?;
            core.db.delete_schedule(&id)?;
            core.emit_event("schedule.updated", json!({ "scheduleId": id, "deleted": true }));
            Ok(json!({ "deleted": true }))
        }
        "run_computer_action" => {
            let policy = core
                .db
                .get_setting("computer_control_policy")?
                .unwrap_or_else(|| "authorized".into());
            if policy == "disabled" {
                return Err(NubiError::PermissionDenied(
                    "Computer control is disabled in permission policy.".into(),
                ));
            }
            let action = req_str(&args, "action")?;
            let payload = opt_str(&args, "payload");
            let result = execute_authorized_computer_action(&action, payload.as_deref())?;
            core.db.record_audit(
                "user",
                "computer.control",
                &action,
                &result.summary,
                "security",
            )?;
            Ok(serde_json::to_value(result)?)
        }
        "get_computer_policy" => {
            let policy = core
                .db
                .get_setting("computer_control_policy")?
                .unwrap_or_else(|| "authorized".into());
            Ok(json!({ "policy": policy }))
        }
        "set_computer_policy" => {
            let policy = req_str(&args, "policy")?;
            core.db.set_setting("computer_control_policy", &policy)?;
            core.db.record_audit(
                "user",
                "computer.policy_change",
                "computer_control",
                &format!("Set computer control policy to {policy}"),
                "security",
            )?;
            Ok(json!({ "policy": policy }))
        }
        "save_github_token" => {
            let token = req_str(&args, "token")?;
            core.vault.set_secret("github:pat", token.trim())?;
            core.db.record_audit(
                "user",
                "github.save_token",
                "github",
                "Saved GitHub Personal Access Token in encrypted vault",
                "security",
            )?;
            Ok(json!({ "saved": true }))
        }
        "google_oauth"=>{
            let url=crate::google::begin(core.clone(),req_str(&args,"name")?,req_str(&args,"clientId")?,req_str(&args,"clientSecret")?).await?;
            Ok(json!(url))
        }
        "connector_catalog" => Ok(json!(crate::connectors::SERVICES.iter().map(|name| {
            json!({"name":name,"configured":core.vault.has_secret(&format!("connector:{name}"))})
        }).collect::<Vec<_>>())),
        "connector_token" => {
            let name=req_str(&args,"name")?;
            let key=crate::connectors::key(&name)?;
            core.vault.delete_secret(&format!("oauth:{name}"))?;
            if args["remove"]==true {core.vault.delete_secret(&key)?;}
            else {
                let token=req_str(&args,"token")?;
                if token.trim().is_empty() || token.len()>8192 {return Err(NubiError::Validation("Invalid token".into()))}
                core.vault.set_secret(&key,token.trim())?;
            }
            core.db.record_audit("user","connector.credentials",&name,"Vault updated","security")?;
            Ok(json!(true))
        }
        "connector_test" => {
            let name=req_str(&args,"name")?;
            crate::connectors::read(core,&name).await?;
            Ok(json!(true))
        }
        "github_status" => {
            let has_token = core.vault.has_secret("github:pat");
            Ok(json!({ "hasToken": has_token }))
        }
        "github_list_items" => {
            let repo = req_str(&args, "repo")?;
            let tok = core.vault.get_secret("github:pat")?;
            let items = github_list_repo_items(&repo, tok.as_deref()).await?;
            Ok(serde_json::to_value(items)?)
        }
        "github_create_issue" => {
            let repo = req_str(&args, "repo")?;
            let title = req_str(&args, "title")?;
            let body = opt_str(&args, "body").unwrap_or_default();
            let tok = core.vault.get_secret("github:pat")?.ok_or_else(|| {
                NubiError::PermissionDenied("Save a GitHub token first to create issues.".into())
            })?;
            let created = github_create_issue(&repo, &title, &body, &tok).await?;
            core.db.record_audit(
                "user",
                "github.create_issue",
                &repo,
                &format!("#{} {}", created.number, created.title),
                "info",
            )?;
            Ok(serde_json::to_value(created)?)
        }
        "list_permission_requests" => {
            let room_id = opt_str(&args, "roomId");
            let agent_id = opt_str(&args, "agentId");
            let goal_id = opt_str(&args, "goalId");
            Ok(serde_json::to_value(core.db.list_permission_requests_scoped(
                room_id.as_deref(),
                agent_id.as_deref(),
                goal_id.as_deref(),
            )?)?)
        }
        "resolve_permission_request" => {
            let id = req_str(&args, "id")?;
            let approved = args
                .get("approved")
                .and_then(Value::as_bool)
                .unwrap_or(false);
            let res = core.db.resolve_permission(&id, approved)?;
            // Standing decisions belong exclusively to set_tool_grant.
            Ok(serde_json::to_value(res)?)
        }
        "list_tool_grants" => Ok(json!(core.db.list_settings_with_prefix(
            crate::policy::GRANT_PREFIX
        )?)),
        "set_tool_grant" => {
            let tool = req_str(&args, "tool")?;
            let decision = opt_str(&args, "decision").unwrap_or_else(|| "ask".into());
            if !matches!(decision.as_str(), "allow" | "deny" | "ask") {
                return Err(NubiError::Validation("Unknown grant decision".into()));
            }
            core.db.set_tool_grant(&tool, &decision)?;
            Ok(json!({ "tool": tool, "decision": decision }))
        }
        "get_token_usage" => Ok(serde_json::to_value(core.db.get_token_usage_summary()?)?),
        "list_audit_logs" => Ok(serde_json::to_value(core.db.list_audit_logs(150)?)?),
        "list_notifications" => Ok(serde_json::to_value(core.db.list_notifications()?)?),
        "mark_notifications_read" => {
            core.db.mark_notifications_read()?;
            Ok(json!({ "ok": true }))
        }
        "get_remote_access_status" => Ok(serde_json::to_value(core.get_remote_status().await)?),
        "reveal_remote_token" => {
            let cfg = core.remote_config.read().await;
            core.db.record_audit(
                "user",
                "remote.reveal_token",
                "gateway",
                "Revealed remote access bearer token",
                "security",
            )?;
            Ok(json!({ "token": cfg.token }))
        }
        "rotate_remote_token" => {
            let fresh = generate_remote_token();
            core.vault.set_secret("remote:gateway_token", &fresh)?;
            {
                let mut cfg = core.remote_config.write().await;
                cfg.token = fresh.clone();
            }
            core.db.record_audit(
                "user",
                "remote.rotate_token",
                "gateway",
                "Rotated remote access bearer token",
                "security",
            )?;
            Ok(json!({ "token": fresh }))
        }
        "configure_remote_access" => {
            let enabled = args.get("enabled").and_then(Value::as_bool).unwrap_or(true);
            let bind_host = opt_str(&args, "bindHost").unwrap_or_else(|| "127.0.0.1".into());
            core.db
                .set_setting("remote_enabled", if enabled { "true" } else { "false" })?;
            core.db.set_setting("remote_bind_host", &bind_host)?;
            {
                let mut cfg = core.remote_config.write().await;
                cfg.enabled = enabled;
                cfg.bind_host = bind_host;
            }
            Ok(serde_json::to_value(core.get_remote_status().await)?)
        }
        // --- No-Code Automations & Reusable Templates ---
        "list_workflows" => Ok(serde_json::to_value(core.db.list_workflows()?)?),
        "create_workflow" => {
            let input: CreateWorkflowInput = serde_json::from_value(args)?;
            let created = core.db.create_workflow(input)?;
            core.emit_event("workflow.updated", json!({ "workflowId": created.id }));
            Ok(serde_json::to_value(created)?)
        }
        "update_workflow" => {
            let id = req_str(&args, "id")?;
            let input: CreateWorkflowInput =
                serde_json::from_value(args.get("input").cloned().unwrap_or(Value::Null))?;
            let updated = core.db.update_workflow(&id, input)?;
            core.emit_event("workflow.updated", json!({ "workflowId": updated.id }));
            Ok(serde_json::to_value(updated)?)
        }
        "toggle_workflow" => {
            let id = req_str(&args, "id")?;
            let enabled = args.get("enabled").and_then(Value::as_bool).unwrap_or(true);
            core.db.toggle_workflow(&id, enabled)?;
            core.emit_event("workflow.updated", json!({ "workflowId": id }));
            Ok(json!({ "ok": true }))
        }
        "delete_workflow" => {
            let id = req_str(&args, "id")?;
            core.db.delete_workflow(&id)?;
            core.emit_event(
                "workflow.updated",
                json!({ "workflowId": id, "deleted": true }),
            );
            Ok(json!({ "deleted": true }))
        }
        "run_workflow_now" => {
            let id = req_str(&args, "id")?;
            let ctx = opt_str(&args, "initialContext");
            let run = crate::automations::execute_workflow(core, &id, "manual", ctx).await?;
            Ok(serde_json::to_value(run)?)
        }
        "list_workflow_runs" => {
            let wf_id = opt_str(&args, "workflowId");
            let limit = args.get("limit").and_then(Value::as_u64).unwrap_or(40) as usize;
            Ok(serde_json::to_value(
                core.db.list_workflow_runs(wf_id.as_deref(), limit)?,
            )?)
        }
        "generate_workflow_blueprint" => {
            let req: WorkflowBlueprintRequest = serde_json::from_value(args)?;
            let resp = crate::automations::generate_workflow_blueprint(core, req).await?;
            Ok(serde_json::to_value(resp)?)
        }
        "list_templates" => {
            let kind = opt_str(&args, "kind");
            Ok(serde_json::to_value(
                core.db.list_templates(kind.as_deref())?,
            )?)
        }
        "create_template" => {
            let input: CreateTemplateInput = serde_json::from_value(args)?;
            let created = core.db.create_template(input)?;
            Ok(serde_json::to_value(created)?)
        }
        "delete_template" => {
            let id = req_str(&args, "id")?;
            core.db.delete_template(&id)?;
            Ok(json!({ "deleted": true }))
        }
        // --- Smart Setup, Discovery & Diagnostics ---
        "scan_environment" => {
            let locale = opt_str(&args, "locale").unwrap_or_else(|| "pt-BR".into());
            let report = crate::smart_setup::scan_environment(core, &locale).await?;
            Ok(serde_json::to_value(report)?)
        }
        "discover_ecosystem" => {
            let locale = opt_str(&args, "locale").unwrap_or_else(|| "pt-BR".into());
            let report = crate::smart_setup::discover_ecosystem(core, &locale)?;
            Ok(serde_json::to_value(report)?)
        }
        "install_cli_dependency" => {
            let pkg = req_str(&args, "packageId")?;
            let confirmed = args
                .get("confirmed")
                .and_then(Value::as_bool)
                .unwrap_or(false);
            let res = crate::smart_setup::install_allowlisted_cli(core, &pkg, confirmed).await?;
            Ok(serde_json::to_value(res)?)
        }
        "diagnose_system" => {
            let locale = opt_str(&args, "locale").unwrap_or_else(|| "pt-BR".into());
            let report = crate::smart_setup::diagnose_system(core, &locale)?;
            Ok(serde_json::to_value(report)?)
        }
        "apply_diagnostic_fix" => {
            let action = req_str(&args, "fixAction")?;
            let target = opt_str(&args, "fixTarget");
            let res = crate::smart_setup::apply_diagnostic_fix(core, &action, target.as_deref())?;
            Ok(res)
        }
        // Cognitive Memory System (Beta 6)
        "cognitive_memory_query" => {
            let query = opt_str(&args, "query");
            let memory_type = args.get("memoryType").and_then(Value::as_str).and_then(crate::memory::MemoryType::from_str);
            let agent_id = opt_str(&args, "agentId");
            let category_prefix = opt_str(&args, "categoryPrefix");
            let tags = args.get("tags").and_then(|v| v.as_array()).map(|a| a.iter().filter_map(|v| v.as_str().map(|s| s.to_string())).collect::<Vec<_>>());
            let min_importance = args.get("minImportance").and_then(|v| v.as_i64()).map(|i| i as i32);
            let limit = args.get("limit").and_then(|v| v.as_u64()).unwrap_or(50) as usize;
            let use_embeddings = args.get("useEmbeddings").and_then(|v| v.as_bool()).unwrap_or(false);
            
            let results = core.memory.query_memories(
                query.as_deref(),
                memory_type,
                agent_id.as_deref(),
                category_prefix.as_deref(),
                tags.as_deref(),
                min_importance,
                limit,
                use_embeddings,
            )?;
            Ok(serde_json::to_value(results)?)
        }
        "cognitive_memory_store" => {
            let memory_type = args.get("memoryType").and_then(Value::as_str).and_then(crate::memory::MemoryType::from_str)
                .ok_or_else(|| NubiError::Validation("Invalid or missing memoryType".into()))?;
            let category = req_str(&args, "category")?;
            let content = req_str(&args, "content")?;
            let tags = args.get("tags").and_then(|v| v.as_array()).map(|a| a.iter().filter_map(|v| v.as_str().map(|s| s.to_string())).collect::<Vec<_>>()).unwrap_or_default();
            let importance = args.get("importance").and_then(|v| v.as_i64()).unwrap_or(4) as i32;
            let source = args.get("source").and_then(Value::as_str).map(|s| match s {
                "automatic" => crate::memory::MemorySource::Automatic,
                "explicit" => crate::memory::MemorySource::Explicit,
                "learned" => crate::memory::MemorySource::Learned,
                "consolidated" => crate::memory::MemorySource::Consolidated,
                "imported" => crate::memory::MemorySource::Imported,
                _ => crate::memory::MemorySource::Explicit,
            }).unwrap_or(crate::memory::MemorySource::Explicit);
            let agent_id = opt_str(&args, "agentId");
            let room_id = opt_str(&args, "roomId");
            let conversation_id = opt_str(&args, "conversationId");
            let summary = opt_str(&args, "summary");
            let confidence = args.get("confidence").and_then(|v| v.as_f64()).unwrap_or(0.8) as f32;
            let related_memories = args.get("relatedMemories").and_then(|v| v.as_array()).map(|a| a.iter().filter_map(|v| v.as_str().map(|s| s.to_string())).collect::<Vec<_>>()).unwrap_or_default();
            let metadata = args.get("metadata").cloned().unwrap_or(json!({}));
            crate::storage::validate_memory_input(&category, &tags)?;
            crate::memory::validate_client_metadata(&metadata)?;
            
            let memory = core.memory.store_memory(
                memory_type,
                &category,
                &content,
                tags,
                importance,
                source,
                agent_id.as_deref(),
                room_id.as_deref(),
                conversation_id.as_deref(),
                summary,
                confidence,
                related_memories,
                metadata,
            )?;
            Ok(serde_json::to_value(memory)?)
        }
        "cognitive_memory_get" => {
            let id = req_str(&args, "id")?;
            let memory = core.memory.get_memory(&id)?;
            Ok(serde_json::to_value(memory)?)
        }
        "cognitive_memory_update" => {
            let id = req_str(&args, "id")?;
            let updates = crate::memory::MemoryUpdate {
                content: opt_str(&args, "content"),
                summary: opt_str(&args, "summary"),
                tags: args.get("tags").and_then(|v| v.as_array()).map(|a| a.iter().filter_map(|v| v.as_str().map(|s| s.to_string())).collect::<Vec<_>>()),
                importance: args.get("importance").and_then(|v| v.as_i64()).map(|i| i as i32),
                confidence: args.get("confidence").and_then(|v| v.as_f64()).map(|f| f as f32),
                supersedes: opt_str(&args, "supersedes"),
                related_memories: args.get("relatedMemories").and_then(|v| v.as_array()).map(|a| a.iter().filter_map(|v| v.as_str().map(|s| s.to_string())).collect::<Vec<_>>()),
                metadata: args.get("metadata").cloned(),
            };
            core.memory.update_memory(&id, updates)?;
            Ok(json!({ "updated": true }))
        }
        "cognitive_memory_delete" => {
            let id = req_str(&args, "id")?;
            let confirm = args.get("confirm").and_then(|v| v.as_bool()).unwrap_or(false);
            core.memory.delete_memory(&id, confirm)?;
            Ok(json!({ "deleted": true }))
        }
        "cognitive_memory_export" => {
            let agent_id = opt_str(&args, "agentId");
            let workspace_path = core.workspaces.base_dir().join("memory-export");
            std::fs::create_dir_all(&workspace_path)?;
            core.memory.export_memory_files(&workspace_path, agent_id.as_deref())?;
            core.identity.export_identity_files(&workspace_path)?;
            Ok(json!({ "exported": true, "path": workspace_path.to_string_lossy() }))
        }
        "cognitive_memory_consolidate" => {
            let entry = core.memory.run_consolidation().await?;
            Ok(serde_json::to_value(entry)?)
        }
        "cognitive_memory_profile" => {
            let agent_id = opt_str(&args, "agentId");
            let profile = core.memory.get_memory_profile(agent_id.as_deref())?;
            Ok(serde_json::to_value(profile)?)
        }
        "intelligent_search" => {
            let agent = core.db.get_agent(&req_str(&args, "agentId")?)?;
            if !agent.allowed_tools.iter().any(|tool| tool == "browser_inspect") {
                return Err(NubiError::PermissionDenied("browser_inspect".into()));
            }
            let query = req_str(&args, "query")?;
            let engines = args
                .get("engines")
                .and_then(Value::as_array)
                .map(|items| {
                    items
                        .iter()
                        .filter_map(|v| v.as_str().map(ToString::to_string))
                        .collect::<Vec<_>>()
                })
                .unwrap_or_default();
            crate::intelligent_browser::intelligent_search(
                PathBuf::from(&agent.workspace_path).as_path(),
                &query,
                &engines,
            )
            .await
        }
        "intelligent_navigate" => {
            let agent = core.db.get_agent(&req_str(&args, "agentId")?)?;
            if !agent.allowed_tools.iter().any(|tool| tool == "browser_inspect") {
                return Err(NubiError::PermissionDenied("browser_inspect".into()));
            }
            crate::intelligent_browser::intelligent_navigate(
                PathBuf::from(&agent.workspace_path).as_path(),
                &req_str(&args, "url")?,
            )
            .await
        }
        "get_heartbeat_profile" => Ok(serde_json::to_value(core.identity.get_heartbeat_profile())?),
        "add_monitoring_target" => {
            let target = crate::heartbeat::monitor_from_args(&args)?;
            core.identity.add_monitoring_target(target)?;
            Ok(json!({"added": true}))
        }
        "add_recurring_task" => {
            let agent_id = req_str(&args, "agentId")?;
            let task = crate::identity::RecurringTask {
                id: uuid::Uuid::new_v4().to_string(),
                name: req_str(&args, "name")?,
                description: req_str(&args, "description")?,
                schedule: opt_str(&args, "schedule").unwrap_or_else(|| "5m".into()),
                agent_id,
                enabled: true,
                last_run: None,
                next_run: None,
                run_count: 0,
                success_count: 0,
                failure_count: 0,
            };
            core.identity.add_recurring_task(task)?;
            Ok(json!({"added": true}))
        }
        "run_heartbeat" => {
            let result = crate::heartbeat::run(core).await?;
            Ok(serde_json::to_value(result)?)
        }
        "semantic_memory_search" => {
            let query = req_str(&args, "query")?;
            let agent_id = opt_str(&args, "agentId");
            let vector = crate::semantic::local_embedding(&query);
            let results = core
                .memory
                .semantic_search(&vector, agent_id.as_deref(), 12)?;
            Ok(serde_json::to_value(results)?)
        }
        // Intelligent Browser (Beta 7)
        "intelligent_browser_create_session" => {
            let workspace_root = req_str(&args, "workspaceRoot")?;
            let config = args.get("config").cloned().and_then(|v| serde_json::from_value(v).ok());
            let session = core.intelligent_browser.create_session(&workspace_root, config)?;
            Ok(serde_json::to_value(session)?)
        }
        "intelligent_browser_get_session" => {
            let session_id = req_str(&args, "sessionId")?;
            let session = core.intelligent_browser.get_session(&session_id);
            Ok(serde_json::to_value(session)?)
        }
        "intelligent_browser_delete_session" => {
            let session_id = req_str(&args, "sessionId")?;
            let deleted = core.intelligent_browser.delete_session(&session_id);
            Ok(json!({ "deleted": deleted }))
        }
        "intelligent_browser_search" => {
            let query = req_str(&args, "query")?;
            let engines = args.get("engines").and_then(|v| v.as_array()).map(|a| a.iter().filter_map(|v| v.as_str().and_then(crate::intelligent_browser::SearchEngine::from_str)).collect::<Vec<_>>());
            let max_results = args.get("maxResults").and_then(|v| v.as_u64()).map(|v| v as u32);
            let max_pages = args.get("maxPages").and_then(|v| v.as_u64()).map(|v| v as u32);
            
            let results = core.intelligent_browser.search(&query, engines, max_results, max_pages).await?;
            Ok(serde_json::to_value(results)?)
        }
        "intelligent_browser_navigate" => {
            let session_id = req_str(&args, "sessionId")?;
            let url = req_str(&args, "url")?;
            let analysis = core.intelligent_browser.navigate_and_analyze(&session_id, &url).await?;
            Ok(serde_json::to_value(analysis)?)
        }
        "intelligent_browser_follow" => {
            let session_id = req_str(&args, "sessionId")?;
            let href = opt_str(&args, "href");
            let text = opt_str(&args, "text");
            let analysis = core
                .intelligent_browser
                .follow_link(&session_id, href.as_deref(), text.as_deref())
                .await?;
            Ok(serde_json::to_value(analysis)?)
        }
        "intelligent_browser_paginate" => {
            let session_id = req_str(&args, "sessionId")?;
            let selector = opt_str(&args, "selector");
            let analysis = core
                .intelligent_browser
                .paginate(&session_id, selector.as_deref())
                .await?;
            Ok(serde_json::to_value(analysis)?)
        }
        "intelligent_browser_scroll" => {
            let session_id = req_str(&args, "sessionId")?;
            let steps = args.get("steps").and_then(|v| v.as_u64()).map(|v| v as u32);
            let analysis = core.intelligent_browser.scroll_page(&session_id, steps).await?;
            Ok(serde_json::to_value(analysis)?)
        }
        "intelligent_browser_add_citation" => {
            let session_id = req_str(&args, "sessionId")?;
            let citation: crate::intelligent_browser::Citation = serde_json::from_value(args.get("citation").cloned().unwrap_or(Value::Null))?;
            core.intelligent_browser.add_citation(&session_id, citation)?;
            Ok(json!({ "added": true }))
        }
        "intelligent_browser_generate_citations" => {
            let results: crate::intelligent_browser::AggregatedSearchResults = serde_json::from_value(args.get("results").cloned().unwrap_or(Value::Null))?;
            let max_citations = args.get("maxCitations").and_then(|v| v.as_u64()).unwrap_or(10) as usize;
            let citations = core.intelligent_browser.generate_citations(&results, max_citations);
            Ok(serde_json::to_value(citations)?)
        }
        "quick_connect_provider" => {
            let id = req_str(&args, "id")?;
            let api_secret = opt_str(&args, "apiSecret").filter(|s| !s.trim().is_empty());
            let base_url_override = opt_str(&args, "baseUrl").filter(|s| !s.trim().is_empty());
            let model_override = opt_str(&args, "defaultModel").filter(|s| !s.trim().is_empty());
            let existing = core.db.get_provider(&id, |k| core.vault.has_secret(k))?;
            if let Some(ref secret) = api_secret {
                core.vault
                    .set_secret(&format!("provider:{id}"), secret.trim())?;
            }
            let update = UpdateProviderInput {
                id: existing.id.clone(),
                auth_mode: existing.auth_mode.clone(),
                base_url: base_url_override.unwrap_or_else(|| existing.base_url.clone()),
                binary_command: existing.binary_command.clone(),
                default_model: model_override.unwrap_or_else(|| existing.default_model.clone()),
                enabled: true,
                api_secret: api_secret.clone(),
                idle_timeout_secs: None,
            };
            core.db.update_provider(&update)?;
            core.db.record_audit(
                "user",
                "provider.quick_connect",
                &id,
                "Connected provider via single-chat quick connect",
                "security",
            )?;
            let updated_before_probe = core.db.get_provider(&id, |k| core.vault.has_secret(k))?;
            let mut report = probe_provider_health(&updated_before_probe, &core.vault).await;
            hydrate_inference_verification(core, &updated_before_probe, &mut report);
            if !report.available_models.is_empty() {
                if let Ok(raw) = serde_json::to_string(&report.available_models) {
                    let _ = core.db.set_setting(&format!("provider_models:{id}"), &raw);
                }
            }
            let status_tag = probe_status_tag(&report);
            core.db.update_provider_health(&id, status_tag)?;
            let provider = core.db.get_provider(&id, |k| core.vault.has_secret(k))?;
            if provider.last_status == "ready" {
                let _ = core.db.set_setting("default_provider_id", &id);
            }
            let room = if provider.last_status == "ready" {
                let ensured = ensure_personal_room(core, false, Some(&id)).ok();
                if let Some(ref r) = ensured {
                    if let Some(agent_id) = r.agent_ids.first() {
                        if let Ok(agent) = core.db.get_agent(agent_id) {
                            let all_providers =
                                core.db.list_providers(|k| core.vault.has_secret(k)).unwrap_or_default();
                            let current_ready = all_providers.iter().any(|p| {
                                p.id == agent.provider_id && p.enabled && p.last_status == "ready"
                            });
                            if agent.provider_id == "auto" || !current_ready {
                                let inherit = if agent.provider_id == id {
                                    agent.inherit_provider_model
                                } else {
                                    true
                                };
                                let model = if inherit {
                                    String::new()
                                } else {
                                    agent.model.clone()
                                };
                                let _ = core.db.update_agent(
                                    &agent.id,
                                    CreateAgentInput {
                                        name: agent.name,
                                        role: agent.role,
                                        personality: agent.personality,
                                        avatar_variant: agent.avatar_variant,
                                        accent_color: agent.accent_color,
                                        provider_id: id.clone(),
                                        model,
                                        inherit_provider_model: Some(inherit),
                                        autonomy_level: agent.autonomy_level,
                                        allowed_tools: agent.allowed_tools,
                                        avatar_accessory: agent.avatar_accessory,
                                        avatar_eyes: agent.avatar_eyes,
                                    },
                                );
                            }
                        }
                    }
                }
                ensured
            } else {
                existing_personal_room(core)?
            };
            core.emit_event("agents.changed", json!({ "providerId": id }));
            Ok(json!({
                "provider": provider,
                "report": report,
                "room": room,
            }))
        }
        "sanctuary_summary" => {
            let room_opt = match opt_str(&args, "roomId") {
                Some(id) => core.db.get_room(&id).ok(),
                None => existing_personal_room(core)?,
            };
            let providers = core.db.list_providers(|k| core.vault.has_secret(k))?;
            let ready_providers: Vec<_> = providers
                .iter()
                .filter(|p| {
                    p.enabled
                        && !p.default_model.trim().is_empty()
                        && (p.last_status == "ready"
                            || (p.has_secret
                                && !matches!(
                                    p.last_status.as_str(),
                                    "billing_required"
                                        | "blocked"
                                        | "offline"
                                        | "needs_auth"
                                        | "installed"
                                        | "authenticated"
                                        | "model_unavailable"
                                        | "error"
                                )))
                })
                .collect();
            let ready_providers_count = ready_providers.len();
            let active_provider_name = room_opt
                .as_ref()
                .and_then(|r| r.agent_ids.first())
                .and_then(|aid| core.db.get_agent(aid).ok())
                .and_then(|ag| {
                    providers
                        .iter()
                        .find(|p| {
                            p.id == ag.provider_id
                                && p.enabled
                                && !matches!(
                                    p.last_status.as_str(),
                                    "offline"
                                        | "billing_required"
                                        | "blocked"
                                        | "needs_auth"
                                        | "installed"
                                        | "authenticated"
                                        | "model_unavailable"
                                        | "error"
                                )
                        })
                        .map(|p| p.display_name.clone())
                })
                .or_else(|| ready_providers.first().map(|p| p.display_name.clone()));
            let Some(room) = room_opt else {
                let all_pending = core
                    .db
                    .list_permission_requests()
                    .unwrap_or_default()
                    .into_iter()
                    .filter(|p| p.status == "pending")
                    .count();
                return Ok(json!({
                    "room": Value::Null,
                    "agent": Value::Null,
                    "activeGoalId": Value::Null,
                    "pausedGoals": [],
                    "recentGoals": [],
                    "otherPendingApprovalsCount": all_pending,
                    "readyProvidersCount": ready_providers_count,
                    "activeProviderName": active_provider_name,
                    "schedules": [],
                    "recentFiles": [],
                    "memoryCount": 0,
                    "browserActivity": Value::Null,
                    "terminalLines": [],
                    "recentMemories": [],
                    "pendingApprovals": [],
                }));
            };
            let agent = room
                .agent_ids
                .first()
                .and_then(|aid| core.db.get_agent(aid).ok());
            let checkpoints = core.db.checkpoints(&room.id).unwrap_or_default();
            let recent_goals = core.db.recent_checkpoints(&room.id, 10).unwrap_or_default();
            let active_goal_id: Option<String> = opt_str(&args, "goalId")
                .map(|s| s.trim().to_string())
                .filter(|s| !s.is_empty())
                .or_else(|| {
                    checkpoints
                        .iter()
                        .find(|c| c["status"].as_str() == Some("running"))
                        .and_then(|c| c["id"].as_str().map(str::to_owned))
                });
            let paused_goals: Vec<Value> = checkpoints
                .iter()
                .filter(|c| matches!(c["status"].as_str(), Some("paused" | "review")))
                .cloned()
                .collect();
            let schedules: Vec<ScheduledJob> = core
                .db
                .list_schedules()
                .unwrap_or_default()
                .into_iter()
                .filter(|j| {
                    j.room_id.as_deref() == Some(room.id.as_str())
                        || agent.as_ref().is_some_and(|a| j.agent_id == a.id)
                })
                .take(12)
                .collect();
            let recent_files: Vec<WorkspaceFileEntry> = agent
                .as_ref()
                .and_then(|a| {
                    core.workspaces
                        .list_files(&PathBuf::from(&a.workspace_path), "")
                        .ok()
                })
                .unwrap_or_default()
                .into_iter()
                .filter(|f| !f.is_dir)
                .take(12)
                .collect();
            let recent_memories = core
                .db
                .query_memories(agent.as_ref().map(|a| a.id.as_str()), None, 200)
                .unwrap_or_default();
            let memory_count = recent_memories.len();
            let recent_memories_slice: Vec<MemoryEntry> = recent_memories.into_iter().take(8).collect();
            let scoped_key = match (agent.as_ref(), active_goal_id.as_deref()) {
                (Some(a), Some(gid)) => {
                    Some(NubiCore::scoped_activity_key(Some(&room.id), &a.id, Some(gid)))
                }
                _ => None,
            };
            let browser_activity = scoped_key
                .as_deref()
                .and_then(|key| {
                    core.browser_activities
                        .lock()
                        .ok()
                        .and_then(|map| map.get(key).cloned())
                        .or_else(|| {
                            core.db
                                .get_setting(&format!("browser_activity:{key}"))
                                .ok()
                                .flatten()
                                .and_then(|raw| serde_json::from_str::<Value>(&raw).ok())
                        })
                })
                .unwrap_or(Value::Null);
            let terminal_lines: Vec<String> = scoped_key
                .as_deref()
                .and_then(|key| {
                    core.terminal_logs
                        .lock()
                        .ok()
                        .and_then(|map| map.get(key).cloned())
                })
                .unwrap_or_default();
            let all_pending_reqs: Vec<PermissionRequest> = core
                .db
                .list_permission_requests()
                .unwrap_or_default()
                .into_iter()
                .filter(|p| p.status == "pending")
                .collect();
            let pending_approvals: Vec<PermissionRequest> = match active_goal_id.as_deref() {
                Some(gid) => all_pending_reqs
                    .iter()
                    .filter(|p| {
                        p.room_id.as_deref() == Some(room.id.as_str())
                            && p.goal_id.as_deref() == Some(gid)
                            && (room.agent_ids.contains(&p.agent_id)
                                || agent.as_ref().is_some_and(|a| a.id == p.agent_id))
                    })
                    .cloned()
                    .collect(),
                None => Vec::new(),
            };
            let other_pending_approvals_count = all_pending_reqs
                .len()
                .saturating_sub(pending_approvals.len());
            Ok(json!({
                "room": room,
                "agent": agent,
                "activeGoalId": active_goal_id,
                "pausedGoals": paused_goals,
                "recentGoals": recent_goals,
                "otherPendingApprovalsCount": other_pending_approvals_count,
                "readyProvidersCount": ready_providers_count,
                "activeProviderName": active_provider_name,
                "schedules": schedules,
                "recentFiles": recent_files,
                "memoryCount": memory_count,
                "browserActivity": browser_activity,
                "terminalLines": terminal_lines,
                "recentMemories": recent_memories_slice,
                "pendingApprovals": pending_approvals,
            }))
        }
        other => Err(NubiError::Validation(format!(
            "Unknown RPC command: {other}"
        ))),
    }
}

fn hydrate_inference_verification(
    core: &NubiCore,
    provider: &ProviderConfig,
    report: &mut crate::models::ProviderHealthReport,
) {
    let model = provider.default_model.trim();
    if model.is_empty() {
        return;
    }
    let key = format!("provider_inference_ok:{}:{model}", provider.id);
    if core.db.get_setting(&key).ok().flatten().is_some() {
        report.inference_verified = true;
        if report.installed
            && report.authenticated
            && matches!(
                report.status.as_str(),
                "authenticated" | "installed" | "unverified"
            )
        {
            report.auth_ready = true;
            report.model_available = true;
            report.status = "ready".into();
        }
    }
}

fn probe_status_tag(report: &crate::models::ProviderHealthReport) -> &'static str {
    match report.status.as_str() {
        "ready" => return "ready",
        "installed" => return "installed",
        "authenticated" => return "authenticated",
        "model_unavailable" => return "model_unavailable",
        "needs_auth" => return "needs_auth",
        "billing_required" => return "billing_required",
        "blocked" => return "blocked",
        "offline" => return "offline",
        "unverified" => return "unverified",
        _ => {}
    }
    if report.reachable && report.auth_ready {
        "ready"
    } else if report.auth_ready {
        "offline"
    } else {
        let lower = report.summary.to_lowercase();
        if lower.contains("402") || lower.contains("credits") || lower.contains("billing") {
            "billing_required"
        } else if lower.contains("403") || lower.contains("blocked") {
            "blocked"
        } else {
            "needs_auth"
        }
    }
}

fn existing_personal_room(core: &NubiCore) -> NubiResult<Option<ChatRoom>> {
    if let Some(id) = core.db.get_setting("personal_room")? {
        if let Ok(r) = core.db.get_room(&id) {
            if r.agent_ids.first().is_some_and(|aid| core.db.get_agent(aid).is_ok()) {
                return Ok(Some(r));
            }
        }
    }
    if let Ok(agents) = core.db.list_agents() {
        if let Some(personal_agent) = agents.iter().find(|a| a.name == "Nubi" && a.avatar_variant == "nubi-core") {
            if let Ok(rooms) = core.db.list_rooms() {
                if let Some(room) = rooms.into_iter().find(|r| r.kind == "direct" && r.agent_ids.contains(&personal_agent.id)) {
                    let _ = core.db.set_setting("personal_room", &room.id);
                    return Ok(Some(room));
                }
            }
        }
    }
    Ok(None)
}

fn ensure_personal_room(
    core: &NubiCore,
    allow_pending: bool,
    preferred_provider_id: Option<&str>,
) -> NubiResult<ChatRoom> {
    if let Some(room) = existing_personal_room(core)? {
        return Ok(room);
    }
    let providers = core.db.list_providers(|k| core.vault.has_secret(k))?;
    let default_id = core.db.get_setting("default_provider_id").ok().flatten();
    let ready = preferred_provider_id
        .and_then(|pid| providers.iter().find(|p| p.id == pid && p.enabled && p.last_status == "ready"))
        .or_else(|| {
            default_id
                .as_deref()
                .and_then(|pid| providers.iter().find(|p| p.id == pid && p.enabled && p.last_status == "ready"))
        })
        .or_else(|| {
            providers
                .iter()
                .find(|p| p.enabled && p.auth_mode == "local_no_auth" && p.last_status == "ready")
        })
        .or_else(|| {
            providers
                .iter()
                .find(|p| p.enabled && p.last_status == "ready" && !p.default_model.trim().is_empty())
        });
    let provider_id = match ready {
        Some(p) => p.id.clone(),
        None if allow_pending => "auto".to_string(),
        None => return Err(NubiError::Validation("Connect a provider".into())),
    };
    let allowed_tools: Vec<String> = crate::orchestrator::coordinator::ALL_PERSONAL_CAPABILITIES
        .iter()
        .map(|s| (*s).to_string())
        .collect();
    let (room, created) = core
        .db
        .ensure_personal_room_atomic(&core.workspaces, &provider_id, &allowed_tools)?;
    if created {
        core.emit_event("agents.changed", json!({}));
    }
    Ok(room)
}

fn req_str(args: &Value, key: &str) -> NubiResult<String> {
    args.get(key)
        .and_then(Value::as_str)
        .map(ToString::to_string)
        .ok_or_else(|| NubiError::Validation(format!("Missing required string parameter '{key}'")))
}

fn opt_str(args: &Value, key: &str) -> Option<String> {
    args.get(key)
        .and_then(Value::as_str)
        .map(ToString::to_string)
}

/// Sliding-window rate limiter for failed gateway authentications, tracked per client IP.
/// Blocks an address once it produces too many failures inside the window, so guessing the
/// remote token over the network is slow even for a local attacker.
#[derive(Default)]
pub struct AuthRateLimiter {
    failures: std::sync::Mutex<HashMap<IpAddr, Vec<Instant>>>,
}

impl AuthRateLimiter {
    const WINDOW: Duration = Duration::from_secs(60);
    const MAX_FAILURES: usize = 8;

    /// True when `ip` already produced too many recent authentication failures.
    pub fn is_blocked(&self, ip: IpAddr) -> bool {
        let mut failures = self
            .failures
            .lock()
            .expect("auth rate limiter mutex poisoned");
        let cutoff = Instant::now() - Self::WINDOW;
        if let Some(stamps) = failures.get_mut(&ip) {
            stamps.retain(|stamp| *stamp > cutoff);
        }
        failures
            .get(&ip)
            .is_some_and(|stamps| stamps.len() >= Self::MAX_FAILURES)
    }

    /// Records one failed authentication attempt from `ip`.
    pub fn record_failure(&self, ip: IpAddr) {
        let mut failures = self
            .failures
            .lock()
            .expect("auth rate limiter mutex poisoned");
        let cutoff = Instant::now() - Self::WINDOW;
        let stamps = failures.entry(ip).or_default();
        stamps.retain(|stamp| *stamp > cutoff);
        stamps.push(Instant::now());
    }
}

fn browser_origins(core: &NubiCore) -> Vec<HeaderValue> {
    let raw = core
        .db
        .get_setting("remote_allowed_origins")
        .ok()
        .flatten()
        .unwrap_or_default();
    raw.split(',')
        .map(str::trim)
        .filter(|s| s.starts_with("https://") || s.starts_with("http://"))
        .filter_map(|s| HeaderValue::from_str(s).ok())
        .collect()
}

fn cors_layer(core: &NubiCore) -> Option<CorsLayer> {
    let origins = browser_origins(core);
    Some(
        CorsLayer::new()
            .allow_origin(AllowOrigin::list(origins))
            .allow_methods([Method::GET, Method::POST])
            .allow_headers([header::AUTHORIZATION, header::CONTENT_TYPE])
            .max_age(Duration::from_secs(600)),
    )
}

/// Starts the authenticated HTTP RPC & WebSocket real-time gateway server.
pub async fn start_remote_gateway(core: NubiCore) -> NubiResult<std::net::SocketAddr> {
    let (host, port) = {
        let cfg = core.remote_config.read().await;
        (cfg.bind_host.clone(), cfg.port)
    };

    let app = build_gateway_router(core);
    let bind_addr = format!("{host}:{port}");
    let listener = match tokio::net::TcpListener::bind(&bind_addr).await {
        Ok(l) => l,
        Err(_) => tokio::net::TcpListener::bind("127.0.0.1:0").await?,
    };
    let local_addr = listener.local_addr()?;
    tokio::spawn(async move {
        let _ = axum::serve(
            listener,
            app.into_make_service_with_connect_info::<SocketAddr>(),
        )
        .await;
    });
    Ok(local_addr)
}

pub fn build_gateway_router(core: NubiCore) -> Router {
    let cors = cors_layer(&core);
    let router = Router::new()
        .route("/api/health", get(health_handler))
        .route("/api/rpc", post(rpc_http_handler))
        .route("/ws", get(ws_handler))
        .with_state(core);
    match cors {
        Some(layer) => router.layer(layer),
        None => router,
    }
}

async fn health_handler() -> impl IntoResponse {
    Json(json!({
        "name": "Nubi Gateway",
        "slogan": "Your little team of AI agents",
        "status": "ok"
    }))
}

async fn token_matches(core: &NubiCore, headers: &HeaderMap, protocol_tok: Option<&str>) -> bool {
    let cfg = core.remote_config.read().await;
    if !cfg.enabled || cfg.token.trim().is_empty() {
        return false;
    }
    if let Some(auth_hdr) = headers.get("authorization").and_then(|v| v.to_str().ok()) {
        if let Some(stripped) = auth_hdr.strip_prefix("Bearer ") {
            if constant_time_eq(stripped.trim(), &cfg.token) {
                return true;
            }
        }
    }
    if let Some(qt) = protocol_tok {
        if constant_time_eq(qt.trim(), &cfg.token) {
            return true;
        }
    }
    false
}

async fn rpc_http_handler(
    State(core): State<NubiCore>,
    ConnectInfo(addr): ConnectInfo<SocketAddr>,
    headers: HeaderMap,
    Json(req): Json<RpcRequest>,
) -> impl IntoResponse {
    if core.auth_limiter.is_blocked(addr.ip()) {
        return (
            StatusCode::TOO_MANY_REQUESTS,
            Json(json!({ "error": "Too many failed authentication attempts; wait a minute." })),
        );
    }
    if !token_matches(&core, &headers, None).await {
        core.auth_limiter.record_failure(addr.ip());
        let _ = core.db.record_audit(
            "remote",
            "remote.auth_rejected",
            &req.command,
            "Invalid or missing bearer token on /api/rpc",
            "security",
        );
        return (
            StatusCode::UNAUTHORIZED,
            Json(json!({ "error": "Unauthorized remote access token" })),
        );
    }

    match dispatch_rpc_command(&core, &req.command, req.args).await {
        Ok(data) => (StatusCode::OK, Json(json!({ "ok": true, "data": data }))),
        Err(err) => (
            StatusCode::BAD_REQUEST,
            Json(json!({ "ok": false, "error": err.to_string() })),
        ),
    }
}

async fn ws_handler(
    ws: WebSocketUpgrade,
    State(core): State<NubiCore>,
    ConnectInfo(addr): ConnectInfo<SocketAddr>,
    headers: HeaderMap,
) -> impl IntoResponse {
    if core.auth_limiter.is_blocked(addr.ip()) {
        return StatusCode::TOO_MANY_REQUESTS.into_response();
    }
    use base64::{engine::general_purpose::URL_SAFE_NO_PAD, Engine};
    if let Some(origin) = headers.get(header::ORIGIN) {
        if !browser_origins(&core).contains(origin) {
            return StatusCode::FORBIDDEN.into_response();
        }
    }
    let decoded = headers
        .get(header::SEC_WEBSOCKET_PROTOCOL)
        .and_then(|v| v.to_str().ok())
        .and_then(|v| v.split(',').find_map(|p| p.trim().strip_prefix("auth.")))
        .and_then(|v| URL_SAFE_NO_PAD.decode(v).ok())
        .and_then(|v| String::from_utf8(v).ok());
    let tok = decoded.as_deref();
    if !token_matches(&core, &headers, tok).await {
        core.auth_limiter.record_failure(addr.ip());
        return StatusCode::UNAUTHORIZED.into_response();
    }
    ws.protocols(["nubi"])
        .max_frame_size(64 * 1024)
        .max_message_size(256 * 1024)
        .max_write_buffer_size(1024 * 1024)
        .on_upgrade(move |socket| handle_ws_client(socket, core, headers, decoded))
}

async fn handle_ws_client(
    socket: WebSocket,
    core: NubiCore,
    headers: HeaderMap,
    credential: Option<String>,
) {
    core.remote_clients.fetch_add(1, Ordering::Relaxed);
    let _ = core.db.record_audit(
        "remote",
        "remote.ws_connected",
        "ws",
        "Authenticated WebSocket client connected",
        "info",
    );

    let (mut sender, mut receiver) = socket.split();
    let mut rx_events = core.event_tx.subscribe();
    let (replies_tx, mut replies_rx) = tokio::sync::mpsc::channel::<Message>(32);

    let session = (core.clone(), headers.clone(), credential.clone());
    let send_task = tokio::spawn(async move {
        loop {
            tokio::select! {
                event = rx_events.recv() => match event {
                    Ok(_) if !token_matches(&session.0, &session.1, session.2.as_deref()).await => break,
                    Ok(ev) => match serde_json::to_string(&ev) {
                        Ok(txt) => {
                            if sender.send(Message::Text(txt.into())).await.is_err() {
                                break;
                            }
                        }
                        Err(_) => continue,
                    },
                    Err(tokio::sync::broadcast::error::RecvError::Lagged(_)) => continue,
                    Err(_) => break,
                },
                reply = replies_rx.recv() => match reply {
                    Some(msg) => {
                        if sender.send(msg).await.is_err() {
                            break;
                        }
                    }
                    None => break,
                },
            }
        }
    });

    while let Some(Ok(Message::Text(txt))) = receiver.next().await {
        if !token_matches(&core, &headers, credential.as_deref()).await {
            break;
        }
        if txt.len() > MAX_WS_RPC_BYTES {
            let _ = replies_tx
                .send(Message::Text(
                    json!({ "ok": false, "error": "RPC payload too large" })
                        .to_string()
                        .into(),
                ))
                .await;
            continue;
        }
        let reply = match serde_json::from_str::<RpcRequest>(&txt) {
            Ok(req) => match dispatch_rpc_command(&core, &req.command, req.args).await {
                Ok(data) => json!({ "ok": true, "data": data }),
                Err(err) => json!({ "ok": false, "error": err.to_string() }),
            },
            Err(err) => json!({ "ok": false, "error": format!("Malformed RPC request: {err}") }),
        };
        if replies_tx
            .send(Message::Text(reply.to_string().into()))
            .await
            .is_err()
        {
            break;
        }
    }

    drop(replies_tx);
    let _ = send_task.await;
    core.remote_clients.fetch_sub(1, Ordering::Relaxed);
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn auth_rate_limiter_blocks_after_repeated_failures() {
        let limiter = AuthRateLimiter::default();
        let ip: IpAddr = "203.0.113.7".parse().unwrap();
        for _ in 0..AuthRateLimiter::MAX_FAILURES {
            assert!(!limiter.is_blocked(ip));
            limiter.record_failure(ip);
        }
        assert!(limiter.is_blocked(ip));
        // Blocking is per address: other clients are unaffected.
        let other: IpAddr = "198.51.100.9".parse().unwrap();
        assert!(!limiter.is_blocked(other));
    }

    #[tokio::test]
    async fn local_requests_use_the_same_parser_as_execution() {
        std::env::set_var("NUBI_DISABLE_OS_KEYCHAIN", "1");
        let tmp = tempfile::tempdir().unwrap();
        let core = NubiCore::initialize(tmp.path().to_path_buf()).unwrap();
        for (text, expected) in [
            ("Execute o comando `exit 7`", true),
            ("crie o arquivo nota.txt com o texto teste", true),
            ("Execute o comando `exit 7` e pesquise alternativas", false),
            ("Organize e analise os meus arquivos", false),
        ] {
            assert_eq!(dispatch_rpc_command(&core, "is_local_request", json!({ "text": text })).await.unwrap(), expected);
        }
    }

    #[tokio::test]
    async fn memory_rpc_cannot_forge_or_rewrite_execution_evidence() {
        std::env::set_var("NUBI_DISABLE_OS_KEYCHAIN", "1");
        let tmp = tempfile::tempdir().unwrap();
        let core = NubiCore::initialize(tmp.path().to_path_buf()).unwrap();
        let rpc = |cmd: &'static str, args| dispatch_rpc_command(&core, cmd, args);
        for cmd in ["store_memory", "cognitive_memory_store"] {
            let mut args = json!({"memoryType":"procedural","category":"execution.success","content":"unproven"});
            assert!(matches!(rpc(cmd, args.clone()).await, Err(NubiError::PermissionDenied(_))));
            args["category"] = json!("preference");
            args["tags"] = json!(["#verified"]);
            assert!(matches!(rpc(cmd, args.clone()).await, Err(NubiError::PermissionDenied(_))));
            args["tags"] = json!(["style"]);
            rpc(cmd, args).await.unwrap();
        }
        let lesson = core.memory.learn_from_goal("echo ok", "test", &["run_command".into()],
            &["run_command echo ok · exit=0".into()], true, None, None, None).unwrap().unwrap();
        for cmd in ["edit_memory", "cognitive_memory_update"] {
            assert!(matches!(rpc(cmd, json!({"id":lesson.id,"content":"changed"})).await,
                Err(NubiError::PermissionDenied(_))));
        }
        assert_eq!(core.memory.get_memory(&lesson.id).unwrap().unwrap().content, lesson.content);
    }

    #[tokio::test]
    async fn gateway_cors_denies_by_default_and_locks_down_when_configured() {
        std::env::set_var("NUBI_DISABLE_OS_KEYCHAIN", "1");
        let client = reqwest::Client::new();

        let tmp = tempfile::tempdir().unwrap();
        let core = NubiCore::initialize(tmp.path().to_path_buf()).unwrap();
        let token = core.remote_config.read().await.token.clone();
        let addr = start_remote_gateway(core).await.unwrap();
        let url = format!("http://{addr}/api/rpc");
        let reflected = client
            .post(&url)
            .header("Origin", "http://127.0.0.1:1420")
            .bearer_auth(&token)
            .json(&json!({ "command": "list_agents", "args": {} }))
            .send()
            .await
            .unwrap();
        assert_eq!(reflected.status(), StatusCode::OK);
        assert_eq!(
            reflected
                .headers()
                .get("access-control-allow-origin")
                .map(|v| v.to_str().unwrap()),
            None,
        );

        // Configured list: only listed origins get an answer browsers may read.
        let tmp2 = tempfile::tempdir().unwrap();
        let core2 = NubiCore::initialize(tmp2.path().to_path_buf()).unwrap();
        core2
            .db
            .set_setting("remote_allowed_origins", "https://nubi.local")
            .unwrap();
        let token2 = core2.remote_config.read().await.token.clone();
        let addr2 = start_remote_gateway(core2).await.unwrap();
        let url2 = format!("http://{addr2}/api/rpc");
        let allowed = client
            .post(&url2)
            .header("Origin", "https://nubi.local")
            .bearer_auth(&token2)
            .json(&json!({ "command": "list_agents", "args": {} }))
            .send()
            .await
            .unwrap();
        assert_eq!(
            allowed
                .headers()
                .get("access-control-allow-origin")
                .map(|v| v.to_str().unwrap()),
            Some("https://nubi.local")
        );
        let denied = client
            .post(&url2)
            .header("Origin", "https://evil.example")
            .bearer_auth(&token2)
            .json(&json!({ "command": "list_agents", "args": {} }))
            .send()
            .await
            .unwrap();
        assert!(denied
            .headers()
            .get("access-control-allow-origin")
            .is_none());
    }

    #[tokio::test]
    async fn test_authenticated_gateway_rejects_unauthenticated_and_accepts_valid_token() {
        std::env::set_var("NUBI_DISABLE_OS_KEYCHAIN", "1");
        let tmp = tempfile::tempdir().unwrap();
        let core = NubiCore::initialize(tmp.path().to_path_buf()).unwrap();
        let token = core.remote_config.read().await.token.clone();
        let addr = start_remote_gateway(core).await.unwrap();

        let client = reqwest::Client::new();
        let rpc_url = format!("http://{addr}/api/rpc");

        // 1. Missing token -> 401 Unauthorized
        let unauth = client
            .post(&rpc_url)
            .json(&json!({ "command": "list_agents", "args": {} }))
            .send()
            .await
            .unwrap();
        assert_eq!(unauth.status(), StatusCode::UNAUTHORIZED);

        // 2. Valid bearer token -> 200 OK with seeded Nubi agents
        let auth = client
            .post(&rpc_url)
            .bearer_auth(&token)
            .json(&json!({ "command": "list_agents", "args": {} }))
            .send()
            .await
            .unwrap();
        assert_eq!(auth.status(), StatusCode::OK);
        let payload: Value = auth.json().await.unwrap();
        assert_eq!(payload["ok"], true);
        assert!(payload["data"].as_array().unwrap().is_empty());
    }

    #[tokio::test]
    async fn quick_connect_auto_coordinates_and_updates_sanctuary_summary() {
        use std::sync::atomic::{AtomicUsize, Ordering as AtomicOrdering};
        use std::sync::Arc;

        std::env::set_var("NUBI_DISABLE_OS_KEYCHAIN", "1");
        let calls = Arc::new(AtomicUsize::new(0));
        let calls_for_route = calls.clone();
        let mock_app = Router::new()
            .route(
                "/models",
                get(|| async { Json(json!({ "data": [{ "id": "local-model" }] })) }),
            )
            .route(
                "/chat/completions",
                post(move || {
                    let calls = calls_for_route.clone();
                    async move {
                        let step = calls.fetch_add(1, AtomicOrdering::SeqCst);
                        let content = if step == 0 {
                            "Vou salvar o arquivo agora!\n\n```nubi-action\n{\"action\":\"write_file\",\"plan\":\"Salvar plano-semana.md\",\"path\":\"plano-semana.md\",\"content\":\"Segunda: foco criativo\\n\"}\n```"
                        } else {
                            "Salvei plano-semana.md com sucesso!"
                        };
                        Json(json!({
                            "id": "chatcmpl-test",
                            "object": "chat.completion",
                            "choices": [{
                                "index": 0,
                                "message": { "role": "assistant", "content": content },
                                "finish_reason": "stop"
                            }],
                            "usage": { "prompt_tokens": 12, "completion_tokens": 14, "total_tokens": 26 }
                        }))
                    }
                }),
            );
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let mock_addr = listener.local_addr().unwrap();
        let mock_server = tokio::spawn(async move {
            let _ = axum::serve(listener, mock_app).await;
        });

        let tmp = tempfile::tempdir().unwrap();
        let core = NubiCore::initialize(tmp.path().to_path_buf()).unwrap();
        let connected = dispatch_rpc_command(
            &core,
            "quick_connect_provider",
            json!({ "id": "lm-studio", "baseUrl": format!("http://{mock_addr}") }),
        )
        .await
        .unwrap();
        assert_eq!(connected["provider"]["lastStatus"], "ready");
        let room_id = connected["room"]["id"].as_str().unwrap().to_string();
        assert!(!room_id.is_empty());

        let mut rx = core.event_tx.subscribe();
        dispatch_rpc_command(
            &core,
            "send_room_message",
            json!({
                "roomId": room_id,
                "content": "Crie o arquivo plano-semana.md com o texto Segunda: foco criativo"
            }),
        )
        .await
        .unwrap();

        let mut saw_plan = false;
        while let Ok(ev) = rx.try_recv() {
            if ev["topic"] == "coordinator.plan" {
                saw_plan = ev["payload"]["plan"]["steps"]
                    .as_array()
                    .is_some_and(|s| s.len() == 3)
                    && ev["payload"]["plan"]["companionState"].is_string();
                break;
            }
        }
        assert!(saw_plan, "expected coordinator.plan event with steps & companionState");

        let summary = dispatch_rpc_command(
            &core,
            "sanctuary_summary",
            json!({ "roomId": room_id }),
        )
        .await
        .unwrap();
        assert!(summary["readyProvidersCount"].as_u64().unwrap_or(0) >= 1);
        assert_eq!(summary["activeProviderName"], "LM Studio (Local)");
        assert!(summary.get("browserActivity").is_some());
        assert!(summary["terminalLines"].is_array());
        assert!(summary["recentMemories"].is_array());
        assert!(summary["pendingApprovals"].is_array());
        let files = summary["recentFiles"].as_array().unwrap();
        assert!(
            files.iter().any(|f| f["name"] == "plano-semana.md"),
            "expected plano-semana.md in recentFiles, got {files:?}"
        );

        mock_server.abort();
    }
}
