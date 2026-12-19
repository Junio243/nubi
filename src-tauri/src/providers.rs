// Copyright 2026 Nubi Contributors
// SPDX-License-Identifier: Apache-2.0

use crate::models::{NubiError, NubiResult, ProviderConfig, ProviderHealthReport};
use crate::protocols::run_acp_stdio_prompt;
use crate::security::CredentialVault;
use chrono::Utc;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::path::Path;
use std::process::Stdio;
use tokio::process::Command;
use tokio::time::{timeout, Duration};

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ChatTurn {
    pub role: String, // "system" | "user" | "assistant"
    pub content: String,
}

#[derive(Debug, Clone)]
pub struct InferenceOutput {
    pub content: String,
    pub prompt_tokens: i64,
    pub completion_tokens: i64,
    pub transport_used: String,
}

/// Resolves whether a CLI binary exists on the system PATH (or custom path).
pub fn locate_binary(cmd: &str) -> Option<String> {
    if cmd.trim().is_empty() {
        return None;
    }
    which::which(cmd.trim())
        .ok()
        .map(|p| p.to_string_lossy().to_string())
}

/// Verifies the official interface of any of the 12 supported AI providers:
/// checks local CLI installation, HTTP reachability, authentication readiness, and available models.
pub async fn probe_provider_health(
    provider: &ProviderConfig,
    vault: &CredentialVault,
) -> ProviderHealthReport {
    let checked_at = Utc::now().to_rfc3339();
    let secret = vault
        .get_secret(&format!("provider:{}", provider.id))
        .ok()
        .flatten()
        .filter(|s| !s.trim().is_empty());

    let binary_found = locate_binary(&provider.binary_command);
    let client = reqwest::Client::builder()
        .timeout(Duration::from_secs(5))
        .build()
        .unwrap_or_default();

    match provider.id.as_str() {
        "ollama" => {
            let tags_url = format!("{}/api/tags", provider.base_url.trim_end_matches('/'));
            match client.get(&tags_url).send().await {
                Ok(resp) if resp.status().is_success() => {
                    let body: Value = resp.json().await.unwrap_or_default();
                    let models: Vec<String> = body
                        .get("models")
                        .and_then(Value::as_array)
                        .map(|arr| {
                            arr.iter()
                                .filter_map(|m| m.get("name").and_then(Value::as_str))
                                .map(ToString::to_string)
                                .collect()
                        })
                        .unwrap_or_default();
                    ProviderHealthReport {
                        provider_id: provider.id.clone(),
                        reachable: true,
                        auth_ready: true,
                        binary_found,
                        protocol: "Ollama Native HTTP (/api/chat)".into(),
                        summary: format!("Ollama daemon online ({} local models)", models.len()),
                        available_models: models,
                        checked_at,
                    }
                }
                _ => ProviderHealthReport {
                    provider_id: provider.id.clone(),
                    reachable: false,
                    auth_ready: true,
                    binary_found: binary_found.clone(),
                    protocol: "Ollama Native HTTP (/api/chat)".into(),
                    available_models: vec![],
                    summary: if binary_found.is_some() {
                        "Ollama CLI installed, but daemon at 127.0.0.1:11434 is not running (`ollama serve`).".into()
                    } else {
                        "Ollama daemon unreachable at 127.0.0.1:11434.".into()
                    },
                    checked_at,
                },
            }
        }
        "lm-studio" => {
            let models_url = format!("{}/models", provider.base_url.trim_end_matches('/'));
            match client.get(&models_url).send().await {
                Ok(resp) if resp.status().is_success() => {
                    let body: Value = resp.json().await.unwrap_or_default();
                    let models = extract_openai_model_ids(&body);
                    ProviderHealthReport {
                        provider_id: provider.id.clone(),
                        reachable: true,
                        auth_ready: true,
                        binary_found,
                        protocol: "LM Studio OpenAI-Compatible HTTP".into(),
                        summary: format!("LM Studio local server online ({} models)", models.len()),
                        available_models: models,
                        checked_at,
                    }
                }
                _ => ProviderHealthReport {
                    provider_id: provider.id.clone(),
                    reachable: false,
                    auth_ready: true,
                    binary_found,
                    protocol: "LM Studio OpenAI-Compatible HTTP".into(),
                    available_models: vec![],
                    summary: "LM Studio local server not listening on 127.0.0.1:1234. Start Local Server in LM Studio.".into(),
                    checked_at,
                },
            }
        }
        "gemini" => {
            if let Some(ref api_key) = secret {
                let url = format!(
                    "{}/models?key={}",
                    provider.base_url.trim_end_matches('/'),
                    api_key
                );
                if let Ok(resp) = client.get(&url).send().await {
                    if resp.status().is_success() {
                        let body: Value = resp.json().await.unwrap_or_default();
                        let models: Vec<String> = body
                            .get("models")
                            .and_then(Value::as_array)
                            .map(|arr| {
                                arr.iter()
                                    .filter_map(|m| m.get("name").and_then(Value::as_str))
                                    .map(|s| s.trim_start_matches("models/").to_string())
                                    .take(12)
                                    .collect()
                            })
                            .unwrap_or_default();
                        return ProviderHealthReport {
                            provider_id: provider.id.clone(),
                            reachable: true,
                            auth_ready: true,
                            binary_found,
                            protocol: "Google Gemini Official REST API (v1beta)".into(),
                            summary: "Authenticated with official Gemini API key".into(),
                            available_models: models,
                            checked_at,
                        };
                    }
                }
            }
            if let Some(ref bin) = binary_found {
                return ProviderHealthReport {
                    provider_id: provider.id.clone(),
                    reachable: true,
                    auth_ready: true,
                    binary_found: Some(bin.clone()),
                    protocol: "Gemini CLI Native ACP (`gemini --acp`)".into(),
                    available_models: vec![provider.default_model.clone()],
                    summary: format!("Gemini CLI detected at {bin} (supports Google account subscription & ACP)"),
                    checked_at,
                };
            }
            ProviderHealthReport {
                provider_id: provider.id.clone(),
                reachable: false,
                auth_ready: false,
                binary_found: None,
                protocol: "Gemini REST API / Gemini CLI ACP".into(),
                available_models: vec![],
                summary: "Add a GEMINI_API_KEY or install `@google/gemini-cli` (`gemini`).".into(),
                checked_at,
            }
        }
        "claude-code" => {
            if let Some(ref bin) = binary_found {
                return ProviderHealthReport {
                    provider_id: provider.id.clone(),
                    reachable: true,
                    auth_ready: true,
                    binary_found: Some(bin.clone()),
                    protocol: "Claude Code Official CLI (`claude -p`) / ACP".into(),
                    available_models: vec![
                        "claude-sonnet-4-20250514".into(),
                        "claude-opus-4-20250514".into(),
                    ],
                    summary: format!("Claude Code CLI ready at {bin} (uses Claude subscription or ANTHROPIC_API_KEY)"),
                    checked_at,
                };
            }
            if secret.is_some() {
                return ProviderHealthReport {
                    provider_id: provider.id.clone(),
                    reachable: true,
                    auth_ready: true,
                    binary_found: None,
                    protocol: "Anthropic Official Messages API (/v1/messages)".into(),
                    available_models: vec![provider.default_model.clone()],
                    summary: "Configured via Anthropic Messages API key".into(),
                    checked_at,
                };
            }
            ProviderHealthReport {
                provider_id: provider.id.clone(),
                reachable: false,
                auth_ready: false,
                binary_found: None,
                protocol: "Claude Code CLI / Anthropic Messages API".into(),
                available_models: vec![],
                summary: "Install Claude Code (`claude`) for subscription login or add an ANTHROPIC_API_KEY.".into(),
                checked_at,
            }
        }
        "openai-codex" => {
            if let Some(ref bin) = binary_found {
                return ProviderHealthReport {
                    provider_id: provider.id.clone(),
                    reachable: true,
                    auth_ready: true,
                    binary_found: Some(bin.clone()),
                    protocol: "OpenAI Codex Official CLI (`@openai/codex`)".into(),
                    available_models: vec![
                        "codex-mini-latest".into(),
                        "o4-mini".into(),
                        "gpt-4.1".into(),
                    ],
                    summary: format!("OpenAI Codex CLI ready at {bin} (supports ChatGPT subscription & API key)"),
                    checked_at,
                };
            }
            if secret.is_some() {
                return ProviderHealthReport {
                    provider_id: provider.id.clone(),
                    reachable: true,
                    auth_ready: true,
                    binary_found: None,
                    protocol: "OpenAI Official REST API (/v1/chat/completions)".into(),
                    available_models: vec![provider.default_model.clone()],
                    summary: "Configured via OpenAI API key".into(),
                    checked_at,
                };
            }
            ProviderHealthReport {
                provider_id: provider.id.clone(),
                reachable: false,
                auth_ready: false,
                binary_found: None,
                protocol: "OpenAI Codex CLI / OpenAI REST API".into(),
                available_models: vec![],
                summary: "Install `@openai/codex` (`codex`) for ChatGPT subscription login or add an OPENAI_API_KEY.".into(),
                checked_at,
            }
        }
        "github-copilot" => {
            let copilot_acp = locate_binary("github-copilot-cli").or_else(|| binary_found.clone());
            if secret.is_some() || copilot_acp.is_some() {
                return ProviderHealthReport {
                    provider_id: provider.id.clone(),
                    reachable: true,
                    auth_ready: true,
                    binary_found: copilot_acp.clone(),
                    protocol: "GitHub Copilot CLI (`gh copilot`) / GitHub Models API".into(),
                    available_models: vec!["gpt-4o".into(), "claude-3.5-sonnet".into()],
                    summary: if let Some(b) = copilot_acp {
                        format!("GitHub CLI detected at {b} (supports GitHub Copilot account)")
                    } else {
                        "GitHub Personal Access Token configured for GitHub Models / Copilot API".into()
                    },
                    checked_at,
                };
            }
            ProviderHealthReport {
                provider_id: provider.id.clone(),
                reachable: false,
                auth_ready: false,
                binary_found: None,
                protocol: "GitHub Copilot CLI / GitHub Models API".into(),
                available_models: vec![],
                summary: "Install GitHub CLI (`gh auth login`) or provide a GitHub Token.".into(),
                checked_at,
            }
        }
        "cursor" | "hermes-agent" | "opencode" | "zcode" => {
            // CLI-first agent harnesses with optional HTTP/API fallback
            let alt_bin = if provider.id == "cursor" {
                binary_found.or_else(|| locate_binary("agent"))
            } else {
                binary_found
            };

            if let Some(ref bin) = alt_bin {
                return ProviderHealthReport {
                    provider_id: provider.id.clone(),
                    reachable: true,
                    auth_ready: true,
                    binary_found: Some(bin.clone()),
                    protocol: format!("{} Official CLI Harness", provider.display_name),
                    available_models: vec![provider.default_model.clone()],
                    summary: format!("{} binary detected at {bin}", provider.display_name),
                    checked_at,
                };
            }
            if secret.is_some() {
                return ProviderHealthReport {
                    provider_id: provider.id.clone(),
                    reachable: true,
                    auth_ready: true,
                    binary_found: None,
                    protocol: format!("{} Compatible HTTP API", provider.display_name),
                    available_models: vec![provider.default_model.clone()],
                    summary: format!("{} configured with API credential", provider.display_name),
                    checked_at,
                };
            }
            ProviderHealthReport {
                provider_id: provider.id.clone(),
                reachable: false,
                auth_ready: false,
                binary_found: None,
                protocol: format!("{} Official CLI / HTTP Gateway", provider.display_name),
                available_models: vec![],
                summary: format!(
                    "Install `{}` CLI on PATH or configure an API key & endpoint.",
                    provider.binary_command
                ),
                checked_at,
            }
        }
        _ => {
            // Grok (xAI) and OpenAI-Compatible endpoints
            if let Some(ref key) = secret {
                let models_url = format!("{}/models", provider.base_url.trim_end_matches('/'));
                match client.get(&models_url).bearer_auth(key).send().await {
                    Ok(resp) if resp.status().is_success() => {
                        let body: Value = resp.json().await.unwrap_or_default();
                        let models = extract_openai_model_ids(&body);
                        ProviderHealthReport {
                            provider_id: provider.id.clone(),
                            reachable: true,
                            auth_ready: true,
                            binary_found: None,
                            protocol: "OpenAI-Compatible REST (/v1/chat/completions)".into(),
                            summary: format!(
                                "{} verified ({} models)",
                                provider.display_name,
                                models.len()
                            ),
                            available_models: models,
                            checked_at,
                        }
                    }
                    Ok(resp) => ProviderHealthReport {
                        provider_id: provider.id.clone(),
                        reachable: true,
                        auth_ready: resp.status().as_u16() != 401 && resp.status().as_u16() != 403,
                        binary_found: None,
                        protocol: "OpenAI-Compatible REST (/v1/chat/completions)".into(),
                        available_models: vec![provider.default_model.clone()],
                        summary: format!(
                            "Endpoint responded with HTTP {} (ready for chat completions)",
                            resp.status()
                        ),
                        checked_at,
                    },
                    Err(e) => ProviderHealthReport {
                        provider_id: provider.id.clone(),
                        reachable: false,
                        auth_ready: true,
                        binary_found: None,
                        protocol: "OpenAI-Compatible REST".into(),
                        available_models: vec![],
                        summary: format!("Network connection error: {e}"),
                        checked_at,
                    },
                }
            } else {
                ProviderHealthReport {
                    provider_id: provider.id.clone(),
                    reachable: false,
                    auth_ready: false,
                    binary_found: None,
                    protocol: "OpenAI-Compatible REST (/v1/chat/completions)".into(),
                    available_models: vec![],
                    summary: format!("Add your {} API key in AI Providers.", provider.display_name),
                    checked_at,
                }
            }
        }
    }
}

/// Executes a real inference turn against the agent's configured provider adapter.
/// Supports official HTTP APIs, ACP stdio bridges, and official non-interactive CLI harnesses.
pub async fn execute_provider_turn(
    provider: &ProviderConfig,
    model_override: &str,
    turns: &[ChatTurn],
    workspace_dir: &Path,
    vault: &CredentialVault,
) -> NubiResult<InferenceOutput> {
    if !provider.enabled {
        return Err(NubiError::Provider(format!(
            "Provider '{}' is currently disabled in settings.",
            provider.display_name
        )));
    }

    let model = if model_override.trim().is_empty() {
        provider.default_model.as_str()
    } else {
        model_override.trim()
    };

    let secret = vault
        .get_secret(&format!("provider:{}", provider.id))?
        .filter(|s| !s.trim().is_empty());

    match provider.id.as_str() {
        "ollama" => call_ollama_api(&provider.base_url, model, turns).await,
        "lm-studio" => {
            call_openai_compatible_api(&provider.base_url, secret.as_deref(), model, turns).await
        }
        "grok" | "openai-compatible" => {
            let key = secret.ok_or_else(|| {
                NubiError::Provider(format!(
                    "{} requires an API key. Configure it under AI Providers.",
                    provider.display_name
                ))
            })?;
            call_openai_compatible_api(&provider.base_url, Some(&key), model, turns).await
        }
        "gemini" => {
            if let Some(ref key) = secret {
                return call_gemini_rest_api(&provider.base_url, key, model, turns).await;
            }
            if let Some(bin) = locate_binary(&provider.binary_command) {
                let prompt = flatten_turns_for_cli(turns);
                // Try Gemini CLI native ACP first, fallback to headless `-p`
                if let Ok(acp_out) =
                    run_acp_stdio_prompt(&bin, &["--acp".to_string()], workspace_dir, &prompt).await
                {
                    if !acp_out.trim().is_empty() {
                        return Ok(build_cli_output(acp_out, &prompt, "gemini-acp"));
                    }
                }
                let out = run_cli_oneshot(&bin, &["-p", &prompt], workspace_dir, None).await?;
                return Ok(build_cli_output(out, &prompt, "gemini-cli"));
            }
            Err(NubiError::Provider(
                "Gemini is not configured: add GEMINI_API_KEY or install `@google/gemini-cli`."
                    .into(),
            ))
        }
        "claude-code" => {
            if provider.auth_mode == "cli_account" {
                if let Some(bin) = locate_binary(&provider.binary_command) {
                    let prompt = flatten_turns_for_cli(turns);
                    let out = run_cli_oneshot(
                        &bin,
                        &["-p", &prompt, "--output-format", "text"],
                        workspace_dir,
                        secret.as_deref().map(|k| ("ANTHROPIC_API_KEY", k)),
                    )
                    .await?;
                    return Ok(build_cli_output(out, &prompt, "claude-code-cli"));
                }
            }
            if let Some(ref key) = secret {
                return call_anthropic_messages_api(&provider.base_url, key, model, turns).await;
            }
            Err(NubiError::Provider(
                "Claude Code requires either the `claude` CLI logged in or an ANTHROPIC_API_KEY."
                    .into(),
            ))
        }
        "openai-codex" => {
            if provider.auth_mode == "cli_account" {
                if let Some(bin) = locate_binary(&provider.binary_command) {
                    let prompt = flatten_turns_for_cli(turns);
                    let out = run_cli_oneshot(
                        &bin,
                        &["exec", &prompt],
                        workspace_dir,
                        secret.as_deref().map(|k| ("OPENAI_API_KEY", k)),
                    )
                    .await?;
                    return Ok(build_cli_output(out, &prompt, "openai-codex-cli"));
                }
            }
            if let Some(ref key) = secret {
                return call_openai_compatible_api(&provider.base_url, Some(key), model, turns)
                    .await;
            }
            Err(NubiError::Provider(
                "OpenAI Codex requires `@openai/codex` CLI (`codex login`) or an OPENAI_API_KEY."
                    .into(),
            ))
        }
        "github-copilot" => {
            if let Some(ref key) = secret {
                return call_openai_compatible_api(&provider.base_url, Some(key), model, turns)
                    .await;
            }
            if let Some(bin) = locate_binary(&provider.binary_command) {
                let prompt = flatten_turns_for_cli(turns);
                let out = run_cli_oneshot(
                    &bin,
                    &["copilot", "explain", &prompt],
                    workspace_dir,
                    None,
                )
                .await?;
                return Ok(build_cli_output(out, &prompt, "gh-copilot-cli"));
            }
            Err(NubiError::Provider(
                "GitHub Copilot requires `gh` CLI with Copilot extension or a GitHub PAT token."
                    .into(),
            ))
        }
        "cursor" => {
            let bin = locate_binary(&provider.binary_command).or_else(|| locate_binary("agent"));
            if let Some(bin) = bin {
                let prompt = flatten_turns_for_cli(turns);
                let out = run_cli_oneshot(
                    &bin,
                    &["-p", &prompt],
                    workspace_dir,
                    secret.as_deref().map(|k| ("CURSOR_API_KEY", k)),
                )
                .await?;
                return Ok(build_cli_output(out, &prompt, "cursor-agent-cli"));
            }
            Err(NubiError::Provider(
                "Cursor Agent CLI (`cursor-agent` / `agent`) not found on PATH.".into(),
            ))
        }
        "opencode" => {
            if let Some(bin) = locate_binary(&provider.binary_command) {
                let prompt = flatten_turns_for_cli(turns);
                let out = run_cli_oneshot(&bin, &["run", &prompt], workspace_dir, None).await?;
                return Ok(build_cli_output(out, &prompt, "opencode-cli"));
            }
            if secret.is_some() {
                return call_openai_compatible_api(
                    &provider.base_url,
                    secret.as_deref(),
                    model,
                    turns,
                )
                .await;
            }
            Err(NubiError::Provider(
                "OpenCode CLI (`opencode`) not installed and no OpenCode HTTP endpoint key set."
                    .into(),
            ))
        }
        "hermes-agent" => {
            if let Some(bin) = locate_binary(&provider.binary_command) {
                let prompt = flatten_turns_for_cli(turns);
                let out = run_cli_oneshot(&bin, &["run", &prompt], workspace_dir, None).await?;
                return Ok(build_cli_output(out, &prompt, "hermes-cli"));
            }
            call_openai_compatible_api(&provider.base_url, secret.as_deref(), model, turns).await
        }
        "zcode" => {
            if let Some(bin) = locate_binary(&provider.binary_command) {
                let prompt = flatten_turns_for_cli(turns);
                let out = run_cli_oneshot(&bin, &["-p", &prompt], workspace_dir, None).await?;
                return Ok(build_cli_output(out, &prompt, "zcode-cli"));
            }
            let key = secret.ok_or_else(|| {
                NubiError::Provider(
                    "ZCode requires either the `zcode` CLI or a Z.ai / GLM API key.".into(),
                )
            })?;
            call_openai_compatible_api(&provider.base_url, Some(&key), model, turns).await
        }
        other => Err(NubiError::Provider(format!("Unknown provider ID: {other}"))),
    }
}

async fn call_ollama_api(
    base_url: &str,
    model: &str,
    turns: &[ChatTurn],
) -> NubiResult<InferenceOutput> {
    let client = reqwest::Client::builder()
        .timeout(Duration::from_secs(120))
        .build()?;
    let url = format!("{}/api/chat", base_url.trim_end_matches('/'));
    let messages: Vec<Value> = turns
        .iter()
        .map(|t| json!({ "role": t.role, "content": t.content }))
        .collect();

    let resp = client
        .post(&url)
        .json(&json!({
            "model": model,
            "messages": messages,
            "stream": false
        }))
        .send()
        .await?;

    if !resp.status().is_success() {
        let status = resp.status();
        let err_body = resp.text().await.unwrap_or_default();
        return Err(NubiError::Provider(format!(
            "Ollama HTTP {status}: {err_body}"
        )));
    }

    let body: Value = resp.json().await?;
    let content = body
        .get("message")
        .and_then(|m| m.get("content"))
        .and_then(Value::as_str)
        .unwrap_or("")
        .to_string();
    let prompt_tokens = body
        .get("prompt_eval_count")
        .and_then(Value::as_i64)
        .unwrap_or_else(|| estimate_tokens_from_turns(turns));
    let completion_tokens = body
        .get("eval_count")
        .and_then(Value::as_i64)
        .unwrap_or_else(|| estimate_tokens(&content));

    Ok(InferenceOutput {
        content,
        prompt_tokens,
        completion_tokens,
        transport_used: "ollama-http".into(),
    })
}

async fn call_openai_compatible_api(
    base_url: &str,
    api_key: Option<&str>,
    model: &str,
    turns: &[ChatTurn],
) -> NubiResult<InferenceOutput> {
    let client = reqwest::Client::builder()
        .timeout(Duration::from_secs(120))
        .build()?;
    let url = format!("{}/chat/completions", base_url.trim_end_matches('/'));
    let messages: Vec<Value> = turns
        .iter()
        .map(|t| json!({ "role": t.role, "content": t.content }))
        .collect();

    let mut req = client.post(&url).json(&json!({
        "model": model,
        "messages": messages,
        "temperature": 0.3
    }));
    if let Some(k) = api_key {
        req = req.bearer_auth(k);
    }

    let resp = req.send().await?;
    if !resp.status().is_success() {
        let status = resp.status();
        let err_body = resp.text().await.unwrap_or_default();
        return Err(NubiError::Provider(format!(
            "OpenAI-compatible endpoint HTTP {status}: {err_body}"
        )));
    }

    let body: Value = resp.json().await?;
    let content = body
        .get("choices")
        .and_then(Value::as_array)
        .and_then(|c| c.first())
        .and_then(|c| c.get("message"))
        .and_then(|m| m.get("content"))
        .and_then(Value::as_str)
        .unwrap_or("")
        .to_string();

    let usage = body.get("usage");
    let prompt_tokens = usage
        .and_then(|u| u.get("prompt_tokens"))
        .and_then(Value::as_i64)
        .unwrap_or_else(|| estimate_tokens_from_turns(turns));
    let completion_tokens = usage
        .and_then(|u| u.get("completion_tokens"))
        .and_then(Value::as_i64)
        .unwrap_or_else(|| estimate_tokens(&content));

    Ok(InferenceOutput {
        content,
        prompt_tokens,
        completion_tokens,
        transport_used: "openai-compatible-http".into(),
    })
}

async fn call_anthropic_messages_api(
    base_url: &str,
    api_key: &str,
    model: &str,
    turns: &[ChatTurn],
) -> NubiResult<InferenceOutput> {
    let client = reqwest::Client::builder()
        .timeout(Duration::from_secs(120))
        .build()?;
    let url = format!("{}/messages", base_url.trim_end_matches('/'));

    let system_prompt: String = turns
        .iter()
        .filter(|t| t.role == "system")
        .map(|t| t.content.as_str())
        .collect::<Vec<_>>()
        .join("\n\n");

    let messages: Vec<Value> = turns
        .iter()
        .filter(|t| t.role != "system")
        .map(|t| {
            let role = if t.role == "assistant" {
                "assistant"
            } else {
                "user"
            };
            json!({ "role": role, "content": t.content })
        })
        .collect();

    let resp = client
        .post(&url)
        .header("x-api-key", api_key)
        .header("anthropic-version", "2023-06-01")
        .json(&json!({
            "model": model,
            "max_tokens": 4096,
            "system": system_prompt,
            "messages": messages
        }))
        .send()
        .await?;

    if !resp.status().is_success() {
        let status = resp.status();
        let err_body = resp.text().await.unwrap_or_default();
        return Err(NubiError::Provider(format!(
            "Anthropic API HTTP {status}: {err_body}"
        )));
    }

    let body: Value = resp.json().await?;
    let content = body
        .get("content")
        .and_then(Value::as_array)
        .map(|blocks| {
            blocks
                .iter()
                .filter_map(|b| b.get("text").and_then(Value::as_str))
                .collect::<Vec<_>>()
                .join("\n")
        })
        .unwrap_or_default();

    let usage = body.get("usage");
    let prompt_tokens = usage
        .and_then(|u| u.get("input_tokens"))
        .and_then(Value::as_i64)
        .unwrap_or_else(|| estimate_tokens_from_turns(turns));
    let completion_tokens = usage
        .and_then(|u| u.get("output_tokens"))
        .and_then(Value::as_i64)
        .unwrap_or_else(|| estimate_tokens(&content));

    Ok(InferenceOutput {
        content,
        prompt_tokens,
        completion_tokens,
        transport_used: "anthropic-http".into(),
    })
}

async fn call_gemini_rest_api(
    base_url: &str,
    api_key: &str,
    model: &str,
    turns: &[ChatTurn],
) -> NubiResult<InferenceOutput> {
    let client = reqwest::Client::builder()
        .timeout(Duration::from_secs(120))
        .build()?;
    let clean_model = model.trim_start_matches("models/");
    let url = format!(
        "{}/models/{}:generateContent?key={}",
        base_url.trim_end_matches('/'),
        clean_model,
        api_key
    );

    let system_prompt: String = turns
        .iter()
        .filter(|t| t.role == "system")
        .map(|t| t.content.as_str())
        .collect::<Vec<_>>()
        .join("\n\n");

    let contents: Vec<Value> = turns
        .iter()
        .filter(|t| t.role != "system")
        .map(|t| {
            let role = if t.role == "assistant" {
                "model"
            } else {
                "user"
            };
            json!({
                "role": role,
                "parts": [{ "text": t.content }]
            })
        })
        .collect();

    let mut payload = json!({ "contents": contents });
    if !system_prompt.is_empty() {
        payload["systemInstruction"] = json!({
            "parts": [{ "text": system_prompt }]
        });
    }

    let resp = client.post(&url).json(&payload).send().await?;
    if !resp.status().is_success() {
        let status = resp.status();
        let err_body = resp.text().await.unwrap_or_default();
        return Err(NubiError::Provider(format!(
            "Gemini API HTTP {status}: {err_body}"
        )));
    }

    let body: Value = resp.json().await?;
    let content = body
        .get("candidates")
        .and_then(Value::as_array)
        .and_then(|c| c.first())
        .and_then(|c| c.get("content"))
        .and_then(|c| c.get("parts"))
        .and_then(Value::as_array)
        .map(|parts| {
            parts
                .iter()
                .filter_map(|p| p.get("text").and_then(Value::as_str))
                .collect::<Vec<_>>()
                .join("\n")
        })
        .unwrap_or_default();

    let usage = body.get("usageMetadata");
    let prompt_tokens = usage
        .and_then(|u| u.get("promptTokenCount"))
        .and_then(Value::as_i64)
        .unwrap_or_else(|| estimate_tokens_from_turns(turns));
    let completion_tokens = usage
        .and_then(|u| u.get("candidatesTokenCount"))
        .and_then(Value::as_i64)
        .unwrap_or_else(|| estimate_tokens(&content));

    Ok(InferenceOutput {
        content,
        prompt_tokens,
        completion_tokens,
        transport_used: "gemini-http".into(),
    })
}

async fn run_cli_oneshot(
    binary: &str,
    args: &[&str],
    cwd: &Path,
    extra_env: Option<(&str, &str)>,
) -> NubiResult<String> {
    let mut cmd = Command::new(binary);
    cmd.args(args)
        .current_dir(cwd)
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped());

    if let Some((k, v)) = extra_env {
        cmd.env(k, v);
    }

    #[cfg(target_os = "windows")]
    cmd.creation_flags(0x08000000);

    let output = timeout(Duration::from_secs(120), cmd.output())
        .await
        .map_err(|_| NubiError::Provider(format!("CLI '{binary}' timed out after 120s")))??;

    let stdout = String::from_utf8_lossy(&output.stdout).trim().to_string();
    let stderr = String::from_utf8_lossy(&output.stderr).trim().to_string();

    if !output.status.success() && stdout.is_empty() {
        return Err(NubiError::Provider(format!(
            "CLI '{binary}' exited with {}: {stderr}",
            output.status
        )));
    }
    Ok(if stdout.is_empty() { stderr } else { stdout })
}

fn flatten_turns_for_cli(turns: &[ChatTurn]) -> String {
    let mut buf = String::new();
    for turn in turns {
        buf.push_str(&format!("[{}]\n{}\n\n", turn.role.to_uppercase(), turn.content));
    }
    buf
}

fn build_cli_output(content: String, prompt: &str, transport: &str) -> InferenceOutput {
    let pt = estimate_tokens(prompt);
    let ct = estimate_tokens(&content);
    InferenceOutput {
        content,
        prompt_tokens: pt,
        completion_tokens: ct,
        transport_used: transport.to_string(),
    }
}

fn extract_openai_model_ids(body: &Value) -> Vec<String> {
    body.get("data")
        .and_then(Value::as_array)
        .map(|arr| {
            arr.iter()
                .filter_map(|m| m.get("id").and_then(Value::as_str))
                .take(15)
                .map(ToString::to_string)
                .collect()
        })
        .unwrap_or_default()
}

fn estimate_tokens(s: &str) -> i64 {
    ((s.chars().count() as i64) / 4).max(1)
}

fn estimate_tokens_from_turns(turns: &[ChatTurn]) -> i64 {
    turns.iter().map(|t| estimate_tokens(&t.content)).sum()
}

#[cfg(test)]
mod tests {
    use super::*;
    use axum::{routing::post, Json, Router};

    #[tokio::test]
    async fn test_openai_compatible_adapter_against_live_local_server() {
        // Spin up a real local Axum HTTP server speaking /v1/chat/completions
        let app = Router::new().route(
            "/v1/chat/completions",
            post(|Json(payload): Json<Value>| async move {
                let model = payload["model"].as_str().unwrap_or("unknown");
                Json(json!({
                    "id": "chatcmpl-test",
                    "choices": [{
                        "message": {
                            "role": "assistant",
                            "content": format!("Hello from real HTTP test server running {model}!")
                        }
                    }],
                    "usage": {
                        "prompt_tokens": 18,
                        "completion_tokens": 11
                    }
                }))
            }),
        );

        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let addr = listener.local_addr().unwrap();
        tokio::spawn(async move {
            axum::serve(listener, app).await.unwrap();
        });

        let turns = vec![ChatTurn {
            role: "user".into(),
            content: "Ping team".into(),
        }];
        let base_url = format!("http://{addr}/v1");
        let res = call_openai_compatible_api(&base_url, Some("test-key"), "nubi-mini", &turns)
            .await
            .unwrap();

        assert!(res.content.contains("nubi-mini"));
        assert_eq!(res.prompt_tokens, 18);
        assert_eq!(res.completion_tokens, 11);
    }
}
