# Design

Relay uses Material 3 Expressive as its complete product language. The supplied Material Design 3 (+ Expressive) reference spec is the source for tokens, color math, type, shape, motion, and component behavior. This document records the product-specific system that ships.

## World

A developer's dispatch console that feels like a well-made Android app, not a control room. The interface is calm, tonal, and rounded, with one expressive color block around the live pipeline. Every surface resolves through Material system roles; the legacy olive/amber industrial world is retired.

## Color

The theme is generated at runtime from one source color in `src/theme.tsx`.

- Source: **Teal `#006A6A`** by default, with Cobalt, Ember, Violet, Lime, and Rose alternatives.
- Scheme: **Vibrant** tonal spot, standard contrast, light and dark.
- Light: primary `#006A6A`, on-primary `#FFFFFF`, primary-container `#00FBFC`, surface `#EEFCFB`.
- Dark: primary `#00DDDD`, on-primary `#003737`, primary-container `#004F4F`, surface `#091515`.
- Surfaces: `surface`, `surface-dim`, `surface-bright`, `surface-container-lowest/low/container/high/highest`.
- Semantic colors: built-in `error`, plus harmonized `success` (green), `warning` (amber), and `info` (blue) with their `on-*` and `*-container` pairs.
- The large pipeline and empty-state panels use `secondary-container`. Selected rows also use `secondary-container`; primary carries the live state and filled actions; the FAB uses `primary-container`. The blocking agent-question banner deliberately uses `primary-container` in both modes so it outranks the quieter pipeline. Status colors always carry an icon or text label.

Tokens are CSS custom properties named `--md-sys-color-*`; `src/theme.tsx` writes every role for the resolved mode. `src/styles.css` carries a matching Teal fallback so the first paint is already in the system.

## Typography

One family: **Roboto Flex**, self-hosted at `public/fonts/RobotoFlex.woff2`, with Roboto and system sans fallbacks.

| Role | Size / line | Weight | Use |
| --- | --- | --- | --- |
| Display medium | 44 / 50 | 500 | Empty-state thesis |
| Display small | 36 / 44 | 500 | Job title |
| Headline small | 24 / 32 | 600 | Queue title, sheet titles |
| Title large | 22 / 28 | 600 | Card titles |
| Title medium | 16 / 24 | 600 | Section and row titles |
| Body large | 16 / 24 | 400 | Briefs, outcomes, long copy |
| Body medium | 14 / 20 | 400 | Default UI copy |
| Body small | 12 / 16 | 400 | Supporting text, hints |
| Label large | 14 / 20 | 500–600 | Buttons, primary labels |
| Label medium | 12 / 16 | 500 | Chips, metadata |
| Label small | 11 / 16 | 500 | Micro metadata, counts |

No uppercase eyebrows above headings. Uppercase is limited to compact identifiers and roles such as `TASK S1`. Data, ids, timestamps, paths, and code use Cascadia Mono with tabular figures; prose and controls do not.

## Shape

| Token | Value | Use |
| --- | --- | --- |
| extra-small | 4 | Menus, keycaps |
| small | 8 | Chips, dependency/file tags |
| medium | 12 | Inputs, code blocks |
| large | 16 | Context strips, banners |
| large-increased | 20 | Job cards |
| extra-large | 28 | Cards, sheets, dialogs |
| extra-extra-large | 48 | Empty-state scene |
| full | 999 | Buttons, chips, switches, segmented controls |

Selected job cards morph from 20 to 28 px; switches and buttons use a spring-like settle. Primary actions are pills; the FAB is a 16 px large shape.

## Elevation

Depth comes from surface tone first. Shadows are reserved for the FAB, modal sheets/dialogs, snackbars, and the empty-state node cards. Levels follow the reference recipe; no border-plus-shadow "ghost cards."

## Motion

- Emphasized decelerate for entrances: sheets slide 28 px and fade; dialogs scale from 0.94; snackbars rise.
- Spatial spring approximation for selection, switches, FAB lift, and card press.
- One authored live moment: the pipeline wave under the running stage and the queue equalizer. The rest of the interface only animates state changes.
- All motion is suppressed under `prefers-reduced-motion`.

## Layout

- 44 px top app bar on desktop; on ≤860 px it wraps so project and git chips stay visible. At ≤1080 px the connection chip compacts to an `Online`/`Offline` dot chip.
- Desktop list–detail: a 340 px queue pane on `surface-container-low`, a white `surface-container-lowest` workspace, 12 px gap, both panes rounded 28 px. Queue includes All / Needs you / Active / History filters and attention grouping.
- Queue: title, run/pause, job cards, empty state, footer status. A 56 px extended FAB sits bottom-right when the workspace is not empty.
- Workspace: job header with title and status/meta chips, a full-width pipeline card, then a 1.55 / 0.85 grid of brief + plan + verification + follow-ups and outcome + changes + PR + token usage + event log. Review jobs show Approve merge and Reject branch; merged jobs show Revert merge.
- Empty state: a two-column thesis with a geometric relay map (Inspect → Dispatch → Verify), recent projects, and direct actions.
- Compact (≤860 px): the project chip and git chip share a second row (project chip truncates), the queue becomes a 56–62 vh panel, the workspace follows below; selecting a job scrolls to it and the back control returns to the queue; the FAB becomes a queue-header plus; the terminal dock bar stays pinned to the viewport bottom.
- Window sizes: the desktop shell enforces a 920×620 minimum window, so the ≤860 px layouts apply in a browser window (supported down to 390 px wide there); the shell itself never goes below 920 px. At maximized widths the topbar and panes stretch full-width while detail content is capped at 1440 px and centered.

## Components

- **Top app bar**: surface, no shadow, 64 px; action targets 44 px; project chip is an outlined assist chip; the connection chip is a tonal chip.
- **Buttons**: filled, tonal, outlined, text, danger; 40 px tall (32 small), full radius, state-layer hover, pressed scale, 38% disabled content.
- **Job card**: 40 px tonal status avatar, sequence label, two-line title, status/time metadata, progress bar while running; selected uses `secondary-container`.
- **Pipeline**: `secondary-container` card with three flat stages separated by dividers. Each stage has an index, tonal icon tile, label/detail, state pill, and a moving wave when live. No nested cards.
- **Cards**: `surface-container-low` at 28 px radius, 24 px padding, title + trailing meta. Plan rows use dividers and a leading status avatar rather than nested cards. Long plan context clamps to five lines with a Show full context control.
- **Chips**: 32 px label chips; status chips map live/good/bad/warn/idle to primary/success/error/warning/surface containers.
- **Tabs/segmented**: 40 px items in a full-radius track; selected `secondary-container` with a count pill.
- **Forms**: 56 px filled fields on `surface-container-highest`, 12 px radius, 2 px primary focus, floating-free labels; 52 × 32 switches with a spring thumb.
- **Sheets/dialogs**: 28 px corners, `surface-container-low`, 32% scrim. Settings is a 760 px side sheet; New job, Follow up, Projects, the folder picker, and destructive confirmations are compact dialogs; all become full-screen at 860 px.
- **Snackbars**: inverse-surface, 16 px radius, bottom center.
- **Inquiry/permission banners**: tonal containers with 40 px icon tiles, one alert heading, and flat rows inside.
- **Empty scene**: `secondary-container` field, three white/near-black relay nodes with a tonal connector.

## Accessibility

- Material role pairs carry the contrast; body text meets 4.5:1.
- Status is always icon/text plus color.
- Visible 3 px secondary focus ring, focus trapping in sheets, Escape to close, 44 px icon targets, arrow-key job card navigation, live-region inline errors, reduced-motion support, and responsive behavior down to 390 px in a browser window (the desktop shell minimum is 920×620).
- Theme preference is local to the browser; it is not sent to the server.

## Files

- `src/theme.tsx` — source colors, HCT scheme generation, CSS variables, mode resolution.
- `src/styles.css` — system tokens, components, responsive rules, motion.
- `public/fonts/RobotoFlex.woff2` — self-hosted variable typeface.
- `src/components/` — Topbar, QueuePanel, TaskDetail, SubtaskCard, InquiryCard, Sheet, SettingsSheet, ProjectSwitcher, FolderPicker, TranscriptSheet, NewTaskSheet, FollowUpSheet, BulkAddSheet.
