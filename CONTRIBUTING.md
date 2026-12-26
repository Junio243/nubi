# Contributing to Nubi

Thank you for your interest in contributing to **Nubi — Your little team of AI agents**!

## Principles

1. **Real engineering only:** no simulated placeholders disguised as features, and no decorative buttons. If a CLI or a key is missing, say so with a clear diagnostic.
2. **Lightweight by design:** keep Nubi fast and light on RAM/CPU, with no dedicated GPU requirement and no heavy runtime dependencies.
3. **Security and isolation first:** never store secrets in plaintext SQLite or `localStorage`. Credentials go through `CredentialVault` (`security.rs`), and agent file operations go through `WorkspaceManager::resolve_confined_path`.
4. **Apache 2.0 licensing:** all original contributions are licensed under the [Apache License 2.0](LICENSE). By submitting a pull request, you certify that you have the right to contribute your changes under the Apache License 2.0 (Developer Certificate of Origin).
5. **Community standards:** please read and follow our [Code of Conduct](CODE_OF_CONDUCT.md) and [Security Policy](SECURITY.md).

## Local Development Setup

### Prerequisites

- **Rust** (stable toolchain via `rustup`)
- **Node.js** 20+ and `npm`
- Tauri 2 prerequisites:
  - **Windows:** Microsoft Visual Studio C++ Build Tools and WebView2 (pre-installed on Windows 10/11)
  - **Linux:** `libwebkit2gtk-4.1-dev`, `libdbus-1-dev`, `librsvg2-dev`, `patchelf`
  - **macOS:** Xcode Command Line Tools

### Commands

```bash
npm ci                      # frontend packages (reproducible install)
npm run tauri dev           # the full desktop app, with hot reload

npm run lint                # TypeScript check
npm test                    # Vitest unit tests
npm run build               # production bundle

# Rust unit and integration tests (use NUBI_DISABLE_OS_KEYCHAIN=1 in headless CI)
cd src-tauri && NUBI_DISABLE_OS_KEYCHAIN=1 cargo test --locked --all-targets
```

### End-to-end test

The Playwright suite drives the real UI against the real Rust daemon. It needs Google Chrome and uses bash syntax for the environment variables:

```bash
npm run build              # the suite runs against the production bundle
cargo build --manifest-path src-tauri/Cargo.toml --bin nubi-daemon
NUBI_PORT=1429 NUBI_REMOTE_TOKEN=nubi_e2e_test_secret_token ./src-tauri/target/debug/nubi-daemon &
NUBI_E2E_GATEWAY=http://127.0.0.1:1429 NUBI_E2E_TOKEN=nubi_e2e_test_secret_token npm run test:e2e
```

The token above is a public placeholder for the local test daemon. Without `NUBI_DATA_DIR` the daemon keeps its data in `nubi-daemon-data` under the system temp folder, so the test never touches the agents or keys of the desktop app.

## Where Things Live

- `src/` — the React app. Panels are in `components/`, shared types in `types/nubi.ts`, both languages in `i18n/translations.ts`, design tokens in `styles/theme.css`.
- `src-tauri/src/gateway.rs` — the RPC command table. A new backend capability is a new match arm here; both the desktop app and the browser gateway pick it up.
- `src-tauri/src/providers/` — everything that talks to a model.
- `docs/ARCHITECTURE.md` — how the pieces fit, kept in step with the code.

## Working on Providers

Provider calls have a few rules that keep slow models usable and failures understandable. Please keep them:

- Call `execute_provider_turn`; never add one total timeout for a whole request. A slow model may keep answering as long as it keeps producing output.
- Silence is measured between frames that carry model output. Keep-alive comments and empty pings must not extend the wait.
- Only quick failures are retried automatically. A failure that arrives after a long silence is reported at once.
- Every error message says what happened and what to do next, and never contains the key.
- Protocol behaviour is tested in `providers/tests.rs` against local mock servers; add a test for any new wire behaviour.
- Messages from the backend are written in English. The UI wraps them in translated text and adds translated actions.

## Testing the companions

Use an empty disposable profile and a loopback gateway. Capture first access before creating any agents. Check both languages, keyboard greeting, reduced motion, the light and dark room, and professional mode. Label test teams in screenshots. Keep live provider checks separate from local template tests.

## Pull Request Checklist

- [ ] `cargo test` passes with zero warnings or errors.
- [ ] `npm run lint`, `npm test` and `npm run build` succeed.
- [ ] UI features work in both **Light** and **Dark** themes and in **Português (pt-BR)** and **English (en)** — both translation tables are updated.
- [ ] New controls have a visible label or an `aria-label`, and animated decorations follow `prefers-reduced-motion`.
- [ ] Commit messages follow Conventional Commits (`feat:`, `fix:`, `docs:`, `test:`, `chore:`).
