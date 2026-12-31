---
name: webapp-testing
description: Real-daemon Playwright end-to-end testing, @axe-core/playwright WCAG 2.1 AA auditing, multi-viewport screenshot QA, and zero-console-error checks adapted from anthropics/skills (Apache-2.0).
---

# Webapp Testing for Nubi

Source attribution: Adapted from `anthropics/skills` (Apache-2.0) for Nubi by Alxia.

## Rules
- Test against a real `nubi-daemon` process with an isolated temporary `NUBI_DATA_DIR` and `NUBI_DISABLE_OS_KEYCHAIN=1` — never stub out the gateway or SQLite store when running E2E scenarios.
- Preserve every original integrated E2E scenario objective when evolving UI selectors.
- Assert zero unexpected `console.error` and `pageerror` events in every test.

## Automated Checks
1. **Functional E2E**: Cover onboarding/provider setup, `Início` -> `Tarefas` live research with table rendering and report receipt, pause/resume checkpoints, approval gating, memory persistence across sessions, routine scheduling, and Studio/Advanced drawer flows.
2. **Accessibility (`@axe-core/playwright`)**: Scan `Início`, `Tarefas`, `Memória`, `Rotinas`, and `Ajustes` in both light and dark themes with `wcag2a` and `wcag2aa` tags — require zero `critical` or `serious` violations.
3. **Responsive Layout Matrix**: Verify zero horizontal overflow across `1440×900`, `1024×574`, `768×1024`, and `390×844`.
4. **Visual Audit**: Save screenshots to `test-results/visual-audit/` and inspect every screen side-by-side against the Alxia reference images before closing UI work.
