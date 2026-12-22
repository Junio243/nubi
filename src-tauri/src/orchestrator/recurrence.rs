// SPDX-License-Identifier: Apache-2.0
use super::AgentActionDirective as Action;
use crate::models::*;
use chrono::{DateTime, Local, Timelike};
use serde_json::json;

pub fn due(job: &ScheduledJob, now: DateTime<Local>) -> Option<bool> {
    let clock = job.cron_expr.strip_prefix("daily@")?;
    let at = chrono::NaiveTime::parse_from_str(clock, "%H:%M").ok()?;
    let last = job
        .last_run_at
        .as_deref()
        .and_then(|s| DateTime::parse_from_rfc3339(s).ok())
        .map(|t| t.with_timezone(&Local));
    Some(
        now.time() >= at
            && last
                .map(|t| t.date_naive() < now.date_naive() || t.time() < at)
                .unwrap_or((now.time() - at).num_seconds() < 60),
    )
}

pub(super) fn parse(goal: &str) -> NubiResult<Option<Action>> {
    let q = goal.to_lowercase();
    if q.contains("github") && (q.starts_with("monitore ") || q.starts_with("monitor ")) {
        if let Some(repo) = goal
            .split_whitespace()
            .map(|v| v.trim_end_matches([',', '.', ';']))
            .find(|v| {
                v.matches('/').count() == 1
                    && v.bytes()
                        .all(|c| c.is_ascii_alphanumeric() || b"/._-".contains(&c))
            })
        {
            return Ok(Some(serde_json::from_value(
                json!({"action":"watch_actions","title":format!("GitHub {repo}"),"path":repo,"plan":"GitHub Actions · 5 min · local failure notifications"}),
            )?));
        }
        return Err(NubiError::Validation(
            "GitHub Actions · owner/repo? (e.g. Junio243/nubi)".into(),
        ));
    }
    if q.starts_with("crie um relatório semanal") || q.starts_with("create a weekly report") {
        return Ok(Some(serde_json::from_value(
            json!({"action":"create_schedule","title":goal,"instructions":goal,"arguments":{"interval_seconds":604800}}),
        )?));
    }
    for (prefix, op) in [
        ("pause a automação ", "pause"),
        ("pause automation ", "pause"),
        ("retome a automação ", "resume"),
        ("resume automation ", "resume"),
        ("exclua a automação ", "delete"),
        ("delete automation ", "delete"),
    ] {
        if q.starts_with(prefix) {
            return Ok(Some(serde_json::from_value(
                json!({"action":"manage_schedule","title":goal[prefix.len()..].trim(),"arguments":{"op":op}}),
            )?));
        }
    }
    for prefix in [
        "todos os dias às ",
        "todo dia às ",
        "every day at ",
        "daily at ",
    ] {
        if !q.starts_with(prefix) {
            continue;
        }
        let (clock, text) = goal[prefix.len()..]
            .split_once(' ')
            .ok_or_else(|| NubiError::Validation("Use 08:00 and a task".into()))?;
        let clock = clock.trim_end_matches([',', '.']).replace('h', ":");
        let (h, m) = clock.split_once(':').unwrap_or((&clock, "00"));
        let hour = h.parse::<u32>().ok();
        let min = if m.is_empty() {
            Some(0)
        } else {
            m.parse().ok()
        };
        let time = hour
            .zip(min)
            .and_then(|(h, m)| chrono::NaiveTime::from_hms_opt(h, m, 0))
            .ok_or_else(|| NubiError::Validation("Use 24h time".into()))?;
        if text.to_lowercase().starts_with("pm ") || text.to_lowercase().starts_with("am ") {
            return Err(NubiError::Validation("Use 24h time".into()));
        }
        let label = format!("{:02}:{:02}", time.hour(), time.minute());
        return Ok(Some(serde_json::from_value(
            json!({"action":"create_schedule","title":text.trim(),"instructions":text.trim(),"arguments":{"interval_seconds":86400,"local_time":label}}),
        )?));
    }
    Ok(None)
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn explicit_monitor_scope_and_weekly_interval() {
        assert!(parse("Monitore meu GitHub").is_err());
        let d = parse("Monitore meu GitHub Junio243/nubi e me avise quando falhar")
            .unwrap()
            .unwrap();
        assert_eq!(d.action, "watch_actions");
        assert_eq!(d.path.as_deref(), Some("Junio243/nubi"));
        let d = parse("Crie um relatório semanal das minhas atividades")
            .unwrap()
            .unwrap();
        assert_eq!(d.arguments.unwrap()["interval_seconds"], 604800);
    }
    #[test]
    fn daily_is_local_and_does_not_repeat() {
        let d = parse("Todos os dias às 8h, leia meus e-mails")
            .unwrap()
            .unwrap();
        assert_eq!(d.instructions.unwrap(), "leia meus e-mails");
        assert_eq!(d.arguments.unwrap()["local_time"], "08:00");
        let tmp = tempfile::tempdir().unwrap();
        let ws = crate::workspace::WorkspaceManager::new(tmp.path()).unwrap();
        let db = crate::storage::Database::open(&tmp.path().join("test.db"), &ws).unwrap();
        let agent = db.test_agent(&ws);
        let mut job = db
            .create_schedule("daily", "daily@08:00", 86400, &agent.id, None, "task", true)
            .unwrap();
        let now = Local::now().with_hour(8).unwrap().with_minute(0).unwrap();
        assert_eq!(due(&job, now), Some(true));
        job.last_run_at = Some(now.to_rfc3339());
        assert_eq!(due(&job, now), Some(false));
    }
}
