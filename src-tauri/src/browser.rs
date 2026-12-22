// SPDX-License-Identifier: Apache-2.0
use crate::models::*;
use serde_json::Value;
use std::{
    path::{Path, PathBuf},
    process::Stdio,
    sync::OnceLock,
};
use tokio::{io::AsyncWriteExt, process::Command};
pub static RESOURCES: OnceLock<PathBuf> = OnceLock::new();

pub async fn run(root: &Path, input: Value) -> NubiResult<Value> {
    let invalid = || {
        NubiError::Validation("Browser action failed. Check Node.js, Chrome, the approved site and the expected result. Review effects before retrying.".into())
    };
    let worker = RESOURCES
        .get()
        .map(|p| p.join("browser/worker.cjs"))
        .unwrap_or_else(|| PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("browser/worker.cjs"));
    let data = serde_json::to_vec(&input)?;
    if data.len() > 128 * 1024 || !worker.is_file() {
        return Err(invalid());
    }
    let mut command = Command::new("node");
    command.env_clear();
    for name in [
        "PATH",
        "Path",
        "HOME",
        "USERPROFILE",
        "SystemRoot",
        "TEMP",
        "TMP",
        "LOCALAPPDATA",
        "APPDATA",
        "ProgramFiles",
        "ProgramFiles(x86)",
        "DISPLAY",
        "WAYLAND_DISPLAY",
        "XDG_RUNTIME_DIR",
        "XAUTHORITY",
        "LANG",
    ] {
        if let Some(v) = std::env::var_os(name) {
            command.env(name, v);
        }
    }
    let mut child = command
        .arg(&worker)
        .arg(root.canonicalize()?)
        .current_dir(worker.parent().ok_or_else(invalid)?)
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .kill_on_drop(true)
        .spawn()
        .map_err(|_| invalid())?;
    child
        .stdin
        .take()
        .ok_or_else(invalid)?
        .write_all(&data)
        .await?;
    let output = child.wait_with_output().await.map_err(|_| invalid())?;
    if !output.status.success() || output.stdout.len() > 512 * 1024 {
        return Err(invalid());
    }
    serde_json::from_slice(&output.stdout).map_err(|_| invalid())
}
