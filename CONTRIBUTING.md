# Contributing to Nubi

Thank you for your interest in contributing to **Nubi — Your little team of AI agents**!

## Code of Conduct & Principles

1. **Authentic Engineering Only:** Never submit fake/simulated placeholders disguised as working features or decorative non-functional UI buttons. If an external binary or key is missing, surface clear setup diagnostics.
2. **Lightweight by Design:** Nubi must remain fast, accessible, and light on RAM/CPU without requiring a dedicated GPU. Avoid bloated runtime dependencies.
3. **Security & Isolation First:** Never store secrets in plaintext SQLite or `localStorage`. All credentials must go through `CredentialVault` (OS Keychain + AES-256-GCM), and all agent file operations must pass through `WorkspaceManager::resolve_confined_path`.
4. **Apache 2.0 Licensing:** All original contributions are licensed under the [Apache License 2.0](LICENSE).

## Local Development Setup

### Prerequisites
- **Rust** (stable toolchain via `rustup`)
- **Node.js** 20+ and `npm`
- Platform Tauri 2 prerequisites:
  - **Windows:** Microsoft Visual Studio C++ Build Tools & WebView2 (pre-installed on Windows 10/11)
  - **Linux:** `libwebkit2gtk-4.1-dev`, `libdbus-1-dev`, `librsvg2-dev`, `patchelf`
  - **macOS:** Xcode Command Line Tools

### Commands

```bash
# Install frontend packages
npm install

# Run full desktop app in Tauri 2 dev mode
npm run tauri dev

# Run frontend TypeScript check & Vitest unit suite
npm run lint
npm test

# Run Rust unit & integration tests
cd src-tauri && cargo test

# Run standalone remote daemon + Playwright E2E suite
cargo run --manifest-path src-tauri/Cargo.toml --bin nubi-daemon
npm run test:e2e
```

## Pull Request Checklist

- [ ] `cargo test` passes with zero warnings/errors.
- [ ] `npm run lint`, `npm test`, and `npm run build` succeed.
- [ ] UI features work in both **Light** and **Dark** themes and support **Português (pt-BR)** and **English (en)**.
- [ ] Commit messages follow Conventional Commits (`feat:`, `fix:`, `docs:`, `test:`, `chore:`).
