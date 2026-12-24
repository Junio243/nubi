# Nubi — Architecture & Engineering Notes

**Slogan:** *Your little team of AI agents.*
**License:** Apache-2.0
**Stack:** Tauri 2 · Rust (Tokio, Axum, Rusqlite, Keyring / AES-GCM) · React 19 · TypeScript · SQLite (WAL + FTS5) · ACP · MCP · WebSocket

This document describes the code as it is. When the two disagree, the code wins and this file should be corrected.

---

## 1. Design Philosophy

Nubi is a **local-first desktop workspace** for working alongside a small team of AI agents on Windows, Linux and macOS. Quality of autonomy, memory, browsing and 3D companions takes priority over a hard low-RAM budget; limits stay configurable.

1. **Native shell, real companions, configurable cost:**
   - The UI renders in the system WebView through **Tauri 2** (WebView2 on Windows, WebKitGTK on Linux, WKWebView on macOS).
   - The core — orchestration, SQLite persistence, provider streaming, subprocess handling, the scheduler loop and the remote gateway — runs in asynchronous **Rust (`tokio`)**.
   - Companions render in Three.js when WebGL is available, with SVG fallback and `prefers-reduced-motion`.

2. **No simulated features, no decorative buttons:**
   - Every control in the UI calls a real Rust command or reacts to a real backend event.
   - When a CLI is missing or a key is absent, Nubi says so: `probe_provider` checks the real binary or endpoint and **Test conversation** runs a real one-line chat with the model.

3. **Waits are bounded and explainable:**
   - A provider call never hangs without a reason. It ends with the answer, with a Stop, or with a message that says what happened and what to do next.

---

## 2. High-Level Architecture

```mermaid
flowchart TD
    UI["React + TypeScript desktop UI (light/dark pastel theme)"]
    Remote["Remote client (browser) with the gateway token"]

    subgraph Core["Nubi core (Rust) — src-tauri/src"]
        RPC["Command layer: Tauri commands + Axum HTTP/WebSocket gateway (gateway.rs, lib.rs)"]
        Orch["Orchestrator (orchestrator.rs, orchestrator/turns.rs)"]
        Prov["Providers (providers/): streaming HTTP adapters + CLI adapters"]
        Proto["Protocols (protocols.rs): ACP and MCP clients"]
        Tools["System tools (system_tools.rs): terminal, URL reader, computer control, GitHub, plugin hooks"]
        WS["Workspace manager (workspace.rs)"]
        Vault["Credential vault (security.rs)"]
        DB[("Storage (storage.rs): SQLite WAL + FTS5")]
    end

    UI <-->|"Tauri IPC · events"| RPC
    Remote <-->|"Bearer token · HTTP + WebSocket"| RPC
    RPC --> Orch
    RPC --> Tools
    RPC --> Proto
    Orch --> Prov
    Orch --> Tools
    Orch --> WS
    Prov --> Vault
    Orch --> DB
    Tools --> DB
    RPC --> DB
```

One command layer serves both front ends: the `nubi_rpc` Tauri command inside the desktop app, and `POST /api/rpc` plus `/ws` on the gateway. The React bridge (`src/api/bridge.ts`) picks the first inside Tauri and the second in a browser, so both run the same Rust code. Backend events reach the UI as `nubi-event` (Tauri event bus or WebSocket): `room.message`, `agent.turn`, `agent.delta`, `agent.status`, `task.updated`, `agents.changed`, `schedule.executed`.

---

## 3. Repository Layout

| Path | What lives there |
| :--- | :--- |
| `src/` | React app: `App.tsx` (shell, navigation, state, event subscription), `components/`, `hooks/`, `i18n/`, `styles/`, `types/`, `api/bridge.ts`, `test/` |
| `src-tauri/src/lib.rs` | Tauri shell: `nubi_rpc`, the embedded browser commands, event forwarding, gateway start-up |
| `src-tauri/src/main.rs`, `src-tauri/src/bin/daemon.rs` | Desktop entry point and the headless `nubi-daemon` binary |
| `src-tauri/src/gateway.rs` | The RPC command table and the Axum HTTP/WebSocket gateway |
| `src-tauri/src/orchestrator.rs` | `NubiCore`: agent prompts, room routing, scheduler, event bus |
| `src-tauri/src/orchestrator/turns.rs` | Agent turns: streaming, cancellation, directives, parallel tasks |
| `src-tauri/src/providers/` | Provider calls: `mod.rs` (entry point, limits, health probe), `stream.rs` (streaming driver), `wire.rs` (HTTP protocols), `cli.rs` (CLI adapters), `tests.rs` |
| `src-tauri/src/protocols.rs` | ACP and MCP clients, Windows shim handling |
| `src-tauri/src/storage.rs` | SQLite schema, migrations and queries |
| `src-tauri/src/sandbox.rs` | OS-level command confinement (Landlock / Seatbelt / Job Object, sanitized env) |
| `src-tauri/src/security.rs` | Credential vault |
| `src-tauri/src/workspace.rs` | Per-agent workspace folders and path confinement |
| `src-tauri/src/system_tools.rs` | Terminal, URL text extraction, computer control, GitHub, plugin hooks |
| `src-tauri/src/models.rs` | Shared types and `NubiError` |
| `e2e/`, `src/test/`, `src-tauri/tests/` | Playwright end-to-end test, Vitest unit tests, Rust integration test |
| `.github/workflows/` | CI on every push to `main`; draft installers on `v*.*.*` tags |

---

## 4. The Rust Core

### 4.1 Storage (`storage.rs`)

SQLite in WAL mode with foreign keys, through `rusqlite` with the `bundled` feature. The schema is created on first start and extended by additive migrations (`add_column_if_missing`), so an existing database keeps working.

| Table | Purpose |
| :--- | :--- |
| `agents` | Name, role, personality, avatar (variant, accessory, eyes), accent color, provider and model, workspace path, autonomy level, allowed tools, current status and mood |
| `providers` | Official adapters including Codex, Claude Code, Gemini, Grok, Kimi Code, Antigravity, OpenCode, Hermes, Copilot, Cursor, ZCode, Ollama, LM Studio and OpenAI-compatible endpoints |
| `rooms`, `messages` | 1:1 and team rooms, and their messages with token counts and a JSON metadata column |
| `memories`, `memories_fts` | Team memory with an FTS5 full-text index |
| `tasks` | Delegated and parallel tasks with status, output and parallel group |
| `mcp_servers`, `skills`, `plugins` | Connected MCP servers, the skills catalog and registered plugins |
| `schedules` | Interval-based scheduled prompts |
| `permission_requests` | Approvals waiting for the user |
| `token_usage`, `audit_logs`, `notifications`, `app_settings` | Usage ledger, audit trail, notifications and key/value settings |

On start-up, `reset_transient_agent_statuses` returns every agent that was left `thinking` or `working` by a previous run to `idle`.

### 4.2 Credential Vault (`security.rs`)

Secrets (provider keys, the GitHub token, the gateway token) are never written in plaintext to SQLite or `localStorage`. Each one is stored under a name such as `provider:<id>` in the operating system's credential manager through `keyring` (Windows Credential Manager, macOS Keychain, Linux Secret Service). The AES-256-GCM master key is a random 32-byte value that lives **only inside the OS keychain** (`vault-master-key-v1`); the encrypted file is a backup sealed with it. When the OS keychain is unavailable - headless CI sets `NUBI_DISABLE_OS_KEYCHAIN=1` - the master key is derived with **PBKDF2-HMAC-SHA256 (600,000 iterations)** from a per-installation random salt and a host label. Vaults written by Nubi 0.1.0 (single SHA-256 key) are still readable and are re-sealed under the new key on the next write.

### 4.3 Workspace Isolation (`workspace.rs`)

Every agent gets a folder under `<app_data>/workspaces/<agent-id>/`. `resolve_confined_path` canonicalizes every path used by the file manager and rejects anything that leaves the workspace root (`..` traversal, absolute paths, symlink escapes).

### 4.4 Providers (`providers/`)

`execute_provider_turn` is the single entry point for every model call:

```rust
execute_provider_turn(provider, model, turns, workspace_dir, vault, cancel, on_delta)
    -> InferenceOutput { content, prompt_tokens, completion_tokens, transport_used,
                         truncated, stopped, first_token_ms }
```

It reads the key from the vault, builds `TurnLimits` for the provider and picks the transport by adapter id: Ollama speaks its NDJSON API, LM Studio and OpenAI-compatible endpoints (including Grok) speak the OpenAI-compatible protocol, Gemini and Claude Code use their REST APIs or their CLIs, and the remaining CLI adapters use their binary when it is installed and fall back to the configured base URL.

**HTTP protocols (`wire.rs`).** OpenAI-compatible `/chat/completions` with `stream: true` and `stream_options.include_usage`; Anthropic Messages (`message_start`, `content_block_delta`, `message_delta`, `message_stop`) with strict user/assistant alternation; Gemini `generateContent` with `alt=sse`, sending the key in the `x-goog-api-key` header and never in the URL; Ollama NDJSON. Gemini `thought` parts and OpenAI-style `reasoning_content` deltas are not shown as answer text.

**The streaming driver (`stream.rs`).** All HTTP adapters share one loop:

| Rule | Value |
| :--- | :--- |
| Connect timeout | 10 s |
| Idle timeout — the longest silence allowed, including the wait for the response headers | 120 s by default, 15 s to 1 h per provider |
| Total limit for one turn | 10 min |
| Limit for one CLI process | 5 min |
| Largest reply | 300,000 characters (the reply is kept and flagged as truncated) |
| Automatic retry | Up to 3 attempts, only for connect failures and for 408/429/500/502/503/504/529 that arrive within 20 s |
| Compatibility fallback | On 400/415/422/501 the request is resent without optional extras, then without streaming |

Silence is measured with the clock, not with polling: frames that carry model output restart the idle timer, while keep-alive comments and empty pings do not. A 504 that follows minutes of silence is reported immediately instead of being retried, because repeating the attempt would repeat the wait. Every failure becomes a plain sentence with a next step (see the README table), and error bodies are stripped of the key before they are shown.

**Cancellation.** Each turn holds a `CancelToken` that the loop checks every 250 ms. Stopping keeps the text written so far: a room reply is saved with `stopped: true`, and a turn stopped before any text fails with `NubiError::Cancelled`, which is not reported as a provider failure.

**CLI adapters (`cli.rs`).** Each CLI has a small spec (argument flags, stdin flags and environment variable for the key). The conversation is flattened into one prompt, capped at 28,000 characters keeping the head and the tail. On Windows, `npm` `.cmd` shims are routed through `cmd.exe` and receive the prompt on stdin; child processes are killed when the turn is dropped or stopped.

**Diagnostics.** `NUBI_DEBUG_STREAM=1` prints each attempt, HTTP status, redacted error body and raw frame to stderr. It never prints the request or the key.

**Tests (`tests.rs`).** Twenty-two tests run against local Axum servers that speak each wire protocol: retries after a rate limit, the compatibility fallbacks, JSON replies from servers that ignore streaming, stalls, partial replies, stopping, authentication errors that must not echo the key, and the Windows shim path.

### 4.5 Protocols (`protocols.rs`)

- **ACP:** a JSON-RPC 2.0 client over `stdio` that runs `initialize` → `session/new` → `session/prompt` and collects the agent's text from `session/update` notifications.
- **MCP:** a JSON-RPC 2.0 client for `stdio` child servers and HTTP endpoints (`initialize`, `tools/list`, `tools/call`).

### 4.6 Command Layer and Gateway (`gateway.rs`, `lib.rs`)

Sixty-two RPC commands cover agents, providers, rooms and messages, memory, tasks, workspace files, the terminal, MCP servers, skills, plugins, schedules, computer control, GitHub, permissions, usage, audit logs, notifications and remote access. Each command is a match arm on the command name, shared by the Tauri command and the HTTP route.

The gateway is an Axum server with `POST /api/rpc`, `GET /api/health` and `/ws`. It is enabled by default on `127.0.0.1:1425` with a 192-bit token (`nubi_…`) generated on first start and kept in the vault; the bind address, port and on/off state are changed from the **Remote Access** screen. A request must present the token as a bearer header (or, for browser WebSockets, a base64url credential in the subprotocol header), compared in **constant time**; failed attempts are written to the audit log and, after 8 failures per minute, the client address is rate-limited with HTTP 429. Browser CORS access and WebSocket origins require the explicit `remote_allowed_origins` list. WebSocket RPC replies carry `{"ok":true|false}` per request, frames are capped at 64 KiB and messages at 256 KiB, and every RPC error is delivered to the client instead of being swallowed.

### 4.7 Orchestrator (`orchestrator.rs`, `orchestrator/turns.rs`)

- **Routing.** `@AgentName` mentions pick the agents that answer, `@team`, `@all` or `@equipe` ask everyone in the room, and a message without a mention goes to the room's first agent. The responders run concurrently.
- **Context.** The system prompt carries the agent's identity, personality and autonomy level, its workspace path, its teammates in the room, up to six memories found by FTS5 for the current message, and the installed skills. The last 14 room messages follow, each prefixed with its author.
- **Turns.** One turn at a time per agent per scope: a message that arrives meanwhile waits and is answered after. Text is forwarded to the UI as batched `agent.delta` events (at least 48 characters or 90 ms apart), and the turn registry lets the UI show what is running and stop it.
- **Directives.** An answer may contain ```` ```nubi-action ```` blocks with a JSON directive. They are removed from the visible text and executed: `remember_fact`, `write_file`, `run_command` and `delegate_task`. Under `supervised` autonomy a file write queues a permission request unless that path was approved before; shell directives require both the terminal tool and prior command approval. Each directive is checked against the agent tool list.
- **Failures.** A failed turn saves a system message with the provider, model, reason and duration in its metadata, so the UI can offer *open the providers screen* and *try again*.
- **Scheduler.** A loop wakes every 20 seconds and runs enabled schedules whose interval has elapsed.

### 4.8 System Tools (`system_tools.rs`)

- **Terminal:** `run_workspace_terminal` runs one command inside a **real OS sandbox** (`sandbox.rs`): Landlock on Linux (writes refused outside the workspace and a private temp dir; on kernels 6.7+ all TCP refused), Seatbelt on macOS (deny-by-default profile, no network), a kill-on-close Job Object on Windows (32 processes, 1 GiB, no filesystem or network isolation), a sanitized environment on every platform, 1 MiB output caps, process-tree kill on timeout, and `NUBI_TERMINAL_NO_SANDBOX=1` as the documented opt-out (audited in the result's `sandbox` field).
- **URL reader:** `inspect_web_url` fetches a page and extracts its title and readable text.
- **Computer control:** screen capture, clipboard read and write, opening a URL or application, and a system snapshot. The `computer_control_policy` setting is `authorized` (default) or `disabled`, and every run is audited.
- **GitHub:** lists the open issues and pull requests of a repository and creates issues, with the token stored in the vault.
- **Plugin hooks:** a plugin's `entrypoint_command` runs in a shell (`powershell.exe -NoProfile -Command` on Windows, `sh -c` elsewhere) with a 10-second limit when its `hook_event` matches.

### 4.9 Desktop Shell (`lib.rs`, `main.rs`)

`nubi_rpc` forwards a command to the same match arms as the gateway and emits backend events on the Tauri event bus. `nubi_browser_dock` and `nubi_browser_close` attach a native child webview to the integrated browser panel.

---

## 5. The Frontend (`src/`)

- **`App.tsx`** owns navigation and shared state. It subscribes to `nubi-event` and refreshes with a 180 ms debounce, ignoring the high-frequency `agent.delta` and `agent.status` topics.
- **`api/bridge.ts`** wraps `nubi_rpc` for Tauri and the gateway for browsers, and subscribes to events over the Tauri event bus or a WebSocket.
- **`components/`** — `ChatRoomsPanel` (rooms, live replies, memory), `AgentsPanel` (team and the avatar customizer), `ProvidersPanel` (keys, health, **Test conversation**), `TasksAndEcosystemPanels`, `WorkspaceToolsPanels`, `AutomationAndGovernancePanels`, `NubiMascot`, `MascotWidgets`, `MessageContent`.
- **Chat replies.** `ChatRoomsPanel` keeps a draft per running turn, fed by `agent.delta`, and replaces it when the saved `room.message` arrives. Only saved messages are inside the `role="log"` region, so streamed text is not announced piece by piece.
- **`MessageContent`** renders the markdown agents write (headings, lists, quotes, code fences, emphasis, http(s) links) as text nodes, so model output can never inject markup.
- **`NubiMascot`** draws an avatar from a species (cloud, star, ghost, cat, bunny, sprout), an accessory, an eye style and an accent color, and animates it by activity (idle, thinking, working, done, resting, curious, alert, listening). `useAppMood` derives that state from the team's status, the user typing and the last turn result.
- **`i18n/translations.ts`** holds the `pt-BR` table; the `en` table is typed against it, so a missing key fails the type check. The default language follows the browser.
- **`styles/theme.css`** defines the light and dark palettes as custom properties; **`styles/mascot.css`** holds the mascot animations. Both respect `prefers-reduced-motion`.
- **Tests (`src/test/`)** cover the mascot and mood hook, `MessageContent`, chat streaming against a hand-cranked event bus, the avatar customizer and the provider test panel.

---

## 6. Technical Decisions and Known Constraints

1. **Bundled SQLite (`rusqlite` with `bundled`).** No system SQLite dependency and FTS5 available on every platform. The database is behind a mutex rather than an async pool.
2. **One command layer for desktop and browser.** The same RPC arms serve Tauri IPC and the HTTP gateway, which is also what the Playwright end-to-end test drives.
3. **No total request timeout for HTTP providers.** A slow model may answer for as long as it keeps producing output; only silence, a limit or a Stop ends the wait. This replaced a single 120-second timeout that made slow hosted models look like broken connections.
4. **Failures carry a next step.** Provider errors are written for the person reading them, and the UI pairs them with actions instead of raw error codes.
5. **A `desktop` Cargo feature** separates the core from the Tauri shell, so `cargo build --no-default-features --bin nubi-daemon` builds the headless daemon alone.

Known constraints, to be honest about the current state:

- The Tauri Content Security Policy is restrictive (`default-src 'self'; script-src 'self'; …`) but styles still need `'unsafe-inline'`, and Trusted Types are not enabled yet.
- The terminal runs single commands inside the OS sandbox; there is no interactive PTY session yet.
- The ACP client does not surface `session/request_permission` requests, and the UI-initiated terminal and file actions run inside the OS sandbox but without the approval queue.
- Audit records exist for agent, provider, GitHub, remote-access, terminal, workspace, memory, plugin and computer-control actions, but not for permission decisions.
- The GitHub integration lists issues and pull requests and creates issues; it does not create pull requests or run local `git` operations.
