// Copyright 2026 Nubi Contributors
// SPDX-License-Identifier: Apache-2.0

//! Local MCP server that exposes Nubi tools through the official MCP protocol.
//! CLI providers that support MCP talk to this process; every call still goes
//! through the same permission, sandbox and approval checks as the goal loop.

use crate::models::*;
use crate::orchestrator::NubiCore;
use serde_json::{json, Value};
use std::path::PathBuf;
use tokio::io::{AsyncBufReadExt, AsyncWriteExt, BufReader};

pub fn mcp_config_for_cli(provider_id: &str, data_dir: &str, agent_id: &str) -> Option<(String, Vec<String>)> {
    let exe = std::env::current_exe().ok()?;
    let command = exe.to_string_lossy().to_string();
    let args = vec![
        "--mcp-stdio".into(),
        "--data-dir".into(),
        data_dir.into(),
        "--agent-id".into(),
        agent_id.into(),
    ];
    match provider_id {
        "claude-code" | "openai-codex" | "gemini" | "cursor" | "opencode" | "hermes-agent" => {
            Some((command, args))
        }
        _ => None,
    }
}

pub fn write_mcp_config(dir: &std::path::Path, command: &str, args: &[String]) -> NubiResult<PathBuf> {
    std::fs::create_dir_all(dir)?;
    let path = dir.join("nubi-mcp.json");
    let body = json!({
        "mcpServers": {
            "nubi": {
                "command": command,
                "args": args
            }
        }
    });
    std::fs::write(&path, serde_json::to_vec_pretty(&body)?)?;
    Ok(path)
}

pub async fn serve_stdio(core: NubiCore, agent_id: String) -> NubiResult<()> {
    let stdin = BufReader::new(tokio::io::stdin());
    let mut lines = stdin.lines();
    let mut stdout = tokio::io::stdout();
    while let Some(line) = lines.next_line().await? {
        if line.trim().is_empty() {
            continue;
        }
        let request: Value = match serde_json::from_str(&line) {
            Ok(value) => value,
            Err(_) => continue,
        };
        let id = request.get("id").cloned().unwrap_or(Value::Null);
        let method = request.get("method").and_then(Value::as_str).unwrap_or("");
        let result = match method {
            "initialize" => json!({
                "protocolVersion": "2024-11-05",
                "capabilities": { "tools": {} },
                "serverInfo": { "name": "nubi", "version": "0.1.0-beta.6" }
            }),
            "notifications/initialized" | "initialized" => continue,
            "tools/list" => json!({ "tools": tool_list(&core, &agent_id)? }),
            "tools/call" => {
                let name = request
                    .pointer("/params/name")
                    .and_then(Value::as_str)
                    .unwrap_or("");
                let arguments = request
                    .pointer("/params/arguments")
                    .cloned()
                    .unwrap_or(json!({}));
                match call_tool(&core, &agent_id, name, arguments).await {
                    Ok(text) => json!({
                        "content": [{ "type": "text", "text": text }],
                        "isError": false
                    }),
                    Err(error) => json!({
                        "content": [{ "type": "text", "text": error.to_string() }],
                        "isError": true
                    }),
                }
            }
            "ping" => json!({}),
            _ => {
                let response = json!({
                    "jsonrpc": "2.0",
                    "id": id,
                    "error": { "code": -32601, "message": format!("Unknown method {method}") }
                });
                stdout
                    .write_all(format!("{response}\n").as_bytes())
                    .await?;
                stdout.flush().await?;
                continue;
            }
        };
        if id.is_null() {
            continue;
        }
        let response = json!({ "jsonrpc": "2.0", "id": id, "result": result });
        stdout
            .write_all(format!("{response}\n").as_bytes())
            .await?;
        stdout.flush().await?;
    }
    Ok(())
}

fn tool_list(core: &NubiCore, agent_id: &str) -> NubiResult<Vec<Value>> {
    let agent = core.db.get_agent(agent_id)?;
    let mut tools = Vec::new();
    for spec in [
        ("read_file", "read_file", "Read a workspace file"),
        ("list_files", "read_file", "List workspace files"),
        ("write_file", "write_file", "Write a workspace file"),
        ("run_command", "terminal_exec", "Run a sandboxed workspace command"),
        ("browser_inspect", "browser_inspect", "Inspect a permitted URL"),
        ("recall", "remember_fact", "Recall memories"),
        ("remember_fact", "remember_fact", "Propose a memory"),
    ] {
        if agent.allowed_tools.iter().any(|tool| tool == spec.1) {
            tools.push(json!({
                "name": spec.0,
                "description": spec.2,
                "inputSchema": { "type": "object", "additionalProperties": true }
            }));
        }
    }
    Ok(tools)
}

async fn call_tool(core: &NubiCore, agent_id: &str, name: &str, arguments: Value) -> NubiResult<String> {
    let agent = core.db.get_agent(agent_id)?;
    let permission = match name {
        "read_file" | "list_files" => "read_file",
        "write_file" => "write_file",
        "run_command" => "terminal_exec",
        "browser_inspect" => "browser_inspect",
        "recall" | "remember_fact" => "remember_fact",
        _ => {
            return Err(NubiError::Validation(format!("Unknown MCP tool {name}")));
        }
    };
    if !agent.allowed_tools.iter().any(|tool| tool == permission) {
        return Err(NubiError::PermissionDenied(name.into()));
    }
    match name {
        "read_file" => {
            let path = arguments.get("path").and_then(Value::as_str).unwrap_or("");
            let file = core.workspaces.read_text_file(
                std::path::Path::new(&agent.workspace_path),
                path,
            )?;
            Ok(file)
        }
        "list_files" => {
            let path = arguments.get("path").and_then(Value::as_str).unwrap_or(".");
            let files = core.workspaces.list_files(
                std::path::Path::new(&agent.workspace_path),
                path,
            )?;
            Ok(serde_json::to_string(&files)?)
        }
        "write_file" => {
            if agent.autonomy_level == "supervised" {
                return Err(NubiError::PermissionDenied(
                    "Supervised writes still require approval in the Nubi UI".into(),
                ));
            }
            let path = arguments.get("path").and_then(Value::as_str).unwrap_or("");
            let content = arguments.get("content").and_then(Value::as_str).unwrap_or("");
            crate::storage::reject_secret(content)?;
            core.workspaces.write_text_file(
                std::path::Path::new(&agent.workspace_path),
                path,
                content,
            )?;
            Ok(format!("wrote {path}"))
        }
        "run_command" => {
            let command = arguments
                .get("command")
                .and_then(Value::as_str)
                .unwrap_or("");
            let result = crate::system_tools::run_workspace_terminal(
                std::path::Path::new(&agent.workspace_path),
                command,
            )
            .await?;
            Ok(serde_json::to_string(&result)?)
        }
        "browser_inspect" => {
            let url = arguments
                .get("url")
                .or_else(|| arguments.get("path"))
                .and_then(Value::as_str)
                .unwrap_or("");
            let parsed = reqwest::Url::parse(url)
                .map_err(|_| NubiError::Validation("Invalid URL".into()))?;
            if !crate::orchestrator::browser_url_allowed(&parsed) {
                return Err(NubiError::Validation(
                    "HTTPS required, or HTTP on localhost".into(),
                ));
            }
            let page = crate::system_tools::inspect_web_url(url).await?;
            Ok(page.text_preview)
        }
        "recall" => {
            let query = arguments.get("query").and_then(Value::as_str).unwrap_or("");
            let memories = core.memory.memories_for_prompt(query, Some(agent_id), 8)?;
            Ok(serde_json::to_string(&memories)?)
        }
        "remember_fact" => Err(NubiError::PermissionDenied(
            "remember_fact still requires user approval in Nubi".into(),
        )),
        _ => Err(NubiError::Validation("Unknown tool".into())),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn official_cli_providers_receive_mcp_and_others_do_not() {
        assert!(mcp_config_for_cli("claude-code", "/tmp/nubi", "agent").is_some());
        assert!(mcp_config_for_cli("openai-codex", "/tmp/nubi", "agent").is_some());
        assert!(mcp_config_for_cli("github-copilot", "/tmp/nubi", "agent").is_none());
        assert!(mcp_config_for_cli("zcode", "/tmp/nubi", "agent").is_none());
    }
}
