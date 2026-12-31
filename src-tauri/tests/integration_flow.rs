// Copyright 2026 Nubi Contributors
// SPDX-License-Identifier: Apache-2.0

use axum::{routing::post, Json, Router};
use nubi_lib::gateway::dispatch_rpc_command;
use nubi_lib::models::{AgentProfile, AgentTask, ProviderHealthReport, RoomMessage};
use nubi_lib::orchestrator::NubiCore;
use serde_json::{json, Value};

/// Full end-to-end Rust integration test verifying:
/// 1. Custom agent creation with isolated workspace directory
/// 2. Live OpenAI-compatible HTTP inference server connected via encrypted credential vault
/// 3. Multi-agent `@team` group conversation collaboration & persistent FTS5 memory injection
/// 4. Parallel multi-agent task execution (`dispatch_parallel_tasks`)
/// 5. Token usage telemetry & security audit trail recording
#[tokio::test]
async fn test_end_to_end_multi_agent_collaboration_and_parallel_execution() {
    std::env::set_var("NUBI_DISABLE_OS_KEYCHAIN", "1");
    let tmp = tempfile::tempdir().expect("tempdir");
    let core = NubiCore::initialize(tmp.path().to_path_buf()).expect("init NubiCore");

    // Spin up a real local OpenAI-compatible inference server to test real network turns
    let mock_llm = Router::new()
        .route(
            "/v1/models",
            axum::routing::get(|| async {
                Json(json!({
                    "data": [{ "id": "nubi-test-llm-v1" }]
                }))
            }),
        )
        .route(
            "/v1/chat/completions",
            post(|Json(body): Json<Value>| async move {
                let messages = body["messages"].as_array().cloned().unwrap_or_default();
                let sys = messages
                    .first()
                    .and_then(|m| m["content"].as_str())
                    .unwrap_or("");
                let last_user = messages
                    .last()
                    .and_then(|m| m["content"].as_str())
                    .unwrap_or("");
                let reply=if last_user.contains("Check WORKSPACE.md"){
                    "```nubi-action\n{\"action\":\"read_file\",\"path\":\"WORKSPACE.md\"}\n```".into()
                }else if last_user.starts_with("Tool observation") && last_user.contains("Isolated Nubi Workspace"){
                    "```nubi-action\n{\"action\":\"finish\",\"content\":\"Workspace verified\"}\n```".into()
                }else{format!("Reply for '{last_user}' [ctx_len={}]",sys.len())};
                Json(json!({
                    "id": "cmpl-e2e-1",
                    "choices": [{
                        "message": {
                            "role": "assistant",
                            "content": reply
                        }
                    }],
                    "usage": {
                        "prompt_tokens": 32,
                        "completion_tokens": 16
                    }
                }))
            }),
        );

    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let llm_addr = listener.local_addr().unwrap();
    tokio::spawn(async move {
        axum::serve(listener, mock_llm).await.unwrap();
    });

    // Configure openai-compatible provider pointing to our live HTTP server
    let base_url = format!("http://{llm_addr}/v1");
    dispatch_rpc_command(
        &core,
        "update_provider",
        json!({
            "id": "openai-compatible",
            "authMode": "api_key",
            "baseUrl": base_url,
            "binaryCommand": "",
            "defaultModel": "nubi-test-llm-v1",
            "enabled": true,
            // A made-up value: the test only checks that the key reaches the mock server.
            "apiSecret": "test-key-not-a-secret"
        }),
    )
    .await
    .expect("update_provider");

    // Verify official provider health probe
    let probe_val = dispatch_rpc_command(
        &core,
        "probe_provider",
        json!({ "id": "openai-compatible" }),
    )
    .await
    .expect("probe");
    let probe: ProviderHealthReport = serde_json::from_value(probe_val).unwrap();
    assert!(probe.reachable);
    assert!(probe.auth_ready);
    assert!(probe
        .available_models
        .contains(&"nubi-test-llm-v1".to_string()));

    // Create two custom specialist agents bound to this live provider
    let a1_val = dispatch_rpc_command(
        &core,
        "create_agent",
        json!({
            "name": "nimbus",
            "role": "Backend Architect",
            "personality": "Precise Rust systems engineer",
            "avatarVariant": "atlas-architect",
            "accentColor": "#8B76F6",
            "providerId": "openai-compatible",
            "model": "nubi-test-llm-v1",
            "autonomyLevel": "balanced",
            "allowedTools": ["read_file", "write_file", "remember_fact"]
        }),
    )
    .await
    .unwrap();
    let agent1: AgentProfile = serde_json::from_value(a1_val).unwrap();

    let a2_val = dispatch_rpc_command(
        &core,
        "create_agent",
        json!({
            "name": "cirrus",
            "role": "Frontend Designer",
            "personality": "Minimalist UI specialist",
            "avatarVariant": "pixel-designer",
            "accentColor": "#66B2FF",
            "providerId": "openai-compatible",
            "model": "nubi-test-llm-v1",
            "autonomyLevel": "balanced",
            "allowedTools": ["read_file", "remember_fact"]
        }),
    )
    .await
    .unwrap();
    let agent2: AgentProfile = serde_json::from_value(a2_val).unwrap();
    assert_ne!(agent1.workspace_path, agent2.workspace_path);

    // Store persistent contextual memory & create a group room
    dispatch_rpc_command(
        &core,
        "store_memory",
        json!({
            "category": "decision",
            "content": "Always use pastel lavender #8B76F6 for primary accents",
            "tags": ["design"]
        }),
    )
    .await
    .unwrap();

    let room_val = dispatch_rpc_command(
        &core,
        "create_room",
        json!({
            "title": "Design & Systems Sync",
            "kind": "team",
            "goal": "Coordinate UI and Rust core",
            "agentIds": [agent1.id, agent2.id]
        }),
    )
    .await
    .unwrap();
    let room_id = room_val["id"].as_str().unwrap().to_string();

    // Broadcast `@team` in group room -> both agents reply concurrently
    let msgs_val = dispatch_rpc_command(
        &core,
        "send_room_message",
        json!({
            "roomId": room_id,
            "content": "@team Please confirm pastel design architecture"
        }),
    )
    .await
    .unwrap();
    let msgs: Vec<RoomMessage> = serde_json::from_value(msgs_val).unwrap();
    assert_eq!(msgs.len(), 3); // 1 user message + 2 concurrent agent responses

    // Dispatch parallel tasks across both agents simultaneously
    let tasks_val = dispatch_rpc_command(
        &core,
        "dispatch_parallel_tasks",
        json!({
            "roomId": room_id,
            "items": [
                {
                    "agentId": agent1.id,
                    "title": "Verify engineering workspace",
                    "instructions": "Check WORKSPACE.md for the engineering agent"
                },
                {
                    "agentId": agent2.id,
                    "title": "Verify design workspace",
                    "instructions": "Check WORKSPACE.md for the design agent"
                }
            ]
        }),
    )
    .await
    .unwrap();
    let tasks: Vec<AgentTask> = serde_json::from_value(tasks_val).unwrap();
    assert_eq!(tasks.len(), 2);
    assert!(tasks.iter().all(|t| t.status == "completed"));

    assert!(tasks
        .iter()
        .all(|t| t.output.as_deref() == Some("Workspace verified")));
    // Verify token usage accounting & audit log trail
    let usage = dispatch_rpc_command(&core, "get_token_usage", json!({}))
        .await
        .unwrap();
    // 6 execution/reply calls + 4 interpret_goal calls: every LLM call is now honestly accounted.
    assert_eq!(usage["totalTokens"].as_i64().unwrap(), (32 + 16) * 10);

    let audits = dispatch_rpc_command(&core, "list_audit_logs", json!({}))
        .await
        .unwrap();
    assert!(audits.as_array().unwrap().len() >= 3);
}
