---
name: writing-plans
description: Structured multi-step engineering planning with verifiable checkpoints and explicit rollback/re-plan triggers adapted from obra/superpowers (MIT).
---

# Writing Plans

Source attribution: Adapted from `obra/superpowers` (MIT License) for Nubi by Alxia.

## Planning Rules
1. **Inspect before specifying**: Reference verified file paths, line ranges, existing helpers, and real error messages.
2. **Order by risk and dependency**: Harden core reliability, security, and data integrity before rebuilding UI surfaces or visual polish.
3. **Keep steps verifiable**: Every phase ends with an executable verification command (test suite, build, lint, accessibility scan, or screenshot audit).
4. **Maintain durable checkpoints**: Update `.agents/checkpoints/STATUS.md` and `DEVELOPMENT_PROGRESS.md` so any future session can resume without repeating prior audits.
5. **Define clear boundaries**: Explicitly state what must be preserved (data compatibility, security checks, useful features) and what requires re-planning if blocked.
6. **Avoid wasted work**: Do not generate boilerplate docs or speculative abstractions that are not required to solve the user's goal.
