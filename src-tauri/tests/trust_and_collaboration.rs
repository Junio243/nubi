// Copyright 2026 Nubi Contributors
// SPDX-License-Identifier: Apache-2.0

//! Round-2 regression tests covering all six structural acceptance criteria:
//! 1. Reliable memory tied to verified evidence + legacy review queue (zero deletion)
//! 2. Real team collaboration (authorized artifact sharing, DAG dependencies, integrated project)
//! 3. Provider honesty (4 readiness states, Copilot never ready from `gh` alone, model catalog refresh)
//! 4. Efficiency (zero-token local echo, compact LLM-driven echo far below 8,941 tokens, per-goal usage)
//! 5. Task completion (multi-step novel exploration succeeds while genuine 3-round stall still fails)
//! 6. Conversations create validation & transactional delete cascade protecting primary personal room

use axum::{
    routing::{get, post},
    Json, Router,
};
use nubi_lib::{
    gateway::dispatch_rpc_command,
    memory::{MemorySource, MemoryType},
    models::{CreateAgentInput, CreateRoomInput, ParallelTaskItemInput, UpdateProviderInput},
    orchestrator::NubiCore,
    providers::probe_provider_health,
};
use serde_json::{json, Value};
use std::sync::{
    atomic::{AtomicUsize, Ordering},
    Arc, Mutex,
};

fn init_env() {
    std::env::set_var("NUBI_DISABLE_OS_KEYCHAIN", "1");
}

async fn spawn_mock_http(app: Router) -> (String, tokio::task::JoinHandle<()>) {
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let addr = listener.local_addr().unwrap();
    let handle = tokio::spawn(async move {
        axum::serve(listener, app).await.unwrap();
    });
    (format!("http://{addr}"), handle)
}

fn configure_lm_studio(core: &NubiCore, base_url: &str, model: &str) {
    let existing = core
        .db
        .get_provider("lm-studio", |k| core.vault.has_secret(k))
        .unwrap();
    core.db
        .update_provider(&UpdateProviderInput {
            id: existing.id,
            auth_mode: existing.auth_mode,
            base_url: format!("{base_url}/v1"),
            binary_command: String::new(),
            default_model: model.to_string(),
            enabled: true,
            api_secret: None,
            idle_timeout_secs: Some(30),
        })
        .unwrap();
    core.db.update_provider_health("lm-studio", "ready").unwrap();
}

fn make_agent(
    core: &NubiCore,
    name: &str,
    role: &str,
    provider_id: &str,
    model: &str,
    tools: Vec<&str>,
) -> nubi_lib::models::AgentProfile {
    core.db
        .create_agent(
            CreateAgentInput {
                name: name.to_string(),
                role: role.to_string(),
                personality: "Helpful and thorough".to_string(),
                avatar_variant: "nubi-core".to_string(),
                accent_color: "#8B76F6".to_string(),
                avatar_accessory: "none".to_string(),
                avatar_eyes: "sparkle".to_string(),
                provider_id: provider_id.to_string(),
                model: model.to_string(),
                inherit_provider_model: Some(false),
                autonomy_level: "autonomous".to_string(),
                allowed_tools: tools.into_iter().map(str::to_string).collect(),
            },
            &core.workspaces,
        )
        .unwrap()
}

fn completion_json(content: &str, prompt_tokens: u64, completion_tokens: u64) -> Json<Value> {
    Json(json!({
        "id": "chatcmpl-test",
        "object": "chat.completion",
        "choices": [{
            "index": 0,
            "message": { "role": "assistant", "content": content },
            "finish_reason": "stop"
        }],
        "usage": {
            "prompt_tokens": prompt_tokens,
            "completion_tokens": completion_tokens,
            "total_tokens": prompt_tokens + completion_tokens
        }
    }))
}

#[tokio::test]
async fn failed_command_is_never_learned_as_success() {
    init_env();
    let tmp = tempfile::tempdir().unwrap();
    let core = NubiCore::initialize(tmp.path().to_path_buf()).unwrap();
    let fail_cmd = if cfg!(windows) {
        "cmd /C exit 1"
    } else {
        "sh -c \"exit 1\""
    };
    let step = Arc::new(AtomicUsize::new(0));
    let step_c = step.clone();
    let (url, srv) = spawn_mock_http(Router::new().route(
        "/v1/chat/completions",
        post(move |Json(body): Json<Value>| {
            let step_c = step_c.clone();
            async move {
                let sys = body["messages"][0]["content"].as_str().unwrap_or("");
                if sys.contains("You interpret a request") {
                    return completion_json(
                        &json!({
                            "work": true,
                            "domain": "coding",
                            "objective": "Run failing command",
                            "requirements": [{"id": "c1", "code": "run_command", "detail": fail_cmd}]
                        })
                        .to_string(),
                        120,
                        40,
                    );
                }
                let n = step_c.fetch_add(1, Ordering::SeqCst);
                if n == 0 {
                    completion_json(
                        &format!(
                            "```nubi-action\n{{\"action\":\"run_command\",\"plan\":\"Execute failing command\",\"command\":{}}}\n```",
                            serde_json::to_string(fail_cmd).unwrap()
                        ),
                        160,
                        50,
                    )
                } else {
                    completion_json("Command exited with error.", 160, 30)
                }
            }
        }),
    ))
    .await;
    configure_lm_studio(&core, &url, "fixture");
    let agent = make_agent(&core, "Runner", "Operator", "lm-studio", "fixture", vec!["terminal_exec"]);
    let room = core
        .db
        .create_room(CreateRoomInput {
            title: "Fail cmd room".into(),
            kind: "direct".into(),
            goal: "Fail check".into(),
            agent_ids: vec![agent.id.clone()],
        })
        .unwrap();

    let _ = core
        .send_room_message(&room.id, "Execute o comando de teste que falha e confirme o resultado.")
        .await;

    let memories = core
        .memory
        .query_memories(None, None, Some(&agent.id), None, None, None, 50, false)
        .unwrap();
    let bad_success = memories.iter().any(|m| {
        m.memory.category.contains("execution")
            && m.memory.metadata.get("verified").and_then(Value::as_bool) == Some(true)
            && m.memory.content.to_lowercase().contains("succeeded")
    });
    assert!(!bad_success, "failed command must never be stored as a verified success: {memories:?}");
    srv.abort();
}

#[tokio::test]
async fn legacy_suspect_memories_enter_review_without_deletion() {
    init_env();
    let tmp = tempfile::tempdir().unwrap();
    let core = NubiCore::initialize(tmp.path().to_path_buf()).unwrap();
    let agent = make_agent(&core, "MemBot", "Assistant", "lm-studio", "fixture", vec!["remember_fact"]);

    let m_exit = core
        .memory
        .store_memory(
            MemoryType::Procedural,
            "execution.success",
            "Ran command build.sh with exit code 1 and finished cleanly",
            vec!["execution".into()],
            4,
            MemorySource::Learned,
            Some(&agent.id),
            None,
            None,
            None,
            0.9,
            vec![],
            json!({"tool": "run_command"}),
        )
        .unwrap();
    let m_unverified = core
        .memory
        .store_memory(
            MemoryType::Procedural,
            "execution.success",
            "Completed deployment step",
            vec!["execution".into()],
            4,
            MemorySource::Learned,
            Some(&agent.id),
            None,
            None,
            None,
            0.9,
            vec![],
            json!({"verified": false, "tool": "run_command"}),
        )
        .unwrap();
    let m_valid = core
        .memory
        .store_memory(
            MemoryType::Procedural,
            "execution.success",
            "Verified echo command ran cleanly",
            vec!["execution".into()],
            4,
            MemorySource::Learned,
            Some(&agent.id),
            None,
            None,
            None,
            0.9,
            vec![],
            json!({"verified": true, "exit_code": 0, "tool": "run_command"}),
        )
        .unwrap();

    let flagged_first = core.memory.audit_legacy_lessons().unwrap();
    assert_eq!(flagged_first, 2, "both suspect legacy lessons must be flagged");
    let flagged_second = core.memory.audit_legacy_lessons().unwrap();
    assert_eq!(flagged_second, 0, "audit must be idempotent");

    // Zero deletion: all 3 rows still exist when including withheld items.
    let all = core
        .memory
        .query_memories_with(None, None, Some(&agent.id), None, None, None, 50, false, true)
        .unwrap();
    assert_eq!(all.len(), 3, "audit must never delete legacy memories silently");

    // Suspect rows are withheld from normal retrieval and prompt injection.
    let active = core
        .memory
        .query_memories(None, None, Some(&agent.id), None, None, None, 50, false)
        .unwrap();
    assert_eq!(active.len(), 1);
    assert_eq!(active[0].memory.id, m_valid.id);
    let prompt = core
        .memory
        .memories_for_prompt("deployment build", Some(&agent.id), 10)
        .unwrap();
    assert!(!prompt.iter().any(|m| m.content.contains("exit code 1")));
    assert!(!prompt.iter().any(|m| m.content.contains("Completed deployment step")));

    // RPC lists review queue and resolves confirm/dismiss properly.
    let reviews = dispatch_rpc_command(&core, "list_memory_reviews", json!({}))
        .await
        .unwrap();
    let arr = reviews.as_array().unwrap();
    assert_eq!(arr.len(), 2);

    dispatch_rpc_command(
        &core,
        "resolve_memory_review",
        json!({ "id": m_exit.id, "keep": false }),
    )
    .await
    .unwrap();
    dispatch_rpc_command(
        &core,
        "resolve_memory_review",
        json!({ "id": m_unverified.id, "keep": true }),
    )
    .await
    .unwrap();

    let remaining = core.memory.list_review_memories().unwrap();
    assert!(remaining.is_empty());
    let after = core
        .memory
        .query_memories(None, None, Some(&agent.id), None, None, None, 50, false)
        .unwrap();
    let ids: Vec<&str> = after.iter().map(|m| m.memory.id.as_str()).collect();
    assert!(ids.contains(&m_valid.id.as_str()));
    assert!(ids.contains(&m_unverified.id.as_str()));
    assert!(!ids.contains(&m_exit.id.as_str()));
}

#[tokio::test]
async fn team_website_collaboration_produces_single_integrated_project() {
    init_env();
    let tmp = tempfile::tempdir().unwrap();
    let core = NubiCore::initialize(tmp.path().to_path_buf()).unwrap();
    let coord_step = Arc::new(AtomicUsize::new(0));
    let coord_step_c = coord_step.clone();
    let (url, srv) = spawn_mock_http(Router::new().route(
        "/v1/chat/completions",
        post(move |Json(body): Json<Value>| {
            let coord_step_c = coord_step_c.clone();
            async move {
                let sys = body["messages"][0]["content"].as_str().unwrap_or("");
                let user = body["messages"]
                    .as_array()
                    .and_then(|a| a.last())
                    .and_then(|m| m["content"].as_str())
                    .unwrap_or("");
                if sys.contains("You interpret a request") {
                    if user.contains("style.css") && sys.contains("write_file") && !user.contains("equipe") && !user.contains("team") {
                        return completion_json(
                            &json!({
                                "work": true,
                                "domain": "coding",
                                "objective": "Write style.css",
                                "requirements": [{"id": "f1", "code": "write_file", "detail": "style.css"}]
                            })
                            .to_string(),
                            80,
                            30,
                        );
                    }
                    if user.contains("index.html") && !user.contains("equipe") && !user.contains("team") {
                        return completion_json(
                            &json!({
                                "work": true,
                                "domain": "coding",
                                "objective": "Write index.html",
                                "requirements": [{"id": "f2", "code": "write_file", "detail": "index.html"}]
                            })
                            .to_string(),
                            80,
                            30,
                        );
                    }
                    return completion_json(
                        &json!({
                            "work": true,
                            "domain": "coding",
                            "objective": "Build integrated website with team",
                            "requirements": [{"id": "p1", "code": "integrate_project", "detail": null}]
                        })
                        .to_string(),
                        120,
                        40,
                    );
                }
                if sys.contains("You plan tool use") {
                    if sys.contains("\"f1\"") {
                        return completion_json(&json!({"steps":[{"action":"write_file","purpose":"Create style.css","satisfies":["f1"]}]}).to_string(), 60, 20);
                    }
                    if sys.contains("\"f2\"") {
                        return completion_json(&json!({"steps":[{"action":"write_file","purpose":"Create index.html","satisfies":["f2"]}]}).to_string(), 60, 20);
                    }
                    return completion_json(&json!({"steps":[{"action":"delegate_task","purpose":"Delegate parts","satisfies":[]},{"action":"integrate_project","purpose":"Integrate project","satisfies":["p1"]}]}).to_string(), 80, 25);
                }
                if sys.contains("You are Designer") || (sys.contains("Designer") && user.contains("style.css") && !user.contains("index.html")) {
                    if user.contains("Receipt") || user.contains("Every requirement") || user.contains("verified") {
                        return completion_json("Created style.css.", 80, 20);
                    }
                    return completion_json(
                        "```nubi-action\n{\"action\":\"write_file\",\"plan\":\"Create CSS\",\"path\":\"style.css\",\"content\":\"body { background: #faf5ef; color: #2a1237; }\"}\n```",
                        100,
                        40,
                    );
                }
                if sys.contains("You are Developer") || (sys.contains("Developer") && user.contains("index.html") && !user.contains("equipe")) {
                    if user.contains("Receipt") || user.contains("Every requirement") || user.contains("verified") {
                        return completion_json("Created index.html referencing style.css.", 80, 20);
                    }
                    return completion_json(
                        "```nubi-action\n{\"action\":\"write_file\",\"plan\":\"Create HTML\",\"path\":\"index.html\",\"content\":\"<!doctype html><html><head><link rel=\\\"stylesheet\\\" href=\\\"style.css\\\"></head><body><h1>Nubi</h1></body></html>\"}\n```",
                        100,
                        40,
                    );
                }
                let n = coord_step_c.fetch_add(1, Ordering::SeqCst);
                match n {
                    0 => completion_json(
                        "```nubi-action\n{\"action\":\"delegate_task\",\"plan\":\"Ask Designer for CSS\",\"target_agent\":\"Designer\",\"instructions\":\"Create style.css\",\"arguments\":{\"deliver\":[\"style.css\"]}}\n```",
                        120,
                        45,
                    ),
                    1 => completion_json(
                        "```nubi-action\n{\"action\":\"delegate_task\",\"plan\":\"Ask Developer for HTML\",\"target_agent\":\"Developer\",\"instructions\":\"Create index.html linking style.css\",\"arguments\":{\"depends_on\":[\"style.css\"],\"deliver\":[\"index.html\"]}}\n```",
                        120,
                        45,
                    ),
                    2 => completion_json(
                        "```nubi-action\n{\"action\":\"integrate_project\",\"plan\":\"Verify integrated website\"}\n```",
                        120,
                        30,
                    ),
                    _ => completion_json("Integrated project verified with style.css and index.html.", 100, 25),
                }
            }
        }),
    ))
    .await;
    configure_lm_studio(&core, &url, "fixture");

    let coord = make_agent(
        &core,
        "Coordinator",
        "Lead",
        "lm-studio",
        "fixture",
        vec!["delegate_task", "integrate_project", "write_file", "read_file", "list_files"],
    );
    let designer = make_agent(&core, "Designer", "UI Designer", "lm-studio", "fixture", vec!["write_file", "read_file"]);
    let dev = make_agent(&core, "Developer", "Web Developer", "lm-studio", "fixture", vec!["write_file", "read_file"]);
    let room = core
        .db
        .create_room(CreateRoomInput {
            title: "Website Team".into(),
            kind: "team".into(),
            goal: "Create one integrated website".into(),
            agent_ids: vec![coord.id.clone(), designer.id.clone(), dev.id.clone()],
        })
        .unwrap();

    let replies = core
        .send_room_message(
            &room.id,
            "@Coordinator Monte com a equipe um site integrado com style.css e index.html.",
        )
        .await
        .unwrap();
    assert!(!replies.is_empty());

    let audits = core.db.list_audit_logs(50).unwrap();
    let actions: Vec<&str> = audits.iter().map(|a| a.action.as_str()).collect();
    assert!(actions.contains(&"artifact.collect"), "missing artifact.collect in {actions:?}");
    assert!(actions.contains(&"artifact.share"), "missing artifact.share in {actions:?}");
    assert!(actions.contains(&"project.integrate"), "missing project.integrate in {actions:?}");

    // Verify Developer received the shared CSS file inside its workspace.
    let dev_files = core
        .workspaces
        .list_files(std::path::Path::new(&dev.workspace_path), "shared")
        .unwrap_or_default();
    assert!(
        dev_files.iter().any(|f| f.name == "style.css"),
        "expected shared/style.css in developer workspace: {dev_files:?}"
    );
    srv.abort();
}

#[tokio::test]
async fn parallel_dag_respects_dependencies_and_consolidates() {
    init_env();
    let tmp = tempfile::tempdir().unwrap();
    let core = NubiCore::initialize(tmp.path().to_path_buf()).unwrap();
    let order = Arc::new(Mutex::new(Vec::<String>::new()));
    let order_c = order.clone();
    let css_done = Arc::new(std::sync::atomic::AtomicBool::new(false));
    let html_done = Arc::new(std::sync::atomic::AtomicBool::new(false));
    let css_c = css_done.clone();
    let html_c = html_done.clone();
    let (url, srv) = spawn_mock_http(Router::new().route(
        "/v1/chat/completions",
        post(move |Json(body): Json<Value>| {
            let order_c = order_c.clone();
            let css_c = css_c.clone();
            let html_c = html_c.clone();
            async move {
                let sys = body["messages"][0]["content"].as_str().unwrap_or("");
                let non_sys = body["messages"]
                    .as_array()
                    .map(|arr| {
                        arr.iter()
                            .filter(|m| m["role"].as_str() != Some("system"))
                            .map(|m| m.to_string())
                            .collect::<Vec<_>>()
                            .join("\n")
                    })
                    .unwrap_or_default();
                if sys.contains("You interpret a request") {
                    if non_sys.contains("style.css") && !non_sys.contains("index.html") {
                        return completion_json(
                            &json!({"work": true, "domain": "coding", "objective": "Write css", "requirements": [{"id":"f1","code":"write_file","detail":"style.css"}]}).to_string(),
                            40,
                            20,
                        );
                    }
                    return completion_json(
                        &json!({"work": true, "domain": "coding", "objective": "Write html", "requirements": [{"id":"f2","code":"write_file","detail":"index.html"}]}).to_string(),
                        40,
                        20,
                    );
                }
                if sys.contains("You plan tool use") {
                    if sys.contains("\"f1\"") {
                        return completion_json(&json!({"steps":[{"action":"write_file","purpose":"Write css","satisfies":["f1"]}]}).to_string(), 40, 15);
                    }
                    return completion_json(&json!({"steps":[{"action":"write_file","purpose":"Write html","satisfies":["f2"]}]}).to_string(), 40, 15);
                }
                if non_sys.contains("style.css") && !non_sys.contains("index.html") {
                    if css_c.swap(true, Ordering::SeqCst) {
                        return completion_json("Done css.", 40, 10);
                    }
                    order_c.lock().unwrap().push("css".into());
                    completion_json(
                        "```nubi-action\n{\"action\":\"write_file\",\"plan\":\"Write css\",\"path\":\"style.css\",\"content\":\"body{color:purple}\"}\n```",
                        40,
                        25,
                    )
                } else {
                    if html_c.swap(true, Ordering::SeqCst) {
                        return completion_json("Done html.", 40, 10);
                    }
                    order_c.lock().unwrap().push("html".into());
                    completion_json(
                        "```nubi-action\n{\"action\":\"write_file\",\"plan\":\"Write html\",\"path\":\"index.html\",\"content\":\"<html><link rel=\\\"stylesheet\\\" href=\\\"style.css\\\"></html>\"}\n```",
                        40,
                        25,
                    )
                }
            }
        }),
    ))
    .await;
    configure_lm_studio(&core, &url, "fixture");

    let designer = make_agent(&core, "DagDesigner", "Designer", "lm-studio", "fixture", vec!["write_file", "read_file"]);
    let dev = make_agent(&core, "DagDev", "Dev", "lm-studio", "fixture", vec!["write_file", "read_file"]);
    let room = core
        .db
        .create_room(CreateRoomInput {
            title: "DAG Room".into(),
            kind: "team".into(),
            goal: "DAG test".into(),
            agent_ids: vec![designer.id.clone(), dev.id.clone()],
        })
        .unwrap();

    let tasks = core
        .dispatch_parallel_tasks(
            Some(room.id.clone()),
            vec![
                ParallelTaskItemInput {
                    id: Some("t_html".into()),
                    agent_id: dev.id.clone(),
                    title: "Build HTML".into(),
                    instructions: "Write index.html referencing style.css".into(),
                    depends_on: vec!["t_css".into()],
                    deliver: vec!["index.html".into()],
                    consolidate_in_agent_id: Some(dev.id.clone()),
                },
                ParallelTaskItemInput {
                    id: Some("t_css".into()),
                    agent_id: designer.id.clone(),
                    title: "Build CSS".into(),
                    instructions: "Write style.css".into(),
                    depends_on: vec![],
                    deliver: vec!["style.css".into()],
                    consolidate_in_agent_id: Some(dev.id.clone()),
                },
            ],
        )
        .await
        .unwrap();
    assert_eq!(tasks.len(), 2);
    assert!(tasks.iter().all(|t| t.status == "completed"), "{tasks:?}");
    assert_eq!(*order.lock().unwrap(), vec!["css", "html"], "dependency wave must run css before html");
    srv.abort();
}

#[tokio::test]
async fn copilot_is_not_ready_just_because_gh_is_authenticated() {
    init_env();
    let tmp = tempfile::tempdir().unwrap();
    let core = NubiCore::initialize(tmp.path().to_path_buf()).unwrap();

    let script_path = if cfg!(windows) {
        let p = tmp.path().join("fake-gh.cmd");
        std::fs::write(
            &p,
            "@echo off\r\nif \"%1\"==\"--version\" (echo gh version 2.60.0 & exit /b 0)\r\nif \"%1\"==\"auth\" (echo Logged in to github.com & exit /b 0)\r\nif \"%1\"==\"extension\" (exit /b 0)\r\nexit /b 0\r\n",
        )
        .unwrap();
        p
    } else {
        let p = tmp.path().join("fake-gh.sh");
        std::fs::write(
            &p,
            "#!/bin/sh\nif [ \"$1\" = \"--version\" ]; then echo \"gh version 2.60.0\"; exit 0; fi\nif [ \"$1\" = \"auth\" ]; then echo \"Logged in to github.com\"; exit 0; fi\nif [ \"$1\" = \"extension\" ]; then exit 0; fi\nexit 0\n",
        )
        .unwrap();
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            let mut perms = std::fs::metadata(&p).unwrap().permissions();
            perms.set_mode(0o755);
            std::fs::set_permissions(&p, perms).unwrap();
        }
        p
    };

    let existing = core
        .db
        .get_provider("github-copilot", |k| core.vault.has_secret(k))
        .unwrap();
    core.db
        .update_provider(&UpdateProviderInput {
            id: existing.id,
            auth_mode: existing.auth_mode,
            base_url: existing.base_url,
            binary_command: script_path.to_string_lossy().to_string(),
            default_model: existing.default_model,
            enabled: true,
            api_secret: None,
            idle_timeout_secs: Some(30),
        })
        .unwrap();

    let report_json = dispatch_rpc_command(&core, "probe_provider", json!({ "id": "github-copilot" }))
        .await
        .unwrap();
    assert_eq!(report_json["installed"], true);
    assert_eq!(report_json["authenticated"], true);
    assert_eq!(report_json["inferenceVerified"], false);
    assert_eq!(report_json["authReady"], false);
    assert_eq!(report_json["status"], "authenticated");

    let agent = make_agent(&core, "CopilotAgent", "Coder", "github-copilot", "", vec!["list_files"]);
    let provider = core
        .db
        .get_provider("github-copilot", |k| core.vault.has_secret(k))
        .unwrap();
    assert_eq!(provider.last_status, "authenticated");
    let plan = nubi_lib::orchestrator::coordinator::plan_request("list files");
    let resolved = core.resolve_turn_provider(&agent, &plan);
    assert!(resolved.is_err(), "authenticated-only Copilot must not be selected for turns: {resolved:?}");
}

#[tokio::test]
async fn missing_model_in_catalog_marks_model_unavailable_and_refresh_updates_catalog() {
    init_env();
    let tmp = tempfile::tempdir().unwrap();
    let core = NubiCore::initialize(tmp.path().to_path_buf()).unwrap();

    let (url, srv) = spawn_mock_http(
        Router::new()
            .route(
                "/v1/models",
                get(|| async {
                    Json(json!({
                        "data": [
                            { "id": "alpha-1" },
                            { "id": "beta-2" }
                        ]
                    }))
                }),
            )
            .route("/api/tags", get(|| async { Json(json!({ "models": [] })) })),
    )
    .await;

    configure_lm_studio(&core, &url, "nonexistent-model");
    let refreshed = dispatch_rpc_command(&core, "refresh_provider_models", json!({ "id": "lm-studio" }))
        .await
        .unwrap();
    assert_eq!(refreshed["status"], "model_unavailable");
    assert_eq!(refreshed["modelAvailable"], false);
    let models: Vec<String> = serde_json::from_value(refreshed["models"].clone()).unwrap();
    assert_eq!(models, vec!["alpha-1", "beta-2"]);

    let cached = dispatch_rpc_command(&core, "get_provider_models", json!({ "id": "lm-studio" }))
        .await
        .unwrap();
    assert_eq!(cached["models"], json!(["alpha-1", "beta-2"]));

    // Ollama with 0 installed models must report model_unavailable.
    let ollama = core
        .db
        .get_provider("ollama", |k| core.vault.has_secret(k))
        .unwrap();
    core.db
        .update_provider(&UpdateProviderInput {
            id: ollama.id,
            auth_mode: ollama.auth_mode,
            base_url: url.clone(),
            binary_command: String::new(),
            default_model: "llama3.2".into(),
            enabled: true,
            api_secret: None,
            idle_timeout_secs: Some(30),
        })
        .unwrap();
    let updated_ollama = core
        .db
        .get_provider("ollama", |k| core.vault.has_secret(k))
        .unwrap();
    let report = probe_provider_health(&updated_ollama, &core.vault).await;
    assert_eq!(report.status, "model_unavailable");
    assert!(!report.model_available);
    srv.abort();
}

#[tokio::test]
async fn simple_echo_uses_zero_tokens_via_fast_path() {
    init_env();
    let tmp = tempfile::tempdir().unwrap();
    let core = NubiCore::initialize(tmp.path().to_path_buf()).unwrap();
    let calls = Arc::new(AtomicUsize::new(0));
    let calls_c = calls.clone();
    let (url, srv) = spawn_mock_http(Router::new().route(
        "/v1/chat/completions",
        post(move || {
            let calls_c = calls_c.clone();
            async move {
                calls_c.fetch_add(1, Ordering::SeqCst);
                completion_json("should not be called", 500, 100)
            }
        }),
    ))
    .await;
    configure_lm_studio(&core, &url, "fixture");
    let agent = make_agent(&core, "FastBot", "Operator", "lm-studio", "fixture", vec!["terminal_exec"]);
    let room = core
        .db
        .create_room(CreateRoomInput {
            title: "Fast echo".into(),
            kind: "direct".into(),
            goal: "Echo fast".into(),
            agent_ids: vec![agent.id.clone()],
        })
        .unwrap();

    let replies = core
        .send_room_message(&room.id, "execute echo hello-nubi")
        .await
        .unwrap();
    assert_eq!(calls.load(Ordering::SeqCst), 0, "direct echo must use 0 LLM calls");
    assert!(
        replies.iter().any(|m| m.sender_kind == "agent" && m.content.contains("hello-nubi")),
        "expected an agent reply containing hello-nubi, got: {replies:#?}"
    );
    assert!(
        !replies.iter().any(|m| m.sender_kind == "system"),
        "unexpected system error reply during fast-path echo: {replies:#?}"
    );
    let usage = core.db.get_token_usage_summary().unwrap();
    assert_eq!(usage.total_tokens, 0);
    srv.abort();
}

#[tokio::test]
async fn llm_driven_echo_stays_far_below_8941_tokens_and_tracks_goal_usage() {
    init_env();
    let tmp = tempfile::tempdir().unwrap();
    let core = NubiCore::initialize(tmp.path().to_path_buf()).unwrap();
    let calls = Arc::new(AtomicUsize::new(0));
    let prompt_chars = Arc::new(Mutex::new(Vec::<usize>::new()));
    let seen_sys = Arc::new(Mutex::new(Vec::<String>::new()));
    let calls_c = calls.clone();
    let chars_c = prompt_chars.clone();
    let sys_c = seen_sys.clone();

    let (url, srv) = spawn_mock_http(Router::new().route(
        "/v1/chat/completions",
        post(move |Json(body): Json<Value>| {
            let calls_c = calls_c.clone();
            let chars_c = chars_c.clone();
            let sys_c = sys_c.clone();
            async move {
                let n = calls_c.fetch_add(1, Ordering::SeqCst);
                let serialized = serde_json::to_string(&body["messages"]).unwrap_or_default();
                let est_tokens = (serialized.len() / 4) as u64;
                chars_c.lock().unwrap().push(serialized.len());
                let sys = body["messages"][0]["content"].as_str().unwrap_or("").to_string();
                sys_c.lock().unwrap().push(sys.clone());
                assert!(!sys.contains("You plan tool use"), "single-requirement goal should skip planning call");
                if sys.contains("You interpret a request") {
                    return completion_json(
                        &json!({
                            "work": true,
                            "domain": "coding",
                            "objective": "Run echo nubi-eff-ok",
                            "requirements": [{"id": "c1", "code": "run_command", "detail": "echo nubi-eff-ok"}]
                        })
                        .to_string(),
                        est_tokens,
                        35,
                    );
                }
                if n == 1 {
                    completion_json(
                        "```nubi-action\n{\"action\":\"run_command\",\"plan\":\"Run echo\",\"command\":\"echo nubi-eff-ok\"}\n```",
                        est_tokens,
                        35,
                    )
                } else {
                    completion_json("Done: nubi-eff-ok.", est_tokens, 15)
                }
            }
        }),
    ))
    .await;
    configure_lm_studio(&core, &url, "fixture");
    // Only grant run_command — ungranted tools like create_pdf / delegate_task must NOT bloat the prompt.
    let agent = make_agent(&core, "LeanBot", "Operator", "lm-studio", "fixture", vec!["terminal_exec"]);
    let room = core
        .db
        .create_room(CreateRoomInput {
            title: "Efficiency room".into(),
            kind: "direct".into(),
            goal: "Echo efficiency".into(),
            agent_ids: vec![agent.id.clone()],
        })
        .unwrap();

    let replies = core
        .send_room_message(&room.id, "Execute o comando echo nubi-eff-ok e confirme o resultado.")
        .await
        .unwrap();
    assert!(
        replies.iter().any(|m| m.sender_kind == "agent"),
        "expected an agent reply for llm-driven echo, got: {replies:#?}"
    );
    assert!(
        !replies.iter().any(|m| m.sender_kind == "system"),
        "unexpected system error reply during llm-driven echo: {replies:#?}"
    );
    // Wait briefly so any unintended background LLM extraction task would be observed.
    tokio::time::sleep(std::time::Duration::from_millis(120)).await;
    let llm_calls = calls.load(Ordering::SeqCst);
    let sys_prompts = seen_sys.lock().unwrap().clone();
    assert!(
        llm_calls <= 3,
        "expected <= 3 LLM calls, got {llm_calls}; replies={replies:#?}; seen_sys={sys_prompts:#?}"
    );

    let exec_prompt = sys_prompts.iter().find(|s| s.contains("nubi-action")).unwrap();
    assert!(!exec_prompt.contains("create_pdf"), "ungranted tool leaked into prompt");

    let summary = dispatch_rpc_command(&core, "sanctuary_summary", json!({ "roomId": room.id }))
        .await
        .unwrap();
    let recent = summary["recentGoals"].as_array().unwrap();
    assert!(!recent.is_empty(), "sanctuary_summary must expose recentGoals");
    let total_tokens = recent[0]["tokens"].as_u64().unwrap();
    assert!(total_tokens > 0 && total_tokens < 2500, "expected < 2500 tokens, got {total_tokens}");
    assert!(recent[0]["llmCalls"].as_u64().unwrap() <= 3);
    assert!(recent[0].get("usd").is_some());

    let runs = dispatch_rpc_command(
        &core,
        "goal_runs",
        json!({ "roomId": room.id, "includeFinished": true }),
    )
    .await
    .unwrap();
    assert_eq!(runs.as_array().unwrap()[0]["tokens"], recent[0]["tokens"]);
    srv.abort();
}

#[tokio::test]
async fn multi_step_exploration_completes_without_false_stall_failure() {
    init_env();
    let tmp = tempfile::tempdir().unwrap();
    let core = NubiCore::initialize(tmp.path().to_path_buf()).unwrap();
    let step = Arc::new(AtomicUsize::new(0));
    let step_c = step.clone();
    let (url, srv) = spawn_mock_http(Router::new().route(
        "/v1/chat/completions",
        post(move |Json(body): Json<Value>| {
            let step_c = step_c.clone();
            async move {
                let sys = body["messages"][0]["content"].as_str().unwrap_or("");
                if sys.contains("You interpret a request") {
                    return completion_json(
                        &json!({
                            "work": true,
                            "domain": "files",
                            "objective": "Inspect 3 files and write summary.md",
                            "requirements": [{"id": "w1", "code": "write_file", "detail": "summary.md"}]
                        })
                        .to_string(),
                        80,
                        30,
                    );
                }
                if sys.contains("You plan tool use") {
                    return completion_json(
                        &json!({"steps":[{"action":"write_file","purpose":"Save summary","satisfies":["w1"]}]}).to_string(),
                        60,
                        20,
                    );
                }
                match step_c.fetch_add(1, Ordering::SeqCst) {
                    0 => completion_json("```nubi-action\n{\"action\":\"list_files\",\"plan\":\"List workspace\",\"path\":\".\"}\n```", 90, 25),
                    1 => completion_json("```nubi-action\n{\"action\":\"read_file\",\"plan\":\"Read a.txt\",\"path\":\"a.txt\"}\n```", 90, 25),
                    2 => completion_json("```nubi-action\n{\"action\":\"read_file\",\"plan\":\"Read b.txt\",\"path\":\"b.txt\"}\n```", 90, 25),
                    3 => completion_json("```nubi-action\n{\"action\":\"read_file\",\"plan\":\"Read c.txt\",\"path\":\"c.txt\"}\n```", 90, 25),
                    4 => completion_json("```nubi-action\n{\"action\":\"write_file\",\"plan\":\"Save summary\",\"path\":\"summary.md\",\"content\":\"Summary: alpha beta gamma\"}\n```", 100, 30),
                    _ => completion_json("Created summary.md from a.txt, b.txt, and c.txt.", 90, 20),
                }
            }
        }),
    ))
    .await;
    configure_lm_studio(&core, &url, "fixture");
    let agent = make_agent(&core, "Explorer", "Analyst", "lm-studio", "fixture", vec!["list_files", "read_file", "write_file"]);
    let ws = std::path::Path::new(&agent.workspace_path);
    std::fs::write(ws.join("a.txt"), "alpha content").unwrap();
    std::fs::write(ws.join("b.txt"), "beta content").unwrap();
    std::fs::write(ws.join("c.txt"), "gamma content").unwrap();
    let room = core
        .db
        .create_room(CreateRoomInput {
            title: "Explore room".into(),
            kind: "direct".into(),
            goal: "Explore then summarize".into(),
            agent_ids: vec![agent.id.clone()],
        })
        .unwrap();

    let replies = core
        .send_room_message(&room.id, "Leia os arquivos da pasta e salve um resumo em summary.md.")
        .await
        .unwrap();
    assert!(!replies.is_empty());
    assert!(ws.join("summary.md").exists(), "4 novel exploration steps must not trip the 3-round stall guard");
    srv.abort();
}

#[tokio::test]
async fn genuine_stall_loop_still_fails_with_loop_guard() {
    init_env();
    let tmp = tempfile::tempdir().unwrap();
    let core = NubiCore::initialize(tmp.path().to_path_buf()).unwrap();
    let (url, srv) = spawn_mock_http(Router::new().route(
        "/v1/chat/completions",
        post(move |Json(body): Json<Value>| async move {
            let sys = body["messages"][0]["content"].as_str().unwrap_or("");
            if sys.contains("You interpret a request") {
                return completion_json(
                    &json!({
                        "work": true,
                        "domain": "files",
                        "objective": "Create report.md",
                        "requirements": [{"id": "w1", "code": "write_file", "detail": "report.md"}]
                    })
                    .to_string(),
                    80,
                    30,
                );
            }
            if sys.contains("You plan tool use") {
                return completion_json(
                    &json!({"steps":[{"action":"write_file","purpose":"Save report","satisfies":["w1"]}]}).to_string(),
                    60,
                    20,
                );
            }
            // Repeatedly invoke the exact same unproductive read-only action.
            completion_json(
                "```nubi-action\n{\"action\":\"list_files\",\"plan\":\"Check folder\",\"path\":\".\"}\n```",
                80,
                25,
            )
        }),
    ))
    .await;
    configure_lm_studio(&core, &url, "fixture");
    let agent = make_agent(&core, "StallBot", "Analyst", "lm-studio", "fixture", vec!["read_file", "write_file"]);
    let room = core
        .db
        .create_room(CreateRoomInput {
            title: "Stall room".into(),
            kind: "direct".into(),
            goal: "Should stop loop".into(),
            agent_ids: vec![agent.id.clone()],
        })
        .unwrap();

    let res = core
        .send_room_message(&room.id, "Crie o arquivo report.md com o resultado da análise.")
        .await;
    let ws = std::path::Path::new(&agent.workspace_path);
    assert!(!ws.join("report.md").exists());
    match res {
        Err(e) => {
            let msg = e.to_string().to_lowercase();
            assert!(msg.contains("without new evidence") || msg.contains("round") || msg.contains("loop") || msg.contains("stopped"), "{msg}");
        }
        Ok(msgs) => {
            let combined = msgs.iter().map(|m| m.content.to_lowercase()).collect::<Vec<_>>().join(" ");
            assert!(combined.contains("without new evidence") || combined.contains("not verified") || combined.contains("stopped") || combined.contains("não verificad"), "{combined}");
        }
    }
    srv.abort();
}

#[tokio::test]
async fn create_room_validates_and_delete_room_cascades_safely() {
    init_env();
    let tmp = tempfile::tempdir().unwrap();
    let core = NubiCore::initialize(tmp.path().to_path_buf()).unwrap();
    configure_lm_studio(&core, "http://127.0.0.1:1234", "fixture");
    let agent = make_agent(&core, "RoomBot", "Helper", "lm-studio", "fixture", vec!["read_file"]);

    assert!(dispatch_rpc_command(
        &core,
        "create_room",
        json!({ "title": "   ", "kind": "team", "goal": "", "agentIds": [agent.id] })
    )
    .await
    .is_err());
    assert!(dispatch_rpc_command(
        &core,
        "create_room",
        json!({ "title": "Empty agents", "kind": "team", "goal": "", "agentIds": [] })
    )
    .await
    .is_err());
    assert!(dispatch_rpc_command(
        &core,
        "create_room",
        json!({ "title": "Ghost agent", "kind": "direct", "goal": "", "agentIds": ["nonexistent-id"] })
    )
    .await
    .is_err());

    // Protect primary personal room from deletion.
    let personal = dispatch_rpc_command(&core, "personal_room", json!({}))
        .await
        .unwrap();
    let personal_id = personal["id"].as_str().unwrap().to_string();
    assert!(
        dispatch_rpc_command(&core, "delete_room", json!({ "roomId": personal_id }))
            .await
            .is_err(),
        "primary personal room must be protected from deletion"
    );

    // Create custom room, populate linked rows, delete, and verify cascade.
    let custom = dispatch_rpc_command(
        &core,
        "create_room",
        json!({ "title": "Temp Room", "kind": "team", "goal": "Cascade test", "agentIds": [agent.id] }),
    )
    .await
    .unwrap();
    let custom_id = custom["id"].as_str().unwrap().to_string();
    core.db
        .append_message(&custom_id, "user", None, "User", "hello", "{}", 0, 0)
        .unwrap();
    core.db
        .save_checkpoint("goal-cascade-1", &custom_id, r#"{"id":"goal-cascade-1","room":"x","goal":"g","status":"paused"}"#)
        .unwrap();
    core.db
        .create_permission_request_scoped(
            &agent.id,
            &agent.name,
            "goal.write_file",
            "test.txt",
            "reason",
            Some(&custom_id),
            Some("goal-cascade-1"),
        )
        .unwrap();

    let deleted = dispatch_rpc_command(&core, "delete_room", json!({ "roomId": custom_id }))
        .await
        .unwrap();
    assert_eq!(deleted["deleted"], true);
    assert!(core.db.get_room(&custom_id).is_err());
    assert!(core.db.list_messages(&custom_id).unwrap().is_empty());
    assert!(core.db.checkpoints(&custom_id).unwrap().is_empty());
    let orphan_perms: Vec<_> = core
        .db
        .list_permission_requests()
        .unwrap()
        .into_iter()
        .filter(|p| p.room_id.as_deref() == Some(custom_id.as_str()))
        .collect();
    assert!(orphan_perms.is_empty());
}
