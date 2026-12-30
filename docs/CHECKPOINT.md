# Checkpoint — core reliability and the home screen

Branch: `feat/nubi-core-reliability-and-experience`
State: buildable, all suites green on Windows. **Not merged.**

This file exists so another session can continue from the exact point this one
stopped instead of re-deriving it. Every number below was produced on the
author's machine, not copied from CI.

---

## 1. What the investigation actually found

Each item was reproduced before anything was changed.

| Reported problem | What the code did | Evidence |
| :--- | :--- | :--- |
| ~280 000 characters in the first context | `build_agent_system_prompt` concatenated every row `query_memories` returned, with no per-item cap and no ceiling. Only the cross-conversation excerpts were capped (500 chars each). | Four rows of ~93 kB produced a **384 276-character** system prompt. The `data-ready` regression below shows the same class of bug. |
| Agents declaring success without doing the work | The obligation machinery is real (`orchestrator/goals.rs`: `obligations`, `command_succeeded`, `NUBI_COMMAND_RECEIPT`), but it is driven by a **hand-written keyword table** (`required_action`, `asks_for_command`, `recurrence::requested`) with Portuguese and English phrases. A request phrased outside those tables requires no evidence at all. | `goals.rs:82-202` |
| The app "worked" but did not | The working tree on `main` did not build: `src/main.tsx` imported a `studio.css` that did not exist and `@fontsource-variable/nunito/latin.css`, which is not an export of that package; `App.tsx` passed `preferredId` to three panels that did not declare it, so `tsc` failed and `vite build` could not run. The dev server served a transform-error overlay. | `npx tsc --noEmit` failed with 3 errors; Vite overlay on `/` |
| The CI's integrated scenarios fail | 6 of 10 Playwright scenarios failed against a fresh `nubi-daemon`. | 4 passed / 6 failed before the fix |

The reproduction test that was already on `feat/alxia-core-reliability`
(`legacy_memories_cannot_exhaust_the_first_model_context`) did **not** reproduce
the incident: three rows of 93 000 characters sum to 279 072, under its own
`> 280_000` assertion, so it failed in setup rather than in the prompt builder.
It now stores four rows and asserts the fixture is retrievable and large enough.

## 2. What changed

**`src-tauri/src/orchestrator/context.rs` (new).** One module owns the numbers:
48 000 for the whole prompt, 1 200 per memory item, 8 000 for the legacy memory
block, 6 000 for learned lessons, 4 000 for cross-conversation excerpts, 6 000
for skills, 6 000 for the MCP manifest. Sections are assembled in priority
order; identity and the tool contract are *required* and never clipped; optional
blocks give way in priority order, are de-duplicated across all three memory
tables, and the prompt names what was shortened or left out. Clipping is
explicit (`…[+N chars omitted]`) so an agent cannot mistake a fragment for the
whole fact. `tool_prompt` now clips the connected MCP manifest too.

**Build repairs.** Correct fontsource import, the real `studio.css`, and
`preferredId` declared and used on the three workbench panels.

**`src/styles/studio.css` (new).** The home room and the workbench had no
stylesheet at all. Written against the theme tokens, with `prefers-reduced-motion`
handling and a one-column layout below 900 px.

**Home screen.** The room now comes first, as in the design reference, with the
companion cast, a compact greeting and the composer directly under it. The
WebGL fallback poster is a render of the actual scene
(`scripts/capture-poster.mjs`) instead of a `.webp` that did not exist.

**Phones.** Below 750 px the 166 px sidebar became a bottom bar (it was leaving
a 224 px content column on a 390 px screen). Destinations are reachable by
scrolling the bar; advanced ones no longer disappear.

## 3. Verification (Windows, this machine)

| Suite | Command | Result |
| :--- | :--- | :--- |
| Rust unit | `cargo test --lib` | **125 passed**, 0 failed, 2 ignored |
| Rust integration | `cargo test --test integration_flow` | **1 passed** |
| Frontend unit | `npx vitest run` | **58 passed** (15 files) |
| Typecheck | `npx tsc --noEmit` | clean |
| Production build | `npm run build` | clean |
| End-to-end | `npx playwright test` vs a real `nubi-daemon` | **10/10 passed** (was 4/10) |
| Accessibility probe | `node scripts/a11y-check.mjs desktop\|phone` | 0 unlabelled controls, 0 images without alt, 0 heading skips, 0 contrast failures at both widths; 4 controls under 44 px on phone |

The end-to-end suite runs against a real Rust daemon and a controlled loopback
provider — not a mocked frontend.

Screenshots: `test-results/home-1440.png`, `test-results/home-390.png`,
`test-results/home.png`, `test-results/welcome.png`, `test-results/room.png`.

## 4. What is NOT done

Being explicit, because the next session should not assume otherwise.

1. **The coordinator is still keyword-driven.** `required_action`,
   `asks_for_command`, `recurrence::requested` and
   `explicit_automatic_memories` are phrase tables. The fix is to derive the
   obligations from the plan the model actually emits, and to keep the tables
   only as a floor. This is the single largest remaining piece of work and it
   touches a 1 887-line state machine.
2. **No real-provider test.** Everything above runs against a loopback fixture.
   Nothing here proves behaviour against a hosted model.
3. **The companion is one shared pose set.** The reference shows one large plush
   character; the home shows the team in a shared room. Making the primary
   companion dominate the room is a design change that was not attempted.
4. **`docs/ARCHITECTURE.md` is stale** in places (it still says there is no
   interactive PTY, and does not mention `orchestrator/context.rs`).
5. **autonomy/pause/resume** were not audited; only what the e2e covers is
   proven.
6. `axe-core` is not in the suite; `scripts/a11y-check.mjs` is a floor, not a
   substitute.

## 5. How to pick this up

```bash
npm run dev                                   # frontend on :1420
NUBI_DISABLE_OS_KEYCHAIN=1 NUBI_ALLOWED_ORIGINS=http://127.0.0.1:1420 \
  NUBI_PORT=1429 NUBI_REMOTE_TOKEN=nubi_e2e_test_secret_token \
  NUBI_DATA_DIR=$TEMP/nubi-e2e-local \
  ./src-tauri/target/debug/nubi-daemon       # backend on :1429
NUBI_E2E_GATEWAY=http://127.0.0.1:1429 \
  NUBI_E2E_TOKEN=nubi_e2e_test_secret_token npx playwright test --workers=1
```

Wipe `NUBI_DATA_DIR` between full e2e runs: the first scenario asserts an empty
database.

`scripts/shot-home.mjs` and `scripts/a11y-check.mjs` log in to the running
gateway and capture what the screen and the DOM actually look like, which is the
check that "it compiles" cannot replace.
