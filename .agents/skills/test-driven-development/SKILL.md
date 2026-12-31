---
name: test-driven-development
description: Red-green-refactor workflow emphasizing real SQLite, filesystem, HTTP wire fixtures, and browser tests adapted from obra/superpowers (MIT).
---

# Test-Driven Development

Source attribution: Adapted from `obra/superpowers` (MIT License) for Nubi by Alxia.

## Principles
- Write the failing test that expresses the real behavioral contract before declaring any bug fixed or feature done.
- Prefer **real boundaries** over artificial mocks: real SQLite databases, isolated temporary workspaces, local HTTP protocol servers, headless Chromium sessions, and OS sandboxes.
- Never write hollow assertions just to satisfy CI; preserve the intent of every integrated end-to-end scenario.

## Loop
1. **Red**: Express the expected behavior or defect reproduction in a focused unit or integration test. Confirm it fails for the expected reason.
2. **Green**: Implement the smallest clean, structural change that satisfies the contract across affected modules.
3. **Refactor**: Eliminate duplication, bound resource usage, tighten types, and re-run the affected suite.
4. **Regression Guard**: Confirm sibling tests and invariants (security policies, path confinement, context limits, receipt verification) remain green.
