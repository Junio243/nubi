// Copyright 2026 Nubi Contributors
// SPDX-License-Identifier: Apache-2.0

//! The HTTP adapters, exercised against real local Axum servers that speak each wire protocol.

use super::cli::{fit_cli_prompt, flatten_turns_for_cli};
use super::stream::{char_prefix, silent_start_message};
use super::wire::strict_alternating;
use super::{CancelToken, ChatTurn, InferenceOutput, TurnLimits};
use axum::body::Body;
use axum::extract::State;
use axum::http::{HeaderMap, StatusCode, Uri};
use axum::response::{IntoResponse, Response};
use axum::routing::post;
use axum::{Json, Router};
use futures_util::StreamExt;
use serde_json::{json, Value};
use std::sync::{Arc, Mutex as StdMutex};
use std::time::Duration;

type Log = Arc<StdMutex<Vec<RequestRecord>>>;

#[derive(Debug, Clone)]
struct RequestRecord {
    path: String,
    query: Option<String>,
    headers: Vec<(String, String)>,
    body: Value,
}

fn record(log: &Log, uri: &Uri, headers: &HeaderMap, body: Value) -> usize {
    let mut records = log.lock().unwrap();
    records.push(RequestRecord {
        path: uri.path().to_string(),
        query: uri.query().map(ToString::to_string),
        headers: headers
            .iter()
            .map(|(name, value)| {
                (
                    name.as_str().to_string(),
                    value.to_str().unwrap_or_default().to_string(),
                )
            })
            .collect(),
        body,
    });
    records.len() - 1
}

fn header<'a>(record: &'a RequestRecord, name: &str) -> Option<&'a str> {
    record
        .headers
        .iter()
        .find(|(key, _)| key.eq_ignore_ascii_case(name))
        .map(|(_, value)| value.as_str())
}

/// A POST handler that records every request and lets the test answer each hit its own way.
fn chat_handler<F>(
    responder: F,
) -> impl Fn(State<Log>, Uri, HeaderMap, Json<Value>) -> std::future::Ready<Response> + Clone + Send + 'static
where
    F: Fn(usize, &Value) -> Response + Clone + Send + 'static,
{
    move |State(log): State<Log>, uri: Uri, headers: HeaderMap, Json(body): Json<Value>| {
        let hit = record(&log, &uri, &headers, body.clone());
        std::future::ready(responder(hit, &body))
    }
}

async fn serve(router: Router) -> String {
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let addr = listener.local_addr().unwrap();
    tokio::spawn(async move {
        axum::serve(listener, router).await.unwrap();
    });
    format!("http://{addr}")
}

/// Short time limits so the tests exercise the real timeout paths in milliseconds.
fn quick_limits() -> TurnLimits {
    TurnLimits {
        connect_timeout: Duration::from_secs(5),
        idle_timeout: Duration::from_millis(600),
        total_timeout: Duration::from_secs(8),
        cli_timeout: Duration::from_secs(5),
        max_chars: 50_000,
        retry_base_delay: Duration::from_millis(5),
        retry_window: Duration::from_millis(200),
    }
}

fn sse(frames: Vec<String>) -> Body {
    Body::from_stream(futures_util::stream::iter(
        frames.into_iter().map(Ok::<String, std::io::Error>),
    ))
}

/// Frames are delivered, then the server falls silent and never closes the connection.
fn sse_stalled_after(frames: Vec<String>) -> Body {
    Body::from_stream(
        futures_util::stream::iter(frames.into_iter().map(Ok::<String, std::io::Error>))
            .chain(futures_util::stream::pending()),
    )
}

/// A text chunk every `gap`, forever.
fn endless_sse(gap: Duration) -> Body {
    Body::from_stream(futures_util::stream::unfold(0usize, move |count| async move {
        tokio::time::sleep(gap).await;
        let frame = format!(
            "data: {}\n\n",
            json!({"choices":[{"delta":{"content":format!("tick{count} ")},"finish_reason":null}]})
        );
        Some((Ok::<String, std::io::Error>(frame), count + 1))
    }))
}

fn sse_response(body: Body) -> Response {
    ([(reqwest::header::CONTENT_TYPE, "text/event-stream")], body).into_response()
}

fn json_response(value: Value) -> Response {
    (StatusCode::OK, Json(value)).into_response()
}

#[derive(Default)]
struct Collector(StdMutex<String>);

impl Collector {
    fn sink(&self) -> impl Fn(&str) + Sync + '_ {
        move |piece: &str| self.0.lock().unwrap().push_str(piece)
    }

    fn text(&self) -> String {
        self.0.lock().unwrap().clone()
    }
}

fn user_turn(content: &str) -> Vec<ChatTurn> {
    vec![ChatTurn {
        role: "user".into(),
        content: content.into(),
    }]
}

// --- OpenAI-compatible ------------------------------------------------------

#[tokio::test]
async fn openai_stream_is_parsed_after_a_rate_limit_retry() {
    let log = Log::default();
    let base = serve(Router::new().route(
        "/v1/chat/completions",
        post(chat_handler(|hit, _| {
            if hit == 0 {
                (
                    StatusCode::TOO_MANY_REQUESTS,
                    [(reqwest::header::RETRY_AFTER, "0")],
                    "busy",
                )
                    .into_response()
            } else {
                sse_response(sse(vec![
                    r#"data: {"choices":[{"delta":{"role":"assistant"},"finish_reason":null}]}"#
                        .to_string()
                        + "\n\n",
                    ": keep-alive\n\n".to_string(),
                    format!(
                        "data: {}\n\n",
                        json!({"choices":[{"delta":{"content":"Hel"},"finish_reason":null}]})
                    ),
                    "data: {\"choices\":[{\"delta\":{\"content\":\"lo!\"},\"finish_reason\":\"stop\"}]}\r\n\r\n"
                        .to_string(),
                    "data: {\"choices\":[],\"usage\":{\"prompt_tokens\":18,\"completion_tokens\":11}}\n\n"
                        .to_string(),
                    "data: [DONE]\n\n".to_string(),
                ]))
            }
        })),
    ).with_state(log.clone()))
    .await;

    let deltas = Collector::default();
    let out: InferenceOutput = super::wire::call_openai_compatible_api(
        &format!("{base}/v1"),
        Some("test-key"),
        "nubi-mini",
        &user_turn("Ping team"),
        None,
        quick_limits(),
        &CancelToken::default(),
        &deltas.sink(),
    )
    .await
    .unwrap();

    assert_eq!(out.content, "Hello!");
    assert_eq!(deltas.text(), "Hello!");
    assert_eq!((out.prompt_tokens, out.completion_tokens), (18, 11));
    assert!(!out.truncated, "a finished stream is not truncated");

    let records = log.lock().unwrap();
    assert_eq!(records.len(), 2, "one rejected attempt, one retry");
    assert_eq!(records[0].body["stream"], json!(true));
    assert_eq!(records[0].body["messages"][0]["content"], "Ping team");
    assert_eq!(header(&records[0], "authorization"), Some("Bearer test-key"));
}

#[tokio::test]
async fn openai_server_that_ignores_streaming_is_read_as_json() {
    let log = Log::default();
    let base = serve(Router::new().route(
        "/v1/chat/completions",
        post(chat_handler(|_, _| {
            json_response(json!({
                "choices": [{"message": {"role": "assistant", "content": "Plain reply"}}],
                "usage": {"prompt_tokens": 4, "completion_tokens": 2}
            }))
        })),
    ).with_state(log.clone()))
    .await;

    let deltas = Collector::default();
    let out = super::wire::call_openai_compatible_api(
        &format!("{base}/v1"),
        None,
        "local-model",
        &user_turn("hi"),
        None,
        quick_limits(),
        &CancelToken::default(),
        &deltas.sink(),
    )
    .await
    .unwrap();

    assert_eq!(out.content, "Plain reply");
    assert_eq!(deltas.text(), "Plain reply");
    assert_eq!(out.completion_tokens, 2);
}

#[tokio::test]
async fn openai_native_tool_call_is_rendered_as_a_structured_action() {
    let log = Log::default();
    let frames = vec![
        format!(
            "data: {}\n\n",
            json!({"choices":[{"delta":{"tool_calls":[{"index":0,"id":"call_1","type":"function","function":{"name":"write_file","arguments":"{\"path\":\"hello.txt\","}}]},"finish_reason":null}]})
        ),
        format!(
            "data: {}\n\n",
            json!({"choices":[{"delta":{"tool_calls":[{"index":0,"function":{"arguments":"\"content\":\"hello\"}"}}]},"finish_reason":"tool_calls"}]})
        ),
        format!(
            "data: {}\n\n",
            json!({"choices":[],"usage":{"prompt_tokens":12,"completion_tokens":5}})
        ),
        "data: [DONE]\n\n".to_string(),
    ];
    let base = serve(
        Router::new()
            .route(
                "/v1/chat/completions",
                post(chat_handler(move |_, _| {
                    let body = Body::from_stream(futures_util::stream::iter(
                        frames
                            .clone()
                            .into_iter()
                            .map(Ok::<String, std::io::Error>),
                    ));
                    sse_response(body)
                })),
            )
            .with_state(log.clone()),
    )
    .await;
    let definitions = vec![json!({
        "type":"function",
        "function":{
            "name":"write_file",
            "parameters":{
                "type":"object",
                "properties":{"path":{"type":"string"},"content":{"type":"string"}},
                "required":["path","content"],
                "additionalProperties":false
            }
        }
    })];

    let output = super::wire::call_openai_compatible_api_with_tools(
        &format!("{base}/v1"),
        None,
        "local-model",
        &user_turn("write a file"),
        None,
        quick_limits(),
        &CancelToken::default(),
        Some(&definitions),
        &|_| {},
    )
    .await
    .unwrap();

    assert!(output.content.contains("```nubi-action"));
    assert!(output.content.contains("\"action\":\"write_file\""));
    assert!(output.content.contains("\"path\":\"hello.txt\""));
    assert!(output.content.contains("\"content\":\"hello\""));
    let records = log.lock().unwrap();
    assert_eq!(records[0].body["tools"], json!(definitions));
    assert_eq!(records[0].body["parallel_tool_calls"], false);
}

#[tokio::test]
async fn openai_native_tools_fall_back_to_structured_text_if_rejected() {
    let log = Log::default();
    let base = serve(
        Router::new()
            .route(
                "/v1/chat/completions",
                post(chat_handler(|hit, _| match hit {
                    0 | 1 => (
                        StatusCode::BAD_REQUEST,
                        Json(json!({"error":{"message":"tools are not supported"}})),
                    )
                        .into_response(),
                    _ => json_response(json!({
                        "choices":[{"message":{"role":"assistant","content":"```nubi-action\n{\"action\":\"list_files\",\"path\":\".\"}\n```"}}],
                        "usage":{"prompt_tokens":4,"completion_tokens":8}
                    })),
                })),
            )
            .with_state(log.clone()),
    )
    .await;
    let definitions = vec![json!({"type":"function","function":{"name":"finish"}})];

    let output = super::wire::call_openai_compatible_api_with_tools(
        &format!("{base}/v1"),
        None,
        "local-model",
        &user_turn("list files"),
        None,
        quick_limits(),
        &CancelToken::default(),
        Some(&definitions),
        &|_| {},
    )
    .await
    .unwrap();

    assert!(output.content.contains("\"action\":\"list_files\""));
    let records = log.lock().unwrap();
    assert_eq!(records.len(), 3);
    assert_eq!(records[0].body["tools"], json!(definitions));
    assert_eq!(records[1].body["tools"], json!(definitions));
    assert!(records[2].body.get("tools").is_none());
}

#[tokio::test]
async fn openai_server_rejecting_extras_falls_back_to_minimal_requests() {
    let log = Log::default();
    let base = serve(Router::new().route(
        "/v1/chat/completions",
        post(chat_handler(|hit, body| match hit {
            0 => (
                StatusCode::BAD_REQUEST,
                Json(json!({"error": {"message": "stream_options is not supported"}})),
            )
                .into_response(),
            1 if body.get("stream") == Some(&json!(true)) => (
                StatusCode::BAD_REQUEST,
                Json(json!({"error": {"message": "streaming is not supported"}})),
            )
                .into_response(),
            _ => json_response(json!({"choices": [{"message": {"content": "Minimal reply"}}]})),
        })),
    ).with_state(log.clone()))
    .await;

    let out = super::wire::call_openai_compatible_api(
        &format!("{base}/v1"),
        None,
        "picky-model",
        &user_turn("hi"),
        None,
        quick_limits(),
        &CancelToken::default(),
        &|_| {},
    )
    .await
    .unwrap();
    assert_eq!(out.content, "Minimal reply");

    let records = log.lock().unwrap();
    assert_eq!(records.len(), 3);
    assert_eq!(records[0].body["stream_options"]["include_usage"], json!(true));
    assert!(records[1].body.get("stream_options").is_none());
    assert!(records[1].body.get("temperature").is_none());
    assert!(records[2].body.get("stream").is_none());
}

#[tokio::test]
async fn stalled_reply_becomes_an_actionable_timeout() {
    let base = serve(Router::new().route(
        "/v1/chat/completions",
        post(|Json(_): Json<Value>| async {
            sse_response(Body::from_stream(futures_util::stream::pending::<
                Result<String, std::io::Error>,
            >()))
        }),
    ))
    .await;

    let started = std::time::Instant::now();
    let err = super::wire::call_openai_compatible_api(
        &format!("{base}/v1"),
        None,
        "slow-model",
        &user_turn("hi"),
        None,
        quick_limits(),
        &CancelToken::default(),
        &|_| {},
    )
    .await
    .err()
    .expect("a silent server must fail the turn");

    let message = err.to_string();
    assert!(message.contains("No reply arrived"), "{message}");
    assert!(message.contains("idle timeout"), "{message}");
    assert!(started.elapsed() < Duration::from_secs(5), "fails at the idle limit, not the total one");
}

/// A server that takes the request and then sits on it for a long time before answering at all.
async fn slow_to_answer() -> String {
    serve(Router::new().route(
        "/v1/chat/completions",
        post(|| async {
            tokio::time::sleep(Duration::from_secs(30)).await;
            json_response(json!({"choices":[{"message":{"content":"late"}}]}))
        }),
    ))
    .await
}

#[tokio::test]
async fn server_that_never_sends_headers_fails_at_the_idle_limit() {
    let base = slow_to_answer().await;

    let started = std::time::Instant::now();
    let err = super::wire::call_openai_compatible_api(
        &format!("{base}/v1"),
        None,
        "queued-model",
        &user_turn("hi"),
        None,
        quick_limits(),
        &CancelToken::default(),
        &|_| {},
    )
    .await
    .err()
    .expect("a server that never answers must fail the turn");

    let message = err.to_string();
    // The test server lives on this machine, so the advice is the one for local runtimes.
    assert!(message.contains("sent nothing back for 1s"), "{message}");
    assert!(message.contains("still loading"), "{message}");
    // The idle limit plus the connection allowance, well short of the 8s total limit.
    assert!(started.elapsed() < Duration::from_secs(7), "fails at the idle limit, not the total one");
}

#[tokio::test]
async fn a_gateway_timeout_after_a_long_wait_is_not_retried() {
    // What a hosted model looks like when it never answers: the gateway holds the request,
    // then gives up on its own. Repeating that would repeat the whole wait.
    let log = Log::default();
    let base = serve(
        Router::new().route(
            "/v1/chat/completions",
            post(
                |State(log): State<Log>, uri: Uri, headers: HeaderMap, Json(body): Json<Value>| {
                    record(&log, &uri, &headers, body);
                    async {
                        tokio::time::sleep(Duration::from_millis(450)).await;
                        (StatusCode::GATEWAY_TIMEOUT, "").into_response()
                    }
                },
            ),
        )
        .with_state(log.clone()),
    )
    .await;

    let err = super::wire::call_openai_compatible_api(
        &format!("{base}/v1"),
        None,
        "stuck-model",
        &user_turn("hi"),
        None,
        quick_limits(),
        &CancelToken::default(),
        &|_| {},
    )
    .await
    .err()
    .expect("a gateway timeout fails the turn");

    let message = err.to_string();
    assert!(message.contains("HTTP 504"), "{message}");
    assert!(message.contains("did not answer in time"), "{message}");
    assert!(message.contains("Pick another model"), "{message}");
    assert_eq!(log.lock().unwrap().len(), 1, "the long wait is not repeated");
}

#[test]
fn a_cloud_model_that_never_starts_says_what_to_do() {
    let ctx = super::stream::WireContext {
        host: "api.example.com".into(),
        local_hint: None,
        ndjson: false,
        transport: "openai",
        secret: None,
    };
    let message = silent_start_message(&ctx, Duration::from_secs(120));
    assert!(message.starts_with("api.example.com accepted the request but sent nothing back for 120s"), "{message}");
    assert!(message.contains("Try another model from this provider"), "{message}");
    assert!(message.contains("raise its idle timeout"), "{message}");
}

#[tokio::test]
async fn stopping_while_waiting_for_headers_fails_fast() {
    let base = slow_to_answer().await;
    let cancel = CancelToken::default();
    let stopper = cancel.clone();
    tokio::spawn(async move {
        tokio::time::sleep(Duration::from_millis(150)).await;
        stopper.cancel();
    });

    let started = std::time::Instant::now();
    let err = super::wire::call_openai_compatible_api(
        &format!("{base}/v1"),
        None,
        "queued-model",
        &user_turn("hi"),
        None,
        quick_limits(),
        &cancel,
        &|_| {},
    )
    .await
    .err()
    .expect("stopping before the headers arrive fails the turn");
    assert!(err.to_string().contains("stopped"), "{err}");
    assert!(started.elapsed() < Duration::from_millis(500), "Stop must not wait for the idle limit");
}

#[tokio::test]
async fn keep_alive_frames_do_not_count_as_a_reply() {
    // Comment lines and empty pings arrive steadily while the model is queued, forever.
    let pings = [": keep-alive\n\n", "data: {\"type\":\"ping\"}\n\n", "data: {}\n\n"];
    let base = serve(Router::new().route(
        "/v1/chat/completions",
        post(move || {
            let pings = pings.clone();
            let frames = futures_util::stream::unfold(0usize, move |count| {
                let pings = pings.clone();
                async move {
                    tokio::time::sleep(Duration::from_millis(100)).await;
                    Some((Ok::<String, std::io::Error>(pings[count % pings.len()].to_string()), count + 1))
                }
            });
            async move { sse_response(Body::from_stream(frames)) }
        }),
    ))
    .await;

    let started = std::time::Instant::now();
    let err = super::wire::call_openai_compatible_api(
        &format!("{base}/v1"),
        None,
        "queued-model",
        &user_turn("hi"),
        None,
        quick_limits(),
        &CancelToken::default(),
        &|_| {},
    )
    .await
    .err()
    .expect("a server that only sends keep-alives must fail the turn");

    let message = err.to_string();
    assert!(message.contains("No reply arrived"), "{message}");
    assert!(started.elapsed() < Duration::from_secs(5), "fails at the idle limit, not the total one");
}

#[tokio::test]
async fn reasoning_frames_keep_a_slow_model_alive() {
    // Reasoning deltas carry no visible text, but they are the model working: one every 100ms
    // for longer than the idle limit, and only then the answer.
    let mut frames: Vec<String> = (0..12)
        .map(|step| {
            format!(
                "data: {}\n\n",
                json!({"choices":[{"delta":{"reasoning_content":format!("step{step} ")},"finish_reason":null}]})
            )
        })
        .collect();
    frames.push("data: {\"choices\":[{\"delta\":{\"content\":\"pong\"},\"finish_reason\":\"stop\"}]}\n\n".into());
    frames.push("data: [DONE]\n\n".into());
    let base = serve(Router::new().route(
        "/v1/chat/completions",
        post(move || {
            let frames = frames.clone();
            let paced = futures_util::stream::iter(
                frames.into_iter().map(Ok::<String, std::io::Error>),
            )
            .then(|frame| async {
                tokio::time::sleep(Duration::from_millis(100)).await;
                frame
            });
            async move { sse_response(Body::from_stream(paced)) }
        }),
    ))
    .await;

    let out: InferenceOutput = super::wire::call_openai_compatible_api(
        &format!("{base}/v1"),
        None,
        "thinking-model",
        &user_turn("hi"),
        None,
        quick_limits(),
        &CancelToken::default(),
        &|_| {},
    )
    .await
    .expect("reasoning counts as progress");
    assert_eq!(out.content, "pong");
}

#[tokio::test]
async fn partial_reply_is_kept_when_the_stream_stalls() {
    let base = serve(Router::new().route(
        "/v1/chat/completions",
        post(|Json(_): Json<Value>| async {
            sse_response(sse_stalled_after(vec![format!(
                "data: {}\n\n",
                json!({"choices":[{"delta":{"content":"Partial answer"},"finish_reason":null}]})
            )]))
        }),
    ))
    .await;

    let out = super::wire::call_openai_compatible_api(
        &format!("{base}/v1"),
        None,
        "flaky-model",
        &user_turn("hi"),
        None,
        quick_limits(),
        &CancelToken::default(),
        &|_| {},
    )
    .await
    .unwrap();

    assert_eq!(out.content, "Partial answer");
    assert!(out.truncated, "an unfinished reply is flagged as truncated");
    assert!(out.first_token_ms < 500);
}

#[tokio::test]
async fn stopping_mid_reply_keeps_what_the_agent_wrote() {
    let base = serve(Router::new().route(
        "/v1/chat/completions",
        post(|Json(_): Json<Value>| async {
            sse_response(endless_sse(Duration::from_millis(30)))
        }),
    ))
    .await;

    let cancel = CancelToken::default();
    let stopper = cancel.clone();
    tokio::spawn(async move {
        tokio::time::sleep(Duration::from_millis(220)).await;
        stopper.cancel();
    });

    let started = std::time::Instant::now();
    let out = super::wire::call_openai_compatible_api(
        &format!("{base}/v1"),
        None,
        "chatty-model",
        &user_turn("hi"),
        None,
        quick_limits(),
        &cancel,
        &|_| {},
    )
    .await
    .expect("stopping keeps the partial reply instead of failing the turn");

    assert!(out.stopped, "the output says the user stopped it");
    assert!(out.content.starts_with("tick0"), "text received before Stop is kept: {}", out.content);
    assert!(!out.truncated);
    assert!(
        started.elapsed() < Duration::from_secs(2),
        "Stop ends the turn promptly"
    );
}

#[tokio::test]
async fn stopping_before_any_text_fails_fast() {
    let base = serve(Router::new().route(
        "/v1/chat/completions",
        post(|Json(_): Json<Value>| async {
            sse_response(Body::from_stream(futures_util::stream::pending::<
                Result<String, std::io::Error>,
            >()))
        }),
    ))
    .await;

    let cancel = CancelToken::default();
    let stopper = cancel.clone();
    tokio::spawn(async move {
        tokio::time::sleep(Duration::from_millis(150)).await;
        stopper.cancel();
    });

    let err = super::wire::call_openai_compatible_api(
        &format!("{base}/v1"),
        None,
        "silent-model",
        &user_turn("hi"),
        None,
        quick_limits(),
        &cancel,
        &|_| {},
    )
    .await
    .err()
    .expect("stopping before any text fails the turn");
    assert!(err.to_string().contains("stopped"), "{err}");
}

#[tokio::test]
async fn auth_errors_are_actionable_and_never_echo_the_key() {
    let base = serve(Router::new().route(
        "/v1/chat/completions",
        post(|Json(_): Json<Value>| async {
            (
                StatusCode::UNAUTHORIZED,
                Json(json!({"error": {"message": "Incorrect API key provided: sk-secret-123"}})),
            )
                .into_response()
        }),
    ))
    .await;

    let err = super::wire::call_openai_compatible_api(
        &format!("{base}/v1"),
        Some("sk-secret-123"),
        "m",
        &user_turn("hi"),
        None,
        quick_limits(),
        &CancelToken::default(),
        &|_| {},
    )
    .await
    .err()
    .expect("401 must fail the turn");

    let message = err.to_string();
    assert!(message.contains("401"), "{message}");
    assert!(message.contains("API key"), "{message}");
    assert!(!message.contains("sk-secret-123"), "the key must never leak: {message}");
}

#[tokio::test]
async fn local_server_that_is_down_explains_how_to_start_it() {
    // Port 1 on loopback is closed: nothing listens there.
    let err = super::wire::call_openai_compatible_api(
        "http://127.0.0.1:1/v1",
        None,
        "local-model",
        &user_turn("hi"),
        Some("Open LM Studio and press Start."),
        quick_limits(),
        &CancelToken::default(),
        &|_| {},
    )
    .await
    .err()
    .expect("a closed port must fail the turn");

    let message = err.to_string();
    assert!(message.contains("Nothing is listening at 127.0.0.1:1"), "{message}");
    assert!(message.contains("Open LM Studio and press Start."), "{message}");
}

// --- Anthropic ---------------------------------------------------------------

#[tokio::test]
async fn anthropic_stream_normalizes_roles_and_reads_events() {
    let log = Log::default();
    let base = serve(Router::new().route(
        "/v1/messages",
        post(chat_handler(|_, _| {
            sse_response(sse(vec![
                format!("event: message_start\ndata: {}\n\n", json!({"type":"message_start","message":{"usage":{"input_tokens":7,"output_tokens":1}}})),
                format!("event: content_block_delta\ndata: {}\n\n", json!({"type":"content_block_delta","index":0,"delta":{"type":"text_delta","text":"Ola"}})),
                "event: ping\ndata: {\"type\":\"ping\"}\n\n".to_string(),
                format!("event: message_delta\ndata: {}\n\n", json!({"type":"message_delta","delta":{"stop_reason":"end_turn"},"usage":{"output_tokens":3}})),
                "event: message_stop\ndata: {\"type\":\"message_stop\"}\n\n".to_string(),
            ]))
        })),
    ).with_state(log.clone()))
    .await;

    let turns = vec![
        ChatTurn { role: "system".into(), content: "You are Nubi.".into() },
        // A room whose oldest message is the agent's own: Anthropic demands a user turn first.
        ChatTurn { role: "assistant".into(), content: "Hi there".into() },
        ChatTurn { role: "user".into(), content: "[Aurora]: a note".into() },
        ChatTurn { role: "user".into(), content: "oi".into() },
    ];
    let deltas = Collector::default();
    let out = super::wire::call_anthropic_messages_api(
        &format!("{base}/v1"),
        "sk-ant-test",
        "claude-test",
        &turns,
        quick_limits(),
        &CancelToken::default(),
        &deltas.sink(),
    )
    .await
    .unwrap();

    assert_eq!(out.content, "Ola");
    assert_eq!(deltas.text(), "Ola");
    assert_eq!((out.prompt_tokens, out.completion_tokens), (7, 3));
    assert_eq!(out.transport_used, "anthropic-http");

    let records = log.lock().unwrap();
    let roles: Vec<&str> = records[0].body["messages"]
        .as_array()
        .unwrap()
        .iter()
        .map(|m| m["role"].as_str().unwrap())
        .collect();
    assert_eq!(roles, vec!["user", "assistant", "user"]);
    assert_eq!(records[0].body["messages"][0]["content"], "(Continue the conversation.)");
    assert_eq!(records[0].body["messages"][2]["content"], "[Aurora]: a note\n\noi");
    assert_eq!(records[0].body["system"], json!(["You are Nubi."]));
    assert_eq!(records[0].body["stream"], json!(true));
    assert_eq!(header(&records[0], "x-api-key"), Some("sk-ant-test"));
}

// --- Gemini ------------------------------------------------------------------

#[tokio::test]
async fn gemini_streams_with_the_key_in_a_header() {
    let log = Log::default();
    let base = serve(Router::new().route(
        "/v1beta/models/:rest",
        post(chat_handler(|_, _| {
            sse_response(sse(vec![format!(
                "data: {}\n\n",
                json!({
                    "candidates": [{"content": {"parts": [{"text": ""}, {"text": "Oi"}]}, "finishReason": "STOP"}],
                    "usageMetadata": {"promptTokenCount": 5, "candidatesTokenCount": 2}
                })
            )]))
        })),
    ).with_state(log.clone()))
    .await;

    let turns = vec![
        ChatTurn { role: "system".into(), content: "Be brief.".into() },
        ChatTurn { role: "user".into(), content: "oi".into() },
    ];
    let out = super::wire::call_gemini_rest_api(
        &format!("{base}/v1beta"),
        "gemini-key",
        "gemini-test",
        &turns,
        quick_limits(),
        &CancelToken::default(),
        &|_| {},
    )
    .await
    .unwrap();
    assert_eq!(out.content, "Oi");
    assert_eq!((out.prompt_tokens, out.completion_tokens), (5, 2));

    let records = log.lock().unwrap();
    assert_eq!(records[0].path, "/v1beta/models/gemini-test:streamGenerateContent");
    assert_eq!(records[0].query.as_deref(), Some("alt=sse"));
    assert_eq!(header(&records[0], "x-goog-api-key"), Some("gemini-key"));
    assert_eq!(records[0].body["contents"][0]["role"], "user");
    assert_eq!(records[0].body["systemInstruction"]["parts"][0]["text"], "Be brief.");
}

// --- Ollama ------------------------------------------------------------------

#[tokio::test]
async fn ollama_ndjson_stream_is_joined() {
    let base = serve(Router::new().route(
        "/api/chat",
        post(|Json(_): Json<Value>| async {
            (
                [(reqwest::header::CONTENT_TYPE, "application/x-ndjson")],
                "{\"message\":{\"role\":\"assistant\",\"content\":\"Tu\"},\"done\":false}\n{\"message\":{\"role\":\"assistant\",\"content\":\"do bom?\"},\"done\":true,\"prompt_eval_count\":9,\"eval_count\":4}\n",
            )
                .into_response()
        }),
    ))
    .await;

    let deltas = Collector::default();
    let out = super::wire::call_ollama_api(
        &base,
        "llama-test",
        &user_turn("oi"),
        quick_limits(),
        &CancelToken::default(),
        &deltas.sink(),
    )
    .await
    .unwrap();
    assert_eq!(out.content, "Tudo bom?");
    assert_eq!(deltas.text(), "Tudo bom?");
    assert_eq!((out.prompt_tokens, out.completion_tokens), (9, 4));
}

// --- Pure helpers ------------------------------------------------------------

#[test]
fn strict_roles_are_alternating_and_start_with_the_user() {
    let turns = vec![
        ChatTurn { role: "system".into(), content: "sys".into() },
        ChatTurn { role: "user".into(), content: "  ".into() },
        ChatTurn { role: "assistant".into(), content: "earlier answer".into() },
        ChatTurn { role: "assistant".into(), content: "more".into() },
        ChatTurn { role: "user".into(), content: "question".into() },
    ];
    let normalized = strict_alternating(&turns);
    let shapes: Vec<(&str, &str)> = normalized
        .iter()
        .map(|t| (t.role.as_str(), t.content.as_str()))
        .collect();
    assert_eq!(
        shapes,
        vec![
            ("user", "(Continue the conversation.)"),
            ("assistant", "earlier answer\n\nmore"),
            ("user", "question"),
        ]
    );
    assert_eq!(strict_alternating(&[]).len(), 1);
}

#[test]
fn cli_prompt_keeps_head_and_tail_when_it_is_too_long() {
    let turns: Vec<ChatTurn> = (0..400)
        .map(|i| ChatTurn { role: "user".into(), content: format!("line {i} {}", "x".repeat(200)) })
        .collect();
    let prompt = flatten_turns_for_cli(&turns);
    assert!(prompt.chars().count() > super::MAX_CLI_PROMPT_CHARS);
    let fitted = fit_cli_prompt(&prompt);
    assert!(fitted.chars().count() <= super::MAX_CLI_PROMPT_CHARS + 80);
    assert!(fitted.starts_with("[USER]\nline 0"), "the oldest context is kept");
    assert!(fitted.trim_end().ends_with(&"x".repeat(200)), "the newest message is kept");
    assert!(fitted.contains("line 399"), "the newest message is kept");
}

#[test]
fn char_prefix_never_splits_a_character() {
    assert_eq!(char_prefix("olá mundo", 4), "olá");
    assert_eq!(char_prefix("olá mundo", 3), "ol");
    assert_eq!(char_prefix("olá", 99), "olá");
    assert_eq!(char_prefix("abc", 0), "");
}

// --- Windows script shims ----------------------------------------------------

#[cfg(target_os = "windows")]
#[tokio::test]
async fn windows_cmd_shims_receive_flags_and_a_stdin_prompt() {
    use std::process::Stdio;
    use tokio::io::AsyncWriteExt;
    use crate::protocols::cli_command;

    let tmp = tempfile::tempdir().unwrap();
    let spaced = tmp.path().join("shim dir with spaces");
    std::fs::create_dir_all(&spaced).unwrap();
    let body = "@echo off\r\n@echo SHIM_ARGS=%*\r\n@findstr \"^\"\r\n";

    async fn run(shim: &std::path::Path) -> (String, bool) {
        let mut cmd = cli_command(&shim.to_string_lossy(), ["-p", "--output-format", "text"]).unwrap();
        cmd.stdin(Stdio::piped()).stdout(Stdio::piped()).stderr(Stdio::piped());
        let mut child = cmd.spawn().unwrap();
        let mut stdin = child.stdin.take().unwrap();
        stdin.write_all(b"hello from stdin\nsecond line\n").await.unwrap();
        stdin.shutdown().await.unwrap();
        // Dropping the handle is what really signals EOF to a Windows child.
        drop(stdin);
        let output = child.wait_with_output().await.unwrap();
        let text = format!(
            "{}{}",
            String::from_utf8_lossy(&output.stdout),
            String::from_utf8_lossy(&output.stderr)
        );
        (text, output.status.success())
    }

    // Wrapper form: the path contains spaces, so a batch file owns the quoting.
    let wrapper_shim = spaced.join("echo_shim.cmd");
    std::fs::write(&wrapper_shim, body).unwrap();
    let (text, ok) = run(&wrapper_shim).await;
    assert!(ok, "wrapper shim failed: {text}");
    assert!(text.replace('"', "").contains("SHIM_ARGS=-p --output-format text"), "{text}");
    assert!(text.contains("hello from stdin") && text.contains("second line"), "{text}");

    // Inline form: only used when nothing on the line needs quoting.
    let temp = std::env::temp_dir();
    if !temp.to_string_lossy().contains(char::is_whitespace) {
        let inline_shim = temp.join(format!("nubi-inline-shim-{}.cmd", std::process::id()));
        std::fs::write(&inline_shim, body).unwrap();
        let (text, ok) = run(&inline_shim).await;
        let _ = std::fs::remove_file(&inline_shim);
        assert!(ok, "inline shim failed: {text}");
        assert!(text.replace('"', "").contains("SHIM_ARGS=-p --output-format text"), "{text}");
        assert!(text.contains("second line"), "{text}");
    }
}

#[tokio::test]
async fn missing_cli_is_not_confirmed() {
    assert!(super::confirm_cli("nubi-missing-cli-binary").await.is_err());
}

#[tokio::test]
async fn installed_github_cli_responds_to_version() {
    if crate::providers::locate_binary("gh").is_some() {
        let version = super::confirm_cli("gh").await.expect("gh --version");
        assert!(version.to_lowercase().contains("gh version") || version.contains("2."));
    }
}

// --- Native Multi-Provider Tool Calling Conformance -------------------------

fn contains_key_recursive(val: &Value, needle: &str) -> bool {
    match val {
        Value::Object(map) => {
            if map.contains_key(needle) {
                return true;
            }
            map.values().any(|v| contains_key_recursive(v, needle))
        }
        Value::Array(arr) => arr.iter().any(|v| contains_key_recursive(v, needle)),
        _ => false,
    }
}

#[tokio::test]
async fn anthropic_native_tool_use_sse_and_json_emit_structured_actions() {
    let definitions = vec![json!({
        "type": "function",
        "function": {
            "name": "write_file",
            "description": "Write a text file",
            "parameters": {
                "type": "object",
                "properties": {
                    "path": { "type": "string" },
                    "content": { "type": "string" }
                },
                "required": ["path", "content"],
                "additionalProperties": false
            }
        }
    })];

    // 1. SSE stream with tool_use + input_json_delta
    let log_sse = Log::default();
    let sse_base = serve(
        Router::new()
            .route(
                "/messages",
                post(chat_handler(|_, _| {
                    sse_response(sse(vec![
                        format!(
                            "event: message_start\ndata: {}\n\n",
                            json!({"type":"message_start","message":{"usage":{"input_tokens":21}}})
                        ),
                        format!(
                            "event: content_block_start\ndata: {}\n\n",
                            json!({"type":"content_block_start","index":0,"content_block":{"type":"tool_use","id":"toolu_1","name":"write_file","input":{}}})
                        ),
                        format!(
                            "event: content_block_delta\ndata: {}\n\n",
                            json!({"type":"content_block_delta","index":0,"delta":{"type":"input_json_delta","partial_json":"{\"path\":\"notes.md\","}})
                        ),
                        format!(
                            "event: content_block_delta\ndata: {}\n\n",
                            json!({"type":"content_block_delta","index":0,"delta":{"type":"input_json_delta","partial_json":"\"content\":\"verified\"}"}})
                        ),
                        format!(
                            "event: message_delta\ndata: {}\n\n",
                            json!({"type":"message_delta","delta":{"stop_reason":"tool_use"},"usage":{"output_tokens":14}})
                        ),
                        "event: message_stop\ndata: {\"type\":\"message_stop\"}\n\n".to_string(),
                    ]))
                })),
            )
            .with_state(log_sse.clone()),
    )
    .await;

    let out_sse = super::wire::call_anthropic_messages_api_with_tools(
        &sse_base,
        "sk-ant-test",
        "claude-sonnet-test",
        &user_turn("save notes.md"),
        quick_limits(),
        &CancelToken::default(),
        Some(&definitions),
        &|_| {},
    )
    .await
    .unwrap();
    assert!(out_sse.content.contains("```nubi-action"), "{}", out_sse.content);
    assert!(out_sse.content.contains("\"action\":\"write_file\""), "{}", out_sse.content);
    assert!(out_sse.content.contains("\"path\":\"notes.md\""), "{}", out_sse.content);
    assert_eq!((out_sse.prompt_tokens, out_sse.completion_tokens), (21, 14));
    {
        let recs = log_sse.lock().unwrap();
        assert_eq!(recs[0].body["tools"][0]["name"], "write_file");
        assert!(recs[0].body["tools"][0].get("input_schema").is_some());
    }

    // 2. Non-streaming JSON fallback with tool_use block
    let log_json = Log::default();
    let json_base = serve(
        Router::new()
            .route(
                "/messages",
                post(chat_handler(|_, _| {
                    json_response(json!({
                        "type": "message",
                        "content": [
                            { "type": "text", "text": "Creating file." },
                            {
                                "type": "tool_use",
                                "id": "toolu_2",
                                "name": "read_file",
                                "input": { "path": "notes.md" }
                            }
                        ],
                        "usage": { "input_tokens": 9, "output_tokens": 7 }
                    }))
                })),
            )
            .with_state(log_json.clone()),
    )
    .await;

    let out_json = super::wire::call_anthropic_messages_api_with_tools(
        &json_base,
        "sk-ant-test",
        "claude-sonnet-test",
        &user_turn("read notes.md"),
        quick_limits(),
        &CancelToken::default(),
        Some(&definitions),
        &|_| {},
    )
    .await
    .unwrap();
    assert!(out_json.content.contains("Creating file."), "{}", out_json.content);
    assert!(out_json.content.contains("\"action\":\"read_file\""), "{}", out_json.content);
    assert!(out_json.content.contains("\"path\":\"notes.md\""), "{}", out_json.content);
}

#[tokio::test]
async fn gemini_native_function_call_strips_additional_properties_and_emits_actions() {
    let definitions = vec![json!({
        "type": "function",
        "function": {
            "name": "write_file",
            "description": "Write a nested file",
            "parameters": {
                "type": "object",
                "additionalProperties": false,
                "properties": {
                    "path": { "type": "string" },
                    "meta": {
                        "type": "object",
                        "additionalProperties": false,
                        "properties": {
                            "tag": { "type": "string" }
                        }
                    }
                },
                "required": ["path"]
            }
        }
    })];

    let log_sse = Log::default();
    let sse_base = serve(
        Router::new()
            .route(
                "/models/gemini-test:streamGenerateContent",
                post(chat_handler(|_, _| {
                    sse_response(sse(vec![
                        format!(
                            "data: {}\n\n",
                            json!({
                                "candidates": [{
                                    "content": {
                                        "parts": [{
                                            "functionCall": {
                                                "name": "write_file",
                                                "args": { "path": "gem.md", "meta": { "tag": "ok" } }
                                            }
                                        }]
                                    },
                                    "finishReason": "STOP"
                                }],
                                "usageMetadata": { "promptTokenCount": 13, "candidatesTokenCount": 6 }
                            })
                        ),
                    ]))
                })),
            )
            .with_state(log_sse.clone()),
    )
    .await;

    let out_sse = super::wire::call_gemini_rest_api_with_tools(
        &sse_base,
        "gem-key",
        "gemini-test",
        &user_turn("write gem.md"),
        quick_limits(),
        &CancelToken::default(),
        Some(&definitions),
        &|_| {},
    )
    .await
    .unwrap();
    assert!(out_sse.content.contains("```nubi-action"), "{}", out_sse.content);
    assert!(out_sse.content.contains("\"action\":\"write_file\""), "{}", out_sse.content);
    assert!(out_sse.content.contains("\"path\":\"gem.md\""), "{}", out_sse.content);
    assert_eq!((out_sse.prompt_tokens, out_sse.completion_tokens), (13, 6));
    {
        let recs = log_sse.lock().unwrap();
        let decls = &recs[0].body["tools"][0]["functionDeclarations"];
        assert!(decls.is_array());
        assert!(
            !contains_key_recursive(decls, "additionalProperties"),
            "Gemini rejects additionalProperties: {decls}"
        );
    }

    let log_json = Log::default();
    let json_base = serve(
        Router::new()
            .route(
                "/models/gemini-test:streamGenerateContent",
                post(chat_handler(|_, _| {
                    json_response(json!({
                        "candidates": [{
                            "content": {
                                "parts": [
                                    { "text": "Checking files. " },
                                    { "functionCall": { "name": "list_files", "args": {} } }
                                ]
                            },
                            "finishReason": "STOP"
                        }],
                        "usageMetadata": { "promptTokenCount": 8, "candidatesTokenCount": 4 }
                    }))
                })),
            )
            .with_state(log_json.clone()),
    )
    .await;
    let out_json = super::wire::call_gemini_rest_api_with_tools(
        &json_base,
        "gem-key",
        "gemini-test",
        &user_turn("list files"),
        quick_limits(),
        &CancelToken::default(),
        Some(&definitions),
        &|_| {},
    )
    .await
    .unwrap();
    assert!(out_json.content.contains("Checking files."), "{}", out_json.content);
    assert!(out_json.content.contains("\"action\":\"list_files\""), "{}", out_json.content);
}

#[tokio::test]
async fn openai_sequential_multi_tool_calls_emit_ordered_actions() {
    let log = Log::default();
    let frames = vec![
        format!(
            "data: {}\n\n",
            json!({"choices":[{"delta":{"tool_calls":[
                {"index":0,"id":"c0","type":"function","function":{"name":"create_dir","arguments":"{\"path\":\"docs\"}"}},
                {"index":1,"id":"c1","type":"function","function":{"name":"write_file","arguments":"{\"path\":\"docs/a.md\","}}
            ]},"finish_reason":null}]})
        ),
        format!(
            "data: {}\n\n",
            json!({"choices":[{"delta":{"tool_calls":[
                {"index":1,"function":{"arguments":"\"content\":\"ordered\"}"}}
            ]},"finish_reason":"tool_calls"}]})
        ),
        "data: [DONE]\n\n".to_string(),
    ];
    let base = serve(
        Router::new()
            .route(
                "/v1/chat/completions",
                post(chat_handler(move |_, _| {
                    sse_response(sse(frames.clone()))
                })),
            )
            .with_state(log.clone()),
    )
    .await;

    let definitions = vec![
        json!({"type":"function","function":{"name":"create_dir","parameters":{"type":"object","properties":{"path":{"type":"string"}}}}}),
        json!({"type":"function","function":{"name":"write_file","parameters":{"type":"object","properties":{"path":{"type":"string"},"content":{"type":"string"}}}}}),
    ];
    let out = super::wire::call_openai_compatible_api_with_tools(
        &format!("{base}/v1"),
        None,
        "local-model",
        &user_turn("create dir and file"),
        None,
        quick_limits(),
        &CancelToken::default(),
        Some(&definitions),
        &|_| {},
    )
    .await
    .unwrap();

    let first_idx = out.content.find("\"action\":\"create_dir\"").expect("create_dir block");
    let second_idx = out.content.find("\"action\":\"write_file\"").expect("write_file block");
    assert!(first_idx < second_idx, "actions must preserve tool call order: {}", out.content);
}

