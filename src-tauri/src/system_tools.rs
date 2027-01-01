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
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::process::Command;
use tokio::sync::mpsc::UnboundedReceiver;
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
    run_workspace_terminal_session(workspace_dir, workspace_dir, command_line, cancel, None, &|_, _| {}).await
}

pub async fn run_workspace_terminal_session(
    workspace_dir: &Path,
    cwd: &Path,
    command_line: &str,
    cancel: &CancelToken,
    stdin_rx: Option<UnboundedReceiver<String>>,
    on_chunk: &(dyn Fn(&str, &str) + Send + Sync),
) -> NubiResult<TerminalExecResult> {
    if command_line.trim().is_empty() {
        return Err(NubiError::Validation("Command cannot be empty".into()));
    }
    std::fs::create_dir_all(workspace_dir)?;
    let workspace = workspace_dir.canonicalize().unwrap_or_else(|_| workspace_dir.to_path_buf());
    let cwd = confine_cwd(&workspace, cwd)?;
    let mut setup = sandbox::prepare(workspace_dir)?;
    let started = Instant::now();
    let marker = format!("__NUBI_PWD_{}__", uuid::Uuid::new_v4().simple());
    let wrapped = wrap_command_with_cwd(&workspace, &cwd, command_line, &marker);

    let mut cmd = build_confined_shell(&wrapped, &setup, stdin_rx.is_some())?;

    let mut child = cmd.kill_on_drop(true)
        .spawn()
        .map_err(|e| NubiError::Provider(format!("Could not start the terminal: {e}")))?;
    if let Err(error) = sandbox::attach(&mut setup, &child) {
        child.kill().await?;
        return Err(error);
    }

    let stdout_pipe = child.stdout.take();
    let stderr_pipe = child.stderr.take();
    let mut stdin = child.stdin.take();
    let (tx, mut rx) = tokio::sync::mpsc::unbounded_channel::<(String, String)>();
    let stdout_task = child_stream(stdout_pipe, tx.clone(), "stdout");
    let stderr_task = child_stream(stderr_pipe, tx, "stderr");

    if let (Some(mut input), Some(mut rx_in)) = (stdin.take(), stdin_rx) {
        tokio::spawn(async move {
            while let Some(line) = rx_in.recv().await {
                if input.write_all(line.as_bytes()).await.is_err() {
                    break;
                }
                if !line.ends_with('\n') && input.write_all(b"\n").await.is_err() {
                    break;
                }
                let _ = input.flush().await;
            }
        });
    }

    let pump = async {
        let mut pending = String::new();
        let mut finished = false;
        while let Some((stream, chunk)) = rx.recv().await {
            if stream != "stdout" {
                on_chunk(&stream, &chunk);
            } else if !finished {
                finished = emit_visible_stdout(&mut pending, &chunk, &marker, |text| on_chunk("stdout", text));
            }
        }
        if !finished && !pending.is_empty() {
            on_chunk("stdout", &pending);
        }
    };

    let wait = async {
        tokio::select! {
            _ = wait_for_cancel(cancel) => {
                sandbox::terminate(&setup, &mut child).await;
                Ok::<_, NubiError>((child.wait().await?, true))
            }
            result = timeout(Duration::from_secs(TERMINAL_TIMEOUT_SECS), child.wait()) => match result {
                Ok(status) => Ok((status?, false)),
                Err(_elapsed) => {
                    sandbox::terminate(&setup, &mut child).await;
                    Err(NubiError::Provider(format!(
                        "Terminal command timed out after {TERMINAL_TIMEOUT_SECS}s and was stopped"
                    )))
                }
            }
        }
    };

    let (waited, _) = tokio::join!(wait, pump);
    let (status, cancelled) = waited?;
    let stdout_raw = stdout_task.await.unwrap_or_default();
    let stderr = stderr_task.await.unwrap_or_default();
    let (stdout, mut next_cwd) = split_cwd_marker(&stdout_raw, &marker, &workspace, &cwd);
    if let Some(file_cwd) = read_cwd_file(&workspace) {
        next_cwd = file_cwd;
    }

    Ok(TerminalExecResult {
        command: command_line.to_string(),
        cwd: next_cwd.to_string_lossy().to_string(),
        exit_code: status.code().unwrap_or(-1),
        stdout,
        stderr,
        duration_ms: started.elapsed().as_millis(),
        cancelled,
        sandbox: setup.mode.to_string(),
    })
}

fn strip_verbatim_prefix(path: &Path) -> std::path::PathBuf {
    let raw = path.to_string_lossy();
    if let Some(rest) = raw.strip_prefix(r"\\?\UNC\") {
        std::path::PathBuf::from(format!(r"\\{rest}"))
    } else if let Some(rest) = raw.strip_prefix(r"\\?\") {
        std::path::PathBuf::from(rest)
    } else {
        path.to_path_buf()
    }
}

fn comparable_path(path: &Path) -> String {
    let stripped = strip_verbatim_prefix(path);
    let resolved = stripped.canonicalize().unwrap_or(stripped);
    let text = strip_verbatim_prefix(&resolved).to_string_lossy().replace('/', "\\");
    if cfg!(windows) {
        text.to_lowercase()
    } else {
        text
    }
}

fn path_is_within(workspace: &Path, candidate: &Path) -> bool {
    let root = comparable_path(workspace);
    let path = comparable_path(candidate);
    path == root || path.starts_with(&(root.clone() + "\\")) || path.starts_with(&(root + "/"))
}

fn confine_cwd(workspace: &Path, cwd: &Path) -> NubiResult<std::path::PathBuf> {
    let candidate = if cwd.as_os_str().is_empty() {
        workspace.to_path_buf()
    } else {
        strip_verbatim_prefix(cwd)
    };
    if !candidate.exists() {
        return Ok(strip_verbatim_prefix(workspace));
    }
    let resolved = candidate.canonicalize().unwrap_or(candidate);
    if path_is_within(workspace, &resolved) {
        Ok(strip_verbatim_prefix(&resolved))
    } else {
        Ok(strip_verbatim_prefix(workspace))
    }
}

fn cwd_file(workspace: &Path) -> std::path::PathBuf {
    workspace.join(".nubi-session-cwd")
}

fn read_cwd_file(workspace: &Path) -> Option<std::path::PathBuf> {
    let raw = std::fs::read_to_string(cwd_file(workspace)).ok()?;
    let reported = raw.trim();
    if reported.is_empty() {
        return None;
    }
    confine_cwd(workspace, Path::new(reported)).ok()
}

fn wrap_command_with_cwd(workspace: &Path, cwd: &Path, command_line: &str, marker: &str) -> String {
    let cwd = strip_verbatim_prefix(cwd);
    let workspace = strip_verbatim_prefix(workspace);
    #[cfg(target_os = "windows")]
    {
        let cwd_literal = cwd.to_string_lossy().replace('\'', "''");
        let file_literal = cwd_file(&workspace)
            .to_string_lossy()
            .replace('\'', "''");
        // The process already starts in the workspace. Set-Location is only needed when the
        // session directory is somewhere else; on Windows that call can stall long enough
        // for a short command to miss its first output.
        let enter = if comparable_path(&cwd) == comparable_path(&workspace) {
            String::new()
        } else {
            format!("Set-Location -LiteralPath '{cwd_literal}'; ")
        };
        // Run the caller command directly so Start-Sleep and file writes happen immediately.
        // Exit only for a failing status: Windows PowerShell -Command drops earlier output on exit 0.
        format!(
            "{enter}$global:LASTEXITCODE = $null; {command}; $code = 0; if (-not $?) {{ $code = 1 }}; if ($null -ne $LASTEXITCODE) {{ $code = $LASTEXITCODE }}; $loc = (Get-Location).ProviderPath; [IO.File]::WriteAllText('{file}', $loc, (New-Object System.Text.UTF8Encoding $false)); Write-Output ('{marker}' + $loc); if ($code -ne 0) {{ exit $code }}",
            command = command_line,
            file = file_literal,
            marker = marker,
        )
    }
    #[cfg(not(target_os = "windows"))]
    {
        format!(
            "cd {} || exit 1\n{}\nstatus=$?\nprintf '%s' \"$PWD\" > {}\nprintf '\\n{}%s\\n' \"$PWD\"\nexit $status",
            shell_single_quote(&cwd.to_string_lossy()),
            command_line,
            shell_single_quote(&cwd_file(&workspace).to_string_lossy()),
            marker
        )
    }
}

#[cfg(not(target_os = "windows"))]
fn shell_single_quote(value: &str) -> String {
    format!("'{}'", value.replace('\'', "'\\''"))
}

// The shell appends its private cwd trailer to stdout. Keep only a possible
// marker prefix across reads so even prompts without a newline stream live.
fn emit_visible_stdout(pending: &mut String, chunk: &str, marker: &str, emit: impl FnOnce(&str)) -> bool {
    pending.push_str(chunk);
    if let Some(at) = pending.find(marker) {
        if at > 0 { emit(&pending[..at]); }
        pending.clear();
        return true;
    }
    // The generated marker is ASCII, so a matching suffix starts at a UTF-8 boundary.
    let keep = (1..marker.len()).rev().find(|&n| pending.ends_with(&marker[..n])).unwrap_or(0);
    let visible = pending.len() - keep;
    if visible > 0 {
        emit(&pending[..visible]);
        pending.drain(..visible);
    }
    false
}

fn split_cwd_marker(
    stdout: &str,
    marker: &str,
    workspace: &Path,
    fallback: &Path,
) -> (String, std::path::PathBuf) {
    if let Some(index) = stdout.rfind(marker) {
        let visible = stdout[..index].trim_end_matches(['\n', '\r']).to_string();
        let reported = stdout[index + marker.len()..].lines().next().unwrap_or("").trim();
        let next = confine_cwd(workspace, Path::new(reported)).unwrap_or_else(|_| fallback.to_path_buf());
        (visible, next)
    } else {
        (stdout.to_string(), fallback.to_path_buf())
    }
}

fn child_stream<R>(
    pipe: Option<R>,
    tx: tokio::sync::mpsc::UnboundedSender<(String, String)>,
    stream: &'static str,
) -> tokio::task::JoinHandle<String>
where
    R: tokio::io::AsyncRead + Send + Unpin + 'static,
{
    tokio::spawn(async move {
        let Some(mut pipe) = pipe else {
            return String::new();
        };
        let mut collected = Vec::new();
        let mut buf = [0u8; 1024];
        loop {
            match pipe.read(&mut buf).await {
                Ok(0) => break,
                Ok(n) => {
                    if collected.len() as u64 >= sandbox::MAX_STREAM_BYTES {
                        break;
                    }
                    let take = n.min((sandbox::MAX_STREAM_BYTES as usize).saturating_sub(collected.len()));
                    collected.extend_from_slice(&buf[..take]);
                    let _ = tx.send((stream.to_string(), String::from_utf8_lossy(&buf[..take]).to_string()));
                }
                Err(_) => break,
            }
        }
        String::from_utf8_lossy(&collected).to_string()
    })
}

async fn wait_for_cancel(cancel: &CancelToken) {
    while !cancel.is_cancelled() {
        tokio::time::sleep(Duration::from_millis(100)).await;
    }
}

/// Builds the platform shell command wrapped in the OS sandbox launcher (macOS Seatbelt).
fn build_confined_shell(command_line: &str, setup: &SandboxSetup, keep_stdin: bool) -> NubiResult<Command> {
    #[cfg(target_os = "windows")]
    let (program, args): (&str, Vec<String>) = (
        "powershell.exe",
        vec![
            "-NoProfile".into(),
            "-NonInteractive".into(),
            "-ExecutionPolicy".into(),
            "Bypass".into(),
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
        .stdin(if keep_stdin { Stdio::piped() } else { Stdio::null() })
        .stdout(Stdio::piped())
        .stderr(Stdio::piped());
    sandbox::configure(&mut cmd, setup);

    #[cfg(target_os = "windows")]
    cmd.creation_flags(0x08000000); // CREATE_NO_WINDOW

    Ok(cmd)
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
    let parsed = reqwest::Url::parse(trimmed)
        .map_err(|_| NubiError::Validation("Invalid URL".into()))?;
    if !crate::orchestrator::browser_url_allowed(&parsed) {
        return Err(NubiError::Validation(
            "URL must be HTTPS, or HTTP on localhost.".into(),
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

/// Readable text of an HTML document, for watches that must find a price or a
/// phrase inside a page the browser already rendered.
pub fn readable_text(html: &str) -> String {
    strip_html_tags(html)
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

        assert!(
            started,
            "terminal did not reach its readiness marker; cancelled={} stdout={:?} stderr={:?}",
            result.cancelled,
            result.stdout,
            result.stderr
        );
        assert!(result.cancelled);
        assert!(
            result.stdout.contains("before"),
            "stdout: {:?}, stderr: {:?}",
            result.stdout,
            result.stderr
        );
        assert!(result.duration_ms < 5_000);
    }

    #[test]
    fn private_cwd_never_streams_across_split_reads() {
        let marker = "__NUBI_PWD_123__";
        for split in 0..=marker.len() {
            let mut pending = String::new();
            let mut output = String::new();
            let chunks = [format!("ação __NUBI_PWD_other {}", &marker[..split]),
                format!("{}private", &marker[split..]), "path".to_string()];
            assert!(chunks.iter().any(|s| emit_visible_stdout(&mut pending, s, marker, |v| output.push_str(v))));
            assert_eq!(output, "ação __NUBI_PWD_other ");
        }
    }

    #[tokio::test]
    async fn terminal_keeps_cwd_between_commands_and_hides_the_marker() {
        std::env::remove_var("NUBI_TERMINAL_NO_SANDBOX");
        let dir = tempfile::tempdir().unwrap();
        std::fs::create_dir(dir.path().join("nested")).unwrap();
        let first = if cfg!(target_os = "windows") {
            "Set-Location nested"
        } else {
            "cd nested"
        };
        let streamed = std::sync::Mutex::new(String::new());
        let moved = run_workspace_terminal_session(
            dir.path(),
            dir.path(),
            first,
            &CancelToken::default(),
            None,
            &|_, chunk| streamed.lock().unwrap().push_str(chunk),
        )
        .await
        .unwrap();
        assert_eq!(moved.exit_code, 0);
        assert!(
            moved.cwd.replace('\\', "/").ends_with("nested"),
            "cwd was {} stdout {:?}",
            moved.cwd,
            moved.stdout
        );
        assert!(!moved.stdout.contains("__NUBI_PWD_"));
        assert!(!streamed.lock().unwrap().contains("__NUBI_PWD_"));
        let second = run_workspace_terminal_session(
            dir.path(),
            Path::new(&moved.cwd),
            if cfg!(target_os = "windows") { "Get-Location" } else { "pwd" },
            &CancelToken::default(),
            None,
            &|_, _| {},
        )
        .await
        .unwrap();
        assert!(second.stdout.contains("nested"), "stdout: {}", second.stdout);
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
