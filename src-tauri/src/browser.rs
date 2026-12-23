// SPDX-License-Identifier: Apache-2.0
use crate::models::*;
use serde_json::Value;
use std::{
    collections::HashMap,
    path::{Path, PathBuf},
    process::Stdio,
    sync::{Arc, OnceLock},
};
use tokio::{
    io::{AsyncBufReadExt, AsyncReadExt, AsyncWriteExt, BufReader},
    process::{Child, ChildStdin, ChildStdout, Command},
    sync::{broadcast, mpsc, Mutex},
};

const MAX_REQUEST: usize = 128 * 1024;
const MAX_RESPONSE: usize = 12 * 1024 * 1024;
pub static RESOURCES: OnceLock<PathBuf> = OnceLock::new();
static WORKERS: OnceLock<Mutex<HashMap<PathBuf, Arc<Mutex<BrowserWorker>>>>> = OnceLock::new();
static FRAMES: OnceLock<broadcast::Sender<Value>> = OnceLock::new();

struct BrowserWorker {
    child: Child,
    input: ChildStdin,
    replies: mpsc::Receiver<NubiResult<Value>>,
}

pub fn frame_bus() -> broadcast::Sender<Value> {
    FRAMES
        .get_or_init(|| {
            let (tx, _) = broadcast::channel(64);
            tx
        })
        .clone()
}

fn spawn_reader(output: ChildStdout) -> mpsc::Receiver<NubiResult<Value>> {
    let (tx, rx) = mpsc::channel(8);
    tokio::spawn(async move {
        let mut output = BufReader::new(output);
        loop {
            let mut line = Vec::new();
            let mut limited = (&mut output).take((MAX_RESPONSE + 1) as u64);
            let read = match limited.read_until(b'\n', &mut line).await {
                Ok(read) => read,
                Err(error) => {
                    let _ = tx
                        .send(Err(NubiError::Validation(format!(
                            "Browser worker read failed: {error}"
                        ))))
                        .await;
                    break;
                }
            };
            if read == 0 || line.len() > MAX_RESPONSE || !line.ends_with(b"\n") {
                let _ = tx
                    .send(Err(NubiError::Validation(
                        "Browser worker returned no complete bounded response".into(),
                    )))
                    .await;
                break;
            }
            let response: Value = match serde_json::from_slice(&line) {
                Ok(value) => value,
                Err(error) => {
                    let _ = tx.send(Err(error.into())).await;
                    continue;
                }
            };
            if response.get("event").and_then(Value::as_str) == Some("screencast") {
                let _ = frame_bus().send(response);
                continue;
            }
            let message = if let Some(error) = response.get("error").and_then(Value::as_str) {
                Err(NubiError::Validation(format!("Browser action failed: {error}")))
            } else {
                Ok(response)
            };
            if tx.send(message).await.is_err() {
                break;
            }
        }
    });
    rx
}

async fn start_worker(root: &Path) -> NubiResult<BrowserWorker> {
    let worker = RESOURCES
        .get()
        .map(|p| p.join("browser/worker.cjs"))
        .unwrap_or_else(|| PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("browser/worker.cjs"));
    if !worker.is_file() {
        return Err(NubiError::NotFound("Packaged browser worker is missing".into()));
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
        if let Some(value) = std::env::var_os(name) {
            command.env(name, value);
        }
    }
    let mut child = command
        .arg(&worker)
        .arg(root)
        .current_dir(worker.parent().ok_or_else(|| {
            NubiError::Validation("Invalid browser worker path".into())
        })?)
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .kill_on_drop(true)
        .spawn()
        .map_err(|error| {
            NubiError::Provider(format!("Could not start persistent browser worker: {error}"))
        })?;
    let input = child
        .stdin
        .take()
        .ok_or_else(|| NubiError::Provider("Browser worker stdin unavailable".into()))?;
    let output = child
        .stdout
        .take()
        .ok_or_else(|| NubiError::Provider("Browser worker stdout unavailable".into()))?;
    Ok(BrowserWorker {
        child,
        input,
        replies: spawn_reader(output),
    })
}

impl BrowserWorker {
    async fn request(&mut self, data: &[u8]) -> NubiResult<Value> {
        self.input.write_all(data).await?;
        self.input.write_all(b"\n").await?;
        self.input.flush().await?;
        self.replies.recv().await.unwrap_or_else(|| {
            Err(NubiError::Validation(
                "Browser worker returned no complete bounded response".into(),
            ))
        })
    }
}

pub async fn run(root: &Path, input: Value) -> NubiResult<Value> {
    let data = serde_json::to_vec(&input)?;
    if data.len() > MAX_REQUEST {
        return Err(NubiError::Validation("Browser request too large".into()));
    }
    let root = root.canonicalize()?;
    let workers = WORKERS.get_or_init(|| Mutex::new(HashMap::new()));
    let worker = {
        let mut workers = workers.lock().await;
        if let Some(worker) = workers.get(&root) {
            worker.clone()
        } else {
            let worker = Arc::new(Mutex::new(start_worker(&root).await?));
            workers.insert(root.clone(), worker.clone());
            worker
        }
    };

    let mut worker = worker.lock().await;
    if worker.child.try_wait()?.is_some() {
        *worker = start_worker(&root).await?;
    }
    match tokio::time::timeout(
        std::time::Duration::from_secs(180),
        worker.request(&data),
    )
    .await
    {
        Ok(result) => result,
        Err(_) => {
            let _ = worker.child.kill().await;
            Err(NubiError::Validation(
                "Browser action timed out; the session was stopped without retrying".into(),
            ))
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;
    use std::io::{Read, Write};
    use std::net::TcpListener;

    #[tokio::test]
    async fn live_frames_keep_arriving_after_live_start_returns() {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let port = listener.local_addr().unwrap().port();
        std::thread::spawn(move || {
            for stream in listener.incoming().flatten() {
                let mut stream = stream;
                let mut buf = [0u8; 512];
                let _ = stream.read(&mut buf);
                let body = "<html><body><h1>live</h1><script>setInterval(()=>document.body.style.background=Date.now()%2?'#fff':'#ddd',120)</script></body></html>";
                let response = format!(
                    "HTTP/1.1 200 OK\r\nContent-Type: text/html\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}",
                    body.len()
                );
                let _ = stream.write_all(response.as_bytes());
            }
        });
        let root = tempfile::tempdir().unwrap();
        let url = format!("http://127.0.0.1:{port}/");
        let navigated = tokio::time::timeout(
            std::time::Duration::from_secs(30),
            run(root.path(), json!({"op":"navigate","url": url})),
        )
        .await
        .expect("browser navigate timed out");
        navigated.unwrap();
        let mut frames = frame_bus().subscribe();
        run(root.path(), json!({"op":"live_start"})).await.unwrap();
        let frame = tokio::time::timeout(std::time::Duration::from_secs(8), frames.recv())
            .await
            .expect("screencast frame timed out")
            .unwrap();
        assert_eq!(frame.get("event").and_then(Value::as_str), Some("screencast"));
        assert!(frame.get("data").and_then(Value::as_str).unwrap_or("").len() > 20);
    }
}
