# Island Design System (`DESIGN.md`)

Island is a frameless Windows Electron desktop capsule for calendar events, browser media controls, a Pomodoro timer, and pinned tasks. This specification defines the visual tokens, spatial geometry, typography, motion, and accessibility rules shared across the main Island window and the Settings utility window.

---

## 1. Core principles

1. **Clarity.** Content carries the screen. Chrome stays quiet with obsidian `#000000` surfaces, hairline dividers, and minimal controls.
2. **Deference.** Monochrome controls recede so live time, active tasks, album artwork, and status dots stand out without visual noise.
3. **Depth via morphs and rims.** Spatial hierarchy comes from smooth capsule-to-card shape morphs, crisp `1px` inner/outer rims, and dark ambient shadows rather than desktop blur.
4. **Desktop precision.** Controls fit fine pointer targeting and keyboard navigation (`1-4` tabs, `Esc`, `Ctrl+,`, `Ctrl+Shift+Space`) with visible `>= 3:1` focus rings.

---

## 2. Surface model: always-dark obsidian

Both the Island window and the Settings utility window use an **always-dark `#000000` obsidian surface** backed by one shared token sheet ([tokens.css](file:///C:/Users/bintdev/code/island/src/tokens.css)).

- **No `backdrop-filter` blur.** In a transparent Electron `BrowserWindow`, CSS `backdrop-filter` blurs only pixels inside the webview DOM, not the Windows desktop wallpaper or windows behind it.
- **No native Acrylic or Mica.** Windows `backgroundMaterial` paints the full rectangular `HWND` bounds and breaks floating capsule silhouettes, detached orbs, and companion drawers.
- **Sharp separation everywhere.** An opaque `#000000` shell with a `1px` `--border-shell` border and `--shell-shadow` top specular highlight separates cleanly from both light and dark Windows wallpapers and browser tab strips.

---

## 3. Spatial model

1. **Unified Compact Pill (`34px` tall, `<= 360px` combined width):**
   - Left: live clock pinned in place, followed by a `1px x 12px` hairline divider when details are shown.
   - Upcoming calendar reminder (`<= 48 hours`): static `--tint-reminder` dot next to the clock; `<= 15 minutes` before start: pulsing `--tint-reminder` dot and persistent `[ time | title ]` banner until start or dismissal. Clicking routes directly to that event's Day sub-view.
   - Flexible middle slot (truncates with ellipsis): pinned task title, or active media track title when no reminder or pinned task is present.
   - Right endcap: `22px` circular Focus progress ring nested concentrically at `6px` top, right, and bottom inset inside the `34px` pill (no `MM:SS` digits in compact mode; amber for Focus, green dashed for Break, dimmed when paused, check glyph on completion).
   - Detached Media orb (`.compact-orb`, `34 x 34px`, `7px` right gap): monochrome white 3-bar mini-wave when a media session exists (animated while playing, dimmed when paused). Clicking opens the Media tab.
2. **Fixed-Height Expanded Panel (`360 x 272px`):**
   - Content stage (`224px` tall) above a fixed bottom 4-tab bar (`48px` tall).
   - Locking all 4 tabs to `272px` eliminates vertical jumping across tab switches and preserves `1-4` keyboard muscle memory.
   - Tabs display a `3px` live status dot beneath tabs with active background state (amber Focus, white Media, red imminent Calendar).
3. **Companion Agenda Drawer (`216 x 224px`, `24px` radius):**
   - Opens beside the Calendar panel when the viewed month has events, aligned flush at the top edge and flush with the `224px` content stage above the `48px` tab-bar hairline.
   - Shares the `.item-row` row grammar, inline editing, hover delete overlay, `3.5s` floating Undo toast, and collapsible `Done (N)` section.
4. **Horizontal-Slide Sub-Views:**
   - Nested views slide horizontally inside the `224px` stage rather than stacking centered dim modals: Calendar `Day` and `Month Picker` views, Media `Audio sources` picker, and Focus `Timer settings`.
5. **Settings Utility Window (`360px` wide, `24px` radius):**
   - Frameless always-dark card sharing `tokens.css`, reachable via pill right-click menu (`Settings...`, `Hide Island`, `Quit`), `Ctrl+,` when Island is focused, and the system tray icon.
6. **Transparent Window Bounds (`824 x 408px`):**
   - Houses the expanded card, companion drawer, detached orb, and full-bleed WebGL completion wave while `setIgnoreMouseEvents` forwards clicks outside visual surface bounds.

---

## 4. Monochrome chrome and semantic status tints

Interface chrome stays monochrome (`--accent-primary: #f5f5f5`, `--accent-primary-ink: #080808`, white alpha fills, and white focus rings). Color is reserved for live status and destructive/error feedback:

- `--tint-focus: #ff9f0a` (active Focus timer ring, progress bar, current pip, Focus tab dot)
- `--tint-break: #30d158` (active Break timer ring, progress bar, current pip, completion icon)
- `--tint-reminder: #ff453a` (imminent event dot `<= 15m`, soon event timestamps, destructive hover tint, inline validation errors)
- **No `--tint-media` cyan (`#64d2ff`).** Media chrome, waveforms, and `.compact-orb` remain monochrome white.

---

## 5. Design tokens (`src/tokens.css`)

Both `src/index.html` and `src/settings.html` load `src/tokens.css` before their view stylesheets. JavaScript Web Animations read color and shadow tokens via `getComputedStyle(document.documentElement).getPropertyValue(...)` rather than hardcoding hex literals.

### Surfaces, borders, and shadows

| Token | Value | Usage |
| :--- | :--- | :--- |
| `--bg-canvas` | `#000000` | Primary shell background for Island, Agenda drawer, and Settings |
| `--bg-elevated` | `#0d0d0d` | Floating Undo toast, Settings footer, elevated popovers |
| `--surface-1` | `rgba(255, 255, 255, 0.05)` | Recessed inputs, segmented tracks, steppers |
| `--surface-2` | `rgba(255, 255, 255, 0.09)` | Hover fills, active tab highlight, pinned row, secondary buttons |
| `--surface-3` | `rgba(255, 255, 255, 0.15)` | Active segmented thumb, selected calendar day, active pin |
| `--border-shell` | `rgba(255, 255, 255, 0.15)` | Outer `1px` rim on Island, Agenda drawer, orb, and Settings shell |
| `--border-subtle` | `rgba(255, 255, 255, 0.08)` | Hairline dividers, tab bar top border, subtle tracks |
| `--border-control` | `rgba(255, 255, 255, 0.12)` | Inputs, resting pill buttons, switches |
| `--border-strong` | `rgba(255, 255, 255, 0.28)` | Focused input borders, elevated toast border, hover states |
| `--shell-shadow` | `inset 0 0.5px 0 rgba(255, 255, 255, 0.14), 0 8px 24px rgba(0, 0, 0, 0.55)` | Top inner specular edge and ambient drop shadow |

### Ink, accent, and status tints

| Token | Value | Usage |
| :--- | :--- | :--- |
| `--text-primary` | `rgba(255, 255, 255, 0.94)` | Primary labels, tasks, events, inputs |
| `--text-pure` | `#ffffff` | Active tab icons, timer countdown, selected labels |
| `--text-secondary` | `rgba(255, 255, 255, 0.58)` | Hints, metadata, artist/source, timestamps (~6.7:1 on `#000`) |
| `--text-tertiary` | `rgba(255, 255, 255, 0.36)` | Placeholders, muted calendar days, paused media orb, completed strike text |
| `--accent-primary` | `#f5f5f5` | Primary buttons, checked checkboxes, switches, today highlight |
| `--accent-primary-ink` | `#080808` | Text and icons placed on `--accent-primary` |
| `--focus-ring` | `rgba(255, 255, 255, 0.68)` | `2px solid` keyboard focus outline (~8.8:1 contrast on `#000`) |
| `--tint-focus` | `#ff9f0a` | Focus session active state |
| `--tint-break` | `#30d158` | Break session active state |
| `--tint-reminder` | `#ff453a` | Imminent calendar reminder (`<= 15m`), delete hover, errors |

---

## 6. Concentric corner radii

Nested radii follow `Inner Radius = Outer Radius - Inset`:

| Token | Value | Usage |
| :--- | :--- | :--- |
| `--radius-shell` | `24px` | Expanded Island shell, Agenda drawer, Settings shell |
| `--radius-tab` | `18px` | Bottom 4-tab bar items and active tab pill (`24px - 6px` inset) |
| `--radius-lg` | `12px` | Album artwork, inner modals/cards |
| `--radius-md` | `10px` | `32px` quick-add inputs, submit buttons, segmented tracks |
| `--radius-sm` | `8px` | Calendar day cells, `.item-row` rows, icon buttons |
| `--radius-xs` | `5px` | `16px` checkboxes, inline `.event-time-pill` chip |
| `--radius-pill` | `999px` | Compact pill (`34px` height), `.compact-orb`, circular controls, switches, `.segmented` capsules, Undo toast |

---

## 7. Typography (`Geist`, whole-pixel Windows scale)

Both windows bundle `Geist` (`13px` root base, `color-scheme: dark`) and avoid fractional font sizes (`11.5px`, `12.5px`) so transparent Windows layers render sharply without ClearType.

| Role / Token | Size | Weight | Line Height | Tracking | Usage |
| :--- | :--- | :--- | :--- | :--- | :--- |
| **Display** (`--text-display`) | `44px` | `350` | `1.0` | `-0.04em` | Focus timer numerals (`tabular-nums`) |
| **Title** (`--text-title`) | `15px` | `600` | `20px` | `-0.02em` | Sub-view headers, track title, Settings `h1` |
| **Body** (`--text-body`) | `13px` | `450` | `18px` | `-0.01em` | Tasks, events, inputs, Settings labels |
| **Control** (`--text-control`) | `13px` | `500` | `16px` | `-0.01em` | Buttons, pill text, month header |
| **Meta** (`--text-meta`) | `12px` | `450` | `16px` | `0` | Artist/source, hints, timestamps, counts, segmented labels |
| **Micro** (`--text-micro`) | `11px` | `550` | `14px` | `0.02em` | Calendar weekday headers |

---

## 8. Motion tiers

Four easing tokens govern all CSS transitions. Loop animations pause when the window is hidden (`data-visibility="hidden"`) and stop completely under reduced motion.

| Token | Value | Usage |
| :--- | :--- | :--- |
| `--motion-press` | `80ms cubic-bezier(0.2, 0, 0, 1)` | Active press feedback (`scale(0.95)`) |
| `--motion-micro` | `120ms cubic-bezier(0.2, 0, 0, 1)` | Hover background, border color, text color, opacity |
| `--motion-morph` | `165ms cubic-bezier(0.16, 1, 0.3, 1)` | Pill-to-panel morph, sliding tab/segmented thumbs, horizontal sub-view slide |
| `--motion-enter` | `200ms cubic-bezier(0.16, 1, 0.3, 1)` | Window show/hide, row arrival and departure |

---

## 9. Interaction, shortcuts, and accessibility

- **Hover peek and mouse leave.** Hovering the compact pill opens it after a `20ms` intent delay (optional toggle in Settings), and clicking a pill zone expands directly to that zone's tab. Moving the pointer away collapses the island after `100ms` (even after clicking controls inside) unless actively editing an input or dragging; keyboard-opened state stays open until pointer leave, `Esc`, or outside click (`blur`).
- **Windows shortcuts:**
  - `Ctrl+Shift+Space`: global Hide / Show Island (configurable in Settings).
  - `Ctrl+,`: open Settings when Island is focused.
  - `1` - `4`: switch expanded tabs (Calendar, Media, Focus, To-Do).
  - `Esc`: back out of sub-views, cancel inline editing, or unpin and collapse Island.
- **Focus visibility.** All interactive controls display `outline: 2px solid var(--focus-ring)` (`outline-offset: 2px`, or `-2px` inside clipped containers), yielding ~8.8:1 contrast on `#000000` (well above the 3:1 minimum).
- **Windows High Contrast (`@media (forced-colors: active)`).** Shells, buttons, active tabs, switches, checkboxes, and focus indicators map to system colors (`Canvas`, `CanvasText`, `Highlight`, `HighlightText`, `ButtonText`, `ButtonBorder`).
- **Reduced motion (`@media (prefers-reduced-motion: reduce)`).** Zero looping animations run; media waveforms freeze in a static state while playing, and transitions collapse to `0s`.
