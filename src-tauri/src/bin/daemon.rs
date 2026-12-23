// Copyright 2026 Nubi Contributors
// SPDX-License-Identifier: Apache-2.0

use nubi_lib::gateway::start_remote_gateway;
use nubi_lib::orchestrator::NubiCore;
use std::path::PathBuf;

/// Standalone headless daemon binary (`nubi-daemon`) for self-hosted remote mode and E2E testing.
#[tokio::main]
async fn main() -> Result<(), Box<dyn std::error::Error>> {
    let args: Vec<String> = std::env::args().collect();
    if args.iter().any(|arg| arg == "--mcp-stdio") {
        let data_dir = flag_value(&args, "--data-dir")
            .map(PathBuf::from)
            .or_else(|| std::env::var("NUBI_DATA_DIR").ok().map(PathBuf::from))
            .unwrap_or_else(|| std::env::temp_dir().join("nubi-daemon-data"));
        let agent_id = flag_value(&args, "--agent-id")
            .or_else(|| std::env::var("NUBI_AGENT_ID").ok())
            .unwrap_or_default();
        let core = NubiCore::initialize(data_dir)?;
        nubi_lib::mcp_host::serve_stdio(core, agent_id).await?;
        return Ok(());
    }

    let data_dir = std::env::var("NUBI_DATA_DIR")
        .map(PathBuf::from)
        .unwrap_or_else(|_| std::env::temp_dir().join("nubi-daemon-data"));

    let core = NubiCore::initialize(data_dir)?;
    if let Ok(explicit_token) = std::env::var("NUBI_REMOTE_TOKEN") {
        if !explicit_token.trim().is_empty() {
            let mut cfg = core.remote_config.write().await;
            cfg.token = explicit_token;
        }
    }
    if let Ok(explicit_port) = std::env::var("NUBI_PORT") {
        if let Ok(p) = explicit_port.parse::<u16>() {
            let mut cfg = core.remote_config.write().await;
            cfg.port = p;
        }
    }

    if let Ok(origins) = std::env::var("NUBI_ALLOWED_ORIGINS") {
        core.db.set_setting("remote_allowed_origins", &origins)?;
    }
    core.spawn_scheduler_loop();
    let addr = start_remote_gateway(core.clone()).await?;
    println!("Nubi daemon listening on http://{addr}");

    tokio::signal::ctrl_c().await?;
    Ok(())
}

fn flag_value(args: &[String], flag: &str) -> Option<String> {
    args.windows(2)
        .find(|pair| pair[0] == flag)
        .map(|pair| pair[1].clone())
}
