// Copyright 2026 Nubi Contributors
// SPDX-License-Identifier: Apache-2.0

use crate::models::*;
use crate::providers::CancelToken;
use crate::sandbox::{self, SandboxSetup};
use crate::workspace::WorkspaceManager;
use base64::Engine;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::io::Cursor;
use std::path::Path;
use std::process::Stdio;
use std::time::Instant;
use sysinfo::{Pid, ProcessesToUpdate, System};
use tokio::io::AsyncReadExt;
use tokio::process::Command;
use tokio::time::{timeout, Duration};

const TERMINAL_TIMEOUT_SECS: u64 = 60;

/// Executes a shell command inside a real OS sandbox confined to the agent's workspace:
/// file writes outside the workspace/private temp dir are refused (Landlock on Linux,
/// Seatbelt on macOS), the process tree dies with the sandbox (Job Object on Windows), and
/// the child sees a sanitized environment instead of Nubi's own. See `sandbox.rs`.
pub async fn run_workspace_terminal(
    workspace_dir: &Path,
    command_line: &str,
) -> NubiResult<TerminalExecResult> {
    run_workspace_terminal_cancellable(workspace_dir, command_line, &CancelToken::default()).await
}

pub async fn run_workspace_terminal_cancellable(
    workspace_dir: &Path,
    command_line: &str,
    cancel: &CancelToken,
) -> NubiResult<TerminalExecResult> {
    if command_line.trim().is_empty() {
        return Err(NubiError::Validation("Command cannot be empty".into()));
    }
    std::fs::create_dir_all(workspace_dir)?;
    let mut setup = sandbox::prepare(workspace_dir)?;
    let started = Instant::now();

    let mut cmd = build_confined_shell(command_line, &setup)?;

    let mut child = cmd.kill_on_drop(true)
        .spawn()
        .map_err(|e| NubiError::Provider(format!("Could not start the terminal: {e}")))?;
    if let Err(error) = sandbox::attach(&mut setup, &child) {
        child.kill().await?;
        return Err(error);
    }

    // Drain both pipes concurrently so a chatty command can never deadlock on a full pipe,
    // and cap what it may hand back so output cannot exhaust memory.
    let stdout_pipe = child.stdout.take().map(|p| tokio::spawn(read_capped(p)));
    let stderr_pipe = child.stderr.take().map(|p| tokio::spawn(read_capped(p)));

    let (status, cancelled) = tokio::select! {
        _ = wait_for_cancel(cancel) => {
            sandbox::terminate(&setup, &mut child).await;
            (child.wait().await?, true)
        }
        result = timeout(Duration::from_secs(TERMINAL_TIMEOUT_SECS), child.wait()) => match result {
            Ok(status) => (status?, false),
            Err(_elapsed) => {
            sandbox::terminate(&setup, &mut child).await;
            return Err(NubiError::Provider(format!(
                "Terminal command timed out after {TERMINAL_TIMEOUT_SECS}s and was stopped"
            )));
            }
        }
    };

    let stdout = collect_pipe(stdout_pipe).await;
    let stderr = collect_pipe(stderr_pipe).await;

    let result = TerminalExecResult {
        command: command_line.to_string(),
        cwd: workspace_dir.to_string_lossy().to_string(),
        exit_code: status.code().unwrap_or(-1),
        stdout,
        stderr,
        duration_ms: started.elapsed().as_millis(),
        cancelled,
        sandbox: setup.mode.to_string(),
    };
    Ok(result)
}

async fn wait_for_cancel(cancel: &CancelToken) {
    while !cancel.is_cancelled() {
        tokio::time::sleep(Duration::from_millis(100)).await;
    }
}

/// Builds the platform shell command wrapped in the OS sandbox launcher (macOS Seatbelt).
fn build_confined_shell(command_line: &str, setup: &SandboxSetup) -> NubiResult<Command> {
    #[cfg(target_os = "windows")]
    let (program, args): (&str, Vec<String>) = (
        "powershell.exe",
        vec![
            "-NoProfile".into(),
            "-NonInteractive".into(),
            "-Command".into(),
            command_line.to_string(),
        ],
    );

    #[cfg(not(target_os = "windows"))]
    let (program, args): (&str, Vec<String>) = ("sh", vec!["-c".into(), command_line.to_string()]);

    let mut cmd = match sandbox::seatbelt_argv(setup) {
        Some((launcher, launcher_args)) => {
            let mut c = Command::new(launcher);
            c.args(launcher_args).arg(program).args(args);
            c
        }
        None => {
            let mut c = Command::new(program);
            c.args(args);
            c
        }
    };

    cmd.current_dir(setup.workspace_path())
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped());
    sandbox::configure(&mut cmd, setup);

    #[cfg(target_os = "windows")]
    cmd.creation_flags(0x08000000); // CREATE_NO_WINDOW

    Ok(cmd)
}

async fn read_capped(pipe: impl tokio::io::AsyncRead + Send + Unpin) -> Vec<u8> {
    let mut buffer = Vec::new();
    let _ = pipe
        .take(sandbox::MAX_STREAM_BYTES)
        .read_to_end(&mut buffer)
        .await;
    buffer
}

async fn collect_pipe(task: Option<tokio::task::JoinHandle<Vec<u8>>>) -> String {
    let bytes = match task {
        Some(task) => task.await.unwrap_or_default(),
        None => Vec::new(),
    };
    String::from_utf8_lossy(&bytes).to_string()
}

/// Captures lightweight CPU & RAM telemetry to monitor Nubi's low resource footprint.
pub fn read_system_snapshot() -> SystemSnapshot {
    let mut sys = System::new();
    sys.refresh_cpu_usage();
    sys.refresh_memory();
    let pid = Pid::from_u32(std::process::id());
    sys.refresh_processes(ProcessesToUpdate::Some(&[pid]), true);

    let process_memory_mb = sys
        .process(pid)
        .map(|p| p.memory() as f64 / (1024.0 * 1024.0))
        .unwrap_or(0.0);

    SystemSnapshot {
        cpu_usage_percent: sys.global_cpu_usage(),
        process_memory_mb: (process_memory_mb * 10.0).round() / 10.0,
        total_system_memory_mb: sys.total_memory() / (1024 * 1024),
        os_name: System::name().unwrap_or_else(|| std::env::consts::OS.to_string()),
        arch: std::env::consts::ARCH.to_string(),
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ComputerActionOutput {
    pub action: String,
    pub summary: String,
    pub text_data: Option<String>,
    pub image_base64: Option<String>,
}

/// Executes an authorized computer control operation (screenshot capture, clipboard read/write,
/// open URL/application, or active environment inspection). Caller MUST verify user permission first!
pub fn execute_authorized_computer_action(
    action: &str,
    payload: Option<&str>,
) -> NubiResult<ComputerActionOutput> {
    match action {
        "capture_screen" => {
            let screens = screenshots::Screen::all()
                .map_err(|e| NubiError::Provider(format!("Screen enumeration failed: {e}")))?;
            let primary = screens
                .first()
                .ok_or_else(|| NubiError::NotFound("No display screen detected".into()))?;
            let image = primary
                .capture()
                .map_err(|e| NubiError::Provider(format!("Screen capture failed: {e}")))?;

            let width = image.width();
            let height = image.height();
            let rgba = image.into_raw();

            let mut png_bytes = Vec::new();
            {
                let mut encoder = png::Encoder::new(Cursor::new(&mut png_bytes), width, height);
                encoder.set_color(png::ColorType::Rgba);
                encoder.set_depth(png::BitDepth::Eight);
                let mut writer = encoder
                    .write_header()
                    .map_err(|e| NubiError::Provider(format!("PNG encode header error: {e}")))?;
                writer
                    .write_image_data(&rgba)
                    .map_err(|e| NubiError::Provider(format!("PNG encode data error: {e}")))?;
            }
            let encoded = base64::engine::general_purpose::STANDARD.encode(&png_bytes);
            Ok(ComputerActionOutput {
                action: "capture_screen".into(),
                summary: format!("Captured primary display ({width}x{height})"),
                text_data: None,
                image_base64: Some(format!("data:image/png;base64,{encoded}")),
            })
        }
        "clipboard_read" => {
            let mut cb = arboard::Clipboard::new()
                .map_err(|e| NubiError::Provider(format!("Clipboard unavailable: {e}")))?;
            let text = cb.get_text().unwrap_or_default();
            Ok(ComputerActionOutput {
                action: "clipboard_read".into(),
                summary: format!("Read {} chars from system clipboard", text.len()),
                text_data: Some(text),
                image_base64: None,
            })
        }
        "clipboard_write" => {
            let content = payload.unwrap_or_default();
            let mut cb = arboard::Clipboard::new()
                .map_err(|e| NubiError::Provider(format!("Clipboard unavailable: {e}")))?;
            cb.set_text(content.to_string())
                .map_err(|e| NubiError::Provider(format!("Clipboard write failed: {e}")))?;
            Ok(ComputerActionOutput {
                action: "clipboard_write".into(),
                summary: format!("Copied {} chars to system clipboard", content.len()),
                text_data: Some(content.to_string()),
                image_base64: None,
            })
        }
        "system_metrics" => {
            let snap = read_system_snapshot();
            Ok(ComputerActionOutput {
                action: "system_metrics".into(),
                summary: format!(
                    "{} ({}) — Nubi RAM: {:.1} MB / {} MB",
                    snap.os_name, snap.arch, snap.process_memory_mb, snap.total_system_memory_mb
                ),
                text_data: Some(serde_json::to_string_pretty(&snap)?),
                image_base64: None,
            })
        }
        other => Err(NubiError::Validation(format!(
            "Unsupported computer control action: {other}"
        ))),
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BrowserPageExtract {
    pub url: String,
    pub status_code: u16,
    pub title: String,
    pub text_preview: String,
}

/// Fetches and extracts readable text and title from a web URL so agents and the integrated
/// browser inspector can read live documentation and web pages without heavy headless browsers.
pub async fn inspect_web_url(url: &str) -> NubiResult<BrowserPageExtract> {
    let trimmed = url.trim();
    if !trimmed.starts_with("http://") && !trimmed.starts_with("https://") {
        return Err(NubiError::Validation(
            "URL must start with http:// or https://".into(),
        ));
    }
    let client = reqwest::Client::builder()
        .timeout(Duration::from_secs(15))
        .redirect(reqwest::redirect::Policy::none())
        .user_agent("NubiDesktopBrowser/0.1")
        .build()?;
    let resp = client.get(trimmed).send().await?;
    let status_code = resp.status().as_u16();
    let html = resp.text().await.unwrap_or_default();

    let title = extract_tag_inner(&html, "title").unwrap_or_else(|| trimmed.to_string());
    let plain = strip_html_tags(&html);
    let preview: String = plain.chars().take(6000).collect();

    Ok(BrowserPageExtract {
        url: trimmed.to_string(),
        status_code,
        title,
        text_preview: preview,
    })
}

fn extract_tag_inner(html: &str, tag: &str) -> Option<String> {
    let lower = html.to_ascii_lowercase();
    let open = format!("<{tag}");
    let close = format!("</{tag}>");
    let start_tag = lower.find(&open)?;
    let gt = lower[start_tag..].find('>')? + start_tag + 1;
    let end = lower[gt..].find(&close)? + gt;
    Some(html[gt..end].trim().to_string())
}

fn strip_html_tags(html: &str) -> String {
    let mut out = String::with_capacity(html.len() / 2);
    let mut in_tag = false;
    let mut last_space = false;
    for ch in html.chars() {
        match ch {
            '<' => in_tag = true,
            '>' => {
                in_tag = false;
                if !last_space {
                    out.push(' ');
                    last_space = true;
                }
            }
            c if !in_tag => {
                if c.is_whitespace() {
                    if !last_space {
                        out.push(' ');
                        last_space = true;
                    }
                } else {
                    out.push(c);
                    last_space = false;
                }
            }
            _ => {}
        }
    }
    out.trim().to_string()
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct GitHubIssueOrPr {
    pub number: i64,
    pub title: String,
    pub state: String,
    pub html_url: String,
    pub user: String,
    pub is_pull_request: bool,
}

fn validate_github_repo(repo_full_name: &str) -> NubiResult<String> {
    let clean = repo_full_name.trim().trim_matches('/');
    let mut parts = clean.split('/');
    let (Some(owner), Some(repo), None) = (parts.next(), parts.next(), parts.next()) else {
        return Err(NubiError::Validation(
            "Repository must be in 'owner/repo' format".into(),
        ));
    };
    let valid_segment = |s: &str| {
        !s.is_empty()
            && !s.starts_with('.')
            && !s.contains("..")
            && s.bytes()
                .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'-' | b'_' | b'.'))
    };
    if !valid_segment(owner) || !valid_segment(repo) {
        return Err(NubiError::Validation(
            "Repository name contains invalid characters".into(),
        ));
    }
    Ok(format!("{owner}/{repo}"))
}

/// Official GitHub REST API v3 integration: lists repository issues & PRs or creates an issue.
pub async fn github_list_repo_items(
    repo_full_name: &str,
    github_token: Option<&str>,
) -> NubiResult<Vec<GitHubIssueOrPr>> {
    let clean = validate_github_repo(repo_full_name)?;
    let url = format!("https://api.github.com/repos/{clean}/issues?per_page=20&state=open");
    let client = reqwest::Client::builder()
        .timeout(Duration::from_secs(15))
        .user_agent("Nubi-Desktop-Agent/0.1")
        .build()?;

    let mut req = client
        .get(&url)
        .header("Accept", "application/vnd.github+json");
    if let Some(tok) = github_token.filter(|s| !s.trim().is_empty()) {
        req = req.bearer_auth(tok);
    }

    let resp = req.send().await?;
    if !resp.status().is_success() {
        let status = resp.status();
        let txt = resp.text().await.unwrap_or_default();
        return Err(NubiError::Provider(format!("GitHub API {status}: {txt}")));
    }
    let arr: Vec<Value> = resp.json().await?;
    Ok(arr
        .into_iter()
        .map(|item| GitHubIssueOrPr {
            number: item.get("number").and_then(Value::as_i64).unwrap_or(0),
            title: item
                .get("title")
                .and_then(Value::as_str)
                .unwrap_or("")
                .to_string(),
            state: item
                .get("state")
                .and_then(Value::as_str)
                .unwrap_or("open")
                .to_string(),
            html_url: item
                .get("html_url")
                .and_then(Value::as_str)
                .unwrap_or("")
                .to_string(),
            user: item
                .get("user")
                .and_then(|u| u.get("login"))
                .and_then(Value::as_str)
                .unwrap_or("unknown")
                .to_string(),
            is_pull_request: item.get("pull_request").is_some(),
        })
        .collect())
}

pub async fn github_create_issue(
    repo_full_name: &str,
    title: &str,
    body: &str,
    github_token: &str,
) -> NubiResult<GitHubIssueOrPr> {
    let clean = validate_github_repo(repo_full_name)?;
    let url = format!("https://api.github.com/repos/{clean}/issues");
    let client = reqwest::Client::builder()
        .timeout(Duration::from_secs(15))
        .user_agent("Nubi-Desktop-Agent/0.1")
        .build()?;

    let resp = client
        .post(&url)
        .header("Accept", "application/vnd.github+json")
        .bearer_auth(github_token)
        .json(&json!({ "title": title, "body": body }))
        .send()
        .await?;

    if !resp.status().is_success() {
        let status = resp.status();
        let txt = resp.text().await.unwrap_or_default();
        return Err(NubiError::Provider(format!("GitHub API {status}: {txt}")));
    }
    let item: Value = resp.json().await?;
    Ok(GitHubIssueOrPr {
        number: item.get("number").and_then(Value::as_i64).unwrap_or(0),
        title: item
            .get("title")
            .and_then(Value::as_str)
            .unwrap_or(title)
            .to_string(),
        state: item
            .get("state")
            .and_then(Value::as_str)
            .unwrap_or("open")
            .to_string(),
        html_url: item
            .get("html_url")
            .and_then(Value::as_str)
            .unwrap_or("")
            .to_string(),
        user: item
            .get("user")
            .and_then(|u| u.get("login"))
            .and_then(Value::as_str)
            .unwrap_or("nubi")
            .to_string(),
        is_pull_request: false,
    })
}

/// Runs enabled plugins matching `hook_event`, passing JSON event payload via stdin.
pub async fn run_plugin_hooks(
    plugins: &[PluginEntry],
    hook_event: &str,
    payload: &Value,
    workspaces: &WorkspaceManager,
) -> Vec<String> {
    let mut logs = Vec::new();
    for plugin in plugins
        .iter()
        .filter(|p| p.enabled && p.hook_event == hook_event)
    {
        if plugin.entrypoint_command.trim().is_empty() {
            continue;
        }
        let payload_str = payload.to_string();
        let mut cmd = if cfg!(target_os = "windows") {
            let mut c = Command::new("powershell.exe");
            c.args(["-NoProfile", "-Command", &plugin.entrypoint_command]);
            c
        } else {
            let mut c = Command::new("sh");
            c.args(["-c", &plugin.entrypoint_command]);
            c
        };
        cmd.current_dir(workspaces.base_dir())
            .env("NUBI_PLUGIN_EVENT", hook_event)
            .env("NUBI_PLUGIN_PAYLOAD", &payload_str)
            .stdout(Stdio::piped())
            .stderr(Stdio::piped());

        #[cfg(target_os = "windows")]
        cmd.creation_flags(0x08000000);

        if let Ok(Ok(out)) = timeout(Duration::from_secs(10), cmd.output()).await {
            let text = String::from_utf8_lossy(&out.stdout).trim().to_string();
            if !text.is_empty() {
                logs.push(format!("[Plugin {}] {}", plugin.name, text));
            }
        }
    }
    logs
}

#[cfg(test)]
mod tests {
    use super::*;

    #[tokio::test]
    async fn terminal_runs_inside_the_os_sandbox_and_reports_it() {
        std::env::remove_var("NUBI_TERMINAL_NO_SANDBOX");
        let dir = tempfile::tempdir().unwrap();
        let result = run_workspace_terminal(dir.path(), "echo nubi-sandboxed")
            .await
            .expect("sandboxed terminal ran");
        assert_eq!(result.exit_code, 0);
        assert!(result.stdout.contains("nubi-sandboxed"));
        assert!(
            !result.sandbox.is_empty() && !result.sandbox.contains("unsandboxed"),
            "the terminal must report a real confinement layer, got: {}",
            result.sandbox
        );
    }

    #[tokio::test]
    async fn terminal_rejects_empty_commands() {
        let dir = tempfile::tempdir().unwrap();
        assert!(run_workspace_terminal(dir.path(), "   ").await.is_err());
    }

    #[tokio::test]
    async fn terminal_cancellation_stops_the_process_and_keeps_partial_output() {
        std::env::remove_var("NUBI_TERMINAL_NO_SANDBOX");
        let dir = tempfile::tempdir().unwrap();
        let cancel = CancelToken::default();
        let marker = dir.path().join("terminal-started.marker");
        let marker_path = marker.to_string_lossy();
        let command = if cfg!(target_os = "windows") {
            format!(
                "[Console]::Out.WriteLine('before'); [Console]::Out.Flush(); [IO.File]::WriteAllText('{}','ready'); Start-Sleep -Seconds 10",
                marker_path.replace('\'', "''")
            )
        } else {
            format!(
                "printf before; touch '{}'; sleep 10",
                marker_path.replace('\'', "'\\''")
            )
        };
        let command_cancel = cancel.clone();
        let workspace = dir.path().to_path_buf();
        let command_task = tokio::spawn(async move {
            run_workspace_terminal_cancellable(&workspace, &command, &command_cancel).await
        });
        let started = tokio::time::timeout(Duration::from_secs(8), async {
            while !marker.exists() {
                tokio::time::sleep(Duration::from_millis(50)).await;
            }
        })
        .await
        .is_ok();
        cancel.cancel();

        let result = command_task
            .await
            .expect("terminal task should finish")
            .expect("cancelled terminal returns captured partial output");

        assert!(started, "terminal did not reach its readiness marker");
        assert!(result.cancelled);
        assert!(
            result.stdout.contains("before"),
            "stdout: {:?}, stderr: {:?}",
            result.stdout,
            result.stderr
        );
        assert!(result.duration_ms < 5_000);
    }

    #[tokio::test]
    async fn terminal_returns_output_from_nonzero_exit() {
        std::env::remove_var("NUBI_TERMINAL_NO_SANDBOX");
        let dir = tempfile::tempdir().unwrap();
        let command = if cfg!(target_os = "windows") {
            "Write-Output before; [Console]::Error.WriteLine('diagnostic'); exit 7"
        } else {
            "printf before; printf diagnostic >&2; exit 7"
        };

        let result = run_workspace_terminal(dir.path(), command)
            .await
            .expect("nonzero exit should preserve its output");

        assert_eq!(result.exit_code, 7);
        assert!(result.stdout.contains("before"));
        assert!(result.stderr.contains("diagnostic"));
        assert!(!result.cancelled);
    }

    #[test]
    fn github_repo_validation_accepts_owner_repo_and_rejects_traversal() {
        assert_eq!(validate_github_repo("Junio243/nubi").unwrap(), "Junio243/nubi");
        assert_eq!(validate_github_repo(" /org-1/repo_2.js/ ").unwrap(), "org-1/repo_2.js");
        assert!(validate_github_repo("invalid").is_err());
        assert!(validate_github_repo("a/b/c").is_err());
        assert!(validate_github_repo("../secret").is_err());
        assert!(validate_github_repo("owner/repo?foo=bar").is_err());
        assert!(validate_github_repo("owner/repo#frag").is_err());
        assert!(validate_github_repo("owner/re..po").is_err());
    }
}
