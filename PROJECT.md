# HealthLine
Owner: Ali. Started 2026-12-11.
Read this before doing anything. Claude updates it at the end of every session.
Full requirements: `BUILD.md` (Ali's build instructions, unchanged copy).

## One sentence
A Windows desktop app for Ali's personal medical records, with blood work at the centre: import lab reports, check what was extracted, see how results changed, and prepare for doctor's visits with AI help.

## Current state            (rewritten every session, 15 lines max)
Works:   Stage 0 built and look approved; Ali's notes N-006..N-010 applied (aligned results, coloured change arrows, concerning rates, gradient rulers with red edges on every row, zoned trend chart).
Broken:  nothing failing. 135/135 unit, 11/11 e2e on the built app.
Next:    Ali checks N-006..N-010 in docs/screenshots/stage0-*.png (and the 25% rate rule), then Stage 1 plan.
Not yet tried by Ali: everything.
Waiting on Ali: approval of the style tile screenshots (after Stage 0).

## Ali's goals              (his exact words, dated; never reworded)
"Build this pass. Use any appropriate skills. Use the ultracode rules for efficiency. Use the attacked visual mockup, and stay faithful to it. The app will be desktop first, then possibly web and mobile. Ask me about any critical decisions." - Ali, 2026-12-11
Claude's reading: build Stage 0 of BUILD.md, the home screen faithful to `docs/mockups/approved-home.webp`; keep the renderer free of Electron so a web or mobile shell can reuse it later.

## What matters most
Accuracy of every number shown. A wrong digit in a medical record is worse than a slow import (BUILD.md section 2).

## Scope
Version 1 as in BUILD.md sections 2-6. Out of scope for v1: encryption and privacy controls, value-crossing projections, FHIR, wearables, phone companion (designed for, not built).

## Stages (BUILD.md section 7; wait for Ali's go-ahead between stages)
0. Foundation and style tile  <- current
1. First slice: import two reports, review, confirm, two units, source page from chart point, AI summary citing both
2. Full import: batches, scans, photos, three languages, duplicates, amended reports, full review screen
3. Test matching and unit conversion across the catalogue
4. History views, report comparison, calculations
5. Remaining AI features
6. Timeline, document library, doctor-visit PDF, reminders
7. Backup and restore, Windows installer, portable version

## Design direction
Mockup look with section 5 rules. Approved mockup: `docs/mockups/approved-home.webp`.
Recorded as asked by BUILD.md, now amended by Ali: railway timetable · ink and signal yellow · ~~Barlow Semi Condensed over Barlow~~ Inter (closest to the mockup) · full-width results table with a side column · range ruler in every row · selecting a row updates the side column instantly.
- From the mockup: dark ink header with a yellow current-nav block and a yellow Import button; light grey page; white panels with gentle rounding and soft shadow; a coloured line icon per test; "In range" / "▲ High" / "▼ Low" pill badges; a side-column trend chart; a lavender "AI Summary" box; the "position in range" bar exactly as drawn (grey track, green range band, red zone from the range edge to an out-of-range value, open circle for today's value; amended by N-009/N-010: green mid-range fading through amber to solid red beyond every concerning edge, on every row, white tick at each edge).
- Kept from section 5: yellow = selected/current/main action; red always paired with a word and an arrow; tabular right-aligned figures with smaller muted units; per-test ruler scale with 10% padding; open ranges run to the track edge; bounded values (<0.01) drawn as a bracket, never a point; ruler has an accessible name in words; numbers change instantly with no animation; keyboard focus outline, 4.5:1 contrast, 32 px targets, no clipping at 200% text scaling.

## Decisions and why
- Electron + TypeScript + React (BUILD.md). Renderer talks only to `window.healthline` (src/shared/api.ts). Why: a web or mobile shell can supply the same API later.
- SQLite via Electron's built-in `node:sqlite`, not better-sqlite3. Why: this PC has no C++ build tools, so better-sqlite3 cannot compile; the built-in module needs no native build and keeps the installer simple. All storage sits behind one data layer (src/main/db) so encryption can be added later.
- Calculations live in `src/core` as pure functions with unit tests. Why: BUILD.md rule that the model never does arithmetic.
- Font: Inter (OFL, bundled WOFF2) instead of Barlow. Why: Ali chose the mockup's look, and the mockup uses a regular-width sans, not a condensed one. Guess; Ali can overrule at the style tile.
- Ruler drawn like the mockup, without a previous-value marker. Why: Ali, "keep the position in range just like the mockup". Previous value stays in its own column.
- AI: Anthropic Claude by default (Ali will paste an Anthropic API key; stored in Windows Credential Manager). Model choice behind one interface.
- App name HealthLine (Ali, 2026-12-11).
- Colour meaning widened by Ali (N-007/N-008/N-010): red = outside or moving toward/near a concerning range edge; green = inside / moving away from the edges. Red is still never the only signal (arrow, word or accessible text).
- Concerning edges: both edges of a closed range; only the upper edge of "< x"; only the lower edge of "> x" (src/core/concern.ts).
- Rate concern rule (N-008), Claude's guess for Ali to confirm: a rate is red only with a real trend (>= 4 results over >= 12 months), an exact current value and a yearly change of at least 10% of the range width (5% of the edge for one-sided ranges, so lab noise is not flagged), when it heads toward a concerning edge by at least 25% of the distance still left per year, or moves further out when already outside. The reason is plain words ("Falling quickly toward the lower limit..."), never a date or projection (BUILD.md). A lower edge of 0 in a closed range ("0 - 5") is not concerning. On the demo this marks 4 of 12 rates (Ferritin, LDL, HDL, ALT).

## How to build and run
Build: `npm run build`
Run:   `npm.cmd start` (builds, then opens the app); `npm run dev` for development
Test:  `npm test` (typecheck, unit tests, then end-to-end tests against the built app)

## Machine and tool quirks  (add the moment a trap is found)
- No Visual Studio C++ tools on this PC: native npm modules (better-sqlite3) fail to build -> use Electron's built-in `node:sqlite`.
- npm here blocks install scripts until approved (`npm install-scripts approve <pkg>`).
- PowerShell execution policy blocks npx.ps1/npm.ps1 for Ali -> give him `npm.cmd start`, never `npx`.
- Windows PowerShell 5.1: `Set-Content -Encoding utf8NoBOM` does not exist -> use `[IO.File]::WriteAllText`.

## Ground rules
Never: use real medical records during development (synthetic only); commit or publish without asking; use system dialogs (app's own dialogs only, native file pickers excepted).
Storage: app data in Electron userData; tests use HEALTHLINE_DATA_DIR pointing at `.test-data/`.

## Tests and targets         (targets set before the work; change only under Target changes)
| Test | How to run | Target | Set by | Status |
|------|------------|--------|--------|--------|
| Typecheck | `npm run typecheck` | 0 errors | Claude | PASS 2026-12-11 |
| Unit tests (core, store, latest view, chart) | `npm run test:unit` | all pass | Claude | PASS 135/135 2026-12-11 |
| E2E style tile (built app) | `npm run test:e2e` (single: `npx playwright test -g <name>`) | all pass, Inter loaded, screenshots at 1440x1000, narrow, 200% | Claude | PASS 11/11 2026-12-11 |
| Conversion pairs (BUILD.md s3) | unit tests | all pass | Ali | Stage 3 |

### Known failures
- none yet

### Target changes          (old target stays written here)

### Ali's checklists

## Ali's notes               (every request/feedback, word for word)
| Id | Date | Ali's words | Status |
|----|------|-------------|--------|
| N-001 | 2026-12-11 | "Use the attacked visual mockup, and stay faithful to it." | open |
| N-002 | 2026-12-11 | "The app will be desktop first, then possibly web and mobile." | open (renderer kept platform-free) |
| N-003 | 2026-12-11 | "Follow the mockup wih section 5 rules .. but make sure to keep the position in range just like the mockup." | open |
| N-004 | 2026-12-11 | "As for AI, I'll paste a caude code API key." | open (needs an Anthropic API key, sk-ant-api...) |
| N-005 | 2026-12-11 | "Call the app HealthLine," | done 2026-12-11 |
| N-006 | 2026-12-11 | "make sure everything in the "result" column is well alighned." | done 2026-12-11 (values aligned on the decimal point, units in one column; same in vs previous) |
| N-007 | 2026-12-11 | "Change column color the arrows based on whether the change is good or bad (its bad/red if it comes closer to the edges of the range, it's good/green if it goes further from the edges of the range." | done 2026-12-11 (arrow only: green better, red worse, ink neutral; filled arrow = worse, outlined = better/neutral so it is not colour alone; tooltip and screen-reader words) |
| N-008 | 2026-12-11 | "For the rate per year column, highlight in red any concerning rates." | done 2026-12-11 (guessed rule, see Decisions: red with ▲/▼ and the reason as tooltip) |
| N-009 | 2026-12-11 | "In the position in range column, the transition from green to red should be gradual." | done 2026-12-11 (green -> amber -> red over the last 20% of the range next to each concerning edge) |
| N-010 | 2026-12-11 | "The red/concerning edges should be visible on all rows, even if the entry is not flagged as high. The same with the Trend line graph. I should be able to easily visualise how close I am to the concerning values." | done 2026-12-11 (red beyond every concerning edge on every ruler, at least 10% of the track; trend chart has the same zones and dashed edge lines) |

### Approved and locked     (changing these needs Ali's yes)
- 2026-12-11 "looks good .. some notes:": the Stage 0 look (docs/screenshots/stage0-*.png, Inter font, omitted sparkle/star/print/more buttons, sentence case), with notes N-006 to N-010 applied on top.

## Lessons
- 2026-12-11 Result/vs-previous columns looked misaligned to Ali while the e2e alignment test passed and the screenshot review said OK / cause: the test measured invisible sizing boxes, not the visible text, and the review looked only at a downscaled full-window screenshot / rule: alignment tests measure the visible text (Range over text nodes, plus gap/overlap checks); visual checks of dense columns use a 2x crop, never only the full screenshot.

## Handoff                   (replaced each session)
STATE     Stage 0 done, waiting for Ali's approval of the look.
CHANGED   core calc (trend, eGFR 2021, ranges, ruler, chart), data layer + migrations + triggers keeping reported text immutable, catalogue (LOINC unverified until Stage 3), demo profile, samples (tools/samples, 13 tune / 6 holdout), renderer (Latest, empty state, history placeholder, style tile at #/style-tile), Playwright e2e.
TESTS     typecheck 0 errors; unit 114/114; e2e 7/7.
OPEN      UI choices awaiting Ali: no sparkle/star/print/more buttons (nothing behind them yet), sentence-case labels, eGFR shows 'None given' as lab range (it has no lab range; mockup showed '> 60'), trend axis 0-500.
TRIED     better-sqlite3 (no C++ build tools)
FINDINGS  node:sqlite works inside Electron 45 (SQLite 3.54.1). Codex review found 6 real issues (cross-profile result, superseded re-confirm, blank correction -> Infinity eGFR, ambiguous '1,200' ranges, mixed assay methods in trends, bounded points on trend line): all fixed with tests.
NEXT      Ali's look approval, then Stage 1 plan.

## Log                       (append only, dated, real numbers; always last)
- 2026-12-11 project file created. Node 24.21, npm 11.19, Electron 45.7, electron-vite 6, React 19.3, TypeScript 7.0, Vitest 5.1, Playwright 1.66.
- 2026-12-11 Stage 0 built by workflow (4 builders, integrator, 2 reviewers, fixer; 11 review findings fixed) + Codex review (6 findings fixed). Printed precision kept (TSH 2.10). Tests: typecheck 0, unit 114/114, e2e 7/7. Nothing committed.
- 2026-12-11 Ali's notes N-006..N-010 applied: src/core/concern.ts (concernEdges, edgeDistance, changeQuality, rateConcern, zone stops), ruler scale keeps >= 10% red beyond each concerning edge, chart axis >= 5%. Tests: typecheck 0, unit 135/135, e2e 11/11. Nothing committed.
- 2026-12-11 Ali's notes N-006..N-010 applied (decimal-aligned results, change-arrow quality, concerning rates, gradient rulers and trend zones), reviewed and fixed; better arrows made solid green. Tests: typecheck 0, unit 137/137, e2e 11/11. Nothing committed.
- 2026-12-11 Result column rebuilt as right-aligned values + separate left-aligned unit column; vs previous right-aligned (value and date share one edge). New e2e check measures visible text. Tests: unit 137/137, e2e 11/11. Nothing committed.
