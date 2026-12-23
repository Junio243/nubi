# Beta 1 verification

The [installer run](https://github.com/Junio243/nubi/actions/runs/50956016198) targets application commit `4c64917`. Check the run for individual platform results. Draft uploads are for evaluation only.

## Reproduce

1. Use Node 22 and stable Rust with the Tauri prerequisites. Run `npm ci`, `npm run build` and `npm test -- --maxWorkers=1`.
2. In a dedicated test environment with `NUBI_DISABLE_OS_KEYCHAIN=1`, run `cargo test --locked --manifest-path src-tauri/Cargo.toml --all-targets`. The test suite uses disposable vaults. Keep the OS keychain enabled in normal use.
3. Start the daemon with a fresh temporary data directory, port 1429, a random test token, and `NUBI_ALLOWED_ORIGINS=http://127.0.0.1:1420`. Pass that token as `NUBI_E2E_TOKEN` to Playwright. Run `npm run test:e2e`. The [CI workflow](../.github/workflows/ci.yml) shows the Linux setup.

## Observations

Chrome on Windows loaded a production React bundle through the Rust gateway. The three product flows passed with a new SQLite database. The screenshots in [screens](screens/) are from that session. They show the browser client, not an installed Tauri window.

- Sign in, load the seeded agents, pet the launcher mascot, create an agent, check the provider cards, save a file, run a terminal echo and add persistent memory. A chatbot subscription does not include API or CLI access.
- Generate a local team proposal, confirm schedules are initially off, opt in, activate and inspect the new room. Some generated room messages mix Portuguese and English.
- Scan local tools, discover an MCP recipe, generate a workflow, execute it locally and inspect run history.

The [cross-platform test run](https://github.com/Junio243/nubi/actions/runs/50955421482) covered the gateway, vault, terminal, local workflows, provider protocol fixtures and frontend tests before the final visual adjustments. The [visual revision](https://github.com/Junio243/nubi/actions/runs/50955968966) includes the screenshot checks.

## Remaining checks

Provider protocol fixtures do not demonstrate authenticated vendor calls. Test live accounts, remote MCP servers, third-party skills, multi-agent handoffs, native keychain recovery and installation on clean OS images separately. No certification of prompt-injection resistance, native accessibility or resource targets is implied. See [Windows limits](../SECURITY.md).
