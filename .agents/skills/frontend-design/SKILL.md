---
name: frontend-design
description: Commercial-grade tactile UI design, typography, responsive layout, motion polish, and WCAG accessibility synthesized from anthropics/skills, impeccable, taste-skill, ui-ux-pro-max-skill, and emilkowalski/skills.
---

# Frontend Design & Motion Craft

Sources: Synthesized from `anthropics/skills` (Apache-2.0), `pbakaus/impeccable` (Apache-2.0), `Leonxlnx/taste-skill` (MIT), `nextlevelbuilder/ui-ux-pro-max-skill` (MIT), and `emilkowalski/skills` (MIT).

## Visual Hierarchy & Anti-Generic Craft
- Build an intentional, domain-native atmosphere — never fall back to dark neon dashboards, repetitive card grids, or generic SaaS chrome.
- Establish clear visual priority: one focal hero or primary task heading (`<h1>`) per view, crisp whitespace, warm layered surfaces, and subtle hairline borders instead of heavy drop shadows.
- Pair a friendly expressive display face (`Nunito Variable`) with a clean geometric body face (`Plus Jakarta Sans Variable`) bundled offline via Fontsource.

## Interaction & Motion
- Animate only GPU-composited properties (`transform`, `opacity`).
- Keep state transitions snappy and tactile: `200ms`–`260ms` with `cubic-bezier(0.23, 1, 0.32, 1)`.
- Reserve fixed aspect ratios on imagery and stages to prevent layout shift (`CLS = 0`).
- Disable continuous ambient motion automatically under `prefers-reduced-motion: reduce` and low-core hardware (`hardwareConcurrency <= 2`).

## Accessibility & Responsive Quality
- Maintain WCAG 2.1 AA contrast (`>= 4.5:1` for body text, `>= 3:1` for large text and UI controls) in both light and dark themes.
- Provide semantic landmarks (`<nav>`, `<main id="main-content">`), a skip-to-content link, roving keyboard focus on `tablist` controls, visible `:focus-visible` outlines, and proper labels on every icon button.
- Ensure zero horizontal overflow and `>= 44×44px` touch targets on mobile (`390×844`), while keeping desktop (`1440×900`), compact (`1024×574`), and tablet (`768×1024`) balanced.
