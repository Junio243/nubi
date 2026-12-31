// Copyright 2026 Nubi Contributors
// SPDX-License-Identifier: Apache-2.0

//! Protocol adapters. Each one knows its request shape and how to read its frames;
//! the retry, streaming and timeout policy they share lives in `stream`.

use super::stream::{
    char_prefix, describe_json_value, lenient_i64, parse_frame_json, push_text_parts, read_usage,
    run_wire, Flow, StreamedText, WireContext,
};
use super::{
    host_label, http_client, local_hint, provider_err, ChatTurn, CancelToken, DeltaSink,
    InferenceOutput, TurnLimits, HINT_OLLAMA,
};
use crate::models::NubiResult;
use reqwest::header::ACCEPT;
use serde_json::{json, Value};

const OPENAI_TRANSPORT: &str = "openai-compatible-http";
const ANTHROPIC_TRANSPORT: &str = "anthropic-http";
const GEMINI_TRANSPORT: &str = "gemini-http";
const OLLAMA_TRANSPORT: &str = "ollama-http";

/// Roles every chat API understands; anything unusual (including orphan `tool` turns, which
/// would need a `tool_call_id` OpenAI rejects without) is read as coming from the user.
fn wire_role(role: &str) -> &str {
    match role {
        "system" | "assistant" => role,
        _ => "user",
    }
}

/// Appends the text at `text_path` when the frame carries any, and says how to go on.
fn text_frame(
    out: &mut StreamedText<'_>,
    frame: &Value,
    text_path: &str,
    after: Flow,
) -> NubiResult<Flow> {
    match frame.pointer(text_path).filter(|t| t.is_string()) {
        Some(text) => Ok(if push_text_parts(out, text) { after } else { Flow::Finished }),
        None => Ok(Flow::More),
    }
}

// --- OpenAI-compatible (OpenAI, Grok, GitHub Models, LM Studio, NIM, vLLM, ...) ----

#[cfg(test)]
#[allow(clippy::too_many_arguments)]
pub(crate) async fn call_openai_compatible_api(
    base_url: &str,
    api_key: Option<&str>,
    model: &str,
    turns: &[ChatTurn],
    server_hint: Option<&'static str>,
    limits: TurnLimits,
    cancel: &CancelToken,
    on_delta: DeltaSink<'_>,
) -> NubiResult<InferenceOutput> {
    call_openai_compatible_api_with_tools(
        base_url, api_key, model, turns, server_hint, limits, cancel, None, on_delta,
    )
    .await
}

#[allow(clippy::too_many_arguments)]
pub(crate) async fn call_openai_compatible_api_with_tools(
    base_url: &str,
    api_key: Option<&str>,
    model: &str,
    turns: &[ChatTurn],
    server_hint: Option<&'static str>,
    limits: TurnLimits,
    cancel: &CancelToken,
    native_tools: Option<&[Value]>,
    on_delta: DeltaSink<'_>,
) -> NubiResult<InferenceOutput> {
    let base = base_url.trim_end_matches('/');
    let url = format!("{base}/chat/completions");
    let messages: Vec<Value> = turns
        .iter()
        .map(|t| json!({ "role": wire_role(&t.role), "content": t.content }))
        .collect();
    let client = http_client();

    let make_request = move |level: usize| {
        let mut payload = json!({ "model": model, "messages": messages });
        match level {
            0 => {
                payload["temperature"] = json!(0.3);
                payload["stream"] = json!(true);
                payload["stream_options"] = json!({ "include_usage": true });
            }
            1 => payload["stream"] = json!(true),
            _ => {}
        }
        if level < 2 {
            if let Some(tools) = native_tools {
                payload["tools"] = json!(tools);
                payload["parallel_tool_calls"] = json!(false);
            }
        }
        let accept = if level == 2 {
            "application/json"
        } else {
            "text/event-stream"
        };
        let mut request = client.post(&url).header(ACCEPT, accept).json(&payload);
        if let Some(key) = api_key {
            request = request.bearer_auth(key);
        }
        request
    };

    run_wire(
        WireContext {
            host: host_label(base),
            local_hint: local_hint(base, server_hint),
            ndjson: false,
            transport: OPENAI_TRANSPORT,
            secret: api_key,
        },
        make_request,
        openai_frame,
        openai_json,
        turns,
        limits,
        cancel,
        on_delta,
    )
    .await
}

fn openai_frame(payload: &str, out: &mut StreamedText<'_>) -> NubiResult<Flow> {
    let Some(frame) = parse_frame_json(payload) else {
        return Ok(Flow::More);
    };
    if let Some(err) = frame.get("error").filter(|e| !e.is_null()) {
        return Err(provider_err(format!(
            "The model stopped with an error: {}",
            describe_json_value(err)
        )));
    }
    read_usage(&frame, "/usage", "prompt_tokens", "completion_tokens", out);
    let Some(choice) = frame.pointer("/choices/0") else {
        return Ok(Flow::More);
    };
    let complete = choice
        .get("finish_reason")
        .and_then(Value::as_str)
        .is_some();
    if let Some(calls) = choice
        .pointer("/delta/tool_calls")
        .and_then(Value::as_array)
    {
        for call in calls {
            let index = call["index"].as_u64().unwrap_or(0) as usize;
            let name = call.pointer("/function/name").and_then(Value::as_str);
            let arguments = call
                .pointer("/function/arguments")
                .and_then(Value::as_str);
            out.add_native_tool_fragment(index, name, arguments)?;
        }
    }
    // The answer is complete on `finish_reason`; the usage summary follows in a trailing
    // chunk, so keep draining briefly instead of cutting the read there.
    if choice.pointer("/delta/content").is_some_and(|c| !c.is_null()) {
        return text_frame(
            out,
            choice,
            "/delta/content",
            if complete { Flow::Draining } else { Flow::More },
        );
    }
    if choice.pointer("/message/content").is_some_and(|c| !c.is_null()) {
        return text_frame(out, choice, "/message/content", Flow::Finished);
    }
    Ok(if complete { Flow::Draining } else { Flow::More })
}

fn openai_json(body: &Value, out: &mut StreamedText<'_>) -> NubiResult<()> {
    if let Some(err) = body.get("error").filter(|e| !e.is_null()) {
        return Err(provider_err(describe_json_value(err)));
    }
    read_usage(body, "/usage", "prompt_tokens", "completion_tokens", out);
    if let Some(calls) = body
        .pointer("/choices/0/message/tool_calls")
        .and_then(Value::as_array)
    {
        for (index, call) in calls.iter().enumerate() {
            let name = call.pointer("/function/name").and_then(Value::as_str);
            let args = call.pointer("/function/arguments");
            let arguments = match args {
                Some(Value::String(value)) => value.clone(),
                Some(value @ Value::Object(_)) => serde_json::to_string(value)?,
                _ => String::new(),
            };
            out.add_native_tool_fragment(index, name, Some(&arguments))?;
        }
    }
    if let Some(content) = body
        .pointer("/choices/0/message/content")
        .filter(|c| !c.is_null())
    {
        push_text_parts(out, content);
    }
    if out.text.is_empty() {
        if let Some(reason) = body
            .pointer("/choices/0/message/refusal")
            .and_then(Value::as_str)
        {
            return Err(provider_err(format!(
                "The model declined to answer: {reason}"
            )));
        }
    }
    Ok(())
}

// --- Anthropic Messages API --------------------------------------------------

#[cfg(test)]
#[allow(clippy::too_many_arguments)]
pub(crate) async fn call_anthropic_messages_api(
    base_url: &str,
    api_key: &str,
    model: &str,
    turns: &[ChatTurn],
    limits: TurnLimits,
    cancel: &CancelToken,
    on_delta: DeltaSink<'_>,
) -> NubiResult<InferenceOutput> {
    call_anthropic_messages_api_with_tools(
        base_url, api_key, model, turns, limits, cancel, None, on_delta,
    )
    .await
}

fn to_anthropic_tools(native_tools: &[Value]) -> Vec<Value> {
    native_tools
        .iter()
        .filter_map(|t| {
            let f = t.get("function")?;
            let name = f.get("name")?.as_str()?;
            let description = f.get("description").and_then(Value::as_str).unwrap_or("");
            let input_schema = f
                .get("parameters")
                .cloned()
                .unwrap_or_else(|| json!({"type":"object","properties":{}}));
            Some(json!({
                "name": name,
                "description": description,
                "input_schema": input_schema
            }))
        })
        .collect()
}

fn strip_additional_properties(value: &Value) -> Value {
    match value {
        Value::Object(map) => {
            let mut out = serde_json::Map::new();
            for (k, v) in map {
                if k == "additionalProperties" {
                    continue;
                }
                out.insert(k.clone(), strip_additional_properties(v));
            }
            Value::Object(out)
        }
        Value::Array(arr) => Value::Array(arr.iter().map(strip_additional_properties).collect()),
        other => other.clone(),
    }
}

fn to_gemini_tools(native_tools: &[Value]) -> Vec<Value> {
    let decls: Vec<Value> = native_tools
        .iter()
        .filter_map(|t| {
            let f = t.get("function")?;
            let name = f.get("name")?.as_str()?;
            let description = f.get("description").and_then(Value::as_str).unwrap_or("");
            let params = f
                .get("parameters")
                .map(strip_additional_properties)
                .unwrap_or_else(|| json!({"type":"object","properties":{}}));
            Some(json!({
                "name": name,
                "description": description,
                "parameters": params
            }))
        })
        .collect();
    if decls.is_empty() {
        Vec::new()
    } else {
        vec![json!({ "functionDeclarations": decls })]
    }
}

#[allow(clippy::too_many_arguments)]
pub(crate) async fn call_anthropic_messages_api_with_tools(
    base_url: &str,
    api_key: &str,
    model: &str,
    turns: &[ChatTurn],
    limits: TurnLimits,
    cancel: &CancelToken,
    native_tools: Option<&[Value]>,
    on_delta: DeltaSink<'_>,
) -> NubiResult<InferenceOutput> {
    let base = base_url.trim_end_matches('/');
    let url = format!("{base}/messages");
    let system_prompt: Vec<String> = turns
        .iter()
        .filter(|t| t.role == "system")
        .map(|t| t.content.clone())
        .collect();
    let messages: Vec<Value> = strict_alternating(turns)
        .iter()
        .map(|t| json!({ "role": t.role, "content": t.content }))
        .collect();
    let anthropic_tools = native_tools.map(to_anthropic_tools);
    let client = http_client();

    let make_request = move |level: usize| {
        let mut payload = json!({
            "model": model,
            "max_tokens": 4096,
            "system": system_prompt,
            "messages": messages
        });
        if level < 2 {
            payload["stream"] = json!(true);
        }
        if let Some(tools) = anthropic_tools.as_ref().filter(|t| !t.is_empty()) {
            payload["tools"] = json!(tools);
        }
        let accept = if level == 2 {
            "application/json"
        } else {
            "text/event-stream"
        };
        client
            .post(&url)
            .header("x-api-key", api_key)
            .header("anthropic-version", "2023-06-01")
            .header(ACCEPT, accept)
            .json(&payload)
    };

    let mut tool_idx = 0usize;
    let mut active_tool_blocks = std::collections::HashMap::<usize, usize>::new();
    let mut saw_tool_call = false;
    run_wire(
        WireContext {
            host: host_label(base),
            local_hint: local_hint(base, None),
            ndjson: false,
            transport: ANTHROPIC_TRANSPORT,
            secret: Some(api_key),
        },
        make_request,
        |payload, out| {
            anthropic_frame_with_tools(payload, out, &mut tool_idx, &mut active_tool_blocks, &mut saw_tool_call)
        },
        anthropic_json,
        turns,
        limits,
        cancel,
        on_delta,
    )
    .await
}

/// Collapses consecutive same-role turns and guarantees the transcript opens with a `user`
/// turn, as the strict Anthropic and Gemini role rules require.
pub(crate) fn strict_alternating(turns: &[ChatTurn]) -> Vec<ChatTurn> {
    let mut out: Vec<ChatTurn> = Vec::new();
    for turn in turns {
        if turn.role == "system" {
            continue;
        }
        let role = if turn.role == "assistant" {
            "assistant"
        } else {
            "user"
        };
        let content = turn.content.trim();
        if content.is_empty() {
            continue;
        }
        match out.last_mut() {
            Some(last) if last.role == role => {
                last.content.push_str("\n\n");
                last.content.push_str(content);
            }
            _ => out.push(ChatTurn {
                role: role.to_string(),
                content: content.to_string(),
            }),
        }
    }
    if out.first().map(|t| t.role.as_str()) == Some("assistant") {
        out.insert(
            0,
            ChatTurn {
                role: "user".into(),
                content: "(Continue the conversation.)".into(),
            },
        );
    }
    if out.is_empty() {
        out.push(ChatTurn {
            role: "user".into(),
            content: "(Say hello.)".into(),
        });
    }
    out
}

fn anthropic_frame_with_tools(
    payload: &str,
    out: &mut StreamedText<'_>,
    next_tool_idx: &mut usize,
    block_map: &mut std::collections::HashMap<usize, usize>,
    _saw_tool_call: &mut bool,
) -> NubiResult<Flow> {
    let Some(frame) = parse_frame_json(payload) else {
        return Ok(Flow::More);
    };
    match frame.get("type").and_then(Value::as_str) {
        Some("error") => Err(provider_err(format!(
            "The model stopped with an error: {}",
            describe_json_value(frame.get("error").unwrap_or(&frame))
        ))),
        Some("message_start") => {
            out.prompt_tokens = lenient_i64(frame.pointer("/message/usage/input_tokens"))
                .or(out.prompt_tokens);
            Ok(Flow::More)
        }
        Some("content_block_start") => {
            if frame.pointer("/content_block/type").and_then(Value::as_str) == Some("tool_use") {
                let block_idx = frame.get("index").and_then(Value::as_u64).unwrap_or(0) as usize;
                let assigned = *next_tool_idx;
                *next_tool_idx += 1;
                block_map.insert(block_idx, assigned);
                let name = frame.pointer("/content_block/name").and_then(Value::as_str);
                let input_seed = frame
                    .pointer("/content_block/input")
                    .filter(|v| v.as_object().is_some_and(|o| !o.is_empty()))
                    .map(|v| v.to_string());
                out.add_native_tool_fragment(assigned, name, input_seed.as_deref())?;
            }
            Ok(Flow::More)
        }
        Some("content_block_delta") => {
            match frame.pointer("/delta/type").and_then(Value::as_str) {
                Some("text_delta") => text_frame(out, &frame, "/delta/text", Flow::More),
                Some("input_json_delta") => {
                    let block_idx = frame.get("index").and_then(Value::as_u64).unwrap_or(0) as usize;
                    if let Some(&assigned) = block_map.get(&block_idx) {
                        let partial = frame.pointer("/delta/partial_json").and_then(Value::as_str);
                        out.add_native_tool_fragment(assigned, None, partial)?;
                    }
                    Ok(Flow::More)
                }
                _ => Ok(Flow::More),
            }
        }
        // `message_delta` carries the final usage; `message_stop` closes the stream right after.
        Some("message_delta") => {
            out.completion_tokens =
                lenient_i64(frame.pointer("/usage/output_tokens")).or(out.completion_tokens);
            Ok(Flow::Draining)
        }
        Some("message_stop") => Ok(Flow::Finished),
        _ => Ok(Flow::More),
    }
}

fn anthropic_json(body: &Value, out: &mut StreamedText<'_>) -> NubiResult<()> {
    if body.get("type").and_then(Value::as_str) == Some("error") {
        return Err(provider_err(format!(
            "The model stopped with an error: {}",
            describe_json_value(body.get("error").unwrap_or(body))
        )));
    }
    read_usage(body, "/usage", "input_tokens", "output_tokens", out);
    let mut tool_idx = 0usize;
    for block in body
        .get("content")
        .and_then(Value::as_array)
        .into_iter()
        .flatten()
    {
        match block.get("type").and_then(Value::as_str) {
            Some("text") => {
                if let Some(text) = block.get("text").and_then(Value::as_str) {
                    out.push(text);
                }
            }
            Some("tool_use") => {
                let name = block.get("name").and_then(Value::as_str);
                let args = block
                    .get("input")
                    .map(|v| serde_json::to_string(v).unwrap_or_else(|_| "{}".into()))
                    .unwrap_or_else(|| "{}".into());
                out.add_native_tool_fragment(tool_idx, name, Some(&args))?;
                tool_idx += 1;
            }
            _ => {}
        }
    }
    Ok(())
}

// --- Google Gemini generateContent ------------------------------------------

#[cfg(test)]
#[allow(clippy::too_many_arguments)]
pub(crate) async fn call_gemini_rest_api(
    base_url: &str,
    api_key: &str,
    model: &str,
    turns: &[ChatTurn],
    limits: TurnLimits,
    cancel: &CancelToken,
    on_delta: DeltaSink<'_>,
) -> NubiResult<InferenceOutput> {
    call_gemini_rest_api_with_tools(
        base_url, api_key, model, turns, limits, cancel, None, on_delta,
    )
    .await
}

#[allow(clippy::too_many_arguments)]
pub(crate) async fn call_gemini_rest_api_with_tools(
    base_url: &str,
    api_key: &str,
    model: &str,
    turns: &[ChatTurn],
    limits: TurnLimits,
    cancel: &CancelToken,
    native_tools: Option<&[Value]>,
    on_delta: DeltaSink<'_>,
) -> NubiResult<InferenceOutput> {
    let base = base_url.trim_end_matches('/');
    let system_prompt: String = turns
        .iter()
        .filter(|t| t.role == "system")
        .map(|t| t.content.as_str())
        .collect::<Vec<_>>()
        .join("\n\n");
    let contents: Vec<Value> = strict_alternating(turns)
        .iter()
        .map(|t| {
            json!({
                "role": if t.role == "assistant" { "model" } else { "user" },
                "parts": [{ "text": t.content }]
            })
        })
        .collect();
    let gemini_tools = native_tools.map(to_gemini_tools);
    let model_path = path_safe(model);
    let client = http_client();

    // The API key travels in a header, never in the URL where logs and proxies could keep it.
    let make_request = move |level: usize| {
        let url = if level < 2 {
            format!("{base}/models/{model_path}:streamGenerateContent?alt=sse")
        } else {
            format!("{base}/models/{model_path}:generateContent")
        };
        let mut payload = json!({ "contents": contents });
        if !system_prompt.is_empty() {
            payload["systemInstruction"] = json!({ "parts": [{ "text": system_prompt }] });
        }
        if let Some(tools) = gemini_tools.as_ref().filter(|t| !t.is_empty()) {
            payload["tools"] = json!(tools);
        }
        if level == 0 {
            payload["generationConfig"] = json!({ "temperature": 0.2 });
        }
        client
            .post(url)
            .header("x-goog-api-key", api_key)
            .json(&payload)
    };

    let mut fn_idx = 0usize;
    run_wire(
        WireContext {
            host: host_label(base),
            local_hint: local_hint(base, None),
            ndjson: false,
            transport: GEMINI_TRANSPORT,
            secret: Some(api_key),
        },
        make_request,
        |payload, out| gemini_frame_with_tools(payload, out, &mut fn_idx),
        gemini_json,
        turns,
        limits,
        cancel,
        on_delta,
    )
    .await
}

/// Percent-encodes a model id so it is always a single safe URL path segment.
fn path_safe(model: &str) -> String {
    let mut out = String::with_capacity(model.len());
    for byte in model.trim_start_matches("models/").bytes() {
        match byte {
            b'A'..=b'Z' | b'a'..=b'z' | b'0'..=b'9' | b'-' | b'_' | b'~' | b'.' => {
                out.push(byte as char)
            }
            _ => out.push_str(&format!("%{byte:02X}")),
        }
    }
    out
}

/// The model's answer, without its reasoning ("thought") scratchpad parts.
fn visible_parts(candidate: Option<&Value>) -> impl Iterator<Item = &str> {
    candidate
        .and_then(|c| c.pointer("/content/parts"))
        .and_then(Value::as_array)
        .into_iter()
        .flatten()
        .filter(|part| part.get("thought").and_then(Value::as_bool) != Some(true))
        .filter_map(|part| part.get("text").and_then(Value::as_str))
}

fn push_gemini_function_calls(
    candidate: Option<&Value>,
    out: &mut StreamedText<'_>,
    fn_idx: &mut usize,
) -> NubiResult<()> {
    for part in candidate
        .and_then(|c| c.pointer("/content/parts"))
        .and_then(Value::as_array)
        .into_iter()
        .flatten()
    {
        if let Some(fc) = part.get("functionCall") {
            let name = fc.get("name").and_then(Value::as_str);
            let args = fc
                .get("args")
                .map(|v| serde_json::to_string(v).unwrap_or_else(|_| "{}".into()))
                .unwrap_or_else(|| "{}".into());
            out.add_native_tool_fragment(*fn_idx, name, Some(&args))?;
            *fn_idx += 1;
        }
    }
    Ok(())
}

fn gemini_frame_with_tools(
    payload: &str,
    out: &mut StreamedText<'_>,
    fn_idx: &mut usize,
) -> NubiResult<Flow> {
    let Some(frame) = parse_frame_json(payload) else {
        return Ok(Flow::More);
    };
    gemini_check(&frame)?;
    read_usage(
        &frame,
        "/usageMetadata",
        "promptTokenCount",
        "candidatesTokenCount",
        out,
    );
    let candidate = frame.pointer("/candidates/0");
    let complete = candidate
        .and_then(|c| c.get("finishReason"))
        .and_then(Value::as_str)
        .is_some();
    push_gemini_function_calls(candidate, out, fn_idx)?;
    let mut alive = true;
    for text in visible_parts(candidate) {
        alive &= out.push(text);
    }
    Ok(if !alive || complete { Flow::Finished } else { Flow::More })
}

fn gemini_json(body: &Value, out: &mut StreamedText<'_>) -> NubiResult<()> {
    gemini_check(body)?;
    read_usage(
        body,
        "/usageMetadata",
        "promptTokenCount",
        "candidatesTokenCount",
        out,
    );
    let candidate = body.pointer("/candidates/0");
    let mut fn_idx = 0usize;
    push_gemini_function_calls(candidate, out, &mut fn_idx)?;
    for text in visible_parts(candidate) {
        out.push(text);
    }
    Ok(())
}

fn gemini_check(frame: &Value) -> NubiResult<()> {
    if let Some(err) = frame.get("error").filter(|e| !e.is_null()) {
        return Err(provider_err(format!(
            "The model stopped with an error: {}",
            describe_json_value(err)
        )));
    }
    if let Some(reason) = frame
        .pointer("/promptFeedback/blockReason")
        .and_then(Value::as_str)
    {
        return Err(provider_err(format!(
            "Gemini blocked the prompt ({reason}). Rephrase the message and try again."
        )));
    }
    Ok(())
}

// --- Ollama native /api/chat (newline-delimited JSON) ------------------------

#[cfg(test)]
pub(crate) async fn call_ollama_api(
    base_url: &str,
    model: &str,
    turns: &[ChatTurn],
    limits: TurnLimits,
    cancel: &CancelToken,
    on_delta: DeltaSink<'_>,
) -> NubiResult<InferenceOutput> {
    call_ollama_api_with_tools(base_url, model, turns, limits, cancel, None, on_delta).await
}

pub(crate) async fn call_ollama_api_with_tools(
    base_url: &str,
    model: &str,
    turns: &[ChatTurn],
    limits: TurnLimits,
    cancel: &CancelToken,
    native_tools: Option<&[Value]>,
    on_delta: DeltaSink<'_>,
) -> NubiResult<InferenceOutput> {
    let base = base_url.trim_end_matches('/');
    let url = format!("{base}/api/chat");
    let messages: Vec<Value> = turns
        .iter()
        .map(|t| json!({ "role": wire_role(&t.role), "content": t.content }))
        .collect();
    let client = http_client();
    let tools = native_tools.map(|tools| tools.to_vec());

    let make_request = move |level: usize| {
        let mut payload = json!({
            "model": model,
            "messages": messages,
            "stream": level < 2
        });
        if level < 2 {
            if let Some(tools) = &tools {
                payload["tools"] = json!(tools);
            }
        }
        client.post(&url).json(&payload)
    };

    run_wire(
        WireContext {
            host: host_label(base),
            local_hint: local_hint(base, Some(HINT_OLLAMA)),
            ndjson: true,
            transport: OLLAMA_TRANSPORT,
            secret: None,
        },
        make_request,
        ollama_frame,
        ollama_json,
        turns,
        limits,
        cancel,
        on_delta,
    )
    .await
}

fn ollama_frame(payload: &str, out: &mut StreamedText<'_>) -> NubiResult<Flow> {
    let Some(frame) = parse_frame_json(payload) else {
        return Ok(Flow::More);
    };
    if let Some(err) = frame.get("error").and_then(Value::as_str) {
        return Err(provider_err(ollama_error_hint(err)));
    }
    let done = frame.get("done").and_then(Value::as_bool) == Some(true);
    if done {
        read_usage(&frame, "", "prompt_eval_count", "eval_count", out);
    }
    if let Some(calls) = frame
        .pointer("/message/tool_calls")
        .and_then(Value::as_array)
    {
        for (index, call) in calls.iter().enumerate() {
            let name = call.pointer("/function/name").and_then(Value::as_str);
            let args = call.pointer("/function/arguments");
            let arguments = match args {
                Some(Value::String(value)) => value.clone(),
                Some(value) => serde_json::to_string(value)?,
                None => String::new(),
            };
            out.add_native_tool_fragment(index, name, Some(&arguments))?;
        }
    }
    let flow = text_frame(
        out,
        &frame,
        "/message/content",
        if done { Flow::Finished } else { Flow::More },
    )?;
    Ok(if done { Flow::Finished } else { flow })
}

fn ollama_json(body: &Value, out: &mut StreamedText<'_>) -> NubiResult<()> {
    if let Some(err) = body.get("error").and_then(Value::as_str) {
        return Err(provider_err(ollama_error_hint(err)));
    }
    read_usage(body, "", "prompt_eval_count", "eval_count", out);
    if let Some(calls) = body
        .pointer("/message/tool_calls")
        .and_then(Value::as_array)
    {
        for (index, call) in calls.iter().enumerate() {
            let name = call.pointer("/function/name").and_then(Value::as_str);
            let args = call.pointer("/function/arguments");
            let arguments = match args {
                Some(Value::String(value)) => value.clone(),
                Some(value) => serde_json::to_string(value)?,
                None => String::new(),
            };
            out.add_native_tool_fragment(index, name, Some(&arguments))?;
        }
    }
    if let Some(text) = body.pointer("/message/content").and_then(Value::as_str) {
        out.push(text);
    }
    Ok(())
}

fn ollama_error_hint(err: &str) -> String {
    if err.contains("not found") && err.contains("model") {
        format!(
            "{err}. Pick one of the installed models in the agent's settings, or run `ollama pull <model>`."
        )
    } else {
        char_prefix(err, 320).to_string()
    }
}
