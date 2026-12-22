// Copyright 2026 Nubi Contributors
// SPDX-License-Identifier: Apache-2.0

use crate::models::{McpServerConfig, NubiError, NubiResult};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::path::Path;
use std::process::Stdio;
use std::time::Duration;
use tokio::io::{AsyncBufReadExt, AsyncWriteExt, BufReader};
use tokio::process::Command;
use tokio::time::timeout;

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DiscoveredMcpTool {
    pub name: String,
    pub description: String,
    pub input_schema: Value,
}

/// True when the CLI resolved to a Windows script shim rather than a native executable.
pub(crate) fn is_script_shim(binary: &str) -> bool {
    let lower = binary.to_ascii_lowercase();
    lower.ends_with(".cmd") || lower.ends_with(".bat")
}

/// Builds a spawned-process command for a provider CLI or MCP server.
/// On Windows, npm-style `.cmd`/`.bat` shims cannot be executed directly, so they are routed
/// through `cmd.exe`. Every child is tied to its parent: it is killed if dropped or cancelled.
pub(crate) fn cli_command<I, S>(binary: &str, args: I) -> NubiResult<Command>
where
    I: IntoIterator<Item = S>,
    S: AsRef<str>,
{
    let args: Vec<String> = args.into_iter().map(|a| a.as_ref().to_string()).collect();
    #[cfg(target_os = "windows")]
    if is_script_shim(binary)
        && args.iter().any(|a| a.contains('\r') || a.contains('\n'))
    {
        return Err(NubiError::Security(
            "Refused Windows script shim argument containing control newlines".into(),
        ));
    }
    #[allow(unused_mut)]
    let mut cmd = match windows_shim_command(binary, &args) {
        Some(cmd) => cmd,
        None => {
            let mut cmd = Command::new(binary);
            cmd.args(&args);
            cmd
        }
    };
    cmd.kill_on_drop(true);
    #[cfg(target_os = "windows")]
    cmd.creation_flags(0x08000000); // CREATE_NO_WINDOW
    Ok(cmd)
}

#[cfg(not(target_os = "windows"))]
fn windows_shim_command(_binary: &str, _args: &[String]) -> Option<Command> {
    None
}

#[cfg(target_os = "windows")]
fn windows_shim_command(binary: &str, args: &[String]) -> Option<Command> {
    if !is_script_shim(binary) {
        return None;
    }

    // Inline form: nothing on the line needs quoting, so `/S` hands `cmd.exe` the line verbatim.
    if !binary.is_empty()
        && !binary.chars().any(|c| c.is_whitespace() || c == '"')
        && args.iter().all(|a| is_plain_token(a))
    {
        let mut cmd = Command::new("cmd.exe");
        cmd.args(["/D", "/V:OFF", "/S", "/C"])
            .arg(format!("{} {}", binary, args.join(" ")));
        return Some(cmd);
    }

    // Wrapper form: a self-deleting batch file owns the quoting (for paths containing spaces).
    let binary = short_path(binary)?;
    let dir = std::env::temp_dir().join(format!("nubi-shim-{}", uuid::Uuid::new_v4().simple()));
    std::fs::create_dir_all(&dir).ok()?;
    let script = dir.join("run.cmd");
    let needs_utf8 = if binary.is_ascii() {
        false
    } else {
        // cmd.exe decodes batch files with the console code page; switch it to UTF-8 first.
        true
    };
    let quoted_args: Vec<String> = args
        .iter()
        .map(|a| format!("\"{}\"", a.replace('"', "\\\"")))
        .collect();
    let body = format!(
        "{}@\"{}\" {}\r\n(goto) 2>nul & del \"%~f0\" & rd \"%~dp0.\"\r\n",
        if needs_utf8 { "@chcp 65001 >nul\r\n" } else { "" },
        binary,
        quoted_args.join(" ")
    );
    std::fs::write(&script, body).ok()?;
    let mut cmd = Command::new("cmd.exe");
    cmd.args(["/D", "/V:OFF", "/C"]).arg(script);
    Some(cmd)
}

/// True for tokens that survive `cmd.exe` parsing untouched.
#[cfg(target_os = "windows")]
fn is_plain_token(token: &str) -> bool {
    !token.is_empty()
        && token
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b"-_.:=/@+,".contains(&b))
}

/// ASCII 8.3 form of a path, so batch files never depend on the console code page.
#[cfg(target_os = "windows")]
fn short_path(path: &str) -> Option<String> {
    use std::os::windows::ffi::OsStrExt;
    #[link(name = "kernel32")]
    extern "system" {
        fn GetShortPathNameW(long_path: *const u16, short_path: *mut u16, buffer: u32) -> u32;
    }
    let wide: Vec<u16> = std::ffi::OsStr::new(path)
        .encode_wide()
        .chain(std::iter::once(0))
        .collect();
    let mut buffer = vec![0u16; wide.len() * 2 + 16];
    // SAFETY: `wide` is NUL-terminated and `buffer.len()` is passed as the capacity.
    let written = unsafe {
        GetShortPathNameW(wide.as_ptr(), buffer.as_mut_ptr(), buffer.len() as u32)
    } as usize;
    if written == 0 || written > buffer.len() {
        return None;
    }
    Some(String::from_utf16_lossy(&buffer[..written]))
}

/// Agent Client Protocol (ACP) JSON-RPC 2.0 client over stdio.
/// Implements `initialize` -> `session/new` -> `session/prompt` and collects streamed `session/update` chunks.
pub async fn run_acp_stdio_prompt(
    binary: &str,
    args: &[String],
    cwd: &Path,
    prompt_text: &str,
) -> NubiResult<String> {
    let mut cmd = cli_command(binary, args)?;
    cmd.current_dir(cwd)
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::null());

    let mut child = cmd
        .spawn()
        .map_err(|e| NubiError::Provider(format!("Failed to spawn ACP agent '{binary}': {e}")))?;

    let result = acp_session(&mut child, cwd, prompt_text).await;
    let _ = child.kill().await;
    result
}

async fn acp_session(
    child: &mut tokio::process::Child,
    cwd: &Path,
    prompt_text: &str,
) -> NubiResult<String> {
    let mut stdin = child
        .stdin
        .take()
        .ok_or_else(|| NubiError::Provider("ACP child stdin unavailable".into()))?;
    let stdout = child
        .stdout
        .take()
        .ok_or_else(|| NubiError::Provider("ACP child stdout unavailable".into()))?;
    let mut lines = BufReader::new(stdout).lines();

    // 1. ACP `initialize`
    send_jsonrpc_line(
        &mut stdin,
        &json!({
            "jsonrpc": "2.0",
            "id": 1,
            "method": "initialize",
            "params": {
                "protocolVersion": 1,
                "clientCapabilities": {
                    "fs": { "readTextFile": true, "writeTextFile": true },
                    "terminal": true
                },
                "clientInfo": { "name": "nubi-desktop", "title": "Nubi", "version": env!("CARGO_PKG_VERSION") }
            }
        }),
    )
    .await?;
    read_jsonrpc_response(&mut lines, 1, Duration::from_secs(30)).await?;

    // 2. ACP `session/new`
    send_jsonrpc_line(
        &mut stdin,
        &json!({
            "jsonrpc": "2.0",
            "id": 2,
            "method": "session/new",
            "params": { "cwd": cwd.to_string_lossy(), "mcpServers": [] }
        }),
    )
    .await?;
    let session_res = read_jsonrpc_response(&mut lines, 2, Duration::from_secs(30)).await?;
    let session_id = session_res
        .pointer("/result/sessionId")
        .and_then(Value::as_str)
        .unwrap_or("sess_default")
        .to_string();

    // 3. ACP `session/prompt`
    send_jsonrpc_line(
        &mut stdin,
        &json!({
            "jsonrpc": "2.0",
            "id": 3,
            "method": "session/prompt",
            "params": {
                "sessionId": session_id,
                "prompt": [{ "type": "text", "text": prompt_text }]
            }
        }),
    )
    .await?;

    let mut collected_text = String::new();
    let deadline = tokio::time::Instant::now() + Duration::from_secs(300);

    while tokio::time::Instant::now() < deadline {
        let next_line = timeout(Duration::from_secs(30), lines.next_line()).await;
        match next_line {
            Ok(Ok(Some(line))) => {
                let Ok(msg) = serde_json::from_str::<Value>(line.trim()) else {
                    continue;
                };
                // Streaming notifications (`session/update`) carry the agent's text chunks.
                if msg.get("method").and_then(Value::as_str) == Some("session/update") {
                    if let Some(chunk) = extract_acp_update_text(&msg) {
                        collected_text.push_str(&chunk);
                    }
                }
                if msg.get("id").and_then(Value::as_i64) == Some(3) {
                    if let Some(err) = msg.get("error") {
                        return Err(NubiError::Provider(format!(
                            "The ACP agent stopped the turn: {}",
                            describe_json_value(err)
                        )));
                    }
                    if collected_text.is_empty() {
                        if let Some(txt) = msg.pointer("/result/text").and_then(Value::as_str) {
                            collected_text.push_str(txt);
                        }
                    }
                    return Ok(collected_text);
                }
            }
            Ok(Ok(None)) => break,
            Ok(Err(e)) => {
                return Err(NubiError::Provider(format!(
                    "Lost the connection to the ACP agent: {e}"
                )))
            }
            Err(_) => break,
        }
    }

    if collected_text.is_empty() {
        return Err(NubiError::Provider(
            "The ACP agent closed the session without answering.".into(),
        ));
    }
    Ok(collected_text)
}

fn extract_acp_update_text(msg: &Value) -> Option<String> {
    let params = msg.get("params")?;
    for pointer in [
        "/update/content/text",
        "/update/content",
        "/delta",
        "/text",
    ] {
        match params.pointer(pointer) {
            Some(Value::String(text)) => return Some(text.clone()),
            _ => continue,
        }
    }
    None
}

fn describe_json_value(value: &Value) -> String {
    match value {
        Value::String(s) => s.clone(),
        Value::Object(_) => value
            .get("message")
            .or_else(|| value.get("detail"))
            .and_then(Value::as_str)
            .map(ToString::to_string)
            .unwrap_or_else(|| value.to_string()),
        other => other.to_string(),
    }
}

/// Model Context Protocol (MCP) Client: discovers tools via `initialize` + `tools/list`
/// over either `stdio` child server or `http` JSON-RPC endpoint.
pub async fn discover_mcp_tools(server: &McpServerConfig) -> NubiResult<Vec<DiscoveredMcpTool>> {
    if server.transport == "http" {
        return discover_mcp_http(&server.command_or_url).await;
    }
    discover_mcp_stdio(&server.command_or_url, &server.args).await
}

async fn discover_mcp_http(url: &str) -> NubiResult<Vec<DiscoveredMcpTool>> {
    let client = reqwest::Client::builder()
        .timeout(Duration::from_secs(12))
        .build()?;

    let init_payload = json!({
        "jsonrpc": "2.0",
        "id": 1,
        "method": "initialize",
        "params": {
            "protocolVersion": "2024-11-05",
            "capabilities": {},
            "clientInfo": { "name": "nubi", "version": env!("CARGO_PKG_VERSION") }
        }
    });
    let _ = client.post(url).json(&init_payload).send().await?;

    let list_payload = json!({
        "jsonrpc": "2.0",
        "id": 2,
        "method": "tools/list",
        "params": {}
    });
    let resp: Value = client
        .post(url)
        .json(&list_payload)
        .send()
        .await?
        .json()
        .await?;
    parse_mcp_tools_response(&resp)
}

async fn discover_mcp_stdio(command: &str, args: &[String]) -> NubiResult<Vec<DiscoveredMcpTool>> {
    let mut cmd = cli_command(command, args)?;
    cmd.stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::null());

    let mut child = cmd.kill_on_drop(true).spawn().map_err(|e| {
        NubiError::Provider(format!("Failed to start MCP server '{command}': {e}"))
    })?;
    let result = async {
        let resp = mcp_stdio_handshake(&mut child, "tools/list", json!({})).await?;
        parse_mcp_tools_response(&resp)
    }
    .await;
    let _ = child.kill().await;
    result
}

/// Calls a specific MCP tool (`tools/call`) on a configured MCP server.
pub async fn invoke_mcp_tool(
    server: &McpServerConfig,
    tool_name: &str,
    arguments: Value,
) -> NubiResult<Value> {
    if server.transport == "http" {
        let client = reqwest::Client::builder()
            .timeout(Duration::from_secs(20))
            .build()?;
        let resp: Value = client
            .post(&server.command_or_url)
            .json(&json!({
                "jsonrpc": "2.0",
                "id": 10,
                "method": "tools/call",
                "params": { "name": tool_name, "arguments": arguments }
            }))
            .send()
            .await?
            .json()
            .await?;
        return Ok(resp.get("result").cloned().ok_or_else(|| NubiError::Provider("Missing MCP result".into()))?);
    }

    let mut cmd = cli_command(&server.command_or_url, &server.args)?;
    cmd.stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::null());

    let mut child = cmd.kill_on_drop(true).spawn().map_err(|e| {
        NubiError::Provider(format!(
            "Failed to start MCP server '{}': {e}",
            server.command_or_url
        ))
    })?;
    let params = json!({ "name": tool_name, "arguments": arguments });
    let result = async {
        let resp = mcp_stdio_handshake(&mut child, "tools/call", params).await?;
        Ok(resp.get("result").cloned().ok_or_else(|| NubiError::Provider("Missing MCP result".into()))?)
    }
    .await;
    let _ = child.kill().await;
    result
}

/// Shared MCP stdio handshake: `initialize` → `notifications/initialized` → one request.
/// Returns the full JSON-RPC response for the requested method.
async fn mcp_stdio_handshake(
    child: &mut tokio::process::Child,
    method: &str,
    params: Value,
) -> NubiResult<Value> {
    let mut stdin = child
        .stdin
        .take()
        .ok_or_else(|| NubiError::Provider("MCP stdin unavailable".into()))?;
    let stdout = child
        .stdout
        .take()
        .ok_or_else(|| NubiError::Provider("MCP stdout unavailable".into()))?;
    let mut lines = BufReader::new(stdout).lines();

    send_jsonrpc_line(
        &mut stdin,
        &json!({
            "jsonrpc": "2.0",
            "id": 1,
            "method": "initialize",
            "params": {
                "protocolVersion": "2024-11-05",
                "capabilities": {},
                "clientInfo": { "name": "nubi", "version": env!("CARGO_PKG_VERSION") }
            }
        }),
    )
    .await?;
    read_jsonrpc_response(&mut lines, 1, Duration::from_secs(15)).await?;
    send_jsonrpc_line(
        &mut stdin,
        &json!({ "jsonrpc": "2.0", "method": "notifications/initialized" }),
    )
    .await?;
    send_jsonrpc_line(
        &mut stdin,
        &json!({ "jsonrpc": "2.0", "id": 2, "method": method, "params": params }),
    )
    .await?;

    let wait = if method == "tools/call" { 30 } else { 15 };
    let resp = read_jsonrpc_response(&mut lines, 2, Duration::from_secs(wait)).await?;
    if let Some(err) = resp.get("error") {
        return Err(NubiError::Provider(format!(
            "The MCP server rejected `{method}`: {}",
            describe_json_value(err)
        )));
    }
    Ok(resp)
}

fn parse_mcp_tools_response(resp: &Value) -> NubiResult<Vec<DiscoveredMcpTool>> {
    let tools_arr = resp
        .pointer("/result/tools")
        .and_then(Value::as_array)
        .ok_or_else(|| NubiError::Provider("The MCP server answered tools/list without a tools list.".into()))?;

    let mut out = Vec::with_capacity(tools_arr.len());
    for item in tools_arr {
        out.push(DiscoveredMcpTool {
            name: item
                .get("name")
                .and_then(Value::as_str)
                .unwrap_or("unnamed")
                .to_string(),
            description: item
                .get("description")
                .and_then(Value::as_str)
                .unwrap_or("")
                .to_string(),
            input_schema: item
                .get("inputSchema")
                .cloned()
                .unwrap_or_else(|| json!({"type": "object"})),
        });
    }
    Ok(out)
}

async fn send_jsonrpc_line(
    stdin: &mut tokio::process::ChildStdin,
    payload: &Value,
) -> NubiResult<()> {
    let mut line = serde_json::to_string(payload)?;
    line.push('\n');
    stdin.write_all(line.as_bytes()).await?;
    stdin.flush().await?;
    Ok(())
}

async fn read_jsonrpc_response(
    lines: &mut tokio::io::Lines<BufReader<tokio::process::ChildStdout>>,
    expected_id: i64,
    max_wait: Duration,
) -> NubiResult<Value> {
    let deadline = tokio::time::Instant::now() + max_wait;
    while tokio::time::Instant::now() < deadline {
        let next = timeout(Duration::from_secs(5), lines.next_line()).await;
        match next {
            Ok(Ok(Some(line))) => {
                if let Ok(val) = serde_json::from_str::<Value>(line.trim()) {
                    if val.get("id").and_then(Value::as_i64) == Some(expected_id) {
                        return Ok(val);
                    }
                }
            }
            Ok(Ok(None)) | Ok(Err(_)) => break,
            Err(_) => continue,
        }
    }
    Err(NubiError::Provider(format!(
        "The server never answered JSON-RPC request id={expected_id} (is it an MCP server?)."
    )))
}
