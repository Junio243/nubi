// Copyright 2026 Nubi Contributors
// SPDX-License-Identifier: Apache-2.0

//! Nubi No-Code Automations Engine: natural-language workflow synthesis (AI + honest local
//! fallback), deterministic conditional branching, multi-agent handoffs, retries & fallback
//! recovery, permission gating, confined workspace notes, FTS5 memory writes, and proactive
//! notifications with full execution history.

use crate::models::*;
use crate::orchestrator::NubiCore;
use crate::providers::{execute_provider_turn, CancelToken, ChatTurn};
use serde_json::{json, Value};
use std::path::PathBuf;
use std::time::Instant;
use uuid::Uuid;

const VALID_STEP_KINDS: &[&str] = &[
    "agent_task",
    "delegate_handoff",
    "write_note",
    "memory_save",
    "notify",
];
const VALID_CONDITIONS: &[&str] = &[
    "always",
    "previous_succeeded",
    "previous_failed",
    "previous_contains",
    "previous_not_contains",
];
const VALID_ON_ERROR: &[&str] = &["stop", "continue", "fallback_agent"];

/// Evaluates whether a workflow step should execute given the previous step's result.
pub fn evaluate_step_condition(
    kind: &str,
    value: &str,
    prev: Option<&WorkflowStepResult>,
) -> bool {
    match kind {
        "always" | "" => true,
        "previous_succeeded" => prev
            .map(|r| r.status == "completed" || r.status == "recovered")
            .unwrap_or(true),
        "previous_failed" => prev.map(|r| r.status == "failed").unwrap_or(false),
        "previous_contains" => {
            let needle = value.trim().to_lowercase();
            if needle.is_empty() {
                return true;
            }
            prev.map(|r| r.output.to_lowercase().contains(&needle))
                .unwrap_or(false)
        }
        "previous_not_contains" => {
            let needle = value.trim().to_lowercase();
            if needle.is_empty() {
                return true;
            }
            prev.map(|r| !r.output.to_lowercase().contains(&needle))
                .unwrap_or(true)
        }
        _ => true,
    }
}

/// Replaces `{{goal}}` and `{{prev_output}}` tokens in step instructions.
pub fn interpolate_step_prompt(
    template: &str,
    goal: &str,
    prev_output: &str,
    append_context_if_missing: bool,
) -> String {
    let has_prev_placeholder = template.contains("{{prev_output}}");
    let mut rendered = template
        .replace("{{goal}}", goal.trim())
        .replace("{{prev_output}}", prev_output.trim());
    if append_context_if_missing && !has_prev_placeholder && !prev_output.trim().is_empty() {
        rendered.push_str("\n\nContext from previous step:\n");
        rendered.push_str(prev_output.trim());
    }
    rendered
}

/// Executes a workflow end-to-end with real persistence, retries, fallback recovery,
/// permission gating, live mascot animations, notifications, and audit logging.
pub async fn execute_workflow(
    core: &NubiCore,
    workflow_id: &str,
    trigger_reason: &str,
    initial_context: Option<String>,
) -> NubiResult<WorkflowRunRecord> {
    let wf = core.db.get_workflow(workflow_id)?;
    let agents = core.db.list_agents()?;
    if agents.is_empty() {
        return Err(NubiError::Validation(
            "Create at least one agent before running an automation.".into(),
        ));
    }

    for step in &wf.steps {
        let a=agents.iter().find(|a|a.id==step.agent_id).ok_or_else(||NubiError::Validation("Select an existing agent for each step".into()))?;
        let permission=match step.kind.as_str(){
            "memory_save"=>Some("remember_fact"), "write_note"=>Some("write_file"), _=>None
        };
        if permission.is_some_and(|p|!a.allowed_tools.iter().any(|t|t==p)){
            return Err(NubiError::PermissionDenied(format!("{} lacks permission for {}",a.name,step.kind)))
        }
    }
    let run = core
        .db
        .create_workflow_run(&wf.id, &wf.name, trigger_reason)?;
    core.db.mark_workflow_run_meta(&wf.id, "running", false)?;
    core.emit_event(
        "workflow.updated",
        json!({ "workflowId": wf.id, "runId": run.id, "status": "running" }),
    );

    let mut step_results: Vec<WorkflowStepResult> = Vec::new();
    let mut last_output = initial_context.unwrap_or_default();
    let mut run_status = "completed".to_string();
    let mut any_recovered = false;
    let mut any_failed = false;

    for (idx, step) in wf.steps.iter().enumerate() {
        let prev = step_results.last();
        let agent = agents
            .iter()
            .find(|a| a.id == step.agent_id)
            .cloned()
            .unwrap_or_else(|| agents[0].clone());

        if !evaluate_step_condition(&step.condition_kind, &step.condition_value, prev) {
            step_results.push(WorkflowStepResult {
                step_id: step.id.clone(),
                step_name: step.name.clone(),
                kind: step.kind.clone(),
                agent_id: agent.id.clone(),
                agent_name: agent.name.clone(),
                status: "skipped".into(),
                condition_passed: false,
                attempts: 0,
                output: "Condition not matched; step skipped.".into(),
                error: None,
                duration_ms: 0,
            });
            let _ = core
                .db
                .update_workflow_run(&run.id, "running", &step_results, "", false);
            continue;
        }

        // Permission gate for explicit approval or supervised workspace writes
        let needs_approval = (step.require_approval
            || (step.kind == "write_note" && agent.autonomy_level == "supervised"))
            && !core
                .db
                .is_scope_approved_for_agent(&agent.id, "workflow_step", &wf.id);
        if needs_approval {
            let _ = core.db.create_permission_request(
                &agent.id,
                &agent.name,
                "workflow_step",
                &wf.id,
                &format!("Workflow '{}' step '{}' requires your approval.", wf.name, step.name),
            );
            step_results.push(WorkflowStepResult {
                step_id: step.id.clone(),
                step_name: step.name.clone(),
                kind: step.kind.clone(),
                agent_id: agent.id.clone(),
                agent_name: agent.name.clone(),
                status: "awaiting_approval".into(),
                condition_passed: true,
                attempts: 0,
                output: "Paused waiting for user approval in Permissions.".into(),
                error: None,
                duration_ms: 0,
            });
            run_status = "awaiting_approval".into();
            core.set_phase(&agent, wf.room_id.as_deref(), "waiting_approval", "curious");
            break;
        }

        let started = Instant::now();
        let activity = if step.kind == "delegate_handoff" {
            "collaborating"
        } else {
            "working"
        };
        core.set_phase(&agent, wf.room_id.as_deref(), "working", "working");
        core.emit_event(
            "workflow.step",
            json!({
                "workflowId": wf.id,
                "runId": run.id,
                "stepId": step.id,
                "stepIndex": idx,
                "agentId": agent.id,
                "activity": activity,
                "status": "running"
            }),
        );

        let prompt = interpolate_step_prompt(
            &step.instructions,
            &wf.goal,
            &last_output,
            idx > 0 && (step.kind == "agent_task" || step.kind == "delegate_handoff"),
        );

        let outcome: Result<(String, u32, bool), (String, u32)> = match step.kind.as_str() {
            "write_note" => {
                let rel = step
                    .note_path
                    .as_deref()
                    .filter(|p| !p.trim().is_empty())
                    .unwrap_or("automation-note.md");
                match core
                    .workspaces
                    .write_text_file(&PathBuf::from(&agent.workspace_path), rel, &prompt)
                {
                    Ok(saved) => Ok((format!("Saved note to workspace: {rel} ({saved})"), 1, false)),
                    Err(e) => Err((e.to_string(), 1)),
                }
            }
            "memory_save" => {
                let content = if prompt.trim().is_empty() {
                    last_output.clone()
                } else {
                    prompt.clone()
                };
                match core.db.store_memory(
                    Some(&agent.id),
                    "fact",
                    &content,
                    vec!["automation".into(), wf.name.to_lowercase()],
                    4,
                ) {
                    Ok(_) => Ok((format!("Saved to FTS5 memory: {}", truncate_chars(&content, 120)), 1, false)),
                    Err(e) => Err((e.to_string(), 1)),
                }
            }
            "notify" => {
                let body = truncate_chars(&prompt, 240);
                let _ = core.db.push_notification(
                    &format!("{} — {}", wf.name, step.name),
                    &body,
                    "automation",
                );
                if let Some(ref rid) = wf.room_id {
                    let _ = core.db.append_message(
                        rid,
                        "system",
                        Some(&agent.id),
                        &agent.name,
                        &format!("**{} — {}**\n\n{}", wf.name, step.name, prompt),
                        &json!({ "workflowId": wf.id, "runId": run.id }).to_string(),
                        0,
                        0,
                    );
                }
                Ok((format!("Notification sent: {body}"), 1, false))
            }
            _ => {
                // "agent_task" or "delegate_handoff"
                let mut attempts = 0u32;
                let max_attempts = (step.max_retries.min(3) as u32) + 1;
                let mut last_err = String::new();
                let mut abort = false;
                let mut succeeded_text: Option<String> = None;

                while attempts < max_attempts {
                    attempts += 1;
                    match run_agent_step(core, &agent, &step.name, &prompt, wf.room_id.as_deref()).await {
                        Ok(txt) => {
                            succeeded_text = Some(txt);
                            break;
                        }
                        Err(err @ (NubiError::PermissionDenied(_) | NubiError::Cancelled)) => { abort = true; last_err=err.to_string(); break; }
                        Err(err) if crate::providers::classify_provider_error(&err).is_some() => { abort = true; last_err = err.to_string(); break; }
                        Err(err) => {
                            last_err = err.to_string();
                        }
                    }
                }

                if let Some(txt) = succeeded_text {
                    Ok((txt, attempts, false))
                } else if abort {
                    run_status = "failed".into();
                    Err((last_err,attempts))
                } else if step.on_error == "fallback_agent" {
                    if let Some(fb_id) = step.fallback_agent_id.as_deref() {
                        if let Some(fb_agent) = agents.iter().find(|a| a.id == fb_id) {
                            match run_agent_step(core, fb_agent, &step.name, &prompt, wf.room_id.as_deref()).await {
                                Ok(txt) => Ok((txt, attempts + 1, true)),
                                Err(fb_err) => Err((format!("{last_err} | Fallback failed: {fb_err}"), attempts + 1)),
                            }
                        } else {
                            Err((last_err, attempts))
                        }
                    } else {
                        Err((last_err, attempts))
                    }
                } else {
                    Err((last_err, attempts))
                }
            }
        };

        let elapsed = started.elapsed().as_millis() as u64;
        match outcome {
            Ok((text, attempts, recovered)) => {
                if recovered {
                    any_recovered = true;
                }
                if step.kind == "agent_task" || step.kind == "delegate_handoff" {
                    last_output = text.clone();
                } else if last_output.is_empty() {
                    last_output = text.clone();
                }
                let st = if recovered { "recovered" } else { "completed" };
                step_results.push(WorkflowStepResult {
                    step_id: step.id.clone(),
                    step_name: step.name.clone(),
                    kind: step.kind.clone(),
                    agent_id: agent.id.clone(),
                    agent_name: agent.name.clone(),
                    status: st.into(),
                    condition_passed: true,
                    attempts,
                    output: text,
                    error: None,
                    duration_ms: elapsed,
                });
                core.set_phase(&agent, wf.room_id.as_deref(), "idle", "happy");
                core.emit_event(
                    "workflow.step",
                    json!({
                        "workflowId": wf.id,
                        "runId": run.id,
                        "stepId": step.id,
                        "stepIndex": idx,
                        "agentId": agent.id,
                        "activity": "done",
                        "status": st
                    }),
                );
            }
            Err((err_msg, attempts)) => {
                any_failed = true;
                step_results.push(WorkflowStepResult {
                    step_id: step.id.clone(),
                    step_name: step.name.clone(),
                    kind: step.kind.clone(),
                    agent_id: agent.id.clone(),
                    agent_name: agent.name.clone(),
                    status: "failed".into(),
                    condition_passed: true,
                    attempts,
                    output: String::new(),
                    error: Some(err_msg),
                    duration_ms: elapsed,
                });
                core.set_phase(&agent, wf.room_id.as_deref(), "idle", "alert");
                core.emit_event(
                    "workflow.step",
                    json!({
                        "workflowId": wf.id,
                        "runId": run.id,
                        "stepId": step.id,
                        "stepIndex": idx,
                        "agentId": agent.id,
                        "activity": "alert",
                        "status": "failed"
                    }),
                );
                if run_status == "failed" || step.on_error != "continue" {
                    run_status = "failed".into();
                    break;
                }
            }
        }

        let _ = core
            .db
            .update_workflow_run(&run.id, "running", &step_results, "", false);
    }

    if run_status == "completed" {
        if any_failed {
            run_status = "failed".into();
        } else if any_recovered {
            run_status = "recovered".into();
        }
    }

    let summary = if run_status == "awaiting_approval" {
        format!("Paused for approval after {} step(s).", step_results.len())
    } else if run_status == "failed" {
        step_results
            .last()
            .and_then(|s| s.error.clone())
            .unwrap_or_else(|| "Workflow stopped on error.".into())
    } else if !last_output.trim().is_empty() {
        truncate_chars(&last_output, 240)
    } else {
        format!("Completed {} step(s).", step_results.len())
    };

    core.db
        .update_workflow_run(&run.id, &run_status, &step_results, &summary, true)?;
    core.db.mark_workflow_run_meta(&wf.id, &run_status, true)?;

    if wf.proactive && run_status != "awaiting_approval" {
        let title = if run_status == "failed" {
            format!("Automation failed: {}", wf.name)
        } else {
            format!("Automation finished: {}", wf.name)
        };
        if let Err(error) = core.db.push_notification(&title, &summary, "automation") {
            eprintln!("Automation notification could not be saved: {error}");
        }
    }

    let _ = core.db.record_audit(
        "system",
        "workflow.execute",
        &wf.id,
        &format!("Run {} finished with status '{run_status}' ({})", run.id, trigger_reason),
        if run_status == "failed" { "warn" } else { "info" },
    );

    core.emit_event(
        "workflow.updated",
        json!({ "workflowId": wf.id, "runId": run.id, "status": run_status }),
    );

    let updated = core
        .db
        .list_workflow_runs(Some(&wf.id), 1)?
        .into_iter()
        .find(|r| r.id == run.id)
        .unwrap_or(WorkflowRunRecord {
            id: run.id,
            workflow_id: wf.id,
            workflow_name: wf.name,
            trigger_reason: trigger_reason.into(),
            status: run_status,
            step_results,
            summary,
            started_at: run.started_at,
            finished_at: Some(chrono::Utc::now().to_rfc3339()),
        });
    Ok(updated)
}

async fn run_agent_step(
    core: &NubiCore,
    agent: &AgentProfile,
    step_name: &str,
    prompt: &str,
    room_id: Option<&str>,
) -> NubiResult<String> {
    let (provider, effective_model) = core.resolve_agent_provider(agent)?;
    let mut effective_agent = agent.clone();
    effective_agent.provider_id = provider.id.clone();
    effective_agent.model = effective_model;
    let sys = core.build_agent_system_prompt(&effective_agent, &[], prompt, room_id)?;
    let turns = vec![
        ChatTurn {
            role: "system".into(),
            content: sys,
        },
        ChatTurn {
            role: "user".into(),
            content: format!("Automation step: {step_name}\n\n{prompt}"),
        },
    ];
    let key = format!("{}:{}", room_id.unwrap_or("tasks"), agent.id);
    let turn = core.register_turn(&key);
    let result = core.execute_goal(&effective_agent, &provider, turns, prompt, room_id, &[], 0, turn.cancel_token(), &|_| {}, None).await;
    core.release_turn(&key, turn.cancel_token());
    let out = result?;
    if out.stopped || out.truncated {return Err(NubiError::Cancelled);}
    Ok(out.content)
}

/// Generates a complete no-code workflow from plain language using a real connected AI provider
/// when available, or falling back honestly to a domain-aware local synthesizer (`smart_template`).
pub async fn generate_workflow_blueprint(
    core: &NubiCore,
    req: WorkflowBlueprintRequest,
) -> NubiResult<WorkflowBlueprintResponse> {
    let goal = req.goal.trim();
    if goal.is_empty() {
        return Err(NubiError::Validation(
            "Please describe the automation you want to create.".into(),
        ));
    }

    let is_pt = req.locale.to_lowercase().starts_with("pt");
    let agents = core.db.list_agents()?;
    let providers = core.db.list_providers(|k| core.vault.has_secret(k))?;
    let chosen_provider = if let Some(pid) = req.provider_id.as_deref().filter(|s| !s.trim().is_empty()) {
        providers.iter().find(|p| p.id == pid)
    } else {
        providers
            .iter()
            .find(|p| p.enabled && p.last_status == "ready")
            .or_else(|| {
                providers.iter().find(|p| {
                    p.enabled
                        && p.has_secret
                        && !matches!(
                            p.last_status.as_str(),
                            "needs_auth" | "billing_required" | "blocked" | "error" | "offline"
                        )
                })
            })
    };

    if let Some(provider) = chosen_provider {
        let model = provider.default_model.clone();
        let scratch = core.app_data_dir.join("tmp").join("workflow-creator");
        let _ = std::fs::create_dir_all(&scratch);
        let roster: Vec<String> = agents
            .iter()
            .map(|a| format!("{} (id: {}, role: {})", a.name, a.id, a.role))
            .collect();
        let lang = if is_pt {
            "Brazilian Portuguese (pt-BR)"
        } else {
            "English"
        };
        let sys = format!(
            "You are Nubi Automations Designer. Output ONLY valid JSON (no markdown fences, no commentary) creating a 2-to-4 step no-code workflow in {lang}.
Available agents: {}
Schema:
{{
  \"workflow\": {{
    \"name\": \"...\",
    \"description\": \"...\",
    \"goal\": \"...\",
    \"triggerKind\": \"manual\" | \"schedule\" | \"event\",
    \"triggerConfig\": {{ \"intervalSeconds\": 86400, \"eventTopic\": \"on_message\", \"filterKeyword\": \"\" }},
    \"steps\": [
      {{
        \"id\": \"step-1\",
        \"name\": \"...\",
        \"kind\": \"agent_task\" | \"delegate_handoff\" | \"write_note\" | \"memory_save\" | \"notify\",
        \"agentId\": \"use one of the available agent ids\",
        \"instructions\": \"supports {{{{goal}}}} and {{{{prev_output}}}}\",
        \"conditionKind\": \"always\" | \"previous_succeeded\" | \"previous_failed\" | \"previous_contains\" | \"previous_not_contains\",
        \"conditionValue\": \"\",
        \"maxRetries\": 1,
        \"onError\": \"stop\" | \"continue\" | \"fallback_agent\",
        \"fallbackAgentId\": null,
        \"requireApproval\": false,
        \"notePath\": \"automation-note.md\"
      }}
    ],
    \"enabled\": false,
    \"proactive\": true
  }},
  \"explanation\": \"Short friendly summary of how this workflow works\"
}}",
            roster.join("; ")
        );
        let turns = vec![
            ChatTurn {
                role: "system".into(),
                content: sys,
            },
            ChatTurn {
                role: "user".into(),
                content: format!("Goal: {goal}"),
            },
        ];
        let cancel = CancelToken::default();
        if let Ok(out) = execute_provider_turn(provider, &model, &turns, &scratch, &core.vault, &cancel, &|_| {}).await {
            if let Some(mut resp) = parse_workflow_blueprint_json(&out.content, goal, &agents, req.room_id.clone()) {
                resp.generated_by = "ai".into();
                resp.workflow.generated_by = "ai".into();
                resp.model_used = Some(model);
                return Ok(resp);
            }
        }
    }

    Ok(build_smart_workflow_blueprint(goal, is_pt, &agents, req.room_id))
}

fn parse_workflow_blueprint_json(
    raw: &str,
    goal: &str,
    agents: &[AgentProfile],
    room_id: Option<String>,
) -> Option<WorkflowBlueprintResponse> {
    let trimmed = raw.trim();
    let candidate = if let (Some(start), Some(end)) = (trimmed.find('{'), trimmed.rfind('}')) {
        if end >= start {
            &trimmed[start..=end]
        } else {
            trimmed
        }
    } else {
        trimmed
    };
    let val: Value = serde_json::from_str(candidate).ok()?;
    let wf_val = val.get("workflow")?;
    let mut workflow: CreateWorkflowInput = serde_json::from_value(wf_val.clone()).ok()?;
    if workflow.steps.is_empty() {
        return None;
    }
    let fallback_agent = agents.first().map(|a| a.id.clone()).unwrap_or_else(|| "agent-nubi-lead".into());
    for (i, st) in workflow.steps.iter_mut().enumerate() {
        if st.id.trim().is_empty() {
            st.id = format!("step-{}-{}", i + 1, &Uuid::new_v4().to_string()[..4]);
        }
        if !VALID_STEP_KINDS.contains(&st.kind.as_str()) {
            st.kind = "agent_task".into();
        }
        if !VALID_CONDITIONS.contains(&st.condition_kind.as_str()) {
            st.condition_kind = "always".into();
        }
        if !VALID_ON_ERROR.contains(&st.on_error.as_str()) {
            st.on_error = "stop".into();
        }
        st.max_retries = st.max_retries.min(3);
        if !agents.iter().any(|a| a.id == st.agent_id) {
            st.agent_id = fallback_agent.clone();
        }
    }
    if workflow.goal.trim().is_empty() {
        workflow.goal = goal.into();
    }
    if workflow.room_id.is_none() {
        workflow.room_id = room_id;
    }
    let explanation = val
        .get("explanation")
        .and_then(Value::as_str)
        .unwrap_or("Workflow generated from your goal.")
        .to_string();
    Some(WorkflowBlueprintResponse {
        workflow,
        suggested_agents: vec![],
        recommended_skills: vec![],
        explanation,
        generated_by: "ai".into(),
        model_used: None,
    })
}

/// Builds a practical, multi-step workflow locally when no AI provider is ready or output isn't valid JSON.
pub fn build_smart_workflow_blueprint(
    goal: &str,
    is_pt: bool,
    agents: &[AgentProfile],
    room_id: Option<String>,
) -> WorkflowBlueprintResponse {
    let lower = goal.to_lowercase();
    let first_id = agents
        .first()
        .map(|a| a.id.clone())
        .unwrap_or_else(|| "agent-nubi-lead".into());
    let second_id = agents
        .get(1)
        .map(|a| a.id.clone())
        .unwrap_or_else(|| first_id.clone());

    let is_schedule = lower.contains("todo dia")
        || lower.contains("toda manhã")
        || lower.contains("diári")
        || lower.contains("diari")
        || lower.contains("hora")
        || lower.contains("semana")
        || lower.contains("every")
        || lower.contains("daily")
        || lower.contains("morning");
    let is_event = !is_schedule
        && (lower.contains("quando")
            || lower.contains("ao receber")
            || lower.contains("mensagem")
            || lower.contains("when")
            || lower.contains("on message"));

    let (trigger_kind, trigger_config) = if is_schedule {
        let interval = if lower.contains("hora") || lower.contains("hour") {
            3600
        } else {
            86400
        };
        (
            "schedule".to_string(),
            WorkflowTriggerConfig {
                interval_seconds: Some(interval),
                event_topic: None,
                filter_keyword: None,
            },
        )
    } else if is_event {
        let keyword = if lower.contains("urgente") || lower.contains("urgent") {
            Some(if is_pt { "urgente".into() } else { "urgent".into() })
        } else if lower.contains("pedido") || lower.contains("order") {
            Some(if is_pt { "pedido".into() } else { "order".into() })
        } else {
            None
        };
        (
            "event".to_string(),
            WorkflowTriggerConfig {
                interval_seconds: None,
                event_topic: Some("on_message".into()),
                filter_keyword: keyword,
            },
        )
    } else {
        ("manual".to_string(), WorkflowTriggerConfig::default())
    };

    let wants_file = lower.contains("arquivo")
        || lower.contains("nota")
        || lower.contains("relatório")
        || lower.contains("relatorio")
        || lower.contains("note")
        || lower.contains("report")
        || lower.contains("file");

    let mut steps = vec![
        WorkflowStep {
            id: "step-1".into(),
            name: if is_pt { "Analisar e executar pedido" } else { "Analyze & draft result" }.into(),
            kind: "agent_task".into(),
            agent_id: first_id.clone(),
            instructions: if is_pt {
                format!("Objetivo: {goal}\n\nExecute esta tarefa de forma clara, objetiva e prática.")
            } else {
                format!("Goal: {goal}\n\nComplete this task clearly and concisely.")
            },
            condition_kind: "always".into(),
            condition_value: String::new(),
            max_retries: 1,
            on_error: if second_id != first_id { "fallback_agent" } else { "continue" }.into(),
            fallback_agent_id: if second_id != first_id { Some(second_id.clone()) } else { None },
            require_approval: false,
            note_path: None,
        },
        WorkflowStep {
            id: "step-2".into(),
            name: if is_pt { "Revisar e complementar" } else { "Collaborate & refine" }.into(),
            kind: "delegate_handoff".into(),
            agent_id: second_id.clone(),
            instructions: if is_pt {
                "Revise o resultado anterior, melhore a clareza e destaque os próximos passos:\n\n{{prev_output}}".into()
            } else {
                "Review the previous output, improve clarity, and highlight concrete next steps:\n\n{{prev_output}}".into()
            },
            condition_kind: "previous_succeeded".into(),
            condition_value: String::new(),
            max_retries: 1,
            on_error: "continue".into(),
            fallback_agent_id: None,
            require_approval: false,
            note_path: None,
        },
    ];

    if wants_file {
        steps.push(WorkflowStep {
            id: "step-3".into(),
            name: if is_pt { "Salvar resumo no workspace" } else { "Save summary note" }.into(),
            kind: "write_note".into(),
            agent_id: first_id.clone(),
            instructions: "# Automação Nubi\n\n{{prev_output}}".into(),
            condition_kind: "previous_succeeded".into(),
            condition_value: String::new(),
            max_retries: 0,
            on_error: "continue".into(),
            fallback_agent_id: None,
            require_approval: false,
            note_path: Some("resumo-automacao.md".into()),
        });
    } else {
        steps.push(WorkflowStep {
            id: "step-3".into(),
            name: if is_pt { "Guardar na memória" } else { "Save to memory" }.into(),
            kind: "memory_save".into(),
            agent_id: first_id.clone(),
            instructions: "{{prev_output}}".into(),
            condition_kind: "previous_succeeded".into(),
            condition_value: String::new(),
            max_retries: 0,
            on_error: "continue".into(),
            fallback_agent_id: None,
            require_approval: false,
            note_path: None,
        });
    }

    steps.push(WorkflowStep {
        id: "step-4".into(),
        name: if is_pt { "Notificar você" } else { "Notify you" }.into(),
        kind: "notify".into(),
        agent_id: first_id,
        instructions: if is_pt {
            "Automação concluída! {{prev_output}}".into()
        } else {
            "Automation completed! {{prev_output}}".into()
        },
        condition_kind: "always".into(),
        condition_value: String::new(),
        max_retries: 0,
        on_error: "continue".into(),
        fallback_agent_id: None,
        require_approval: false,
        note_path: None,
    });

    let name = truncate_chars(goal, 48);
    WorkflowBlueprintResponse {
        workflow: CreateWorkflowInput {
            name: if is_pt {
                format!("Fluxo: {name}")
            } else {
                format!("Flow: {name}")
            },
            description: if is_pt {
                "Automação multi-etapas com delegação, recuperação de falha e notificação."
            } else {
                "Multi-step automation with handoff, retry recovery, and notification."
            }
            .into(),
            goal: goal.to_string(),
            trigger_kind,
            trigger_config,
            room_id,
            steps,
            enabled: false,
            proactive: true,
            generated_by: "smart_template".into(),
        },
        suggested_agents: vec![],
        recommended_skills: vec![],
        explanation: if is_pt {
            "Fluxo montado localmente com gatilho inteligente, revisão colaborativa entre agentes, recuperação de erro e notificação proativa. Revise e clique em Salvar ou Executar!"
        } else {
            "Built locally with a smart trigger, collaborative agent handoff, retry recovery, and proactive notification. Review and click Save or Run!"
        }
        .into(),
        generated_by: "smart_template".into(),
        model_used: None,
    }
}

fn truncate_chars(s: &str, max: usize) -> String {
    let trimmed = s.trim();
    if trimmed.chars().count() <= max {
        trimmed.to_string()
    } else {
        let mut out: String = trimmed.chars().take(max.saturating_sub(1)).collect();
        out.push('…');
        out
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn sample_res(status: &str, output: &str) -> WorkflowStepResult {
        WorkflowStepResult {
            step_id: "s1".into(),
            step_name: "Step 1".into(),
            kind: "agent_task".into(),
            agent_id: "a1".into(),
            agent_name: "Nubi".into(),
            status: status.into(),
            condition_passed: true,
            attempts: 1,
            output: output.into(),
            error: None,
            duration_ms: 10,
        }
    }

    #[test]
    fn evaluates_step_conditions_accurately() {
        let ok = sample_res("completed", "Pedido URGENTE pendente");
        let fail = sample_res("failed", "");
        assert!(evaluate_step_condition("always", "", Some(&fail)));
        assert!(evaluate_step_condition("previous_succeeded", "", Some(&ok)));
        assert!(!evaluate_step_condition("previous_succeeded", "", Some(&fail)));
        assert!(evaluate_step_condition("previous_failed", "", Some(&fail)));
        assert!(evaluate_step_condition("previous_contains", "urgente", Some(&ok)));
        assert!(!evaluate_step_condition("previous_not_contains", "urgente", Some(&ok)));
    }

    #[test]
    fn interpolates_placeholders_and_appends_context() {
        let explicit = interpolate_step_prompt("Goal: {{goal}} | Prev: {{prev_output}}", "Vendas", "OK", true);
        assert_eq!(explicit, "Goal: Vendas | Prev: OK");
        let implicit = interpolate_step_prompt("Summarize this.", "Vendas", "Data here", true);
        assert!(implicit.contains("Context from previous step:"));
        assert!(implicit.contains("Data here"));
    }

    #[tokio::test]
    async fn executes_non_llm_workflow_end_to_end_and_respects_permissions() {
        std::env::set_var("NUBI_DISABLE_OS_KEYCHAIN", "1");
        let tmp = tempfile::tempdir().unwrap();
        let core = NubiCore::initialize(tmp.path().to_path_buf()).unwrap();

        let agent = core.db.test_agent(&core.workspaces);
        let wf = core
            .db
            .create_workflow(CreateWorkflowInput {
                name: "Notas & Memória".into(),
                description: "Teste E2E local".into(),
                goal: "Organizar entrega".into(),
                trigger_kind: "manual".into(),
                trigger_config: WorkflowTriggerConfig::default(),
                room_id: None,
                steps: vec![
                    WorkflowStep {
                        id: "s1".into(),
                        name: "Salvar nota".into(),
                        kind: "write_note".into(),
                        agent_id: agent.id.clone(),
                        instructions: "# Entrega\n{{goal}}".into(),
                        condition_kind: "always".into(),
                        condition_value: String::new(),
                        max_retries: 0,
                        on_error: "stop".into(),
                        fallback_agent_id: None,
                        require_approval: false,
                        note_path: Some("entrega.md".into()),
                    },
                    WorkflowStep {
                        id: "s2".into(),
                        name: "Guardar fato".into(),
                        kind: "memory_save".into(),
                        agent_id: agent.id.clone(),
                        instructions: "Concluído: {{goal}}".into(),
                        condition_kind: "previous_succeeded".into(),
                        condition_value: String::new(),
                        max_retries: 0,
                        on_error: "stop".into(),
                        fallback_agent_id: None,
                        require_approval: false,
                        note_path: None,
                    },
                    WorkflowStep {
                        id: "s3".into(),
                        name: "Notificar".into(),
                        kind: "notify".into(),
                        agent_id: agent.id.clone(),
                        instructions: "Pronto!".into(),
                        condition_kind: "previous_succeeded".into(),
                        condition_value: String::new(),
                        max_retries: 0,
                        on_error: "stop".into(),
                        fallback_agent_id: None,
                        require_approval: false,
                        note_path: None,
                    },
                ],
                enabled: true,
                proactive: true,
                generated_by: "test".into(),
            })
            .unwrap();

        let run = execute_workflow(&core, &wf.id, "manual", None).await.unwrap();
        assert_eq!(run.status, "completed");
        assert_eq!(run.step_results.len(), 3);
        assert!(run.step_results.iter().all(|s| s.status == "completed"));


        assert!(PathBuf::from(agent.workspace_path).join("entrega.md").exists());

        // Permission-gated workflow pauses safely
        let gated = core
            .db
            .create_workflow(CreateWorkflowInput {
                name: "Com aprovação".into(),
                description: "Requer aprovação".into(),
                goal: "Ação sensível".into(),
                trigger_kind: "manual".into(),
                trigger_config: WorkflowTriggerConfig::default(),
                room_id: None,
                steps: vec![WorkflowStep {
                    id: "g1".into(),
                    name: "Passo protegido".into(),
                    kind: "notify".into(),
                    agent_id: agent.id.clone(),
                    instructions: "Sensível".into(),
                    condition_kind: "always".into(),
                    condition_value: String::new(),
                    max_retries: 0,
                    on_error: "stop".into(),
                    fallback_agent_id: None,
                    require_approval: true,
                    note_path: None,
                }],
                enabled: true,
                proactive: false,
                generated_by: "test".into(),
            })
            .unwrap();
        let paused = execute_workflow(&core, &gated.id, "manual", None).await.unwrap();
        assert_eq!(paused.status, "awaiting_approval");
        assert!(core
            .db
            .list_permission_requests()
            .unwrap()
            .iter()
            .any(|p| p.scope == "workflow_step" && p.target == gated.id));
    }

    #[test]
    fn generates_smart_workflow_with_schedule_trigger() {
        let bp = build_smart_workflow_blueprint(
            "Toda manhã gerar relatório e avisar a equipe",
            true,
            &[],
            None,
        );
        assert_eq!(bp.generated_by, "smart_template");
        assert_eq!(bp.workflow.trigger_kind, "schedule");
        assert_eq!(bp.workflow.trigger_config.interval_seconds, Some(86400));
        assert!(bp.workflow.steps.iter().any(|s| s.kind == "write_note"));
        assert!(bp.workflow.steps.iter().any(|s| s.kind == "notify"));
    }
}
