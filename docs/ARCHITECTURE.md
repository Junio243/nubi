# Nubi — Architecture & Engineering Specification

**Slogan:** *Your little team of AI agents.*  
**License:** Apache-2.0  
**Stack:** Tauri 2 · Rust (Tokio, Axum, Rusqlite, Keyring/AES-GCM, Portable-PTY) · React 19 · TypeScript · SQLite (WAL + FTS5) · ACP · MCP · WebSocket

---

## 1. Design Philosophy & Resource Efficiency

Nubi is engineered as a **local-first, zero-bloat desktop platform** for orchestrating an autonomous team of AI agents across Windows, Linux, and macOS:

1. **Low Memory & CPU Footprint (No Dedicated GPU Required):**
   - Native system WebView via **Tauri 2** (WebView2 on Windows, WebKitGTK on Linux, WKWebView on macOS) instead of bundling Chromium/Electron, saving ~250–400 MB RAM at idle.
   - Core orchestration, database persistence, process isolation, PTY terminal multiplexers, ACP/MCP stdio transports, scheduler ticks, and remote WebSocket gateway run directly in asynchronous **Rust (`tokio`)** with zero GC pauses.
   - Pure SVG + CSS GPU-friendly composited animations (`transform`/`opacity`) for the Nubi robotic cloud mascot and agent avatars—zero heavy 3D/WebGL dependencies.

2. **No Simulated Features / No Decorative Dead Buttons:**
   - Every capability in the UI connects to a real Rust command or WebSocket stream.
   - When an external CLI binary (e.g., `claude`, `codex`, `gemini`) is not installed or an API key is missing, Nubi performs real binary/endpoint health probing (`probe_provider`) and presents actionable setup/auth diagnostics rather than returning fake canned AI responses.

---

## 2. High-Level System Architecture

```mermaid
flowchart TD
    UI["React + TypeScript Desktop UI (Light/Dark Pastel Lavender & Sky)"]
    Remote["Authenticated Remote Client (Browser / Mobile via Token)"]

    subgraph Core["Nubi Core Engine (Rust / Tauri 2)"]
        IPC["Tauri Commands & Event Bus + Axum WebSocket Gateway"]
        Orch["Multi-Agent Orchestrator (1:1, Group Rooms, Parallel DAG Delegation)"]
        Perm["Permission & Computer Control Guard (Scoped Policies + Approval Queue)"]
        Adapters["Unified Provider Registry (12 Official Adapters: HTTP + ACP + CLI)"]
        ACP["ACP JSON-RPC 2.0 Client (stdio initialize / session / prompt)"]
        MCP["MCP Client Host (stdio & HTTP JSON-RPC tools/list & tools/call)"]
        Term["Integrated PTY & Isolated Workspace Sandbox Manager"]
        Browser["Integrated Browser Controller (Tauri Multi-Webview + Inspector)"]
        Sched["Cron & Proactive Task Scheduler + Native Notifications"]
        Plugins["Skills & Plugin Runtime (Manifest Loader + Hook Execution)"]
        Vault["Credential Vault (OS Keychain + AES-256-GCM Fallback)"]
        DB[("SQLite WAL + FTS5 Memory, Tokens & Audit Ledger")]
    end

    UI <-->|"Tauri IPC & Events"| IPC
    Remote <-->|"Bearer Auth + WebSocket"| IPC
    IPC --> Orch
    Orch --> Perm
    Orch --> Adapters
    Orch --> MCP
    Adapters --> ACP
    Orch --> Term
    Orch --> Browser
    Sched --> Orch
    Plugins --> Orch
    Adapters --> Vault
    Orch --> DB
    Perm --> DB
```

---

## 3. Core Subsystems

### 3.1 Storage & Persistent Contextual Memory (`storage/`)
- **SQLite with WAL mode & Foreign Keys** (`rusqlite` with `bundled` SQLite for deterministic cross-platform builds across Windows/Linux/macOS).
- **Schema Tables:**
  - `agents`: ID, name, role, personality prompt, avatar preset/expression, accent color, default provider, default model, isolated workspace path, autonomy level (`supervised`, `balanced`, `autonomous`), allowed tools, created/updated timestamps.
  - `provider_configs`: Provider ID, auth mode (`api_key`, `cli_account`, `oauth_token`, `local_no_auth`), base URL, binary path, default model, enabled status, last health check JSON.
  - `rooms`: Individual (`direct`) and group (`team`) conversation rooms, title, pinned goal, participating agent IDs.
  - `messages`: Room ID, sender kind (`user`, `agent`, `system`, `tool`), sender agent ID, content, structured metadata (delegations, tool calls, diffs), reply-to ID, token usage, latency.
  - `memories` + `memories_fts` (SQLite **FTS5** virtual table): Agent-scoped and shared team memories (`fact`, `preference`, `decision`, `episodic`), importance weight, tags, full-text BM25 retrieval injected automatically into agent context.
  - `tasks`: Delegated & parallel tasks, parent task ID, assigned agent ID, room ID, status (`queued`, `running`, `awaiting_approval`, `completed`, `failed`), input payload, result artifact.
  - `mcp_servers`: Name, transport (`stdio` or `http`), command/URL, args, env vars, enabled state, cached discovered tools.
  - `skills` & `plugins`: Installed skills (prompt/tool bundles) and plugins (JSON manifest + script/webhook extensions), permissions, enabled status.
  - `schedules`: Cron/interval expression, target agent/room, proactive prompt, enabled flag, last run, next run.
  - `token_usage`: Granular ledger per provider, model, agent, room, prompt tokens, completion tokens, estimated cost USD, timestamp.
  - `permission_requests` & `audit_logs`: Immutable trail of file writes, terminal executions, computer control actions, GitHub operations, and remote logins.

### 3.2 Credential Security (`security/`)
- Secrets (API keys, GitHub PATs, remote gateway tokens) are **never stored in plaintext in SQLite or localStorage**.
- Primary backend: Native OS Credential Manager via `keyring` (Windows Credential Manager, macOS Keychain, Linux Secret Service / keyutils).
- Hardened fallback for headless CI/Linux environments: Local encrypted vault using **AES-256-GCM** (`aes-gcm`) with machine-derived + installation salt key stored with `0600` permissions.

### 3.3 Workspace Isolation (`workspace/`)
- Every agent receives a dedicated, sandboxed workspace directory under `<app_data>/workspaces/<agent-slug>/` (or an explicitly authorized project folder).
- Path canonicalization prevents path traversal (`..` escapes) outside an agent's permitted root unless the user approves an elevated `PermissionRequest`.

### 3.4 Provider Adapters (`providers/`)
Nubi verifies official interfaces and implements 12 first-class adapters supporting user accounts, CLI subscriptions, or API keys:

| Provider | Official Interface Used | Auth Modes Supported |
|---|---|---|
| **OpenAI Codex** | Official `@openai/codex` CLI (`codex exec --json` / ACP bridge) + OpenAI Responses/Chat API | ChatGPT Subscription via Codex CLI login, or `OPENAI_API_KEY` |
| **Claude Code** | Official `claude` CLI (`claude -p --output-format json` / `claude-agent-acp`) + Anthropic Messages API (`/v1/messages`) | Claude Pro/Max/Team CLI login, or `ANTHROPIC_API_KEY` |
| **Gemini** | Official `@google/gemini-cli` (`gemini --acp` / `-p`) + Google Gemini REST API (`generativelanguage.googleapis.com/v1beta`) | Google Account CLI login, or `GEMINI_API_KEY` |
| **Grok** | Official xAI REST API (`https://api.x.ai/v1/chat/completions`) | `XAI_API_KEY` |
| **Hermes Agent** | Official Nous Research `hermes` CLI harness + configured OpenAI-compatible inference gateway | Local `~/.hermes` CLI profile or API key |
| **OpenCode** | Official `opencode` CLI (`opencode run --format json`) & local OpenCode HTTP daemon API | OpenCode CLI account/providers or API key |
| **ZCode** | Official Z.ai `zcode` CLI harness + BigModel/Z.ai GLM compatible endpoint (`https://open.bigmodel.cn/api/paas/v4` / `api.z.ai`) | ZCode CLI profile or Z.ai API key |
| **GitHub Copilot** | Official GitHub Copilot CLI (`gh copilot` / `github-copilot-cli`) + GitHub Models / Copilot Chat compatible API with GitHub token | GitHub Account (`gh auth status`) or GitHub Token |
| **Cursor** | Official Cursor Agent CLI (`agent -p --output-format json` / `cursor-agent`) | Cursor Subscription login or `CURSOR_API_KEY` |
| **Ollama** | Official Ollama local HTTP API (`http://127.0.0.1:11434/api/chat` & `/api/tags`) | Local zero-auth or custom bearer token |
| **LM Studio** | Official LM Studio local OpenAI-compatible API (`http://127.0.0.1:1234/v1/chat/completions` & `/v1/models`) | Local zero-auth or custom token |
| **OpenAI-Compatible** | Standard `/v1/chat/completions` & `/v1/models` (OpenRouter, DeepSeek, Groq, vLLM, llama.cpp, Azure, Mistral) | Custom Base URL + Bearer API Key |

### 3.5 ACP, MCP & WebSocket Protocols (`protocols/`)
- **ACP (`protocols/acp.rs`):** Full JSON-RPC 2.0 over `stdio` client implementing `initialize`, `session/new`, `session/prompt`, streaming `session/update` notifications, and `session/request_permission` routed directly to Nubi's Permission Manager.
- **MCP (`protocols/mcp.rs`):** JSON-RPC 2.0 client supporting `stdio` child servers and HTTP JSON-RPC endpoints (`initialize`, `notifications/initialized`, `tools/list`, `tools/call`, `resources/list`). Discovered MCP tools are dynamically exposed to Nubi agents during tool-calling loops.
- **WebSocket Gateway (`protocols/ws_gateway.rs`):** Embedded `axum` HTTP + WebSocket server (opt-in bind to `127.0.0.1` or `0.0.0.0` on configurable port) protected by cryptographic Bearer token (`HMAC`/`SHA-256` token verification), streaming real-time room events, agent status, terminal output, and remote task dispatch.

### 3.6 Multi-Agent Collaboration & Parallel Delegation (`agents/`)
- **Direct & Group Conversations:** Users can chat 1:1 with any agent or create multi-agent rooms where `@mentions` or an elected **Coordinator Agent** decomposes goals into subtasks.
- **Smart Delegation & Parallel Execution:** Agents emit structured `<nubi_delegate>` / JSON tool calls (`delegate_task`, `broadcast_team`, `remember_fact`, `run_workspace_command`, `read_workspace_file`, `write_workspace_file`, `call_mcp_tool`, `github_action`, `computer_action`). Subtasks without data dependencies execute concurrently on `tokio::task::JoinSet` up to configurable concurrency limits.

### 3.7 Integrated Tools: Browser, Terminal, Computer Control, Files, GitHub
- **Integrated Browser:** Native Tauri 2 child `Webview` docking inside the browser workspace panel (so real websites render without `X-Frame-Options` iframe blocks), plus URL navigation, history, page text extraction/fetch inspector for agents, and open-in-external fallback.
- **Integrated Terminal:** Real interactive shell sessions (`powershell.exe` / `cmd.exe` on Windows, `bash`/`zsh` on Linux/macOS) scoped to the active agent's isolated workspace, supporting streaming stdout/stderr, command execution, and process termination.
- **Authorized Computer Control:** Strictly gated by user permission level (`deny`, `ask`, `allow`), providing screen capture (`screenshots` / native OS capture), clipboard read/write, active system metrics, and authorized input/open actions—every invocation recorded in `audit_logs`.
- **GitHub Integration:** Native REST client via `reqwest` supporting repository status, issues list/create, pull requests list/create, and local `git` status/diff/commit operations inside workspaces.

---

## 4. Technical Decisions & Known Constraints Log

1. **Bundled SQLite (`rusqlite` with `bundled` feature):** Chosen over async `sqlx` to eliminate external `libsqlite3-dev` build friction across Windows MSVC, Ubuntu, and macOS while enabling FTS5 out-of-the-box. Accessed safely through a dedicated connection pool / mutex wrapper.
2. **Dual-Mode Desktop + Headless/Remote Parity:** Because developers and automated E2E tests (Playwright) benefit from testing the exact Rust backend over HTTP/WebSocket as well as inside the Tauri desktop shell, the frontend API bridge transparently uses `@tauri-apps/api` when running inside Tauri WebView and falls back to the authenticated Rust Axum gateway when accessed via browser or remote mode. This guarantees 100% real Rust backend execution in both desktop and remote browser clients (zero mocks!).
3. **CLI Harness Wrapping:** Some third-party CLIs (e.g., `claude`, `codex`, `cursor-agent`, `opencode`, `hermes`, `zcode`) evolve flags across versions; Nubi implements configurable command templates with automatic `--version` / `which` / `where.exe` binary discovery and live health verification so users can override flags if a vendor updates their CLI.
4. **Modular Cargo Feature Flag (`desktop` default + core engine):** `src-tauri/Cargo.toml` isolates the core Rust engine (`NubiCore`, SQLite WAL/FTS5, AES-256-GCM/Keyring vault, 12 provider adapters, ACP/MCP JSON-RPC, Axum WebSocket gateway, and `nubi-daemon`) from the Tauri 2 WebView shell via the default `desktop` feature. This enables instant headless server builds (`cargo build --no-default-features --bin nubi-daemon`) and works cleanly even on Windows environments enforcing strict Smart App Control / WDAC policies against unsigned third-party HTML/CSS proc-macro DLLs.
