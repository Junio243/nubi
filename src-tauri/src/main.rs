// Copyright 2026 Nubi Contributors
// SPDX-License-Identifier: Apache-2.0
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

fn main() {
    let args: Vec<String> = std::env::args().collect();
    if args.iter().any(|arg| arg == "--mcp-stdio") {
        let runtime = tokio::runtime::Runtime::new().expect("tokio");
        runtime.block_on(async {
            let data_dir = args
                .windows(2)
                .find(|pair| pair[0] == "--data-dir")
                .map(|pair| std::path::PathBuf::from(&pair[1]))
                .or_else(|| std::env::var("NUBI_DATA_DIR").ok().map(std::path::PathBuf::from))
                .unwrap_or_else(|| std::env::temp_dir().join("nubi-desktop"));
            let agent_id = args
                .windows(2)
                .find(|pair| pair[0] == "--agent-id")
                .map(|pair| pair[1].clone())
                .unwrap_or_default();
            let core = nubi_lib::orchestrator::NubiCore::initialize(data_dir)
                .expect("nubi core");
            nubi_lib::mcp_host::serve_stdio(core, agent_id)
                .await
                .expect("mcp stdio");
        });
        return;
    }
    nubi_lib::run()
}
