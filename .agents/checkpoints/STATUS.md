# Nubi Refactor Checkpoint — Alxia

- **Branch**: `feat/alxia-nubi-core-and-studio-rebuild`
- **Updated**: 2026-12-31
- **Status**: Concluído e pronto para revisão via Pull Request (sem merge na `main`).

## Environment
- OS: Ubuntu 24.04 Linux VM (remote container without Landlock LSM)
- Toolchain: `rustc`/`cargo` 1.100.0, Node v22.23.5, npm 12.2.2, Playwright 1.66.1 (Chromium v1260), `xvfb-run`, `dpkg-deb`
- Security audit: `npm audit --omit=dev --audit-level=high` -> **0 vulnerabilities**
- External LLM CLIs/keys on VM: none installed (`ollama`, `codex`, `claude`, `gemini`, `opencode`, `cursor` absent) — wire protocol compatibility verified via local Axum conformance servers.

## Phases
- [x] Investigation, forensic audit, repo/license check (19 repos SPDX verified via `gh api`)
- [x] Step 0: Environment bootstrap & branch creation
- [x] Phase 1.1: Evidence verifier (`src-tauri/src/orchestrator/evidence.rs`) + completion gate on all exits
- [x] Phase 1.2: Semantic coordinator, dynamic plans, confined workspace org tools (`create_dir`, `move_file`, `delete_file`, `plan_steps`), policy rules, multi-provider native tool calling (OpenAI, Anthropic, Gemini)
- [x] Phase 1.3: Sync automatic memory extraction + SQLite persistence fix, hybrid BM25+cosine retrieval, hard context budgets (6k memory / 5k skills / 1.2k profile), FTS5 acronym/underscore preservation
- [x] Phase 1.4: Pause/Cancel/Resume (`resume_room_or_id` w/ verified receipts), live browser screenshots/localhost routing, delegation fallback, `upload_workspace_file`
- [x] Phase 2: 7 audited skills in `.agents/skills/` (incl. `nubi-design-system`) + parse test passing
- [x] Phase 3: 7 studio bouclé plush WebP renders (`public/plush/*.webp`, 334.6 KB), `PlushSceneStage`, Nunito/Plus Jakarta Sans variable fonts, clean reference sidebar, `NubiHomePanel`, `NubiWorkspacePanel`, `SettingsHubPanel`, `StudioDrawer`, WCAG AA tokens, mobile responsiveness
- [x] Phase 4: Verification complete — `real_scenarios.rs` **9/9**, `cargo test --lib` **122 passed** (5 container Landlock-only failures documented), Vitest **18/18 (73/73)**, `npm run lint` **0 errors**, `npm run build` **ok**, `browser-acceptance.cjs` **3/3**, Playwright E2E + Axe WCAG **11/11** (0 critical/serious violations light & dark, 0 console errors, 0 horizontal overflow), `Nubi_2.0.0_amd64.deb` **214.18 MiB**, `e2e/installed-linux.sh` **exit 0**, visual screenshot audit verified side-by-side against all 3 reference PNGs.
