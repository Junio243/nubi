// Copyright 2026 Nubi Contributors
// SPDX-License-Identifier: Apache-2.0

//! Official CLI harness adapters: runs a provider's non-interactive CLI with the flattened
//! conversation, safely for both native executables and Windows script shims.

use super::{cancelled_error, estimate_tokens, provider_err, ChatTurn, InferenceOutput, MAX_CLI_PROMPT_CHARS, TurnLimits};
use crate::models::NubiResult;
use crate::protocols::{cli_command, is_script_shim};
use std::path::Path;
use std::process::Stdio;
use std::time::{Duration, Instant};
use tokio::io::{AsyncReadExt, AsyncWriteExt};

const MAX_CLI_OUTPUT_BYTES: u64 = 16 * 1024 * 1024;
const POLL_TICK: Duration = Duration::from_millis(250);
const MAX_ERROR_TAIL_CHARS: usize = 400;

/// How a provider CLI expects to receive the flattened conversation. `argument_flags` precede
/// the prompt when it travels as a command-line argument; `stdin_flags` are used when Nubi must
/// pipe the prompt instead (Windows `.cmd` shims, where long or special-character arguments break).
pub(crate) struct CliPromptSpec {
    argument_flags: &'static [&'static str],
    stdin_flags: Option<&'static [&'static str]>,
}

pub(crate) const CLI_GEMINI: CliPromptSpec = CliPromptSpec {
    argument_flags: &["-p"],
    stdin_flags: Some(&["-p"]),
};
pub(crate) const CLI_CLAUDE: CliPromptSpec = CliPromptSpec {
    argument_flags: &["-p", "--output-format", "text"],
    stdin_flags: Some(&["-p", "--output-format", "text"]),
};
pub(crate) const CLI_CODEX: CliPromptSpec = CliPromptSpec {
    argument_flags: &["exec", "--ephemeral", "--sandbox", "read-only", "--skip-git-repo-check"],
    stdin_flags: Some(&["exec", "--ephemeral", "--sandbox", "read-only", "--skip-git-repo-check", "-"]),
};
pub(crate) const CLI_GH_COPILOT: CliPromptSpec = CliPromptSpec {
    argument_flags: &["copilot", "explain"],
    stdin_flags: None,
};
pub(crate) const CLI_CURSOR: CliPromptSpec = CliPromptSpec {
    argument_flags: &["-p"],
    stdin_flags: None,
};
pub(crate) const CLI_OPENCODE: CliPromptSpec = CliPromptSpec {
    argument_flags: &["run"],
    stdin_flags: None,
};
pub(crate) const CLI_HERMES: CliPromptSpec = CliPromptSpec {
    argument_flags: &["run"],
    stdin_flags: None,
};
pub(crate) const CLI_ZCODE: CliPromptSpec = CliPromptSpec {
    argument_flags: &["-p"],
    stdin_flags: None,
};
pub(crate) const CLI_GROK: CliPromptSpec = CliPromptSpec {
    argument_flags: &["-p"],
    stdin_flags: Some(&["-p"]),
};
pub(crate) const CLI_KIMI: CliPromptSpec = CliPromptSpec {
    argument_flags: &["-p"],
    stdin_flags: Some(&["-p"]),
};
pub(crate) const CLI_ANTIGRAVITY: CliPromptSpec = CliPromptSpec {
    argument_flags: &["-p"],
    stdin_flags: Some(&["-p"]),
};

/// Renders the conversation as one plain-text prompt for CLIs that take a single prompt.
pub(crate) fn flatten_turns_for_cli(turns: &[ChatTurn]) -> String {
    let mut prompt = String::new();
    for turn in turns {
        prompt.push_str(&format!("[{}]\n{}\n\n", turn.role.to_uppercase(), turn.content));
    }
    prompt
}

/// Keeps a CLI prompt inside command-line limits by trimming the middle of the transcript,
/// always preserving the system prompt at the top and the newest messages at the bottom.
pub(crate) fn fit_cli_prompt(prompt: &str) -> String {
    let total = prompt.chars().count();
    if total <= MAX_CLI_PROMPT_CHARS {
        return prompt.to_string();
    }
    let head_len = MAX_CLI_PROMPT_CHARS / 3;
    let tail_len = MAX_CLI_PROMPT_CHARS - head_len;
    let head: String = prompt.chars().take(head_len).collect();
    let tail: String = prompt.chars().skip(total - tail_len).collect();
    format!("{head}\n[...older messages trimmed to fit the command line...]\n\n{tail}")
}

/// Runs one non-interactive CLI turn and returns its answer text.
#[allow(clippy::too_many_arguments)]
pub(crate) async fn run_cli_prompt(
    spec: CliPromptSpec,
    binary: &str,
    prompt: &str,
    cwd: &Path,
    extra_env: Option<(&str, &str)>,
    limits: TurnLimits,
    cancel: &super::CancelToken,
) -> NubiResult<String> {
    // Codex reads a potentially long, private conversation from stdin. An agent
    // workspace is not a Git checkout and must never be persistently trusted.
    let (mut args, stdin_payload) = if is_script_shim(binary) || spec.argument_flags == CLI_CODEX.argument_flags {
        match spec.stdin_flags {
            Some(flags) => (
                flags.iter().map(|flag| (*flag).to_string()).collect::<Vec<_>>(),
                Some(prompt),
            ),
            None => {
                return Err(provider_err(format!(
                    "`{binary}` is a Windows script shim, which Nubi can only drive when the CLI reads its prompt from stdin. Add an API key for this provider in AI Providers, or install its native executable."
                )))
            }
        }
    } else {
        let mut args: Vec<String> = spec
            .argument_flags
            .iter()
            .map(|flag| (*flag).to_string())
            .collect();
        args.push(prompt.to_string());
        (args, None)
    };
    if let Some(extra) = official_mcp_flags(binary, cwd) {
        args.extend(extra);
    }
    let arg_refs: Vec<&str> = args.iter().map(String::as_str).collect();
    run_cli_oneshot(binary, &arg_refs, cwd, extra_env, stdin_payload, limits, cancel).await
}

fn official_mcp_flags(binary: &str, cwd: &Path) -> Option<Vec<String>> {
    // Diagnostics have no associated agent and must not install any MCP config.
    if !cwd.file_name()?.to_str()?.starts_with("agent-") {
        return None;
    }
    let name = Path::new(binary)
        .file_name()
        .and_then(|n| n.to_str())
        .unwrap_or(binary)
        .to_lowercase();
    let provider = if name.contains("claude") {
        "claude-code"
    } else if name.contains("codex") {
        "openai-codex"
    } else if name.contains("gemini") {
        "gemini"
    } else if name.contains("cursor") || name == "agent" {
        "cursor"
    } else if name.contains("opencode") {
        "opencode"
    } else if name.contains("hermes") {
        "hermes-agent"
    } else {
        return None;
    };
    let data_dir = cwd
        .parent()
        .and_then(|workspaces| workspaces.parent())
        .unwrap_or(cwd);
    let agent_id = cwd
        .file_name()
        .and_then(|n| n.to_str())
        .unwrap_or("agent");
    let (command, mcp_args) =
        crate::mcp_host::mcp_config_for_cli(provider, &data_dir.to_string_lossy(), agent_id)?;
    crate::mcp_host::install_cli_mcp(provider, cwd, data_dir, &command, &mcp_args).ok()
}

async fn run_cli_oneshot(
    binary: &str,
    args: &[&str],
    cwd: &Path,
    extra_env: Option<(&str, &str)>,
    stdin_payload: Option<&str>,
    limits: TurnLimits,
    cancel: &super::CancelToken,
) -> NubiResult<String> {
    let mut cmd = cli_command(binary, args.iter())?;
    cmd.current_dir(cwd)
        .stdin(if stdin_payload.is_some() {
            Stdio::piped()
        } else {
            Stdio::null()
        })
        .stdout(Stdio::piped())
        .stderr(Stdio::piped());
    if let Some((key, value)) = extra_env {
        cmd.env(key, value);
    }

    let mut child = cmd
        .spawn()
        .map_err(|e| provider_err(format!("Could not start `{binary}`: {e}")))?;

    if let Some(payload) = stdin_payload {
        if let Some(mut stdin) = child.stdin.take() {
            let payload = payload.as_bytes().to_vec();
            tokio::spawn(async move {
                let _ = stdin.write_all(&payload).await;
                let _ = stdin.shutdown().await;
            });
        }
    }

    // Drain both pipes concurrently so a chatty CLI can never deadlock on a full pipe.
    let stdout = child.stdout.take().map(|pipe| tokio::spawn(read_capped(pipe)));
    let stderr = child.stderr.take().map(|pipe| tokio::spawn(read_capped(pipe)));

    let started = Instant::now();
    let status = loop {
        tokio::select! {
            status = child.wait() => break status?,
            _ = tokio::time::sleep(POLL_TICK) => {
                if cancel.is_cancelled() {
                    let _ = child.kill().await;
                    return Err(cancelled_error());
                }
                if started.elapsed() >= limits.cli_timeout {
                    let _ = child.kill().await;
                    return Err(provider_err(format!(
                        "`{binary}` was stopped after {}s without finishing.",
                        limits.cli_timeout.as_secs()
                    )));
                }
            }
        }
    };

    let stdout = match stdout {
        Some(task) => task.await.unwrap_or_default(),
        None => Vec::new(),
    };
    let stderr = match stderr {
        Some(task) => task.await.unwrap_or_default(),
        None => Vec::new(),
    };
    let stdout = String::from_utf8_lossy(&stdout).trim().to_string();
    let stderr = String::from_utf8_lossy(&stderr).trim().to_string();

    if !status.success() {
        let detail = tail(&stderr, MAX_ERROR_TAIL_CHARS);
        let detail = if detail.is_empty() {
            "no error output".to_string()
        } else {
            detail
        };
        return Err(provider_err(format!(
            "`{binary}` exited with {status}: {detail} (make sure the CLI is installed and logged in)"
        )));
    }
    if stdout.is_empty() {
        return Err(provider_err("The CLI finished without returning an answer."));
    }
    Ok(stdout)
}

async fn read_capped(pipe: impl tokio::io::AsyncRead + Send + Unpin) -> Vec<u8> {
    let mut buffer = Vec::new();
    let _ = pipe.take(MAX_CLI_OUTPUT_BYTES).read_to_end(&mut buffer).await;
    buffer
}

fn tail(text: &str, max_chars: usize) -> String {
    let total = text.chars().count();
    if total <= max_chars {
        text.to_string()
    } else {
        text.chars().skip(total - max_chars).collect()
    }
}

pub(crate) fn build_cli_output(content: String, prompt: &str, transport: &str) -> InferenceOutput {
    let completion_tokens = estimate_tokens(&content);
    InferenceOutput::new(content, estimate_tokens(prompt), completion_tokens, transport)
}
