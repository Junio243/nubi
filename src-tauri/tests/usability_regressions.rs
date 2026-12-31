// Copyright 2026 Nubi Contributors
// SPDX-License-Identifier: Apache-2.0

//! Regression tests for the manual Windows usability & execution audit:
//! - P1: provider/model inheritance vs explicit custom pin across pre-migration SQLite DBs
//! - P2: no silent failover to another provider, clearing secret removes `ready`, zero hidden extraction calls
//! - P3: strict `goalId` / `roomId` / `agentId` isolation for approvals, browser activity, terminal logs, and paused goals
//! - P5: HTTP 402 billing, HTTP 403 blocked model, and HTTP 429 insufficient_quota stop on attempt 1 with zero retries
//! - P7: personal room / companion agent creation never duplicates under concurrency or missing setting

use axum::{http::StatusCode, routing::{get, post}, Json, Router};
use nubi_lib::{
    gateway::dispatch_rpc_command,
    models::{CreateAgentInput, CreateRoomInput, UpdateProviderInput},
    orchestrator::NubiCore,
    providers::probe_provider_health,
};
use rusqlite::Connection;
use serde_json::{json, Value};
use std::sync::{
    atomic::{AtomicUsize, Ordering},
    Arc, Mutex,
};

fn init_env() {
    std::env::set_var("NUBI_DISABLE_OS_KEYCHAIN", "1");
}

async fn spawn_mock_llm(app: Router) -> (String, tokio::task::JoinHandle<()>) {
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let addr = listener.local_addr().unwrap();
    let handle = tokio::spawn(async move {
        axum::serve(listener, app).await.unwrap();
    });
    (format!("http://{addr}"), handle)
}

#[tokio::test]
async fn p1_pre_migration_db_migrates_inheritance_and_reflects_provider_default_updates() {
    init_env();
    let tmp = tempfile::tempdir().unwrap();
    let db_path = tmp.path().join("nubi.sqlite");

    // Create a legacy pre-migration database lacking `inherit_provider_model` on `agents`
    // and lacking `agent_model_inheritance_v1` in `app_settings`.
    {
        let conn = Connection::open(&db_path).unwrap();
        conn.execute_batch(
            "CREATE TABLE agents (
                id TEXT PRIMARY KEY,
                name TEXT NOT NULL,
                role TEXT NOT NULL,
                personality TEXT NOT NULL,
                avatar_variant TEXT NOT NULL,
                accent_color TEXT NOT NULL,
                mood TEXT NOT NULL DEFAULT 'happy',
                provider_id TEXT NOT NULL,
                model TEXT NOT NULL,
                workspace_path TEXT NOT NULL,
                autonomy_level TEXT NOT NULL DEFAULT 'balanced',
                allowed_tools_json TEXT NOT NULL DEFAULT '[]',
                status TEXT NOT NULL DEFAULT 'idle',
                created_at TEXT NOT NULL,
                updated_at TEXT NOT NULL
            );
            CREATE TABLE providers (
                id TEXT PRIMARY KEY,
                display_name TEXT NOT NULL,
                category TEXT NOT NULL,
                auth_mode TEXT NOT NULL,
                base_url TEXT NOT NULL,
                binary_command TEXT NOT NULL,
                default_model TEXT NOT NULL,
                enabled INTEGER NOT NULL DEFAULT 1,
                official_docs_url TEXT NOT NULL DEFAULT '',
                last_status TEXT NOT NULL DEFAULT 'unverified',
                last_checked_at TEXT,
                idle_timeout_secs INTEGER NOT NULL DEFAULT 120
            );
            CREATE TABLE app_settings (
                key TEXT PRIMARY KEY,
                value TEXT NOT NULL
            );",
        )
        .unwrap();
        let now = chrono::Utc::now().to_rfc3339();
        conn.execute(
            "INSERT INTO providers (id, display_name, category, auth_mode, base_url, binary_command, default_model, enabled, last_status)
             VALUES ('openai-compatible', 'OpenAI-Compatible API', 'cloud_api', 'api_key', 'http://127.0.0.1:9999/v1', '', 'gpt-4o-mini', 1, 'ready')",
            [],
        )
        .unwrap();
        let ws_nubi = tmp.path().join("ws-nubi");
        let ws_coder = tmp.path().join("ws-coder");
        std::fs::create_dir_all(&ws_nubi).unwrap();
        std::fs::create_dir_all(&ws_coder).unwrap();
        // Personal agent with copied factory default model
        conn.execute(
            "INSERT INTO agents (id, name, role, personality, avatar_variant, accent_color, provider_id, model, workspace_path, allowed_tools_json, created_at, updated_at)
             VALUES ('agent-personal', 'Nubi', 'Personal assistant', 'Helpful', 'nubi-core', '#8B76F6', 'openai-compatible', 'gpt-4o-mini', ?1, '[\"remember_fact\"]', ?2, ?2)",
            rusqlite::params![ws_nubi.to_string_lossy().to_string(), now],
        )
        .unwrap();
        // Explicit custom agent pinned to a different model
        conn.execute(
            "INSERT INTO agents (id, name, role, personality, avatar_variant, accent_color, provider_id, model, workspace_path, allowed_tools_json, created_at, updated_at)
             VALUES ('agent-coder', 'Coder', 'Engineer', 'Precise', 'cat', '#66B2FF', 'openai-compatible', 'custom-model-v1', ?1, '[\"remember_fact\"]', ?2, ?2)",
            rusqlite::params![ws_coder.to_string_lossy().to_string(), now],
        )
        .unwrap();
    }

    // Capture the model actually sent on the wire.
    let seen_models = Arc::new(Mutex::new(Vec::<String>::new()));
    let cap = seen_models.clone();
    let (mock_url, srv) = spawn_mock_llm(Router::new().route(
        "/v1/chat/completions",
        post(move |Json(body): Json<Value>| {
            let cap = cap.clone();
            async move {
                if let Some(m) = body["model"].as_str() {
                    cap.lock().unwrap().push(m.to_string());
                }
                Json(json!({
                    "choices": [{"message": {"role": "assistant", "content": "Olá!"}, "finish_reason": "stop"}],
                    "usage": {"prompt_tokens": 5, "completion_tokens": 3}
                }))
            }
        }),
    ))
    .await;

    let core = NubiCore::initialize(tmp.path().to_path_buf()).unwrap();
    core.vault
        .set_secret("provider:openai-compatible", "sk-test-local-placeholder")
        .unwrap();

    // Update provider default model to `free-model-v2` and point to local mock.
    core.db
        .update_provider(&UpdateProviderInput {
            id: "openai-compatible".into(),
            auth_mode: "api_key".into(),
            base_url: format!("{mock_url}/v1"),
            binary_command: String::new(),
            default_model: "free-model-v2".into(),
            enabled: true,
            api_secret: None,
            idle_timeout_secs: Some(30),
        })
        .unwrap();
    core.db
        .update_provider_health("openai-compatible", "ready")
        .unwrap();

    let agents = core.db.list_agents().unwrap();
    let nubi = agents.iter().find(|a| a.id == "agent-personal").unwrap();
    let coder = agents.iter().find(|a| a.id == "agent-coder").unwrap();

    assert!(nubi.inherit_provider_model, "personal agent should migrate to inherit");
    assert_eq!(nubi.model, "free-model-v2", "inheriting agent must reflect updated provider default");

    assert!(!coder.inherit_provider_model, "custom model agent must remain pinned");
    assert_eq!(coder.model, "custom-model-v1", "custom agent must keep pinned model");

    // Verify wire call sends the updated inherited model `free-model-v2`.
    let room = core
        .db
        .create_room(CreateRoomInput {
            title: "Nubi".into(),
            kind: "direct".into(),
            goal: String::new(),
            agent_ids: vec![nubi.id.clone()],
        })
        .unwrap();
    core.send_room_message(&room.id, "Oi, tudo bem?")
        .await
        .unwrap();
    srv.abort();

    let models = seen_models.lock().unwrap();
    assert!(
        !models.is_empty() && models.iter().all(|m| m == "free-model-v2"),
        "expected wire calls to use free-model-v2, got: {models:?}"
    );
}

#[tokio::test]
async fn p2_no_silent_failover_and_clear_secret_removes_ready_and_no_hidden_extraction() {
    init_env();
    let tmp = tempfile::tempdir().unwrap();
    let core = NubiCore::initialize(tmp.path().to_path_buf()).unwrap();

    let ollama_calls = Arc::new(AtomicUsize::new(0));
    let counter = ollama_calls.clone();
    let (ollama_url, srv) = spawn_mock_llm(Router::new().route(
        "/v1/chat/completions",
        post(move |Json(_body): Json<Value>| {
            let counter = counter.clone();
            async move {
                counter.fetch_add(1, Ordering::SeqCst);
                Json(json!({
                    "choices": [{"message": {"role": "assistant", "content": "wrong provider"}, "finish_reason": "stop"}]
                }))
            }
        }),
    ))
    .await;

    // Make `ollama` ready and `lm-studio` explicitly offline.
    core.db
        .update_provider(&UpdateProviderInput {
            id: "ollama".into(),
            auth_mode: "local_no_auth".into(),
            base_url: format!("{ollama_url}/v1"),
            binary_command: String::new(),
            default_model: "llama3.2".into(),
            enabled: true,
            api_secret: None,
            idle_timeout_secs: Some(30),
        })
        .unwrap();
    core.db.update_provider_health("ollama", "ready").unwrap();

    core.db
        .update_provider(&UpdateProviderInput {
            id: "lm-studio".into(),
            auth_mode: "local_no_auth".into(),
            base_url: "http://127.0.0.1:9/v1".into(),
            binary_command: String::new(),
            default_model: "local-model".into(),
            enabled: true,
            api_secret: None,
            idle_timeout_secs: Some(30),
        })
        .unwrap();
    core.db
        .update_provider_health("lm-studio", "offline")
        .unwrap();

    let agent = core
        .db
        .create_agent(
            CreateAgentInput {
                name: "Pinned".into(),
                role: "Assistant".into(),
                personality: "Honest".into(),
                avatar_variant: "cloud".into(),
                accent_color: "#8B76F6".into(),
                provider_id: "lm-studio".into(),
                model: "local-model".into(),
                inherit_provider_model: Some(false),
                autonomy_level: "balanced".into(),
                allowed_tools: vec!["remember_fact".into()],
                avatar_accessory: String::new(),
                avatar_eyes: String::new(),
            },
            &core.workspaces,
        )
        .unwrap();
    let room = core
        .db
        .create_room(CreateRoomInput {
            title: "Pinned Chat".into(),
            kind: "direct".into(),
            goal: String::new(),
            agent_ids: vec![agent.id.clone()],
        })
        .unwrap();

    let msgs = core.send_room_message(&room.id, "Meu nome é Ana e prefiro respostas curtas.").await.unwrap();
    tokio::time::sleep(std::time::Duration::from_millis(120)).await;
    srv.abort();

    assert_eq!(
        ollama_calls.load(Ordering::SeqCst),
        0,
        "must never silently fail over or run background extraction on an unrelated provider"
    );
    assert!(
        msgs.iter().any(|m| m.sender_kind == "system" && m.metadata_json.contains("\"error\":true")),
        "expected explicit offline error message, got: {msgs:?}"
    );

    // Clearing a secret must remove `ready` status.
    core.vault
        .set_secret("provider:gemini", "sk-dummy-value-for-clear-test")
        .unwrap();
    core.db.update_provider_health("gemini", "ready").unwrap();
    dispatch_rpc_command(&core, "clear_provider_secret", json!({ "id": "gemini" }))
        .await
        .unwrap();
    let gemini = core
        .db
        .get_provider("gemini", |k| core.vault.has_secret(k))
        .unwrap();
    assert!(!gemini.has_secret);
    assert_eq!(gemini.last_status, "unverified");
}

#[tokio::test]
async fn p3_strict_goal_room_agent_isolation_and_cancel_resolves_pending_permissions() {
    init_env();
    let tmp = tempfile::tempdir().unwrap();
    let core = NubiCore::initialize(tmp.path().to_path_buf()).unwrap();
    let agent = core
        .db
        .create_agent(
            CreateAgentInput {
                name: "Nubi".into(),
                role: "Personal assistant".into(),
                personality: "Helpful".into(),
                avatar_variant: "nubi-core".into(),
                accent_color: "#8B76F6".into(),
                provider_id: "lm-studio".into(),
                model: String::new(),
                inherit_provider_model: Some(true),
                autonomy_level: "supervised".into(),
                allowed_tools: vec!["run_command".into(), "write_file".into()],
                avatar_accessory: String::new(),
                avatar_eyes: String::new(),
            },
            &core.workspaces,
        )
        .unwrap();
    let room = core
        .db
        .create_room(CreateRoomInput {
            title: "Nubi".into(),
            kind: "direct".into(),
            goal: String::new(),
            agent_ids: vec![agent.id.clone()],
        })
        .unwrap();
    core.db.set_setting("personal_room", &room.id).unwrap();

    // Seed paused goal-A with its own approval, browser snapshot, and terminal output.
    let goal_a_data = json!({
        "id": "goal-A",
        "room": room.id,
        "agent": agent.id,
        "goal": "Old paused task A",
        "status": "paused",
        "calls": 1,
        "tokens": 100,
        "usd": 0.0,
        "elapsedMs": 1200,
        "receipts": [],
        "seen": [],
        "pending": null
    });
    core.db
        .save_checkpoint("goal-A", &room.id, &goal_a_data.to_string())
        .unwrap();
    let perm_a = core
        .db
        .create_permission_request_scoped(
            &agent.id,
            &agent.name,
            "goal.run_command",
            "echo from-goal-a",
            "Approval for goal A",
            Some(&room.id),
            Some("goal-A"),
        )
        .unwrap();
    core.browser_activities.lock().unwrap().insert(
        "goal:goal-A".into(),
        json!({"agentId": agent.id, "roomId": room.id, "goalId": "goal-A", "url": "https://example.com/a", "title": "Goal A Tab", "status": "ready"}),
    );
    core.terminal_logs
        .lock()
        .unwrap()
        .insert("goal:goal-A".into(), vec!["$ echo from-goal-a".into(), "from-goal-a".into()]);

    // Query sanctuary_summary with NO active goal (new task view).
    let summary_new = dispatch_rpc_command(
        &core,
        "sanctuary_summary",
        json!({ "roomId": room.id }),
    )
    .await
    .unwrap();
    assert!(summary_new["activeGoalId"].is_null());
    assert_eq!(summary_new["pendingApprovals"].as_array().unwrap().len(), 0);
    assert!(summary_new["browserActivity"].is_null());
    assert_eq!(summary_new["terminalLines"].as_array().unwrap().len(), 0);
    assert_eq!(summary_new["otherPendingApprovalsCount"].as_u64(), Some(1));
    assert_eq!(summary_new["pausedGoals"].as_array().unwrap().len(), 1);
    assert_eq!(summary_new["pausedGoals"][0]["id"].as_str(), Some("goal-A"));

    // Query sanctuary_summary scoped to a brand new goal-B.
    let summary_b = dispatch_rpc_command(
        &core,
        "sanctuary_summary",
        json!({ "roomId": room.id, "goalId": "goal-B" }),
    )
    .await
    .unwrap();
    assert_eq!(summary_b["pendingApprovals"].as_array().unwrap().len(), 0);
    assert!(summary_b["browserActivity"].is_null());
    assert_eq!(summary_b["terminalLines"].as_array().unwrap().len(), 0);
    assert_eq!(summary_b["otherPendingApprovalsCount"].as_u64(), Some(1));

    // Query sanctuary_summary scoped to goal-A returns goal-A's own state.
    let summary_a = dispatch_rpc_command(
        &core,
        "sanctuary_summary",
        json!({ "roomId": room.id, "goalId": "goal-A" }),
    )
    .await
    .unwrap();
    assert_eq!(summary_a["pendingApprovals"].as_array().unwrap().len(), 1);
    assert_eq!(summary_a["pendingApprovals"][0]["id"].as_str(), Some(perm_a.id.as_str()));
    assert_eq!(summary_a["browserActivity"]["goalId"].as_str(), Some("goal-A"));
    assert_eq!(summary_a["terminalLines"].as_array().unwrap().len(), 2);

    // Cancelling goal-A resolves its pending approval to `cancelled`.
    core.cancel_turns_scoped(Some(&room.id), Some("goal-A"));
    assert_eq!(core.db.approval_state(&perm_a.id).unwrap(), "cancelled");
}

#[tokio::test]
async fn p5_http_402_403_and_429_quota_stop_on_attempt_one_with_zero_retries() {
    init_env();
    let cases = vec![
        (
            StatusCode::PAYMENT_REQUIRED,
            json!({"error":{"message":"Insufficient credits. Please add credits to continue."}}),
            "billing_required",
            "billing_required",
        ),
        (
            StatusCode::FORBIDDEN,
            json!({"error":{"message":"This model is not allowed for your account."}}),
            "model_blocked",
            "blocked",
        ),
        (
            StatusCode::TOO_MANY_REQUESTS,
            json!({"error":{"message":"You exceeded your current quota.","type":"insufficient_quota"}}),
            "billing_required",
            "billing_required",
        ),
    ];

    for (status, payload, expected_code, expected_status) in cases {
        let tmp = tempfile::tempdir().unwrap();
        let core = NubiCore::initialize(tmp.path().to_path_buf()).unwrap();
        let hits = Arc::new(AtomicUsize::new(0));
        let hits_srv = hits.clone();
        let body_clone = payload.clone();
        let (mock_url, srv) = spawn_mock_llm(
            Router::new()
                .route(
                    "/v1/chat/completions",
                    post(move || {
                        let hits_srv = hits_srv.clone();
                        let body_clone = body_clone.clone();
                        async move {
                            hits_srv.fetch_add(1, Ordering::SeqCst);
                            (status, Json(body_clone))
                        }
                    }),
                )
                .route(
                    "/v1/models",
                    get(move || async move { (StatusCode::PAYMENT_REQUIRED, Json(json!({"error":"credits"}))) }),
                ),
        )
        .await;

        core.vault
            .set_secret("provider:openai-compatible", "sk-test-placeholder-value")
            .unwrap();
        core.db
            .update_provider(&UpdateProviderInput {
                id: "openai-compatible".into(),
                auth_mode: "api_key".into(),
                base_url: format!("{mock_url}/v1"),
                binary_command: String::new(),
                default_model: "paid-model".into(),
                enabled: true,
                api_secret: None,
                idle_timeout_secs: Some(30),
            })
            .unwrap();
        core.db
            .update_provider_health("openai-compatible", "ready")
            .unwrap();

        let agent = core
            .db
            .create_agent(
                CreateAgentInput {
                    name: "Nubi".into(),
                    role: "Personal".into(),
                    personality: "Helpful".into(),
                    avatar_variant: "nubi-core".into(),
                    accent_color: "#8B76F6".into(),
                    provider_id: "openai-compatible".into(),
                    model: String::new(),
                    inherit_provider_model: Some(true),
                    autonomy_level: "balanced".into(),
                    allowed_tools: vec!["write_file".into(), "remember_fact".into()],
                    avatar_accessory: String::new(),
                    avatar_eyes: String::new(),
                },
                &core.workspaces,
            )
            .unwrap();
        let room = core
            .db
            .create_room(CreateRoomInput {
                title: "Billing Room".into(),
                kind: "direct".into(),
                goal: String::new(),
                agent_ids: vec![agent.id.clone()],
            })
            .unwrap();

        let msgs = core
            .send_room_message(&room.id, "Crie o arquivo teste.md com olá")
            .await
            .unwrap();

        assert_eq!(
            hits.load(Ordering::SeqCst),
            1,
            "HTTP {status} must abort on attempt 1 with zero retries, downgrades, or planner/keyword-floor calls"
        );
        let sys_msg = msgs
            .iter()
            .find(|m| m.sender_kind == "system")
            .expect("must record diagnostic system message");
        let meta: Value = serde_json::from_str(&sys_msg.metadata_json).unwrap();
        assert_eq!(meta["errorCode"].as_str(), Some(expected_code));

        let prov = core
            .db
            .get_provider("openai-compatible", |k| core.vault.has_secret(k))
            .unwrap();
        assert_eq!(prov.last_status, expected_status);

        // Verify probe_provider_health on HTTP 402 marks auth_ready = false and probe_provider stores billing_required.
        if status == StatusCode::PAYMENT_REQUIRED {
            let report = probe_provider_health(&prov, &core.vault).await;
            assert!(!report.auth_ready, "HTTP 402 probe must return auth_ready=false");
            dispatch_rpc_command(&core, "probe_provider", json!({ "id": "openai-compatible" }))
                .await
                .unwrap();
            let after_probe = core
                .db
                .get_provider("openai-compatible", |k| core.vault.has_secret(k))
                .unwrap();
            assert_eq!(after_probe.last_status, "billing_required");
        }

        srv.abort();
    }
}

#[tokio::test]
async fn p7_concurrent_personal_room_creation_never_duplicates_agent() {
    init_env();
    let tmp = tempfile::tempdir().unwrap();
    let core = NubiCore::initialize(tmp.path().to_path_buf()).unwrap();
    let allowed: Vec<String> = vec!["remember_fact".into(), "read_file".into()];

    let mut handles = Vec::new();
    for _ in 0..8 {
        let db = core.db.clone();
        let ws = core.workspaces.clone();
        let tools = allowed.clone();
        handles.push(tokio::task::spawn_blocking(move || {
            db.ensure_personal_room_atomic(&ws, "auto", &tools).unwrap()
        }));
    }
    let mut room_ids = Vec::new();
    for h in handles {
        let (room, _) = h.await.unwrap();
        room_ids.push(room.id);
    }

    assert!(room_ids.iter().all(|id| id == &room_ids[0]));
    assert_eq!(core.db.list_agents().unwrap().len(), 1);
    assert_eq!(core.db.list_rooms().unwrap().len(), 1);

    // Delete `personal_room` setting and call RPC again — must reuse existing room & agent.
    core.db.set_setting("personal_room", "").unwrap();
    let reused = dispatch_rpc_command(&core, "personal_room", json!({ "allowPending": true }))
        .await
        .unwrap();
    assert_eq!(reused["id"].as_str(), Some(room_ids[0].as_str()));
    assert_eq!(core.db.list_agents().unwrap().len(), 1);
    assert_eq!(core.db.list_rooms().unwrap().len(), 1);
}
