# Visual layout audit

Audit of Relay's responsive layout at small, medium and maximized window sizes, produced by the screenshot harness in `scripts/visual-check.mjs` + `scripts/visual-capture.cjs` (`npm run visual:check`). Every PNG listed below was opened and reviewed; the audit is based on the viewed screenshots first and the per-capture metrics JSON second. Defects D1–D9 below were fixed or justified by the fix subtask (s2, see Resolutions) and are enforced by the responsive contract tests and the visual harness gate (s3).

## Method

- Harness: `npm run visual:check` builds, spawns the built server (`dist-electron/server.mjs`) against a fresh temp `RELAY_DATA_DIR`, then drives Electron offscreen `BrowserWindow`s (hidden, `--disable-gpu`, device scale factor forced to 1 so CSS pixels match the requested size on any host display) and writes `capturePage` PNGs plus a metrics JSON per capture under `test-results/visual/` (gitignored, never committed).
- Sizes: 390x844 (small), 920x620 (Electron minimum), 1240x800 (medium), 1920x1080 (maximized). Actual `innerWidth`x`innerHeight` matched the requested size in all 10 captures.
- States: Phase A empty (no `state.json`); Phase B populated (seeded temp state: `autoRun:false`, project = this repo, one finished rich job with long no-space title/brief/path/URL tokens, a 4-subtask plan in done/done/failed/pending states, passed verification, outcome summary and 5 log entries, plus one queued job), including `?sheet=settings` at 390 and 1240.
- Theme forced to light per capture (`?theme=light`); the seeded offline connection is replaced at server start by the real OpenCode probe (the capturing machine answered, so chips read "Online"/"OpenCode 2.4.5" — layout is unaffected). Terminal dock closed and no toast triggered in any capture (fresh Electron profile per run).
- Metrics verdict: a capture FAILs only on page-level horizontal overflow (`scrollWidth > clientWidth + 1`) or an overflowing element with no `overflow-x: auto/scroll/hidden/clip` ancestor ("unfiltered"). Contained overflows are still recorded below as defects when they clip real content.
- Limitation: PNGs show the top of the viewport. Content below the fold inside the scrolling detail pane (or below the fold of the stacked page at ≤860px) is evidenced by metrics rects, not by the PNG — those items are marked "below fold" below. Rect-based metrics also cannot see in-box text spill that is clipped by an ancestor; defect D1 was found only by looking at the screenshots.

## Verdicts per capture

| Capture | Screenshot | Viewport (actual) | scrollWidth / clientWidth | Overflow elements (unfiltered) | Harness verdict | Screenshot review summary |
| --- | --- | --- | --- | --- | --- | --- |
| empty-390x844 | `empty-390x844.png` | 390x844 | 380 / 380 | 0 (0) | PASS | No defect found in the visible viewport. Topbar wraps to 2 rows (108px): brand/Online/actions, then full-width project chip. Queue panel, then empty-state thesis below. |
| empty-920x620 | `empty-920x620.png` | 920x620 | 920 / 920 | 0 (0) | PASS | No defect found in the visible viewport. Two-pane layout; thesis stacks over the scene (≤1080px) and the third scene node is below the fold inside the scrolling detail pane, which is expected scrolling, not clipping. |
| empty-1240x800 | `empty-1240x800.png` | 1240x800 | 1240 / 1240 | 0 (0) | PASS | No defect found. Thesis and scene side by side (>1080px), all three scene nodes visible. |
| empty-1920x1080 | `empty-1920x1080.png` | 1920x1080 | 1920 / 1920 | 0 (0) | PASS | No overflow. Maximized dead space (D8): the empty state has no content cap, so thesis/scene spread across the full 1512px detail pane with large voids above/below. |
| populated-390x844 | `populated-390x844.png` | 390x844 | 380 / 380 | 47 (0) | PASS* | Visible defect D1 (title token clipped) and D4 (3-row topbar). *PASS hides 47 contained-but-clipped elements below the fold: D2 (outcome/token-usage cards far wider than the viewport) and D3 (long file chips). |
| populated-920x620 | `populated-920x620.png` | 920x620 | 920 / 920 | 0 (0) | PASS | Visible defect D1 (title token clipped at the pane edge). Header stacks (≤1260px), actions wrap with the delete button alone on its own row (D9). Pipeline is below the fold; stacking rule present but not visually verifiable in this PNG. |
| populated-1240x800 | `populated-1240x800.png` | 1240x800 | 1240 / 1240 | 0 (0) | PASS | Visible defect D1 (title token runs to the pane edge and loses its tail). Pipeline horizontal 3-stage, header actions wrap (D9). Otherwise clean. |
| populated-1920x1080 | `populated-1920x1080.png` | 1920x1080 | 1920 / 1920 | 0 (0) | PASS | No overflow, no clipped text in the visible viewport. Title wraps fully. Observations D8 (38ch title cap leaves a void under the actions) and FAB overlaying the Outcome card corner (by-design fixed FAB, clears the dock). |
| populated-settings-390x844 | `populated-settings-390x844.png` | 390x844 | 390 / 390 | 47 (0) | PASS* | Settings sheet itself: no defect found — correctly full-screen (390x844 at 0,0), sections stack, footer Reset/Cancel/Save fits one row. *The 47 contained elements are the same background-page D2/D3 items behind the sheet. |
| populated-settings-1240x800 | `populated-settings-1240x800.png` | 1240x800 | 1240 / 1240 | 0 (0) | PASS | No defect found. 760px side sheet (468,12 to 1228,788) over a dimmed page; two-column fields and footer fit. |

Overall: `npm run visual:check` exits 0. That only certifies zero *unfiltered* horizontal overflow; defects D1–D3 are clipped-content defects that the clip/scroll ancestors mask from the page-level check.

## Defects

### D1 — Job title clips long no-space tokens at ≤1240px (visible in PNGs)

- Severity: Medium (title characters are silently lost at the pane edge; no ellipsis or wrap)
- Selector / breakpoint: `.job-header__title` — base rule `src/styles.css:1083` (`max-width: min(38ch, 100%)`, `clamp(1.7rem, 1.35rem + 1.2vw, 2.25rem)`, no `overflow-wrap`/`word-break`), ≤1260px clamp at line 4860, ≤1100px fixed `1.7rem` at line 4916, ≤860px `2rem` at line 5077, ≤560px `1.75rem` at line 5217. The spill is then cut by `.detail__scroll { overflow-x: clip }` (≤1260px, line 4889).
- Evidence (viewed PNGs): the seeded title's 52-character hyphen-free segment `0123456789abc…XYZ-`:
  - `populated-390x844.png`: line reads `0123456789abcdefghijklmnop` and jumps to `nospace-token-through-` — `qrstuvwxyzABC…XYZ-` never renders.
  - `populated-920x620.png`: line ends `…vwxyzABC` flush at the detail pane's right edge — the rest is cut.
  - `populated-1240x800.png`: line ends `…KLMNOP` with the tail cut at the pane edge/scrollbar.
  - `populated-1920x1080.png`: the full segment renders (no defect at maximized).
- Metrics note: `overflowElements=0` at 920/1240 — the `h1` box stays inside the pane while its text spills, so rect metrics miss this; only the screenshots show it.

### D2 — Outcome and Token usage cards overflow the viewport at 390px (below fold, metrics)

- Severity: High (right-hand content — including usage cost/session actions — sits off-viewport and is clipped; vertical page scroll cannot reach it)
- Selector / breakpoint: `.job-grid__side` at ≤860px (`display: flex`, line 5090) replaces the ≤1260px `repeat(2, minmax(0, 1fr))` grid (lines 4896–4900) that normally forces shrink. The side cards keep `min-width: auto`, so their min-content wins: `.usage-row__label` is `white-space: nowrap` with ellipsis (lines 1815–1823) but is a column-flex item whose min-content is the full label text — labels are `"{subtask.id} · {subtask.title}"` (`TaskDetail.tsx:1015`), so any long planner subtask title blows the card out. The Outcome card is driven the same way by `.body-copy` (line 1433, no `overflow-wrap`) long summary segments. All of it is cut by `.detail__scroll { overflow-x: clip }`.
- Evidence (`populated-390x844.json`, document tops are below the fold of the 844px viewport):
  - `section.card` (Token usage) rect left 20, right 1377.3, width 1357.3 (top 5691.7) — ~997px beyond the 380px client width; includes `div.usage-row` right 1359.3 and the session buttons at left 1303.4.
  - `section.card` (Outcome) rect right 590.6, width 570.6 (top 5260.7) — ~211px beyond.
  - All 47 overflowing elements report ancestor `div.detail__scroll` with `overflow-x: clip`, hence harness PASS with `unfilteredOverflowCount=0`.
  - At 920/1240 the same cards fit (0 overflow elements) because the ≤1260px two-column `minmax(0, 1fr)` grid constrains them — the defect is specific to the ≤860px flex switch.
- Same 47 elements are present behind the settings sheet in `populated-settings-390x844.json`.

### D3 — Long file-path chips clip at 390px (below fold, metrics)

- Severity: Medium (path tail is cut off at the card edge)
- Selector / breakpoint: `.file-chip` (lines 1596–1599): monospace, no `max-width`, no `overflow-wrap`. Longest unbreakable path segments set the chip's min-content.
- Evidence (`populated-390x844.json`): two `code.file-chip` elements, left 38, right 406, width 368, height 84 (tops 2740.3 and 3545.9) — 26px beyond the 380px client width, clipped by `.detail__scroll`. No chip overflow at 920px+.

### D4 — Populated topbar wraps to three rows / 150px at 390px

- Severity: Low (space cost, ~18% of the 844px viewport height; nothing is clipped or unreachable)
- Selector / breakpoint: ≤860px `.topbar { flex-wrap: wrap }` (line 5005), `.project-chip { order: 3; width: 100% }` (lines 5018–5023), and the trailing ≤860px `.git-chip { order: 2 }` block (line 5362).
- Evidence: `populated-390x844.png` shows row 1 = brand + Online chip + scan/theme/settings, row 2 = the git chip alone, row 3 = full-width project chip. Metrics: `.topbar` height 150 (vs 108 in the empty 390 capture, which has no git chip). At 920px+ the populated topbar is a single 64px row (project chip capped at 38vw ≤1080px, compact connection chip ≤1080px) with no crowding.

### D5 — Terminal dock toggle is below the fold at ≤860px

- Severity: Low (browser-only zone; the toggle is reachable only after scrolling the whole stacked page)
- Selector / breakpoint: `.terminal-dock` is an in-flow flex item after `.layout` (line 4123); ≤860px `.app { height: auto }` (lines 4996–5000) makes the page exactly as tall as the stacked layout.
- Evidence: metrics put `.terminal-bar` at document top 6861.6 in `populated-390x844` (viewport 844) and 1349 in `empty-390x844` — not visible in either PNG. On desktop sizes the 26px bar is pinned at the viewport bottom and visible in every PNG. `--terminal-dock-offset` still reserves 26px (`26px` in all captures), which is harmless dead reservation at ≤860px.

### D6 — Dead and duplicated responsive CSS

- Severity: Low (maintainability; no visual effect)
- (a) The ≤1100px block (lines 4903–4946) is almost entirely a subset of the ≤1260px block (lines 4845–4901): same header stacking, main/actions/detail rules, and `overflow-x: clip`. The only behavioural difference is the title font-size (`1.7rem` flat at line 4916 vs the ≤1260px fluid clamp) plus a `.job-header__chips { flex-wrap: wrap }` that duplicates the base rule (line 1096). Note the existing `src/styles-responsive.test.ts` contract tests assert the 1100px rules exist, so removal is a test change as well as a CSS change.
- (b) `.fab { right: 18px; bottom: 18px }` at lines 5141–5144 sits in the same ≤860px block after `.fab { display: none }` (lines 5066–5068) and can never apply; the ≤560px `.fab` sizing block (lines 5279–5289) is likewise dead while `display: none` stands, and would silently resurrect a 56px FAB if the `display: none` were ever removed.
- (c) Fragmented duplicate breakpoints: the ≤1080/≤860/≤560 `.git-chip`/`.git-facts` rules live in separate trailing blocks (lines 5354–5378) after the reduced-motion block, and a ≤560px terminal-head rule sits far from the main ≤560px block (line 4362 vs 5147). Functional, but easy to miss when editing.

### D7 — Electron minimum width makes the small layouts unreachable in the desktop shell

- Severity: Medium (product/claim mismatch; browser captures are unaffected)
- Evidence: `electron/main.ts:160–166` creates the window at 1320x880 with `minWidth: 920, minHeight: 620`, so the ≤860px, ≤560px and 390px layouts can never render in the desktop app — they exist only in a browser window (the harness captures them with an unconstrained BrowserWindow). `DESIGN.md` (Layout/Accessibility) claims responsive support down to 390px without distinguishing shell from browser. The 920x620 capture in this audit is exactly the smallest the desktop shell can go.

### D8 — Maximized-width dead space (empty state uncapped; populated title cap)

- Severity: Low / informational
- Empty state at 1920x1080: populated detail content is capped by `--content-max: 1440px` on `.detail__scroll` only (line 1046; metrics: scroll rect 1440 wide at left 427 inside the 1512px detail pane — 31/41px margins, no defect there). The empty state (`.detail--empty`, no `.detail__scroll`) has no cap at all: in `empty-1920x1080.png` the thesis and scene spread across the full pane with large empty areas above and below the content block.
- Populated at 1920x1080: the base `.job-header__title { max-width: min(38ch, 100%) }` narrows the title column in the row header, leaving a void under the actions (`.job-header` height 416 with the seeded long title). With ordinary short titles this is far less visible; recorded as an observation tied to the long-token fixture.

### D9 — Delete action orphaned on its own row at 920/1240px

- Severity: Low (cosmetic)
- Selector / breakpoint: ≤1260px `.job-header__actions { flex-wrap: wrap }` (lines 4870–4877).
- Evidence: in `populated-920x620.png` the action buttons wrap to two rows and the trash icon sits alone on a third row; in `populated-1240x800.png` it sits alone on a second row. Nothing clips; purely the wrap point.

## Area checks that found no defect

- Topbar chip crowding: none at 920/1240/1920 (single row; project chip truncates via `max-width: 38vw` ≤1080px, connection chip compacts to the dot/short label ≤1080px — both visible in the 920 captures). 390px crowding is D4 only.
- Job-header wrapping: stacking ≤1260px verified visually at 920 and 1240 (actions below chips, buttons wrap instead of squeezing the title). Title *text* clipping is D1.
- Pipeline at ≤1080px: the stacking rule exists (`.track { grid-template-columns: 1fr }` + stage top borders, lines 4965–4972) and the horizontal 3-stage pipeline renders correctly at 1240/1920. At 920 the pipeline is below the fold inside the scrolling detail pane (`.detail__scroll` height 5468), so the stacked form could not be visually verified in the 620px-tall viewport — no overflow was measured either. Recorded as unverified, not as a defect.
- Queue/detail stacking at ≤860px: verified at 390 (both states) — queue panel first (max-height capped list), detail below, back-to-queue control present, FAB replaced by the queue-header "+" button (`.fab` rect 0x0, `display: none`).
- ≤560px rules: verified in the 390 captures where visible (topbar padding, queue/card padding, header actions, sheet footer buttons at lines 5291–5341 — the settings footer fits one row). The ≤560px terminal-head hiding (line 4362) could not be verified because the dock is closed and below the fold (D5).
- Sheets: settings at 390 is correctly full-screen with the ≤860px sheet rules (lines 5113–5139); at 1240 it is the expected 760px side sheet. No defect found in either.
- FAB / toasts vs `--terminal-dock-offset`: no defect found. In all populated desktop captures the FAB's bottom edge sits exactly 24px above the 26px terminal bar (e.g. 1920: FAB bottom 1030, bar top 1054; offset computed `26px`), and the (empty) toasts container shares that bottom edge, horizontally clear of the FAB. At 390 the FAB is hidden and toasts reserve 84px (≤560px rule). No toast was triggered during capture, so toast *content* itself was not visually verified.
- Horizontal page overflow: none in any of the 10 captures (every `scrollWidth == clientWidth`, zero unfiltered elements). All overflow found is the contained/clipped kind in D1–D3.

## Resolutions (fix subtask s2)

Baseline reproduced on the untouched tree first (`npm run visual:check` exit 0, 47 contained overflow elements at 390px populated, matching the verdicts above). Fixes are CSS-only in `src/styles.css` (plus the pinned-test updates noted under D6); no component or Electron changes were needed. After the fixes, `npm run visual:check` exits 0 with `overflowElements=0` and `unfilteredOverflowCount=0` in all 10 captures (390x844, 920x620, 1240x800, 1920x1080, empty and populated, settings at 390/1240), and the PNGs were re-viewed.

| Defect | Status |
| --- | --- |
| D1 — title long-token clipping | Resolved |
| D2 — side cards overflow at 390px | Resolved |
| D3 — file chips clip at 390px | Resolved |
| D4 — topbar three rows at 390px | Resolved |
| D5 — terminal dock below fold at ≤860px | Resolved |
| D6 — dead/duplicated responsive CSS | Resolved |
| D7 — Electron minimum vs 390px claim | Resolved (justified; `DESIGN.md` claim fixed, shell minimum kept and locked by test) |
| D8 — maximized dead space | Resolved (justified; caps documented and locked by test) |
| D9 — delete button orphaned on wrap | Resolved |

Enforcement (s3): `src/styles-responsive.test.ts` carries one descriptively named contract test per defect (D1–D9) asserting the fixing rule inside its breakpoint block, on top of the pre-existing 1260px header-stacking/overflow, base-title, and FAB/toasts dock-offset tests; the duplicated 1260px tests left behind when s2 repointed the old 1100px tests were deduped. The harness gate is real: `scripts/visual-check.mjs` fails the run (`exitCode = 1`, non-zero process exit) when any capture reports page-level horizontal overflow or a non-zero unfiltered overflow count, and the final run reports `overflowElements=0` and `unfiltered=0` at every size. Run it with `npm run visual:check` (full build first; PNGs/metrics under gitignored `test-results/visual/`, never committed).

- **D1 — fixed.** `.job-header__title` now carries `overflow-wrap: anywhere` (base rule), so long no-space tokens break across lines instead of spilling past the pane edge. Verified in the re-captured `populated-390x844.png` and `populated-920x620.png`: the full 52-character segment now renders across wrapped lines. The same `overflow-wrap: anywhere` was added to `.body-copy`, `.brief`, `.plan-context__text` and `.subtask__instructions`, which share the long-token failure mode.
- **D2 — fixed.** At ≤860px `.job-grid__side` is now `display: grid` with a single `minmax(0, 1fr)` column (the shrink-forcing track that already worked at 920–1260px) instead of flex, and `.card`, `.job-grid`, `.usage-list` and `.usage-row` gained `min-width: 0` so min-content can no longer blow cards out. `populated-390x844` overflow elements: 47 → 0 (Outcome and Token usage cards now fit the 380px client width; usage labels ellipsis-truncate inside the card).
- **D3 — fixed.** `.file-chip` gained `max-width: 100%`, `min-width: 0` and `overflow-wrap: anywhere`; the two 368px-wide chips at 390px now wrap within the card (no overflow elements remain). `.dep-chip` was left alone (short dependency ids).
- **D4 — fixed.** At ≤860px the project chip is `flex: 1 1 auto; min-width: 0` with `order: 3` and the git chip shares `order: 3`, so both sit on one second row (project chip truncating) instead of the git chip owning row 2 alone. Populated 390px topbar height: 150px → 108px (verified in PNG and metrics rects); the empty 390px topbar is unchanged at 108px.
- **D5 — fixed.** At ≤860px `.terminal-dock` is `position: sticky; bottom: 0` (with a z-index above the page), keeping the 26px bar pinned to the viewport bottom while the stacked page scrolls. Metrics: `.terminal-bar` top in `populated-390x844` moved from 6861.6 to 818 (844px viewport bottom), and the bar is visible in the PNG. The existing layout bottom padding keeps the last content clear of the pinned bar; on desktop sizes the dock remains in-flow as before, and `--terminal-dock-offset` handling is unchanged.
- **D6 — fixed.** (a) The duplicate ≤1100px block was slimmed to its one live rule (the flat 1.7rem title size below 1100px); every other rule in it (header stacking, full-width main, wrapping meta/actions, `overflow-x: clip`) was a subset of the ≤1260px block and was deleted. The three ≤1100px contract tests in `src/styles-responsive.test.ts` were repointed to the 1260px block (title size bound updated to the ≤1260px clamp's 2rem ceiling) rather than deleted — flagged for s3 to dedupe against the existing 1260px tests. (Keeping the 1.7rem refinement preserves the shipped typography at the 920px Electron minimum instead of letting the ≤1260px clamp grow the title there.) (b) The dead ≤860px `.fab { right; bottom }` rule and the dead ≤560px `.fab`/`.fab__label` sizing block were removed; `.fab { display: none }` at ≤860px stands alone. (c) The trailing fragmented `.git-chip`/`.git-facts` blocks were consolidated into the main 1080/860/560px blocks, and the stray ≤560px terminal-head rule moved into the main 560px block.
- **D7 — justified, claim fixed instead of the shell minimum.** The 920x620 Electron minimum is kept: it is the deliberate floor for the frameless list–detail desktop console, and the ≤860px layouts are exercised in a browser window. `DESIGN.md` (Layout and Accessibility) now states this explicitly — responsive support down to 390px in a browser, desktop shell minimum 920x620 — so the documented claim matches the shipped shell and CSS. Recorded here in case the product later wants phone-width desktop windows; that would be a product decision, not a layout fix.
- **D8 — justified, no change.** The inconsistency is narrower than it reads: populated detail content is capped at `--content-max` (1440px, centered) and the empty state is already capped (`.empty` max-width 1240px, centered margin), so content does not stretch unbounded at maximized widths. The voids above/below the empty-state content are the intentional vertical centering (`align-items: center` within the pane height), and the topbar/panes stretching full-width around a capped reading column is the standard app-bar arrangement. The 38ch title cap at wide sizes is a deliberate measure for the display title; with `overflow-wrap: anywhere` (D1) it no longer clips. `DESIGN.md` Layout now documents the 1440px cap explicitly.
- **D9 — fixed (cosmetic).** At ≤1260px `.job-header__actions .icon-button` (the delete action) gets `margin-left: auto`, so when it wraps onto its own row it aligns to the right edge under the primary actions instead of sitting orphaned at the left (reset to 0 in the ≤560px single-column grid, where it keeps its existing start alignment). Verified in the re-captured 920px PNG.

Pinned-test note (s2, completed by s3): s2 repointed the three ≤1100px tests to 1260px (see D6a) plus three additive tests covering the D1/D3 long-token rules, the D2/D5 small-screen rules, and the slimmed 1100px block, with no assertion weakened — the 1260px rules asserted are the rules that now actually apply below 1100px. s3 deduped the resulting duplicate 1260px tests and split the additive tests into one named contract test per defect (D1–D9, see Enforcement above).

## Open items recorded (out of scope for this subtask)

- OPEN blocker — remote CI does not run the visual harness: `.github/workflows/release.yml` runs typecheck + Windows packaging only, so `visual:check` is currently a local gate. Wiring it into CI (headless Electron on the Windows runner) is a follow-up decision; nothing here assumes it, and the fixes above do not depend on it.
- No golden-PNG pixel diffs are committed, by design (brittle across hosts/fonts). Enforcement is the harness overflow verdict plus CSS contract tests.
- The rect-based overflow metric cannot detect in-box text spill (D1); if the fix subtask wants the harness itself to fail on D1-class defects, it needs an additional in-page check (e.g. comparing `scrollWidth` of text blocks against their client width), which is deliberately not added here.
