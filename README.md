<p align="center">
  <img src="public/nubi-icon.svg" width="112" height="112" alt="Nubi Robotic Cloud Mascot" />
</p>

<h1 align="center">Nubi</h1>
<p align="center"><strong>Your little team of AI agents.</strong></p>

<p align="center">
  Lightweight cross-platform desktop workspace for chatting with, delegating to and running alongside a small team of AI agents — built with <strong>Tauri 2</strong>, <strong>Rust</strong>, <strong>React + TypeScript</strong>, and <strong>SQLite</strong>.
</p>

<p align="center">
  <a href="LICENSE"><img src="https://img.shields.io/badge/License-Apache_2.0-8B76F6.svg" alt="License: Apache 2.0" /></a>
  <img src="https://img.shields.io/badge/Tauri-2.x-66B2FF.svg" alt="Tauri 2" />
  <img src="https://img.shields.io/badge/Rust-Stable-4BC29F.svg" alt="Rust" />
  <img src="https://img.shields.io/badge/Platform-Windows%20%7C%20macOS%20%7C%20Linux-EDE8FF.svg" alt="Platforms" />
</p>

---

## Living Companions in 3D

[Download desktop installers](https://github.com/Junio243/nubi/releases) · [Private installer package](https://github.com/Junio243/nubi/pkgs/container/nubi-desktop-installers)

WebGL 2 renders the characters with articulated geometry, lighting and materials. The room uses an illustrated backdrop. Hardware without WebGL keeps the vector portraits. The shared renderer pauses hidden animations and honors reduced motion. Move the pointer over a character to see it turn.

The package at `ghcr.io/junio243/nubi-desktop-installers:v0.1.0-beta.2` is a file bundle for authenticated users. The installers and SHA256SUMS are under `/installers`. Use the release downloads for normal desktop installation.

![Companion room connected to the Rust daemon](docs/screens/room.png)

Select a companion to chat or customize its appearance. Drag it to another seat, use the move buttons or press Alt + Left or Right while focused. The order is saved on this device for the current gateway. The editor offers ten species and independent choices of eyes, expression, color and accessory. Activity briefly changes the pose. Two agents working in the same room share a collaboration reaction.

[Dark theme](docs/screens/night.png) · [Beta 1 launcher](docs/screens/home.png)

## Beta 1 preview

Try “Prepare a weekly report for my online store”. Review the suggested agents, model, tools and interval. Scheduling is opt-in. With no AI connected, Nubi uses a local template for the proposal. A provider is needed for live model replies.

[Review a team](docs/screens/team.png) · [Open its room](docs/screens/chat.png) · [Build a workflow](docs/screens/workflow.png) · [Validation and limitations](docs/BETA.md)

## Why Nubi?

- **Welcoming and expressive:** an animated robotic cloud mascot that reacts to what the team is doing, and a customizable avatar for every agent (shape, accessory, eyes, color), in a calming pastel palette with **Light** and **Dark** themes. The interface speaks `pt-BR` and `en`.
- **Featherweight native performance:** built on **Tauri 2 + Rust + SQLite (WAL + FTS5)** instead of Electron. Low RAM/CPU at idle and **no dedicated GPU required**.
- **Bring your own subscriptions, accounts and local models:** connects through official CLIs, **ACP (Agent Client Protocol)** and official REST APIs — never through a middleman subscription.
- **Security and isolation:** credentials use an OS keychain with an encrypted fallback. Agents have separate workspaces. Terminal protections vary by platform. Windows limits processes and memory through Job Objects but retains the user's file and network access. Read [the security model](SECURITY.md) before granting tools.

---

## Supported AI Integrations (12 Official Adapters)

| Provider | Official interface | Supported auth |
| :--- | :--- | :--- |
| **OpenAI Codex** | `@openai/codex` CLI (`codex exec`) and OpenAI API | ChatGPT subscription (CLI) or `OPENAI_API_KEY` |
| **Claude Code** | `claude` CLI (`claude -p`) and Anthropic Messages API | Claude subscription (CLI) or `ANTHROPIC_API_KEY` |
| **Google Gemini** | `@google/gemini-cli` (`gemini -p`) and Gemini REST v1beta | Google account (CLI) or `GEMINI_API_KEY` |
| **xAI Grok** | xAI REST API (`https://api.x.ai/v1`) | `XAI_API_KEY` |
| **Hermes Agent** | Nous Research `hermes` CLI and OpenAI-compatible gateway | Local Hermes profile or API key |
| **OpenCode** | `opencode` CLI (`opencode run`) and OpenCode HTTP daemon | OpenCode CLI account or API key |
| **ZCode** | Z.ai `zcode` CLI and GLM REST API | ZCode CLI login or Z.ai API key |
| **GitHub Copilot** | `gh copilot` / `github-copilot-cli` and GitHub Models API | GitHub account (`gh auth`) or GitHub token |
| **Cursor** | Cursor Agent CLI (`cursor-agent`) | Cursor account or `CURSOR_API_KEY` |
| **Ollama** | Local Ollama HTTP API (`http://127.0.0.1:11434/api/chat`) | None |
| **LM Studio** | Local LM Studio server (`http://127.0.0.1:1234/v1`) | None |
| **OpenAI-Compatible** | Standard `/v1/chat/completions` (NVIDIA NIM, OpenRouter, DeepSeek, Groq, vLLM, …) | Custom base URL and API key |

Every HTTP adapter streams the answer as it is written. A turn ends when the model finishes, when the user presses **Stop**, or when the provider stays silent for longer than the wait limit configured for that provider — see [When an agent does not answer](#when-an-agent-does-not-answer).

---

## Key Capabilities

- **Personalized agent team:** agents with their own name, role, personality, avatar, provider, model, autonomy tier and allowed tools.
- **Live conversations, 1:1 and with the whole team:** replies stream into the chat as they are written; `@AgentName` routes work to one agent, `@team` asks everyone in the room at once, and any reply can be stopped halfway and kept as-is.
- **Parallel tasks:** fan out independent subtasks to several agents and follow each one live in the task ledger.
- **"Test conversation":** a real one-line chat with a provider and model, from the **AI Providers** screen — the only check that proves a model actually answers.
- **Persistent contextual memory (SQLite FTS5):** relevant team facts, preferences and decisions are retrieved by full-text search and injected into agent turns.
- **ACP, MCP and WebSocket protocols:** connect stdio or HTTP **Model Context Protocol (MCP)** servers to discover and invoke external tools, talk to agents over **Agent Client Protocol (ACP)**, and reach Nubi remotely through an authenticated HTTP and WebSocket gateway.
- **Integrated desktop workspace:**
  - **Isolated file manager** per agent workspace, with path-traversal protection.
  - **Workspace terminal** that runs a command inside the selected agent's workspace.
  - **Integrated browser** (a native Tauri child webview) and a URL text extractor for agents.
  - **Authorized computer control** (screen capture, clipboard, system snapshot), which can be switched off entirely.
  - **GitHub integration** (list open issues and pull requests, create issues).
  - **Skills catalog, plugin hooks and interval-based schedules.**
  - **Token usage, permission queue and audit log.**

---

## Quick Start

### 1. Prerequisites

- **Rust** (stable, via [rustup.rs](https://rustup.rs))
- **Node.js** 20+ and `npm`
- Tauri 2 OS dependencies ([Tauri prerequisites](https://v2.tauri.app/start/prerequisites/))

### 2. Run in development mode

```bash
npm install
npm run tauri dev
```

### 3. Connect an AI provider

Open **AI Providers**, pick an adapter, choose **Configure Account / Key** and save a key (or leave a local runtime such as Ollama running). Then:

1. **Verify Connection** checks that the endpoint or CLI answers and lists the models it offers.
2. **Test conversation** sends a real one-line chat to the configured model and shows the reply, or the reason it failed.

The same screen holds the **max wait for a reply** of each provider (15 s to 1 h, 120 s by default).

### 4. Build production desktop installers

```bash
npm run tauri build
```

Produces native installers under `src-tauri/target/release/bundle/` (`.msi` / `.exe` on Windows, `.dmg` / `.app` on macOS, `.deb` / `.rpm` / `.AppImage` on Linux).

### 5. Run headless / remote daemon mode

```bash
cargo run --manifest-path src-tauri/Cargo.toml --bin nubi-daemon
```

For browser access, set a random bearer token through `NUBI_REMOTE_TOKEN` in the daemon environment. Set `NUBI_ALLOWED_ORIGINS` to the exact UI origin, for example `http://127.0.0.1:1420` for local preview. Run the daemon, open the UI and enter the gateway address and token in the sign-in form. Use HTTPS for non-local connections. Credentials last for the browser tab session.

| Variable | Meaning | Default |
| :--- | :--- | :--- |
| `NUBI_DATA_DIR` | Folder for the database, vault and workspaces | `<temp dir>/nubi-daemon-data` |
| `NUBI_PORT` | Gateway port | `1425` |
| `NUBI_ALLOWED_ORIGINS` | Comma-separated UI origins, saved to the daemon database on startup | No origins on first install |
| `NUBI_REMOTE_TOKEN` | Gateway bearer token | generated on first start |
| `NUBI_DEBUG_STREAM` | `1` traces every provider attempt and raw frame to stderr | off |
| `NUBI_DISABLE_OS_KEYCHAIN` | `1` skips the OS keychain and uses the encrypted file vault only (for CI) | off |
| `NUBI_TERMINAL_NO_SANDBOX` | `1` runs agent terminal commands without the OS sandbox layer (audit log says so); only for systems the sandbox cannot support (e.g. WSL1) | off |

The gateway binds to `127.0.0.1` by default. The daemon no longer prints secrets. Remove old credential links and rotate any tokens shared through URLs. See [security notes](SECURITY.md) before enabling remote access.

---

## When an agent does not answer

A failed reply always ends with a short explanation and two actions: **open the providers screen** and **try again**. These are the usual reasons:

| What it says | What it means | What to do |
| :--- | :--- | :--- |
| *accepted the request but sent nothing back for Ns* | The provider took the request but the model produced nothing before the wait limit. | Try another model from the same provider, or raise the provider's wait limit if you know it is slow to start. |
| *No reply arrived … for Ns* | The answer started but the stream went silent. | Try again, pick a faster model, or raise the wait limit. |
| *The provider answered HTTP 401 / 403* | The key is missing or not allowed to use the model. | Check the key saved for the provider. |
| *The provider answered HTTP 404* | The address or the model name is wrong. | Check the base URL and the model. |
| *Nothing is listening at …* | A local runtime (Ollama, LM Studio) is not running. | Start it, then verify the connection. |
| *Install … and log in, or add an API key* | The CLI of a CLI-based adapter was not found. | Install the CLI and log in, or switch the adapter to an API key. |

A hosted model can be queued, overloaded or unavailable even when the key and the address are right. **Test conversation** with another model on the same provider tells the two cases apart in seconds.

To see exactly what a provider sends back, start the daemon with `NUBI_DEBUG_STREAM=1`. The trace contains the provider's status lines and frames, never the request or its credentials.

---

## Verification & Testing

```bash
# TypeScript check & Vitest unit tests
npm run lint
npm test

# Rust unit tests (provider protocols against local mock servers) & integration tests
cd src-tauri && cargo test

# End-to-end Playwright tests against a live daemon (see CONTRIBUTING.md for the setup)
npm run test:e2e
```

---

## Documentation

- [Architecture & Technical Decisions](docs/ARCHITECTURE.md)
- [Contributing Guide](CONTRIBUTING.md)
- [Security Policy](SECURITY.md)
- [Product Roadmap](ROADMAP.md)

---

## Contact

Nubi is developed by [Alxia](https://alxia.me/). For general inquiries, feedback and partnerships, email [contato@alxia.me](mailto:contato@alxia.me). For security reports, follow the [security policy](SECURITY.md).

---

## License

Original source code and visual assets of **Nubi** are licensed under the [Apache License, Version 2.0](LICENSE).
