// Copyright 2026 Nubi Contributors
// SPDX-License-Identifier: Apache-2.0

use crate::models::{McpServerConfig, NubiError, NubiResult};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::path::Path;
use std::process::Stdio;
use tokio::io::{AsyncBufReadExt, AsyncWriteExt, BufReader};
use tokio::process::Command;
use tokio::time::{timeout, Duration};

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DiscoveredMcpTool {
    pub name: String,
    pub description: String,
    pub input_schema: Value,
}

/// Agent Client Protocol (ACP) JSON-RPC 2.0 client over stdio.
/// Implements `initialize` -> `session/new` -> `session/prompt` and collects streamed `session/update` chunks.
pub async fn run_acp_stdio_prompt(
    binary: &str,
    args: &[String],
    cwd: &Path,
    prompt_text: &str,
) -> NubiResult<String> {
    let mut cmd = Command::new(binary);
    cmd.args(args)
        .current_dir(cwd)
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped());

    #[cfg(target_os = "windows")]
    cmd.creation_flags(0x08000000); // CREATE_NO_WINDOW

    let mut child = cmd
        .spawn()
        .map_err(|e| NubiError::Provider(format!("Failed to spawn ACP agent '{binary}': {e}")))?;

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
    let init_req = json!({
        "jsonrpc": "2.0",
        "id": 1,
        "method": "initialize",
        "params": {
            "protocolVersion": 1,
            "clientCapabilities": {
                "fs": { "readTextFile": true, "writeTextFile": true },
                "terminal": true
            },
            "clientInfo": {
                "name": "nubi-desktop",
                "title": "Nubi",
                "version": "0.1.0"
            }
        }
    });
    send_jsonrpc_line(&mut stdin, &init_req).await?;
    let _init_res = read_jsonrpc_response(&mut lines, 1, Duration::from_secs(15)).await?;

    // 2. ACP `session/new`
    let session_req = json!({
        "jsonrpc": "2.0",
        "id": 2,
        "method": "session/new",
        "params": {
            "cwd": cwd.to_string_lossy(),
            "mcpServers": []
        }
    });
    send_jsonrpc_line(&mut stdin, &session_req).await?;
    let session_res = read_jsonrpc_response(&mut lines, 2, Duration::from_secs(15)).await?;
    let session_id = session_res
        .get("result")
        .and_then(|r| r.get("sessionId"))
        .and_then(Value::as_str)
        .unwrap_or("sess_default")
        .to_string();

    // 3. ACP `session/prompt`
    let prompt_req = json!({
        "jsonrpc": "2.0",
        "id": 3,
        "method": "session/prompt",
        "params": {
            "sessionId": session_id,
            "prompt": [
                {
                    "type": "text",
                    "text": prompt_text
                }
            ]
        }
    });
    send_jsonrpc_line(&mut stdin, &prompt_req).await?;

    let mut collected_text = String::new();
    let deadline = tokio::time::Instant::now() + Duration::from_secs(120);

    while tokio::time::Instant::now() < deadline {
        let next_line = timeout(Duration::from_secs(30), lines.next_line()).await;
        match next_line {
            Ok(Ok(Some(line))) => {
                if line.trim().is_empty() {
                    continue;
                }
                if let Ok(msg) = serde_json::from_str::<Value>(&line) {
                    // Collect streaming notifications (`session/update`)
                    if msg.get("method").and_then(Value::as_str) == Some("session/update") {
                        if let Some(chunk) = extract_acp_update_text(&msg) {
                            collected_text.push_str(&chunk);
                        }
                    }
                    // Final turn completion for id=3
                    if msg.get("id").and_then(Value::as_i64) == Some(3) {
                        if let Some(err) = msg.get("error") {
                            let _ = child.kill().await;
                            return Err(NubiError::Provider(format!("ACP prompt error: {err}")));
                        }
                        if collected_text.is_empty() {
                            if let Some(txt) = msg
                                .get("result")
                                .and_then(|r| r.get("text"))
                                .and_then(Value::as_str)
                            {
                                collected_text.push_str(txt);
                            }
                        }
                        break;
                    }
                }
            }
            _ => break,
        }
    }

    let _ = child.kill().await;
    Ok(collected_text)
}

fn extract_acp_update_text(msg: &Value) -> Option<String> {
    let params = msg.get("params")?;
    if let Some(txt) = params
        .get("update")
        .and_then(|u| u.get("content"))
        .and_then(|c| c.get("text"))
        .and_then(Value::as_str)
    {
        return Some(txt.to_string());
    }
    if let Some(txt) = params.get("delta").and_then(Value::as_str) {
        return Some(txt.to_string());
    }
    if let Some(txt) = params.get("text").and_then(Value::as_str) {
        return Some(txt.to_string());
    }
    None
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
            "clientInfo": { "name": "nubi", "version": "0.1.0" }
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
    let mut cmd = Command::new(command);
    cmd.args(args)
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped());

    #[cfg(target_os = "windows")]
    cmd.creation_flags(0x08000000);

    let mut child = cmd
        .spawn()
        .map_err(|e| NubiError::Provider(format!("Failed to start MCP server '{command}': {e}")))?;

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
                "clientInfo": { "name": "nubi", "version": "0.1.0" }
            }
        }),
    )
    .await?;
    let _ = read_jsonrpc_response(&mut lines, 1, Duration::from_secs(12)).await?;

    send_jsonrpc_line(
        &mut stdin,
        &json!({
            "jsonrpc": "2.0",
            "method": "notifications/initialized"
        }),
    )
    .await?;

    send_jsonrpc_line(
        &mut stdin,
        &json!({
            "jsonrpc": "2.0",
            "id": 2,
            "method": "tools/list",
            "params": {}
        }),
    )
    .await?;
    let resp = read_jsonrpc_response(&mut lines, 2, Duration::from_secs(12)).await?;
    let _ = child.kill().await;
    parse_mcp_tools_response(&resp)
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
                "params": {
                    "name": tool_name,
                    "arguments": arguments
                }
            }))
            .send()
            .await?
            .json()
            .await?;
        return Ok(resp.get("result").cloned().unwrap_or(resp));
    }

    let mut cmd = Command::new(&server.command_or_url);
    cmd.args(&server.args)
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped());

    #[cfg(target_os = "windows")]
    cmd.creation_flags(0x08000000);

    let mut child = cmd.spawn().map_err(|e| {
        NubiError::Provider(format!(
            "Failed to start MCP server '{}': {e}",
            server.command_or_url
        ))
    })?;
    let mut stdin = child.stdin.take().unwrap();
    let stdout = child.stdout.take().unwrap();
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
                "clientInfo": { "name": "nubi", "version": "0.1.0" }
            }
        }),
    )
    .await?;
    let _ = read_jsonrpc_response(&mut lines, 1, Duration::from_secs(10)).await?;
    send_jsonrpc_line(
        &mut stdin,
        &json!({ "jsonrpc": "2.0", "method": "notifications/initialized" }),
    )
    .await?;
    send_jsonrpc_line(
        &mut stdin,
        &json!({
            "jsonrpc": "2.0",
            "id": 2,
            "method": "tools/call",
            "params": {
                "name": tool_name,
                "arguments": arguments
            }
        }),
    )
    .await?;
    let resp = read_jsonrpc_response(&mut lines, 2, Duration::from_secs(25)).await?;
    let _ = child.kill().await;
    Ok(resp.get("result").cloned().unwrap_or(resp))
}

fn parse_mcp_tools_response(resp: &Value) -> NubiResult<Vec<DiscoveredMcpTool>> {
    let tools_arr = resp
        .get("result")
        .and_then(|r| r.get("tools"))
        .and_then(Value::as_array)
        .ok_or_else(|| NubiError::Provider(format!("Unexpected MCP tools/list response: {resp}")))?;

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
                if line.trim().is_empty() {
                    continue;
                }
                if let Ok(val) = serde_json::from_str::<Value>(&line) {
                    if val.get("id").and_then(Value::as_i64) == Some(expected_id) {
                        return Ok(val);
                    }
                }
            }
            Ok(Ok(None)) => break,
            _ => continue,
        }
    }
    Err(NubiError::Provider(format!(
        "Timed out waiting for JSON-RPC id={expected_id}"
    )))
}
