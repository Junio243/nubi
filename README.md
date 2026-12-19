<p align="center">
  <img src="public/nubi-icon.svg" width="112" height="112" alt="Nubi Robotic Cloud Mascot" />
</p>

<h1 align="center">Nubi</h1>
<p align="center"><strong>Your little team of AI agents.</strong></p>

<p align="center">
  Open-source, lightweight cross-platform desktop workspace for managing, collaborating with, and autonomously running a team of AI agents — built with <strong>Tauri 2</strong>, <strong>Rust</strong>, <strong>React + TypeScript</strong>, and <strong>SQLite</strong>.
</p>

<p align="center">
  <a href="LICENSE"><img src="https://img.shields.io/badge/License-Apache_2.0-8B76F6.svg" alt="License: Apache 2.0" /></a>
  <img src="https://img.shields.io/badge/Tauri-2.x-66B2FF.svg" alt="Tauri 2" />
  <img src="https://img.shields.io/badge/Rust-Stable-4BC29F.svg" alt="Rust" />
  <img src="https://img.shields.io/badge/Platform-Windows%20%7C%20macOS%20%7C%20Linux-EDE8FF.svg" alt="Platforms" />
</p>

---

## Why Nubi?

- **Minimalist, Welcoming & Expressive:** Original animated robotic cloud mascot and distinct cloud-bot identities for every agent, crafted with a calming pastel lavender, soft sky blue, and cloud white palette in both **Light** and **Dark** themes (`pt-BR` and `en`).
- **Featherweight Native Performance:** Built on **Tauri 2 + Rust + SQLite (WAL + FTS5)** instead of Electron. Consumes minimal RAM/CPU at idle and **requires zero dedicated GPU**.
- **Bring Your Own Subscriptions, Accounts & Local Models:** Connects natively via official CLIs, **ACP (Agent Client Protocol)**, and official REST APIs—never locking you into a middleman subscription.
- **Security & Isolation by Default:** Credentials are encrypted via the native OS Keychain + **AES-256-GCM** vault; every agent operates inside its own canonical isolated workspace folder with granular autonomy tiers (`supervised`, `balanced`, `autonomous`) and an immutable audit log.

---

## Supported AI Integrations (12 Official Adapters)

| Provider | Official Interface | Supported Auth |
| :--- | :--- | :--- |
| **OpenAI Codex** | `@openai/codex` CLI (`codex exec`) & OpenAI API | ChatGPT Subscription (CLI) or `OPENAI_API_KEY` |
| **Claude Code** | `claude` CLI (`claude -p`) / ACP & Anthropic Messages API | Claude Subscription (CLI) or `ANTHROPIC_API_KEY` |
| **Google Gemini** | `@google/gemini-cli` (`gemini --acp` / `-p`) & Gemini REST v1beta | Google Account (CLI) or `GEMINI_API_KEY` |
| **xAI Grok** | Official xAI REST API (`https://api.x.ai/v1`) | `XAI_API_KEY` |
| **Hermes Agent** | Nous Research `hermes` CLI & OpenAI-compatible gateway | Local Hermes profile or API key |
| **OpenCode** | `opencode` CLI (`opencode run`) & OpenCode HTTP daemon | OpenCode CLI account or API key |
| **ZCode** | Z.ai `zcode` CLI & GLM BigModel REST API | ZCode CLI login or Z.ai API key |
| **GitHub Copilot** | `gh copilot` / `github-copilot-cli` & GitHub Models API | GitHub Account (`gh auth`) or GitHub PAT |
| **Cursor** | Official Cursor Agent CLI (`cursor-agent` / `agent -p`) | Cursor Account or `CURSOR_API_KEY` |
| **Ollama** | Local Ollama HTTP API (`http://127.0.0.1:11434/api/chat`) | Local Zero-Auth |
| **LM Studio** | Local LM Studio Server (`http://127.0.0.1:1234/v1`) | Local Zero-Auth |
| **OpenAI-Compatible** | Standard `/v1/chat/completions` (OpenRouter, DeepSeek, Groq, vLLM) | Custom Base URL + Bearer Key |

---

## Key Capabilities

- **Personalized Agent Team:** Create agents with custom names, roles, personalities, cloud-bot avatars, providers, autonomy policies, and allowed toolsets.
- **1:1 & Group Team Rooms + Parallel Execution:** Mention `@AgentName` to route work, `@team` to collaborate concurrently, or fan out multi-agent batches on Nubi's async Tokio `JoinSet` runner.
- **Persistent Contextual Memory (SQLite FTS5):** Full-text BM25 retrieval automatically injects relevant team facts, preferences, and architectural decisions into agent turns.
- **ACP, MCP & WebSocket Protocols:** Connect stdio or HTTP **Model Context Protocol (MCP)** servers to discover and invoke external tools, speak **Agent Client Protocol (ACP)** over JSON-RPC 2.0, and access Nubi remotely over authenticated WebSockets.
- **Integrated Desktop Workspace:**
  - **Isolated File Manager** with path-traversal protection.
  - **Integrated Terminal** scoped to each agent's workspace.
  - **Integrated Browser** powered by Tauri 2 native child Webview + clean text context extractor for agents.
  - **Authorized Computer Control** (screen capture, clipboard, host telemetry) strictly gated by user policy and audited.
  - **Official GitHub Integration** (browse & create Issues/PRs).
  - **Skills Catalog, Extensible Plugin Hooks & Proactive Cron Scheduler**.
  - **Token Usage Telemetry, Permission Approval Queue & Security Audit Ledger**.

---

## Quick Start

### 1. Prerequisites
- **Rust** (stable via [rustup.rs](https://rustup.rs))
- **Node.js** 20+ and `npm`
- Tauri 2 OS dependencies ([Tauri Prerequisites Guide](https://v2.tauri.app/start/prerequisites/))

### 2. Run in Development Mode

```bash
npm install
npm run tauri dev
```

### 3. Build Production Desktop Installers

```bash
npm run tauri build
```
Produces native installers under `src-tauri/target/release/bundle/` (`.msi` / `.exe` on Windows, `.dmg` / `.app` on macOS, `.deb` / `.rpm` / `.AppImage` on Linux).

### 4. Run Headless / Remote Daemon Mode

```bash
cargo run --manifest-path src-tauri/Cargo.toml --bin nubi-daemon
```

---

## Verification & Testing

```bash
# TypeScript static analysis & Vitest UI tests
npm run lint
npm test

# Rust unit & full-stack multi-agent integration tests
cd src-tauri && cargo test

# End-to-End Playwright browser tests against live Rust daemon
npm run test:e2e
```

---

## Documentation

- [Architecture & Technical Decisions](docs/ARCHITECTURE.md)
- [Contributing Guide](CONTRIBUTING.md)
- [Security Policy](SECURITY.md)
- [Product Roadmap](ROADMAP.md)

---

## License

 Original source code and visual assets of **Nubi** are licensed under the [Apache License, Version 2.0](LICENSE).
