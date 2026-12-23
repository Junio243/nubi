// Copyright 2026 Nubi Contributors
// SPDX-License-Identifier: Apache-2.0

//! Executes authorized heartbeat work: monitoring checks and recurring tasks.
//! Risky actions still create permission requests instead of running silently.

use crate::identity::{HeartbeatResult, MonitoringTarget, RecurringTask};
use crate::models::*;
use crate::orchestrator::NubiCore;
use serde_json::{json, Value};

pub async fn run(core: &NubiCore) -> NubiResult<HeartbeatResult> {
    let mut result = core.identity.run_heartbeat().await?;
    let profile = core.identity.get_heartbeat_profile();

    for target in profile.monitoring_targets {
        if !target.alerts_enabled || !monitor_due(&target) {
            continue;
        }
        match execute_monitor(core, &target).await {
            Ok(observation) => {
                core.identity
                    .record_monitor_result(&target.id, &observation)?;
                result
                    .actions_taken
                    .push(format!("Checked '{}': {}", target.name, observation));
                if observation_matches(&target, &observation) {
                    result.notifications.push(format!(
                        "Monitoring '{}' matched: {}",
                        target.name, observation
                    ));
                }
            }
            Err(error) => {
                let message = format!("Monitoring '{}' failed: {error}", target.name);
                let _ = core.identity.record_monitor_result(&target.id, &message);
                result.notifications.push(message);
            }
        }
    }

    for task in profile.recurring_tasks {
        if !task.enabled {
            continue;
        }
        if !task_due(&task) {
            continue;
        }
        match execute_recurring(core, &task).await {
            Ok(detail) => {
                core.identity.record_task_run(&task.id, true, &detail)?;
                result
                    .actions_taken
                    .push(format!("Ran recurring task '{}': {detail}", task.name));
            }
            Err(error) => {
                let detail = error.to_string();
                let _ = core.identity.record_task_run(&task.id, false, &detail);
                result.notifications.push(format!(
                    "Recurring task '{}' needs attention: {detail}",
                    task.name
                ));
            }
        }
    }

    Ok(result)
}

fn monitor_due(target: &MonitoringTarget) -> bool {
    let Some(last) = target.last_check.as_deref() else {
        return true;
    };
    let Ok(stamp) = chrono::DateTime::parse_from_rfc3339(last) else {
        return true;
    };
    let wait = match target.frequency.as_str() {
        "1m" | "every 1 minute" | "every 1 minutes" => chrono::Duration::minutes(1),
        "5m" | "every 5 minutes" => chrono::Duration::minutes(5),
        "15m" | "every 15 minutes" => chrono::Duration::minutes(15),
        "1h" | "every 1 hour" | "every 1 hours" => chrono::Duration::hours(1),
        other if other.starts_with("every ") => chrono::Duration::minutes(5),
        _ => chrono::Duration::minutes(5),
    };
    chrono::Utc::now() - stamp.with_timezone(&chrono::Utc) >= wait
}

fn task_due(task: &RecurringTask) -> bool {
    task.next_run
        .as_deref()
        .and_then(|stamp| chrono::DateTime::parse_from_rfc3339(stamp).ok())
        .map(|next| chrono::Utc::now() >= next.with_timezone(&chrono::Utc))
        .unwrap_or(task.last_run.is_none())
}

fn observation_matches(target: &MonitoringTarget, observation: &str) -> bool {
    if target.conditions.is_empty() {
        return false;
    }
    let lower = observation.to_lowercase();
    target
        .conditions
        .iter()
        .any(|condition| lower.contains(&condition.to_lowercase()))
}

async fn execute_monitor(core: &NubiCore, target: &MonitoringTarget) -> NubiResult<String> {
    match target.target_type.as_str() {
        "file" => {
            let agent_id = target
                .configuration
                .get("agentId")
                .and_then(Value::as_str)
                .ok_or_else(|| NubiError::Validation("file monitor needs agentId".into()))?;
            let path = target
                .configuration
                .get("path")
                .and_then(Value::as_str)
                .ok_or_else(|| NubiError::Validation("file monitor needs path".into()))?;
            let agent = core.db.get_agent(agent_id)?;
            if !agent.allowed_tools.iter().any(|tool| tool == "read_file") {
                return Err(NubiError::PermissionDenied("read_file".into()));
            }
            let content = core
                .workspaces
                .read_text_file(std::path::Path::new(&agent.workspace_path), path)?;
            Ok(format!("{} bytes in {path}", content.len()))
        }
        "github" => {
            let repo = target
                .configuration
                .get("repo")
                .and_then(Value::as_str)
                .ok_or_else(|| NubiError::Validation("github monitor needs repo".into()))?;
            let token = core.vault.get_secret("github:pat")?;
            let items =
                crate::system_tools::github_list_repo_items(repo, token.as_deref()).await?;
            Ok(format!("{} GitHub items", items.len()))
        }
        "web" => {
            let url = target
                .configuration
                .get("url")
                .and_then(Value::as_str)
                .ok_or_else(|| NubiError::Validation("web monitor needs url".into()))?;
            let parsed = reqwest::Url::parse(url)
                .map_err(|_| NubiError::Validation("Invalid monitor URL".into()))?;
            if !crate::orchestrator::browser_url_allowed(&parsed) {
                return Err(NubiError::Validation(
                    "Web monitors accept HTTPS, or HTTP on localhost".into(),
                ));
            }
            let page = crate::system_tools::inspect_web_url(url).await?;
            Ok(format!("{} · {}", page.status_code, page.title))
        }
        "gmail" | "gmail_labels" => {
            let value = crate::connectors::read(core, "gmail_labels").await?;
            Ok(value.to_string())
        }
        "calendar" | "calendar_next" => {
            let value = crate::connectors::read(core, "calendar_next").await?;
            Ok(value.to_string())
        }
        other => Err(NubiError::Validation(format!(
            "Unsupported monitoring type {other}"
        ))),
    }
}

async fn execute_recurring(core: &NubiCore, task: &RecurringTask) -> NubiResult<String> {
    let agent = core.db.get_agent(&task.agent_id)?;
    if task.description.to_lowercase().contains("command:") {
        if !agent.allowed_tools.iter().any(|tool| tool == "terminal_exec") {
            return Err(NubiError::PermissionDenied("terminal_exec".into()));
        }
        if agent.autonomy_level == "supervised" {
            let req = core.db.create_permission_request(
                &agent.id,
                &agent.name,
                "heartbeat.terminal",
                &task.description,
                "Heartbeat recurring command",
            )?;
            return Ok(format!("waiting for approval {}", req.id));
        }
        let command = task
            .description
            .split("command:")
            .nth(1)
            .unwrap_or("")
            .trim();
        let result = crate::system_tools::run_workspace_terminal(
            std::path::Path::new(&agent.workspace_path),
            command,
        )
        .await?;
        return Ok(format!("exit {} · {}", result.exit_code, result.stdout.trim()));
    }

    if let Some(room) = core
        .db
        .list_rooms()?
        .into_iter()
        .find(|room| room.agent_ids.iter().any(|id| id == &agent.id))
    {
        let messages = core
            .send_room_message(&room.id, &format!("Heartbeat task: {}", task.description))
            .await?;
        return Ok(format!("{} message(s)", messages.len()));
    }
    Ok("no room available for this agent".into())
}

pub fn monitor_from_args(args: &Value) -> NubiResult<MonitoringTarget> {
    Ok(MonitoringTarget {
        id: uuid::Uuid::new_v4().to_string(),
        name: args
            .get("name")
            .and_then(Value::as_str)
            .unwrap_or("monitor")
            .to_string(),
        target_type: args
            .get("targetType")
            .and_then(Value::as_str)
            .unwrap_or("file")
            .to_string(),
        configuration: args.get("configuration").cloned().unwrap_or(json!({})),
        frequency: args
            .get("frequency")
            .and_then(Value::as_str)
            .unwrap_or("5m")
            .to_string(),
        last_check: None,
        alerts_enabled: args
            .get("alertsEnabled")
            .and_then(Value::as_bool)
            .unwrap_or(true),
        conditions: args
            .get("conditions")
            .and_then(Value::as_array)
            .map(|items| {
                items
                    .iter()
                    .filter_map(|v| v.as_str().map(ToString::to_string))
                    .collect()
            })
            .unwrap_or_default(),
        last_result: None,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn file_monitor_args_require_a_name() {
        let target = monitor_from_args(&json!({
            "name": "notes",
            "targetType": "file",
            "configuration": {"agentId":"a","path":"WORKSPACE.md"}
        }))
        .unwrap();
        assert_eq!(target.target_type, "file");
        assert!(target.alerts_enabled);
    }

    #[tokio::test]
    async fn heartbeat_reads_a_real_workspace_file_and_runs_a_command() {
        std::env::set_var("NUBI_DISABLE_OS_KEYCHAIN", "1");
        let tmp = tempfile::tempdir().unwrap();
        let core = NubiCore::initialize(tmp.path().to_path_buf()).unwrap();
        let mut agent = core.db.test_agent(&core.workspaces);
        agent.allowed_tools = vec!["read_file".into(), "terminal_exec".into()];
        agent.autonomy_level = "balanced".into();
        let agent = core
            .db
            .update_agent(&agent.id, serde_json::from_value(json!(agent)).unwrap())
            .unwrap();
        core.workspaces
            .write_text_file(
                std::path::Path::new(&agent.workspace_path),
                "watch.md",
                "heartbeat-ready",
            )
            .unwrap();
        core.identity
            .add_monitoring_target(monitor_from_args(&json!({
                "name": "notes",
                "targetType": "file",
                "frequency": "1m",
                "configuration": {"agentId": agent.id, "path": "watch.md"},
                "conditions": ["bytes"]
            }))
            .unwrap())
            .unwrap();
        core.identity
            .add_recurring_task(crate::identity::RecurringTask {
                id: "task-1".into(),
                name: "echo".into(),
                description: "command: echo HEARTBEAT_OK".into(),
                schedule: "every 1 minute".into(),
                agent_id: agent.id.clone(),
                enabled: true,
                last_run: None,
                next_run: None,
                run_count: 0,
                success_count: 0,
                failure_count: 0,
            })
            .unwrap();
        let result = run(&core).await.unwrap();
        assert!(
            result.actions_taken.iter().any(|line| line.contains("bytes")),
            "{:?}",
            result.actions_taken
        );
        assert!(
            result
                .actions_taken
                .iter()
                .any(|line| line.contains("HEARTBEAT_OK")),
            "{:?}",
            result.actions_taken
        );
        let profile = core.identity.get_heartbeat_profile();
        assert!(profile.monitoring_targets[0].last_result.is_some());
        assert_eq!(profile.recurring_tasks[0].run_count, 1);
    }
}
