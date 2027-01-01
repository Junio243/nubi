---
name: verification-before-completion
description: Strict evidence-first completion gate requiring verified receipts, artifact read-back, and honest disclosure adapted from obra/superpowers (MIT).
---

# Verification Before Completion

Source attribution: Adapted from `obra/superpowers` (MIT License) for Nubi by Alxia.

## Iron Rule
No task, file edit, command, deployment, or visual fix may be reported as done without fresh, verifiable evidence from the current execution.

## Mandatory Evidence Matrix
- **File creation or edit**: Read back the target file or confirm exact non-empty size and content hash on disk.
- **Folder organization / move**: Confirm destination exists and source path no longer exists.
- **Command or test execution**: Capture real exit status `0`, stdout/stderr summary, and actual pass/fail counts.
- **Web research**: Persist cited source URLs returned from real search or navigation sessions with extracted content.
- **Visual UI changes**: Capture fresh screenshots in a real browser across desktop, compact, and mobile viewports and inspect them visually side-by-side against references.
- **Accessibility**: Run automated WCAG checks (zero critical/serious violations) plus keyboard focus and contrast verification.

## Honest Disclosure
If an environment lacks external API credentials, third-party CLIs, or hardware access, report exactly what was validated locally (wire conformance, headless browser, SQLite, package build) and what remains unvalidated externally. Never substitute mock success for real execution.
