// Copyright 2026 Nubi Contributors
// SPDX-License-Identifier: Apache-2.0

//! End-to-end tests for the semantic coordinator.
//!
//! These are not tests of the parser in isolation (those live in `plan.rs`).
//! Each one drives `execute_goal` through the real provider path against a
//! scripted loopback server, so what is exercised is the whole sequence:
//! interpretation call, plan validation, tool dispatch, receipt recording, and
//! the refusal to finish. The scripted server stands in for a model; the rest is
//! the shipping code.
//!
//! What these tests are for: proving that completion depends on evidence and
//! never on what the request happened to say, and that the three ways a claim can
//! be false — no tool at all, a failed tool, an unverifiable plan — all end in a
//! refusal instead of an answer.

use super::*;
use crate::providers::{CancelToken, ChatTurn, InferenceOutput};
use axum::{response::IntoResponse, routing::post, Json, Router};
use serde_json::{json, Value};
use std::{
    collections::VecDeque,
    sync::{Arc, Mutex},
};

/// Scripted replies, served in call order, with the request bodies kept so a
/// test can assert what the coordinator actually asked for.
struct Script {
    replies: Mutex<VecDeque<Result<String, u16>>>,
    seen: Mutex<Vec<Value>>,
}

impl Script {
    fn new(replies: Vec<Result<String, u16>>) -> Arc<Self> {
        Arc::new(Self {
            replies: Mutex::new(replies.into()),
            seen: Mutex::new(Vec::new()),
        })
    }

    /// The system prompt of every request so far, for assertions about which
    /// phase asked what.
    fn prompts(&self) -> Vec<String> {
        self.seen
            .lock()
            .unwrap()
            .iter()
            .map(|body| {
                body["messages"][0]["content"]
                    .as_str()
                    .unwrap_or_default()
                    .to_string()
            })
            .collect()
    }
}

async fn serve(script: Arc<Script>) -> String {
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let addr = listener.local_addr().unwrap();
    let app = Router::new().route(
        "/chat/completions",
        post(move |Json(body): Json<Value>| {
            let script = script.clone();
            async move {
                script.seen.lock().unwrap().push(body);
                let next = script.replies.lock().unwrap().pop_front();
                match next {
                    Some(Ok(content)) => Json(json!({
                        "choices": [{"message": {"role": "assistant", "content": content},
                                     "finish_reason": "stop"}],
                        "usage": {"prompt_tokens": 12, "completion_tokens": 12}
                    }))
                    .into_response(),
                    Some(Err(status)) => {
                        // A non-retryable failure, so the fallback path is taken
                        // on the first attempt instead of being retried.
                        let code = axum::http::StatusCode::from_u16(status).unwrap();
                        (code, Json(json!({"error": "scripted failure"}))).into_response()
                    }
                    None => {
                        eprintln!("PROMPTS: {:?}", script.prompts());
                        (
                        axum::http::StatusCode::INTERNAL_SERVER_ERROR,
                        Json(json!({"error": "script exhausted"})),
                    )
                        .into_response()
                    }
                }
            }
        }),
    );
    tokio::spawn(async move { axum::serve(listener, app).await.unwrap() });
    format!("http://{addr}")
}

/// Assemble the core, an agent, and a provider pointing at the script.
async fn harness(
    tools: &[&str],
    script: Vec<Result<String, u16>>,
) -> (NubiCore, AgentProfile, ProviderConfig, Arc<Script>, tempfile::TempDir) {
    std::env::set_var("NUBI_DISABLE_OS_KEYCHAIN", "1");
    let tmp = tempfile::tempdir().unwrap();
    let core = NubiCore::initialize(tmp.path().to_owned()).unwrap();
    let tools: Vec<&str> = tools.to_vec();
    let agent = core
        .db
        .create_agent(
            serde_json::from_value(json!({
                "name": "Orbit", "role": "Writer", "personality": "Helpful",
                "avatarVariant": "cloud", "accentColor": "#8B76F6",
                "providerId": "lm-studio", "model": "fixture",
                "autonomyLevel": "balanced", "allowedTools": tools
            }))
            .unwrap(),
            &core.workspaces,
        )
        .unwrap();
    let script = Script::new(script);
    let mut provider = core.db.get_provider("lm-studio", |_| false).unwrap();
    provider.base_url = serve(script.clone()).await;
    provider.enabled = true;
    (core, agent, provider, script, tmp)
}

fn intention(requirements: Value) -> String {
    json!({"work": true, "objective": "do the thing", "requirements": requirements}).to_string()
}

fn plan(steps: Value) -> String {
    json!({"steps": steps}).to_string()
}

fn action(value: Value) -> String {
    format!("```nubi-action\n{value}\n```")
}

/// Drive one goal to completion.
async fn run(
    core: &NubiCore,
    agent: &AgentProfile,
    provider: &ProviderConfig,
    goal: &str,
) -> NubiResult<InferenceOutput> {
    let cancel = CancelToken::default();
    core.execute_goal(
        agent,
        provider,
        vec![ChatTurn {
            role: "user".into(),
            content: goal.into(),
        }],
        goal,
        None,
        &[],
        0,
        &cancel,
        &|_| {},
    )
    .await
}

// ---------------------------------------------------------------------------
// Semantic equivalence
// ---------------------------------------------------------------------------

#[tokio::test]
async fn differently_worded_requests_are_judged_by_evidence_only() {
    // Two phrasings of the same objective, in two languages. The interpreter
    // returns the same requirement for both, because that is its job; what this
    // test pins down is the backend's half of the contract: the run succeeds
    // only when the file exists, and the request's wording plays no part in that
    // decision.
    for goal in [
        "Salve o relatório em report.md",
        "could you write report.md for me, please",
    ] {
        let (core, agent, provider, _script, _tmp) = harness(
            &["write_file"],
            vec![
                Ok(intention(json!([
                    {"id": "file", "code": "write_file", "detail": "report.md"}
                ]))),
                Ok(plan(json!([
                    {"action": "write_file", "purpose": "Save the report", "satisfies": ["file"]}
                ]))),
                Ok(action(
                    json!({"action": "write_file", "path": "report.md", "content": "the report"}),
                )),
                Ok("Saved report.md.".into()),
            ],
        )
        .await;
        let out = run(&core, &agent, &provider, goal)
            .await
            .unwrap_or_else(|e| panic!("{goal}: {e}"));
        assert_eq!(out.content, "Saved report.md.");
        assert_eq!(
            std::fs::read_to_string(std::path::Path::new(&agent.workspace_path).join("report.md"))
                .unwrap(),
            "the report"
        );
    }
}

#[tokio::test]
async fn the_interpreter_receives_the_request_not_the_chat() {
    let (core, agent, provider, script, _tmp) = harness(
        &["write_file"],
        vec![
            Ok(intention(json!([
                {"id": "file", "code": "write_file", "detail": "notes.md"}
            ]))),
            Ok(plan(json!([
                {"action": "write_file", "purpose": "Save", "satisfies": ["file"]}
            ]))),
            Ok(action(json!({"action": "write_file", "path": "notes.md", "content": "x"}))),
            Ok("done".into()),
        ],
    )
    .await;
    run(&core, &agent, &provider, "grava isso em notes.md")
        .await
        .unwrap();
    let prompts = script.prompts();
    assert!(
        prompts[0].contains("You interpret a request"),
        "{:?}",
        prompts[0]
    );
    assert!(
        prompts[1].contains("You plan tool use"),
        "the plan phase must be its own call"
    );
}

// ---------------------------------------------------------------------------
// False success
// ---------------------------------------------------------------------------

#[tokio::test]
async fn claiming_success_without_a_receipt_is_refused() {
    // The interpreter decides a file must exist. The model then says it saved
    // one and never calls a tool. Every one of those replies is scripted, so the
    // only thing that can make this pass is the verifier refusing to accept
    // prose — which is exactly the bug this test exists to prevent returning.
    let mut replies = vec![
        Ok(intention(json!([
            {"id": "file", "code": "write_file", "detail": "report.md"}
        ]))),
        Ok(plan(json!([
            {"action": "write_file", "purpose": "Save", "satisfies": ["file"]}
        ]))),
    ];
    for _ in 0..8 {
        replies.push(Ok("I created report.md for you.".into()));
    }
    let (core, agent, provider, _script, _tmp) = harness(&["write_file"], replies).await;
    let error = run(&core, &agent, &provider, "salve o relatório em report.md")
        .await
        .expect_err("a claim without a receipt must not be reported as success");
    let text = error.to_string();
    assert!(
        text.contains("report.md") || text.contains("without new evidence"),
        "the failure must name what was missing: {text}"
    );
    assert!(
        !std::path::Path::new(&agent.workspace_path)
            .join("report.md")
            .exists(),
        "nothing may be reported done and nothing written"
    );
}

#[tokio::test]
async fn a_finish_action_cannot_stand_in_for_evidence() {
    let mut replies = vec![
        Ok(intention(json!([
            {"id": "file", "code": "write_file", "detail": "report.md"}
        ]))),
        Ok(plan(json!([
            {"action": "write_file", "purpose": "Save", "satisfies": ["file"]}
        ]))),
    ];
    for _ in 0..8 {
        replies.push(Ok(action(
            json!({"action": "finish", "content": "All done, report.md is saved."}),
        )));
    }
    let (core, agent, provider, _script, _tmp) = harness(&["write_file"], replies).await;
    let error = run(&core, &agent, &provider, "salve o relatório em report.md")
        .await
        .expect_err("finish without a receipt must be refused");
    // The refusal must reach the caller, not be turned into an answer.
    assert!(!error.to_string().is_empty());
}

// ---------------------------------------------------------------------------
// Tool failure
// ---------------------------------------------------------------------------

#[tokio::test]
async fn a_tool_that_fails_leaves_the_requirement_unproven() {
    // The plan is right and the model tries the right tool, but the path escapes
    // the workspace and the tool refuses. No receipt exists, so the run cannot
    // be reported as done no matter how confidently it is stated afterwards.
    let mut replies = vec![
        Ok(intention(json!([
            {"id": "file", "code": "write_file", "detail": "outside.md"}
        ]))),
        Ok(plan(json!([
            {"action": "write_file", "purpose": "Save", "satisfies": ["file"]}
        ]))),
        Ok(action(
            json!({"action": "write_file", "path": "../../outside.md", "content": "x"}),
        )),
    ];
    for _ in 0..8 {
        replies.push(Ok(action(
            json!({"action": "finish", "content": "Saved outside.md."}),
        )));
    }
    let (core, agent, provider, _script, _tmp) = harness(&["write_file"], replies).await;
    let error = run(&core, &agent, &provider, "salve em outside.md")
        .await
        .expect_err("a refused write must not count as evidence");
    assert!(!error.to_string().is_empty());
}

// ---------------------------------------------------------------------------
// Invalid plans
// ---------------------------------------------------------------------------

#[tokio::test]
async fn an_invalid_plan_is_repaired_once_before_the_run_continues() {
    let (core, agent, provider, script, _tmp) = harness(
        &["write_file"],
        vec![
            Ok(intention(json!([
                {"id": "file", "code": "write_file", "detail": "report.md"}
            ]))),
            // First attempt names a tool that does not exist.
            Ok(plan(json!([
                {"action": "sudo_write", "purpose": "Save", "satisfies": ["file"]}
            ]))),
            // The repair round gets it right.
            Ok(plan(json!([
                {"action": "write_file", "purpose": "Save", "satisfies": ["file"]}
            ]))),
            Ok(action(
                json!({"action": "write_file", "path": "report.md", "content": "ok"}),
            )),
            Ok("Saved.".into()),
        ],
    )
    .await;
    run(&core, &agent, &provider, "salve em report.md")
        .await
        .unwrap();
    // The correction was sent back as a distinct call carrying the reason.
    let prompts = script.prompts();
    let repair = script
        .seen
        .lock()
        .unwrap()
        .iter()
        .any(|body| body.to_string().contains("could not be used because"));
    assert!(repair, "the model must be told why the plan was rejected");
    assert!(prompts.len() >= 4);
}

#[tokio::test]
async fn a_plan_that_stays_invalid_does_not_weaken_the_requirement() {
    // Both plan attempts are unusable. The run continues — but the requirement
    // set is unchanged, so the same evidence is still demanded. A bad plan must
    // never become a lower bar.
    let (core, agent, provider, _script, _tmp) = harness(
        &["write_file"],
        vec![
            Ok(intention(json!([
                {"id": "file", "code": "write_file", "detail": "report.md"}
            ]))),
            Ok(plan(json!([
                {"action": "sudo_write", "purpose": "Save", "satisfies": ["file"]}
            ]))),
            Ok(plan(json!([
                {"action": "sudo_write", "purpose": "Save", "satisfies": ["file"]}
            ]))),
            Ok(action(
                json!({"action": "write_file", "path": "report.md", "content": "ok"}),
            )),
            Ok("Saved.".into()),
        ],
    )
    .await;
    run(&core, &agent, &provider, "salve em report.md")
        .await
        .unwrap();
}

#[tokio::test]
async fn a_plan_naming_a_forbidden_tool_is_rejected_before_it_runs() {
    // The agent cannot reach the terminal. A plan that asks for it must be
    // refused as a plan, not attempted and then denied at execution time, and the
    // requirement it was meant to prove must remain unmet.
    let (core, agent, provider, script, _tmp) = harness(
        &["write_file"],
        vec![
            Ok(intention(json!([
                {"id": "run", "code": "run_command", "detail": null}
            ]))),
            Ok(plan(json!([
                {"action": "run_command", "purpose": "Run it", "satisfies": ["run"]}
            ]))),
            Ok(plan(json!([
                {"action": "run_command", "purpose": "Run it", "satisfies": ["run"]}
            ]))),
            Ok(action(
                json!({"action": "finish", "content": "The command ran fine."}),
            )),
        ],
    )
    .await;
    let error = run(&core, &agent, &provider, "execute o comando")
        .await
        .expect_err("an unmet requirement must fail the run");
    assert!(!error.to_string().is_empty());
    let bodies = script.seen.lock().unwrap();
    assert!(
        bodies
            .iter()
            .any(|body| body.to_string().contains("terminal_exec")),
        "the refusal must name the missing permission"
    );
}

// ---------------------------------------------------------------------------
// Degraded interpretation
// ---------------------------------------------------------------------------

#[tokio::test]
async fn an_unreachable_interpreter_degrades_visibly_instead_of_silently() {
    // The interpreter call fails. The run falls back to the phrase tables so it
    // can still make progress, and records that it did, so a weaker run is never
    // mistaken for a semantic one.
    let (core, agent, provider, _script, _tmp) = harness(
        &["write_file"],
        vec![
            Err(401),
            Ok(plan(json!([
                {"action": "write_file", "purpose": "Save", "satisfies": ["floor-0"]}
            ]))),
            Ok(action(
                json!({"action": "write_file", "path": "report.md", "content": "ok"}),
            )),
            Ok("Saved.".into()),
        ],
    )
    .await;
    run(&core, &agent, &provider, "crie o arquivo report.md")
        .await
        .unwrap();
    let audit = core.db.list_audit_logs(50).unwrap();
    assert!(
        audit
            .iter()
            .any(|entry| entry.action == "goal.intention" && entry.details.contains("keyword-floor")),
        "a degraded interpretation must appear in the audit trail: {audit:?}"
    );
}
