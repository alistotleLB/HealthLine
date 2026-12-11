# HealthLine
Owner: Ali. Started 2026-12-11.
Read this before doing anything. Claude updates it at the end of every session.
Full requirements: `BUILD.md` (Ali's build instructions, unchanged copy).

## One sentence
A Windows desktop app for Ali's personal medical records, with blood work at the centre: import lab reports, check what was extracted, see how results changed, and prepare for doctor's visits with AI help.

## Current state            (rewritten every session, 15 lines max)
Works:   Stage 2 built (0.3.0, not committed): batch import of text PDFs, scanned PDFs, mixed PDFs and photos (JPG, PNG, HEIC) with per-file/per-page progress, failed pages kept and retried alone, interrupted batches resumed; photos straightened (rotation, tilt, perspective, lighting) and read offline by PaddleOCR PP-OCRv5 (onnxruntime-web, no native module; tesseract.js fallback and for Arabic script); one table reader for PDF text, OCR and AI vision (src/main/extract/page.ts); unread printed lines outlined on Review and answered before confirming; scans with no table found open with their lines to add; AI vision cross-check (stand-in in tests; name/birth date/phone blanked); duplicates asked, never merged; amended reports supersede with "what changed"; Review with page switcher, straightened page images, both readings where they differ; manual entry "Copy a paper report" (N-013).
Broken:  nothing failing. typecheck 0, unit 538 passed (15 opt-in skipped: real-AI and Credential Manager), e2e 17/17 on the built app.
Limits:  OCR alone does not understand new table layouts: on never-seen scans/photos some rows are missed (holdout table below); the unread-lines step makes them visible but Ali must add them. The AI vision reading (needs Ali's key) is the planned fix; it has never run against the real API. Arabic out of scope (N-015).
Next:    Ali tries Stage 2 (checklist below), decides on the header's new "Add by hand" button (locked look) and commits. Then Codex+Gemini review of Stage 1+2 (after 15 Dec), then Stage 3.
Waiting on Ali: Stage 2 check; "Add by hand" header button; an Anthropic API key when ready.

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
- Stage 2 (Ali, 2026-12-11, N-012): when the AI vision reading is unavailable (no key, offline, failure), scans import with the OCR reading alone, each row marked "read once"; clear rows may still be accepted in bulk (rows with meaning issues still need one-by-one review). Page images sent for the AI check have patient name, birth date and phone lines blanked first (best effort). No CSV import in v1; manual entry stays in Stage 2.
- Stage 2 page-reading format (Claude, 2026-12-11): every reader (PDF text, OCR, AI vision) produces PageReading text items with boxes (src/main/extract/page.ts); one table reader readReport for all. Why: one set of layout rules, readings comparable row by row.
- Images decoded and straightened in pure JS/WASM in the main process (jpeg-js, pngjs, libheif-js), not a hidden window (Claude, 2026-12-11). Why: no native module, and unit tests run OCR on the real samples.
- OCR engine: PaddleOCR PP-OCRv5 mobile via onnxruntime-web (Ali, N-016/N-017), tesseract.js kept as fallback and for Arabic script. Models and sources in resources/ocr-models/README.md.
- Missed rows made visible (Ali, N-014): printed lines with a number not read into a row are outlined and must be added or dismissed before confirming.
- AI-first for scans and photos (Ali, N-018, after a real-API test 2026-12-11): the AI vision model reads the results table (rows mode, src/main/ai/vision-rows.ts); OCR runs silently for name/birth-date blanking, exact highlights and a loose digit/unit check; results without flags are added automatically, flagged or "?"-labelled rows wait; every result links to its page. Text PDFs keep the exact PDF text reader. Real-AI test: 0 missed / 0 wrong on 12 of 13 scan/photo samples, 2 runs identical; h11 failed from sideways straightening and over-blanking; $2.39, ~25 s/page on Opus 5.5.
- Manual entry is direction C "Copy a paper report"; hand-entered results never replace the latest lab report on Latest (Ali, N-013).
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
| E2E Stage 2 (built app) | `npx playwright test tests/e2e/stage2.spec.ts` | pass | Claude | PASS 5/5 2026-12-11 |
| Extraction accuracy, scans and photos, OCR alone (BUILD.md s8) | tune: `npx vitest run tests/unit/extract-accuracy.test.ts`; holdout: set `HEALTHLINE_ACCURACY=holdout` | 0 missed, 0 unflagged wrong on unseen layouts | Ali | Tune PASS 0/0 (189 rows, 93.1%; scan 88.9%, photo 79.2%; en 94.7, fr 88.9, ar 89.7). Holdout FAIL on misses, see table below |

### Stage 2 accuracy, OCR alone (no AI key; PaddleOCR PP-OCRv5 mobile), 2026-12-11
Four numbers per BUILD.md s8. Holdout layouts were measured blind in rounds; each round's layouts were then used to fix the reader in general ways, so only the first run on a layout is blind.
| Set | Rows | Missed | Unflagged wrong | Correct sent to review | Accuracy |
|---|---|---|---|---|---|
| Tune, all (text/scan/photo) | 189 | 0 | 0 | 15 | 93.1% (100 / 88.9 / 79.2) |
| Holdout blind run 1, h02-h05 h07 h08 scans/photos (tesseract) | 59 | 40 | 0 | 1 | scan 0%, photo 3.6% |
| Holdout blind run 2, h09 h10 (after fixes on run 1) | 34 | 28 | 0 | 0 | 5.9% |
| Holdout blind run 3, h11 h12 (after fixes on run 2) | 33 | 33 (no table found) | 0 | 0 | 0% |
| Holdout now, en | 55 | 0 (11 offered as unread lines) | 0 | 9 | 61.8% |
| Holdout now, fr | 64 | 22 (all h11, poor photo; Review shows "no results table" with the page) | 0 | 9 | 59.4% |
| Holdout now, ar (out of scope) | 39 | 15 | 0 | 3 | 17.9% |
| Holdout now, text PDFs | 32 | 0 | 0 | 2 | 100% |
Engine test (N-016/N-017, 21 non-Arabic samples): tesseract tune 83.8% / holdout 77.9%; PaddleOCR 93.8% / 83.7%, both 0 missed 0 unflagged; dual engines, number re-read, word split, server models measured and left off (switches in docs/ARCHITECTURE.md).

### Known failures
- OCR alone misses rows on unfamiliar layouts (table above). Not silent: unread lines and "no results table" are shown on Review. Planned fix: AI vision reading with Ali's key.
- The real Anthropic image request has never been tried (stand-in only).

### Target changes          (old target stays written here)

### Ali's checklists
Stage 2 (open with `npm.cmd start`; samples in `samples\tune` and `samples\holdout`):
1. Import reports, choose `t03-qadisha-en-scan-si.pdf`, `t08-zeitoun-fr-photo.png`, `t11-qadisha-en-mixed.pdf` and `t12-hillside-en-photo-heic.heic` together: each file should show its own progress ("Reading page 1 of 2") and then a result.
2. Review the t08 photo: the page shown is the straightened photo, and the yellow outline sits on the value you select. Rows marked "Read once" can be accepted with "Accept all clear rows"; rows marked in red need one by one.
3. Import `samples\holdout\h12-northgate-en-scan-panels.pdf`: HealthLine can't find its table, so the page opens with orange dashed outlines on the lines it didn't read. Add two as results (type the value and unit), dismiss the rest, and confirm.
4. Import `t07a-qadisha-en-original.pdf`, confirm it, then `t07b-qadisha-en-amended.pdf`: Review should list what changed, and after confirming only the amended values show on Latest. Import t07b again: it should be refused.
5. Import `t09a` and `t09b` (same glucose, same day, different times): both are kept; if asked, choose Keep both.
6. Press "Add by hand" in the header, add the Lipids panel, type a few values from any paper report (try 1180 for LDL to see the check), save, and look at Latest's "Added by hand since this report" list. Tell me if the "Add by hand" button may stay in the header (it changes the approved header).
7. Close the app halfway through a big import and reopen it: the unfinished files should offer Retry.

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
| N-012 | 2026-12-11 | Stage 2 answers: scans without the AI check: "Import, allow bulk accept"; page images: "Blank out name and birth date"; "ignore csv import .. i wont be using it"; then "Keep manual entry" | open (Stage 2 plan) |
| N-013 | 2026-12-11 | Manual entry: "C · Copy a paper report"; a hand-entered result becomes the latest report: "No, keep the last lab report" | open (building) |
| N-014 | 2026-12-11 | OCR-only scans miss rows on unseen layouts: "Make misses visible" (mark unread printed lines on the page; add or dismiss each before confirming; one more round of general reader fixes measured on two more never-seen layouts) | open (building) |
| N-015 | 2026-12-11 | "Forget about arabic scans, I will not be using arabic reports." | done 2026-12-11 (Arabic dropped from accuracy targets and new samples; existing Arabic reading kept as is) |
| N-016 | 2026-12-11 | OCR engine: "lets test 4" (PaddleOCR models in the app via onnxruntime-web); after the test, make PaddleOCR the main engine: "yes .. is there a way to improve paddleocr?"; "can you test the different approaches?1, 2 and 3 and 4" | done 2026-12-11 (PaddleOCR PP-OCRv5 mobile is the default; four approaches measured, see N-017) |
| N-017 | 2026-12-11 | After the four-approach test: "let's go with B" (PaddleOCR alone; word splitting, number re-read, dual engines and server models stay off, switchable) | done 2026-12-11 |
| N-018 | 2026-12-11 | "Ideally, once I upload a lab report, I want a zero friction process, everything should be automatically added to the app." / "It looks like OCR is useless for my use case. Im thinking of sticking strictly to AI" / after the real-AI test: AI-first "Yes, build it"; "Commit Stage 2, then a fresh session" | open (next session: AI-first reading + automatic adding) |
| N-019 | 2026-12-11 | Questions on catalogue breadth, spellings/units, date and lab name; answers recorded in Handoff OPEN (unknown tests kept as their own series, ~300-test catalogue, editable/merged lab names) | open (Stage 3 candidates) |

### Approved and locked     (changing these needs Ali's yes)
- 2026-12-11 "looks good .. some notes:": the Stage 0 look (docs/screenshots/stage0-*.png, Inter font, omitted sparkle/star/print/more buttons, sentence case), with notes N-006 to N-010 applied on top.

## Lessons
- 2026-12-11 Result/vs-previous columns looked misaligned to Ali while the e2e alignment test passed and the screenshot review said OK / cause: the test measured invisible sizing boxes, not the visible text, and the review looked only at a downscaled full-window screenshot / rule: alignment tests measure the visible text (Range over text nodes, plus gap/overlap checks); visual checks of dense columns use a 2x crop, never only the full screenshot.

## Handoff                   (replaced each session)
STATE     Stage 2 committed (0.3.0, Ali's yes 2026-12-11); Ali has not yet tried the Stage 2 checklist. Stage 1 committed (b016865).
CHANGED   Shared page-reading format (extract/page.ts) and readReport; scan.ts/paddle.ts/ocr.ts/image/* (decode, straighten, PaddleOCR PP-OCRv5 via onnxruntime-web, tesseract fallback); unread.ts + services/unread.ts; ai/vision.ts, extract/compare.ts, services/aicheck.ts; services/duplicates.ts, amend.ts, batch.ts, pages.ts, manual.ts; migrations 3-8; Review screen (pages, image view, both readings, not-read list), ImportFlow progress/retry, ManualEntryScreen, Latest "added by hand"; electron-builder.yml (tessdata, ocr-models, WASM unpacked); docs/ARCHITECTURE.md; samples t12-t15, h07-h12.
TESTS     typecheck 0; unit 531/531 (+1 opt-in skipped); e2e 17/17 on the built app; tune accuracy 0 missed / 0 unflagged wrong.
OPEN      Catalogue 107 tests; unknown tests can only be mapped to an existing one (keep as own series, grow to ~300: Stage 3); lab name not editable on Review, spelling variants count as different labs; AI reading ~25 s/page (try a faster model with its own accuracy test). OCR alone misses rows on new layouts (accuracy table); real Anthropic vision call untested; header "Add by hand" button needs Ali's yes (locked header); packaged installer not built (Stage 7), a --dir package loaded the models; @napi-rs adds 37 MB unpacked (not from Stage 2); h11 French photo unreadable.
FINDINGS  Workflow: 3 reviewers, 15 findings fixed (redaction gaps, retry, amend discard, AI check states, reading choice). Late review: 8 fixed (unread finder dropping lines with words like "sex", manual "It's right" carrying over, unread rows without unit, AI duplicating added rows, retry loop on no-table scans, no tesseract fallback, dual-reader issues wiped, no AI reading on no-table scans).
NEXT      Fresh session: AI-first reading + automatic adding (N-018): fix sideways straightening (h11) and over-blanking first; loose OCR check; never auto-add "?" rows; measure with HEALTHLINE_REAL_AI=1 (opt-in, ~$2-3); then Ali's check. Later: Codex + Gemini review of Stage 1+2 after 15 Dec; then Stage 3 (test matching and unit conversion across the catalogue). Suggest a fresh session for Stage 3.

## Log                       (append only, dated, real numbers; always last)
- 2026-12-11 project file created. Node 24.21, npm 11.19, Electron 45.7, electron-vite 6, React 19.3, TypeScript 7.0, Vitest 5.1, Playwright 1.66.
- 2026-12-11 Stage 0 built by workflow (4 builders, integrator, 2 reviewers, fixer; 11 review findings fixed) + Codex review (6 findings fixed). Printed precision kept (TSH 2.10). Tests: typecheck 0, unit 114/114, e2e 7/7. Nothing committed.
- 2026-12-11 Ali's notes N-006..N-010 applied: src/core/concern.ts (concernEdges, edgeDistance, changeQuality, rateConcern, zone stops), ruler scale keeps >= 10% red beyond each concerning edge, chart axis >= 5%. Tests: typecheck 0, unit 135/135, e2e 11/11. Nothing committed.
- 2026-12-11 Ali's notes N-006..N-010 applied (decimal-aligned results, change-arrow quality, concerning rates, gradient rulers and trend zones), reviewed and fixed; better arrows made solid green. Tests: typecheck 0, unit 137/137, e2e 11/11. Nothing committed.
- 2026-12-11 Result column rebuilt as right-aligned values + separate left-aligned unit column; vs previous right-aligned (value and date share one edge). New e2e check measures visible text. Tests: unit 137/137, e2e 11/11. Nothing committed.
- 2026-12-11 Stage 1 built by workflow (5 builders, integrator, 3 reviewers, fixer; 17 findings fixed), then display fixes by Claude. pdfjs-dist 6.5.438 added. Codex and Gemini out of quota. Tests: typecheck 0, unit 354/354, e2e 12/12. Version 0.2.0. Nothing committed.
- 2026-12-11 Stage 2 built by workflow (6 builders, integrator, 3 reviewers, fixer; 15 findings fixed), then by helpers: OCR reader generalised twice, unread lines (N-014), manual entry C (N-013), PaddleOCR engine test and switch (N-016/N-017), late review (8 findings fixed). Blind holdout runs: 40/59, 28/34, 33/33 rows missed by OCR alone, 0 unflagged wrong each time. Arabic dropped (N-015). Tests: typecheck 0, unit 531/531, e2e 17/17. Version 0.3.0. Nothing committed.
- 2026-12-11 Real-AI measurement (opt-in, key from Credential Manager): AI rows mode on 13 non-Arabic scan/photo samples x2: tune 118 readings 0 missed 0 wrong; holdout without h11 130 readings 0/0; h11 failed (sideways + over-blanking). OCR check on faked misreads: strict caught 182/246 digits, 0 false alarms; loose 244/246, 12/248 false alarms. 55 calls, $2.39. Ali chose AI-first + auto-add (N-018) and to commit Stage 2.
