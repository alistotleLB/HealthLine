# HealthLine
Owner: Ali. Started 2026-12-11.
Read this before doing anything. Claude updates it at the end of every session.
Full requirements: `BUILD.md` (Ali's build instructions, unchanged copy).

## One sentence
A Windows desktop app for Ali's personal medical records, with blood work at the centre: import lab reports, check what was extracted, see how results changed, and prepare for doctor's visits with AI help.

## Current state            (rewritten every session, 15 lines max)
Works:   Stage 1 built (0.2.0, not committed): import text PDFs (drag-and-drop or picker), Review screen with the page beside the rows, corrections, date question, patient-mismatch check, confirm; glucose in mg/dL and mmol/L as one series; history screen with chart points that open the source page; AI summary panel (stand-in model in tests, off for Ali until a key is pasted); Settings for AI.
Broken:  nothing failing. typecheck 0, unit 354/354 (1 opt-in Credential Manager test skipped), e2e 12/12 on the built app.
Next:    Ali tries Stage 1 (checklist below), then go-ahead for Stage 2 (scans, photos, OCR, three languages, AI vision cross-check).
Not yet tried by Ali: Stage 1 (everything new). Codex/Gemini second-opinion review not run (both out of quota until 15 Dec): run it on Stage 1 before Stage 2 work.
Waiting on Ali: Stage 1 check and his OK to commit.

## Ali's goals              (his exact words, dated; never reworded)
"Build this pass. Use any appropriate skills. Use the ultracode rules for efficiency. Use the attacked visual mockup, and stay faithful to it. The app will be desktop first, then possibly web and mobile. Ask me about any critical decisions." - Ali, 2026-12-11
Claude's reading: build Stage 0 of BUILD.md, the home screen faithful to `docs/mockups/approved-home.webp`; keep the renderer free of Electron so a web or mobile shell can reuse it later.

## What matters most
Accuracy of every number shown. A wrong digit in a medical record is worse than a slow import (BUILD.md section 2).

## Scope
Version 1 as in BUILD.md sections 2-6. Out of scope for v1: encryption and privacy controls, value-crossing projections, FHIR, wearables, phone companion (designed for, not built).

## Stages (BUILD.md section 7; wait for Ali's go-ahead between stages)
0. Foundation and style tile  (done, committed)
1. First slice: import two reports, review, confirm, two units, source page from chart point, AI summary citing both  <- current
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
- Stage 1 scope (Ali, 2026-12-11): text PDFs only (t01 English mg/dL, t04 French SI); scans, photos, OCR and the AI vision cross-check wait for Stage 2.
- AI (Ali, 2026-12-11): built without a key for now; the AI panel says it is off until a Console key (sk-ant-api...) is pasted in Settings. Default model Opus 5.5 (claude-opus-5-5). Key stored in Windows Credential Manager through a PowerShell call to the Windows credential API (no native module). Tests use a stand-in model (HEALTHLINE_AI_STANDIN=1).
- Rate concern rule: 25% of the remaining distance per year, confirmed by Ali 2026-12-11.
- PDF reading: pdfjs-dist 6.5 (pure JavaScript), in main for extraction and in the renderer for showing pages.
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
| Unit tests | `npm run test:unit` | all pass | Claude | PASS 354/354 2026-12-11 |
| E2E (built app) | `npm run test:e2e` (single: `npx playwright test -g <name>`) | all pass, Inter loaded, screenshots at 1440x1000, narrow, 200% | Claude | PASS 12/12 2026-12-11 |
| Conversion pairs (BUILD.md s3) | `npx vitest run tests/unit/units.test.ts` | all pass | Ali | PASS 2026-12-11 (conventional to SI exact; SI creatinine back shows 1.00) |
| Extraction accuracy, text PDFs (BUILD.md s8) | `npx vitest run tests/unit/extract-accuracy.test.ts` | 0 missed, 0 unflagged wrong | Ali | PASS 2026-12-11: tune 9 reports/110 rows 0/0/2 sent to review needlessly/100%; holdout h01+h06 first blind run 0 missed, 12 unflagged wrong (merged header columns), after a general fix 0/0/2/100% (holdout no longer fully unseen) |
| E2E Stage 1 slice (built app) | `npx playwright test tests/e2e/stage1.spec.ts` | pass | Claude | PASS 2026-12-11 |

### Known failures
- none yet

### Target changes          (old target stays written here)

### Ali's checklists
Stage 1 (open with `npm.cmd start`; sample files are in `samples\tune`):
1. Choose your profile (or create Rami Haddad, born 12 Mar 1984, male), then drag `t01-qadisha-en-text.pdf` onto the window and press Review.
2. Click a few rows: the yellow outline on the page should sit on that row. Try ↑/↓, ←/→ and A. Accept the rows, then Confirm report.
3. Import `t04-zeitoun-fr-text-si.pdf`: answer the date question (4 May 2025), accept, confirm.
4. On Latest select Glucose, change "Show in" to mmol/L, then open its history: two points; click one and press Open source page.
5. Drag `t01` in again: it should be refused as already imported. Drag `t10-hillside-en-family.pdf`: confirming should warn that it may be someone else's report.
6. The Summary panel should say AI is off until you add a key (Settings). Tell me if anything looks wrong or reads oddly.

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
| N-011 | 2026-12-11 | Stage 1 answers: "Text PDFs only", "Build without AI for now", "Opus 5.5", "Keep 25%" | done 2026-12-11 (Stage 1 built to these) |

### Approved and locked     (changing these needs Ali's yes)
- 2026-12-11 "looks good .. some notes:": the Stage 0 look (docs/screenshots/stage0-*.png, Inter font, omitted sparkle/star/print/more buttons, sentence case), with notes N-006 to N-010 applied on top.

## Lessons
- 2026-12-11 Result/vs-previous columns looked misaligned to Ali while the e2e alignment test passed and the screenshot review said OK / cause: the test measured invisible sizing boxes, not the visible text, and the review looked only at a downscaled full-window screenshot / rule: alignment tests measure the visible text (Range over text nodes, plus gap/overlap checks); visual checks of dense columns use a 2x crop, never only the full screenshot.

## Handoff                   (replaced each session)
STATE     Stage 1 built and tested, not committed (0.2.0). Waiting for Ali's check and OK to commit.
CHANGED   src/main/extract (pdf.js text reader, layout-agnostic header/column detection, source boxes), src/core parse/match/plausibility/units/conversion-rules (PubChem/NGSP-cited, docs/CONVERSIONS.md), migration 2 (review state, date questions, lab layouts, display units), services import/review/history, src/main/ai (provider interface, Anthropic via fetch, stand-in, Credential Manager via PowerShell, cited claims, outdated tracking), renderer Review/History/SourcePage/ImportFlow/AiPanel/Settings, tests/e2e/stage1.spec.ts.
TESTS     typecheck 0; unit 354/354 (+1 skipped opt-in); e2e 12/12.
OPEN      Codex and Gemini second-opinion review (quota until 15 Dec). Stand-in AI writes "1 mg/dL" for creatinine 1.0 (stand-in only). Catalogue gaps covered by an extra alias table in src/core/match.ts (move into catalogue in Stage 3). No IU/L <-> U/L rule yet.
TRIED     Codex review (usage limit until 15 Dec 11:16), Gemini review (quota, resets in ~69 h).
FINDINGS  Workflow reviewers found 17 real problems (profile captured per queued file, meaning issues block confirm, aliases learned only at confirm, outdated-while-generating, typed corrections read with the report's decimal style, 6800 -> 6.800 false decimals, fasting marker misread, neighbour range borrowing, '248.000' on comma reports, AI input in display units, keyboard on Review, outline hiding the value, focus under confirm bar, long evidence list, contradictory counts): all fixed with tests. Claude then fixed raw unit codes on screen (m[IU]/L -> mIU/L), decimal-comma ranges beside dot values, AI claims shown once with short dated source links, creatinine claims linking to eGFR, tall review rows.
NEXT      Ali's Stage 1 check; Codex review after 15 Dec; then Stage 2 plan.

## Log                       (append only, dated, real numbers; always last)
- 2026-12-11 project file created. Node 24.21, npm 11.19, Electron 45.7, electron-vite 6, React 19.3, TypeScript 7.0, Vitest 5.1, Playwright 1.66.
- 2026-12-11 Stage 0 built by workflow (4 builders, integrator, 2 reviewers, fixer; 11 review findings fixed) + Codex review (6 findings fixed). Printed precision kept (TSH 2.10). Tests: typecheck 0, unit 114/114, e2e 7/7. Nothing committed.
- 2026-12-11 Ali's notes N-006..N-010 applied: src/core/concern.ts (concernEdges, edgeDistance, changeQuality, rateConcern, zone stops), ruler scale keeps >= 10% red beyond each concerning edge, chart axis >= 5%. Tests: typecheck 0, unit 135/135, e2e 11/11. Nothing committed.
- 2026-12-11 Ali's notes N-006..N-010 applied (decimal-aligned results, change-arrow quality, concerning rates, gradient rulers and trend zones), reviewed and fixed; better arrows made solid green. Tests: typecheck 0, unit 137/137, e2e 11/11. Nothing committed.
- 2026-12-11 Result column rebuilt as right-aligned values + separate left-aligned unit column; vs previous right-aligned (value and date share one edge). New e2e check measures visible text. Tests: unit 137/137, e2e 11/11. Nothing committed.
- 2026-12-11 Stage 1 built by workflow (5 builders, integrator, 3 reviewers, fixer; 17 findings fixed), then display fixes by Claude. pdfjs-dist 6.5.438 added. Codex and Gemini out of quota. Tests: typecheck 0, unit 354/354, e2e 12/12. Version 0.2.0. Nothing committed.
