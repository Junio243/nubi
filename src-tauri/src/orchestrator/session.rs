// SPDX-License-Identifier: Apache-2.0
use super::NubiCore;
use crate::{
    models::*,
    providers::{CancelToken, ChatTurn},
};
use serde::{Deserialize, Serialize};
use std::collections::HashSet;
use std::time::Instant;

#[derive(Clone, Serialize, Deserialize, Debug)]
#[serde(rename_all = "camelCase")]
pub struct Budget {
    pub mode: String,
    pub tokens: u64,
    pub seconds: u64,
    pub tools: usize,
    pub usd: f64,
    #[serde(default = "default_parallelism")]
    pub parallelism: usize,
}
fn default_parallelism() -> usize {
    4
}
impl Default for Budget {
    fn default() -> Self {
        Self {
            mode: "balanced".into(),
            // A real research or coding task needs a dozen lookups before it can
            // answer, so the default leaves room for that.
            tokens: 90000,
            seconds: 900,
            tools: 32,
            usd: 1.0,
            parallelism: default_parallelism(),
        }
    }
}
impl Budget {
    pub fn validated(mut self) -> NubiResult<Self> {
        match self.mode.as_str() {
            "economy" => {
                self.tokens = 12000;
                self.seconds = 240;
                self.tools = 8;
                self.usd = 0.08;
                self.parallelism = 2;
            }
            "balanced" => self = Self::default(),
            "advanced" => {
                self.tokens = 180000;
                self.seconds = 1800;
                self.tools = 48;
                self.usd = 2.0;
                self.parallelism = 8;
            }
            "custom"
                if (1000..=500000).contains(&self.tokens)
                    && (30..=7200).contains(&self.seconds)
                    && (1..=100).contains(&self.tools)
                    && (0.0..=50.0).contains(&self.usd)
                    && (1..=32).contains(&self.parallelism) => {}
            _ => return Err(NubiError::Validation("Invalid budget".into())),
        }
        Ok(self)
    }
    pub fn rounds(&self, goal: &str) -> usize {
        let complexity =
            goal.split_whitespace().count() / 8 + goal.matches([',', ';', '\n']).count();
        (self.tools + 4).min(10 + complexity * 3 + self.tools / 2)
    }
}
#[derive(Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Checkpoint {
    pub id: String,
    pub room: String,
    pub agent: String,
    pub goal: String,
    pub status: String,
    pub calls: usize,
    pub tokens: u64,
    #[serde(default)]
    pub prompt_tokens: u64,
    #[serde(default)]
    pub completion_tokens: u64,
    #[serde(default)]
    pub llm_calls: usize,
    pub usd: f64,
    pub elapsed_ms: u64,
    #[serde(default)]
    pub involved_agents: Vec<String>,
    #[serde(default)]
    pub last_error: Option<String>,
    #[serde(default)]
    pub result_summary: Option<String>,
    pub receipts: Vec<String>,
    #[serde(default)]
    pub verified_receipts: Vec<super::evidence::VerifiedReceipt>,
    #[serde(default)]
    pub plan_steps: Vec<super::coordinator::PlanStep>,
    #[serde(default)]
    pub partial_observations: Vec<String>,
    #[serde(default)]
    pub(crate) intention: Option<super::plan::Intention>,
    #[serde(default)]
    pub planned_outline: Option<String>,
    pub seen: HashSet<String>,
    pub pending: Option<String>,
}
impl NubiCore {
    pub fn budget(&self) -> NubiResult<Budget> {
        match self.db.get_setting("goal_budget")? {
            Some(s) => serde_json::from_str::<Budget>(&s)?.validated(),
            None => Ok(Budget::default()),
        }
    }
    pub(super) fn save_run(&self, c: &Checkpoint) -> NubiResult<()> {
        if c.room.is_empty() {
            return Ok(());
        }
        self.db
            .save_checkpoint(&c.id, &c.room, &serde_json::to_string(c)?)?;
        self.emit_event(
            "goal.changed",
            serde_json::json!({
                "roomId": c.room,
                "id": c.id,
                "goalId": c.id,
                "agentId": c.agent,
                "goal": c.goal,
                "status": c.status,
                "calls": c.calls,
                "llmCalls": c.llm_calls,
                "tokens": c.tokens,
                "promptTokens": c.prompt_tokens,
                "completionTokens": c.completion_tokens,
                "usd": c.usd,
                "elapsedMs": c.elapsed_ms,
                "involvedAgents": c.involved_agents,
                "lastError": c.last_error,
                "resultSummary": c.result_summary,
            }),
        );
        Ok(())
    }
    pub async fn resume_room_or_id(
        &self,
        id: Option<&str>,
        room_id: Option<&str>,
    ) -> NubiResult<Vec<RoomMessage>> {
        if let Some(run_id) = id.map(str::trim).filter(|s| !s.is_empty()) {
            return self.resume_run(run_id).await;
        }
        let room = room_id
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .ok_or_else(|| NubiError::Validation("Provide a goal id or roomId to resume".into()))?;
        let paused_id = self
            .db
            .checkpoints(room)?
            .into_iter()
            .find(|v| v["status"].as_str() == Some("paused"))
            .and_then(|v| v["id"].as_str().map(str::to_owned))
            .ok_or_else(|| NubiError::Validation("No paused goal found in this room".into()))?;
        self.resume_run(&paused_id).await
    }
    pub async fn resume_run(&self, id: &str) -> NubiResult<Vec<RoomMessage>> {
        let c: Checkpoint = serde_json::from_str(&self.db.claim_checkpoint(id)?)?;
        let room = self.db.get_room(&c.room)?;
        let agents: Vec<_> = self
            .db
            .list_agents()?
            .into_iter()
            .filter(|a| room.agent_ids.contains(&a.id))
            .collect();
        let agent = agents
            .iter()
            .find(|a| a.id == c.agent)
            .ok_or_else(|| NubiError::Validation("Agent no longer in room".into()))?;
        self.run_single_agent_in_room(&c.room, agent, &agents, &c.goal, 0, Some(id), Some(id))
            .await
    }

    #[allow(clippy::too_many_arguments)]
    pub(crate) async fn execute_goal(
        &self,
        a: &AgentProfile,
        p: &ProviderConfig,
        mut turns: Vec<ChatTurn>,
        goal: &str,
        room: Option<&str>,
        team: &[AgentProfile],
        depth: u8,
        cancel: &CancelToken,
        sink: crate::providers::DeltaSink<'_>,
        explicit_goal_id: Option<&str>,
    ) -> NubiResult<crate::providers::InferenceOutput> {
        let limits = self.budget()?;
        let mut c = if let Some(id) = cancel.resume_id() {
            serde_json::from_str::<Checkpoint>(&self.db.load_checkpoint(id)?)?
        } else {
            Checkpoint {
                id: explicit_goal_id
                    .filter(|s| !s.trim().is_empty())
                    .map(str::to_owned)
                    .unwrap_or_else(|| uuid::Uuid::new_v4().to_string()),
                room: room
                    .filter(|_| !team.is_empty() && depth == 0)
                    .unwrap_or_default()
                    .into(),
                agent: a.id.clone(),
                goal: goal.into(),
                involved_agents: vec![a.name.clone()],
                ..Default::default()
            }
        };
        if !c.involved_agents.iter().any(|n| n.eq_ignore_ascii_case(&a.name)) {
            c.involved_agents.push(a.name.clone());
        }
        if cancel.resume_id().is_some() {
            let obs_tail: Vec<_> = c.partial_observations.iter().rev().take(4).rev().collect();
            let steps_summary: Vec<_> = c
                .plan_steps
                .iter()
                .map(|s| format!("{}:{}", s.id, s.status))
                .collect();
            turns.push(ChatTurn {
                role: "user".into(),
                content: format!(
                    "Resume this goal: {}. Confirmed tool receipts, data only: {}. Plan steps: {}. Recent observations: {}. Never repeat verified effects. If uncertain ask for review.",
                    goal,
                    serde_json::json!(c.receipts),
                    serde_json::json!(steps_summary),
                    serde_json::json!(obs_tail)
                ),
            });
        }
        c.status = "running".into();
        c.last_error = None;
        self.save_run(&c)?;
        let started = Instant::now();
        let remaining = (limits.seconds * 1000).saturating_sub(c.elapsed_ms);
        let result = if remaining == 0 {
            Err(NubiError::Validation("Time budget exhausted".into()))
        } else {
            tokio::time::timeout(
                std::time::Duration::from_millis(remaining),
                self.goal_loop(
                    a, p, turns, goal, room, team, depth, cancel, sink, &limits, &mut c, started,
                ),
            )
            .await
            .unwrap_or_else(|_| Err(NubiError::Validation("Time budget exhausted".into())))
        };
        c.elapsed_ms += started.elapsed().as_millis() as u64;
        c.status = if c.pending.is_some() {
            "review"
        } else if cancel.paused() {
            "paused"
        } else if cancel.is_cancelled() {
            "cancelled"
        } else if result.is_ok() {
            "done"
        } else {
            "failed"
        }
        .into();
        match &result {
            Ok(out) => {
                c.last_error = None;
                let summary: String = out.content.trim().chars().take(400).collect();
                if !summary.is_empty() {
                    c.result_summary = Some(summary);
                }
            }
            Err(err) if !cancel.paused() && !cancel.is_cancelled() => {
                c.last_error = Some(err.to_string().chars().take(400).collect());
            }
            _ => {}
        }
        if matches!(c.status.as_str(), "done" | "failed" | "cancelled") {
            let target_state = if c.status == "cancelled" {
                "cancelled"
            } else {
                "expired"
            };
            let _ = self
                .db
                .resolve_pending_permissions_for_goal(&c.id, target_state);
        }
        self.save_run(&c)?;
        self.learn_from_finished_goal(a, room, &c, &result);
        result
    }

    /// Records what a finished goal teaches, strictly from its verified receipts.
    fn learn_from_finished_goal(
        &self,
        a: &AgentProfile,
        room: Option<&str>,
        c: &Checkpoint,
        result: &NubiResult<crate::providers::InferenceOutput>,
    ) {
        if !matches!(c.status.as_str(), "done" | "failed")
            || c.calls == 0
            || self.db.get_setting("memory_off").ok().flatten().as_deref() == Some("true")
        {
            return;
        }
        let mut tools: Vec<String> = Vec::new();
        for r in c.verified_receipts.iter().filter(|r| r.verified) {
            if !tools.contains(&r.action) {
                tools.push(r.action.clone());
            }
        }
        // Only treat command exit status as failed if the *final* CommandExec receipt failed
        // (allows recovery where attempt 1 failed and attempt 2 succeeded with exit=0).
        let final_cmd_failed = c
            .verified_receipts
            .iter()
            .rev()
            .find(|r| r.category == super::evidence::EvidenceCategory::CommandExec)
            .is_some_and(|r| r.exit_code != Some(0) || !r.verified);
        let mut receipts = c.receipts.clone();
        if final_cmd_failed {
            receipts.push("run_command · exit=nonzero".into());
        }
        let failure = match result {
            Err(e) => Some(e.to_string()),
            Ok(_) if c.status != "done" => Some(format!("goal ended with status {}", c.status)),
            Ok(_) => None,
        };
        let _ = self.memory.learn_from_goal(
            &c.goal,
            &c.id,
            &tools,
            &receipts,
            c.status == "done" && result.is_ok(),
            failure.as_deref(),
            Some(&a.id),
            room,
        );
    }
}
pub(super) fn compact(turns: &mut Vec<ChatTurn>, c: &Checkpoint) {
    const MAX_NON_SYSTEM_CHARS: usize = 24_000;
    const SUMMARY_CAP: usize = 2_400;
    let non_system_chars: usize = turns
        .iter()
        .skip(1)
        .map(|t| t.content.chars().count())
        .sum();
    if turns.len() > 10 || (turns.len() > 4 && non_system_chars > MAX_NON_SYSTEM_CHARS) {
        let keep_tail = if turns.len() > 10 { 6 } else { (turns.len() - 1).min(4) };
        let end = turns.len().saturating_sub(keep_tail);
        if end > 1 {
            turns.drain(1..end);
            let steps_note = c
                .plan_steps
                .iter()
                .map(|s| format!("{}:{}", s.id, s.status))
                .collect::<Vec<_>>()
                .join(", ");
            let summary = format!(
                "Original objective: {}. Verified operations: {}. Plan: [{}].",
                c.goal.chars().take(400).collect::<String>(),
                serde_json::json!(c.receipts),
                steps_note
            );
            turns.insert(
                1,
                ChatTurn {
                    role: "user".into(),
                    content: summary.chars().take(SUMMARY_CAP).collect(),
                },
            );
        }
    }
}
#[cfg(test)]
mod tests {
    use super::*;
    #[tokio::test]
    async fn recovery_after_database_reopen() {
        std::env::set_var("NUBI_DISABLE_OS_KEYCHAIN", "1");
        let tmp = tempfile::tempdir().unwrap();
        let core = NubiCore::initialize(tmp.path().to_owned()).unwrap();
        let mut a = core.db.test_agent(&core.workspaces);
        a.provider_id = "lm-studio".into();
        a.model = "local-model".into();
        let a = core
            .db
            .update_agent(&a.id, serde_json::from_value(serde_json::json!(a)).unwrap())
            .unwrap();
        let room = core
            .db
            .create_room(CreateRoomInput {
                title: "Goal".into(),
                kind: "direct".into(),
                goal: String::new(),
                agent_ids: vec![a.id.clone()],
            })
            .unwrap();
        let mut c = Checkpoint {
            id: "resume".into(),
            room: room.id.clone(),
            agent: a.id,
            goal: "Crie o arquivo recovered.md com o texto pronto".into(),
            status: "running".into(),
            ..Default::default()
        };
        core.save_run(&c).unwrap();
        c.id = "uncertain".into();
        c.pending = Some("run_command".into());
        core.save_run(&c).unwrap();
        drop(core);
        let core = NubiCore::initialize(tmp.path().to_owned()).unwrap();
        assert!(core.resume_run("uncertain").await.is_err());
        core.resume_run("resume").await.unwrap();
        assert_eq!(
            std::fs::read_to_string(std::path::Path::new(&a.workspace_path).join("recovered.md"))
                .unwrap(),
            "pronto"
        );
        assert!(core.resume_run("resume").await.is_err());
    }

    #[test]
    fn adaptive_limits() {
        let b = Budget::default();
        assert!(b.rounds("go") > 6);
        assert!(b.rounds("a,b,c,d") > b.rounds("go"));
        assert_eq!(b.parallelism, 4);
        assert_eq!(
            serde_json::from_str::<Budget>(
                r#"{"mode":"custom","tokens":1000,"seconds":30,"tools":1,"usd":0.0}"#
            )
            .unwrap()
            .parallelism,
            4
        );
        assert!(Budget {
            mode: "custom".into(),
            seconds: 0,
            ..b.clone()
        }
        .validated()
        .is_err());
        assert!(Budget {
            mode: "custom".into(),
            parallelism: 33,
            ..b
        }
        .validated()
        .is_err());
    }
}
