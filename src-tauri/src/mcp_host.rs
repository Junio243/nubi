// Copyright 2026 Nubi Contributors
// SPDX-License-Identifier: Apache-2.0

//! Local MCP server that exposes Nubi tools through the official MCP protocol.
//! CLI providers that support MCP talk to this process; every call still goes
//! through the same permission, sandbox and approval checks as the goal loop.

use crate::models::*;
use crate::orchestrator::NubiCore;
use serde_json::{json, Value};
use std::path::{Path, PathBuf};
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

/// Writes the official MCP config each CLI documents, and returns extra argv when the CLI
/// accepts a config path. Providers without a documented MCP entry keep the text fallback.
pub fn install_cli_mcp(
    provider: &str,
    cwd: &Path,
    data_dir: &Path,
    command: &str,
    args: &[String],
) -> NubiResult<Vec<String>> {
    let shared = write_mcp_config(cwd, command, args)?;
    match provider {
        "claude-code" => Ok(vec![
            "--mcp-config".into(),
            shared.to_string_lossy().to_string(),
        ]),
        "openai-codex" => {
            let toml = format!(
                "[mcp_servers.nubi]\ncommand = {}\nargs = [{}]\n",
                serde_json::to_string(command)?,
                args.iter()
                    .map(|arg| serde_json::to_string(arg).unwrap_or_else(|_| "\"\"".into()))
                    .collect::<Vec<_>>()
                    .join(", ")
            );
            let dir = data_dir.join("codex-mcp");
            std::fs::create_dir_all(&dir)?;
            std::fs::write(dir.join("config.toml"), &toml)?;
            let local = cwd.join(".codex");
            std::fs::create_dir_all(&local)?;
            std::fs::write(local.join("config.toml"), toml)?;
            Ok(Vec::new())
        }
        "gemini" => {
            let dir = cwd.join(".gemini");
            std::fs::create_dir_all(&dir)?;
            std::fs::write(
                dir.join("settings.json"),
                serde_json::to_vec_pretty(&json!({
                    "mcpServers": { "nubi": { "command": command, "args": args } }
                }))?,
            )?;
            Ok(Vec::new())
        }
        "cursor" => {
            let dir = cwd.join(".cursor");
            std::fs::create_dir_all(&dir)?;
            std::fs::write(
                dir.join("mcp.json"),
                serde_json::to_vec_pretty(&json!({
                    "mcpServers": { "nubi": { "command": command, "args": args } }
                }))?,
            )?;
            Ok(Vec::new())
        }
        "opencode" => {
            std::fs::write(
                cwd.join("opencode.json"),
                serde_json::to_vec_pretty(&json!({
                    "mcp": { "nubi": { "type": "local", "command": command, "args": args } }
                }))?,
            )?;
            Ok(Vec::new())
        }
        "hermes-agent" => Ok(vec![
            "--mcp-config".into(),
            shared.to_string_lossy().to_string(),
        ]),
        _ => Ok(Vec::new()),
    }
}

async fn read_mcp_message<R: tokio::io::AsyncBufRead + Unpin>(
    reader: &mut R,
) -> NubiResult<Option<Value>> {
    let mut header = String::new();
    let mut content_length = None;
    loop {
        header.clear();
        let read = reader.read_line(&mut header).await?;
        if read == 0 {
            return Ok(None);
        }
        let trimmed = header.trim_end_matches(['\r', '\n']);
        if trimmed.is_empty() {
            break;
        }
        if let Some(value) = trimmed.strip_prefix("Content-Length:") {
            content_length = value.trim().parse::<usize>().ok();
        } else if trimmed.starts_with('{') {
            return Ok(serde_json::from_str(trimmed).ok());
        }
    }
    let Some(len) = content_length else {
        return Ok(None);
    };
    let mut buf = vec![0u8; len];
    tokio::io::AsyncReadExt::read_exact(reader, &mut buf).await?;
    Ok(serde_json::from_slice(&buf).ok())
}

async fn write_mcp_message(stdout: &mut tokio::io::Stdout, value: &Value) -> NubiResult<()> {
    let body = serde_json::to_vec(value)?;
    let header = format!("Content-Length: {}\r\n\r\n", body.len());
    stdout.write_all(header.as_bytes()).await?;
    stdout.write_all(&body).await?;
    stdout.flush().await?;
    Ok(())
}

pub async fn serve_stdio(core: NubiCore, agent_id: String) -> NubiResult<()> {
    let mut stdin = BufReader::new(tokio::io::stdin());
    let mut stdout = tokio::io::stdout();
    while let Some(request) = read_mcp_message(&mut stdin).await? {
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
                write_mcp_message(&mut stdout, &response).await?;
                continue;
            }
        };
        if id.is_null() {
            continue;
        }
        let response = json!({ "jsonrpc": "2.0", "id": id, "result": result });
        write_mcp_message(&mut stdout, &response).await?;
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

    #[test]
    fn cli_mcp_install_writes_the_documented_config_for_each_provider() {
        let tmp = tempfile::tempdir().unwrap();
        let args = vec!["--mcp-stdio".into(), "--agent-id".into(), "a1".into()];
        let claude = install_cli_mcp("claude-code", tmp.path(), tmp.path(), "/bin/nubi", &args).unwrap();
        assert_eq!(claude[0], "--mcp-config");
        assert!(tmp.path().join("nubi-mcp.json").is_file());
        install_cli_mcp("gemini", tmp.path(), tmp.path(), "/bin/nubi", &args).unwrap();
        assert!(tmp.path().join(".gemini/settings.json").is_file());
        install_cli_mcp("cursor", tmp.path(), tmp.path(), "/bin/nubi", &args).unwrap();
        assert!(tmp.path().join(".cursor/mcp.json").is_file());
        install_cli_mcp("openai-codex", tmp.path(), tmp.path(), "/bin/nubi", &args).unwrap();
        assert!(tmp.path().join("codex-mcp/config.toml").is_file());
        assert!(tmp.path().join(".codex/config.toml").is_file());
    }
}
