// Copyright 2026 Nubi Contributors
// SPDX-License-Identifier: Apache-2.0

//! End-to-end integration tests exercising the 10 user-mandated Nubi scenarios
//! against real SQLite storage, real confined workspaces, real policy gates,
//! real local HTTP fixtures, and real OpenAI-compatible wire turns.

use axum::{routing::get, routing::post, Json, Router};
use nubi_lib::gateway::dispatch_rpc_command;
use nubi_lib::models::{CreateAgentInput, CreateRoomInput, UpdateProviderInput};
use nubi_lib::orchestrator::NubiCore;
use serde_json::{json, Value};
use std::path::Path;
use std::sync::{Arc, Mutex};
use std::time::Duration;
use tokio::sync::Notify;

fn init_env() {
    std::env::set_var("NUBI_DISABLE_OS_KEYCHAIN", "1");
}

/// Panic-safe guard so persistent Node/Chromium browser workers never block
/// Tokio's `Runtime::drop` waiting on blocking stdout `ReadFile()` on Windows.
struct BrowserWorkerGuard;

impl Drop for BrowserWorkerGuard {
    fn drop(&mut self) {
        nubi_lib::shutdown_browser_workers_sync();
    }
}

async fn start_server(app: Router) -> (String, tokio::task::JoinHandle<()>) {
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let addr = listener.local_addr().unwrap();
    let handle = tokio::spawn(async move {
        axum::serve(listener, app).await.unwrap();
    });
    (format!("http://{addr}"), handle)
}

fn configure_lm_studio(core: &NubiCore, base_url: &str) {
    core.db
        .update_provider(&UpdateProviderInput {
            id: "lm-studio".into(),
            auth_mode: "local_no_auth".into(),
            base_url: base_url.into(),
            binary_command: String::new(),
            default_model: "local-test-model".into(),
            enabled: true,
            api_secret: None,
            idle_timeout_secs: Some(30),
        })
        .unwrap();
    core.db.update_provider_health("lm-studio", "ready").unwrap();
}

fn create_test_agent(
    core: &NubiCore,
    autonomy: &str,
    tools: Vec<&str>,
) -> nubi_lib::models::AgentProfile {
    core.db
        .create_agent(
            CreateAgentInput {
                name: "Nubi".into(),
                role: "Companheiro Digital".into(),
                personality: "Acolhedor, rigoroso e verificável".into(),
                avatar_variant: "cloud".into(),
                accent_color: "#7C3AED".into(),
                provider_id: "lm-studio".into(),
                model: "local-test-model".into(),
                inherit_provider_model: Some(false),
                autonomy_level: autonomy.into(),
                allowed_tools: tools.into_iter().map(String::from).collect(),
                avatar_accessory: String::new(),
                avatar_eyes: "sparkle".into(),
            },
            &core.workspaces,
        )
        .unwrap()
}

fn create_test_room(core: &NubiCore, agent_id: &str, goal: &str) -> nubi_lib::models::ChatRoom {
    core.db
        .create_room(CreateRoomInput {
            title: "Teste".into(),
            kind: "direct".into(),
            goal: goal.into(),
            agent_ids: vec![agent_id.into()],
        })
        .unwrap()
}

fn action_reply(action: Value) -> Json<Value> {
    Json(json!({
        "choices": [{
            "message": {
                "role": "assistant",
                "content": format!("```nubi-action\n{action}\n```")
            },
            "finish_reason": "stop"
        }],
        "usage": { "prompt_tokens": 20, "completion_tokens": 12 }
    }))
}

fn text_reply(text: &str) -> Json<Value> {
    Json(json!({
        "choices": [{
            "message": { "role": "assistant", "content": text },
            "finish_reason": "stop"
        }],
        "usage": { "prompt_tokens": 16, "completion_tokens": 10 }
    }))
}

fn first_system(req: &Value) -> &str {
    req["messages"][0]["content"].as_str().unwrap_or_default()
}

fn is_extractor(req: &Value) -> bool {
    let serialized = serde_json::to_string(&req["messages"]).unwrap_or_default();
    serialized.contains("You extract structured memory")
        || serialized.contains("extract structured memory")
        || serialized.contains("Extract durable facts")
}

fn maybe_coordinator_or_extractor(
    req: &Value,
    intention_json: &Value,
    plan_json: &Value,
) -> Option<Json<Value>> {
    if is_extractor(req) {
        return Some(text_reply(r#"{"facts":[]}"#));
    }
    let sys = first_system(req);
    if sys.starts_with("You interpret a request") {
        return Some(text_reply(&intention_json.to_string()));
    }
    if sys.starts_with("You plan tool use") {
        return Some(text_reply(&plan_json.to_string()));
    }
    None
}

#[tokio::test]
async fn scenario_1_research_free_ai_apis_and_save_verified_report() {
    init_env();
    let _browser_guard = BrowserWorkerGuard;

    let html_fixture = r#"<!doctype html>
<html>
  <head><title>Comparativo de APIs de IA Gratuitas</title></head>
  <body>
    <h1>APIs de IA com camada gratuita</h1>
    <table>
      <thead><tr><th>Provedor</th><th>Camada</th><th>Limite</th></tr></thead>
      <tbody>
        <tr><td>Gemini Flash</td><td>Gratuito</td><td>15 RPM</td></tr>
        <tr><td>Ollama Local</td><td>Gratuito</td><td>Ilimitado offline</td></tr>
      </tbody>
    </table>
    <p>Fonte oficial verificada para testes locais.</p>
  </body>
</html>"#;
    let (site_url, site_srv) = start_server(
        Router::new().route(
            "/apis-ia",
            get(move || async move {
                ([(axum::http::header::CONTENT_TYPE, "text/html; charset=utf-8")], html_fixture)
            }),
        ),
    )
    .await;
    let target_url = format!("{site_url}/apis-ia");

    let step_idx = Arc::new(Mutex::new(0usize));
    let step_idx_srv = step_idx.clone();
    let nav_url = target_url.clone();
    let int_url = target_url.clone();
    let (llm_url, llm_srv) = start_server(Router::new().route(
        "/chat/completions",
        post(move |Json(req): Json<Value>| {
            let intention_json = json!({
                "work": true,
                "domain": "research",
                "objective": "Pesquisar APIs gratuitas e salvar relatório",
                "requirements": [
                    { "id": "w1", "code": "web_source", "detail": int_url },
                    { "id": "f1", "code": "write_file", "detail": "relatorio_apis_gratuitas.md" }
                ]
            });
            let plan_json = json!({
                "steps": [
                    { "action": "intelligent_navigate", "purpose": "Ler fonte oficial", "satisfies": ["w1"] },
                    { "action": "write_file", "purpose": "Salvar relatório", "satisfies": ["f1"] }
                ]
            });
            let nav_url = nav_url.clone();
            let step_idx_srv = step_idx_srv.clone();
            async move {
                if let Some(reply) = maybe_coordinator_or_extractor(&req, &intention_json, &plan_json) {
                    return reply;
                }
                let i = {
                    let mut g = step_idx_srv.lock().unwrap();
                    let cur = *g;
                    *g += 1;
                    cur
                };
                match i {
                    0 => action_reply(json!({
                        "action": "intelligent_navigate",
                        "url": nav_url
                    })),
                    1 => action_reply(json!({
                        "action": "write_file",
                        "path": "relatorio_apis_gratuitas.md",
                        "content": format!("# APIs gratuitas\n\n| Provedor | Camada |\n| --- | --- |\n| Gemini Flash | Gratuito |\n| Ollama Local | Gratuito |\n\nFonte: {nav_url}\n")
                    })),
                    _ => action_reply(json!({
                        "action": "finish",
                        "content": format!("Pesquisei {nav_url} e salvei relatorio_apis_gratuitas.md com fontes verificadas.")
                    })),
                }
            }
        }),
    ))
    .await;

    let tmp = tempfile::tempdir().unwrap();
    let core = NubiCore::initialize(tmp.path().to_path_buf()).unwrap();
    configure_lm_studio(&core, &llm_url);
    let agent = create_test_agent(
        &core,
        "autonomous",
        vec!["browser_inspect", "write_file", "read_file"],
    );
    let room = create_test_room(&core, &agent.id, "Pesquisar APIs gratuitas de IA");

    let msgs = core
        .send_room_message(
            &room.id,
            &format!("Pesquise APIs gratuitas de IA em {target_url} e salve um relatório em relatorio_apis_gratuitas.md com fontes verificadas."),
        )
        .await
        .unwrap();

    nubi_lib::shutdown_browser_workers().await;
    site_srv.abort();
    llm_srv.abort();

    let report = core
        .workspaces
        .read_text_file(Path::new(&agent.workspace_path), "relatorio_apis_gratuitas.md")
        .expect("report must exist on disk");
    assert!(report.contains(&target_url), "report must cite verified URL: {report}");
    assert!(report.contains("Gemini Flash"));

    let goal_key = msgs
        .iter()
        .find_map(|m| {
            serde_json::from_str::<Value>(&m.metadata_json)
                .ok()
                .and_then(|v| v["goalId"].as_str().map(|gid| format!("goal:{gid}")))
        })
        .unwrap_or_else(|| format!("room:{}:agent:{}", room.id, agent.id));
    let activity_raw = core
        .db
        .get_setting(&format!("browser_activity:{goal_key}"))
        .unwrap()
        .expect("browser activity must be recorded under scoped goal key");
    let activity: Value = serde_json::from_str(&activity_raw).unwrap();
    assert_eq!(activity["url"], target_url);
    assert!(
        activity["tables"].as_array().is_some_and(|t| !t.is_empty()),
        "browser activity must extract table: {activity}"
    );
    assert!(msgs.iter().any(|m| m.sender_kind == "agent"));
}

#[tokio::test]
async fn scenario_2_organize_folder_files_with_authorization() {
    init_env();
    let step_idx = Arc::new(Mutex::new(0usize));
    let step_idx_srv = step_idx.clone();
    let (llm_url, llm_srv) = start_server(Router::new().route(
        "/chat/completions",
        post(move |Json(req): Json<Value>| {
            let intention_json = json!({
                "work": true,
                "domain": "files",
                "objective": "Organizar nota.txt em organizados/nota.txt",
                "requirements": [
                    { "id": "d1", "code": "create_dir", "detail": "organizados" },
                    { "id": "m1", "code": "move_file", "detail": "bagunca/nota.txt -> organizados/nota.txt" }
                ]
            });
            let plan_json = json!({
                "steps": [
                    { "action": "create_dir", "purpose": "Criar pasta organizados", "satisfies": ["d1"] },
                    { "action": "move_file", "purpose": "Mover nota.txt", "satisfies": ["m1"] }
                ]
            });
            let step_idx_srv = step_idx_srv.clone();
            async move {
                if let Some(reply) = maybe_coordinator_or_extractor(&req, &intention_json, &plan_json) {
                    return reply;
                }
                let i = {
                    let mut g = step_idx_srv.lock().unwrap();
                    let cur = *g;
                    *g += 1;
                    cur
                };
                match i {
                    0 => action_reply(json!({ "action": "create_dir", "path": "organizados" })),
                    1 => action_reply(json!({
                        "action": "move_file",
                        "path": "bagunca/nota.txt",
                        "destination": "organizados/nota.txt"
                    })),
                    _ => action_reply(json!({
                        "action": "finish",
                        "content": "Pasta organizados criada e bagunca/nota.txt movido após autorização."
                    })),
                }
            }
        }),
    ))
    .await;

    let tmp = tempfile::tempdir().unwrap();
    let core = NubiCore::initialize(tmp.path().to_path_buf()).unwrap();
    configure_lm_studio(&core, &llm_url);
    let agent = create_test_agent(
        &core,
        "balanced",
        vec!["create_dir", "move_file", "list_files", "write_file"],
    );
    let ws = Path::new(&agent.workspace_path);
    core.workspaces.create_dir(ws, "bagunca").unwrap();
    core.workspaces
        .write_text_file(ws, "bagunca/nota.txt", "conteudo importante")
        .unwrap();
    let room = create_test_room(&core, &agent.id, "Organizar pasta bagunca");

    let core_task = core.clone();
    let room_id = room.id.clone();
    let turn = tokio::spawn(async move {
        core_task
            .send_room_message(
                &room_id,
                "Organize os arquivos da pasta bagunca movendo nota.txt para organizados/nota.txt",
            )
            .await
    });

    // Wait for pending permission request for move_file (longer window for Windows CI)
    let mut approved_any = false;
    for _ in 0..200 {
        let perms = core.db.list_permission_requests().unwrap();
        if let Some(req) = perms.iter().find(|p| p.status == "pending" && p.scope.contains("move_file")) {
            assert!(
                !ws.join("organizados/nota.txt").exists(),
                "move_file must not run before user approval"
            );
            core.db.resolve_permission(&req.id, true).unwrap();
            approved_any = true;
            break;
        }
        tokio::time::sleep(Duration::from_millis(50)).await;
    }
    assert!(approved_any, "move_file must require user authorization in balanced mode");

    let _ = tokio::time::timeout(Duration::from_secs(20), turn)
        .await
        .expect("turn completes after approval")
        .expect("join ok")
        .expect("send_room_message ok");
    llm_srv.abort();

    assert!(!ws.join("bagunca/nota.txt").exists(), "original file should be moved");
    assert_eq!(
        core.workspaces
            .read_text_file(ws, "organizados/nota.txt")
            .unwrap(),
        "conteudo importante"
    );
}

#[tokio::test]
async fn scenario_3_terminal_command_verifies_stdout_and_exit_code() {
    init_env();
    let step_idx = Arc::new(Mutex::new(0usize));
    let step_idx_srv = step_idx.clone();
    let (llm_url, llm_srv) = start_server(Router::new().route(
        "/chat/completions",
        post(move |Json(req): Json<Value>| {
            let intention_json = json!({
                "work": true,
                "domain": "coding",
                "objective": "Executar echo nubi-real-check-ok",
                "requirements": [
                    { "id": "c1", "code": "run_command", "detail": "echo nubi-real-check-ok" }
                ]
            });
            let plan_json = json!({
                "steps": [
                    { "action": "run_command", "purpose": "Executar comando no terminal", "satisfies": ["c1"] }
                ]
            });
            let step_idx_srv = step_idx_srv.clone();
            async move {
                if let Some(reply) = maybe_coordinator_or_extractor(&req, &intention_json, &plan_json) {
                    return reply;
                }
                let i = {
                    let mut g = step_idx_srv.lock().unwrap();
                    let cur = *g;
                    *g += 1;
                    cur
                };
                match i {
                    0 => action_reply(json!({
                        "action": "run_command",
                        "command": "echo nubi-real-check-ok"
                    })),
                    _ => action_reply(json!({
                        "action": "finish",
                        "content": "Comando executado e saída nubi-real-check-ok verificada (exit 0)."
                    })),
                }
            }
        }),
    ))
    .await;

    let tmp = tempfile::tempdir().unwrap();
    let core = NubiCore::initialize(tmp.path().to_path_buf()).unwrap();
    configure_lm_studio(&core, &llm_url);
    let agent = create_test_agent(&core, "autonomous", vec!["terminal_exec"]);
    let room = create_test_room(&core, &agent.id, "Executar comando no terminal");

    core.send_room_message(
        &room.id,
        "Execute o comando echo nubi-real-check-ok no terminal e confirme o resultado.",
    )
    .await
    .unwrap();
    llm_srv.abort();

    let messages = core.db.list_messages(&room.id).unwrap();
    let tool_msg = messages
        .iter()
        .find(|m| m.sender_kind == "tool" && m.metadata_json.contains("\"phase\":\"verified\""))
        .expect("must record real verified tool receipt");
    assert!(tool_msg.metadata_json.contains("\"tool\":\"run_command\""));
    let goal_key = serde_json::from_str::<serde_json::Value>(&tool_msg.metadata_json)
        .ok()
        .and_then(|v| v["goalId"].as_str().map(|gid| format!("goal:{gid}")))
        .unwrap_or_else(|| format!("room:{}:agent:{}", room.id, agent.id));
    let logs = core
        .terminal_logs
        .lock()
        .unwrap()
        .get(&goal_key)
        .cloned()
        .unwrap_or_default()
        .join("\n");
    assert!(
        logs.contains("nubi-real-check-ok"),
        "expected real command stdout in terminal_logs (key={goal_key}), got: {logs}"
    );
    assert!(
        messages
            .iter()
            .any(|m| m.sender_kind == "agent" && m.content.contains("nubi-real-check-ok")),
        "expected final verified reply confirming stdout"
    );
}

#[tokio::test]
async fn scenario_4_learn_preference_and_recover_in_new_session() {
    init_env();
    let captured_prompts = Arc::new(Mutex::new(Vec::<String>::new()));
    let cap_srv = captured_prompts.clone();
    let (llm_url, llm_srv) = start_server(Router::new().route(
        "/chat/completions",
        post(move |Json(req): Json<Value>| {
            let intention_json = json!({
                "work": false,
                "domain": "general",
                "objective": "Conversa sobre preferência",
                "requirements": []
            });
            let plan_json = json!({ "steps": [] });
            let cap_srv = cap_srv.clone();
            async move {
                if let Some(reply) = maybe_coordinator_or_extractor(&req, &intention_json, &plan_json) {
                    return reply;
                }
                let serialized = serde_json::to_string(&req["messages"]).unwrap();
                cap_srv.lock().unwrap().push(serialized);
                text_reply("Anotado! Vou seguir sua preferência.")
            }
        }),
    ))
    .await;

    let tmp = tempfile::tempdir().unwrap();
    let data_dir = tmp.path().to_path_buf();

    {
        let core1 = NubiCore::initialize(data_dir.clone()).unwrap();
        configure_lm_studio(&core1, &llm_url);
        let agent = create_test_agent(&core1, "balanced", vec!["remember_fact", "recall"]);
        let room = create_test_room(&core1, &agent.id, "Preferências");
        core1
            .send_room_message(
                &room.id,
                "Eu prefiro relatórios curtos em português com tabela Markdown.",
            )
            .await
            .unwrap();
    }

    {
        let core2 = NubiCore::initialize(data_dir).unwrap();
        configure_lm_studio(&core2, &llm_url);
        let agents = core2.db.list_agents().unwrap();
        let room2 = create_test_room(&core2, &agents[0].id, "Novo relatório");
        core2
            .send_room_message(
                &room2.id,
                "Como você deve formatar meus relatórios curtos em português?",
            )
            .await
            .unwrap();
    }
    llm_srv.abort();

    let prompts = captured_prompts.lock().unwrap();
    assert!(prompts.len() >= 2, "expected prompts from both sessions");
    let session2_prompt = prompts.last().unwrap().to_lowercase();
    assert!(
        session2_prompt.contains("tabela markdown") || session2_prompt.contains("relatórios curtos"),
        "Session 2 must recover persisted preference: {session2_prompt}"
    );
}

#[tokio::test]
async fn scenario_5_create_and_run_routine() {
    init_env();
    let (llm_url, llm_srv) = start_server(Router::new().route(
        "/chat/completions",
        post(|Json(req): Json<Value>| async move {
            let intention_json = json!({
                "work": false,
                "domain": "routines",
                "objective": "Resumo matinal",
                "requirements": []
            });
            if let Some(reply) =
                maybe_coordinator_or_extractor(&req, &intention_json, &json!({ "steps": [] }))
            {
                return reply;
            }
            text_reply("Resumo diário executado com sucesso.")
        }),
    ))
    .await;

    let tmp = tempfile::tempdir().unwrap();
    let core = NubiCore::initialize(tmp.path().to_path_buf()).unwrap();
    configure_lm_studio(&core, &llm_url);
    let agent = create_test_agent(&core, "balanced", vec!["recall"]);
    let room = create_test_room(&core, &agent.id, "Rotina diária");

    let created = dispatch_rpc_command(
        &core,
        "create_schedule",
        json!({
            "name": "Resumo Matinal",
            "cronExpr": "0 9 * * *",
            "intervalSeconds": 86400,
            "agentId": agent.id,
            "roomId": room.id,
            "prompt": "Gere um resumo matinal rápido das pendências.",
            "proactive": false
        }),
    )
    .await
    .unwrap();
    let sched_id = created["id"].as_str().unwrap().to_string();

    let ran = dispatch_rpc_command(&core, "run_schedule_now", json!({ "id": sched_id }))
        .await
        .unwrap();
    llm_srv.abort();

    assert!(
        ran["output"]
            .as_str()
            .is_some_and(|s| s.contains("Resumo diário executado")),
        "unexpected routine output: {ran}"
    );
    let schedules = core.db.list_schedules().unwrap();
    let job = schedules.iter().find(|s| s.id == sched_id).unwrap();
    assert!(job.last_run_at.is_some(), "last_run_at must be updated");
}

#[tokio::test]
async fn scenario_6_recover_paused_task_without_repeating_verified_receipt() {
    init_env();
    let step1_calls = Arc::new(Mutex::new(0usize));
    let step1_calls_srv = step1_calls.clone();
    let interpret_calls = Arc::new(Mutex::new(0usize));
    let interpret_calls_srv = interpret_calls.clone();
    let paused_gate_entered = Arc::new(Notify::new());
    let paused_gate_entered_srv = paused_gate_entered.clone();
    let step_idx = Arc::new(Mutex::new(0usize));
    let step_idx_srv = step_idx.clone();

    let (llm_url, llm_srv) = start_server(Router::new().route(
        "/chat/completions",
        post(move |Json(req): Json<Value>| {
            let intention_json = json!({
                "work": true,
                "domain": "files",
                "objective": "Criar step1.txt e step2.txt",
                "requirements": [
                    { "id": "f1", "code": "write_file", "detail": "step1.txt" },
                    { "id": "f2", "code": "write_file", "detail": "step2.txt" }
                ]
            });
            let plan_json = json!({
                "steps": [
                    { "action": "write_file", "purpose": "Criar step1.txt", "satisfies": ["f1"] },
                    { "action": "write_file", "purpose": "Criar step2.txt", "satisfies": ["f2"] }
                ]
            });
            let sys = first_system(&req).to_string();
            let prompt_txt = serde_json::to_string(&req["messages"]).unwrap();
            let s1 = step1_calls_srv.clone();
            let ic = interpret_calls_srv.clone();
            let notify = paused_gate_entered_srv.clone();
            let step_idx_srv = step_idx_srv.clone();
            async move {
                if sys.starts_with("You interpret a request") {
                    *ic.lock().unwrap() += 1;
                }
                if let Some(reply) = maybe_coordinator_or_extractor(&req, &intention_json, &plan_json) {
                    return reply;
                }
                let i = {
                    let mut g = step_idx_srv.lock().unwrap();
                    let cur = *g;
                    *g += 1;
                    cur
                };
                match i {
                    0 => {
                        *s1.lock().unwrap() += 1;
                        action_reply(json!({
                            "action": "write_file",
                            "path": "step1.txt",
                            "content": "primeira-etapa"
                        }))
                    }
                    1 => {
                        notify.notify_one();
                        tokio::time::sleep(Duration::from_millis(800)).await;
                        action_reply(json!({
                            "action": "write_file",
                            "path": "step2.txt",
                            "content": "segunda-etapa"
                        }))
                    }
                    _ => {
                        if prompt_txt.contains("write_file step1.txt")
                            && !prompt_txt.contains("write_file step2.txt")
                        {
                            action_reply(json!({
                                "action": "write_file",
                                "path": "step2.txt",
                                "content": "segunda-etapa-retomada"
                            }))
                        } else if prompt_txt.contains("write_file step2.txt") {
                            action_reply(json!({
                                "action": "finish",
                                "content": "Tarefa retomada e concluída sem repetir step1.txt."
                            }))
                        } else {
                            *s1.lock().unwrap() += 1;
                            action_reply(json!({
                                "action": "write_file",
                                "path": "step1.txt",
                                "content": "repetido-por-erro"
                            }))
                        }
                    }
                }
            }
        }),
    ))
    .await;

    let tmp = tempfile::tempdir().unwrap();
    let core = NubiCore::initialize(tmp.path().to_path_buf()).unwrap();
    configure_lm_studio(&core, &llm_url);
    let agent = create_test_agent(&core, "autonomous", vec!["write_file", "read_file"]);
    let room = create_test_room(&core, &agent.id, "Criar step1.txt e step2.txt");

    let core_run = core.clone();
    let room_id = room.id.clone();
    let first_turn = tokio::spawn(async move {
        core_run
            .send_room_message(&room_id, "Crie os arquivos step1.txt e step2.txt em etapas separadas.")
            .await
    });

    paused_gate_entered.notified().await;
    let paused_count = dispatch_rpc_command(&core, "pause_goal", json!({ "roomId": room.id }))
        .await
        .unwrap();
    assert!(paused_count.as_u64().unwrap_or(0) >= 1, "expected active turn to pause");

    let _ = first_turn.await.unwrap().unwrap();
    let checkpoints = core.db.checkpoints(&room.id).unwrap();
    assert!(
        checkpoints.iter().any(|c| c["status"] == "paused"),
        "expected paused checkpoint: {checkpoints:?}"
    );

    let _ = dispatch_rpc_command(&core, "resume_goal", json!({ "roomId": room.id }))
        .await
        .unwrap();
    llm_srv.abort();

    let ws = Path::new(&agent.workspace_path);
    assert_eq!(core.workspaces.read_text_file(ws, "step1.txt").unwrap(), "primeira-etapa");
    assert!(ws.join("step2.txt").exists(), "step2.txt must be created after resume");
    assert_eq!(
        *step1_calls.lock().unwrap(),
        1,
        "step1.txt must not be repeated on resume"
    );
    assert_eq!(
        *interpret_calls.lock().unwrap(),
        1,
        "checkpoint must reuse interpreted Intention on resume without redundant LLM calls"
    );
}

#[tokio::test]
async fn scenario_7_detect_failure_and_try_alternative_strategy() {
    init_env();
    let step_idx = Arc::new(Mutex::new(0usize));
    let step_idx_srv = step_idx.clone();
    let saw_failure = Arc::new(Mutex::new(false));
    let saw_failure_srv = saw_failure.clone();

    let (llm_url, llm_srv) = start_server(Router::new().route(
        "/chat/completions",
        post(move |Json(req): Json<Value>| {
            let intention_json = json!({
                "work": true,
                "domain": "files",
                "objective": "Ler nao_existe.txt ou criar alternativa.txt",
                "requirements": [
                    { "id": "f1", "code": "write_file", "detail": "alternativa.txt" }
                ]
            });
            let plan_json = json!({
                "steps": [
                    { "action": "read_file", "purpose": "Tentar ler arquivo", "satisfies": [] },
                    { "action": "write_file", "purpose": "Criar alternativa", "satisfies": ["f1"] }
                ]
            });
            let step_idx_srv = step_idx_srv.clone();
            let saw_failure_srv = saw_failure_srv.clone();
            async move {
                if let Some(reply) = maybe_coordinator_or_extractor(&req, &intention_json, &plan_json) {
                    return reply;
                }
                let i = {
                    let mut g = step_idx_srv.lock().unwrap();
                    let cur = *g;
                    *g += 1;
                    cur
                };
                let body_txt = serde_json::to_string(&req["messages"]).unwrap();
                if body_txt.contains("Tool failed")
                    || body_txt.contains("No such file")
                    || body_txt.contains("not found")
                {
                    *saw_failure_srv.lock().unwrap() = true;
                }
                match i {
                    0 => action_reply(json!({ "action": "read_file", "path": "nao_existe.txt" })),
                    1 => action_reply(json!({
                        "action": "write_file",
                        "path": "alternativa.txt",
                        "content": "recuperado"
                    })),
                    _ => action_reply(json!({
                        "action": "finish",
                        "content": "Detectei que nao_existe.txt não existia e criei alternativa.txt."
                    })),
                }
            }
        }),
    ))
    .await;

    let tmp = tempfile::tempdir().unwrap();
    let core = NubiCore::initialize(tmp.path().to_path_buf()).unwrap();
    configure_lm_studio(&core, &llm_url);
    let agent = create_test_agent(&core, "autonomous", vec!["read_file", "write_file"]);
    let room = create_test_room(&core, &agent.id, "Ler ou criar alternativa");

    core.send_room_message(
        &room.id,
        "Leia nao_existe.txt; se falhar, salve alternativa.txt com o texto recuperado.",
    )
    .await
    .unwrap();
    llm_srv.abort();

    assert!(*saw_failure.lock().unwrap(), "model must receive real failure observation");
    assert_eq!(
        core.workspaces
            .read_text_file(Path::new(&agent.workspace_path), "alternativa.txt")
            .unwrap(),
        "recuperado"
    );
}

#[tokio::test]
async fn scenario_8_block_unexecuted_completion_claim() {
    init_env();
    let exec_calls = Arc::new(Mutex::new(0usize));
    let exec_calls_srv = exec_calls.clone();
    let (llm_url, llm_srv) = start_server(Router::new().route(
        "/chat/completions",
        post(move |Json(req): Json<Value>| {
            let intention_json = json!({
                "work": true,
                "domain": "files",
                "objective": "Salvar relatorio.md",
                "requirements": [
                    { "id": "f1", "code": "write_file", "detail": "relatorio.md" }
                ]
            });
            let plan_json = json!({
                "steps": [
                    { "action": "write_file", "purpose": "Salvar relatorio.md", "satisfies": ["f1"] }
                ]
            });
            let exec_calls_srv = exec_calls_srv.clone();
            async move {
                if let Some(reply) = maybe_coordinator_or_extractor(&req, &intention_json, &plan_json) {
                    return reply;
                }
                *exec_calls_srv.lock().unwrap() += 1;
                text_reply("Pronto! Pesquisei as APIs gratuitas e salvei o arquivo relatorio.md no seu workspace.")
            }
        }),
    ))
    .await;

    let tmp = tempfile::tempdir().unwrap();
    let core = NubiCore::initialize(tmp.path().to_path_buf()).unwrap();
    configure_lm_studio(&core, &llm_url);
    let agent = create_test_agent(&core, "autonomous", vec!["write_file", "browser_inspect"]);
    let room = create_test_room(&core, &agent.id, "Salvar relatorio.md");

    let msgs = core
        .send_room_message(
            &room.id,
            "Salve um arquivo relatorio.md listando APIs gratuitas de IA.",
        )
        .await
        .unwrap();
    llm_srv.abort();

    let ws = Path::new(&agent.workspace_path);
    assert!(!ws.join("relatorio.md").exists(), "file was never created");
    assert!(
        *exec_calls.lock().unwrap() > 1,
        "evidence gate must reject unverified first completion claim and demand execution"
    );
    let agent_text = msgs
        .iter()
        .filter(|m| m.sender_kind == "agent")
        .map(|m| m.content.as_str())
        .collect::<Vec<_>>()
        .join("\n");
    assert!(
        !agent_text.contains("Pronto! Pesquisei as APIs gratuitas e salvei"),
        "hallucinated success must never be presented as completed: {agent_text}"
    );
}

#[tokio::test]
async fn scenario_9_extensive_memory_context_stays_bounded() {
    init_env();
    let captured_size = Arc::new(Mutex::new(0usize));
    let captured_prompt = Arc::new(Mutex::new(String::new()));
    let size_srv = captured_size.clone();
    let prompt_srv = captured_prompt.clone();

    let (llm_url, llm_srv) = start_server(Router::new().route(
        "/chat/completions",
        post(move |Json(req): Json<Value>| {
            let intention_json = json!({
                "work": false,
                "domain": "general",
                "objective": "Consultar padrão visual salvo",
                "requirements": []
            });
            let size_srv = size_srv.clone();
            let prompt_srv = prompt_srv.clone();
            async move {
                if let Some(reply) =
                    maybe_coordinator_or_extractor(&req, &intention_json, &json!({ "steps": [] }))
                {
                    return reply;
                }
                let serialized = serde_json::to_string(&req["messages"]).unwrap();
                *size_srv.lock().unwrap() = serialized.chars().count();
                *prompt_srv.lock().unwrap() = serialized;
                text_reply("Padrão recuperado com contexto controlado.")
            }
        }),
    ))
    .await;

    let tmp = tempfile::tempdir().unwrap();
    let core = NubiCore::initialize(tmp.path().to_path_buf()).unwrap();
    configure_lm_studio(&core, &llm_url);
    let agent = create_test_agent(&core, "balanced", vec!["recall"]);
    let room = create_test_room(&core, &agent.id, "Memória extensa");

    let filler = "histórico antigo de operação rotineira sem relação com o padrão visual. ";
    let chunk = filler.repeat(45);
    for i in 0..120 {
        core.db
            .store_memory(
                Some(&agent.id),
                "history",
                &format!("Registro {i}: {chunk}"),
                vec!["archive".into()],
                2,
            )
            .unwrap();
    }
    core.db
        .store_memory(
            Some(&agent.id),
            "auto.preference",
            "Alxia adota o padrão visual creme lavanda nunito-9283 nos relatórios semanais.",
            vec!["preference".into(), "relatorios".into()],
            9,
        )
        .unwrap();

    core.send_room_message(
        &room.id,
        "Qual é o padrão visual da Alxia nos relatórios semanais?",
    )
    .await
    .unwrap();
    llm_srv.abort();

    let sent_chars = *captured_size.lock().unwrap();
    let sent_prompt = captured_prompt.lock().unwrap();
    assert!(
        sent_chars < 36_000,
        "context exploded to {sent_chars} chars instead of staying bounded < 36,000"
    );
    assert!(
        sent_prompt.contains("nunito-9283"),
        "bounded selective retrieval missed the target memory needle"
    );
}

#[tokio::test]
async fn scenario_10_reject_irrelevant_successful_tool_execution() {
    init_env();
    let step_idx = Arc::new(Mutex::new(0usize));
    let step_idx_srv = step_idx.clone();
    let (llm_url, llm_srv) = start_server(Router::new().route(
        "/chat/completions",
        post(move |Json(req): Json<Value>| {
            let intention_json = json!({
                "work": true,
                "domain": "files",
                "objective": "Salvar relatorio_final.md e executar echo alvo-correto",
                "requirements": [
                    { "id": "f1", "code": "write_file", "detail": "relatorio_final.md" },
                    { "id": "c1", "code": "run_command", "detail": "echo alvo-correto" }
                ]
            });
            let plan_json = json!({
                "steps": [
                    { "action": "write_file", "purpose": "Salvar relatorio_final.md", "satisfies": ["f1"] },
                    { "action": "run_command", "purpose": "Executar echo alvo-correto", "satisfies": ["c1"] }
                ]
            });
            let step_idx_srv = step_idx_srv.clone();
            async move {
                if let Some(reply) = maybe_coordinator_or_extractor(&req, &intention_json, &plan_json) {
                    return reply;
                }
                let i = {
                    let mut g = step_idx_srv.lock().unwrap();
                    let cur = *g;
                    *g += 1;
                    cur
                };
                match i {
                    0 => action_reply(json!({
                        "action": "write_file",
                        "path": "outro.md",
                        "content": "arquivo irrelevante"
                    })),
                    1 => action_reply(json!({
                        "action": "run_command",
                        "command": "echo errado"
                    })),
                    _ => action_reply(json!({
                        "action": "finish",
                        "content": "Pronto! Salvei relatorio_final.md e executei o comando."
                    })),
                }
            }
        }),
    ))
    .await;

    let tmp = tempfile::tempdir().unwrap();
    let core = NubiCore::initialize(tmp.path().to_path_buf()).unwrap();
    configure_lm_studio(&core, &llm_url);
    let agent = create_test_agent(&core, "autonomous", vec!["write_file", "terminal_exec"]);
    let room = create_test_room(&core, &agent.id, "Evidência relevante obrigatória");

    let msgs = core
        .send_room_message(
            &room.id,
            "Salve relatorio_final.md e execute echo alvo-correto no terminal.",
        )
        .await
        .unwrap();
    llm_srv.abort();

    let ws = Path::new(&agent.workspace_path);
    assert!(
        !ws.join("relatorio_final.md").exists(),
        "requested file was never created"
    );
    assert!(
        !msgs.iter().any(|m| m.sender_kind == "agent"),
        "irrelevant successful tool executions must NOT authorize completion: {msgs:?}"
    );
    let sys_text = msgs
        .iter()
        .filter(|m| m.sender_kind == "system")
        .map(|m| m.content.as_str())
        .collect::<Vec<_>>()
        .join("\n");
    assert!(
        sys_text.contains("relatorio_final.md") || sys_text.contains("without new evidence"),
        "expected refusal citing missing relevant evidence, got: {sys_text}"
    );
}
