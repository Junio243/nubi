// Copyright 2026 Nubi Contributors
// SPDX-License-Identifier: Apache-2.0

//! End-to-end regression tests for the four-phase semantic coordinator
//! against real SQLite storage, real isolated workspaces, real policy gates,
//! and a scripted local OpenAI-compatible HTTP server.

use crate::models::{AgentProfile, NubiResult, ProviderConfig};
use crate::orchestrator::NubiCore;
use crate::providers::{CancelToken, ChatTurn, InferenceOutput};
use axum::{response::IntoResponse, routing::post, Json, Router};
use serde_json::{json, Value};
use std::{
    collections::VecDeque,
    sync::{Arc, Mutex},
};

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
                        let code = axum::http::StatusCode::from_u16(status).unwrap();
                        (code, Json(json!({"error": "scripted failure"}))).into_response()
                    }
                    None => (
                        axum::http::StatusCode::INTERNAL_SERVER_ERROR,
                        Json(json!({"error": "script exhausted"})),
                    )
                        .into_response(),
                }
            }
        }),
    );
    tokio::spawn(async move { axum::serve(listener, app).await.unwrap() });
    format!("http://{addr}")
}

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
    json!({"work": true, "domain": "files", "objective": "do the thing", "requirements": requirements})
        .to_string()
}

fn plan(steps: Value) -> String {
    json!({"steps": steps}).to_string()
}

fn action(value: Value) -> String {
    format!("```nubi-action\n{value}\n```")
}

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
        None,
    )
    .await
}

#[tokio::test]
async fn differently_worded_requests_are_judged_by_evidence_only() {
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

#[tokio::test]
async fn claiming_success_without_a_receipt_is_refused() {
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
    assert!(!error.to_string().is_empty());
}

#[tokio::test]
async fn a_tool_that_fails_leaves_the_requirement_unproven() {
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

#[tokio::test]
async fn an_invalid_plan_is_repaired_once_before_the_run_continues() {
    let (core, agent, provider, script, _tmp) = harness(
        &["write_file"],
        vec![
            Ok(intention(json!([
                {"id": "file", "code": "write_file", "detail": "report.md"}
            ]))),
            Ok(plan(json!([
                {"action": "sudo_write", "purpose": "Save", "satisfies": ["file"]}
            ]))),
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
            Ok(action(
                json!({"action": "finish", "content": "The command ran fine."}),
            )),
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

#[tokio::test]
async fn an_unreachable_interpreter_degrades_visibly_instead_of_silently() {
    let (core, agent, provider, _script, _tmp) = harness(
        &["write_file"],
        vec![
            Err(409),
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

#[tokio::test]
async fn an_irrelevant_file_write_does_not_satisfy_the_requested_file() {
    let (core, agent, provider, _script, _tmp) = harness(
        &["write_file"],
        vec![
            Ok(intention(json!([
                {"id": "file", "code": "write_file", "detail": "report.md"}
            ]))),
            Ok(plan(json!([
                {"action": "write_file", "purpose": "Save report.md", "satisfies": ["file"]}
            ]))),
            Ok(action(
                json!({"action": "write_file", "path": "wrong.md", "content": "irrelevant"}),
            )),
            Ok(action(
                json!({"action": "finish", "content": "Pronto! Salvei report.md."}),
            )),
            Ok(action(
                json!({"action": "finish", "content": "Pronto! Salvei report.md."}),
            )),
            Ok(action(
                json!({"action": "finish", "content": "Pronto! Salvei report.md."}),
            )),
        ],
    )
    .await;
    let err = run(&core, &agent, &provider, "salve o relatório em report.md")
        .await
        .expect_err("unrelated file write must not satisfy report.md");
    let text = err.to_string();
    assert!(
        text.contains("report.md") || text.contains("without new evidence"),
        "unexpected error: {text}"
    );
    assert!(!std::path::Path::new(&agent.workspace_path).join("report.md").exists());
}

#[tokio::test]
async fn an_irrelevant_command_does_not_satisfy_the_requested_command() {
    let (core, agent, provider, _script, _tmp) = harness(
        &["terminal_exec"],
        vec![
            Ok(json!({
                "work": true,
                "domain": "coding",
                "objective": "Run expected echo",
                "requirements": [{"id": "cmd", "code": "run_command", "detail": "echo expected-target"}]
            })
            .to_string()),
            Ok(plan(json!([
                {"action": "run_command", "purpose": "Run expected command", "satisfies": ["cmd"]}
            ]))),
            Ok(action(
                json!({"action": "run_command", "command": "echo unrelated"}),
            )),
            Ok(action(
                json!({"action": "finish", "content": "Executei o comando esperado."}),
            )),
            Ok(action(
                json!({"action": "finish", "content": "Executei o comando esperado."}),
            )),
            Ok(action(
                json!({"action": "finish", "content": "Executei o comando esperado."}),
            )),
        ],
    )
    .await;
    // Allow routine commands without waiting for an approval modal in this test.
    let mut updated = agent.clone();
    updated.autonomy_level = "autonomous".into();
    let agent = core
        .db
        .update_agent(&updated.id, serde_json::from_value(json!(updated)).unwrap())
        .unwrap();
    let err = run(&core, &agent, &provider, "Execute echo expected-target")
        .await
        .expect_err("irrelevant command exit 0 must not satisfy requested command");
    let text = err.to_string();
    assert!(
        text.contains("expected-target") || text.contains("without new evidence") || text.contains("not"),
        "unexpected error: {text}"
    );
}
