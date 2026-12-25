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
    let values = prices(&lower);
    target.conditions.iter().any(|condition| {
        let needle = condition.to_lowercase();
        if lower.contains(&needle) {
            return true;
        }
        // A price watch reads "monitor until it drops below 300", which is a
        // comparison, not a substring.
        match threshold(&needle) {
            Some((below, limit)) => values.iter().any(|value| {
                if below {
                    *value <= limit
                } else {
                    *value >= limit
                }
            }),
            None => false,
        }
    })
}

/// Parses a condition such as "abaixo de 300", "under 1.299,90" or "> 1500"
/// into `(wants_lower_value, limit)`.
fn threshold(condition: &str) -> Option<(bool, f64)> {
    const BELOW: &[&str] = &[
        "abaixo de", "abaixo", "menor que", "menos de", "ate ", "até ",
        "below", "under", "less than", "cheaper than", "<=", "<",
    ];
    const ABOVE: &[&str] = &[
        "acima de", "acima", "maior que", "mais de", "above", "over",
        "greater than", "more than", ">=", ">",
    ];
    // `>=`/`>` before `<=`/`<` so the two-character forms win.
    let below = ABOVE.iter().all(|word| !condition.contains(word));
    let matches_below = BELOW.iter().any(|word| condition.contains(word));
    if !matches_below && below {
        return None;
    }
    let digits: String = condition
        .chars()
        .map(|c| if c.is_ascii_digit() || c == '.' || c == ',' { c } else { ' ' })
        .collect();
    let raw = digits
        .split_whitespace()
        .find(|part| part.chars().any(|c| c.is_ascii_digit()))?;
    let limit = normalize_number(raw)?;
    Some((below, limit))
}

/// Best-effort numbers in a page: `R$ 1.299,90`, `$299.00`, `1 299,90`.
fn prices(text: &str) -> Vec<f64> {
    let chars: Vec<char> = text.chars().collect();
    let mut values = Vec::new();
    let mut i = 0;
    while i < chars.len() {
        if !chars[i].is_ascii_digit() {
            i += 1;
            continue;
        }
        let start = i;
        while i < chars.len()
            && (chars[i].is_ascii_digit() || matches!(chars[i], '.' | ',' | '\u{a0}' | ' '))
        {
            i += 1;
        }
        let raw: String = chars[start..i].iter().collect();
        if let Some(value) = normalize_number(raw.trim()) {
            values.push(value);
        }
    }
    values
}

/// Turns a localized number into a float without guessing a currency.
fn normalize_number(raw: &str) -> Option<f64> {
    let cleaned: String = raw
        .chars()
        .filter(|c| c.is_ascii_digit() || *c == '.' || *c == ',')
        .collect();
    if cleaned.is_empty() {
        return None;
    }
    let dots = cleaned.matches('.').count();
    let commas = cleaned.matches(',').count();
    let normalized = match (dots, commas) {
        // 1.299,90 -> 1299.90
        (d, c) if d > 0 && c > 0 => {
            if cleaned.rfind(',') > cleaned.rfind('.') {
                cleaned.replace('.', "").replace(',', ".")
            } else {
                cleaned.replace(',', "")
            }
        }
        // 1,299 -> thousands when the tail has three digits
        (0, 1) => {
            let tail = cleaned.split(',').nth(1).unwrap_or("");
            if tail.len() == 3 {
                cleaned.replace(',', "")
            } else {
                cleaned.replace(',', ".")
            }
        }
        (1, 0) => {
            let tail = cleaned.split('.').nth(1).unwrap_or("");
            if tail.len() == 3 {
                cleaned.replace('.', "")
            } else {
                cleaned
            }
        }
        _ => cleaned.replace(['.', ','], ""),
    };
    normalized.parse::<f64>().ok()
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
            // Read the page through the live browser first: shops and marketplaces
            // render prices with JavaScript, which a plain GET never sees.
            let workspace = target
                .configuration
                .get("agentId")
                .and_then(Value::as_str)
                .and_then(|id| core.db.get_agent(id).ok())
                .map(|agent| std::path::PathBuf::from(agent.workspace_path))
                .unwrap_or_else(|| core.workspaces.base_dir().to_path_buf());
            if let Ok(page) = crate::browser::run(
                &workspace,
                serde_json::json!({"op":"extract","url":url}),
            )
            .await
            {
                let title = page
                    .get("title")
                    .and_then(Value::as_str)
                    .unwrap_or_default()
                    .to_string();
                let html = page.get("html").and_then(Value::as_str).unwrap_or_default();
                let text = crate::system_tools::readable_text(html);
                return Ok(format!(
                    "{} · {}",
                    title,
                    text.chars().take(4000).collect::<String>()
                ));
            }
            let page = crate::system_tools::inspect_web_url(url).await?;
            Ok(format!("{} · {}", page.title, page.text_preview))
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
    let description = task.description.trim_start();
    if description.get(..8).is_some_and(|s| s.eq_ignore_ascii_case("command:")) {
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
            return Err(NubiError::PermissionDenied(format!("waiting for approval {}", req.id)));
        }
        let command = description[8..].trim();
        let result = crate::system_tools::run_workspace_terminal(
            std::path::Path::new(&agent.workspace_path),
            command,
        )
        .await?;
        if result.exit_code != 0 {
            return Err(NubiError::Provider(format!("Recurring command exited with {}", result.exit_code)));
        }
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
    Err(NubiError::Validation("No room available for this agent".into()))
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

    fn watch(conditions: &[&str]) -> MonitoringTarget {
        MonitoringTarget {
            id: "m".into(),
            name: "price".into(),
            target_type: "web".into(),
            configuration: json!({"url":"https://example.com"}),
            conditions: conditions.iter().map(|c| c.to_string()).collect(),
            frequency: "1h".into(),
            last_check: None,
            last_result: None,
            alerts_enabled: true,
        }
    }

    #[test]
    fn price_conditions_compare_numbers_instead_of_matching_text() {
        let target = watch(&["abaixo de 300"]);
        assert!(observation_matches(
            &target,
            "Fone Bluetooth · R$ 249,90 à vista"
        ));
        assert!(!observation_matches(
            &target,
            "Fone Bluetooth · R$ 349,90 à vista"
        ));
    }

    #[test]
    fn percentage_and_currency_formats_are_read() {
        assert_eq!(prices("USD 1,299.00"), vec![1299.0]);
        assert_eq!(prices("R$ 1.299,90"), vec![1299.9]);
        assert_eq!(prices("1 299,90"), vec![1299.9]);
        assert_eq!(threshold("acima de 1.500"), Some((false, 1500.0)));
        assert_eq!(threshold("under $299.90"), Some((true, 299.9)));
        assert_eq!(threshold("free shipping"), None);
    }

    #[test]
    fn text_conditions_still_match_the_page() {
        let target = watch(&["em estoque"]);
        assert!(observation_matches(&target, "Produto · Em estoque hoje"));
        assert!(!observation_matches(&target, "Produto · Indisponível"));
    }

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
                description: "Command: echo HEARTBEAT_OK".into(),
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
            "{:?} {:?}",
            result.actions_taken, result.notifications
        );
        assert!(
            result
                .actions_taken
                .iter()
                .any(|line| line.contains("HEARTBEAT_OK")),
            "{:?} {:?}",
            result.actions_taken, result.notifications
        );
        let profile = core.identity.get_heartbeat_profile();
        assert!(profile.monitoring_targets[0].last_result.is_some());
        assert_eq!(profile.recurring_tasks[0].run_count, 1);
        let mut failing = profile.recurring_tasks[0].clone();
        failing.description = "command: exit 7".into();
        assert!(execute_recurring(&core, &failing).await.is_err());
    }
}
