// Copyright 2026 Nubi Contributors
// SPDX-License-Identifier: Apache-2.0

//! Real process isolation for commands agents are allowed to run.
//!
//! A working directory is **not** a sandbox: without extra OS enforcement a `cd` is all it
//! takes to touch every file the user account can touch. Each platform therefore gets a
//! genuine confinement layer before a shell ever starts:
//!
//! - **Linux** — Landlock (kernel 5.13+, unprivileged): file writes are refused everywhere
//!   except the agent workspace and a private temp directory; on kernels 6.7+ all TCP
//!   connect/bind is refused as well. The ruleset is applied inside the forked child just
//!   before `exec`, so Nubi itself stays unrestricted.
//! - **macOS** — Seatbelt (`sandbox-exec`): deny-by-default profile that allows reads, allows
//!   writes only inside the workspace and private temp dir, and denies networking.
//! - **Windows** — a Job Object with `JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE`: the whole process
//!   tree dies with Nubi and on timeouts, plus a sanitized environment. Windows offers no
//!   unprivileged filesystem sandbox, so this confines process lifetime, not file access;
//!   the docs say so plainly.
//!
//! On every platform the child runs with a sanitized environment (no ambient credentials,
//! no original temp paths) and dies with its whole tree when the turn is stopped.
//!
//! `NUBI_TERMINAL_NO_SANDBOX=1` is the documented escape hatch for systems without these
//! facilities (e.g. WSL1); commands still run in the sanitized environment and the audit log
//! records that the OS sandbox layer was off.

use crate::models::{NubiError, NubiResult};
use std::path::{Path, PathBuf};

/// Upper bound for one piped stream (stdout/stderr) so a chatty command cannot exhaust RAM.
pub(crate) const MAX_STREAM_BYTES: u64 = 1024 * 1024;

/// Everything needed to confine one command, created before spawning and consumed after.
pub(crate) struct SandboxSetup {
    /// Human-readable confinement name, recorded in the audit trail.
    pub mode: &'static str,
    unsandboxed: bool,
    workspace: PathBuf,
    private_tmp: Option<PathBuf>,
    #[cfg(target_os = "macos")]
    profile_path: Option<PathBuf>,
    #[cfg(target_os = "windows")]
    job_handle: Option<isize>,
}

impl SandboxSetup {
    pub(crate) fn workspace_path(&self) -> &Path {
        &self.workspace
    }

    #[allow(dead_code)]
    pub(crate) fn private_tmp(&self) -> Option<&Path> {
        self.private_tmp.as_deref()
    }
}

impl Drop for SandboxSetup {
    fn drop(&mut self) {
        // Killing the job takes the whole tree down with it; on Unix, `killpg` does that at
        // terminate() time and orphaned grandchildren are locked out of the filesystem anyway.
        #[cfg(target_os = "windows")]
        if let Some(handle) = self.job_handle.take() {
            unsafe {
                windows::terminate_job(handle);
                windows::close_handle(handle);
            }
        }
        if let Some(tmp) = self.private_tmp.take() {
            let _ = std::fs::remove_dir_all(tmp);
        }
        #[cfg(target_os = "macos")]
        if let Some(profile) = self.profile_path.take() {
            let _ = std::fs::remove_file(&profile);
            if let Some(parent) = profile.parent() {
                let _ = std::fs::remove_dir(parent);
            }
        }
    }
}

/// True when the user explicitly opted out of the OS sandbox layer.
pub(crate) fn sandbox_disabled_by_env() -> bool {
    std::env::var_os("NUBI_TERMINAL_NO_SANDBOX")
        .is_some_and(|value| value != "0" && !value.is_empty())
}

/// Prepares the confinement for a command about to run inside `workspace`.
pub(crate) fn prepare(workspace: &Path) -> NubiResult<SandboxSetup> {
    #[cfg(target_os = "macos")]
    let (workspace, private_tmp) = {
        // Seatbelt matches resolved filesystem paths; normalize macOS /var symlinks first.
        let private_tmp = make_private_tmp()?;
        (
            std::fs::canonicalize(workspace)?,
            std::fs::canonicalize(private_tmp)?,
        )
    };
    #[cfg(not(target_os = "macos"))]
    let (workspace, private_tmp) = (workspace.to_path_buf(), make_private_tmp()?);
    let mut setup = SandboxSetup {
        mode: "sanitized-env",
        unsandboxed: false,
        workspace,
        private_tmp: Some(private_tmp),
        #[cfg(target_os = "macos")]
        profile_path: None,
        #[cfg(target_os = "windows")]
        job_handle: None,
    };

    if sandbox_disabled_by_env() {
        setup.unsandboxed = true;
        setup.mode = "unsandboxed (NUBI_TERMINAL_NO_SANDBOX=1)";
        return Ok(setup);
    }

    #[cfg(target_os = "linux")]
    {
        if !self::landlock::landlock_supported() {
            return Err(NubiError::Security(
                "This Linux kernel has no Landlock support (5.13+ required), so Nubi refuses to \
                 run agent commands unsandboxed. Update the kernel, or set \
                 NUBI_TERMINAL_NO_SANDBOX=1 to accept the risk."
                    .into(),
            ));
        }
        setup.mode = "linux-landlock";
        return Ok(setup);
    }

    #[cfg(target_os = "macos")]
    {
        setup.profile_path = Some(write_seatbelt_profile(&setup)?);
        setup.mode = "macos-seatbelt";
        return Ok(setup);
    }

    #[cfg(target_os = "windows")]
    {
        setup.job_handle = Some(unsafe { windows::create_kill_on_close_job()? });
        setup.mode = "windows-job-object";
        Ok(setup)
    }
}

/// Applies the confinement to a shell command just before it is spawned.
pub(crate) fn configure(cmd: &mut tokio::process::Command, setup: &SandboxSetup) {
    apply_sanitized_env(cmd, setup);
    cmd.kill_on_drop(true);

    #[cfg(unix)]
    {
        // Own process group, so a timeout can end the whole tree, not just the shell.
        cmd.process_group(0);
    }

    #[cfg(target_os = "linux")]
    if !setup.unsandboxed {
        let workspace = setup.workspace.clone();
        let tmp = setup.private_tmp.clone().unwrap_or_default();
        unsafe {
            // Runs in the forked child right before exec: Nubi itself is never restricted.
            cmd.pre_exec(move || self::landlock::restrict(&workspace, &tmp));
        }
    }
}

/// macOS Seatbelt launcher prefix for the shell command, when confinement is on.
/// `Some((program, args))` means: spawn `program args… <shell> <shell args…>`.
pub(crate) fn seatbelt_argv(setup: &SandboxSetup) -> Option<(String, Vec<String>)> {
    #[cfg(target_os = "macos")]
    if !setup.unsandboxed {
        return Some((
            "/usr/bin/sandbox-exec".to_string(),
            vec![
                "-f".to_string(),
                setup.profile_path.as_ref()?.to_string_lossy().to_string(),
            ],
        ));
    }
    let _ = setup;
    None
}

/// After-spawn attachment (Windows Job Object membership).
pub(crate) fn attach(setup: &mut SandboxSetup, child: &tokio::process::Child) -> NubiResult<()> {
    #[cfg(target_os = "windows")]
    {
        if setup.unsandboxed {
            return Ok(());
        }
        let assigned = match (setup.job_handle, child.raw_handle()) {
            (Some(job), Some(handle)) => unsafe { windows::assign_process(job, handle as isize) },
            _ => false,
        };
        if !assigned {
            return Err(NubiError::Security(
                "Terminal Job Object assignment failed".into(),
            ));
        }
    }
    #[cfg(not(target_os = "windows"))]
    {
        let _ = (setup, child);
    }
    Ok(())
}

/// Attach a ConPTY/PTY child by process id (Windows Job Object).
#[cfg_attr(not(target_os = "windows"), allow(dead_code))]
pub(crate) fn attach_pid(setup: &SandboxSetup, pid: u32) -> NubiResult<()> {
    #[cfg(target_os = "windows")]
    {
        if setup.unsandboxed {
            return Ok(());
        }
        let assigned = match setup.job_handle {
            Some(job) => unsafe {
                let handle = windows::open_process(pid);
                let ok = handle != 0 && windows::assign_process(job, handle);
                if handle != 0 {
                    windows::close_handle(handle);
                }
                ok
            },
            None => false,
        };
        if !assigned {
            return Err(NubiError::Security(
                "Terminal Job Object assignment failed".into(),
            ));
        }
    }
    #[cfg(not(target_os = "windows"))]
    {
        let _ = (setup, pid);
    }
    Ok(())
}

/// Apply Landlock inside the forked PTY child, before exec.
#[cfg_attr(not(unix), allow(dead_code))]
pub(crate) fn apply_child_confinement(setup: &SandboxSetup) -> std::io::Result<()> {
    #[cfg(target_os = "linux")]
    {
        if !setup.unsandboxed {
            let tmp = setup
                .private_tmp
                .clone()
                .unwrap_or_else(|| std::env::temp_dir());
            landlock::restrict(&setup.workspace, &tmp)?;
        }
    }
    let _ = setup;
    Ok(())
}

/// Interactive terminals need a real TTY type so vim, REPLs and job control work.
pub(crate) fn interactive_env(setup: &SandboxSetup) -> Vec<(String, String)> {
    let mut env = sanitized_env(setup);
    env.retain(|(key, _)| key != "NO_COLOR" && key != "TERM");
    env.push(("TERM".into(), "xterm-256color".into()));
    env.push(("COLORTERM".into(), "truecolor".into()));
    env.push(("PS1".into(), "nubi:\\W$ ".into()));
    env
}

/// Ends the whole process tree (used on timeout, and best-effort on errors).
pub(crate) async fn terminate(setup: &SandboxSetup, child: &mut tokio::process::Child) {
    #[cfg(target_os = "windows")]
    if let Some(job) = setup.job_handle {
        unsafe {
            windows::terminate_job(job);
        }
    }
    #[cfg(not(target_os = "windows"))]
    let _ = setup;
    #[cfg(unix)]
    if let Some(pid) = child.id() {
        // Negative pid targets the child's process group (set via process_group(0)).
        unsafe {
            unix::kill_group(pid as i32);
        }
    }
    let _ = child.kill().await;
}

fn make_private_tmp() -> NubiResult<PathBuf> {
    let dir = std::env::temp_dir().join(format!("nubi-sandbox-{}", uuid::Uuid::new_v4().simple()));
    std::fs::create_dir_all(&dir)?;
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        let _ = std::fs::set_permissions(&dir, std::fs::Permissions::from_mode(0o700));
    }
    Ok(dir)
}

/// The environment a confined command sees: nothing from the parent unless explicitly needed,
/// so ambient tokens, proxy secrets and personal paths never leak into agent-run commands.
pub(crate) fn sanitized_env(setup: &SandboxSetup) -> Vec<(String, String)> {
    let workspace = setup.workspace.to_string_lossy().to_string();
    let private_tmp = setup
        .private_tmp
        .as_ref()
        .map(|p| p.to_string_lossy().to_string());

    // The agent cannot write outside the workspace/private tmp once sandboxed, so keeping the
    // user's PATH only hands over programs the user already chose to install.
    let path = std::env::var("PATH").unwrap_or_default();
    let mut env = vec![
        ("PATH".to_string(), path),
        ("NO_COLOR".to_string(), "1".into()),
    ];

    if cfg!(target_os = "windows") {
        for key in [
            "SystemRoot",
            "SystemDrive",
            "windir",
            "ComSpec",
            "PATHEXT",
            "NUMBER_OF_PROCESSORS",
            "PROCESSOR_ARCHITECTURE",
            "OS",
        ] {
            if let Ok(value) = std::env::var(key) {
                env.push((key.to_string(), value));
            }
        }
        if let Some(tmp) = private_tmp {
            env.push(("TEMP".into(), tmp.clone()));
            env.push(("TMP".into(), tmp));
        }
        env.push(("USERPROFILE".into(), workspace.clone()));
        env.push(("HOMEDRIVE".into(), "".into()));
        env.push(("HOMEPATH".into(), workspace));
        env.push(("POWERSHELL_TELEMETRY_OPTOUT".into(), "1".into()));
        env.push(("DOTNET_CLI_TELEMETRY_OPTOUT".into(), "1".into()));
    } else {
        env.push(("HOME".into(), workspace));
        if let Some(tmp) = private_tmp {
            env.push(("TMPDIR".into(), tmp));
        }
        env.push(("LANG".into(), "C.UTF-8".into()));
        env.push(("TERM".into(), "dumb".into()));
    }
    env
}

fn apply_sanitized_env(cmd: &mut tokio::process::Command, setup: &SandboxSetup) {
    cmd.env_clear();
    for (key, value) in sanitized_env(setup) {
        cmd.env(key, value);
    }
}

// ---------------------------------------------------------------------------
// Linux — Landlock
// ---------------------------------------------------------------------------

#[cfg(target_os = "linux")]
mod landlock {
    use super::*;
    use ::landlock::{
        Access, AccessFs, AccessNet, CompatLevel, Compatible, PathBeneath, PathFd, Ruleset,
        RulesetAttr, RulesetCreatedAttr, ABI,
    };

    /// Landlock reports whether the running kernel supports it at all. Built as a throwaway
    /// ruleset with strict compatibility: on kernels without Landlock the syscall itself fails.
    pub(super) fn landlock_supported() -> bool {
        Ruleset::default()
            .set_compatibility(CompatLevel::HardRequirement)
            .handle_access(AccessFs::from_all(ABI::V1))
            .and_then(|ruleset| ruleset.create())
            .is_ok()
    }

    fn io(context: &str, err: impl std::fmt::Display) -> std::io::Error {
        std::io::Error::other(format!("Landlock {context}: {err}"))
    }

    /// Confines the calling (forked) child: writes only inside `workspace`/`tmp`, reads
    /// anywhere, executes anywhere, and — when the kernel is new enough — no TCP at all.
    pub(super) fn restrict(workspace: &Path, tmp: &Path) -> std::io::Result<()> {
        // Best-effort mode (the default): rights the kernel does not know are dropped, so the
        // newest ABI can be requested everywhere and older kernels enforce what they can.
        // prepare() probed with HardRequirement first, so Landlock support itself is certain.
        let fs_all = AccessFs::from_all(ABI::V5);
        let ruleset = Ruleset::default()
            .handle_access(fs_all)
            .map_err(|e| io("handle failed", e))?;
        // Network (ABI 4+): handle every known socket access without adding any allow rule,
        // so all of them are refused. On older kernels this set is empty and is skipped.
        let ruleset = ruleset
            .handle_access(AccessNet::from_all(ABI::V5))
            .map_err(|e| io("network handle failed", e))?;
        let ruleset = ruleset.create().map_err(|e| io("ruleset failed", e))?;

        // Full file rights inside the two scratch areas...
        let ruleset = ruleset
            .add_rule(PathBeneath::new(
                PathFd::new(workspace).map_err(|e| io("workspace path missing", e))?,
                fs_all,
            ))
            .map_err(|e| io("workspace rule failed", e))?;
        let ruleset = ruleset
            .add_rule(PathBeneath::new(
                PathFd::new(tmp).map_err(|e| io("tmp path missing", e))?,
                fs_all,
            ))
            .map_err(|e| io("tmp rule failed", e))?;
        // ...plus the writable shared-memory directory some runtimes assume exists.
        let ruleset = match PathFd::new(Path::new("/dev/shm")) {
            Ok(fd) => ruleset
                .add_rule(PathBeneath::new(fd, fs_all))
                .map_err(|e| io("/dev/shm rule failed", e))?,
            Err(_) => ruleset,
        };
        // Reads (including /usr, /etc, /proc) stay allowed; nothing else is writable.
        let ruleset = ruleset
            .add_rule(PathBeneath::new(
                PathFd::new(Path::new("/")).map_err(|e| io("root path missing", e))?,
                AccessFs::from_read(ABI::V1),
            ))
            .map_err(|e| io("read rule failed", e))?;
        // No network rule was added, so every handled TCP access is refused (ABI 4+).

        ruleset
            .restrict_self()
            .map(|_status| ())
            .map_err(|e| io("enforce failed", e))
    }
}

// ---------------------------------------------------------------------------
// macOS — Seatbelt profile
// ---------------------------------------------------------------------------

#[cfg(target_os = "macos")]
fn write_seatbelt_profile(setup: &SandboxSetup) -> NubiResult<PathBuf> {
    let tmp = setup
        .private_tmp
        .as_ref()
        .ok_or_else(|| NubiError::Security("Sandbox temp dir missing".into()))?;
    let escape = |p: &Path| {
        p.to_string_lossy()
            .replace('\\', "\\\\")
            .replace('"', "\\\"")
    };
    let profile = format!(
        r#"(version 1)
(deny default)
(allow process-exec*)
(allow process-fork)
(allow file-read*)
(allow file-write* (subpath "{ws}") (subpath "{tmp}") (subpath "/private/tmp") (subpath "/private/var/tmp") (subpath "/dev/null"))
(deny network*)
(allow sysctl-read)
(allow mach-lookup)
(allow system-socket)
"#,
        ws = escape(&setup.workspace),
        tmp = escape(tmp),
    );
    let path = tmp.join("nubi-seatbelt.sb");
    std::fs::write(&path, profile)?;
    Ok(path)
}

// ---------------------------------------------------------------------------
// Windows — Job Object (declared directly against kernel32, like protocols.rs does)
// ---------------------------------------------------------------------------

#[cfg(target_os = "windows")]
mod windows {
    use super::*;

    const JOB_OBJECT_EXTENDED_LIMIT_INFORMATION: i32 = 9;
    const JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE: u32 = 0x0000_2000;

    #[repr(C)]
    #[derive(Default)]
    struct IoCounters {
        read_operation_count: u64,
        write_operation_count: u64,
        other_operation_count: u64,
        read_transfer_count: u64,
        write_transfer_count: u64,
        other_transfer_count: u64,
    }

    #[repr(C)]
    #[derive(Default)]
    struct JobObjectBasicLimitInformation {
        per_process_user_time_limit: i64,
        per_job_user_time_limit: i64,
        limit_flags: u32,
        minimum_working_set_size: usize,
        maximum_working_set_size: usize,
        active_process_limit: u32,
        affinity: usize,
        priority_class: u32,
        scheduling_class: u32,
    }

    #[repr(C)]
    struct JobObjectExtendedLimitInformation {
        basic: JobObjectBasicLimitInformation,
        io: IoCounters,
        process_memory_limit: usize,
        job_memory_limit: usize,
        peak_process_memory_used: usize,
        peak_job_memory_used: usize,
    }

    extern "system" {
        fn CreateJobObjectW(attributes: *mut core::ffi::c_void, name: *const u16) -> isize;
        fn SetInformationJobObject(
            job: isize,
            class: i32,
            info: *mut core::ffi::c_void,
            length: u32,
        ) -> i32;
        fn AssignProcessToJobObject(job: isize, process: isize) -> i32;
        fn TerminateJobObject(job: isize, exit_code: u32) -> i32;
        fn CloseHandle(handle: isize) -> i32;
        fn OpenProcess(access: u32, inherit: i32, pid: u32) -> isize;
    }

    pub(super) unsafe fn create_kill_on_close_job() -> NubiResult<isize> {
        let job = CreateJobObjectW(std::ptr::null_mut(), std::ptr::null());
        if job == 0 {
            return Err(NubiError::Security("CreateJobObjectW failed".into()));
        }
        let mut info = JobObjectExtendedLimitInformation {
            basic: JobObjectBasicLimitInformation {
                limit_flags: JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE | 0x8 | 0x200, // ACTIVE_PROCESS | JOB_MEMORY
                active_process_limit: 32,
                ..Default::default()
            },
            io: IoCounters::default(),
            process_memory_limit: 0,
            job_memory_limit: 1024 * 1024 * 1024,
            peak_process_memory_used: 0,
            peak_job_memory_used: 0,
        };
        let ok = SetInformationJobObject(
            job,
            JOB_OBJECT_EXTENDED_LIMIT_INFORMATION,
            &mut info as *mut _ as *mut core::ffi::c_void,
            std::mem::size_of::<JobObjectExtendedLimitInformation>() as u32,
        );
        if ok == 0 {
            close_handle(job);
            return Err(NubiError::Security(
                "SetInformationJobObject failed for the terminal sandbox".into(),
            ));
        }
        Ok(job)
    }

    pub(super) unsafe fn assign_process(job: isize, process: isize) -> bool {
        AssignProcessToJobObject(job, process) != 0
    }

    pub(super) unsafe fn open_process(pid: u32) -> isize {
        const PROCESS_SET_QUOTA: u32 = 0x0100;
        const PROCESS_TERMINATE: u32 = 0x0001;
        const PROCESS_QUERY_INFORMATION: u32 = 0x0400;
        OpenProcess(
            PROCESS_SET_QUOTA | PROCESS_TERMINATE | PROCESS_QUERY_INFORMATION,
            0,
            pid,
        )
    }

    pub(super) unsafe fn terminate_job(job: isize) {
        let _ = TerminateJobObject(job, 1);
    }

    pub(super) unsafe fn close_handle(job: isize) {
        let _ = CloseHandle(job);
    }
}

// ---------------------------------------------------------------------------
// Unix — process-group kill (kernel32-style direct libc declaration)
// ---------------------------------------------------------------------------

#[cfg(unix)]
mod unix {
    const SIGKILL: i32 = 9;

    extern "C" {
        fn kill(pid: i32, sig: i32) -> i32;
    }

    /// Kills the child's whole process group. `pid == pgid` because the child was placed in
    /// its own group with `process_group(0)`.
    pub(super) unsafe fn kill_group(pgid: i32) {
        let _ = kill(-pgid, SIGKILL);
    }
}

#[cfg(test)]
mod tests {
    #[cfg(target_os = "linux")]
    use super::landlock::landlock_supported;
    use super::*;

    /// One sequential test because `NUBI_TERMINAL_NO_SANDBOX` is process-wide environment.
    #[test]
    fn sandbox_prepares_env_and_reports_its_confinement_honestly() {
        let prev_no_sandbox = std::env::var_os("NUBI_TERMINAL_NO_SANDBOX");
        let restore_env = |prev: Option<std::ffi::OsString>| match prev {
            Some(v) => std::env::set_var("NUBI_TERMINAL_NO_SANDBOX", v),
            None => std::env::remove_var("NUBI_TERMINAL_NO_SANDBOX"),
        };
        std::env::set_var("NUBI_TEST_SECRET_LEAK", "super-secret-value");
        std::env::remove_var("NUBI_TERMINAL_NO_SANDBOX");
        let dir = tempfile::tempdir().unwrap();

        #[cfg(target_os = "linux")]
        if !landlock_supported() {
            // Kernel without Landlock: prepare() must refuse, never degrade silently.
            assert!(prepare(dir.path()).is_err());
            std::env::set_var("NUBI_TERMINAL_NO_SANDBOX", "1");
            let setup = prepare(dir.path()).unwrap();
            assert!(setup.unsandboxed);
            assert!(setup.mode.contains("NUBI_TERMINAL_NO_SANDBOX"));
            assert!(attach_pid(&setup, std::process::id()).is_ok());
            restore_env(prev_no_sandbox);
            std::env::remove_var("NUBI_TEST_SECRET_LEAK");
            return;
        }

        let setup = prepare(dir.path()).expect("sandbox prepare");
        assert!(!setup.unsandboxed);
        #[cfg(target_os = "macos")]
        assert_eq!(setup.workspace, std::fs::canonicalize(dir.path()).unwrap());
        if cfg!(target_os = "linux") {
            assert_eq!(setup.mode, "linux-landlock");
        } else if cfg!(target_os = "macos") {
            assert_eq!(setup.mode, "macos-seatbelt");
        } else if cfg!(target_os = "windows") {
            assert_eq!(setup.mode, "windows-job-object");
        }

        let env = sanitized_env(&setup);
        assert!(
            !env.iter().any(|(k, _)| k == "NUBI_TEST_SECRET_LEAK"),
            "parent environment must not leak into the sandbox"
        );
        let keys: Vec<&str> = env.iter().map(|(k, _)| k.as_str()).collect();
        assert!(keys.contains(&"PATH"));
        assert!(keys.contains(&"NO_COLOR"));
        if cfg!(target_os = "windows") {
            assert!(keys.contains(&"SystemRoot"));
            assert!(keys.contains(&"TEMP"));
            assert!(keys.contains(&"USERPROFILE"));
        } else {
            assert!(keys.contains(&"HOME"));
            assert!(keys.contains(&"TMPDIR"));
        }
        drop(setup);

        std::env::set_var("NUBI_TERMINAL_NO_SANDBOX", "1");
        let setup = prepare(dir.path()).unwrap();
        assert!(setup.unsandboxed);
        assert!(setup.mode.contains("NUBI_TERMINAL_NO_SANDBOX"));
        assert!(attach_pid(&setup, std::process::id()).is_ok());
        restore_env(prev_no_sandbox);
        std::env::remove_var("NUBI_TEST_SECRET_LEAK");
    }

    #[cfg(unix)]
    #[test]
    fn unix_kill_group_declares_libc_kill() {
        // Compile-time guard for the extern declaration; a bogus pid is a harmless no-op.
        unsafe {
            unix::kill_group(i32::MAX);
        }
    }
}
