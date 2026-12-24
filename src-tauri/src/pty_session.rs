// Copyright 2026 Nubi Contributors
// SPDX-License-Identifier: Apache-2.0

//! Interactive PTY sessions for the workspace terminal.
//! Unix and macOS allocate a real pseudo-terminal; Windows uses ConPTY through portable-pty.
//! Every session still runs inside the existing OS sandbox and sanitized environment.

use crate::models::{NubiError, NubiResult};
use crate::sandbox::{self, SandboxSetup};
use serde_json::json;
use std::collections::HashMap;
use std::io::{Read, Write};
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};
use std::thread;
use std::time::Duration;

pub type OutputSink = Arc<dyn Fn(&str, &str) + Send + Sync>;

struct LiveSession {
    writer: Box<dyn Write + Send>,
    killer: Box<dyn FnMut() + Send>,
    resize: Box<dyn Fn(u16, u16) -> NubiResult<()> + Send>,
    _setup: SandboxSetup,
    cwd: PathBuf,
}

#[derive(Clone, Default)]
pub struct PtyManager {
    sessions: Arc<Mutex<HashMap<String, LiveSession>>>,
}

impl PtyManager {
    pub fn new() -> Self {
        Self::default()
    }

    pub fn open(
        &self,
        agent_id: &str,
        workspace: &Path,
        cwd: &Path,
        cols: u16,
        rows: u16,
        on_output: OutputSink,
    ) -> NubiResult<serde_json::Value> {
        self.close(agent_id);
        std::fs::create_dir_all(workspace)?;
        let workspace = workspace
            .canonicalize()
            .unwrap_or_else(|_| workspace.to_path_buf());
        let cwd = confine(&workspace, cwd);
        let setup = sandbox::prepare(&workspace)?;
        let cols = cols.clamp(20, 400);
        let rows = rows.clamp(8, 120);
        let sandbox_mode = setup.mode.to_string();
        let session = spawn_session(setup, &cwd, cols, rows, agent_id, on_output)?;
        self.sessions
            .lock()
            .unwrap()
            .insert(agent_id.to_string(), session);
        Ok(json!({
            "opened": true,
            "agentId": agent_id,
            "cwd": cwd,
            "cols": cols,
            "rows": rows,
            "pty": true,
            "sandbox": sandbox_mode,
        }))
    }

    pub fn write(&self, agent_id: &str, data: &str) -> NubiResult<()> {
        if data.len() > 16_384 {
            return Err(NubiError::Validation("Terminal input is too long".into()));
        }
        let mut sessions = self.sessions.lock().unwrap();
        let session = sessions
            .get_mut(agent_id)
            .ok_or_else(|| NubiError::Validation("No interactive terminal is open".into()))?;
        session
            .writer
            .write_all(data.as_bytes())
            .map_err(|e| NubiError::Provider(format!("Could not write to the terminal: {e}")))?;
        session
            .writer
            .flush()
            .map_err(|e| NubiError::Provider(format!("Could not flush the terminal: {e}")))?;
        Ok(())
    }

    pub fn resize(&self, agent_id: &str, cols: u16, rows: u16) -> NubiResult<()> {
        let sessions = self.sessions.lock().unwrap();
        let session = sessions
            .get(agent_id)
            .ok_or_else(|| NubiError::Validation("No interactive terminal is open".into()))?;
        (session.resize)(cols.clamp(20, 400), rows.clamp(8, 120))
    }

    pub fn interrupt(&self, agent_id: &str) -> NubiResult<()> {
        self.write(agent_id, "\u{0003}")
    }

    pub fn close(&self, agent_id: &str) {
        if let Some(mut session) = self.sessions.lock().unwrap().remove(agent_id) {
            (session.killer)();
        }
    }

    pub fn is_open(&self, agent_id: &str) -> bool {
        self.sessions.lock().unwrap().contains_key(agent_id)
    }
}

fn confine(workspace: &Path, cwd: &Path) -> PathBuf {
    let candidate = if cwd.as_os_str().is_empty() {
        workspace.to_path_buf()
    } else {
        cwd.to_path_buf()
    };
    let resolved = candidate.canonicalize().unwrap_or(candidate);
    if resolved.starts_with(workspace) {
        resolved
    } else {
        workspace.to_path_buf()
    }
}

fn spawn_session(
    setup: SandboxSetup,
    cwd: &Path,
    cols: u16,
    rows: u16,
    agent_id: &str,
    on_output: OutputSink,
) -> NubiResult<LiveSession> {
    #[cfg(unix)]
    {
        spawn_unix(setup, cwd, cols, rows, agent_id, on_output)
    }
    #[cfg(windows)]
    {
        spawn_windows(setup, cwd, cols, rows, agent_id, on_output)
    }
}

#[cfg(unix)]
fn spawn_unix(
    setup: SandboxSetup,
    cwd: &Path,
    cols: u16,
    rows: u16,
    agent_id: &str,
    on_output: OutputSink,
) -> NubiResult<LiveSession> {
    use std::ffi::CString;
    use std::os::fd::FromRawFd;
    use std::os::unix::io::AsRawFd;

    let mut master: libc::c_int = 0;
    let mut slave: libc::c_int = 0;
    let mut size = libc::winsize {
        ws_row: rows,
        ws_col: cols,
        ws_xpixel: 0,
        ws_ypixel: 0,
    };
    let opened = unsafe {
        libc::openpty(
            &mut master,
            &mut slave,
            std::ptr::null_mut(),
            std::ptr::null_mut(),
            &mut size,
        )
    };
    if opened != 0 {
        return Err(NubiError::Provider(
            "Could not allocate a Unix PTY for the workspace terminal".into(),
        ));
    }

    let (program, args) = unix_shell(&setup);
    let pid = unsafe { libc::fork() };
    if pid < 0 {
        unsafe {
            libc::close(master);
            libc::close(slave);
        }
        return Err(NubiError::Provider("Could not fork the PTY shell".into()));
    }
    if pid == 0 {
        unsafe {
            libc::close(master);
            libc::setsid();
            libc::ioctl(slave, libc::TIOCSCTTY as _, 0);
            libc::dup2(slave, 0);
            libc::dup2(slave, 1);
            libc::dup2(slave, 2);
            if slave > 2 {
                libc::close(slave);
            }
            let _ = std::env::set_current_dir(cwd);
            for (key, value) in sandbox::interactive_env(&setup) {
                std::env::set_var(key, value);
            }
            if sandbox::apply_child_confinement(&setup).is_err() {
                libc::_exit(126);
            }
            let prog = CString::new(program.clone()).unwrap_or_else(|_| CString::new("sh").unwrap());
            let c_args: Vec<CString> = std::iter::once(program.clone())
                .chain(args.iter().cloned())
                .map(|value| CString::new(value).unwrap_or_else(|_| CString::new("").unwrap()))
                .collect();
            let mut ptrs: Vec<*const libc::c_char> = c_args.iter().map(|s| s.as_ptr()).collect();
            ptrs.push(std::ptr::null());
            libc::execvp(prog.as_ptr(), ptrs.as_ptr());
            libc::_exit(127);
        }
    }

    unsafe {
        libc::close(slave);
    }
    let mut reader = unsafe { std::fs::File::from_raw_fd(master) };
    let writer_fd = unsafe { libc::dup(reader.as_raw_fd()) };
    if writer_fd < 0 {
        return Err(NubiError::Provider("Could not clone the PTY writer".into()));
    }
    let writer = unsafe { std::fs::File::from_raw_fd(writer_fd) };
    let agent = agent_id.to_string();
    thread::spawn(move || {
        let mut buf = [0u8; 8192];
        loop {
            match reader.read(&mut buf) {
                Ok(0) => break,
                Ok(n) => {
                    let chunk = String::from_utf8_lossy(&buf[..n]).to_string();
                    on_output(&agent, &chunk);
                }
                Err(_) => break,
            }
        }
        on_output(&agent, "\r\n[terminal closed]\r\n");
    });

    let master_fd = writer.as_raw_fd();
    let resize_fd = master_fd;
    Ok(LiveSession {
        writer: Box::new(writer),
        killer: Box::new(move || unsafe {
            libc::kill(-pid, libc::SIGTERM);
            libc::kill(pid, libc::SIGTERM);
            thread::sleep(Duration::from_millis(40));
            libc::kill(-pid, libc::SIGKILL);
            libc::kill(pid, libc::SIGKILL);
            let _ = libc::waitpid(pid, std::ptr::null_mut(), libc::WNOHANG);
        }),
        resize: Box::new(move |cols, rows| {
            let size = libc::winsize {
                ws_row: rows,
                ws_col: cols,
                ws_xpixel: 0,
                ws_ypixel: 0,
            };
            let rc = unsafe { libc::ioctl(resize_fd, libc::TIOCSWINSZ as _, &size) };
            if rc != 0 {
                Err(NubiError::Provider("Could not resize the PTY".into()))
            } else {
                Ok(())
            }
        }),
        _setup: setup,
        cwd: cwd.to_path_buf(),
    })
}

#[cfg(unix)]
fn unix_shell(setup: &SandboxSetup) -> (String, Vec<String>) {
    if let Some((launcher, args)) = sandbox::seatbelt_argv(setup) {
        let mut all = args;
        all.push("/bin/sh".into());
        all.push("-i".into());
        (launcher, all)
    } else {
        ("/bin/sh".into(), vec!["-i".into()])
    }
}

#[cfg(windows)]
fn spawn_windows(
    setup: SandboxSetup,
    cwd: &Path,
    cols: u16,
    rows: u16,
    agent_id: &str,
    on_output: OutputSink,
) -> NubiResult<LiveSession> {
    use portable_pty::{native_pty_system, CommandBuilder, PtySize};

    let pty_system = native_pty_system();
    let pair = pty_system
        .openpty(PtySize {
            rows,
            cols,
            pixel_width: 0,
            pixel_height: 0,
        })
        .map_err(|e| NubiError::Provider(format!("Could not allocate ConPTY: {e}")))?;
    let mut cmd = CommandBuilder::new("powershell.exe");
    cmd.args(["-NoLogo", "-NoProfile"]);
    cmd.cwd(cwd);
    cmd.env_clear();
    for (key, value) in sandbox::interactive_env(&setup) {
        cmd.env(key, value);
    }
    let mut child = pair
        .slave
        .spawn_command(cmd)
        .map_err(|e| NubiError::Provider(format!("Could not start ConPTY shell: {e}")))?;
    if let Some(pid) = child.process_id() {
        sandbox::attach_pid(&setup, pid)?;
    }
    let mut reader = pair
        .master
        .try_clone_reader()
        .map_err(|e| NubiError::Provider(format!("ConPTY reader unavailable: {e}")))?;
    let writer = pair
        .master
        .take_writer()
        .map_err(|e| NubiError::Provider(format!("ConPTY writer unavailable: {e}")))?;
    let writer = Arc::new(Mutex::new(writer));
    let reply = writer.clone();
    let agent = agent_id.to_string();
    thread::spawn(move || {
        let mut buf = [0u8; 8192];
        let mut pending = Vec::new();
        loop {
            match reader.read(&mut buf) {
                Ok(0) => break,
                Ok(n) => {
                    pending.extend_from_slice(&buf[..n]);
                    let (visible, answers) = take_terminal_queries(&mut pending);
                    if !answers.is_empty() {
                        if let Ok(mut writer) = reply.lock() {
                            let _ = writer.write_all(&answers);
                            let _ = writer.flush();
                        }
                    }
                    if !visible.is_empty() {
                        on_output(&agent, &String::from_utf8_lossy(&visible));
                    }
                }
                Err(_) => break,
            }
        }
        on_output(&agent, "\r\n[terminal closed]\r\n");
    });
    let master = pair.master;
    Ok(LiveSession {
        writer: Box::new(SharedWriter(writer)),
        killer: Box::new(move || {
            let _ = child.kill();
        }),
        resize: Box::new(move |cols, rows| {
            master
                .resize(PtySize {
                    rows,
                    cols,
                    pixel_width: 0,
                    pixel_height: 0,
                })
                .map_err(|e| NubiError::Provider(format!("Could not resize ConPTY: {e}")))
        }),
        _setup: setup,
        cwd: cwd.to_path_buf(),
    })
}

#[cfg(windows)]
struct SharedWriter(Arc<Mutex<Box<dyn Write + Send>>>);

#[cfg(windows)]
impl Write for SharedWriter {
    fn write(&mut self, buf: &[u8]) -> std::io::Result<usize> {
        self.0
            .lock()
            .map_err(|_| std::io::Error::other("terminal writer lock poisoned"))?
            .write(buf)
    }

    fn flush(&mut self) -> std::io::Result<()> {
        self.0
            .lock()
            .map_err(|_| std::io::Error::other("terminal writer lock poisoned"))?
            .flush()
    }
}

/// ConPTY asks the host where the cursor is (`ESC [ 6 n`) and will not run the
/// shell until that query is answered. Reply here and keep the query out of the
/// UI stream so xterm does not answer it a second time.
fn take_terminal_queries(pending: &mut Vec<u8>) -> (Vec<u8>, Vec<u8>) {
    let mut visible = Vec::new();
    let mut answers = Vec::new();
    let mut index = 0;
    while index < pending.len() {
        if pending[index] == 0x1b && index + 1 < pending.len() && pending[index + 1] == b'[' {
            let rest = &pending[index + 2..];
            if rest.starts_with(b"6n") {
                answers.extend_from_slice(b"\x1b[1;1R");
                index += 4;
                continue;
            }
            if rest.starts_with(b"5n") {
                answers.extend_from_slice(b"\x1b[0n");
                index += 4;
                continue;
            }
            if rest.starts_with(b"0c") || rest.starts_with(b"c") {
                answers.extend_from_slice(b"\x1b[?1;2c");
                index += if rest.starts_with(b"0c") { 4 } else { 3 };
                continue;
            }
            if rest.is_empty() || rest == b"6" || rest == b"5" || rest == b"0" {
                break;
            }
        } else if pending[index] == 0x1b && index + 1 == pending.len() {
            break;
        }
        visible.push(pending[index]);
        index += 1;
    }
    pending.drain(..index);
    (visible, answers)
}

/// Runs one command on a real PTY so TTY-aware programs see a terminal.
pub async fn run_command_on_pty(
    workspace: &Path,
    cwd: &Path,
    command_line: &str,
    cancel: &crate::providers::CancelToken,
    stdin_rx: Option<tokio::sync::mpsc::UnboundedReceiver<String>>,
    on_chunk: &(dyn Fn(&str, &str) + Send + Sync),
) -> NubiResult<crate::models::TerminalExecResult> {
    crate::system_tools::run_workspace_terminal_session(
        workspace, cwd, command_line, cancel, stdin_rx, on_chunk,
    )
    .await
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn pty_open_reports_a_real_terminal() {
        std::env::remove_var("NUBI_TERMINAL_NO_SANDBOX");
        let dir = tempfile::tempdir().unwrap();
        let manager = PtyManager::new();
        let seen = Arc::new(Mutex::new(String::new()));
        let sink_seen = seen.clone();
        let opened = manager
            .open(
                "agent",
                dir.path(),
                dir.path(),
                80,
                24,
                Arc::new(move |_, chunk| sink_seen.lock().unwrap().push_str(chunk)),
            )
            .expect("pty opened");
        assert_eq!(opened["pty"], true);
        let command = if cfg!(windows) {
            "echo NUBI_PTY_OK\r"
        } else {
            "echo NUBI_PTY_OK\n"
        };
        manager.write("agent", command).unwrap();
        let started = std::time::Instant::now();
        while started.elapsed() < Duration::from_secs(5) {
            if seen.lock().unwrap().contains("NUBI_PTY_OK") {
                break;
            }
            thread::sleep(Duration::from_millis(50));
        }
        let output = seen.lock().unwrap().clone();
        manager.resize("agent", 100, 30).unwrap();
        manager.close("agent");
        assert!(
            output.contains("NUBI_PTY_OK"),
            "interactive PTY did not echo command output: {output:?}"
        );
    }

    #[test]
    fn conpty_cursor_query_is_answered_and_hidden() {
        let mut pending = b"\x1b[6nhello".to_vec();
        let (visible, answers) = take_terminal_queries(&mut pending);
        assert_eq!(visible, b"hello");
        assert_eq!(answers, b"\x1b[1;1R");
        assert!(pending.is_empty());
    }
}
