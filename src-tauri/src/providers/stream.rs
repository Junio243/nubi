// Copyright 2026 Nubi Contributors
// SPDX-License-Identifier: Apache-2.0

//! Shared streaming driver for every HTTP provider: retries, cancellation, idle/total time
//! limits, frame dispatch, and user-facing error shaping.

use super::{
    check, cancelled_error, estimate_tokens, estimate_tokens_from_turns, provider_err, ChatTurn,
    CancelToken, DeltaSink, InferenceOutput, TurnLimits,
};
use crate::models::NubiResult;
use futures_util::StreamExt;
use reqwest::header::{CONTENT_TYPE, RETRY_AFTER};
use reqwest::{RequestBuilder, Response, StatusCode};
use serde_json::Value;
use std::collections::BTreeMap;
use std::future::Future;
use std::sync::OnceLock;
use std::time::{Duration, Instant};

/// Upper bound on how much of a provider's error body is echoed back to the user.
const MAX_ERROR_DETAIL_CHARS: usize = 320;
/// Longest backoff honoured from a `Retry-After` header, and the longest exponential backoff.
const MAX_RETRY_AFTER: Duration = Duration::from_secs(8);
const MAX_BACKOFF: Duration = Duration::from_secs(15);
/// HTTP statuses worth retrying (timeouts, rate limits, overloads, gateway hiccups).
const RETRYABLE_STATUSES: [u16; 7] = [408, 429, 500, 502, 503, 504, 529];
const MAX_ATTEMPTS: usize = 3;
/// How often in-flight turns wake up to look for a cancellation or a breached time limit.
const POLL_TICK: Duration = Duration::from_millis(250);
/// How long to wait for trailing bookkeeping frames once the answer itself is complete.
const DRAIN_GRACE: Duration = Duration::from_secs(3);
const MAX_JSON_BODY_BYTES: usize = 8 * 1024 * 1024;
/// Longest single frame (SSE/NDJSON line) a provider may send before Nubi stops reading:
/// a broken server that streams one endless line must not grow the buffer without bound.
const MAX_FRAME_BYTES: usize = 1024 * 1024;
const STALL_HINT: &str = "The model may be queued, overloaded or still thinking: try again, pick a faster model, or raise this provider's idle timeout.";
/// Longest raw frame echoed to the log while stream tracing is on.
const MAX_TRACE_CHARS: usize = 400;

/// Set `NUBI_DEBUG_STREAM=1` to echo every step of a provider call to the error log while
/// troubleshooting: attempts, HTTP statuses and the raw frames the server sends back.
/// Only the server's output is traced, never the request or its credentials.
fn tracing() -> bool {
    static ON: OnceLock<bool> = OnceLock::new();
    *ON.get_or_init(|| {
        std::env::var_os("NUBI_DEBUG_STREAM").is_some_and(|value| value != "0" && !value.is_empty())
    })
}

macro_rules! trace {
    ($($arg:tt)*) => {
        if tracing() {
            eprintln!("[nubi-wire] {}", format_args!($($arg)*));
        }
    };
}

/// Everything protocol-specific that the driver needs to talk about one endpoint.
pub(crate) struct WireContext<'a> {
    pub host: String,
    /// Extra help for local servers that are simply not running.
    pub local_hint: Option<&'static str>,
    /// Newline-delimited JSON frames instead of Server-Sent Events.
    pub ndjson: bool,
    pub transport: &'static str,
    pub secret: Option<&'a str>,
}

/// Text collected from a streaming reply, plus the bookkeeping around it.
pub(crate) struct StreamedText<'a> {
    pub text: String,
    pub prompt_tokens: Option<i64>,
    pub completion_tokens: Option<i64>,
    pub truncated: bool,
    pub stopped: bool,
    first_token_ms: Option<u64>,
    started: Instant,
    max_chars: usize,
    sink: DeltaSink<'a>,
    native_tool_calls: BTreeMap<usize, NativeToolCall>,
}

#[derive(Default)]
struct NativeToolCall {
    name: String,
    arguments: String,
}

impl<'a> StreamedText<'a> {
    pub fn new(sink: DeltaSink<'a>, max_chars: usize) -> Self {
        Self {
            text: String::new(),
            prompt_tokens: None,
            completion_tokens: None,
            truncated: false,
            stopped: false,
            first_token_ms: None,
            started: Instant::now(),
            max_chars,
            sink,
            native_tool_calls: BTreeMap::new(),
        }
    }

    /// Appends a piece of model output and forwards it to the live UI.
    /// Returns `false` once the size cap has been reached and the caller should stop reading.
    pub fn push(&mut self, piece: &str) -> bool {
        if piece.is_empty() {
            return !self.truncated;
        }
        if self.first_token_ms.is_none() {
            self.first_token_ms = Some(self.started.elapsed().as_millis() as u64);
        }
        let room = self.max_chars.saturating_sub(self.text.len());
        let piece = if piece.len() > room {
            self.truncated = true;
            char_prefix(piece, room)
        } else {
            piece
        };
        self.text.push_str(piece);
        if !piece.is_empty() {
            (self.sink)(piece);
        }
        !self.truncated
    }

    pub fn add_native_tool_fragment(
        &mut self,
        index: usize,
        name: Option<&str>,
        arguments: Option<&str>,
    ) -> NubiResult<()> {
        if index >= 8 {
            return Err(provider_err(
                "Too many sequential native tool calls in one turn (max 8).",
            ));
        }
        let call = self.native_tool_calls.entry(index).or_default();
        if let Some(name) = name {
            call.name.push_str(name);
        }
        if let Some(arguments) = arguments {
            call.arguments.push_str(arguments);
        }
        if call.name.len() > 128 || call.arguments.len() > 64 * 1024 {
            return Err(provider_err("Native tool call exceeded its size limit."));
        }
        Ok(())
    }

    pub fn render_native_tool_calls(&mut self) -> NubiResult<()> {
        if self.native_tool_calls.is_empty() {
            return Ok(());
        }
        let mut rendered = String::new();
        for call in self.native_tool_calls.values() {
            if call.name.is_empty() {
                return Err(provider_err("Native tool call did not include a function name."));
            }
            let raw_args = if call.arguments.trim().is_empty() {
                "{}"
            } else {
                call.arguments.as_str()
            };
            let arguments: Value = serde_json::from_str(raw_args)
                .map_err(|_| provider_err("Native tool call arguments were invalid JSON."))?;
            let Some(arguments) = arguments.as_object() else {
                return Err(provider_err(
                    "Native tool call arguments must be a JSON object.",
                ));
            };
            let mut directive = serde_json::Map::new();
            directive.insert("action".into(), Value::String(call.name.clone()));
            directive.insert(
                "plan".into(),
                Value::String("Execute the provider's native tool call".into()),
            );
            for (key, value) in arguments {
                if key == "action" {
                    if value.as_str() != Some(call.name.as_str()) {
                        return Err(provider_err(
                            "Native tool arguments cannot override the action.",
                        ));
                    }
                    continue;
                }
                directive.insert(key.clone(), value.clone());
            }
            let directive =
                serde_json::to_string(&Value::Object(directive)).map_err(|error| {
                    provider_err(format!("Could not encode native tool call: {error}"))
                })?;
            rendered.push_str(&format!("\n```nubi-action\n{directive}\n```\n"));
        }
        self.push(&rendered);
        Ok(())
    }
}

/// Sends one provider request and reads its reply to the end.
///
/// `make_request(level)` builds the request for a "compatibility level":
/// 0 = streaming with optional extras, 1 = minimal streaming, 2 = plain JSON. The driver moves
/// down a level only when the server rejects the request outright, before any reply has started.
#[allow(clippy::too_many_arguments)]
pub(crate) async fn run_wire(
    ctx: WireContext<'_>,
    make_request: impl Fn(usize) -> RequestBuilder,
    mut on_frame: impl FnMut(&str, &mut StreamedText<'_>) -> NubiResult<Flow>,
    parse_json: impl Fn(&Value, &mut StreamedText<'_>) -> NubiResult<()>,
    turns: &[ChatTurn],
    limits: TurnLimits,
    cancel: &CancelToken,
    on_delta: DeltaSink<'_>,
) -> NubiResult<InferenceOutput> {
    let mut out = StreamedText::new(on_delta, limits.max_chars);
    let started = Instant::now();
    let mut level = 0usize;
    let mut attempt = 0usize;

    loop {
        check(cancel)?;
        attempt += 1;
        let attempt_started = Instant::now();

        let request = make_request(level);
        trace!("attempt {attempt} (compatibility level {level}) -> {}", ctx.host);
        // Response headers are the provider's first sign of life, so the idle limit applies to
        // them too: otherwise a server that accepts the request and never answers would hang
        // the turn for good. Connecting gets its own allowance on top.
        let outcome = tokio::time::timeout(
            limits.connect_timeout + limits.idle_timeout,
            guarded(request.send(), cancel, limits, started, &ctx.host),
        )
        .await;
        let resp = match outcome {
            Err(_elapsed) => return Err(provider_err(silent_start_message(&ctx, limits.idle_timeout))),
            Ok(Err(reason)) => return Err(provider_err(reason)),
            Ok(Ok(None)) => return Err(cancelled_error()),
            Ok(Ok(Some(Err(e)))) if attempt < MAX_ATTEMPTS && (e.is_connect() || e.is_timeout()) => {
                trace!("no connection yet, retrying: {e}");
                tokio::time::sleep(backoff_delay(limits, attempt, None)).await;
                continue;
            }
            Ok(Ok(Some(Err(e)))) => {
                return Err(provider_err(transport_message(
                    &e,
                    &ctx.host,
                    ctx.local_hint,
                )))
            }
            Ok(Ok(Some(Ok(resp)))) => resp,
        };

        let status = resp.status();
        let waited = attempt_started.elapsed();
        trace!("HTTP {status} after {}ms", waited.as_millis());
        if !status.is_success() {
            let retry_after = retry_after(&resp);
            let body = resp.text().await.unwrap_or_default();
            trace!("error body: {}", redact(char_prefix(&body, MAX_TRACE_CHARS), ctx.secret));
            let code = status.as_u16();
            let quick = waited < limits.retry_window;
            // Billing (402 / quota exhausted), authentication (401), and blocked-model (403)
            // failures must stop immediately on attempt 1 with zero retries or silent downgrades.
            if matches!(code, 401 | 402 | 403)
                || is_billing_error_body(status, &body)
                || is_blocked_model_body(status, &body)
            {
                trace!("fatal non-retryable HTTP {code} (billing/auth/blocked): stopping immediately");
                return Err(provider_err(redact(
                    &http_message(status, &body, waited, quick),
                    ctx.secret,
                )));
            }
            if matches!(code, 400 | 415 | 422 | 501) && level < 2 {
                level += 1;
                attempt -= 1;
                trace!("the request shape was rejected, moving to compatibility level {level}");
                continue;
            }
            // Retrying a failure that only showed up after a long wait would make the user wait
            // that long again, so only quick failures get a second chance.
            if RETRYABLE_STATUSES.contains(&code) && attempt < MAX_ATTEMPTS && quick {
                trace!("a quick HTTP {code} is worth another attempt");
                tokio::time::sleep(backoff_delay(limits, attempt, retry_after)).await;
                continue;
            }
            if RETRYABLE_STATUSES.contains(&code) && attempt < MAX_ATTEMPTS {
                trace!("HTTP {code} came after {}ms: not retried", waited.as_millis());
            }
            return Err(provider_err(redact(
                &http_message(status, &body, waited, quick),
                ctx.secret,
            )));
        }

        let event_stream = resp
            .headers()
            .get(CONTENT_TYPE)
            .and_then(|v| v.to_str().ok())
            .is_some_and(|ct| ct.contains("text/event-stream"));
        if event_stream || ctx.ndjson {
            let cut = pump_body(
                resp,
                ctx.ndjson,
                &mut on_frame,
                &mut out,
                limits,
                cancel,
                &ctx.host,
            )
            .await?;
            match cut {
                Some(CutShort::Stalled(reason)) => {
                    if out.text.is_empty() {
                        return Err(provider_err(reason));
                    }
                    out.truncated = true;
                }
                Some(CutShort::Stopped) => {
                    if out.text.is_empty() {
                        return Err(cancelled_error());
                    }
                    out.stopped = true;
                }
                None => {}
            }
        } else {
            // The server ignored `stream: true` (or we fell back to a plain JSON request).
            let body = read_json_body(resp, limits, cancel, started).await?;
            parse_json(&body, &mut out)?;
        }
        break;
    }

    out.render_native_tool_calls()?;
    let prompt_tokens = out
        .prompt_tokens
        .unwrap_or_else(|| estimate_tokens_from_turns(turns));
    let completion_tokens = out
        .completion_tokens
        .unwrap_or_else(|| estimate_tokens(&out.text));
    Ok(InferenceOutput {
        content: out.text,
        prompt_tokens,
        completion_tokens,
        transport_used: ctx.transport.to_string(),
        truncated: out.truncated,
        stopped: out.stopped,
        first_token_ms: out.first_token_ms.unwrap_or(0),
    })
}

/// What a protocol adapter says after reading one frame.
pub(crate) enum Flow {
    /// The answer is still being written.
    More,
    /// The answer is complete; a few trailing frames (usage, terminator) may still arrive.
    Draining,
    /// Nothing more to read.
    Finished,
}

/// Why a reply ended before the model was done.
enum CutShort {
    /// The server went silent or a limit was reached; the text explains which.
    Stalled(String),
    /// The user pressed Stop.
    Stopped,
}

enum Frame<'a> {
    Skip,
    Done,
    Data(&'a str),
}

fn frame_payload<'a>(line: &'a str, ndjson: bool) -> Frame<'a> {
    let line = line.trim();
    if ndjson {
        return if line.is_empty() {
            Frame::Skip
        } else {
            Frame::Data(line)
        };
    }
    match line.strip_prefix("data:") {
        Some(rest) => {
            let data = rest.trim_start();
            if data.is_empty() {
                Frame::Skip
            } else if data == "[DONE]" {
                Frame::Done
            } else {
                Frame::Data(data)
            }
        }
        // `event:`, `id:`, `retry:` and comment lines carry no model output.
        None => Frame::Skip,
    }
}

/// True for a frame that only keeps the connection warm while the model is queued or
/// thinking: an object with nothing in it, or a bare ping. Such a frame is not progress and
/// must not push the idle limit back.
fn is_heartbeat(payload: &str) -> bool {
    let Some(Value::Object(fields)) = parse_frame_json(payload) else {
        return false;
    };
    fields.iter().all(|(key, value)| match value {
        Value::Null => true,
        Value::String(text) => text.is_empty() || (matches!(key.as_str(), "type" | "event") && text == "ping"),
        Value::Array(items) => items.is_empty(),
        Value::Object(inner) => inner.is_empty(),
        _ => false,
    })
}

/// Reads a reply body frame by frame until the model finishes, the user stops the turn or a
/// limit is hit. Returns the reason the reply was cut short, when it was.
#[allow(clippy::too_many_arguments)]
async fn pump_body(
    resp: Response,
    ndjson: bool,
    on_frame: &mut impl FnMut(&str, &mut StreamedText<'_>) -> NubiResult<Flow>,
    out: &mut StreamedText<'_>,
    limits: TurnLimits,
    cancel: &CancelToken,
    host: &str,
) -> NubiResult<Option<CutShort>> {
    let mut stream = resp.bytes_stream();
    let mut pending: Vec<u8> = Vec::new();
    let mut last_progress = Instant::now();
    let mut draining_since: Option<Instant> = None;
    let mut finished = false;
    let mut eof = false;
    let mut cut = None;

    while !finished {
        if cancel.is_cancelled() {
            cut = Some(CutShort::Stopped);
            break;
        }
        if out.started.elapsed() >= limits.total_timeout {
            cut = Some(CutShort::Stalled(total_limit_message(
                host,
                limits.total_timeout,
            )));
            break;
        }
        // Silence is measured by the clock, not by how often the poll wakes up, so a steady
        // drip of keep-alive frames cannot stretch the wait. Once the answer is complete only
        // bookkeeping can follow, so that silence has a much shorter grace.
        let idle_since = draining_since.unwrap_or(last_progress);
        let idle_limit = if draining_since.is_some() { DRAIN_GRACE } else { limits.idle_timeout };
        if idle_since.elapsed() >= idle_limit {
            if draining_since.is_some() {
                finished = true;
            } else {
                cut = Some(CutShort::Stalled(stall_message(host, limits.idle_timeout, out)));
            }
            break;
        }
        match tokio::time::timeout(POLL_TICK, stream.next()).await {
            Err(_) => {}
            Ok(None) => {
                eof = true;
                break;
            }
            Ok(Some(Err(e))) => {
                if out.text.is_empty() {
                    return Err(provider_err(transport_message(&e, host, None)));
                }
                cut = Some(CutShort::Stalled(format!(
                    "The connection to {host} dropped mid-reply: {e}"
                )));
                break;
            }
            Ok(Some(Ok(chunk))) => {
                pending.extend_from_slice(&chunk);
                if pending.len() > MAX_FRAME_BYTES {
                    return Err(provider_err(format!(
                        "{host} sent a single frame larger than {} MB, which Nubi refuses to buffer.",
                        MAX_FRAME_BYTES / (1024 * 1024)
                    )));
                }
                while let Some(pos) = pending.iter().position(|&b| b == b'\n') {
                    let line = String::from_utf8_lossy(&pending[..pos])
                        .trim_end_matches('\r')
                        .to_string();
                    pending.drain(..=pos);
                    if tracing() {
                        eprintln!(
                            "[nubi-wire] +{}ms {}",
                            out.started.elapsed().as_millis(),
                            char_prefix(&line, MAX_TRACE_CHARS)
                        );
                    }
                    match frame_payload(&line, ndjson) {
                        Frame::Skip => continue,
                        Frame::Done => {
                            finished = true;
                            break;
                        }
                        Frame::Data(payload) => {
                            // Only real model output proves the provider is still working.
                            if !is_heartbeat(payload) {
                                last_progress = Instant::now();
                            }
                            match on_frame(payload, out)? {
                                Flow::Finished => {
                                    finished = true;
                                    break;
                                }
                                Flow::Draining => {
                                    draining_since.get_or_insert_with(Instant::now);
                                }
                                Flow::More => {}
                            }
                        }
                    }
                }
            }
        }
    }

    // A final frame may arrive without a trailing newline just before the connection closes.
    if eof && !finished && !pending.is_empty() {
        let line = String::from_utf8_lossy(&pending)
            .trim_end_matches('\r')
            .to_string();
        if let Frame::Data(payload) = frame_payload(&line, ndjson) {
            on_frame(payload, out)?;
        }
    }
    Ok(cut)
}

fn total_limit_message(host: &str, total: Duration) -> String {
    format!(
        "Gave up waiting for {host} after {}s (turn time limit). Try a faster model.",
        whole_secs(total)
    )
}

/// A duration for people to read: never "0s" for a wait that did happen.
fn whole_secs(duration: Duration) -> u64 {
    u64::try_from((duration.as_millis() + 500) / 1000).unwrap_or(u64::MAX)
}

fn stall_message(host: &str, idle: Duration, out: &StreamedText<'_>) -> String {
    let secs = whole_secs(idle);
    if out.text.is_empty() {
        format!("No reply arrived from {host} for {secs}s, so Nubi stopped waiting. {STALL_HINT}")
    } else {
        format!(
            "The reply from {host} went silent for {secs}s after {} characters and was saved unfinished.",
            out.text.chars().count()
        )
    }
}

/// The server took the request but not even its response headers showed up in time.
pub(crate) fn silent_start_message(ctx: &WireContext<'_>, idle: Duration) -> String {
    let secs = whole_secs(idle);
    match ctx.local_hint {
        // A local runtime holds the reply while it loads the model into memory.
        Some(hint) => format!(
            "{} accepted the request but sent nothing back for {secs}s. The model is probably \
             still loading: the first request after a restart can take a while. {hint}",
            ctx.host
        ),
        None => format!(
            "{} accepted the request but sent nothing back for {secs}s, so Nubi stopped waiting. \
             The model may be queued, overloaded or still warming up on the provider's side. \
             Try another model from this provider, or raise its idle timeout if you know it is \
             just slow to start.",
            ctx.host
        ),
    }
}

/// Runs `step` to completion while the turn is still allowed to continue, waking up regularly
/// so a Stop press and the turn's total time limit apply to it as well. `Ok(None)` means the
/// user stopped the turn; `Err` carries the reason the turn ran out of time.
async fn guarded<T>(
    step: impl Future<Output = T>,
    cancel: &CancelToken,
    limits: TurnLimits,
    started: Instant,
    host: &str,
) -> Result<Option<T>, String> {
    tokio::pin!(step);
    loop {
        if cancel.is_cancelled() {
            return Ok(None);
        }
        if started.elapsed() >= limits.total_timeout {
            return Err(total_limit_message(host, limits.total_timeout));
        }
        if let Ok(value) = tokio::time::timeout(POLL_TICK, step.as_mut()).await {
            return Ok(Some(value));
        }
    }
}

async fn read_json_body(
    resp: Response,
    limits: TurnLimits,
    cancel: &CancelToken,
    started: Instant,
) -> NubiResult<Value> {
    let host = resp.url().host_str().unwrap_or("the provider").to_string();
    let bytes = match tokio::time::timeout(
        limits.idle_timeout,
        guarded(resp.bytes(), cancel, limits, started, &host),
    )
    .await
    {
        Err(_elapsed) => {
            return Err(provider_err(format!(
                "No reply arrived from {host} for {}s, so Nubi stopped waiting. {STALL_HINT}",
                whole_secs(limits.idle_timeout)
            )))
        }
        Ok(Err(reason)) => return Err(provider_err(reason)),
        Ok(Ok(None)) => return Err(cancelled_error()),
        Ok(Ok(Some(Err(e)))) => return Err(provider_err(transport_message(&e, &host, None))),
        Ok(Ok(Some(Ok(bytes)))) => bytes,
    };
    check(cancel)?;
    if bytes.len() > MAX_JSON_BODY_BYTES {
        return Err(provider_err("The provider's reply was too large to read."));
    }
    serde_json::from_slice(&bytes).map_err(|_| {
        provider_err(format!(
            "{host} answered with something Nubi could not read as JSON. Check the base URL and model name."
        ))
    })
}

fn backoff_delay(limits: TurnLimits, attempt: usize, retry_after: Option<Duration>) -> Duration {
    let exponential = limits
        .retry_base_delay
        .saturating_mul(2u32.pow(attempt.saturating_sub(1) as u32));
    retry_after
        .map(|ra| ra.min(MAX_RETRY_AFTER).max(exponential))
        .unwrap_or(exponential)
        .min(MAX_BACKOFF)
}

fn retry_after(resp: &Response) -> Option<Duration> {
    resp.headers()
        .get(RETRY_AFTER)?
        .to_str()
        .ok()?
        .trim()
        .parse::<u64>()
        .ok()
        .map(Duration::from_secs)
}

// --- Error shaping ---------------------------------------------------------

pub(crate) fn transport_message(
    err: &reqwest::Error,
    host: &str,
    local_hint: Option<&str>,
) -> String {
    if err.is_timeout() {
        format!("The connection to {host} timed out before the model answered.")
    } else if err.is_connect() {
        match local_hint {
            Some(hint) => format!("Nothing is listening at {host}. {hint}"),
            None => format!(
                "Could not connect to {host}. Check the address, your internet connection, VPN or proxy."
            ),
        }
    } else {
        format!("Network problem while talking to {host}: {err}")
    }
}

pub(crate) fn is_billing_error_body(status: StatusCode, body: &str) -> bool {
    if status.as_u16() == 402 {
        return true;
    }
    let lower = body.to_lowercase();
    [
        "payment required",
        "insufficient credits",
        "insufficient_quota",
        "exceeded your current quota",
        "credit balance",
        "add credits",
        "billing",
        "spend limit",
        "requires credits",
        "no credits",
    ]
    .iter()
    .any(|needle| lower.contains(needle))
}

pub(crate) fn is_blocked_model_body(status: StatusCode, body: &str) -> bool {
    if status.as_u16() == 403 {
        return true;
    }
    let lower = body.to_lowercase();
    [
        "model is not available",
        "model not allowed",
        "not allowed to use this model",
        "model_not_found",
        "does not exist",
        "access denied",
        "not authorized for model",
        "policy violation",
        "region not supported",
        "decommissioned",
        "deprecated",
        "not enabled for your",
        "model is blocked",
    ]
    .iter()
    .any(|needle| lower.contains(needle))
}

/// Explains a failed HTTP status. `quick` tells whether it came back fast: a gateway timeout
/// after a long silence means the model itself never answered, not a momentary hiccup.
fn http_message(status: StatusCode, body: &str, waited: Duration, quick: bool) -> String {
    let extracted = extract_error_detail(body);
    let detail = char_prefix(&extracted, MAX_ERROR_DETAIL_CHARS);
    let hint = if is_billing_error_body(status, body) {
        "Payment or credits required for this provider/model (HTTP 402). Pick a free or available model in AI Providers, or add credits on your provider account. Nubi stopped immediately with no automatic retries or model switches."
    } else if status.as_u16() == 403 || is_blocked_model_body(status, body) {
        "This model or endpoint is blocked for your API key/plan/region (HTTP 403). Choose an allowed model in AI Providers or check your account permissions. Nubi stopped immediately with no automatic retries."
    } else {
        match status.as_u16() {
            401 => "Check the API key saved for this provider.",
            404 => "Check the base URL and the model name.",
            408 => "The provider took too long to answer. Try again.",
            413 => "The conversation is too long for this model. Start a new conversation or pick a model with a larger context window.",
            429 => "Rate limit or quota reached. Wait a moment, or check your plan and credits.",
            502..=504 if !quick => {
                "The model did not answer in time on the provider's side. Pick another model from this provider, or try again later."
            }
            500..=599 => "The provider is having trouble right now. Try again in a moment.",
            _ => "Check the model name and this provider's settings.",
        }
    };
    let secs = whole_secs(waited);
    let after = if secs >= 5 {
        format!(" after {secs}s")
    } else {
        String::new()
    };
    if detail.is_empty() {
        format!("The provider answered HTTP {status}{after}. {hint}")
    } else {
        format!("The provider answered HTTP {status}{after}: {detail} — {hint}")
    }
}

/// Pulls the human-readable message out of the many error shapes providers use.
fn extract_error_detail(body: &str) -> String {
    let body = body.trim();
    if let Ok(value) = serde_json::from_str::<Value>(body) {
        for pointer in [
            "/error/message",
            "/message",
            "/error",
            "/detail",
            "/title",
            "/msg",
        ] {
            if let Some(found) = value.pointer(pointer) {
                let text = describe_json_value(found);
                if !text.is_empty() && text != "null" {
                    return text;
                }
            }
        }
        return String::new();
    }
    body.to_string()
}

pub(crate) fn describe_json_value(value: &Value) -> String {
    match value {
        Value::String(text) => text.clone(),
        Value::Array(items) => items
            .iter()
            .map(|item| match item {
                Value::String(text) => text.clone(),
                other => other
                    .get("msg")
                    .or_else(|| other.get("message"))
                    .and_then(Value::as_str)
                    .unwrap_or_default()
                    .to_string(),
            })
            .filter(|text| !text.is_empty())
            .collect::<Vec<_>>()
            .join("; "),
        Value::Object(_) => value
            .get("message")
            .or_else(|| value.get("detail"))
            .or_else(|| value.get("msg"))
            .and_then(Value::as_str)
            .map(ToString::to_string)
            .unwrap_or_else(|| value.to_string()),
        other => other.to_string(),
    }
}

/// Removes a credential from text before it can reach the UI or the chat log.
pub(crate) fn redact(text: &str, secret: Option<&str>) -> String {
    match secret {
        Some(secret) if !secret.is_empty() => text.replace(secret, "[hidden key]"),
        _ => text.to_string(),
    }
}

// --- Small helpers shared by the protocol adapters -------------------------

/// Longest start of `text` that is at most `max` bytes long and ends on a character boundary.
pub(crate) fn char_prefix(text: &str, max: usize) -> &str {
    let mut end = max.min(text.len());
    while !text.is_char_boundary(end) {
        end -= 1;
    }
    &text[..end]
}

pub(crate) fn lenient_i64(value: Option<&Value>) -> Option<i64> {
    match value {
        Some(Value::Number(number)) => number.as_i64(),
        Some(Value::String(text)) => text.trim().parse().ok(),
        _ => None,
    }
}

pub(crate) fn parse_frame_json(payload: &str) -> Option<Value> {
    serde_json::from_str(payload).ok()
}

/// Copies token counts out of a usage object without overwriting a value an earlier frame
/// already provided. An empty `usage_path` reads the counts from the frame itself.
pub(crate) fn read_usage(
    source: &Value,
    usage_path: &str,
    prompt_key: &str,
    completion_key: &str,
    out: &mut StreamedText<'_>,
) {
    let Some(usage) = source.pointer(usage_path).filter(|u| u.is_object()) else {
        return;
    };
    out.prompt_tokens = lenient_i64(usage.get(prompt_key)).or(out.prompt_tokens);
    out.completion_tokens = lenient_i64(usage.get(completion_key)).or(out.completion_tokens);
}

/// Appends `content` to `out`, whether the provider sent a string or an array of text parts.
pub(crate) fn push_text_parts(out: &mut StreamedText<'_>, content: &Value) -> bool {
    match content {
        Value::String(text) => out.push(text),
        Value::Array(parts) => {
            let mut alive = true;
            for text in parts
                .iter()
                .filter_map(|part| part.get("text").and_then(Value::as_str))
            {
                alive &= out.push(text);
            }
            alive
        }
        _ => !out.truncated,
    }
}
