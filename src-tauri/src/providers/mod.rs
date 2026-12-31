// Copyright 2026 Nubi Contributors
// SPDX-License-Identifier: Apache-2.0

//! Official AI provider adapters: health probes plus real inference turns over
//! official HTTP APIs (streamed), ACP stdio bridges and official non-interactive CLIs.
//! A chatbot subscription is never treated as API or CLI access.

mod cli;
mod stream;
mod wire;
#[cfg(test)]
mod tests;

use crate::models::{NubiError, NubiResult, ProviderConfig, ProviderHealthReport};
use crate::protocols::run_acp_stdio_prompt;
use crate::security::CredentialVault;
use chrono::Utc;
use reqwest::{Client, RequestBuilder, StatusCode};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::path::Path;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, OnceLock};
use std::time::Duration;

/// Default seconds to wait for the next chunk of a reply before giving up on a stalled model.
pub const DEFAULT_IDLE_TIMEOUT_SECS: i64 = 120;
/// Windows command lines stop well below CreateProcess's hard limit; keep CLI prompts safe.
const MAX_CLI_PROMPT_CHARS: usize = 28_000;
const PROBE_TIMEOUT: Duration = Duration::from_secs(6);

const HINT_LOCAL: &str = "Start the local server first, then try again.";
const HINT_OLLAMA: &str = "Start it with `ollama serve` (or open the Ollama app) and try again.";
const HINT_LM_STUDIO: &str = "Open LM Studio → Developer → Start Server, then try again.";

/// Receives each piece of a streamed answer as it arrives.
pub type DeltaSink<'a> = &'a (dyn Fn(&str) + Sync);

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
    /// True when the answer was cut short (stalled stream, size limit or a dropped connection).
    pub truncated: bool,
    /// True when the user stopped the turn; `content` then holds everything received so far.
    pub stopped: bool,
    pub first_token_ms: u64,
}

impl InferenceOutput {
    fn new(
        content: String,
        prompt_tokens: i64,
        completion_tokens: i64,
        transport_used: &str,
    ) -> Self {
        Self {
            content,
            prompt_tokens,
            completion_tokens,
            transport_used: transport_used.to_string(),
            truncated: false,
            stopped: false,
            first_token_ms: 0,
        }
    }
}

/// Cooperative "stop" flag shared between the UI and an in-flight provider turn.
/// The default token is never cancelled.
#[derive(Clone, Default)]
pub struct CancelToken(Arc<AtomicBool>,Arc<AtomicBool>,pub(crate) Option<String>);

impl CancelToken {
    pub fn pause(&self){self.1.store(true,Ordering::SeqCst);self.cancel();}
    pub fn paused(&self)->bool{self.1.load(Ordering::SeqCst)}
    pub fn resume_id(&self)->Option<&str>{self.2.as_deref()}
    pub fn cancel(&self) {
        self.0.store(true, Ordering::SeqCst);
    }

    pub fn is_cancelled(&self) -> bool {
        self.0.load(Ordering::SeqCst)
    }

    /// True when both tokens are flags for the very same turn.
    pub fn ptr_eq(&self, other: &CancelToken) -> bool {
        Arc::ptr_eq(&self.0, &other.0)
    }
}

fn cancelled_error() -> NubiError {
    NubiError::Cancelled
}

fn check(cancel: &CancelToken) -> NubiResult<()> {
    if cancel.is_cancelled() {
        Err(cancelled_error())
    } else {
        Ok(())
    }
}

/// Time and size guard rails for a single provider turn. There is deliberately no single
/// "total" request timeout for HTTP: a slow model may keep answering as long as it keeps
/// sending output; only silence ends the wait.
#[derive(Debug, Clone, Copy)]
pub struct TurnLimits {
    pub connect_timeout: Duration,
    /// Max silence between two chunks of a reply (also bounds the wait for the first token).
    pub idle_timeout: Duration,
    /// Hard cap for one turn, even when the model keeps streaming.
    pub total_timeout: Duration,
    /// Hard cap for one provider CLI process.
    pub cli_timeout: Duration,
    pub max_chars: usize,
    pub retry_base_delay: Duration,
    /// A failed attempt is only retried automatically when it failed within this window:
    /// repeating a failure the user already waited minutes for would just repeat the wait.
    pub retry_window: Duration,
}

impl Default for TurnLimits {
    fn default() -> Self {
        Self {
            connect_timeout: Duration::from_secs(10),
            idle_timeout: Duration::from_secs(DEFAULT_IDLE_TIMEOUT_SECS as u64),
            total_timeout: Duration::from_secs(600),
            cli_timeout: Duration::from_secs(300),
            max_chars: 300_000,
            retry_base_delay: Duration::from_millis(1200),
            retry_window: Duration::from_secs(20),
        }
    }
}

impl TurnLimits {
    /// Limits for one provider, honouring the user's idle-timeout setting (15s – 1h).
    pub fn for_provider(provider: &ProviderConfig) -> Self {
        let secs = provider.idle_timeout_secs.clamp(15, 3600) as u64;
        Self {
            idle_timeout: Duration::from_secs(secs),
            ..Self::default()
        }
    }
}

fn provider_err(message: impl Into<String>) -> NubiError {
    NubiError::Provider(message.into())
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

/// One shared connection pool for every provider call, so repeated turns reuse TLS connections.
fn http_client() -> &'static Client {
    static CLIENT: OnceLock<Client> = OnceLock::new();
    CLIENT.get_or_init(|| {
        Client::builder()
            .connect_timeout(Duration::from_secs(10))
            .pool_idle_timeout(Duration::from_secs(90))
            .user_agent(concat!("Nubi/", env!("CARGO_PKG_VERSION")))
            .build()
            .unwrap_or_default()
    })
}

fn host_label(base_url: &str) -> String {
    match reqwest::Url::parse(base_url.trim_end_matches('/')) {
        Ok(url) => url
            .host_str()
            .map(|host| match url.port() {
                Some(port) => format!("{host}:{port}"),
                None => host.to_string(),
            })
            .unwrap_or_else(|| base_url.to_string()),
        Err(_) => base_url.to_string(),
    }
}

fn is_loopback(host: &str) -> bool {
    host.starts_with("127.0.0.1") || host.starts_with("localhost") || host.starts_with("[::1]")
}

/// Help text for a server that is not running; only meaningful for localhost endpoints.
fn local_hint(base_url: &str, specific: Option<&'static str>) -> Option<&'static str> {
    if is_loopback(&host_label(base_url)) {
        specific.or(Some(HINT_LOCAL))
    } else {
        None
    }
}

fn is_auth_failure(status: StatusCode) -> bool {
    matches!(status.as_u16(), 401 | 402 | 403)
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum ProviderFailureKind {
    BillingRequired,
    ModelBlocked,
    AuthInvalid,
    ModelUnavailable,
    ProviderUnavailable,
}

impl ProviderFailureKind {
    pub fn code(self) -> &'static str {
        match self {
            Self::BillingRequired => "billing_required",
            Self::ModelBlocked => "model_blocked",
            Self::AuthInvalid => "auth_invalid",
            Self::ModelUnavailable => "model_unavailable",
            Self::ProviderUnavailable => "provider_unavailable",
        }
    }
}

pub fn classify_provider_error(err: &NubiError) -> Option<ProviderFailureKind> {
    let NubiError::Provider(msg) = err else {
        return None;
    };
    let lower = msg.to_lowercase();
    if lower.contains("http 402")
        || lower.contains("402 payment required")
        || lower.contains("requires credits")
        || lower.contains("payment or credits required")
        || lower.contains("insufficient credits")
        || lower.contains("insufficient_quota")
        || lower.contains("exceeded your current quota")
        || lower.contains("credit balance")
        || lower.contains("add credits")
        || lower.contains("billing required")
        || lower.contains("spend limit")
        || lower.contains("no credits")
    {
        return Some(ProviderFailureKind::BillingRequired);
    }
    if lower.contains("http 403")
        || lower.contains("blocked for your api key")
        || lower.contains("model is not available")
        || lower.contains("model not allowed")
        || lower.contains("not allowed to use this model")
        || lower.contains("not authorized for model")
        || lower.contains("region not supported")
        || lower.contains("access denied")
        || lower.contains("policy violation")
        || lower.contains("not enabled for your")
        || lower.contains("decommissioned")
        || lower.contains("model is blocked")
    {
        return Some(ProviderFailureKind::ModelBlocked);
    }
    if lower.contains("http 401")
        || lower.contains("needs an api key")
        || lower.contains("needs valid authentication")
        || lower.contains("check the api key")
        || lower.contains("invalid api key")
        || lower.contains("unauthorized")
    {
        return Some(ProviderFailureKind::AuthInvalid);
    }
    if lower.contains("http 404")
        || lower.contains("model_not_found")
        || lower.contains("model not found")
        || lower.contains("no model is configured")
    {
        return Some(ProviderFailureKind::ModelUnavailable);
    }
    if lower.contains("is disabled")
        || lower.contains("is switched off")
        || lower.contains("is offline")
        || lower.contains("no ai connection is ready")
        || lower.contains("is not set up")
        || lower.contains("was not found on path")
        || lower.contains("needs the official")
        || lower.contains("needs the `")
    {
        return Some(ProviderFailureKind::ProviderUnavailable);
    }
    None
}

fn extract_openai_model_ids(body: &Value) -> Vec<String> {
    body.get("data")
        .and_then(Value::as_array)
        .map(|models| {
            models
                .iter()
                .filter_map(|m| m.get("id").and_then(Value::as_str))
                .take(15)
                .map(ToString::to_string)
                .collect()
        })
        .unwrap_or_default()
}

fn ollama_model_names(body: &Value) -> Vec<String> {
    body.pointer("/models")
        .and_then(Value::as_array)
        .map(|models| {
            models
                .iter()
                .filter_map(|m| m.get("name").and_then(Value::as_str))
                .take(30)
                .map(ToString::to_string)
                .collect()
        })
        .unwrap_or_default()
}

/// Chat-capable Gemini model ids (`models/` prefix stripped, embedding models left out).
fn gemini_model_names(body: &Value) -> Vec<String> {
    body.get("models")
        .and_then(Value::as_array)
        .map(|models| {
            models
                .iter()
                .filter(|m| {
                    m.get("supportedGenerationMethods")
                        .and_then(Value::as_array)
                        .map(|methods| {
                            methods
                                .iter()
                                .any(|method| method.as_str() == Some("generateContent"))
                        })
                        .unwrap_or(true)
                })
                .filter_map(|m| m.get("name").and_then(Value::as_str))
                .map(|name| name.trim_start_matches("models/").to_string())
                .take(15)
                .collect()
        })
        .unwrap_or_default()
}

// ---------------------------------------------------------------------------
// Health probes
// ---------------------------------------------------------------------------

enum Probe {
    Json(Value),
    Failed(StatusCode),
    Unreachable(String),
}

/// Sends one probe request with a fixed overall budget, so a dead endpoint never hangs the UI.
async fn probe_json(request: RequestBuilder) -> Probe {
    tokio::time::timeout(PROBE_TIMEOUT, async {
        match request.send().await {
            Ok(resp) => {
                let status = resp.status();
                let body = resp.text().await.unwrap_or_default();
                if status.is_success() {
                    Probe::Json(serde_json::from_str(&body).unwrap_or(Value::Null))
                } else {
                    Probe::Failed(status)
                }
            }
            Err(e) => Probe::Unreachable(stream::transport_message(&e, "the endpoint", None)),
        }
    })
    .await
    .unwrap_or(Probe::Unreachable(
        "no answer within 6 seconds".into(),
    ))
}

/// Confirms a located CLI actually starts. Presence on PATH is not treated as a working install.
pub(crate) async fn confirm_cli(bin: &str) -> Result<String, String> {
    confirm_cli_args(bin, &["--version"]).await
}

async fn confirm_cli_args(bin: &str, args: &[&str]) -> Result<String, String> {
    confirm_cli_args_with(bin, args, false).await
}

async fn confirm_cli_success(bin: &str, args: &[&str]) -> Result<String, String> {
    confirm_cli_args_with(bin, args, true).await
}

async fn confirm_cli_args_with(bin: &str, args: &[&str], require_success: bool) -> Result<String, String> {
    let mut command = crate::protocols::cli_command(bin, args.iter()).map_err(|err| err.to_string())?;
    command
        .stdin(std::process::Stdio::null())
        .stdout(std::process::Stdio::piped())
        .stderr(std::process::Stdio::piped())
        .kill_on_drop(true);
    match tokio::time::timeout(Duration::from_secs(if cfg!(windows) { 20 } else { 8 }), command.output()).await {
        Ok(Ok(output)) => {
            let text = if output.stdout.is_empty() {
                String::from_utf8_lossy(&output.stderr)
            } else {
                String::from_utf8_lossy(&output.stdout)
            };
            let line = text.lines().next().unwrap_or("").trim();
            if output.status.success() || (!require_success && !line.is_empty()) {
                Ok(line.chars().take(120).collect())
            } else {
                Err(format!("CLI exited with {}", output.status))
            }
        }
        Ok(Err(error)) => Err(error.to_string()),
        Err(_) => Err("CLI check timed out".into()),
    }
}

/// Verifies the official interface of supported AI providers:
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
    let client = http_client();
    let base = provider.base_url.trim_end_matches('/').to_string();
    let host = host_label(&base);
    let name = provider.display_name.as_str();

    let report = |reachable: bool, auth_ready: bool, protocol: &str, models: Vec<String>, summary: String| {
        ProviderHealthReport {
            provider_id: provider.id.clone(),
            reachable,
            auth_ready,
            binary_found: binary_found.clone(),
            protocol: protocol.into(),
            summary,
            available_models: models,
            checked_at: checked_at.clone(),
        }
    };

    // "Is this stored API key actually accepted?" for OpenAI-style and Anthropic-style APIs.
    async fn verify_key(
        report: &(dyn Fn(bool, bool, &str, Vec<String>, String) -> ProviderHealthReport + Sync),
        request: RequestBuilder,
        protocol: &'static str,
        name: &str,
        host: &str,
        default_model: &str,
    ) -> ProviderHealthReport {
        match probe_json(request).await {
            Probe::Json(body) => report(
                true,
                true,
                protocol,
                extract_openai_model_ids(&body),
                format!("{name} accepted the API key."),
            ),
            Probe::Failed(status) if status.as_u16() == 402 => report(
                true,
                false,
                protocol,
                vec![],
                format!("{name} requires credits or billing (HTTP 402). Pick a free model or add credits in your provider account."),
            ),
            Probe::Failed(status) if is_auth_failure(status) => report(
                true,
                false,
                protocol,
                vec![],
                format!("{name} rejected the API key or blocked access (HTTP {status}). Check the key and model permissions."),
            ),
            Probe::Failed(status) => report(
                true,
                true,
                protocol,
                vec![default_model.to_string()],
                format!(
                    "{name} answered HTTP {status} to /models. Use Test Conversation to confirm chat works."
                ),
            ),
            Probe::Unreachable(why) => {
                report(false, true, protocol, vec![], format!("Could not reach {host}: {why}"))
            }
        }
    }

    match provider.id.as_str() {
        "ollama" => match probe_json(client.get(format!("{base}/api/tags"))).await {
            Probe::Json(body) => {
                let models = ollama_model_names(&body);
                let count = models.len();
                report(
                    true,
                    count > 0,
                    "Ollama Native HTTP (/api/chat)",
                    models,
                    format!("Ollama is running at {host} with {count} local model(s)."),
                )
            }
            Probe::Failed(status) => report(
                false,
                false,
                "Ollama Native HTTP (/api/chat)",
                vec![],
                format!("Something at {host} answered HTTP {status} to /api/tags. Is that Ollama?"),
            ),
            Probe::Unreachable(why) => report(
                false,
                true,
                "Ollama Native HTTP (/api/chat)",
                vec![],
                if binary_found.is_some() {
                    format!("Ollama is installed but its server is not running at {host} ({why}). {HINT_OLLAMA}")
                } else {
                    format!("Ollama is not running at {host} ({why}). Install it from ollama.com and run `ollama serve`.")
                },
            ),
        },
        "lm-studio" => match probe_json(client.get(format!("{base}/models"))).await {
            Probe::Json(body) => {
                let models = extract_openai_model_ids(&body);
                let count = models.len();
                report(
                    true,
                    count > 0,
                    "LM Studio OpenAI-Compatible HTTP",
                    models,
                    format!("LM Studio's local server is running at {host} with {count} model(s)."),
                )
            }
            Probe::Failed(status) => report(
                false,
                false,
                "LM Studio OpenAI-Compatible HTTP",
                vec![],
                format!(
                    "Something at {host} answered HTTP {status} to /models. Use Test Conversation to confirm chat works."
                ),
            ),
            Probe::Unreachable(why) => report(
                false,
                true,
                "LM Studio OpenAI-Compatible HTTP",
                vec![],
                format!("LM Studio's local server is not running at {host} ({why}). {HINT_LM_STUDIO}"),
            ),
        },
        "gemini" => {
            let protocol = "Google Gemini Official REST API (v1beta)";
            if let Some(key) = secret.as_deref() {
                let request = client
                    .get(format!("{base}/models"))
                    .header("x-goog-api-key", key);
                return match probe_json(request).await {
                    Probe::Json(body) => {
                        let models = gemini_model_names(&body);
                        report(true, true, protocol, models, "Gemini accepted the API key.".into())
                    }
                    Probe::Failed(status) if status.as_u16() == 402 => report(
                        true,
                        false,
                        protocol,
                        vec![],
                        "Gemini requires credits or billing (HTTP 402). Pick a free model or check billing in Google AI Studio.".into(),
                    ),
                    Probe::Failed(status) if is_auth_failure(status) => report(
                        true,
                        false,
                        protocol,
                        vec![],
                        format!("Gemini rejected the API key or blocked access (HTTP {status}). Check the key and model permissions."),
                    ),
                    Probe::Failed(status) => report(
                        true,
                        true,
                        protocol,
                        vec![provider.default_model.clone()],
                        format!(
                            "Gemini answered HTTP {status} to /models. Use Test Conversation to confirm chat works."
                        ),
                    ),
                    Probe::Unreachable(why) => report(
                        false,
                        true,
                        protocol,
                        vec![],
                        format!("Could not reach the Gemini API at {host}: {why}"),
                    ),
                };
            }
            if let Some(bin) = binary_found.clone() {
                return match confirm_cli(&bin).await {
                    Ok(version) => report(
                        true,
                        false,
                        "Gemini CLI Native ACP (`gemini --acp`)",
                        vec![provider.default_model.clone()],
                        format!("Gemini CLI responded ({version}) at {bin}. Run Test Conversation to verify account login before marking ready."),
                    ),
                    Err(why) => report(
                        true,
                        false,
                        "Gemini CLI Native ACP (`gemini --acp`)",
                        vec![],
                        format!("Gemini CLI found at {bin} but did not respond: {why}"),
                    ),
                };
            }
            report(
                false,
                false,
                "Gemini REST API / Gemini CLI ACP",
                vec![],
                "Add a GEMINI_API_KEY or install `@google/gemini-cli` (`gemini`).".into(),
            )
        }
        "claude-code" => {
            if let Some(bin) = binary_found.clone() {
                return match confirm_cli(&bin).await {
                    Ok(version) => report(
                        true,
                        false,
                        "Claude Code Official CLI (`claude -p`) / ACP",
                        vec![provider.default_model.clone()],
                        format!("Claude Code CLI responded ({version}) at {bin}. Run Test Conversation to verify account or API login before marking ready."),
                    ),
                    Err(why) => report(
                        true,
                        false,
                        "Claude Code Official CLI (`claude -p`) / ACP",
                        vec![],
                        format!("Claude Code CLI found at {bin} but did not respond: {why}"),
                    ),
                };
            }
            if let Some(key) = secret.as_deref() {
                let request = client
                    .get(format!("{base}/models"))
                    .header("x-api-key", key)
                    .header("anthropic-version", "2023-06-01");
                return verify_key(
                    &report,
                    request,
                    "Anthropic Official Messages API (/v1/messages)",
                    name,
                    &host,
                    &provider.default_model,
                )
                .await;
            }
            report(
                false,
                false,
                "Claude Code CLI / Anthropic Messages API",
                vec![],
                "Install Claude Code (`claude`) and log in, or add an ANTHROPIC_API_KEY.".into(),
            )
        }
        "openai-codex" => {
            if let Some(bin) = binary_found.clone().filter(|_| provider.auth_mode == "cli_account") {
                return match confirm_cli_success(&bin, &["login", "status"]).await {
                    Ok(_) => report(
                        true, true, "OpenAI Codex CLI",
                        vec![provider.default_model.clone()],
                        "Codex login confirmed. Test a conversation to verify access to the model.".into(),
                    ),
                    Err(why) => report(
                        true,
                        false,
                        "OpenAI Codex Official CLI (`@openai/codex`)",
                        vec![],
                        format!("Could not confirm a Codex login ({why}). Run codex login, then check again."),
                    ),
                };
            }
            if let Some(key) = secret.as_deref() {
                let request = client.get(format!("{base}/models")).bearer_auth(key);
                return verify_key(
                    &report,
                    request,
                    "OpenAI Official REST API (/v1/chat/completions)",
                    name,
                    &host,
                    &provider.default_model,
                )
                .await;
            }
            report(
                false,
                false,
                "OpenAI Codex CLI / OpenAI REST API",
                vec![],
                "Install `@openai/codex` (`codex`) and log in, or add an OPENAI_API_KEY.".into(),
            )
        }
        "github-copilot" => {
            let copilot_cli = locate_binary("github-copilot-cli").or_else(|| binary_found.clone());
            if let Some(bin) = copilot_cli {
                return match confirm_cli(&bin).await {
                    Ok(version) => {
                        let logged_in = confirm_cli_success(&bin, &["auth", "status"]).await.is_ok();
                        report(
                            true,
                            logged_in,
                            "GitHub Copilot CLI (`gh copilot`) / GitHub Models API",
                            if logged_in {
                                vec![provider.default_model.clone()]
                            } else {
                                vec![]
                            },
                            if logged_in {
                                format!("GitHub CLI responded ({version}) at {bin} and `gh auth status` succeeded.")
                            } else {
                                format!("GitHub CLI responded ({version}) at {bin}, but `gh auth status` did not confirm a signed-in account.")
                            },
                        )
                    }
                    Err(why) => report(
                        true,
                        false,
                        "GitHub Copilot CLI (`gh copilot`) / GitHub Models API",
                        vec![],
                        format!("GitHub CLI found at {bin} but did not respond: {why}"),
                    ),
                };
            }
            if let Some(key) = secret.as_deref() {
                let request = client.get(format!("{base}/models")).bearer_auth(key);
                return verify_key(
                    &report,
                    request,
                    "GitHub Models API (OpenAI-compatible)",
                    name,
                    &host,
                    &provider.default_model,
                )
                .await;
            }
            report(
                false,
                false,
                "GitHub Copilot CLI / GitHub Models API",
                vec![],
                "Install the GitHub CLI (`gh auth login`) or add a GitHub token.".into(),
            )
        }
        "grok" => {
            if let Some(bin) = locate_binary("grok") {
                return match confirm_cli(&bin).await {
                    Ok(version) => report(
                        true,
                        false,
                        "Grok Build Official CLI (`grok -p`)",
                        vec![provider.default_model.clone()],
                        format!("Grok CLI responded ({version}) at {bin}. Run Test Conversation to verify CLI login or XAI_API_KEY before marking ready."),
                    ),
                    Err(why) => report(
                        true,
                        false,
                        "Grok Build Official CLI (`grok -p`)",
                        vec![],
                        format!("Grok CLI found at {bin} but did not respond: {why}"),
                    ),
                };
            }
            let protocol = "xAI / Grok OpenAI-Compatible REST (/v1/chat/completions)";
            let Some(key) = secret.as_deref() else {
                return report(
                    false,
                    false,
                    protocol,
                    vec![],
                    "Install the official `grok` CLI and sign in, or add an xAI API key. A Grok chat subscription does not include API access.".into(),
                );
            };
            let request = client.get(format!("{base}/models")).bearer_auth(key);
            return match probe_json(request).await {
                Probe::Json(body) => {
                    let models = extract_openai_model_ids(&body);
                    let count = models.len();
                    report(
                        true,
                        true,
                        protocol,
                        models,
                        format!("Connected to {host}; the API key was accepted ({count} models)."),
                    )
                }
                Probe::Failed(status) if status.as_u16() == 402 => report(
                    true,
                    false,
                    protocol,
                    vec![],
                    format!("{name} requires credits or billing (HTTP 402). Pick a free model or add credits in your provider account."),
                ),
                Probe::Failed(status) if is_auth_failure(status) => report(
                    true,
                    false,
                    protocol,
                    vec![],
                    format!("{name} rejected the API key or blocked access (HTTP {status}). Check the key and model permissions."),
                ),
                Probe::Failed(status) => report(
                    true,
                    true,
                    protocol,
                    vec![provider.default_model.clone()],
                    format!("The endpoint at {host} answered HTTP {status} to /models. Use Test Conversation to confirm chat works."),
                ),
                Probe::Unreachable(why) => report(
                    false,
                    true,
                    protocol,
                    vec![],
                    format!("Could not reach {host}: {why}"),
                ),
            };
        }
        "kimi-code" => {
            if let Some(bin) = locate_binary("kimi") {
                return match confirm_cli(&bin).await {
                    Ok(version) => report(
                        true,
                        false,
                        "Kimi Code Official CLI (`kimi -p`)",
                        vec![provider.default_model.clone()],
                        format!("Kimi Code CLI responded ({version}) at {bin}. Run Test Conversation to verify login or Moonshot API key before marking ready."),
                    ),
                    Err(why) => report(
                        true,
                        false,
                        "Kimi Code Official CLI (`kimi -p`)",
                        vec![],
                        format!("Kimi Code CLI found at {bin} but did not respond: {why}"),
                    ),
                };
            }
            let Some(key) = secret.as_deref() else {
                return report(
                    false,
                    false,
                    "Kimi Code CLI / Moonshot OpenAI-compatible API",
                    vec![],
                    "Install Kimi Code CLI (`kimi`) or add a Moonshot API key from platform.moonshot.ai.".into(),
                );
            };
            let request = client.get(format!("{base}/models")).bearer_auth(key);
            return verify_key(
                &report,
                request,
                "Moonshot OpenAI-compatible REST (/v1/chat/completions)",
                name,
                &host,
                &provider.default_model,
            )
            .await;
        }
        "antigravity" => {
            if let Some(bin) = locate_binary("agy") {
                return match confirm_cli(&bin).await {
                    Ok(version) => report(
                        true,
                        false,
                        "Google Antigravity Official CLI (`agy -p`)",
                        vec![provider.default_model.clone()],
                        format!("Antigravity CLI responded ({version}) at {bin}. Run Test Conversation to verify Google account sign-in before marking ready."),
                    ),
                    Err(why) => report(
                        true,
                        false,
                        "Google Antigravity Official CLI (`agy -p`)",
                        vec![],
                        format!("Antigravity CLI found at {bin} but did not respond: {why}"),
                    ),
                };
            }
            return report(
                false,
                false,
                "Google Antigravity CLI",
                vec![],
                "Install the official Antigravity CLI (`agy`) from antigravity.google and sign in. A Gemini chat subscription is not CLI access.".into(),
            );
        }
        "cursor" | "hermes-agent" | "opencode" | "zcode" => {
            let binary = if provider.id == "cursor" {
                binary_found.clone().or_else(|| locate_binary("agent"))
            } else {
                binary_found.clone()
            };
            let protocol = format!("{name} Official CLI / HTTP API");
            if let Some(bin) = binary {
                return match confirm_cli(&bin).await {
                    Ok(version) => report(
                        true,
                        false,
                        &protocol,
                        vec![provider.default_model.clone()],
                        format!("{name} CLI responded ({version}) at {bin}. Run Test Conversation to verify sign-in before marking ready."),
                    ),
                    Err(why) => report(
                        true,
                        false,
                        &protocol,
                        vec![],
                        format!("{name} CLI found at {bin} but did not respond: {why}"),
                    ),
                };
            }
            if let Some(key) = secret.as_deref() {
                let request = client.get(format!("{base}/models")).bearer_auth(key);
                return match probe_json(request).await {
                    Probe::Json(body) => report(
                        true,
                        true,
                        &protocol,
                        extract_openai_model_ids(&body),
                        format!("{name} accepted the API key."),
                    ),
                    Probe::Failed(status) if status.as_u16() == 402 => report(
                        true,
                        false,
                        &protocol,
                        vec![],
                        format!("{name} requires credits or billing (HTTP 402). Pick a free model or add credits in your provider account."),
                    ),
                    Probe::Failed(status) if is_auth_failure(status) => report(
                        true,
                        false,
                        &protocol,
                        vec![],
                        format!("{name} rejected the API key or blocked access (HTTP {status}). Check the key and model permissions."),
                    ),
                    _ => report(
                        true,
                        true,
                        &protocol,
                        vec![provider.default_model.clone()],
                        format!(
                            "{name} has an API key stored. Use Test Conversation to confirm chat works."
                        ),
                    ),
                };
            }
            report(
                false,
                false,
                &protocol,
                vec![],
                format!(
                    "Install the `{}` CLI on PATH, or add an API key and endpoint.",
                    provider.binary_command
                ),
            )
        }
        _ => {
            // Grok (xAI) and generic OpenAI-compatible endpoints.
            let protocol = "OpenAI-Compatible REST (/v1/chat/completions)";
            let Some(key) = secret.as_deref() else {
                return report(
                    false,
                    false,
                    protocol,
                    vec![],
                    format!("Add your {name} API key in AI Providers."),
                );
            };
            let request = client.get(format!("{base}/models")).bearer_auth(key);
            match probe_json(request).await {
                Probe::Json(body) => {
                    let models = extract_openai_model_ids(&body);
                    let count = models.len();
                    report(
                        true,
                        true,
                        protocol,
                        models,
                        format!("Connected to {host}; the API key was accepted ({count} models)."),
                    )
                }
                Probe::Failed(status) if status.as_u16() == 402 => report(
                    true,
                    false,
                    protocol,
                    vec![],
                    format!("{name} requires credits or billing (HTTP 402). Pick a free model or add credits in your provider account."),
                ),
                Probe::Failed(status) if is_auth_failure(status) => report(
                    true,
                    false,
                    protocol,
                    vec![],
                    format!("{name} rejected the API key or blocked access (HTTP {status}). Check the key and model permissions."),
                ),
                Probe::Failed(status) => report(
                    true,
                    true,
                    protocol,
                    vec![provider.default_model.clone()],
                    format!(
                        "The endpoint at {host} answered HTTP {status} to /models. Use Test Conversation to confirm chat works."
                    ),
                ),
                Probe::Unreachable(why) => report(
                    false,
                    true,
                    protocol,
                    vec![],
                    format!("Could not reach {host}: {why}"),
                ),
            }
        }
    }
}

// ---------------------------------------------------------------------------
// Turn execution
// ---------------------------------------------------------------------------

/// Executes a real inference turn against the agent's configured provider adapter.
/// Supports official HTTP APIs (streamed), ACP stdio bridges, and official non-interactive CLI
/// harnesses. `on_delta` receives each piece of the answer as it arrives, for live display.
pub async fn execute_provider_turn(
    provider: &ProviderConfig,
    model_override: &str,
    turns: &[ChatTurn],
    workspace_dir: &Path,
    vault: &CredentialVault,
    cancel: &CancelToken,
    on_delta: DeltaSink<'_>,
) -> NubiResult<InferenceOutput> {
    execute_provider_turn_with_native_tools(
        provider,
        model_override,
        turns,
        workspace_dir,
        vault,
        None,
        cancel,
        on_delta,
    )
    .await
}

pub async fn execute_provider_turn_with_native_tools(
    provider: &ProviderConfig,
    model_override: &str,
    turns: &[ChatTurn],
    workspace_dir: &Path,
    vault: &CredentialVault,
    native_tools: Option<&[Value]>,
    cancel: &CancelToken,
    on_delta: DeltaSink<'_>,
) -> NubiResult<InferenceOutput> {
    if !provider.enabled {
        return Err(provider_err(format!(
            "{} is switched off. Enable it in AI Providers.",
            provider.display_name
        )));
    }
    check(cancel)?;

    let model = if model_override.trim().is_empty() {
        provider.default_model.as_str()
    } else {
        model_override.trim()
    };
    let secret = vault
        .get_secret(&format!("provider:{}", provider.id))?
        .filter(|s| !s.trim().is_empty());
    let limits = TurnLimits::for_provider(provider);
    let base = provider.base_url.trim().to_string();
    let key_required = || {
        provider_err(format!(
            "{} needs an API key. Add one under AI Providers.",
            provider.display_name
        ))
    };

    match provider.id.as_str() {
        "ollama" => {
            wire::call_ollama_api_with_tools(&base, model, turns, limits, cancel, native_tools, on_delta).await
        }
        "lm-studio" => {
            wire::call_openai_compatible_api_with_tools(
                &base,
                None,
                model,
                turns,
                Some(HINT_LM_STUDIO),
                limits,
                cancel,
                native_tools,
                on_delta,
            )
            .await
        }
        "grok" => {
            if let Some(bin) = locate_binary("grok") {
                let prompt = cli::fit_cli_prompt(&cli::flatten_turns_for_cli(turns));
                let env = secret.as_deref().map(|key| ("XAI_API_KEY", key));
                let out = cli::run_cli_prompt(
                    cli::CLI_GROK,
                    &bin,
                    &prompt,
                    workspace_dir,
                    env,
                    limits,
                    cancel,
                )
                .await?;
                return Ok(cli::build_cli_output(out, &prompt, "grok-cli"));
            }
            let key = secret.as_deref().ok_or_else(key_required)?;
            wire::call_openai_compatible_api_with_tools(
                &base,
                Some(key),
                model,
                turns,
                None,
                limits,
                cancel,
                native_tools,
                on_delta,
            )
            .await
        }
        "openai-compatible" => {
            let key = secret.as_deref().ok_or_else(key_required)?;
            wire::call_openai_compatible_api_with_tools(
                &base,
                Some(key),
                model,
                turns,
                None,
                limits,
                cancel,
                native_tools,
                on_delta,
            )
            .await
        }
        "kimi-code" => {
            if let Some(bin) = locate_binary("kimi") {
                let prompt = cli::fit_cli_prompt(&cli::flatten_turns_for_cli(turns));
                let env = secret.as_deref().map(|key| ("MOONSHOT_API_KEY", key));
                let out = cli::run_cli_prompt(
                    cli::CLI_KIMI,
                    &bin,
                    &prompt,
                    workspace_dir,
                    env,
                    limits,
                    cancel,
                )
                .await?;
                return Ok(cli::build_cli_output(out, &prompt, "kimi-cli"));
            }
            let key = secret.as_deref().ok_or_else(key_required)?;
            wire::call_openai_compatible_api_with_tools(
                &base,
                Some(key),
                model,
                turns,
                None,
                limits,
                cancel,
                native_tools,
                on_delta,
            )
            .await
        }
        "antigravity" => {
            let bin = locate_binary("agy").ok_or_else(|| {
                provider_err("Antigravity needs the official `agy` CLI installed and signed in.")
            })?;
            let prompt = cli::fit_cli_prompt(&cli::flatten_turns_for_cli(turns));
            let out = cli::run_cli_prompt(
                cli::CLI_ANTIGRAVITY,
                &bin,
                &prompt,
                workspace_dir,
                None,
                limits,
                cancel,
            )
            .await?;
            Ok(cli::build_cli_output(out, &prompt, "antigravity-cli"))
        }
        "gemini" => {
            if let Some(key) = secret.as_deref() {
                return wire::call_gemini_rest_api_with_tools(
                    &base,
                    key,
                    model,
                    turns,
                    limits,
                    cancel,
                    native_tools,
                    on_delta,
                )
                .await;
            }
            if let Some(bin) = locate_binary(&provider.binary_command) {
                let prompt = cli::fit_cli_prompt(&cli::flatten_turns_for_cli(turns));
                // Try Gemini CLI native ACP first, fallback to headless `-p`.
                if let Ok(acp_out) =
                    run_acp_stdio_prompt(&bin, &["--acp".to_string()], workspace_dir, &prompt).await
                {
                    if !acp_out.trim().is_empty() {
                        return Ok(cli::build_cli_output(acp_out, &prompt, "gemini-acp"));
                    }
                }
                let out = cli::run_cli_prompt(
                    cli::CLI_GEMINI,
                    &bin,
                    &prompt,
                    workspace_dir,
                    None,
                    limits,
                    cancel,
                )
                .await?;
                return Ok(cli::build_cli_output(out, &prompt, "gemini-cli"));
            }
            Err(provider_err("Gemini is not set up: add a GEMINI_API_KEY or install `@google/gemini-cli`."))
        }
        "claude-code" => {
            if provider.auth_mode == "cli_account" {
                if let Some(bin) = locate_binary(&provider.binary_command) {
                    let prompt = cli::fit_cli_prompt(&cli::flatten_turns_for_cli(turns));
                    let env = secret.as_deref().map(|key| ("ANTHROPIC_API_KEY", key));
                    let out = cli::run_cli_prompt(
                        cli::CLI_CLAUDE,
                        &bin,
                        &prompt,
                        workspace_dir,
                        env,
                        limits,
                        cancel,
                    )
                    .await?;
                    return Ok(cli::build_cli_output(out, &prompt, "claude-code-cli"));
                }
            }
            if let Some(key) = secret.as_deref() {
                return wire::call_anthropic_messages_api_with_tools(
                    &base,
                    key,
                    model,
                    turns,
                    limits,
                    cancel,
                    native_tools,
                    on_delta,
                )
                .await;
            }
            Err(provider_err("Claude Code needs the `claude` CLI logged in, or an ANTHROPIC_API_KEY."))
        }
        "openai-codex" => {
            if provider.auth_mode == "cli_account" {
                if let Some(bin) = locate_binary(&provider.binary_command) {
                    let prompt = cli::fit_cli_prompt(&cli::flatten_turns_for_cli(turns));
                    let env = secret.as_deref().map(|key| ("OPENAI_API_KEY", key));
                    let out = cli::run_cli_prompt(
                        cli::CLI_CODEX,
                        &bin,
                        &prompt,
                        workspace_dir,
                        env,
                        limits,
                        cancel,
                    )
                    .await?;
                    return Ok(cli::build_cli_output(out, &prompt, "openai-codex-cli"));
                }
            }
            if let Some(key) = secret.as_deref() {
                return wire::call_openai_compatible_api_with_tools(
                    &base,
                    Some(key),
                    model,
                    turns,
                    None,
                    limits,
                    cancel,
                    native_tools,
                    on_delta,
                )
                .await;
            }
            Err(provider_err("OpenAI Codex needs the `@openai/codex` CLI (`codex login`) or an OPENAI_API_KEY."))
        }
        "github-copilot" => {
            if let Some(key) = secret.as_deref() {
                return wire::call_openai_compatible_api_with_tools(
                    &base,
                    Some(key),
                    model,
                    turns,
                    None,
                    limits,
                    cancel,
                    native_tools,
                    on_delta,
                )
                .await;
            }
            if let Some(bin) = locate_binary(&provider.binary_command) {
                let prompt = cli::fit_cli_prompt(&cli::flatten_turns_for_cli(turns));
                let out = cli::run_cli_prompt(
                    cli::CLI_GH_COPILOT,
                    &bin,
                    &prompt,
                    workspace_dir,
                    None,
                    limits,
                    cancel,
                )
                .await?;
                return Ok(cli::build_cli_output(out, &prompt, "gh-copilot-cli"));
            }
            Err(provider_err("GitHub Copilot needs the `gh` CLI with the Copilot extension, or a GitHub token."))
        }
        "cursor" => {
            let bin = locate_binary(&provider.binary_command)
                .or_else(|| locate_binary("agent"))
                .ok_or_else(|| {
                    provider_err("Cursor Agent CLI (`cursor-agent` / `agent`) was not found on PATH.")
                })?;
            let prompt = cli::fit_cli_prompt(&cli::flatten_turns_for_cli(turns));
            let env = secret.as_deref().map(|key| ("CURSOR_API_KEY", key));
            let out = cli::run_cli_prompt(cli::CLI_CURSOR, &bin, &prompt, workspace_dir, env, limits, cancel)
                .await?;
            Ok(cli::build_cli_output(out, &prompt, "cursor-agent-cli"))
        }
        "opencode" => {
            if let Some(bin) = locate_binary(&provider.binary_command) {
                let prompt = cli::fit_cli_prompt(&cli::flatten_turns_for_cli(turns));
                let out = cli::run_cli_prompt(
                    cli::CLI_OPENCODE,
                    &bin,
                    &prompt,
                    workspace_dir,
                    None,
                    limits,
                    cancel,
                )
                .await?;
                return Ok(cli::build_cli_output(out, &prompt, "opencode-cli"));
            }
            if secret.is_some() {
                return wire::call_openai_compatible_api_with_tools(
                    &base,
                    secret.as_deref(),
                    model,
                    turns,
                    None,
                    limits,
                    cancel,
                    native_tools,
                    on_delta,
                )
                .await;
            }
            Err(provider_err("OpenCode needs the `opencode` CLI or an API key with an HTTP endpoint."))
        }
        "hermes-agent" => {
            if let Some(bin) = locate_binary(&provider.binary_command) {
                let prompt = cli::fit_cli_prompt(&cli::flatten_turns_for_cli(turns));
                let out = cli::run_cli_prompt(
                    cli::CLI_HERMES,
                    &bin,
                    &prompt,
                    workspace_dir,
                    None,
                    limits,
                    cancel,
                )
                .await?;
                return Ok(cli::build_cli_output(out, &prompt, "hermes-cli"));
            }
            wire::call_openai_compatible_api_with_tools(
                &base,
                secret.as_deref(),
                model,
                turns,
                None,
                limits,
                cancel,
                native_tools,
                on_delta,
            )
            .await
        }
        "zcode" => {
            if let Some(bin) = locate_binary(&provider.binary_command) {
                let prompt = cli::fit_cli_prompt(&cli::flatten_turns_for_cli(turns));
                let out = cli::run_cli_prompt(cli::CLI_ZCODE, &bin, &prompt, workspace_dir, None, limits, cancel)
                    .await?;
                return Ok(cli::build_cli_output(out, &prompt, "zcode-cli"));
            }
            let key = secret
                .as_deref()
                .ok_or_else(|| provider_err("ZCode needs the `zcode` CLI or a Z.ai / GLM API key."))?;
            wire::call_openai_compatible_api_with_tools(&base, Some(key), model, turns, None, limits, cancel, native_tools, on_delta)
                .await
        }
        other => Err(provider_err(format!("Unknown provider ID: {other}"))),
    }
}

fn estimate_tokens(text: &str) -> i64 {
    (text.chars().count() as i64 / 4).max(1)
}

fn estimate_tokens_from_turns(turns: &[ChatTurn]) -> i64 {
    turns.iter().map(|t| estimate_tokens(&t.content)).sum()
}
