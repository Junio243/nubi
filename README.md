<p align="center">
  English | <a href="README.pt-BR.md">Português (Brasil)</a>
</p>

<p align="center">
  <img src="public/nubi-icon.svg" width="112" height="112" alt="Nubi Robotic Cloud Mascot" />
</p>

<h1 align="center">Nubi</h1>
<p align="center"><strong>Your little team of AI agents.</strong></p>

<p align="center">
  Open-source, lightweight cross-platform desktop workspace by <a href="https://alxia.me"><strong>Alxia</strong></a> for chatting with, delegating to, and automating alongside a small team of AI agents — built with <strong>Tauri 2</strong>, <strong>Rust</strong>, <strong>React + TypeScript</strong>, and <strong>SQLite</strong>.
</p>

<p align="center">
  <a href="LICENSE"><img src="https://img.shields.io/badge/License-Apache_2.0-8B76F6.svg" alt="License: Apache 2.0" /></a>
  <img src="https://img.shields.io/badge/Status-v1.0.0-8B76F6.svg" alt="Status: v1.0.0" />
  <img src="https://img.shields.io/badge/Tauri-2.x-66B2FF.svg" alt="Tauri 2" />
  <img src="https://img.shields.io/badge/Rust-Stable-4BC29F.svg" alt="Rust" />
  <img src="https://img.shields.io/badge/Platform-Windows%20%7C%20macOS%20%7C%20Linux-EDE8FF.svg" alt="Platforms" />
</p>

<p align="center">
  <a href="https://github.com/Junio243/nubi/releases">Download installers</a> ·
  <a href="https://alxia.me">alxia.me</a> ·
  <a href="mailto:contato@alxia.me">contato@alxia.me</a> ·
  <a href="SECURITY.md">Security</a> ·
  <a href="CONTRIBUTING.md">Contributing</a>
</p>

> **Release notice:** [Nubi v1.0.0](https://github.com/Junio243/nubi/releases/tag/v1.0.0) is the published version. The plush companions below are a preview of the next update. **Desktop installers are not yet digitally signed** — Windows SmartScreen and macOS Gatekeeper may show a warning, and macOS builds are not notarized. Always verify downloads with `SHA256SUMS.txt` attached to the release. A chatbot subscription does not include API or CLI access.

---

## First Access & Autonomy

A brand-new installation starts completely empty — no fake agents, rooms, or pre-made automations. **Nubi** introduces itself, asks what it can call you (optional) and what you want to achieve first, guides you through connecting an AI provider, and lets you review your first companion before sending a single message.

In the development build, **Chat with Nubi** opens your personal conversation after setup. Try *“Every day at 8am, prepare my report”*. Check the action and time before approving. A scheduled response requires a running app and an available AI connection. You can also deny the request.

An ordinary approval applies once. Where available, **Approve & allow routine** also grants future access to the tool within the active policy. Review or revoke grants in **Advanced → Governance & Memory**. [Read about tool permissions and limitations](docs/goal-execution.md).

The home and rooms remain accessible from the sidebar. Under **Advanced**, the team creator keeps a proposal when you switch panels in the same session. Local suggestions are identified before activation.

### Meet the new companions · development preview

[Personal chat](docs/screens/chat-pessoal.png) · [Approving a routine](docs/screens/chat-aprovacao.png) (screenshots in Brazilian Portuguese)

Click Nubi or press Enter while the portrait has focus. The puppy lifts its paws and reacts to your greeting. This works locally before connecting a model. The screenshots show the development build. The four companions in the house were created for testing. A new profile starts empty.

![First meeting with Nubi](docs/screens/first-run.png)

[Pet Nubi](docs/screens/greeting.png) · [Compare the 3D models](docs/screens/companions.png)

## Cozy 3D Living House & Collectible Companions

WebGL 2 renders an enclosed cozy 3D house with hardwood planks, an arched day/night window (drifting clouds in Light mode, twinkling stars and moon in Dark mode), soft shadows, rounded wooden desks with glowing activity monitors, a bookshelf, plant, glowing floor lamp, and plush cushions — alongside ten collectible articulated companion species with walking feet and distinct personalities.

![Cozy 3D living house — light theme](docs/screens/room.png)

Hover, click, or double-click any companion directly inside the 3D house to select it or open chat. Drag seats below (or press Alt + Left/Right) to rearrange. Companions walk to desks while working, celebrate finished tasks, alert on issues, and sleep on cushions when idle. A clean **Professional mode** toggle is available for distraction-free workflows, and hardware without WebGL gracefully keeps the vector portraits.

[First access](docs/screens/first-run.png) · [Dark theme](docs/screens/night.png) · [Memory, browsing and terminal in one request](docs/screens/tools.png)

In a live stationery shop test, Nubi proposed a team called **Papel & Carinho**. Lili wrote a notebook description and asked Tico to check the facts and word count. [See their exchange in Portuguese](docs/screens/team-handoff.png). The names and product belong to a test profile. Nothing was published to a store.

---

## Natural-Language Team Creation

Describe a goal in plain English or Portuguese — for example, *"Prepare a weekly report for my online store"*. Nubi proposes a ready-to-review team blueprint with suggested agents, model, tools, and optional interval. Scheduling is always opt-in. With no AI provider connected, Nubi falls back to a local `smart_template` proposal; a connected provider is required for live model replies.

![Natural-language team creation review](docs/screens/team.png)

[Open the team's room](docs/screens/chat.png) · [Verification notes and limitations](docs/BETA.md)

---

## No-Code Automations & Workflows

Build multi-step automations visually with manual, schedule, or event triggers, conditional branching, retries, fallback-agent recovery, permission gating, proactive notifications, execution history, and reusable templates — or synthesize a draft workflow from natural language.

![No-code workflow builder](docs/screens/workflow.png)

---

## Why Nubi?

- **Welcoming and expressive:** an animated robotic cloud mascot that reacts to what the team is doing, and a customizable 3D/vector avatar for every agent in a calming pastel palette with **Light** and **Dark** themes. The interface speaks `en` and `pt-BR`.
- **Featherweight native performance:** built on **Tauri 2 + Rust + SQLite (WAL + FTS5)** instead of Electron. Low idle footprint and **no dedicated GPU required**.
- **Bring your own subscriptions, accounts, and local models:** connects through official CLIs, **ACP (Agent Client Protocol)**, and official REST APIs — never through a middleman subscription.
- **Security and isolation:** credentials use the OS keychain with an AES-256-GCM encrypted fallback (PBKDF2-HMAC-SHA256, 600,000 iterations in release builds). Agents have separate confined workspaces. Terminal protections vary by platform: Landlock on Linux (kernel 5.13+, TCP blocked on 6.7+), Seatbelt on macOS, and a kill-on-close Job Object on Windows (32-process / 1 GiB limits, retaining the user's filesystem and network permissions). Read [SECURITY.md](SECURITY.md) before granting tools.

---

## Supported AI Integrations

A chatbot subscription does not include API or CLI access. Nubi checks the official interface for each provider before treating it as ready.

| Provider | Official interface | Supported auth |
| :--- | :--- | :--- |
| **OpenAI Codex** | `@openai/codex` CLI (`codex exec`) and OpenAI API | ChatGPT subscription (CLI) or `OPENAI_API_KEY` |
| **Claude Code** | `claude` CLI (`claude -p`) and Anthropic Messages API | Claude subscription (CLI) or `ANTHROPIC_API_KEY` |
| **Google Gemini** | `@google/gemini-cli` (`gemini -p`) and Gemini REST v1beta | Google account (CLI) or `GEMINI_API_KEY` |
| **xAI Grok** | Grok CLI (`grok -p`) and xAI REST API (`https://api.x.ai/v1`) | Grok CLI login or `XAI_API_KEY` |
| **Kimi Code** | Kimi Code CLI (`kimi -p`) and Moonshot API (`https://api.moonshot.ai/v1`) | Kimi Code login or Moonshot API key |
| **Google Antigravity** | Antigravity CLI (`agy -p`) | Antigravity CLI account |
| **Hermes Agent** | Nous Research `hermes` CLI and OpenAI-compatible gateway | Local Hermes profile or API key |
| **OpenCode** | `opencode` CLI (`opencode run`) and OpenCode HTTP daemon | OpenCode CLI account or API key |
| **ZCode** | Z.ai `zcode` CLI and GLM REST API | ZCode CLI login or Z.ai API key |
| **GitHub Copilot** | `gh copilot` / `github-copilot-cli` and GitHub Models API | GitHub account (`gh auth`) or GitHub token |
| **Cursor** | Cursor Agent CLI (`cursor-agent`) | Cursor account or `CURSOR_API_KEY` |
| **Ollama** | Local Ollama HTTP API (`http://127.0.0.1:11434/api/chat`) | None |
| **LM Studio** | Local LM Studio server (`http://127.0.0.1:1234/v1`) | None |
| **OpenAI-Compatible** | Standard `/v1/chat/completions` (NVIDIA NIM, OpenRouter, DeepSeek, Groq, vLLM, …) | Custom base URL and API key |

Every HTTP adapter streams the answer as it is written. A turn ends when the model finishes, when the user presses **Stop**, or when the provider stays silent for longer than the configured wait limit — see [When an agent does not answer](#when-an-agent-does-not-answer).

---

## Key Capabilities

- **Personalized agent team:** name, role, personality, avatar, provider, model, autonomy tier, and allowed tools per agent.
- **Live conversations, 1:1 and team:** replies stream into chat as they are written; `@AgentName` routes to one agent, `@team` asks everyone in the room, and any reply can be stopped halfway and kept as-is.
- **Parallel tasks:** fan out independent subtasks to several agents and follow each live in the task ledger.
- **Natural-language team creator & no-code workflows:** reviewable proposals, opt-in scheduling, conditional steps, retries, and fallback agents.
- **"Test conversation":** a real one-line chat check from **AI Providers** to confirm a model responds.
- **Cognitive memory & identity (SQLite FTS5 + semantic embeddings):** episodic, semantic, and procedural memory with automatic preference learning across restarts, periodic consolidation, and export of `MEMORY.md`, `USER.md`, `AGENTS.md`, `TOOLS.md`, `SOUL.md`, and `HEARTBEAT.md` without storing credentials. Includes **Heartbeat** proactive checks and global memory pause controls.
- **ACP, MCP, and WebSocket protocols:** connect stdio or HTTP **Model Context Protocol (MCP)** servers, talk to agents over **ACP**, and reach Nubi remotely via an authenticated HTTP/WebSocket gateway (multiplexed event bus).
- **Integrated desktop workspace:**
  - **Isolated file manager** per agent workspace, with path-traversal and symlink-escape protection.
  - **Interactive PTY/ConPTY workspace terminal** inside the selected agent's workspace with OS sandbox confinement.
  - **Shared live Playwright browser** (the exact same session the user watches and controls inside the app — multi-engine search, dynamic navigation, tabs, uploads, downloads, screenshots, and PDF verification).
  - **Authorized computer control** (screen capture, clipboard, system snapshot), which can be switched off entirely.
  - **GitHub integration** (list open issues and pull requests, create issues, Actions monitor).
  - **Skills catalog & confirmation-gated proposals, plugin hooks, smart setup diagnostics, token usage, standing routine grants, permission queue, and append-only audit log.**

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

Open **AI Providers**, pick an adapter, choose **Configure Account / Key**, and save a key (or leave a local runtime such as Ollama running). Then:

1. **Verify Connection** checks that the endpoint or CLI answers and lists available models.
2. **Test conversation** sends a real one-line chat to the configured model and shows the reply or failure reason.

The same screen holds the **max wait for a reply** per provider (15 s to 1 h, 120 s by default).

### 4. Build production desktop installers

```bash
npm run tauri build
```

Produces native installers under `src-tauri/target/release/bundle/` (`.msi` / `.exe` on Windows, `.dmg` / `.app` on macOS, `.deb` / `.rpm` / `.AppImage` on Linux).

### 5. Run headless / remote daemon mode

```bash
cargo run --manifest-path src-tauri/Cargo.toml --bin nubi-daemon
```

For browser access, set a random bearer token through `NUBI_REMOTE_TOKEN` in the daemon environment. Set `NUBI_ALLOWED_ORIGINS` to the exact UI origin, for example `http://127.0.0.1:1420` for local preview. Use HTTPS for non-local connections. Credentials last for the browser tab session.

| Variable | Meaning | Default |
| :--- | :--- | :--- |
| `NUBI_DATA_DIR` | Folder for the database, vault, and workspaces | `<temp dir>/nubi-daemon-data` |
| `NUBI_PORT` | Gateway port | `1425` |
| `NUBI_ALLOWED_ORIGINS` | Comma-separated UI origins saved on startup | No origins on first install |
| `NUBI_REMOTE_TOKEN` | Gateway bearer token | Generated on first start |
| `NUBI_DEBUG_STREAM` | `1` traces provider attempts and frames to stderr | off |
| `NUBI_DISABLE_OS_KEYCHAIN` | `1` skips the OS keychain and uses the encrypted file vault only (for CI) | off |
| `NUBI_TERMINAL_NO_SANDBOX` | `1` disables the OS sandbox layer (recorded in audit log); only for unsupported systems (e.g. WSL1) | off |

The gateway binds to `127.0.0.1` by default. See [SECURITY.md](SECURITY.md) before enabling remote access.

---

## When an agent does not answer

| What it says | What it means | What to do |
| :--- | :--- | :--- |
| *accepted the request but sent nothing back for Ns* | The provider took the request but the model produced nothing before the wait limit. | Try another model or raise the provider's wait limit. |
| *No reply arrived … for Ns* | The answer started but the stream went silent. | Try again, pick a faster model, or raise the wait limit. |
| *The provider answered HTTP 401 / 403* | The key is missing or not allowed to use the model. | Check the key saved for the provider. |
| *The provider answered HTTP 404* | The address or the model name is wrong. | Check the base URL and the model. |
| *Nothing is listening at …* | A local runtime (Ollama, LM Studio) is not running. | Start it, then verify the connection. |
| *Install … and log in, or add an API key* | The CLI of a CLI-based adapter was not found. | Install the CLI and log in, or switch to an API key. |

To inspect provider frames, start the daemon with `NUBI_DEBUG_STREAM=1`.

---

## Verification & Testing

```bash
# TypeScript check, Vitest unit tests & production bundle
npm run lint
npm test
npm run build

# Rust unit & integration tests (use NUBI_DISABLE_OS_KEYCHAIN=1 in headless CI)
cd src-tauri && cargo test --locked --all-targets

# End-to-end Playwright tests against a live daemon (see CONTRIBUTING.md)
npm run test:e2e
```

---

## Documentation

- [Architecture & Technical Decisions](docs/ARCHITECTURE.md)
- [Beta Verification Notes](docs/BETA.md)
- [Contributing Guide](CONTRIBUTING.md)
- [Code of Conduct](CODE_OF_CONDUCT.md)
- [Security Policy](SECURITY.md)
- [Changelog](CHANGELOG.md)
- [Product Roadmap](ROADMAP.md)

---

## About Alxia & Contact

Nubi is developed and maintained by [Alxia](https://alxia.me/). For general inquiries, feedback, and partnerships, email [contato@alxia.me](mailto:contato@alxia.me). For security reports, follow the [security policy](SECURITY.md).

- **Website:** [https://alxia.me](https://alxia.me)
- **Contact & security:** [contato@alxia.me](mailto:contato@alxia.me)
- **Repository:** [https://github.com/Junio243/nubi](https://github.com/Junio243/nubi)

---

## License

Original source code and visual assets of **Nubi** are licensed under the [Apache License, Version 2.0](LICENSE).
