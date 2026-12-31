---
name: systematic-debugging
description: Root-cause investigation, reproduction-first debugging, hypothesis testing, and regression verification adapted from obra/superpowers (MIT).
---

# Systematic Debugging

Source attribution: Adapted from `obra/superpowers` (MIT License) for Nubi by Alxia.

## Core Law
Never apply a speculative patch before reproducing the defect and locating its root cause.

## Workflow
1. **Reproduce reliably**: Capture the exact failing test, command exit code, log line, or screenshot before editing any file.
2. **Trace the data flow backwards**: Follow the failing state from symptom (UI / test assertion / error string) back to the first boundary where the invariant breaks (storage, orchestrator, wire protocol, or DOM).
3. **Inspect recent changes and neighbors**: Compare git history, sibling implementations, and contract expectations across layers (Rust backend, gateway RPC, React frontend).
4. **Form one falsifiable hypothesis**: State clearly what is broken, why the current code causes it, and what minimal structural change fixes the root cause (not a symptom wrapper).
5. **Fix cleanly once**: Address the invariant directly. Avoid swallowing errors, weakening assertions, or piling fallback hacks on top of broken logic.
6. **Add a regression check**: Pair every structural fix with a test that fails before the fix and passes after.
7. **Stop after two failed fixes**: If two hypotheses fail, pause and re-read the architecture rather than guessing a third workaround.
