# Nubi Refactor Checkpoint — Alxia

- **Branch**: `feat/alxia-nubi-core-and-studio-rebuild`
- **Updated**: 2026-12-31 (revisão PR #34)
- **Status**: Correções da revisão implementadas e validadas localmente; enviando para PR #34 e acompanhando CI (sem merge na `main`).

## Environment
- OS: Ubuntu 24.04 Linux VM (remote container without Landlock LSM)
- Toolchain: `rustc`/`cargo` 1.100.0, Node v22.23.5, npm 12.2.2, Playwright 1.66.1 (Chromium v1260), `cargo-audit` 0.23.0
- Security audit: `cargo audit` -> **0 vulnerabilities** (`zbus` updated `6.9.0 -> 6.11.1`, `RUSTSEC-2026-0740` resolved; 2 allowed unmaintained warnings `chrono`/`fxhash`); `npm audit --omit=dev --audit-level=high` -> **0 vulnerabilities**
- External LLM CLIs/keys on VM: none installed (`ollama`, `codex`, `claude`, `gemini`, `opencode`, `cursor` absent) — wire protocol & 4-phase coordinator verified via local Axum/Node HTTP conformance servers, NOT live external commercial providers.

## Phases
- [x] Investigation, forensic audit, repo/license check (19 repos SPDX verified via `gh api`)
- [x] Step 0: Environment bootstrap & branch creation
- [x] Phase 1.1–1.4: Evidence verifier, memory budgets, FTS5 fixes, pause/cancel/resume, live browser, native multi-provider tool calling
- [x] Phase 2: 7 audited skills in `.agents/skills/` (incl. `nubi-design-system`)
- [x] Phase 3: 7 studio bouclé plush WebP renders, `PlushSceneStage`, rebuilt Home/Workspace/Settings/Drawer UI
- [x] Phase 4 (initial PR #34): Verified locally and opened PR #34
- [x] Phase 5 (PR #34 review remediation):
  - Selective PR #33 `plan.rs` integration (4-phase AI interpreter/planner/executor/verifier) + `move_file`/`create_dir`/`delete_file` kinds; removed `local_embedding` hash scoring from `coordinator.rs`; persisted `Intention`/`planned_outline` in `Checkpoint`
  - Strict subject/target relevance verification for files, URLs/domains/topics, commands, and moves; 0-byte writes rejected; `audit_completion_claims` checks every named file against disk AND receipts
  - Fixed `RUSTSEC-2026-0740` (`zbus` `6.9.0 -> 6.11.1`)
  - Fixed Ubuntu CI Playwright failure (AppArmor userns sysctl before E2E step, `worker.cjs` channel fallback + main-frame HTTP status + duplicate `extractCurrent` removal, `goals.rs` error status update on failed navigation)
  - Fixed Windows Rust test timeout root cause (RAII `BrowserWorkerGuard` + `shutdown_workers_sync` + `reader_task.abort()` + `pending` flag in `browser.rs`, removed `NUBI_TERMINAL_NO_SANDBOX` from `real_scenarios.rs`, cross-platform `echo` in `scenario_3`)
  - Local validation: `cargo audit` **0 vulns**, `orchestrator::` **62/62**, `integration_flow` **1/1**, `real_scenarios` **10/10**, `--lib` (no sandbox override) **154 pass / 7 Landlock-only fail**, `lint` **0 errors**, Vitest **18/18 (73/73)**, `build` **ok**, `npm audit` **0 vulns**, `browser-acceptance.cjs` **3/3**, Playwright E2E **11/11** (0 axe critical/serious, 0 console errors)
- [ ] Push commits to PR #34 & monitor CI (`ubuntu-24.04`, `windows-latest`, `macos-latest`, `security`) to all green

