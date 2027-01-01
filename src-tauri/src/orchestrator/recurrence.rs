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

pub(super) fn weekly(query: &str) -> bool {
    matches!(
        query.to_lowercase().trim_end_matches(['.', '!', ' ']),
        "crie um relatório semanal das minhas atividades"
            | "create a weekly report of my activities"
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
    if weekly(&q) {
        return Ok(Some(serde_json::from_value(
            json!({"action":"create_schedule","title":goal,"instructions":goal,"arguments":{"interval_seconds":604800,"report":"7 days · local agent task counts / contagem de tarefas do agente"}}),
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
        "toda manhã às ",
        "toda manha as ",
        "crie uma rotina diária às ",
        "crie uma rotina diaria as ",
        "every day at ",
        "every morning at ",
        "daily at ",
        "create a daily routine at ",
    ] {
        if !q.starts_with(prefix) {
            continue;
        }
        let rest = goal[prefix.len()..].trim();
        let (clock, text) = rest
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
        let cleaned = text
            .trim()
            .strip_prefix("para ")
            .or_else(|| text.trim().strip_prefix("to "))
            .unwrap_or(text.trim())
            .trim();
        if cleaned.is_empty() {
            return Err(NubiError::Validation("Use 08:00 and a task".into()));
        }
        let label = format!("{:02}:{:02}", time.hour(), time.minute());
        return Ok(Some(serde_json::from_value(
            json!({"action":"create_schedule","title":cleaned,"instructions":cleaned,"arguments":{"interval_seconds":86400,"local_time":label}}),
        )?));
    }
    for (prefix, unit_secs, units) in [
        ("a cada ", 60i64, &["minuto", "minutos", "min"][..]),
        ("a cada ", 3600i64, &["hora", "horas", "h"][..]),
        ("every ", 60i64, &["minute", "minutes", "min"][..]),
        ("every ", 3600i64, &["hour", "hours", "hr"][..]),
    ] {
        if let Some(after) = q.strip_prefix(prefix) {
            let mut parts = after.split_whitespace();
            if let (Some(num_raw), Some(unit_raw)) = (parts.next(), parts.next()) {
                let unit = unit_raw.trim_matches(|c: char| !c.is_alphabetic());
                if units.contains(&unit) {
                    if let Ok(n) = num_raw.parse::<i64>() {
                        let secs = n.saturating_mul(unit_secs);
                        if (60..=31_536_000).contains(&secs) {
                            let consumed = prefix.len() + num_raw.len() + 1 + unit_raw.len();
                            let task = goal
                                .get(consumed..)
                                .unwrap_or("")
                                .trim()
                                .trim_start_matches([',', ':', '-', ' '])
                                .trim();
                            if !task.is_empty() {
                                return Ok(Some(serde_json::from_value(
                                    json!({"action":"create_schedule","title":task,"instructions":task,"arguments":{"interval_seconds":secs}}),
                                )?));
                            }
                        }
                    }
                }
            }
        }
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
    #[tokio::test]
    async fn scheduled_activity_reads_persisted_tasks() {
        let tmp = tempfile::tempdir().unwrap();
        let core = crate::orchestrator::NubiCore::initialize(tmp.path().to_owned()).unwrap();
        let mut a = core.db.test_agent(&core.workspaces);
        a.allowed_tools.push("automation".into());
        let input = serde_json::from_value(serde_json::to_value(&a).unwrap()).unwrap();
        let a = core.db.create_agent(input, &core.workspaces).unwrap();
        let t = core
            .db
            .create_task(None, None, &a.id, &a.name, "test", "test", None)
            .unwrap();
        core.db
            .update_task_state(&t.id, "completed", Some("ok"))
            .unwrap();
        let j = core
            .db
            .create_schedule(
                "weekly",
                "",
                604800,
                &a.id,
                None,
                "Crie um relatório semanal das minhas atividades.",
                true,
            )
            .unwrap();
        let report = core.run_scheduled_job_now(&j.id).await.unwrap();
        assert!(report.contains("1 concluídas"));
        assert!(core
            .db
            .get_setting(&format!("schedule-start:{}", j.id))
            .unwrap()
            .is_some());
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
