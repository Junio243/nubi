# Changelog

## Unreleased

- Require a successful command result before completing recognized terminal requests. Keep nonzero exits available for recovery and exclude them from successful procedures.
- Update Linux notifications and Wayland capture dependencies. Remove the three previous RustSec exceptions for the screenshot stack.
- Give Nubi and four animal companions sculpted muzzles, soft ears and a short fleece coat. Greet Nubi by pointer or keyboard on first access.
- Add a reading nook, cat cushion and hanging lights to the 3D home. Keep the activity description clear of the scene.
- Serialize terminal sessions on remount, submit Enter to ConPTY, and limit output to the selected workspace.

## 2.0.0

- **Nubi Home (Cozy 3D Room & Minimal Single-Chat Entry):** full-bleed WebGL 2 cozy room (`cloud-room`, `wood-studio`, and `star-garden`) with dynamic time-of-day sky (`auto`, `morning`, `day`, `sunset`, `night`), round wooden porthole window, arched bookshelf, desk props, hanging stars, `Personalizar` popover (room, sky, species, coat color, accessory, eyes), single rounded composer (`Me conta sua ideia...`), and 3 quick actions (`Pesquisar | Organizar arquivos | Criar rotina`).
- **Nubi Workspace (Live Browser, Terminal, Files & Approvals):** unified 2-column workspace (`NubiWorkspacePanel`) displaying the reactive 3D companion + collaborating helper, vertical step progress timeline, inline permission approval card (with normalized `Permitir rotina` standing grants), pastel live browser chrome (tabs, URL bar, comparison tables, citations, live status indicator, fullscreen toggle), streaming workspace terminal output, file viewer/editor, and bottom guidance bar.
- **9-State 3D Companions & Interactive Showcase:** real-state companion behaviors (`idle`, `researching`, `coding`, `thinking`, `approval`, `done`, `error`, `sleeping`, `collaborating`) with pink paw pads/toe beans, golden magnifier, cloud laptop, thought bubbles, golden keyhole shield, mint checkmark hop + confetti, worried sweatdrop, cushion sleep, and pink bunny collaborator — previewable in `Ajustes -> Personagem & Ambiente 3D`.
- **Automatic Preference Memory & Proactive Routines:** expanded automatic preference extraction (output format such as tables/summaries, work area, and routine start time), enriched `sanctuary_summary` RPC (`browserActivity`, `terminalLines`, `recentMemories`, `pendingApprovals`), and dedicated streamlined `Memória` and `Rotinas` views.
- **Zero-Config Auto-Coordinator & Nubi by Alxia Shell:** slim pastel left sidebar (`Início`, `Tarefas`, `Memória`, `Rotinas`, `Ajustes`), live `coordinator.plan` / `browser.activity` / `terminal.output` / `workspace.step` events, Dark Mode, responsive compact layouts, and full preservation of all power-user panels under `Avançado`.

## 1.0.0

- **Cozy 3D Living House & Collectible Companions:** rebuilt the enclosed 3D house (`room3d.ts`) with hardwood plank floor, baseboard, arched day/night window (clouds in Light mode, stars and moon in Dark mode), soft PCF shadows, ACES Filmic tone mapping, desk workstations with active screen textures, bookshelf, plant, glowing floor lamp, cushions, and interactive raycasting (hover, click to select, double-click to chat). Upgraded all walking 3D companion species (`companion3d.ts`) with plush feet and fixed a WebGL2 context leak in `NubiMascot.tsx` that caused blank sidebar/chat portraits.
- **First-Run Onboarding (Zero Fake Data):** fresh installs open in a warm 3-step guided setup (`FirstRunPanel`) where Nubi asks an optional preferred name and first goal, scans usable AI providers, preserves unsent goals across provider setup, and creates the first companion and personal room atomically.
- **Unified Autonomy, Policy & Standing Grants:** hardened `policy.rs` so sensitive, outbound, external write, overwrite, schedule, and destructive actions always require per-action confirmation even when old grants exist. Separated one-off chat approvals from explicit standing routine grants (`Allow` / `Ask` / `Block`) in **Governance & Memory**.
- **Cognitive Memory, Identity & Heartbeat Controls:** added in-app dashboard in **Governance & Memory** for semantic/episodic/procedural counts, memory privacy toggle, manual consolidation, export of all 6 Markdown files (`MEMORY.md`, `USER.md`, `AGENTS.md`, `TOOLS.md`, `SOUL.md`, `HEARTBEAT.md`), and Heartbeat execution.
- **Tool Schemas, Event Bus & Stability:** unified `intelligent_search` and `intelligent_navigate` schemas with `AgentActionDirective`, eliminated all Rust compiler warnings across `--all-targets`, wired Playwright worker shutdown on desktop exit, multiplexed `subscribeNubiEvents` over a single shared WebSocket/Tauri listener, split `three` and `xterm` into dedicated Vite chunks, and fixed all local E2E regressions (8/8 Playwright passing, 3/3 Chromium worker acceptance passing, 49/49 Vitest passing).
- **Provider Diagnostics:** fixed Codex CLI login verification and piping over stdin, and clarified Claude Code CLI probe messaging.
- **Release Pipeline:** updated `.github/workflows/release.yml` so stable tags (`v1.0.0`) publish with `prerelease: false` while `-beta`/`-rc` tags remain pre-releases.

## 0.1.0-beta.6

- **Advanced Cognitive Memory System**: Episodic, semantic, and procedural memory with automatic fact extraction, periodic consolidation (deduplication, archival, pattern learning), hybrid FTS5 + embedding search, cross-conversation retrieval, and transparent user controls (consent, edit, delete, privacy modes).
- **Persistent Identity & Personality (SOUL.md)**: Core values, personality traits, communication style, learning philosophy, autonomy approach, error handling, user relationship, and evolution log with confidence tracking.
- **Proactive Heartbeat System (HEARTBEAT.md)**: Active goals, recurring tasks, monitoring targets, completed milestones, pending reviews; 5-minute proactive checks for scheduled tasks, monitoring, and stalled goals.
- **Memory Export**: Automatic generation of MEMORY.md, SOUL.md, USER.md, AGENTS.md, HEARTBEAT.md, TOOLS.md files in workspace.
- **Learning from Execution**: Records success/failure patterns per tool combination for future strategy optimization.
- All 81 tests pass (80 unit + 1 integration).

## 0.1.0-beta.5

- Recover from repeated or failed tool calls without discarding verified partial results; retain checkpoints and distinguish tool failures from model responses.
- Capture explicit name and response-language preferences automatically in shared SQLite memory, retrieve relevant history across conversations, and honor memory pause controls.
- Keep the agent browser and integrated panel on the same persistent Playwright session; inspect, switch and close tabs, and cancel terminal commands through the shared execution engine.
- Expose authorized tools through a central catalog and add native OpenAI-compatible tool calling with a structured fallback.
- Improve scheduled automation failure reporting and bound background, team and parallel-task concurrency with a configurable autonomy budget.
- Skills.sh candidates were reviewed but not installed; remote skills discovery is not included in this release.

## 0.1.0-beta.4

- Start empty and design the first team from a goal. Existing data stays in place. A personal room opens on demand and executable requests in English and Portuguese run without `/goal`.
- Run bounded tool turns with chat approvals, workspace verification and an activity history. The round budget adapts to the goal; checkpoints persist in SQLite and interrupted goals are recovered after a restart. Add opt-in connectors, team creation, workflow drafts and scheduling.
- Reject incomplete tool blocks, surface failed tasks and start interval jobs without a manual first run. Explicit requests require specific receipts (branch and pull request, Gmail draft/reply/send, Telegram and Discord messages, calendar events).
- Add approved Playwright sessions for dynamic pages: forms, tabs, upload, download, screenshots and verified PDF delivery in an isolated same-origin session with manual sign-in. Node.js and Chrome/Chromium are runtime dependencies.
- Add reviewed provider actions for Gmail, Calendar, Drive, GitHub, Telegram and Discord, and Google Installed App OAuth with PKCE on a loopback listener and vault refresh.
- Schedule daily work from chat, pause, resume and delete by name. Persist interval start times, add an authorized GitHub Actions monitor with de-duplicated alerts, and derive weekly reports from real task counts.
- Add tray controls, a global memory pause that also blocks automatic lookup, per-call approvals and private turns without local history.
- CI installs the `.deb` on Ubuntu, starts the desktop in an empty profile, loads the packaged browser worker and runs the agent browser against a local page. A real public GitHub read-only query runs on push.

## 0.1.0-beta.3

- **Open-source launch readiness:** added bilingual documentation (`README.md` in English and `README.pt-BR.md` in Portuguese), `CODE_OF_CONDUCT.md` (Contributor Covenant 2.1), issue and pull request templates, Dependabot configuration, and Alxia website (`https://alxia.me`) / contact (`contato@alxia.me`) details.
- **Security hardening:** upgraded `rusqlite` to `0.41.1` (bundled `libsqlite3-sys` `0.39.1`, fixing `RUSTSEC-2026-0459` / CVE-2026-119375), restricted embedded browser URLs (`nubi_browser_dock`) to `http` and `https`, enforced shared `owner/repo` validation across GitHub API calls, and blocked `\r`/`\n` control newlines in Windows script shim arguments. Added `.gitleaks.toml`, `src-tauri/.cargo/audit.toml`, and a blocking CI security audit job.
- **Release pipeline:** added automated `SHA256SUMS.txt` generation and upload to the GitHub Actions release workflow, bumped Windows WiX version to `0.1.0.3`, and added bilingual release notes in `docs/releases/v0.1.0-beta.3.md`.
- **Documentation consistency:** updated `SECURITY.md`, `CONTRIBUTING.md`, and `ROADMAP.md` to document unsigned beta installers, checksum verification, DCO/Apache-2.0 contributions, and reproducible test commands.

## 0.1.0-beta.2

- Ten configurable 3D companions share a WebGL 2 renderer. The launcher tracks activity, supports pointer and keyboard reordering, and stores preferences locally.
- Vector portraits remain available without WebGL. Active animations respect reduced motion.
- Windows, Linux and macOS downloads are also distributed in a private installer bundle.

## 0.1.0-beta.1 (draft)

- Browser sign-in replaces gateway links. Configure allowed origins before upgrading remote clients. Rotate tokens exposed in old URLs or daemon logs.
- Windows terminal jobs have process and memory limits. Agent directives check tool grants and shell approval. Unreadable encrypted vaults reject updates.
- Team previews use supervised agents and keep the selected model. Weekly, daily and hourly phrases in English and Portuguese suggest intervals. Review and opt in to scheduling before activation.
- New desktop icons, mascot charms, a launcher interaction and live group chat reactions. The launcher supports keyboard activation and reduced motion.
