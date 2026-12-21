# Relay test coverage definition

Status: updated 2026-12-21 on Windows (Node v25.9.0, npm 11.12.1). Current enumeration: 97 test files in `package.json` (`scripts.test`), all present on disk. Full suite: 815 tests, 814 pass, 1 skipped (the intentional Windows self-skip for POSIX file modes), 0 fail. `npm run typecheck`, `npm run build`, `npm run visual:check`, and `npm run screenshots` pass. New coverage in this pass includes `server/security.test.ts`, `server/budgets.test.ts`, `server/github.test.ts`, `server/engine-review.test.ts`, `src/lib/notifications.test.ts`, `src/lib/analytics-outcomes.test.ts`, `scripts/relay-cli.test.mjs`, and updated responsive, queue, new-job, manual, API, and Electron preload contract tests. New production modules added since the inventory below: `server/security.ts`, `server/budgets.ts`, `server/github.ts`, `src/lib/notifications.ts`, `src/components/BulkAddSheet.tsx`, `src/lib/analytics-outcomes` tests, `scripts/relay-cli.mjs`, and `scripts/relay-demo.mjs`.

Historical baseline: Inventory snapshot baseline: 51 test files enumerated in `package.json` (`scripts.test`), all present on disk, none unenumerated; full suite 306 tests (s1 result: 305 pass, 1 skipped — the intentional Windows self-skip in `server/store.test.ts` for POSIX file modes). s3–s6 added 15 test files; s7 enumerated all of them, for a total of 66 test files on disk and enumerated exactly once (verified by globbing `**/*.test.*` and diffing against `scripts.test`: none missing, no duplicates, none phantom). s7 verification: `npm run typecheck` pass; full `npm test` 401 tests (400 pass, 1 skipped — the same intentional Windows self-skip — 0 fail); `npm run build` pass; `make -n build` shows `npm test` before `npm run build` (and likewise for `package`); real `make build` pass (tests ran first, then the compile). `make build`/`make package` now run `npm test` before compiling/packaging.

Update (pre-verification gate): when verification is on, the engine appends a canonical `preverify` subtask (QA profile or default subagent) depending on every implementation subtask; it must return a structured pass reporting its tests before the final verifier runs, and follow-ups re-run it. New `server/engine-preverify.test.ts` (enumerated in `package.json`, 68 test files total, verified against disk) covers the pass-with-new-tests merge, structured-failure and unstructured-reply gate failures leaving the branch unmerged, the verification-off opt-out, and the follow-up re-check; `server/prompts.test.ts` covers the prompt, plan appending/replacement, fallback, and `parsePreverify`. Full suite after this change: 422 tests (421 pass, 1 skipped — the same intentional Windows self-skip — 0 fail).

This document defines what "full coverage" means for Relay. It is grounded in a complete inventory of production modules, not a fabricated percentage.

## How the inventory was built

- Globbed every production file: `server/*.ts`, `shared/*.ts`, `src/**/*.{ts,tsx}`, `electron/*.ts`, `scripts/*.mjs|cjs`, plus `vite.config.ts`. That is **78 production modules**.
- Mapped each module to its existing colocated `*.test.ts`/`*.test.mjs` by checking the explicit enumeration in `package.json` and the actual imports (static and dynamic `await import(...)`) of each test file. Substring-only matches (e.g. "main", "git", "index" appearing in unrelated files) were discounted.
- Audited every React component for hooks, `window`/`document`/`fetch`/timers/Electron bridges to assign tiers (see below).

## Definition of "full coverage"

Coverage here means **inventory completeness**, not a gated percentage:

1. Every Tier 1 module has a dedicated colocated unit test file, enumerated in `package.json`, exercising its public logic including edge cases.
2. Every Tier 2 component/helper has a test using the existing SSR pattern (`renderToStaticMarkup` from `react-dom/server`, no DOM, no testing-library) or an exported-helper test, as applicable.
3. Every Tier 3 module has an explicit exclusion rationale in this document and a named substitute check (subprocess smoke test, source-text contract test, `npm run build`, `npm run visual:check`, or manual run).
4. No production module is unclassified, and no test file exists that is not enumerated in `package.json` (an unenumerated test silently never runs).

### Tier 1 — pure/business logic (must have unit tests)

Deterministic logic with no DOM, effects, or process state. Includes boundary modules testable with stubbed globals (`fetch` for `src/api.ts`, `document`/`URL` for `src/lib/download.ts`) — stubs are hand-written fakes in the test file; no new test dependency is added.

### Tier 2 — presentational React (SSR-testable)

Components whose initial markup is a pure function of props: no effects, no context that throws without a provider, no portal, no `window`/`document` access during render, no timers or subscriptions. Tested via `renderToStaticMarkup` asserting on markup/classes/ARIA, following the existing `SubtaskCard.test.ts` pattern. Exported pure helpers in otherwise effectful components (precedent: `followUpNeedsWorktree` in `src/components/FollowUpSheet.test.ts`) belong here too.

Tier 2c (contract): hooks and similar effectful units that SSR cannot execute. The substitute is a source-text contract test (precedent: `src/styles-responsive.test.ts` reads `styles.css` as text; `scripts/release-workflow.test.mjs` reads the workflow YAML as text). These assert the wiring contract (subscription + cleanup present) and explicitly do **not** claim the effect ran.

### Tier 3 — entrypoints/integration (excluded from unit coverage)

Entrypoints and integration surfaces whose behavior is the process/OS/Electron/browser boundary itself. Excluded from unit coverage with rationale and a substitute check per module below. Relay is loopback-only and unauthenticated; the terminal panel runs arbitrary shell; these surfaces are verified by running them, not by importing them.

## Built-in coverage experiment outcome

Node's experimental coverage (`--experimental-test-coverage`) was tried under `tsx` on this Windows host:

```text
npx.cmd tsx --test --experimental-test-coverage shared/effort.test.ts
npx.cmd tsx --test --experimental-test-coverage src/components/SubtaskCard.test.ts
npx.cmd tsx --test --experimental-test-coverage shared/usage.test.ts server/prompts.test.ts
```

It produces a report, but the numbers are **not trustworthy enough to gate on**:

- `shared/effort.ts` alone reports 97.14% lines with line 1 "uncovered" — line 1 is a type-only import that is erased at runtime, so erased lines pollute the denominator.
- In the `SubtaskCard` run, `Icon.tsx` reports lines 3–55 (the `paths` record) uncovered even though `Icon` rendered — JSX-object module lines are mis-mapped through the tsx transform.
- In the `usage`+`prompts` run, `shared/types.ts` (types plus two constants and one predicate) reports 13.33% with essentially every interface line listed as uncovered, and `server/attachments.ts` reports 0% functions but 100% branches. Branch percentages on files whose functions never ran are meaningless.
- Transitive imports flood the report (e.g. `git.ts`, `store.ts`, `agents.ts` appear when testing `prompts`), so per-run percentages depend on the import graph, not on the test's subject.
- This host runs Node v25.9.0 while the project targets Node 22+; the experimental reporter differs across those versions.

Conclusion: do not gate on a percentage and do not add a coverage dependency (no c8). "Full coverage" for Relay is the inventory-completeness definition above. The genuinely useful signal from the experiment matches the inventory: directly-tested pure modules (`effort`, `usage`, `prompts`) score high; the gaps are the modules listed as Tier 1/2 with no test file below.

## Inventory

Tier key: **T1** unit test required · **T2** SSR/helper test · **T2c** source-text contract · **T3** excluded (rationale + substitute given).

### server/ (11 modules)

| Module | Tier | Test / exclusion |
| --- | --- | --- |
| `server/attachments.ts` | T1 | `server/attachments.test.ts` (dynamic import; also exercised via `engine-attachments`/`engine-fork`) |
| `server/engine.ts` | T1 | `server/engine.test.ts`, `engine-agents`, `engine-attachments`, `engine-effort`, `engine-followup-worktree`, `engine-fork`, `engine-merge`, `engine-queue`, `engine-quickshot`, `engine-reattach`, `engine-usage`, `engine-verification`, `engine-preverify` (pre-verification gate: appended subtask, structured-pass gate, follow-up re-check) |
| `server/git.ts` | T1 | `server/git.test.ts` |
| `server/index.ts` | T3 | No exports; top-level `Store.load()` (line 49) and `app.listen` (line 1052). Substitute (done, s3): subprocess smoke test `server/index.test.ts` (spawns the server with a temp `RELAY_DATA_DIR`, polls `/api/state`, asserts the `AppState` shape, the `{error}` envelope, and the SSE `text/event-stream` headers) + `npm run build` |
| `server/inquiries.ts` | T1 | `server/inquiries.test.ts` |
| `server/opencode.ts` | T1 | `server/opencode.test.ts` |
| `server/prompts.ts` | T1 | `server/prompts.test.ts` |
| `server/store.ts` | T1 | `server/store.test.ts`, `store-feed`, `store-recovery`, `store-rename`, `store-agents` (all set `RELAY_DATA_DIR` to a temp dir and dynamic-import `./store`) |
| `server/telegram-format.ts` | T1 | `server/telegram.test.ts` (imports `./telegram-format` directly) |
| `server/telegram.ts` | T1 | `server/telegram-bot.test.ts`, `server/telegram-resume.test.ts` (dynamic-import `./telegram`) |
| `server/terminal.ts` | T1 | `server/terminal.test.ts` |

### shared/ (10 modules)

| Module | Tier | Test / exclusion |
| --- | --- | --- |
| `shared/agents.ts` | T1 | `shared/agents.test.ts` |
| `shared/effort.ts` | T1 | `shared/effort.test.ts` |
| `shared/fork.ts` | T1 | `shared/fork.test.ts` |
| `shared/message-parts.ts` | T1 | `shared/message-parts.test.ts` |
| `shared/telegram.ts` | T1 | `shared/telegram.test.ts` (s3): `isTelegramToken` valid/boundary (5-digit + 30-char), too-short id/secret, bad chars, dash/underscore accepted, whitespace trim, null/undefined/non-string |
| `shared/transcript.ts` | T1 | `shared/transcript.test.ts` |
| `shared/types.ts` | T1 (runtime surface) | `shared/types.test.ts` (s3) for the runtime surface only: attachment limit constants, exact `PREVIEWABLE_IMAGE_MIMES` list, `isPreviewableImage` parameter-stripping/case/whitespace normalization and non-string rejection. The remaining ~600 lines are types verified at compile time by `npm run typecheck` |
| `shared/updates.ts` | T1 | `shared/updates.test.ts` |
| `shared/usage.ts` | T1 | `shared/usage.test.ts` |
| `shared/window-controls.ts` | T1 (constants) | `shared/window-controls.test.ts` (s3): exact five channel strings, exact key set, value uniqueness/namespacing; cross-file channel parity with main/preload in `electron/preload-contract.test.ts` (s6) |

### src/ root, src/lib/, src/manual/ (19 modules)

| Module | Tier | Test / exclusion |
| --- | --- | --- |
| `src/api.ts` | T1 (fetch-stubbed) | `src/api.test.ts` (s4) stubbing `globalThis.fetch`: `request<T>` envelope (JSON header merge, `body.error` else `Request failed (status)` on `!ok`, non-JSON error fallback), representative endpoint wrappers (method/path/body, `encodeURIComponent` params, `retryTask` defaults, `testTelegram` token trim→`undefined`, `taskTranscript` blob path), `findTask` |
| `src/App.tsx` | T3 | Composition root: SSE `EventSource`, intervals, `localStorage`, `matchMedia`, scroll. Substitute: its logic already lives in tested `src/lib`/`shared` modules; runtime check via `npm run visual:check` / manual run |
| `src/main.tsx` | T3 | 13-line entrypoint: `createRoot(document.getElementById("root"))`. Substitute: `npm run build` + manual run |
| `src/theme.tsx` | T1 (pure part) / T3 (provider) | **Open gap for pure part.** `themeVars`, `SOURCE_COLORS`, `DEFAULT_THEME` are pure and untested; `applyTheme` guards `document === undefined` → `"light"`. Planned `src/theme.test.ts` was not created by s4 (s4 landed only `api`/`models`/`download`); remains open. `ThemeProvider`/`useTheme` are T3 (effects, `localStorage`, `matchMedia`); substitute: visual/manual check (theme CSS vars also asserted as text in `src/toasts-theme.test.ts`) |
| `src/manual/content.ts` | T1 | `src/manual/content.test.ts` |
| `src/lib/clipboard-files.ts` | T1 | `src/lib/clipboard-files.test.ts` |
| `src/lib/download.ts` | T1 (DOM-stubbed) | `src/lib/download.test.ts` (s4) with hand-stubbed `document`/`URL`: string→`text/plain;charset=utf-8` Blob, Blob passthrough, anchor `remove()` + `revokeObjectURL` in `finally` even when `click()` throws |
| `src/lib/followup.ts` | T1 | `src/lib/followup.test.ts` |
| `src/lib/format.ts` | T1 | `src/lib/format.test.ts` |
| `src/lib/manual.ts` | T1 | `src/lib/manual.test.ts` |
| `src/lib/models.ts` | T1 | `src/lib/models.test.ts` (s4): `modelKey`/`parseModelKey` round-trips (incl. ids containing `|`), malformed keys, `findModel`/`variantsFor` null and miss cases, `effortOptions` unchanged/appended-copy behavior |
| `src/lib/shortcuts.ts` | T1 | `src/lib/shortcuts.test.ts` |
| `src/lib/terminal-keys.ts` | T1 | `src/lib/terminal-keys.test.ts` |
| `src/lib/tokenizer.ts` | T1 | `src/lib/tokenizer.test.ts` |
| `src/lib/useNow.ts` | T2c | **Open.** Effectful hook (`setInterval`/`clearInterval`, `[intervalMs]` dep). Planned `src/lib/hooks.test.ts` source-text contract was not created by s4, which deliberately excluded the hooks: their effects/timers/Electron bridge require a DOM renderer this repo avoids, and no testing-library dependency was added. Substitute until then: manual/visual check |
| `src/lib/useRelayUpdates.ts` | T2c | **Open.** Reads `window.relayUpdates` once in an effect, defaults `null`. Same s4 exclusion as `useNow` above; planned source-text contract not created. Substitute: manual/visual check |
| `src/lib/useRelayWindow.ts` | T2c | **Open.** Guards absent bridge, seeds `maximized:false`, then `isMaximized().then(...)`, returns `onMaximizedChange` unsubscribe. Same s4 exclusion as above; planned source-text contract not created. Substitute: manual/visual check |

Ancillary (outside the ts/tsx glob): `src/styles.css` has no module test; it is covered as source text by `src/styles-responsive.test.ts` and `src/toasts-theme.test.ts`. That pattern is the precedent for T2c.

### src/components/ (27 modules)

Pure candidates were determined by auditing props/hooks/DOM access per file. Effects do not run under `renderToStaticMarkup`, but portals (`createPortal(..., document.body)` in `Sheet`), context without a provider (`useTheme` throws), and `window` access during render all make a component SSR-unsafe regardless of effects.

| Module | Tier | Test / exclusion |
| --- | --- | --- |
| `src/components/AttachmentInput.tsx` | T3 component / T2 helper | Component: `FileReader`, drag/drop, `useImperativeHandle`+refs — excluded. Exported helper `toAttachmentInput` (field projection) is pure. **Open:** planned `src/components/AttachmentInput.test.ts` (s5, helper only) was outside s5's owned files and not created |
| `src/components/AttachmentPreview.tsx` | T3 | `useEffect` + `window.addEventListener`; object-URL lifecycle. Substitute: visual/manual check |
| `src/components/ConfirmDialog.tsx` | T3 (open) / closed-state SSR | `src/components/ConfirmDialog.test.ts` (s5): closed renders exactly `""` in both tones; open asserted to throw `document is not defined` because `Sheet` portals to `document.body` — the concrete Tier 3 blocker for the open state. Substitute for open: visual/manual check |
| `src/components/DocsButton.tsx` | T2 | `src/components/DocsButton.test.ts` (s5, dedicated file): known topic aria/title, unknown → `Open manual: Manual`, explicit label override, `className` append, 14px question icon. Pre-existing cases also in `src/components/ManualSheet.test.ts` |
| `src/components/FolderPicker.tsx` | T3 | `useEffect` + `api.listDirectories` fetch. Substitute: visual/manual check |
| `src/components/FollowUpSheet.tsx` | T3 component / T2 helper | Component: effects, clipboard, timers, `Sheet`, `api`. Exported helper `followUpNeedsWorktree` already tested in `src/components/FollowUpSheet.test.ts` |
| `src/components/ForkSheet.tsx` | T3 | `useEffect` draft sync + `Sheet` portal. Substitute: visual/manual check (draft logic itself is in tested `shared/fork.ts`) |
| `src/components/GitStatus.tsx` | T3 | `useEffect`+`api` polling with `window.setInterval`. Substitute: visual/manual check |
| `src/components/Icon.tsx` | T2 | `src/components/Icon.test.ts` (s5): all 52 hardcoded names render non-empty `<svg viewBox="0 0 24 24" aria-hidden>` at default 16, custom size, prop pass-through, spot-checked paths |
| `src/components/InquiryCard.tsx` | T2 (initial render) | **Open.** `useState` only (initializers run during SSR), no effects/`window`; deterministic given the `now` prop. Planned `src/components/InquiryCard.test.ts` (initial render only) was outside s5's owned files and not created; answer interaction remains excluded |
| `src/components/ManualSheet.tsx` | T2 body / T3 wrapper | `ManualSheetBody` (pure extracted body) already tested in `src/components/ManualSheet.test.ts`. `ManualSheet` wrapper renders `Sheet` (portal/effects) — T3, substitute: visual/manual check |
| `src/components/MessageContent.tsx` | T2 | **Open.** No hooks; pure over `parts` (text/plan/project/verify blocks incl. unparsed-raw fallbacks). Planned `src/components/MessageContent.test.ts` was outside s5's owned files and not created |
| `src/components/NewTaskSheet.tsx` | T3 | Effects, clipboard files, `api`, timers, `Sheet`. Substitute: visual/manual check (model/effort logic in tested `src/lib/models.ts` once s4 lands) |
| `src/components/ProjectSwitcher.tsx` | T3 | `useEffect` + `FolderPicker` (`api`) + `Sheet`. Substitute: visual/manual check |
| `src/components/QueuePanel.tsx` | T3 | `useEffect`/`useRef`/`useState` runner UI. Substitute: visual/manual check |
| `src/components/RetrySheet.tsx` | T3 | `useEffect` + `Sheet` portal. Substitute: visual/manual check |
| `src/components/SettingsSheet.tsx` | T3 | Effects, `api`, `useTheme`, `useRelayUpdates` (Electron bridge), `FolderPicker`. Substitute: visual/manual check |
| `src/components/Sheet.tsx` | T3 | `createPortal` to `document.body`, focus trap, Escape handling, body overflow, `requestAnimationFrame`. Substitute: visual/manual check; every sheet component inherits this exclusion |
| `src/components/StatusLamp.tsx` | T2 | `src/components/StatusLamp.test.ts` (s5): all 5 tones → `lamp--<tone>`, pulse on/off/omitted, no label → no `role`/`aria-label`, label → `role="img"`+`aria-label`, empty label → no `role="img"` |
| `src/components/SubtaskCard.tsx` | T2 | `src/components/SubtaskCard.test.ts` (SSR pattern this tier follows) |
| `src/components/Switch.tsx` | T2 | `src/components/Switch.test.ts` (s5): checked → `is-on`+`aria-checked="true"`, unchecked → neither, label/description rendering (description only when provided/non-empty), disabled → button `disabled` + row `is-disabled`. Click→`onChange` is not exercisable in SSR and is excluded |
| `src/components/TaskDetail.tsx` | T3 | Effects/timers, `api`, `downloadBlob`, child sheets/cards. Substitute: visual/manual check (session/transcript logic in tested `shared/transcript.ts`) |
| `src/components/TerminalPanel.tsx` | T3 component / T2 helper | Component: xterm terminal, SSE `EventSource`, `localStorage`, `ResizeObserver`, `MutationObserver`, `requestAnimationFrame` — excluded. `src/components/TerminalPanel.test.ts` is a source-text contract (no separate resize handle, border hit area resizes and double-click resets height, compact 32px header). Exported helper `clampTerminalHeight` reads `window.innerHeight` at call time and is not exercised by the contract test |
| `src/components/Toasts.tsx` | T2 | `src/toasts-theme.test.ts` (SSR render + CSS text assertions) |
| `src/components/Topbar.tsx` | T3 | `useRelayWindow` (Electron bridge) + `useTheme` (throws without provider) + `GitStatusButton` (polling). Substitute: visual/manual check |
| `src/components/TranscriptSheet.tsx` | T3 | `useEffect` + `api.transcript` fetch + intervals + `downloadBlob` + `Sheet`. Substitute: visual/manual check |
| `src/components/UpdatePrompt.tsx` | T3 | `useRelayUpdates` (Electron bridge) effect + `Sheet`. Substitute: visual/manual check (hash logic in tested `shared/updates.ts`) |

### electron/ (3 modules)

| Module | Tier | Test / exclusion |
| --- | --- | --- |
| `electron/main.ts` | T3 | Process entrypoint: `BrowserWindow`, `ipcMain.on/handle`, updater wiring, timers. Substitute (done, s6): channel-parity source contract in `electron/preload-contract.test.ts` (source-text parity over main/preload/shared, no `electron` import) + `npm run visual:check` + manual desktop run. Runtime behavior remains Tier 3 manual coverage |
| `electron/preload.ts` | T3 | Side effects at import (`contextBridge.exposeInMainWorld` ×2); payload-coercion helpers (`onInfo`/`onHashStatus`/`onError`, finite-percent guard) are not exported. Substitute (done, s6): same `electron/preload-contract.test.ts` source contract (registration kinds, exposures, `maximized === true`, payload coercions, unsubscribe pairing). Runtime bridge execution would require mocking the `electron` module — no precedent and no new dependency; remains Tier 3 manual coverage |
| `electron/server-port.ts` | T1 | `electron/server-port.test.ts` |

### scripts/ (8 modules) and vite.config.ts

| Module | Tier | Test / exclusion |
| --- | --- | --- |
| `scripts/build-electron.mjs` | T3 | Top-level side-effect entrypoint (three esbuild builds + `writeBuildInfo`); no exports, and a behavioral run would write real `dist-electron/` output. Substitute (done, s6): source-text contract `scripts/build-electron.test.mjs` asserting exactly 3 builds, entryPoints/outfiles/formats, server esm+`createRequire` banner with no electron external, main/preload cjs with `external: ["electron"]`, node22/no-sourcemap/info common options, and `writeBuildInfo(process.cwd())` once and last (script never executed) |
| `scripts/convert-to-sha1.mjs` | T1 | `scripts/convert-to-sha1.test.mjs` |
| `scripts/copy-build-hash.mjs` | T3→contract | `scripts/copy-build-hash.test.mjs` (s6, behavioral in a temp cwd): identical copy creating `release/`, stale-target overwrite, missing-source failure with no target, stdout message. Spawned with `cwd` set to a temp dir containing a prepared `dist-electron/build-info.json` |
| `scripts/install-app.mjs` | T3 | Windows-only: finds the NSIS `*Setup*.exe` in `release/` and launches it (mutates the host). Substitute: manual `npm run package` + install |
| `scripts/make-icon.cjs` | T3 | Drives external tools (Edge headless / ImageMagick candidates) to render `build/icon.png`. Substitute: manual `npm run icon` |
| `scripts/payload-hash.mjs` | T1 | `scripts/payload-hash.test.mjs` |
| `scripts/visual-capture.cjs` | T3 | Electron `BrowserWindow` screenshot driver. Substitute: it *is* the substitute — run via `npm run visual:check` |
| `scripts/visual-check.mjs` | T3 | Spawns dev server + Electron, asserts layout metrics. Substitute: manual `npm run visual:check` |
| `vite.config.ts` | T3 | Build/dev config (React plugin, port 4311 strict, `/api` proxy to 4310, `dist/client` outDir). Consumed by Vite itself; substitute: `npm run build` (also run by CI `release.yml`) exercises it. No unit test |

Note: `scripts/release-workflow.test.mjs` is one of the 66 enumerated test files but covers `.github/workflows/release.yml` (source text), not a production module above.

## Rules for new tests (all subtasks s3–s7)

- Colocate as `*.test.ts` (or `*.test.mjs` under `scripts/`) next to the module; `node:test` via `tsx`, no new dependencies (no testing-library, no c8).
- **`package.json` test enumeration is owned by the final integration subtask (s7) only.** Earlier subtasks create their test files but must not edit `package.json`; s7 adds every new file to the explicit list on line 22 or they silently never run.
- Tests must set `RELAY_DATA_DIR` to a fresh temp dir and must never touch real `data/`. Server tests dynamic-import modules *after* setting the env var (existing pattern in `server/store*.test.ts`).
- Match repo style: no semicolons, double quotes, 2-space indent, extensionless relative imports, no code comments.
- Windows: the one existing skip (`store.test.ts` owner-only mode) stays a skip on Windows; do not add platform flakiness.

## Exact new test files to create

Outcome (s7): 15 of the 19 planned files were created by s3–s6 and enumerated by s7 (items 1–7, 10–12, 17–19 as renamed below, plus the s5 `DocsButton`/`ConfirmDialog` files — see inventory). Items 8, 9, 13, 14, 15, and 16 were not created; each remains an open item recorded in the inventory tables above, not silently dropped.

### s3 — server HTTP API and shared-contract tests

1. `server/index.test.ts` — Tier 3 substitute for `server/index.ts`: subprocess smoke test. Pick a free port (listen on port 0 with a net server, read the assigned port, close, reuse — the server's own log prints the configured `PORT`, so `PORT=0` does not reveal the bound port), spawn `node --import tsx server/index.ts` with `RELAY_DATA_DIR=<temp>`, `HOST=127.0.0.1`, poll `GET /api/state` until 200, assert the `AppState` shape, assert the `{ error }` JSON envelope on a bad request (e.g. `GET /api/fs` for a nonexistent path → 404), assert `GET /api/events` responds `text/event-stream`. Kill the child in `after()`. No task creation (no project selected in a fresh data dir).
2. `shared/telegram.test.ts` — `isTelegramToken` edge cases beyond the 4 existing assertions: `null`/`undefined`/non-string runtime values, surrounding whitespace trimmed, fewer than 5 digits, fewer than 30 suffix chars, boundary exactly 5 digits / 30 chars accepted, suffix charset `[A-Za-z0-9_-]` (reject spaces/dots/slashes), `-`/`_` in suffix accepted.
3. `shared/window-controls.test.ts` — `WINDOW_CONTROL_CHANNELS`: exact string values for all five keys, keys exactly `{minimize, toggleMaximize, close, isMaximized, maximizedChanged}`, all values unique.
4. `shared/types.test.ts` — runtime surface only: `MAX_ATTACHMENTS === 10`, `MAX_ATTACHMENT_BYTES === 10 * 1024 * 1024`, `MAX_TOTAL_ATTACHMENT_BYTES === 20 * 1024 * 1024`, `PREVIEWABLE_IMAGE_MIMES` exact list, `isPreviewableImage` (known mime, `;charset=...` parameters stripped, case/whitespace normalized, unknown mime, `null`/`undefined`/non-string).

### s4 — client API and pure lib tests

5. `src/api.test.ts` — stub `globalThis.fetch` (save/restore). Cover: JSON body + `content-type: application/json` header merge with caller headers; `ok` → parsed JSON; `!ok` with `{error}` → throws that message; `!ok` with non-JSON body → `Request failed (<status>)`; representative wrappers asserting method/path/body (`createTask`, `updateTask`, `deleteTask`, `retryTask` defaults `{startNow:false, worktree:"new", continueSessions:false}`, `testTelegram` trims token and sends `undefined` for blank, `terminalResize` POSTs `{cols, rows}`, `removeProject`/`listDirectories` encode `path`); `taskTranscript` returns the blob on ok and throws the envelope/`Request failed (status)` on `!ok`; `findTask` null state/id and miss → `null`, hit → task.
6. `src/lib/models.test.ts` — `modelKey(null) === ""`, round-trip `modelKey`↔`parseModelKey`, model id containing `|` preserved, `parseModelKey("")`/`"provider|"`/`"|id"` → `null`, `findModel` hit/miss/null-choice, `variantsFor` fallback `[]`, `effortOptions` (includes current → unchanged, empty current → unchanged, absent current → appended copy).
7. `src/lib/download.test.ts` — stub `document.createElement("a")`/`document.body.appendChild` and `URL.createObjectURL`/`revokeObjectURL`. Assert: string input becomes a `text/plain;charset=utf-8` Blob (capture the blob passed to `createObjectURL`), Blob input passed through unchanged, `link.download === filename`, `click()` called, and `remove()` + `revokeObjectURL` happen even when `click()` throws (`finally`).
8. `src/lib/hooks.test.ts` — **Not created (s4 excluded the hooks).** Planned T2c source-text contracts (read each hook source as text, following `src/styles-responsive.test.ts`): `useNow` uses `window.setInterval` with the `intervalMs` argument, returns cleanup `window.clearInterval`, dep array `[intervalMs]`, initial state `Date.now()`; `useRelayUpdates` reads `window.relayUpdates`, early-returns when absent, state starts `null`; `useRelayWindow` guards absent `window.relayWindow`, seeds `{maximized: false}`, calls `controls.isMaximized().then(...)`, returns `controls.onMaximizedChange(...)` cleanup from the effect. s4's rationale: effects/timers/Electron bridge require a DOM renderer this repo deliberately avoids, and no testing-library dependency was added. Hooks remain Tier 2c open items.
9. `src/theme.test.ts` — **Not created by s4; still open.** Planned pure surface: `themeVars` returns the `--md-sys-color-*` keys for light and dark, is deterministic for the same input (and cached — same reference on repeat call), light ≠ dark for scheme-varying roles; `SOURCE_COLORS` non-empty with `#rrggbb` values; `DEFAULT_THEME.source` is a member of `SOURCE_COLORS`; `applyTheme` with the default preferences returns `"light"` when `document` is undefined (Node test env). Do not test `ThemeProvider` (T3).

### s5 — SSR component tests

10. `src/components/StatusLamp.test.ts` — each tone renders `lamp--<tone>`, `pulse` adds `lamp--pulse`, no label → no `role`/`aria-label`, with label → `role="img"` and `aria-label`.
11. `src/components/Switch.test.ts` — checked → `is-on` + `aria-checked="true"`, unchecked → neither; label text rendered; description rendered only when provided; `disabled` → button disabled + row `is-disabled`.
12. `src/components/Icon.test.ts` — iterate all 52 `IconName` values (hardcode the expected name list so a missing `paths` entry fails): each renders an `<svg>` with `viewBox="0 0 24 24"`, `aria-hidden="true"`, and non-empty inner markup; default size 16 (`width`/`height`), custom size respected.
13. `src/components/MessageContent.test.ts` — **Not created; still open (outside s5's owned files).** Planned: `text` part renders its copy; `plan` part renders steps/goal and the unparsed-raw fallback when `plan` is `null`; `project` part renders brief (and raw fallback); `verify` part renders Passed/Failed/Report chip + tone class for `passed` true/false/null (and raw fallback); empty `parts` renders empty.
14. `src/components/InquiryCard.test.ts` — **Not created; still open (outside s5's owned files).** Planned initial SSR render only (fixed `now` prop): a string field renders with its label, a field hidden by an unmet `when` condition is absent, a boolean field renders its default state. Interactions (`onAnswer`) are out of scope for SSR.
15. `src/components/AttachmentInput.test.ts` — **Not created; still open (outside s5's owned files).** Planned helper only: `toAttachmentInput` projects `{name, mime, data}` and drops `key`/`size`. Do not render the component (FileReader/refs/drag-drop are T3).
16. `src/components/TerminalPanel.test.ts` — **Created after s7** as a source-text contract (enumerated in `package.json`): asserts the panel has no separate resize handle, the 2px top border exposes a resize hit area that resizes and double-click resets height, and the terminal header stays 32px tall. The planned `clampTerminalHeight` helper test remains open because the component imports xterm and CSS, which the Node test runner does not load. Generated xterm terminal, SSE, localStorage, and resize behavior remain T3.
Additional s5 files actually created: `src/components/DocsButton.test.ts` (dedicated DocsButton SSR cases) and `src/components/ConfirmDialog.test.ts` (closed state only; open state is Tier 3 via the `Sheet` portal).

### s6 — electron and scripts contract tests

17. `electron/preload-contract.test.ts` — **Created under this name (s6).** Source-text parity across `shared/window-controls.ts`, `electron/preload.ts`, `electron/main.ts` (read all three as text; do not import `electron`): preload sends on `minimize`/`toggleMaximize`/`close`, invokes `isMaximized`, subscribes and unsubscribes on `maximizedChanged`, and coerces maximized with `=== true`; main registers `ipcMain.on` for minimize/toggleMaximize/close, `ipcMain.handle` for isMaximized, and sends `maximizedChanged` to the renderer; every channel referenced in preload/main exists in `WINDOW_CONTROL_CHANNELS`. Also asserts `UPDATE_CHANNELS` parity the same way between preload (`exposeInMainWorld("relayUpdates", ...)`) and main (`ipcMain.on` check/download/install requests, `handle` none expected — verified against actual registrations; the `sendToRenderer` indirection is legitimate, not drift).
18. `scripts/build-electron.test.mjs` — source-text contract for `scripts/build-electron.mjs`: three builds with entryPoints `server/index.ts` → `dist-electron/server.mjs` (esm), `electron/main.ts` → `dist-electron/main.cjs` (cjs, `external: ["electron"]`), `electron/preload.ts` → `dist-electron/preload.cjs` (cjs, `external: ["electron"]`), the `createRequire` banner on the server bundle, and the `writeBuildInfo(process.cwd())` call.
19. `scripts/copy-build-hash.test.mjs` — behavioral: create a temp dir with `dist-electron/build-info.json`, run `node <abs path to scripts/copy-build-hash.mjs>` with `cwd` = temp dir, assert `release/build-hash.json` exists with identical contents.

### s7 — integration (not a test file)

20. s7 (done): added every created test file (15 files from s3–s6) to the explicit `package.json` test enumeration (66 total, grouped server/shared/src/electron/scripts, each exactly once; `build`/`package` scripts unchanged so the Makefile is the single gate), added a Makefile `test` target and made `make build`/`make package` run `npm test` before `npm run build`/`npm run package` (tab-indented recipes), dropped the phantom `install` from `.PHONY` (no recipe invented) and corrected the README `make install` claim, and ran the full verification (typecheck, full `npm test`, `npm run build`, `make -n build`, real `make build` if `make` exists). Remaining open coverage items are recorded in the inventory tables and below. CI (`release.yml`) runs typecheck + Windows package via `npm run build`, not `make`, and is unchanged.

## Open items

- **Deferred coverage (not created by s3–s6):** `src/lib/hooks.test.ts` Tier 2c contracts for `useNow`/`useRelayUpdates`/`useRelayWindow`, `src/theme.test.ts` pure surface, and the s5 Tier 2 items `MessageContent`/`InquiryCard` initial render/`toAttachmentInput`/`clampTerminalHeight`. Each is recorded as Open in the inventory tables with its original plan; none is claimed covered.
- **`make` verification:** done by s7: `make` is present on this Windows host (GNU Make 4.4.1 at `C:\ProgramData\chocolatey\bin\make.exe`); `make -n build` prints `npm test` then `npm run build` (tab-indented recipes; `make -n package` likewise prints `npm test` then `npm run package`), and a real `make build` passed end-to-end (full suite first, then the compile). No OPEN blocker is recorded because the real run succeeded; had `make` been unavailable, this line would instead carry an explicit OPEN blocker with the equivalent `npm test && npm run build` pass as fallback evidence.
- Orphaned `.manual__startup-hint` CSS remains in `src/styles.css` after the ManualSheet helper-text removal (noted by s1) — harmless dead style, not a coverage item; s5 may note it while touching components.
- Built-in coverage numbers are not gateable (see experiment above); if a future Node LTS makes `--experimental-test-coverage` trustworthy under tsx, revisit — do not add a coverage dependency preemptively.
