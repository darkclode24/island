# Product

<!-- impeccable:product-schema 1 -->

## Platform

web

## Users

Windows desktop users and developers working on high-refresh-rate displays (144 Hz), primarily across dark applications (IDEs, dark-mode browsers, video, games) with occasional bright pages.

## Product Purpose

Island is a compact, always-on-top desktop companion anchored near the top edge of the Windows screen. It provides at-a-glance status (time, upcoming event, active task count or pinned task, focus timer progress, and active browser/system media) in a minimal pill, and expands on hover or click into four daily utilities (Calendar with a monthly events companion panel, Media controls, Pomodoro Focus timer, and Tasks) plus a matching Settings window.

Success means the user can glance at or act on time, media, focus sessions, and quick tasks effortlessly without losing flow, visual calm, or 144 Hz frame pacing.

## Positioning

A lightweight, native-feeling Windows desktop island that delivers instant hover-to-expand access to calendar, media, focus timer, and tasks at full monitor refresh rate (144 Hz) without desktop-capture lag, focus stealing, or visual clutter.

## Operating Context

- Runs as an Electron desktop app on Windows 11 with a single transparent click-through overlay window for the main island (compact pill, detached media orb, expanded card, monthly events companion, and completion wave) plus a separate Settings window.
- Sits over mostly dark full-window apps (IDEs, dark browsers, media players) and occasionally bright pages; auto-hides automatically when fullscreen video or games are active.
- Users interact via quick hover/click transitions, keyboard shortcuts (`Alt+Shift+I` toggle, tab switching, inline task/event entry), and drag-to-reposition with center magnet snap.

## Capabilities and Constraints

- Must sustain smooth 144 Hz motion with zero cold-start stutter, no live desktop capture, and no heavy shaders (Windows runs software compositing for the main overlay window).
- Preserve the four-tab tool structure (Calendar, Media, Focus, Tasks), the compact pill + detached media orb layout, the monthly events companion panel, the Pomodoro completion wave/chime, and full Settings controls.
- Open to rethinking panel layout, density, visual hierarchy, and surface language across both the main Island and the Settings window.
- Must avoid muddy or blurry transparency and noisy visual effects that compete with whatever window sits behind Island.

## Brand Commitments

- Name: Island (`island-desktop`).
- Calm, focused, refined Windows desktop utility that feels pleasant to look at all day.

## Evidence on Hand

- Existing working Electron codebase in `src/` (`index.html`, `styles.css`, `shared.css`, `renderer.js`, `main.cjs`, `settings.html`, `settings.css`, `settings.js`, `glass.mjs`).
- Historical reference renders in `docs/island.jpg` and `docs/screenshots.jpg`.

## Product Principles

1. **144 Hz fluidity is non-negotiable.** Visual craft must work cleanly within lightweight CSS and native compositing without frame drops or capture overhead.
2. **Instant glanceability over spectacle.** Time, timer state, active track, and tasks must read in a split second against both dark and occasional bright backdrops.
3. **Calm separation from the desktop.** Surfaces must feel composed and deliberate on top of busy apps, never muddy, murky, or visually noisy.
4. **Unified craft across every surface.** The compact pill, expanded panels, monthly companion, popups, and Settings window must speak one cohesive visual language.

## Accessibility & Inclusion

- Respect `prefers-reduced-motion` and `prefers-reduced-transparency` / `forced-colors`.
- Maintain clear keyboard navigation, focus rings, ARIA tab/dialog semantics, and high contrast for tabular numbers and primary actions.
