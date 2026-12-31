# Nubi Refactor Checkpoint — Alxia

- **Branch**: `feat/alxia-nubi-core-and-studio-rebuild`
- **Updated**: 2026-12-31 (correções P1–P7 dos testes manuais Windows)
- **Status**: Correções P1–P7 implementadas e validadas localmente; enviando para PR #34, acompanhando CI e disparando instalador candidato Windows x64 (sem merge na `main` nem publicação de release).

## Environment
- OS: Ubuntu 24.04 Linux VM (remote container without Landlock LSM)
- Toolchain: `rustc`/`cargo` 1.100.0, Node v22.23.5, npm 12.2.2, Playwright 1.66.1 (Chromium v1260), `cargo-audit` 0.23.0
- Security audit: `cargo audit` -> **0 vulnerabilities** (`zbus` updated `6.9.0 -> 6.11.1`, `RUSTSEC-2026-0740` resolved; 2 allowed unmaintained warnings `chrono`/`fxhash`); `npm audit --omit=dev` -> **0 vulnerabilities**
- External LLM CLIs/keys on VM: none installed (`ollama`, `codex`, `claude`, `gemini`, `opencode`, `cursor` absent) — wire protocol, 4-phase coordinator, and HTTP 402/403/429 handling verified via local Axum/Node HTTP conformance servers, NOT live external commercial providers.

## Phases
- [x] Investigation, forensic audit, repo/license check (19 repos SPDX verified via `gh api`)
- [x] Step 0: Environment bootstrap & branch creation
- [x] Phase 1.1–1.4: Evidence verifier, memory budgets, FTS5 fixes, pause/cancel/resume, live browser, native multi-provider tool calling
- [x] Phase 2: 7 audited skills in `.agents/skills/` (incl. `nubi-design-system`)
- [x] Phase 3: 7 studio bouclé plush WebP renders, `PlushSceneStage`, rebuilt Home/Workspace/Settings/Drawer UI
- [x] Phase 4 (initial PR #34): Verified locally and opened PR #34
- [x] Phase 5 (PR #34 review remediation): Selective PR #33 `plan.rs` integration, strict evidence relevance, `RUSTSEC-2026-0740` fix, Ubuntu Playwright & Windows Rust timeout fixes
- [x] Phase 6 (P1–P7 manual Windows testing fixes):
  - P1: `inherit_provider_model` column, idempotent `agent_model_inheritance_v1` migration, provider default inheritance + UI toggle/badge
  - P2: Removed silent failover, alphabetical `providers.first()`, passive CLI auto-ready, hidden extraction provider; `clear_provider_secret` resets to `unverified`; deterministic offline fast-paths (`local_note` / `recurrence::parse`) preserved in `turns.rs`
  - P3: Strict `goalId`/`roomId`/`agentId` isolation for approvals, browser activity, terminal logs, events, and paused goals; cancelling/finishing resolves pending permissions
  - P4: Draft/attachment preservation until send receipt confirmation across Home, Workspace, and ChatRooms + `formatUserError`
  - P5: Zero-retry / zero-downgrade abort on HTTP 401/402/403 and quota-exhausted 429, health marked `billing_required`/`blocked`, actionable UI error banner with `Open AI Providers`
  - P6: Unified `RoutinesSanctuaryPanel` (`list_schedules` + `list_workflows`, realtime sync, direct jump to builder tab on Edit)
  - P7: Atomic `ensure_personal_room_atomic` preventing duplicate personal agents
  - Local validation: `cargo audit` **0 vulns**, `cargo test --lib` **157 pass / 5 Landlock-only fail / 2 ignored**, `integration_flow` **1/1**, `real_scenarios` **10/10**, `usability_regressions` **5/5**, Vitest **19/19 (79/79)**, `lint` **0 errors**, `build` **ok**, `npm audit --omit=dev` **0 vulns**, `browser-acceptance.cjs` **3/3**, Playwright E2E **12/12**
- [ ] Push commits to PR #34, watch CI (`ubuntu-24.04`, `windows-latest`, `macos-latest`, `security`), and build Windows x64 candidate installer via `candidate.yml` (non-publishing)
