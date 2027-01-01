# Nubi Refactor Checkpoint — Alxia

## 2027-01-01 · PR #34 · Windows x64

- Em 2d9070a, a recuperação real levou 12.119 tokens, com dois retornos de terminal, saída 7 não verificada e saída 0 verificada. A pesquisa levou 29.295 tokens e corrigiu a oferta da NVIDIA, mas ainda extrapolou os limites do Gemini. Não considerar a verificação operacional como validação factual.
- A transmissão ao vivo incluía o marcador privado de diretório mesmo quando o resultado final estava limpo. A correção filtra somente o marcador aleatório da chamada atual e mantém a leitura do diretório. O QA reprova se o marcador aparecer no histórico transmitido.

- A execução 53078002856 falhou no RustSec e na classificação do sandbox. O commit cf567af passou na [CI 53177989793](https://github.com/Junio243/nubi/actions/runs/53177989793) e no [empacotamento 53177984649](https://github.com/Junio243/nubi/actions/runs/53177984649). O relatório Linux confirma exit 7 sem sucesso verificado.
- A rodada seguinte protege memórias de execução, usa os mesmos reconhecedores locais no Início e no executor e vincula o recibo de leitura à URL observada. Verificar os checks do HEAD antes de distribuir qualquer candidato. Sem merge ou release.
- No Windows, a segunda verificação de preferência reiniciou o daemon e abriu outra sala vazia com o mesmo agente. NVIDIA Nemotron recuperou corretamente idioma e formato. Também passaram movimentação supervisionada, rotina local, pausa com reinício e projeto integrado por Mia e Byte. O primeiro relatório de pesquisa omitiu a oferta hospedada da NVIDIA, apesar dos recibos. Conferir o texto independentemente dos hashes.
- Em 32fbf3c a CI de push 53180079927 passou, mas a de PR 53180083649 excedeu o tempo de inicialização de gh no Windows. O workflow agora testa a instalação antes da suíte, mantendo o timeout e todas as asserções. Revalidar o candidato do HEAD. No Windows com Chrome instalado, usar `$env:NUBI_QA_CHROME='1'` para o QA local.
- Reproduzir via `node --test e2e/sandbox-status.test.mjs e2e/read-policy.test.mjs`, `cargo test --locked --manifest-path src-tauri/Cargo.toml --all-targets` e `node e2e/live-qa.mjs` após compilar o daemon e instalar o Chromium. Inferência externa é opt-in. Ver DEVELOPMENT_PROGRESS.md.

## Histórico anterior

- **Branch**: `feat/alxia-nubi-core-and-studio-rebuild`
- **Updated**: 2026-12-31 (rodada 2: memória confiável, colaboração DAG, provedores 4 estados, eficiência, conclusão e Início unificado)
- **Status**: Rodada 2 implementada e validada localmente; enviando para PR #34, acompanhando CI e disparando instalador candidato Windows x64 (sem merge na `main` nem publicação de release).

## Environment
- OS: Ubuntu 24.04 Linux VM (remote container without Landlock LSM)
- Toolchain: `rustc`/`cargo` 1.100.0, Node v22.23.5, npm 12.2.2, Playwright 1.66.1 (Chromium v1260), `cargo-audit` 0.23.0
- Security audit: `cargo audit` -> **0 vulnerabilities** (`zbus` updated `6.9.0 -> 6.11.1`, `RUSTSEC-2026-0740` resolved; 2 allowed unmaintained warnings `chrono`/`fxhash`); `npm audit --omit=dev` -> **0 vulnerabilities**
- External LLM CLIs/keys on VM: none installed (`ollama`, `codex`, `claude`, `gemini`, `opencode`, `cursor` absent) — wire protocol, 4-phase coordinator, catalog refresh, Copilot `gh` probe, and HTTP 402/403/429 handling verified via local Axum/Node HTTP conformance servers and fake `gh`, NOT live external commercial providers.

## Phases
- [x] Investigation, forensic audit, repo/license check (19 repos SPDX verified via `gh api`)
- [x] Step 0: Environment bootstrap & branch creation
- [x] Phase 1.1–1.4: Evidence verifier, memory budgets, FTS5 fixes, pause/cancel/resume, live browser, native multi-provider tool calling
- [x] Phase 2: 7 audited skills in `.agents/skills/` (incl. `nubi-design-system`)
- [x] Phase 3: 7 studio bouclé plush WebP renders, `PlushSceneStage`, rebuilt Home/Workspace/Settings/Drawer UI
- [x] Phase 4 (initial PR #34): Verified locally and opened PR #34
- [x] Phase 5 (PR #34 review remediation): Selective PR #33 `plan.rs` integration, strict evidence relevance, `RUSTSEC-2026-0740` fix, Ubuntu Playwright & Windows Rust timeout fixes
- [x] Phase 6 (P1–P7 manual Windows testing fixes — commit `667ba90`):
  - P1: `inherit_provider_model` column, idempotent `agent_model_inheritance_v1` migration, provider default inheritance + UI toggle/badge
  - P2: Removed silent failover, alphabetical `providers.first()`, passive CLI auto-ready, hidden extraction provider; `clear_provider_secret` resets to `unverified`; deterministic offline fast-paths (`local_note` / `recurrence::parse`) preserved in `turns.rs`
  - P3: Strict `goalId`/`roomId`/`agentId` isolation for approvals, browser activity, terminal logs, events, and paused goals; cancelling/finishing resolves pending permissions
  - P4: Draft/attachment preservation until send receipt confirmation across Home, Workspace, and ChatRooms + `formatUserError`
  - P5: Zero-retry / zero-downgrade abort on HTTP 401/402/403 and quota-exhausted 429, health marked `billing_required`/`blocked`, actionable UI error banner with `Open AI Providers`
  - P6: Unified `RoutinesSanctuaryPanel` (`list_schedules` + `list_workflows`, realtime sync, direct jump to builder tab on Edit)
  - P7: Atomic `ensure_personal_room_atomic` preventing duplicate personal agents
- [x] Phase 7 (Round-2 structural fixes — 2nd manual test):
  - Memória confiável: evidence-gated learning, idempotent `audit_legacy_lessons` review queue (zero deletion), `exit code N` detection, UI confirm/dismiss in `MemorySanctuaryPanel`
  - Colaboração real: `project.rs` artifact sharing/collection/SHA-256/`integrate_project`, DAG wave execution in `dispatch_parallel_tasks`
  - Provedores honestos: 4 distinct states (`installed`, `authenticated`, `model_unavailable`, `inference_verified`/`ready`), Copilot never ready from `gh` alone, `refresh_provider_models` & `get_provider_models` + UI capability pills & catalog warning
  - Eficiência: compact granted-only `prompt_catalog`, scoped native schemas, 0-token single `echo` fast-path, `plan_goal` skipped only for concrete single `CommandRan`, honest token/USD tracking per goal across `interpret_goal`/`plan_goal`/`goal_loop`
  - Conclusão de tarefas: `Progress::record_with_novelty` (`MAX_EXPLORE_ROUNDS=8`, preserving `MAX_NO_GAIN_ROUNDS=3`), `BrowserAction` accepts `intelligent_navigate`, `consecutive_tool_failures == 0` guard on duplicate-complete shortcut
  - UX & Conversas: `create_room` validation (`"group"` alias -> `"team"`), transactional `delete_room` cascade protecting `personal_room`, unified Home conversations bar & Mission Hub + 2-click delete in `ChatRoomsPanel`
  - Local validation: `cargo audit` **0 vulns**, `cargo test --lib` **163 pass / 5 Landlock-only fail / 2 ignored**, `integration_flow` **1/1**, `real_scenarios` **10/10**, `usability_regressions` **5/5**, `trust_and_collaboration` **11/11**, Vitest **20/20 (82/82)**, `lint` **0 errors**, `build` **ok**, `npm audit --omit=dev` **0 vulns**, `browser-acceptance.cjs` **3/3**, Playwright E2E **13/13**
  - Windows CI fix (run `53059529603`): explicit `SandboxSetup.unsandboxed` flag in `sandbox.rs` (guarding Windows `attach`/`attach_pid` only when explicitly unsandboxed; removing env TOCTOU across Linux/macOS), removed `NUBI_TERMINAL_NO_SANDBOX=1` from `trust_and_collaboration.rs::init_env()`, strengthened agent-reply assertions in echo tests. Re-verified locally: `cargo check --all-targets` clean, `sandbox::tests` **2/2**, integration suites **27/27**.
- [ ] Push commits to PR #34, watch CI (`ubuntu-24.04`, `windows-latest`, `macos-latest`, `security`), and build Windows x64 candidate installer via `candidate.yml` (non-publishing)
