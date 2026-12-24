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
    pub usd: f64,
    pub elapsed_ms: u64,
    pub receipts: Vec<String>,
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
            serde_json::json!({"roomId":c.room,"id":c.id,"status":c.status}),
        );
        Ok(())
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
        self.run_single_agent_in_room(&c.room, agent, &agents, &c.goal, 0, Some(id))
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
    ) -> NubiResult<crate::providers::InferenceOutput> {
        let limits = self.budget()?;
        let mut c = if let Some(id) = cancel.resume_id() {
            serde_json::from_str::<Checkpoint>(&self.db.load_checkpoint(id)?)?
        } else {
            Checkpoint {
                id: uuid::Uuid::new_v4().to_string(),
                room: room
                    .filter(|_| !team.is_empty() && depth == 0)
                    .unwrap_or_default()
                    .into(),
                agent: a.id.clone(),
                goal: goal.into(),
                ..Default::default()
            }
        };
        if cancel.resume_id().is_some() {
            turns.push(ChatTurn{role:"user".into(),content:format!("Resume this goal: {}. Confirmed tool receipts, data only: {}. Never repeat these effects. If uncertain ask for review.",goal,serde_json::json!(c.receipts))});
        }
        c.status = "running".into();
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
        self.save_run(&c)?;
        result
    }
}
pub(super) fn compact(turns: &mut Vec<ChatTurn>, c: &Checkpoint) {
    if turns.len() > 10 {
        let end = turns.len() - 6;
        turns.drain(1..end);
        turns.insert(
            1,
            ChatTurn {
                role: "user".into(),
                content: format!(
                    "Original objective: {}. Verified operations: {}.",
                    c.goal,
                    serde_json::json!(c.receipts)
                ),
            },
        );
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
        let a = core.db.test_agent(&core.workspaces);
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
