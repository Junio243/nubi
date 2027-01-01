---
name: nubi-design-system
description: Permanent Alxia visual identity, plush mascot rules, interaction patterns, evidence-gated autonomy criteria, and audited open-source tooling matrix for Nubi.
---

# Nubi Design System & Engineering Standard (Alxia)

## Brand Identity & Palette
Nubi is Alxia's warm, trustworthy, commercially polished digital companion — never a generic AI dashboard.

### Light Theme (Primary Sanctuary — Reference Matched)
- Canvas background: `#FAF5EF` (warm cream)
- Sidebar rail: `#FCF8F3` with hairline border `#EADFF2`
- Elevated card / composer surface: `#FFFFFF` / `rgba(255, 255, 255, 0.90)`
- Primary ink: `#2A1237` (deep plum-violet, high contrast on cream)
- Muted ink: `#5F4B70` (WCAG AA `>= 4.5:1` on cream and white)
- Active `Início` pill: `#EAD9FF` background with `#3B1D5E` text
- Active `Tarefas` pill & primary CTA: `#7C3AED` royal purple with `#FFFFFF` text
- Live browser table highlight row: `#FEF5C8` (soft butter cream)
- Live browser active status dot: `#22C55E` (mint green)

### Typography
- Display / headings: `'Nunito Variable', 'Nunito', sans-serif` (warm, rounded, refined)
- Body / UI / data: `'Plus Jakarta Sans Variable', 'Plus Jakarta Sans', sans-serif` (crisp legibility)
- Loaded locally offline via `@fontsource-variable/nunito` and `@fontsource-variable/plus-jakarta-sans`.

## Realistic Plush Mascot Contract
- Never replace Nubi with geometric shapes, flat primitive spheres, or low-detail SVG cartoons.
- Use cohesive studio-rendered bouclé plush assets in `public/plush/*.webp`:
  - `home-sanctuary.webp` — waving on round lavender cushion in sunlit arched-window sunset room
  - `state-working.webp` — typing on lavender cloud laptop with pink bunny plush helper
  - `state-researching.webp` — inspecting floating lavender/gold sparkles with golden magnifier
  - `state-approval.webp` — politely holding golden shield with keyhole awaiting authorization
  - `state-celebrating.webp` — jumping with pastel confetti & glowing mint checkmark on verified completion
  - `state-error.webp` — empathetic tilt holding warm amber lantern on error/recovery
  - `state-resting.webp` — peacefully curled up sleeping on lavender cushion when paused/idle
- Mascot must react to **real** app state (never fake timers) and cross-fade smoothly (`240ms cubic-bezier(0.23, 1, 0.32, 1)`).

## Navigation & Core Views
- **Simple Sidebar**: Cloud logo + `Nubi by Alxia`, `Início`, `Tarefas` (active badge), `Memória`, `Rotinas`, subtle bottom divider + `Ajustes` + compact Studio/Advanced drawer trigger (`btn-studio-menu`). Keep rail uncluttered (no rainbow dot clutter or raw theme/language pills on rail).
- **Início**: Seamless `PlushSceneStage`, `<h1>` *"O que vamos fazer hoje?"*, rounded white composer (*"Me conta sua ideia..."*) with real workspace attachment upload and royal-purple paper-plane submit, plus 3 quick actions (`Pesquisar` | `Organizar arquivos` | `Criar rotina`).
- **Tarefas (Execution Workspace)**: Task title `<h1>`, real `Pausar`/`Retomar`/`Cancelar`/`Nova tarefa` controls; left column with reactive plush stage, vertical `<ol>` timeline driven by real `coordinator.plan` + `workspace.step` receipts, inline approvals, and verified evidence summary; right column with WAI-ARIA `tablist` (`Navegador ao vivo`, `Terminal`, `Arquivos`, `Conversa`), pastel browser chrome with comparison table + `#FEF5C8` highlight row + live screenshot toggle + `● Navegador ao vivo` footer, and bottom `Enviar orientação...` guidance bar.

## Evidence-Gated Quality Criteria
1. No task completes without verified execution receipts (`write_file`, `move_file`, `create_dir`, `run_command` exit 0, `intelligent_search`/`intelligent_navigate` citations, `create_schedule`) matching inferred obligations and reply claims.
2. Context stays strictly bounded (`<= 6,000` chars memory/context, `<= 16,000` chars room history, `< 36,000` chars pre-first-action total even on 350k+ char SQLite DBs).
3. Destructive deletes (`delete_file`) and schedule mutations always ask permission; `move_file` asks permission in `supervised`/`balanced` modes.
4. All 9 real scenarios, 4-protocol wire conformance tests, Vitest, Playwright E2E, `@axe-core/playwright`, and Linux `.deb` package smoke tests pass cleanly.

## Audited Open-Source Ecosystem Matrix (Verified SPDX Licenses)
| Repository | License | Decision in Nubi |
| --- | --- | --- |
| `obra/superpowers` | MIT | Adopted as 4 engineering skills in `.agents/skills/` |
| `anthropics/skills` | Apache-2.0 (`LICENSE.txt`) | Adapted into `frontend-design` & `webapp-testing` skills |
| `Leonxlnx/taste-skill` | MIT | Synthesized into `frontend-design` skill |
| `nextlevelbuilder/ui-ux-pro-max-skill` | MIT | Synthesized into `frontend-design` skill |
| `pbakaus/impeccable` | Apache-2.0 | Synthesized into `frontend-design` skill |
| `emilkowalski/skills` | MIT | Motion curves synthesized into `frontend-design` skill |
| `fontsource/fontsource` | MIT | Installed (`@fontsource-variable/nunito`, `@fontsource-variable/plus-jakarta-sans`) |
| `lucide-icons/lucide` | ISC | Already used in app icons |
| `dequelabs/axe-core` | MPL-2.0 | Installed as dev dep (`@axe-core/playwright`) for WCAG audits |
| `microsoft/playwright` | Apache-2.0 | Installed for E2E & headless live browser worker |
| `tailwindlabs/tailwindcss` | MIT | Not added (custom CSS tokens preserve warm plush design cleanly with zero churn) |
| `shadcn-ui/ui` | MIT | Not added (avoids generic dashboard aesthetic & Tailwind coupling) |
| `magicuidesign/magicui` | MIT | Not added (unnecessary runtime/bundle weight) |
| `motiondivision/motion` | MIT | Not added (lightweight GPU CSS transitions honor reduced-motion natively) |
| `davidjerleke/embla-carousel` | MIT | Not needed in current Sanctuary views |
| `clauderic/dnd-kit` | MIT | Not needed in current Sanctuary views |
| `emilkowalski/sonner` | MIT | Not added (existing inline status/toast feedback suffices) |
| `recharts/recharts` | MIT | Not needed (tables & timeline match references directly) |
| `storybookjs/storybook` | MIT | Not added (Playwright visual audit against real daemon covers UI QA) |

Note on `skills.sh`: Third-party unreviewed scripts are never executed; all skills stored in `.agents/skills/` are self-contained markdown reviewed against `src-tauri/src/skills.rs` secret filters.
