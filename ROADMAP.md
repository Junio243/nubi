# Nubi Product & Engineering Roadmap

## After 1.0.0

- Validate upgrades from existing profiles on all three desktop systems.
- Exercise timed delivery, interrupted task recovery and multi-agent handoff against authorized providers.
- Check the plush portraits and reduced motion on integrated graphics, WebKit and WebView2.

## Beta 1 verification

- [x] Require browser origins, remove credential links and limit Windows terminal jobs.
- [x] Add opt-in team schedules, custom desktop artwork and interactive mascot feedback.
- [ ] Validate signed installs, upgrades and uninstalls on clean machines.
- [ ] Close the Windows post-spawn assignment window and evaluate per-agent filesystem and network restrictions.
- [ ] Exercise authenticated provider accounts, external MCP servers and multi-agent tasks with approved test data.

**Vision:** *Your little team of AI agents* — the lightest, warmest and most trustworthy desktop workspace for working alongside a team of AI agents.

---

## v0.1 — Foundation (Completed)

- [x] **Original brand and design system:** the Nubi robotic cloud mascot, a pastel lavender, sky and white palette, Light and Dark themes, and a bilingual `pt-BR` / `en` interface.
- [x] **Ultralight Tauri 2 + Rust core:** no dedicated GPU requirement, bundled SQLite in WAL mode, low idle memory footprint.
- [x] **Official AI provider integrations:** OpenAI Codex, Claude Code, Google Gemini, xAI Grok / Grok CLI, Hermes Agent, OpenCode, ZCode, GitHub Copilot, Cursor Agent, Ollama, LM Studio, OpenAI-Compatible endpoints, Kimi Code and Google Antigravity, with real connection checks. A chatbot subscription does not include API or CLI access.
- [x] **Protocols:** an Agent Client Protocol (ACP) JSON-RPC 2.0 `stdio` client, a Model Context Protocol (MCP) client for `stdio` and `http` servers, and an authenticated HTTP and WebSocket gateway.
- [x] **Multi-agent collaboration:** custom agents, 1:1 and team rooms, `@Agent` and `@team` mentions, `nubi-action` directives and parallel task execution.
- [x] **Persistent contextual memory:** an SQLite FTS5 memory store injected into agent prompts.
- [x] **Integrated workspace tools:** isolated per-agent file manager, workspace terminal, integrated browser and URL reader, authorized computer control, GitHub issues, interval-based schedules, skills, plugin hooks, token usage, permission queue and audit log.
- [x] **Quality and distribution:** Rust unit and integration tests, Vitest tests, a Playwright end-to-end suite, and GitHub Actions workflows for CI and draft installers.

---

## v0.1.1 — Reliable Provider Conversations (Completed)

- [x] **Streaming for every HTTP provider:** answers arrive as they are written, for the OpenAI-compatible, Anthropic, Gemini and Ollama protocols.
- [x] **Bounded waits:** a wait limit per provider (120 s by default, 15 s to 1 h) that also covers the wait for the first response, a total limit per turn, and retries only for quick failures.
- [x] **Stoppable turns:** Stop reaches room replies, parallel tasks and provider tests; the text written so far is kept.
- [x] **Failures that explain themselves:** every failed reply says what happened and offers to open the providers screen or try again; agents are no longer left in "thinking".
- [x] **"Test conversation":** a real one-line chat with a provider and model from the AI Providers screen.
- [x] **Customizable avatars:** species, accessory, eyes and color for every agent, with an animation preview.
- [x] **Live chat and task ledger:** typing and writing states, streamed text, and tasks that update as agents work.

---

## v0.1.2 — OS Sandbox and Gateway Hardening (Completed)

- [x] **Real command sandbox (`sandbox.rs`):** agent terminal commands run under Landlock on Linux (writes confined to the workspace and a private temp dir; no TCP on kernels 6.7+), a deny-by-default Seatbelt profile on macOS, and a kill-on-close Job Object on Windows, all with a sanitized environment, 1 MiB output caps and process-tree kill on timeout. Kernels without the facility fail closed; `NUBI_TERMINAL_NO_SANDBOX=1` is the documented opt-out.
- [x] **Vault key hierarchy:** the AES master key now lives only in the OS keychain; the file fallback derives it with PBKDF2-HMAC-SHA256 (600k iterations), and 0.1.0-era vaults are re-sealed automatically.
- [x] **Gateway hardening:** restrictive CORS (closed by default, `remote_allowed_origins` to open), constant-time token comparison, per-IP rate limiting of failed authentications, and WebSocket RPC that answers every request (including errors) with capped frame sizes.
- [x] **Restrictive CSP:** `default-src 'self'`, no inline scripts, no remote code, `object-src 'none'`, `form-action 'none'`.
- [x] **Linux CI build fixed for real:** the vendored `screenshots` patch now types the discarded D-Bus replies correctly (`method_call::<(), _, _, _>`), and CI runs on `ubuntu-24.04` (kernel 6.8) so the sandbox is exercised with network enforcement.

---

## v0.2 — Next Evolution: Creator, No-Code Automations & Smart Setup

- [x] **Expanded character family & themes:** 10 adorable species, 15 accessories, 6 eye styles, `birth` & `collaborating` animations, 6 one-click presets, and 4 light/dark pastel palettes.
- [x] **Nubi Agent Creator:** natural-language team builder (AI + honest local `smart_template` fallback) creating isolated workspaces, rooms, FTS5 memories, skills, and schedules.
- [x] **Nubi Launcher:** quick natural-language launch bar, onboarding banner, starter templates, live collaborating status, and recent rooms/tasks.
- [x] **Nubi Automations (No-Code):** visual step builder with natural-language synthesis, triggers (manual/schedule/event), conditional branching, retries, fallback-agent recovery, permission gating, proactive notifications, execution history, and reusable templates.
- [x] **Smart Setup & Diagnostics:** automatic CLI/runtime detection, 4-purpose model recommendations, 1-click MCP/Skill discovery, confirmation-gated allowlisted CLI installer, and in-app error diagnostics with 1-click fixes.
- [ ] **Security hardening:** enable Trusted Types in the CSP.
- [ ] **Code signing & notarization:** sign Windows installers and sign/notarize macOS builds once release certificates are provisioned.
- [ ] **ACP permission requests in chat:** show `session/request_permission` from agents as approval cards, together with streamed diffs.
- [ ] **Containerized OS sandboxes:** optional rootless Docker / Podman / WSL2 / Apple Virtualization isolation per agent workspace, in addition to the Landlock/Seatbelt/Job-Object sandbox.
- [ ] **Full interactive terminal:** persistent terminal tabs (for example `xterm.js` with a PTY) alongside single workspace commands.
- [ ] **GitHub pull requests:** create pull requests from Nubi, in addition to listing issues and creating issues.

---

## v0.3 — Team Workflows and Mobile Companion

- [ ] **Visual DAG workflow builder:** drag-and-drop multi-stage pipelines with conditional branching and human-in-the-loop checkpoints.
- [ ] **End-to-end encrypted relay tunnel:** zero-config QR-code pairing for iOS/Android mobile web clients over WireGuard/WebRTC without opening router ports.
- [ ] **Signed plugin marketplace:** cryptographically signed community skills and WASM-sandboxed plugins.
