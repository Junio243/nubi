---
name: nubi-design
description: >-
  Nubi's visual identity, interaction patterns and quality bar. Load this before
  changing any screen, component, animation, mascot pose or copy string in
  Nubi, and before adding a dependency that renders or animates UI.
---

# Nubi design

Nubi is a plush cloud puppy living in a warm office who happens to run a team of
AI agents. The product is a **room you come back to**, not a dashboard you
operate. Every decision below follows from that.

## 1. Identity

| Token | Value | Used for |
| :--- | :--- | :--- |
| Cream | `#fdf6fb` → `#f3ecff` | page and room background; never pure white |
| Lavender | `#8b76f6` / `#6f58e0` | brand, active nav, one action per screen |
| Lilac soft | `#efe9ff` | selected rows, badges, cushion |
| Plum text | `#2b2440` / `#5d5578` | headings / body — both pass AA on cream |
| Blush | `#f0a8bd` | cheeks, paw pads, hearts — **accent only, never text** |
| Gold | `#e5a33b` | the heart collar, the shield, earned moments |

The typeface is **Nunito** (bundled, OFL-1.1), rounded and friendly, never a
geometric sans. Radii are large (`--radius-lg` 28px, `--radius-pill`), shadows
are soft and violet-tinted, and borders are barely visible. Emoji are not
decorative content here — the mascot carries the emotion.

The mascot is a **plush**: cream fleece body, lavender droopy ears, a pink heart
antenna, a gold heart collar. Never replace it with a circle, a blob, a robot
head or a generic gradient sphere. If a pose cannot be produced well, say so
instead of shipping a worse stand-in.

## 2. Poses are state, not decoration

The character mirrors the real state of the agent runtime. Every pose must be
driven by a value that comes from the backend, never by a timer alone.

| State | Pose | Fires on |
| :--- | :--- | :--- |
| `available` | sitting, waving | idle, nothing running |
| `thinking` | tilting, eyes up | turn started, no tool yet |
| `research` | magnifying glass | `intelligent_search` / `intelligent_navigate` running |
| `coding` | laptop, focused eyes | `write_file` / `run_command` running |
| `approval` | gold shield | a `permission_request` is pending |
| `complete` | arms up, confetti | a step verified with evidence |
| `error` | ears down, small frown | a tool failed or a turn errored |
| `sleeping` | curled up, eyes closed | no pointer/key input for 90s |
| `collaborating` | two characters | more than one agent in the turn |

## 3. Screen grammar

- **Left rail, four destinations**: Início, Tarefas, Memória, Rotinas. Everything
  else lives under Ajustes. A growable list of thirteen nav items is the failure
  mode this rail exists to prevent.
- **Home** is the room first: the companion large and central, the natural
  language box directly under it, and three quiet shortcuts (Pesquisar, Organizar
  arquivos, Criar rotina). The composer is the second thing the eye finds.
- **A running task** replaces the room with the workbench: progress spine on the
  left, live surface on the right (chat, browser, terminal, files), and a Pausar
  control in the top right. The spine is a sequence, not a log.
- **Progressive disclosure**: raw provider errors, tokens, audit trails and OS
  details are advanced. The default view says "o provedor recusou a chave" and
  offers a button, not a stack trace.

## 4. Interaction rules

1. **Never claim work that did not happen.** A step shows `verified` only with
   evidence (a URL that was read, a file that exists, an exit code). Anything
   else reads "Sem confirmação".
2. **One primary action per view.** Everything else is `btn-soft` or plain.
3. **Waits explain themselves.** A spinner over 2s gets a sentence and a Stop.
4. **Approvals are the app's job.** The agent never asks in prose for something a
   tool call would request; a pending approval is a visible, dismissible card and
   the `approval` pose.
5. **Motion is proportional.** `--dur-fast` 120ms for state, `--dur-enter` 240ms
   for entering UI, spring easing only for the mascot and swatch selection. Only
   `transform` and `opacity` animate. `prefers-reduced-motion: reduce` removes
   every one of them.
6. **Portuguese and English are both first-class.** `pt-BR` is the default in
   Brazil; the `en` table is typed against `pt-BR`, so a missing key fails the
   type check. Never hard-code a user-facing string in a component.

## 5. Quality bar — all of these, or it is not done

- [ ] `npx tsc --noEmit`, `npx vitest run`, `cargo test --lib` and
      `cargo test --test integration_flow` pass, and the numbers are reported.
- [ ] The screen was opened in a real browser at 1440×900 **and** 390×844, and a
      screenshot was compared against the reference images.
- [ ] Keyboard: every control reachable, visible focus ring, `Escape` closes every
      overlay, focus returns to the control that opened it.
- [ ] Contrast: body text ≥ 4.5:1 on its actual background in **both** themes;
      decorative blush is not used for text.
- [ ] Live regions: streamed text is not announced token by token; only saved
      messages are inside `role="log"`, and only one polite status announces the
      current mood.
- [ ] Tap targets ≥ 44×44 CSS px on touch, and the layout holds at 390px wide
      without horizontal scrolling.
- [ ] WebGL absent → the photograph poster renders instead, and the page still
      works. No blank rectangle.
- [ ] Nothing in the UI is a control that calls nothing.

## 6. Anti-patterns

Dashboard grids of stat cards · gradients as the main structure · a mascot drawn
from primitive shapes · autoplay loops that ignore reduced motion · placeholder
buttons · "AI purple" on pure white · text baked into images · a settings screen
that hides a feature the user needs daily.
