# Nubi Product & Engineering Roadmap

**Vision:** *Your little team of AI agents* — the lightest, warmest, and most trustworthy open-source desktop workspace for human + multi-agent collaboration.

---

## v0.1 — Foundation Release (Completed ✅)

- [x] **Original Brand & Design System:** Nubi expressive robotic cloud mascot, pastel lavender/sky/white aesthetic, fluid micro-animations, personalized agent avatars, Light & Dark themes, and bilingual `pt-BR` / `en` UI.
- [x] **Ultralight Tauri 2 + Rust Core:** Zero dedicated GPU requirement, bundled SQLite WAL database, low idle memory footprint.
- [x] **12 Official AI Provider Integrations:** OpenAI Codex, Claude Code, Google Gemini, xAI Grok, Hermes Agent, OpenCode, ZCode, GitHub Copilot, Cursor Agent, Ollama, LM Studio, and OpenAI-Compatible endpoints with live interface health probing.
- [x] **Protocols:** Agent Client Protocol (ACP) JSON-RPC 2.0 `stdio` client, Model Context Protocol (MCP) `stdio` + `http` tool discovery & invocation, and authenticated WebSocket real-time gateway.
- [x] **Multi-Agent Collaboration:** Custom agent creation, configurable personalities, 1:1 and group rooms, `@Agent` and `@team` parallel mentions, smart autonomous delegation (`nubi-action`), and `JoinSet` parallel task execution.
- [x] **Persistent Contextual Memory:** SQLite FTS5 full-text BM25 memory store automatically injected into agent prompts.
- [x] **Integrated Workspace Tools:** Isolated per-agent filesystem manager, workspace-scoped integrated terminal, native Tauri multi-webview integrated browser + context extractor, authorized & audited computer control, GitHub Issues/PRs integration, cron/proactive task scheduler, Skills catalog, Plugin hook runtime, token telemetry, permissions queue, and audit logs.
- [x] **Quality & Distribution:** Rust unit & integration tests, Vitest component tests, Playwright E2E suite, and GitHub Actions cross-platform installer workflows (`.msi`, `.exe`, `.dmg`, `.deb`, `.rpm`, `.AppImage`).

---

## v0.2 — Enhanced Sandboxing & Interactive Streaming

- [ ] **Token-by-Token SSE & ACP Diff Streaming:** Render live streaming diffs and inline ACP permission approval cards directly inside chat bubbles.
- [ ] **Containerized OS Sandboxes:** Optional rootless Docker / Podman / WSL2 / Apple Virtualization container isolation per agent workspace in addition to canonical directory confinement.
- [ ] **Full Interactive PTY Multiplexer (`xterm.js` + `portable-pty`):** Persistent interactive TUI terminal tabs alongside oneshot workspace shell commands.

---

## v0.3 — Team Workflows & Mobile Companion

- [ ] **Visual DAG Workflow Builder:** Drag-and-drop multi-stage pipelines with conditional branching and human-in-the-loop checkpoints.
- [ ] **End-to-End Encrypted Relay Tunnel:** Zero-config QR-code pairing for iOS/Android mobile web clients over WireGuard/WebRTC without opening router ports.
- [ ] **Signed Plugin Marketplace:** Cryptographically signed community skills and WASM-sandboxed plugins.
