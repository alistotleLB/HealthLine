# HealthLine
Owner: Ali. Started 2026-12-11.
Read this before doing anything. Claude updates it at the end of every session.
Full requirements: `BUILD.md` (Ali's build instructions, unchanged copy).

## One sentence
A Windows desktop app for Ali's personal medical records, with blood work at the centre: import lab reports, check what was extracted, see how results changed, and prepare for doctor's visits with AI help.

## Current state            (rewritten every session, 15 lines max)
Works:   1.2.0 RELEASED 2026-12-14 (https://github.com/alistotleLB/HealthLine/releases/tag/v1.2.0): Ask my records answers "how much did it change?" with HealthLine's own figures (change from previous and from first comparable result); "can't answer" replies may name report dates; advice questions get "HealthLine can describe your results, but this is a question for your doctor."; the number guard checks a change's direction and kind (% or amount) for every AI feature.
Update feed checked for 1.2.0: releases/latest/download/latest.yml says 1.2.0 and its sha512 matches the installer; the download button link serves the 1.2.0 installer (182.6 MB).
Broken:  nothing failing: typecheck 0, unit 966 (39 opt-in skipped), e2e 47 passed (2 opt-in skipped) on 1.2.0 (2026-12-14, before release).
Real AI on 1.2.0 (before the last % fix): 33 sentences, 32 kept and right; the 1 wrongly dropped now passes in a unit test built the same way.
Not checked: an installed older copy offering 1.2.0 and Restart to update (Ali's checklist); the 1.1.1 fixes by a person; restore on a real second computer; installers not code-signed (SmartScreen warns).
Committed (1d3353a), not released: 1.3.0 profiles (Ali N-031): welcome step (name, date of birth, sex) while no profile exists, then the tour; "New profile…" in the profile menu; demo profile test-only (HEALTHLINE_DEMO=1), an old untouched demo deleted at start-up.
Committed 2026-12-14 (acc16a0), folded into 1.3.0 (one update, Ali), not released: fixes from Claude's checklist run: HEIC photos import (libheif `.js` path), Latest reloads after leaving Review, Alt+Left/Alt+Right back/forward, printed birth date shown right. Tests: typecheck 0, unit 983 (39 skipped), e2e 50 passed (2 skipped).
Still broken: Windows' Apps list keeps the old version after an update (cause not traced); h12 not added at once with the real AI (units called "hard to read").
Next:    Ali checks 1.3.0 (Handoff checklists, both parts), then commit and release. Then: A30 code signing if Ali wants to pay for it.
Waiting on Ali: older checklists run by Claude 2026-12-14 (results under Ali's checklists); still his: What's new after updating to 1.2.0, restore on a second computer, the AI-off-without-key items, the 1.3.0 checklist.

## Ali's goals              (his exact words, dated; never reworded)
"Build this pass. Use any appropriate skills. Use the ultracode rules for efficiency. Use the attacked visual mockup, and stay faithful to it. The app will be desktop first, then possibly web and mobile. Ask me about any critical decisions." - Ali, 2026-12-11
Claude's reading: build Stage 0 of BUILD.md, the home screen faithful to `docs/mockups/approved-home.webp`; keep the renderer free of Electron so a web or mobile shell can reuse it later.

## What matters most
Accuracy of every number shown. A wrong digit in a medical record is worse than a slow import (BUILD.md section 2).

## Scope
Version 1 as in BUILD.md sections 2-6. Out of scope for v1: encryption and privacy controls, value-crossing projections, FHIR, wearables, phone companion (designed for, not built).

## Stages (BUILD.md section 7; wait for Ali's go-ahead between stages)
0. Foundation and style tile  (done, committed)
1. First slice: import two reports, review, confirm, two units, source page from chart point, AI summary citing both  (done)
2. Full import: batches, scans, photos, three languages, duplicates, amended reports, full review screen  (done, committed 0.3.0-0.4.1)
3. Test matching and unit conversion across the catalogue  (done, committed 0.5.0)
4. History views, report comparison, calculations  (done, committed 0.6.0; Ali's checklist pending)
5. Remaining AI features
6. Timeline, document library, doctor-visit PDF, reminders
7. Backup and restore, Windows installer, portable version  (committed 0.14.0; Ali's checklist pending)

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

- Stage 3 (N-020): unknown tests become "own" tests (id own-<name>, category Other tests) rather than waiting rows. Why: Ali chose "Add it automatically"; nothing is lost, and joining later moves the results and teaches the lab's name.
- AI test suggestions only pre-select; the row still needs Accept, and the alias is learned only after Accept + Confirm. Glucose fasting/random and insulin are never decided by the AI or by a bare name. Why: N-020 "AI suggests, I confirm"; fasting state changes the meaning.
- The matcher asks rather than guesses when the report's section (urine, electrophoresis) or the printed unit doesn't fit the test, and offers near spellings without deciding. Why: the blind set showed 8 silent wrong matches, all of this kind.
- LOINC codes are shown only when checked against NLM Clinical Tables (loincVerified). Why: N-020 "Checked codes only".

- Codex runs on gpt-6.3-astra at medium for every job, through the Codex desktop app's bundled CLI (the older CLI refuses 6.3). Why: Ali, 2026-12-12, "use Astra 6.3 on medium".
- Joining an own test is per profile; the own test stays while another profile uses it. Why: Codex review: a join changed a family member's records.

- Stage 4 calculated values (N-021): HealthLine's own value and the lab's printed one are both kept; ours is a separate series `calc:<test>` marked "Calculated" with its formula. Inputs come only from confirmed results on the same report, used unrounded; nothing is calculated if a test appears twice on the report, units are missing, or the formula's limits fail (Friedewald refused above TG 400 mg/dL / 4.5 mmol/L; HOMA-IR refused when not fasting; eGFR adults only). Formulas and sources in docs/CALCULATIONS.md. Why: a calculation must never look like a lab result or hide a doubtful input.
- Corrected calcium uses Payne's original formula (calcium - albumin + 4.0, mg/dL and g/dL). Why: checked against the 1973 abstract on PubMed; the 0.8 version is a later variant.
- Change verdicts (N-021 "Use published typical values"): reference change value from EFLM within-person variation (CVI), with lab imprecision assumed at 0.5 x CVI (Fraser's desirable level), log-normal limits (Fokkema 2006), 95% two-sided. Tests without an EFLM value get no verdict. Verdicts use unrounded values in the test's own unit, so the display unit never changes them.
- Baseline = the earliest result that can be compared exactly. "Unusual" = a likely decimal slip (8 to 12 times, or 1/12 to 1/8 of, the median of at least 3 others) or an outlier (more than 3.5 robust SDs and at least 50% away). Why: catches typing slips without flagging real illness swings.
- A known change of method or specimen breaks the history line into segments; the rate uses only the last segment; Compare marks such rows "not comparable" instead of giving a change.
- Calculated series' display units live in their own table (calc_display_units, migration 10) because display_units points at the catalogue; personal targets in personal_targets.

- Number guard, Ask my records (Claude, 2026-12-12, after the real-API run): sentences citing results may use only numbers from the records, never from the person's question; a "can't answer" sentence (no evidence) may use only numbers the person typed. Why: the real model's correct "no reports from 2015" was thrown away, and the question's numbers let "Was my LDL 200?" through as a fact.
- Stage 5 plan (Claude, 2026-12-12; Ali: "Start Stage 5"). Why for each:
  - Review my history: HealthLine finds the patterns itself in `src/core/findings.ts` (pure, unit-tested): repeated out-of-range, sustained change (>= 4 exact results, Stage 4 trend), shift from your own baseline beyond the EFLM change limit even inside the range, and one unusual result. Each finding carries its result ids, count and months. The AI only words and orders them, using the wording for the finding's kind. Why: BUILD.md "the AI explains numbers the app has already calculated"; the evidence count can't be invented.
  - With AI off, findings still show in HealthLine's own plain sentences (guess: cheap to undo). Why: "the rest of the app works" without the model.
  - Questions for my doctor: saved, editable, ordered list per profile (new table); the AI only drafts from chosen findings when asked ("Suggest questions"); once edited a question is the person's text. Stage 6's visit PDF reads this list.
  - Ask my records: the model gets a compact snapshot of all confirmed results, calculated values and findings (no timeline until Stage 6) and answers in sentences that cite result ids; any exact-value table under an answer is built by HealthLine from the cited ids, never typed by the model. New guard for every AI text: a sentence whose numbers do not appear in the input is dropped. Why: "Accuracy of every number shown".
  - Explain this report keeps the Stage 1 panel; its input gains the Stage 4 change verdicts so "bigger than usual variation" is the app's call, not the model's. Done 2026-12-12 (summary input v3, prompt v3; summaries made before this keep their old wording until re-run).
  - Every AI output keeps date, model and exact input (existing ai_outputs) and is marked outdated when confirmed data changes (existing aiDataVersion).
  - No disease-risk calculators in Stage 5 (guess): BUILD.md allows them only from validated published calculators and lists none as a feature.
  - Screens (Ali N-023, chat direction A "Plain conversation", docs/mockups/ask-chat-a.png): Ask my records (`#/ask`) is a single-column chat; Before your visit (`#/visit`, mockup C parts 1-2) holds the findings and the questions list. Chat follow-ups send the ids of the conversation's last 3 answers; HealthLine adds those exchanges as "earlier" (guess: makes "and the year before?" work). Numbers from "earlier" are NOT allowed by the guard: only the records as they are now. Every cited result is in the answer's table so each chip has a row. The conversation lasts while the app is open (per profile); "New conversation" clears it and earlier questions stay listed. With AI off, "Add a question" on a finding adds HealthLine's own plain question.

- Documents (Claude, 2026-12-13, defaults while Ali's answers are open; each cheap to change):
  - Four kinds: Prescription, Imaging report, Visit note, Other. Why: BUILD.md names the first three; anything else is Other with its own title. Kinds are checked in code, not the schema, so more can be added without a migration.
  - Date and kind are chosen by the person when adding (the shelf a file is dropped on sets the kind; the title comes from the file name). No date guessed from the text. Why: a wrong guessed date would sit unnoticed on the timeline.
  - Search in this piece covers documents only (title, kind, from, note, file name, text read). The search across results, notes and timeline entries is the next piece, on the same `src/core/search.ts`.
  - A document is kept apart from lab reports (its own table), so the same file can be both.
  - Links go from a document to any timeline item (lab report, medicine, measurement, symptom, illness, doctor's note); the Link dialog lists items closest to the document's date first.

- Search across everything (Ali 2026-12-13, N-027 "Both"; details in docs/ARCHITECTURE.md):
  - Header: a box at 1600 px and wider, a magnifier button below that, because the header must stay one row at 1440 (it had ~45 px free; nav item padding went 14 -> 12 px). Ctrl+F opens Search from any screen except Add by hand. Why: Ali's "Both", without wrapping the approved header.
  - One page (`#/search/<words>`) with three groups (Lab results, Timeline, Documents), each row a timetable row: day first in bold capitals, kind in words with its icon, typed words marked in signal yellow. Fills in as you type. Why: recorded direction (railway timetable), same marks as Documents.
  - Only confirmed results; a lab name or a date alone lists lab reports, not every test on them; numbers match whole numbers only; a corrected value is found by its working value. Why: "Accuracy of every number shown".
  - No search index: every search reads the store, so deleting an item removes it from search at once (BUILD.md s6). Revisit if a large library gets slow.
  - Calculated series are not searched (guess: they are HealthLine's numbers, not records; cheap to add).

- Timeline in the AI input (Claude, 2026-12-13, 0.11.0; details in docs/ARCHITECTURE.md):
  - Only Ask my records gets the timeline for now. Why: BUILD.md "the timeline events it needs"; questions like "since starting this medication" need it, while Explain this report, Review and Questions are about results and the app's own findings. Cheap to extend later (medicine changes around a report).
  - Entries are cited by the Timeline's own entry keys, so a chip opens the very row. Lab-report entries are left out (their results are given by test). Documents go as title and kind only: not their text, not who they are from.
  - Checked in code, not only by the prompt (Codex review): a sentence may use only numbers from the results/entries it cites (plus today, age, report dates); a sentence citing or naming a medicine, supplement, symptom or illness is dropped if it uses cause words (lowered, improved, because...); a "can't answer" sentence must read as a refusal and give no instruction, else HealthLine's own sentence replaces it.
  - A timeline or document change marks only Ask answers outdated and moves only the Ask data version, so a summary being written meanwhile is not wrongly marked.
  - Settings now says Ask my records also sends the timeline to Anthropic.

- Retest reminders (Claude, 2026-12-13, 0.13.0, Ali N-024 + N-028 direction A; details in docs/ARCHITECTURE.md):
  - One reminder per test, "Every N months" (1-60) or "On a date". Due dates and states are worked out when read, never stored, so a new confirmed result moves a repeating reminder on and removing it moves it back. Why: "moves on by itself" without a background job.
  - A dated reminder is done once a confirmed result is collected after the later of the newest result known and the day it was set. Why: a result already in the records, or drawn the morning it was set, isn't the retest.
  - Due soon = within 30 days (the brief's number). Overdue is amber with a clock and words, never red; it sits under the test's name, never in the Lab flag column (N-028).
  - Set from the Latest side column ("Retest reminder", inline editor in place of the mockup's popover: same look, nothing to position at 200%); the "See reminders" list changes or removes any reminder, also tests not on the latest report. New reminder defaults to every 6 months (guess, as in the mockup). Calculated values get none (retest the lab test). No note field (not in mockup A); the demo's notes show in the list.
  - Reminders don't mark AI answers outdated and aren't sent to the AI (not health data the AI needs).

- Visit report (Claude, 2026-12-13, 0.12.0; details in docs/ARCHITECTURE.md):
  - The preview is the PDF itself (made by main with printToPDF, drawn with pdf.js), not an HTML imitation. Why: "preview and edit the selection first" (BUILD.md) is only honest if the page shown is the file saved.
  - The renderer sends only the range and ticked ids; main rebuilds every value from the store for preview and save. Why: values are never editable, only included or left out.
  - Default ticks: every key change, medicine change and question; the tests in a key change or outside the lab range (every test when none is). Changing the range resets the ticks for it, except questions. Guess, cheap to change.
  - "12 months" (default) = the same day a year ago to today; "Since last visit" = the newest doctor's note or visit-note document before today (off when there is none); "All" = the first result or medicine change.
  - A key change belongs to a range by its newest result, and prints its whole sentence (it can name earlier values), exactly as the checklist shows it. Why: the chosen mockup does the same ("126 to 38 over 29 months" in a 12-month report). Codex flagged it; kept.
  - At most 4 report dates per table; more go into "Earlier results" tables, newest first. Why: values with units must fit A4 portrait.
  - AI wording appears only when current and when all its numbers belong to that finding; AI lines and untouched AI-drafted questions carry a * with a note. Why: BUILD.md "Label every AI output as AI-generated".

- Release pieces (Claude, 2026-12-13, 0.15.0; Ali N-030; details in docs/ARCHITECTURE.md "Updates, About, What's new and the tour"):
  - Updates install only on "Restart to update" (silent NSIS install, then HealthLine opens again) or when HealthLine is closed with one downloaded (electron-updater default). Why: Ali's rule "Restart to update" in the app's own UI; closing anyway should not lose a downloaded update.
  - The header pill shows only when an update is ready (not while checking or downloading); below 1540 px wide it is a round yellow button, and nav items lose 4 px a side while it shows. Why: the header row has ~31 px spare at 1440 px with a scrollbar; the approved header must stay one row.
  - Data from before 0.15.0 (a profile, no recorded version) gets What's new for 0.15.0 only, never the tour. A tour closed early never comes back by itself. Why: Ali's rules (tour once on a fresh install, never after an update; never blocks).
  - Anything that opens its own dialog during the tour (a dropped file, an import, a message) ends the tour. Why: review found a modal inside the inert app would be stuck.
  - Codex mockups for this ran on gpt-6.2-sol at medium (Ali: "Use Sol 6.2 at medium."), through a scratchpad copy of ask-codex.ps1; the global script still uses Astra.
- Sol findings closed in 1.1.2 (Claude, 2026-12-14; Ali: "Fix them as 1.1.2"; details in docs/ARCHITECTURE.md):
  - Final privacy check (`stillPersonal`) applies the first pass's own rules to the new reading, not a separate shorter list, and runs even with no name or birth date known. International phone numbers ("+961 ...") are painted with or without a label. Why: one set of rules can't drift apart; a line the first OCR missed is caught.
  - Number guard: a number used as a change ("by 12", "increase of 12", "12 higher than", "+12") must be one of HealthLine's own changes (change, rate, delta, difference fields, or a change already in the app's wording). Counts after a verb ("rose 3 times") are not changes. Why: the model never does arithmetic; before, a month count of 12 let "up by 12" through.
- Ask my records gets HealthLine's own changes (Claude, 2026-12-14; Ali: "Build both as 1.2.0"; details in docs/ARCHITECTURE.md):
  - Every result row carries changeFromPrevious and changeFromFirst ({by, percent} only), from the same sums as the history screen, within one method/sample segment; none for bounded values. Percent rounded as the screens show it. Why: the real model rightly refused to subtract, so "how much has my LDL gone up?" got no number.
  - The number guard checks a change's direction and kind (% vs amount) for every AI feature, and only real change fields count (not a rate's months or the variation limits). An amount of a test measured in % may be written with %. Why: Opus review showed "rose by 88" for a fall of 88, and "fell by 70 ng/mL" for -70%, would pass.
  - "Can't answer" replies may name report dates (written as dates), never other numbers; advice refusals with action words become "HealthLine can describe your results, but this is a question for your doctor."; the prompt's own referral shape counts as a refusal, a claim before it does not. Why: real-API run lost a correct "before 18 Jun 2024".
- Profiles and onboarding, 1.3.0 (Ali N-031, 2026-12-14; details in docs/ARCHITECTURE.md "Profiles and the welcome step"):
  - Onboarding asks name, full date of birth and sex, nothing else. Why: Ali chose "Full date (Recommended)" and "None, keep it short"; the date of birth drives age-based ranges, eGFR and the "may not be yours" check on imports, sex the ranges and eGFR.
  - The welcome step shows on every start while there is no profile, before the tour; "Not now" never blocks. Why: a person whose old demo was removed has no profile and is asked again; Ali's rule that a tour never blocks.
  - The demo profile is no longer offered; tests and README screenshots get it with HEALTHLINE_DEMO=1 (scrubbed in the packaged app). Why: Ali: "disable the demo profile feature for users"; a user who opened the demo first had no way to make their own profile and imported into "Karim H.".
  - An old demo is deleted at start-up only while every row it holds is one a fresh demo has (rows deleted by the person don't count); anything added or edited keeps it, and a kept demo still shows "(demo)". Why: Ali chose "Remove it automatically"; Claude's guard so nobody's typed text is deleted (Opus review found count checks missed edits, doctor questions, targets, units).
  - Not built (not asked): editing or deleting a profile.
- One reader for numbers and ranges (Claude, 2026-12-13, audit A1/A21/A32; Ali: "Start step 1"):
  - Printed text keeps the report's own decimal style (decided per report). Typed text (Review corrections, hand entry, personal targets) uses `typed: true`: a point is always a decimal point, and a number that could be read two ways is asked about, never guessed ("1,200" when the style is unknown; "1.250" on a decimal-comma report). Why: the audit reproduced 0,125 saved as 125 when Review's own pre-filled "0.125" was read with the report's thousands rule.
  - A typed value equal to the value Review shows is "unchanged" (no correction stored). Why: pressing Enter on the pre-filled box is how Ali keeps a reading, and must never change it.
  - core/parse.ts parseRange is the one range reader (calc.ts parseRefRange and review.ts parseRangeText/parseTypedValue/ambiguousTyped are gone; typed text goes through readTypedNumber/readTypedRange/readTypedLimit). core/plausibility.ts is the one plausibility table (Review's recheck uses it; a unit it does not list gets a listed unit's bounds converted by the cited rules). core/review-rules.ts holds the one "row still needs checking" rule used by main and the Review screen's count. Why: three readers and two tables already disagreed ("above 40" previewed but refused on save).

## How to build and run
Build: `npm run build`
Run:   `npm.cmd start` (builds, then opens the app); `npm run dev` for development
Test:  `npm test` (typecheck, unit tests, then end-to-end tests against the built app)

## Machine and tool quirks  (add the moment a trap is found)
- No Visual Studio C++ tools on this PC: native npm modules (better-sqlite3) fail to build -> use Electron's built-in `node:sqlite`.
- npm here blocks install scripts until approved (`npm install-scripts approve <pkg>`).
- PowerShell execution policy blocks npx.ps1/npm.ps1 for Ali -> give him `npm.cmd start`, never `npx`.
- Windows PowerShell 5.1: `Set-Content -Encoding utf8NoBOM` does not exist -> use `[IO.File]::WriteAllText`.
- `gh release create --target` needs the full commit SHA (a short one gives HTTP 422 "target_commitish is invalid") -> `--target $(git rev-parse HEAD)`.
- Codex (Astra) usage limit hit twice on 2026-12-12 (mockups): the error says when it resets -> queue the mockup brief and run it after that time; the Stage 6 brief is kept in docs/mockups/stage6-brief.txt.

## Ground rules
Never: use real medical records during development (synthetic only); commit or publish without asking; use system dialogs (app's own dialogs only, native file pickers excepted).
Storage: app data in Electron userData; tests use HEALTHLINE_DATA_DIR pointing at `.test-data/`.

## Tests and targets         (targets set before the work; change only under Target changes)
| Test | How to run | Target | Set by | Status |
|------|------------|--------|--------|--------|
| Typecheck | `npm run typecheck` | 0 errors | Claude | PASS 2026-12-13 (0.13.0) |
| Unit tests | `npm run test:unit` | all pass | Claude | PASS 812 (37 opt-in skipped) 2026-12-13 (0.13.0) |
| E2E (built app) | `npm run test:e2e` (single: `npx playwright test -g <name>`) | all pass, Inter loaded, screenshots at 1440x1000, narrow, 200% | Claude | PASS 33/33 2026-12-13 (0.13.0) |
| Retest reminders (rules, states, migration 14, screens) | `npx vitest run tests/unit/reminders.test.ts`; screen: `npx playwright test tests/e2e/stage6-reminders.spec.ts` (after `npm run build`) | all pass; Overdue never in the Lab flag column; no sideways scroll at 900 px or 200% | Claude | PASS 16/16 and 1/1 2026-12-13 |
| Documents library (store, read, search, links, remove) | `npx vitest run tests/unit/documents.test.ts`; screen: `npx playwright test tests/e2e/stage6-documents.spec.ts` (after `npm run build`) | all pass; original byte-for-byte; photo read by OCR in the built app | Claude | PASS 14/14 and 2/2 2026-12-13 |
| Visit report (picking, data, printed page, save) | `npx vitest run tests/unit/visit.test.ts`; screen and PDF: `npx playwright test tests/e2e/stage6-visit-report.spec.ts` (after `npm run build`) | all pass; values and units as All results; flags from the reported unit; PDF text read back; Inter embedded | Claude | PASS 16/16 and 1/1 2026-12-13 |
| Search across everything | `npx vitest run tests/unit/search.test.ts`; screen: `npx playwright test tests/e2e/stage6-search.spec.ts` (after `npm run build`) | all pass; only confirmed results; whole numbers; header one row at 1440 | Claude | PASS 11/11 and 1/1 2026-12-13 |
| Conversion pairs (BUILD.md s3) | `npx vitest run tests/unit/units.test.ts` | all pass | Ali | PASS 2026-12-11 (conventional to SI exact; SI creatinine back shows 1.00) |
| Extraction accuracy, text PDFs (BUILD.md s8) | `npx vitest run tests/unit/extract-accuracy.test.ts` | 0 missed, 0 unflagged wrong | Ali | PASS 2026-12-11: tune 9 reports/110 rows 0/0/2 sent to review needlessly/100%; holdout h01+h06 first blind run 0 missed, 12 unflagged wrong (merged header columns), after a general fix 0/0/2/100% (holdout no longer fully unseen) |
| E2E Stage 1 slice (built app) | `npx playwright test tests/e2e/stage1.spec.ts` | pass | Claude | PASS 2026-12-11 |
| E2E Stage 3 (built app) | `npx playwright test tests/e2e/stage3.spec.ts` | pass | Claude | PASS 2026-12-12 |
| E2E Stage 4 (built app) | `npx playwright test tests/e2e/stage4-*.spec.ts` | pass | Claude | PASS 4/4 2026-12-12 |
| Calculations and verdicts | `npx vitest run tests/unit/derived.test.ts tests/unit/variation.test.ts tests/unit/stage4.test.ts` | all pass, worked examples from the cited papers | Claude | PASS 2026-12-12 |
| Test-name matching, blind set (311 names en/fr) | `npx vitest run tests/unit/match-blind.test.ts` | 0 wrong matches; >= 240 right | Claude | PASS 2026-12-12: first blind run 243 right / 8 wrong; after general fixes 248 / 0 (set no longer unseen) |
| Stage 5 findings, guard, AI services (stand-in) | `npx vitest run tests/unit/findings.test.ts tests/unit/stage5.test.ts` | all pass; made-up numbers and ids dropped | Claude | PASS 25/25 2026-12-12 (unit total 728, 29 skipped) |
| Stage 5 screens (chat, follow-up, chips, add to questions, visit page, AI off) | `npx playwright test tests/e2e/stage5.spec.ts` (after `npm run build`) | all pass on the built app, stand-in model | Claude | PASS 2/2 2026-12-12 (e2e total 25/25) |
| Stage 5 AI features, real API (opt-in, costs money) | `$env:HEALTHLINE_REAL_AI='1'; npx vitest run tests/unit/stage5-real.test.ts` (report in `.test-data/stage5-real/`) | every answer kept or refused correctly; no number dropped that was in the records | Claude | PASS 2026-12-12 after fix: 8 calls $0.43 + 1 re-run $0.04; 0 sentences dropped wrongly once the "2015" case was fixed ; 2026-12-14 (1.1.2, 7 Ask questions incl. 2 "by how much"): 10 calls $0.66, 0 sentences dropped by the number guard; 2 refusals replaced by HealthLine's own words (see Log) |
| E2E Stage 2 (built app) | `npx playwright test tests/e2e/stage2.spec.ts` | pass | Claude | PASS 6/6 2026-12-11 |
| AI-first import, real API (opt-in, costs money) | `$env:HEALTHLINE_REAL_AI='1'; npx vitest run tests/unit/ai-first-real.test.ts` (report in `.test-data/ai-first-measure/`) | 0 missed, 0 wrong added, no wrong collection date | Ali (N-018) | PASS 2026-12-12 (0.4.1): 13 samples, 121 rows, 0 missed, 0 wrong added, 53 added, 68 waiting (all right), 0 wrong dates, 4 asked (all truly ambiguous), $0.65 |
| Blanking of name/birth date | `npx vitest run tests/unit/vision-redaction.test.ts` | OCR of the image sent finds none; no result value painted | Ali (N-018) | PASS 2026-12-11 (h11 sideways and tilted included) |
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
- FIXED in 1.3.0: since 0.3.0, HEIC photos never imported in the built app. decode.ts does `import('libheif-js/wasm-bundle')`; Node's ESM import needs `wasm-bundle.js` (ERR_MODULE_NOT_FOUND without it, checked 2026-12-14); unit tests pass because vitest resolves it. No e2e test imports a HEIC.
- FIXED in 1.3.0: removing a result on Review left it on Latest until restart. Now every screen reloads when Review is left.
- FIXED in 1.3.0: no Alt+Left (Back) shortcut, though the 0.10.0 checklist promised one.
- FIXED in 1.3.0: t10 printed birth date showed "born 1 Jan 0" (the printed text was formatted as if ISO).
- After an update, Windows' Apps list keeps the old version ("HealthLine 1.0.0"). Found 2026-12-14. The 1.2.0 installer ran to its end (its uninstaller file is 1.2.0) but HKCU Uninstall DisplayVersion/EstimatedSize stayed 1.0.0; nothing in HKLM or VirtualStore. Next step: a test install of two throwaway versions under a test appId.
- OCR alone misses rows on unfamiliar layouts (table above). Not silent: unread lines and "no results table" are shown on Review. Planned fix: AI vision reading with Ali's key.
- With AI: t12 "Unknown lab" cause fixed in 0.5.0 (header band kept by straightening); not re-measured with the real AI yet.

### Target changes          (old target stays written here)
- 2026-12-12 AI-first real-API target: added "no wrong collection date" (Claude, 0.4.1, the AI now reads dates). Old: "0 missed, 0 wrong added".

### Ali's checklists
Run by Claude, 2026-12-14 (Ali: "Run my checklists"). Built app via Playwright, synthetic data, demo profile, stand-in AI except the real-AI items (7 real AI actions). Helpers: 4 Opus, medium. Raw logs and screenshots in .test-data/checklist/<latest|docs|import|ai|portable|heic>.
- 0.6.0 1-5, 0.8.0 1-5, 0.13.0 1-5: all PASS (16).
- 0.9.0 1-6, 0.10.0 1-6, 0.12.0 1-5: PASS except 0.10.0 3 FAIL (Alt+Left does nothing: the app has no such shortcut; confirmed in code) and 0.12.0 3 not checkable (demo "All" fits on one page, no page 2). 0.9.0 1 shows 5 shelves (Blood tests added on purpose in 0.14.0); 0.10.0 1 header one row at 1440 and wider, two tidy rows at 1100/900 (as decided).
- Stage 1 1-5, Stage 2 1-7, 0.14.0 1-4: PASS except Stage 1 5 FAIL (t10 "Is this report yours?" shows "born 1 Jan 0", the report prints 25/09/1987; cause not traced) and Stage 2 1 FAIL (HEIC photo: "This image could not be opened"; confirmed alone in the built app). Stage 1 6 NOT RUN (needs the real key removed). Stage 2 2 "Read once" marks not visible under the stand-in.
- 0.4.0 / 0.4.1 (real AI): t08 added at once, h11/h03 dates and lab names right, h03 asks 12 Jan vs 1 Dec, t15 waits whole. FAIL 0.4.0 2: a result removed on Review stays on Latest until restart (confirmed in code: backToLatest does not reload). MISS 0.4.1 1: h12 dated and named right but not added at once ("11 results, 2 to check"; the AI second look calls clear units "hard to read"). 0.4.0 5 NOT RUN (would remove the real key).
- 1.2.0 2-6: all PASS. Ferritin answer gives -88 ng/mL / 70% and -23 ng/mL / 38%; statin question gets the exact doctor sentence; delete report uses HealthLine's own dialog; "1,200" asks 1200 or 1.2; missing and future dates refused.
- Installer: installed copy went 1.0.0 -> 1.2.0 at 18:27 (app files 1.2.0; not started by Claude, likely Ali). FAIL: Windows' Apps list still says "HealthLine 1.0.0" (HKCU Uninstall DisplayVersion not rewritten by the update). Branded welcome page PASS; portable makes "HealthLine data" next to itself PASS; a second start opens no second copy PASS; uninstall NOT RUN (Ali's install).
0.14.0 Backup, installer, Documents (open with `npm.cmd start`, demo profile):
1. Settings (your name menu) -> Backup: press "Back up now", save to your Desktop -> "Backup saved and checked." with "Show in folder".
2. Add a test profile or a note, then "Restore from a backup…", choose that file -> HealthLine shows what's in it and asks first; after "Restore" it restarts and the added item is gone.
3. Under Automatic backups choose "Every day" -> "Last automatic backup" shows one saved in Documents\HealthLine backups.
4. Documents: the new "Blood tests" shelf is first. Drag a PDF report from `samples\tune` onto any shelf -> the date is filled in, with "Suggested from the document: … Check it."
5. Double-click `dist\HealthLine-Setup-0.14.0.exe` -> the dark HealthLine installer (Windows may warn first: "More info" -> "Run anyway"; it isn't signed). Install, open, then start HealthLine again -> the same window comes forward, no second copy. Uninstall from Windows Settings > Apps.
6. Copy `dist\HealthLine-Portable-0.14.0.exe` to a USB stick or a folder and run it -> a "HealthLine data" folder appears next to it.
7. Tell me if you're happy for me to commit 0.14.0.

0.13.0 Retest reminders (open with `npm.cmd start`, demo profile):
1. On Latest, look above the results table: an amber strip "1 test due: Ferritin due 5 Jan 2027" with "See reminders". (A demo profile made before 0.13.0 only has a Vitamin D reminder, due 28 Feb 2027, so no strip yet.)
2. Click the HbA1c row. In the right column, below the trend, press "Retest reminder · Not set" -> a box opens with "Every 6 months" and "Next due: 28 May 2027". Change 6 to 1 -> "Next due" changes to 28 Dec 2026 as you type. Press Save.
3. The row now reads "Every month · Due 28 Dec 2026", the strip names HbA1c too, and under "HbA1c" in the table it says "Retest due soon" with a clock. The Lab flag column still says "In range".
4. Press "See reminders" -> every reminder, due ones first. Press Change on HbA1c, choose "On a date", pick a date, Save. Then press Change again and "Remove reminder" -> it leaves the list, the strip and the table.
5. Press Escape while a reminder box is open -> it closes without saving.
6. Tell me if anything looks wrong (0.13.0 is already committed).

0.12.0 Visit report (open with `npm.cmd start`, demo profile):
1. Press "Ask my records", then "Before your visit" -> press the yellow "Prepare visit report" button at the top right.
2. The left side lists Key changes, Results, Medicine changes and Your questions with tick boxes; "12 months" is chosen; the right side shows the A4 page. Untick a test -> the page redraws without it a moment later.
3. Press "All" -> older reports go into an "Earlier results" table; use the arrows above the page to see page 2. Press "Since last visit" -> only your questions are left (nothing new since Dr Saliba on 3 Dec 2026).
4. Add a question on Before your visit first if the list is empty, then press "Save as PDF", choose a folder -> the screen says "Saved …"; "Show in folder" opens it. Open the PDF: values with units, the "Calculated" marks, the footer "Values as reported by the lab…" and "Page 1 of N".
5. Check a few numbers in the PDF against All results.
6. Tell me if you're happy for me to commit 0.12.0.

0.10.0 Search across everything (open with `npm.cmd start`, demo profile):
1. Look at the header: at full screen on a wide monitor there is a "Search everything" box left of your name; in a smaller window a magnifier button. The header should still be one row.
2. Type "vitamin d" in the box (or press the magnifier, or Ctrl+F, then type) -> the Search page fills in: Vitamin D, 25-OH with its three low results, the vitamin D3 supplement, two doctor's notes and two documents, with your words marked in yellow.
3. Click the Vitamin D result -> its history opens. Press Back (Alt+Left) -> the same list is still there.
4. Type "2000 IU" -> click "Dose changed" -> the Timeline opens with that row selected.
5. Type "2025" -> only that year's two lab reports in Lab results (not every test on them), plus that year's timeline entries and the flu vaccination record.
6. Type "gallbladder" -> the ultrasound, with "Page 1:" and the word marked; click it -> the document opens.
7. Tell me if anything looks wrong (0.10.0 is already committed).

0.9.0 Documents (open with `npm.cmd start`, demo profile):
1. Press "Documents" in the header -> four shelves (Prescriptions, Imaging reports, Visit notes, Other), each card with a small picture of its first page and the date in bold.
2. Click "Abdominal ultrasound" -> the page, its details and "Linked to: Heartburn (symptom)" open on the right.
3. Type "gallbladder" in the search box -> only the ultrasound stays, with the word marked in yellow.
4. Drag any PDF or photo from `samples\tune` onto the Visit notes shelf -> "Add a document" opens with Visit note already chosen; pick a date and press "Add document". After a moment the drawer says "Text read: you can search it."
5. Press "Link to timeline", choose an entry -> it shows under "Linked to"; on the Timeline that entry shows a paperclip link to the document, and the document has its own row and a mark in the Documents lane.
6. Press "Remove" -> HealthLine's own dialog; "Remove document" takes it away.
7. Tell me if you're happy for me to commit 0.9.0, and answer the three open questions (search across everything now or next; date suggested from the document or typed; more kinds).

0.8.0 Timeline (open with `npm.cmd start`, demo profile):
1. Press "Timeline" in the header -> the years across the top with lanes for medicines, lab reports, weight, and symptoms and illnesses; the list underneath starts at 3 Dec 2026, painted yellow, with a yellow line on that day in the lanes.
2. Click the "Flu" mark in the lanes -> the list jumps to 4 Jan 2026. Click the lanes, then press the Left and Right arrow keys -> the selection steps through the entries.
3. Press "Add entry", choose Medicine, type Atorvastatin, 10 mg, daily, started 3 Feb 2026, and press "Add medicine" -> a new bar appears. Open it with "View details", press "Change dose…", type 20 mg from 1 Dec 2026 -> the bar shows the step.
4. Press "See chart" on a weight row -> the weight chart and its values. Add one with "Add measurement".
5. Open Vitamin D's history (from Latest) and tick "Medicines" under the chart -> lines mark when vitamin D3 started and when the dose changed.
6. Tell me if you're happy for me to commit 0.8.0.

0.6.0 Stage 4 (open with `npm.cmd start`, demo profile or your own test reports):
1. On Latest, look at the rows marked "Calculated" (TG/HDL ratio, eGFR) -> each sits under its test, says "Calculated", and hovering shows the formula.
2. Select Ferritin -> the side column says "Bigger than usual day-to-day variation for Ferritin" and "Since your first result ... -88 ng/mL (-70%)".
3. Press "Compare" in the "Previous: 12 May 2026" chip -> the two reports sit side by side with the change for each test; rows that can't be compared say why.
4. Press "All results" in the header -> one sheet of every test, newest report first; type "chol" in search to narrow it; double-click a row (or select it and press Enter) to open its history.
5. Open Ferritin's history -> the Change column and verdicts show; press "Set target range", enter 50 to 150, press "Save target" -> a band appears on the chart.
6. Tell me if you're happy for me to commit 0.6.0.

0.4.1 AI reads report dates and lab names (open with `npm.cmd start`; your AI key must be set in Settings):
1. Import `samples\holdout\h12-northgate-en-scan-panels.pdf`. It should no longer ask for a date: results are added at once, dated 20 Nov 2026, from "Northgate Example Clinical Laboratory".
2. Import `samples\holdout\h11-glycines-fr-photo-cumul.png`: no date question; dated 14 Nov 2026, lab "Laboratoire Les Glycines (fictif)".
3. Import `samples\tune\t08-zeitoun-fr-photo.png`: the lab name on Latest and Review reads normally (no jumbled capitals).
4. Import `samples\holdout\h03-pins-fr-scan.pdf`: it asks for the collection date because "12/01/2025" can mean 12 Jan or 1 Dec. Choose 12 January 2025. (0.4.0 quietly used the report date, 13 Jan, here.)
5. Tell me if you're happy for me to commit 0.4.1.

0.4.0 AI-first import (open with `npm.cmd start`; your AI key must be set in Settings):
1. Import `samples\tune\t08-zeitoun-fr-photo.png`. The import window should say "Added: 7 results" (or "Added: N results, M to check") and Latest should show them at once, marked "Added automatically on …".
2. Press Review on that report: added rows carry a green "Added" mark. Select one and press Remove, confirm in the HealthLine dialog, and check it is gone from Latest.
3. Import `samples\holdout\h11-glycines-fr-photo-cumul.png` (the sideways photo): the page on Review should be upright. HealthLine will ask for the collection date (answer 14 Nov 2026), then "Add checked rows" adds them.
4. Import `samples\tune\t15-qadisha-en-photo-amended.jpg`: as an amended report it should wait whole, its clear rows already ticked.
5. Remove the key in Settings and import `samples\holdout\h12-northgate-en-scan-panels.pdf`: the Stage 2 behaviour (orange outlines on unread lines) should come back.
6. Tell me if you're happy for me to commit 0.4.0.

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
| N-018 | 2026-12-11 | "Ideally, once I upload a lab report, I want a zero friction process, everything should be automatically added to the app." / "It looks like OCR is useless for my use case. Im thinking of sticking strictly to AI" / after the real-AI test: AI-first "Yes, build it"; "Commit Stage 2, then a fresh session" | done 0.4.0, Ali checked 2026-12-12 |
| N-019 | 2026-12-11 | Questions on catalogue breadth, spellings/units, date and lab name; answers recorded in Handoff OPEN (unknown tests kept as their own series, ~300-test catalogue, editable/merged lab names) | done 0.5.0 (see N-020) |
| N-021 | 2026-12-12 | Stage 4 answers: lab prints a calculated value (eGFR 88) and HealthLine's own gives 91: "Both 88 and 91"; change verdicts without the lab's own imprecision: "Use published typical values" | done 0.6.0 (not yet checked by Ali) |
| N-022 | 2026-12-12 | Stage 4 mockups: All results "A · Cumulative sheet"; Compare two reports "C · Side by side reports" (docs/mockups/all-results-direction-a.png, compare-direction-c.png) | done 0.6.0 (not yet checked by Ali) |
| N-023 | 2026-12-12 | Stage 5 mockups (A ledger / B ask first / C visit briefing): "Ask my records should be a simpler chat-like interface." Then, where findings and doctor questions go: "Own page (Recommended)" (a separate "Before your visit" page like mockup C parts 1-2; Ask my records is only the chat); chat mockups: "Build A" | done 0.7.0 (not yet checked by Ali) |
| N-024 | 2026-12-12 | Stage 6 answers: reminders "Inside the app only"; medicines "Structured (Recommended)"; typed measurements "Yes, own charts (Recommended)"; real-API run of Stage 5 prompts "Yes, run it" | medicines and measurements done 0.8.0 (not checked by Ali); reminders open |
| N-025 | 2026-12-12 | Timeline mockups (A departures board / B lanes / C chart with events): "Lets build B" | done 0.8.0 (not yet checked by Ali) |
| N-026 | 2026-12-13 | Documents mockups (A list with reader / B shelves / C search first): "lets  go with design B" (other questions on search, adding and kinds not answered; safe defaults used, see Decisions) | built 0.9.0 (not yet checked by Ali) |
| N-027 | 2026-12-13 | Where search lives: "Both (Recommended)" (a box in the header on every screen, opening a Search page that fills in as you type, with Ctrl+F) | done 0.10.0, committed (not yet checked by Ali; below 1600 px wide the header shows a magnifier button instead of the box) |
| N-028 | 2026-12-13 | Visit report mockups: "A · Checklist beside page"; reminders mockups: "A · Strip on Latest"; "Commit 0.11.0" | committed 0.11.0; visit report A built 0.12.0 (not yet checked by Ali); reminders A built 0.13.0, "Overdue" kept out of the lab-flag column (not yet checked by Ali) |
| N-029 | 2026-12-13 | "ignore codex for now"; Documents questions: date "Suggest a date", kinds "add blood tests"; "Fix the problems, and start stage 7" | 0.14.0: date suggested from the document, Blood tests shelf, 4 known problems fixed, Stage 7 built (backup and restore, installer, portable); not yet checked by Ali |
| N-030 | 2026-12-13 | GitHub repo "alistotleLB/HealthLine"; mockups "Use Sol 6.2 at medium."; About "C · Header status"; tour "A · Spotlight (Recommended)" | built 0.15.0 (not yet checked by Ali) |
| N-031 | 2026-12-14 | "Ok .. disable the demo profile feature for users. Allow people to create multiple profiles. And when onboarding, have the user enter their name, and their year of birth. Are there any other questions that are useful to include in the onboarding process?" Then: birth date "Full date (Recommended)"; extras "None, keep it short (Recommended)"; old demos "Remove it automatically"; design "Reuse current look (Recommended)" | committed 1.3.0 (1d3353a), not yet checked by Ali |
| N-020 | 2026-12-12 | Stage 3 answers: unknown test "Add it automatically (Recommended)"; unsure match "AI suggests, I confirm (Recommended)"; lab names "Edit in place + auto-merge (Recommended)"; LOINC "Checked codes only (Recommended)" | done 2026-12-12 (0.5.0; Ali: "Checklist passed, commit") |

### Approved and locked     (changing these needs Ali's yes)
- 2026-12-11 "looks good .. some notes:": the Stage 0 look (docs/screenshots/stage0-*.png, Inter font, omitted sparkle/star/print/more buttons, sentence case), with notes N-006 to N-010 applied on top.

## Lessons
- 2026-12-11 Result/vs-previous columns looked misaligned to Ali while the e2e alignment test passed and the screenshot review said OK / cause: the test measured invisible sizing boxes, not the visible text, and the review looked only at a downscaled full-window screenshot / rule: alignment tests measure the visible text (Range over text nodes, plus gap/overlap checks); visual checks of dense columns use a 2x crop, never only the full screenshot.

- 2026-12-12 Adding "Compare" as its own button and a long "Calculated, <formula>" caption pushed the Latest table wider and wrapped the masthead, while all tests passed / cause: tests check content, not width / rule: after adding any word to the Latest table or masthead, look at the 1440 screenshot for a cramped Lab flag column or wrapped chips.

## Handoff                   (replaced each session)
STATE     1.3.0 committed (1d3353a), not pushed or released.
CHANGED   db/store.ts (deleteProfile, profileContents), db/demo.ts (removeUntouchedDemo, isUntouchedDemo), db/demo-documents.ts (DEMO_DOCUMENT_NAMES), ipc.ts (demo IPC only with HEALTHLINE_DEMO=1, start-up removal), intro.ts + types.ts (welcome flag), renderer App.tsx / Header.tsx / ImportFlow.tsx (NewProfileDialog modes) / Placeholders.tsx (no demo link); tests: unit demo-removal.test.ts (new), intro.test.ts; e2e profiles.spec.ts (new), helpers.ts (HEALTHLINE_DEMO=1, openDemo via API, firstScreen), release/stage0/stage6/readme-shots/stage7 specs; CHANGELOG 1.3.0, README (install step 4, FAQ), ARCHITECTURE.md, version 1.3.0.
TESTS     typecheck 0, unit 983 (39 skipped), e2e 49 passed (2 skipped). New screenshots: docs/screenshots/profiles-welcome-1440.png, profiles-menu-1440.png.
NOTE      `npm.cmd start` and the installed app now delete an untouched demo profile at start. Older checklists that say "demo profile" need HEALTHLINE_DEMO=1 (dev only).
CHECKLIST for Ali (npm.cmd start, or the installed 1.3.0): 1. With no profile: "Welcome to HealthLine" asks name, date of birth and sex; Create profile -> the tour follows. 2. Profile menu -> New profile… -> add a family member -> HealthLine switches to them; switch back from the menu. 3. No "Open the demo profile" anywhere; a demo you never changed is gone.
1.3.0 fix part (was 1.3.1, folded into 1.3.0 at Ali's request): committed acc16a0, not pushed or released: decode.ts (`libheif-js/wasm-bundle.js`), libheif.d.ts, App.tsx (Alt+Left/Right, reload when leaving Review), review.ts + ReviewScreen.tsx (printed birth date), e2e stage1/stage2/stage6-search, CHANGELOG 1.3.1, version 1.3.1.
CHECKLIST 1.3.0 fixes (npm.cmd start): 1. Import a HEIC photo of a lab report (e.g. samples\tune\t12-hillside-en-photo-heic.heic) -> it imports. 2. On a report added automatically, Review -> Remove one result -> press Latest -> it is gone at once. 3. Search "vitamin d", open the result, press Alt+Left -> back to the same list. 4. Import samples\tune\t10-hillside-en-family.pdf, confirm -> "Is this report yours?" says born 25 Sep 1987.
NEXT      Ali: both 1.3.0 checklists, then "commit and release".

## Log                       (append only, dated, real numbers; always last)
- 2026-12-11 project file created. Node 24.21, npm 11.19, Electron 45.7, electron-vite 6, React 19.3, TypeScript 7.0, Vitest 5.1, Playwright 1.66.
- 2026-12-11 Stage 0 built by workflow (4 builders, integrator, 2 reviewers, fixer; 11 review findings fixed) + Codex review (6 findings fixed). Printed precision kept (TSH 2.10). Tests: typecheck 0, unit 114/114, e2e 7/7. Nothing committed.
- 2026-12-11 Ali's notes N-006..N-010 applied: src/core/concern.ts (concernEdges, edgeDistance, changeQuality, rateConcern, zone stops), ruler scale keeps >= 10% red beyond each concerning edge, chart axis >= 5%. Tests: typecheck 0, unit 135/135, e2e 11/11. Nothing committed.
- 2026-12-11 Ali's notes N-006..N-010 applied (decimal-aligned results, change-arrow quality, concerning rates, gradient rulers and trend zones), reviewed and fixed; better arrows made solid green. Tests: typecheck 0, unit 137/137, e2e 11/11. Nothing committed.
- 2026-12-11 Result column rebuilt as right-aligned values + separate left-aligned unit column; vs previous right-aligned (value and date share one edge). New e2e check measures visible text. Tests: unit 137/137, e2e 11/11. Nothing committed.
- 2026-12-11 Stage 1 built by workflow (5 builders, integrator, 3 reviewers, fixer; 17 findings fixed), then display fixes by Claude. pdfjs-dist 6.5.438 added. Codex and Gemini out of quota. Tests: typecheck 0, unit 354/354, e2e 12/12. Version 0.2.0. Nothing committed.
- 2026-12-11 Stage 2 built by workflow (6 builders, integrator, 3 reviewers, fixer; 15 findings fixed), then by helpers: OCR reader generalised twice, unread lines (N-014), manual entry C (N-013), PaddleOCR engine test and switch (N-016/N-017), late review (8 findings fixed). Blind holdout runs: 40/59, 28/34, 33/33 rows missed by OCR alone, 0 unflagged wrong each time. Arabic dropped (N-015). Tests: typecheck 0, unit 531/531, e2e 17/17. Version 0.3.0. Nothing committed.
- 2026-12-11 Real-AI measurement (opt-in, key from Credential Manager): AI rows mode on 13 non-Arabic scan/photo samples x2: tune 118 readings 0 missed 0 wrong; holdout without h11 130 readings 0/0; h11 failed (sideways + over-blanking). OCR check on faked misreads: strict caught 182/246 digits, 0 false alarms; loose 244/246, 12/248 false alarms. 55 calls, $2.39. Ali chose AI-first + auto-add (N-018) and to commit Stage 2.
- 2026-12-11 0.4.0 AI-first reading + automatic adding (N-018) by Claude and one helper (straightening/blanking; it stopped on a network error, its work reviewed and finished). Real API after: 13 samples, 121 rows, 0 missed, 0 wrong added, 46 added automatically, 75 waiting (whole reports held: 5 date, 1 amended), 13 calls, $0.58. Before (same day): h11 failed. Tests: typecheck 0, unit 545, e2e 18/18. Version 0.4.0. Nothing committed.
- 2026-12-12 Ali checked 0.4.0: "looks good commit and continue building in a new session". Committed.
- 2026-12-12 0.4.1: AI reads report details (dates, lab name) in the same call; merged by HealthLine's date parser; report-date columns spared by blanking. Real API 13 samples: 0 missed, 0 wrong added, 53 added (was 46), held for a date 4 (all truly ambiguous; was 5 incl. h11, h12), 0 wrong collection dates, $0.65 (session ~$1.5). Tests: typecheck 0, unit 559, e2e 18/18. Nothing committed.
- 2026-12-12 Ali: "commit, and continue work in a new session". 0.4.1 committed.
- 2026-12-12 Stage 3 / 0.5.0 built (Claude + 4 helpers: catalogue+LOINC, units, straightening, blind name set). Blind matcher 243/8 wrong -> 248/0. Tests: typecheck 0, unit 656 (29 skipped), e2e 19/19. Nothing committed.
- 2026-12-12 Ali: "Checklist passed, commit". 0.5.0 committed.
- 2026-12-12 Codex (gpt-6.3-astra, medium) reviewed 0.5.0: 8 findings, all confirmed (6 reproduced, 2 by code), all fixed with tests as 0.5.1. Blind matcher still 248 right / 0 wrong. Tests: typecheck 0, unit 664 (29 skipped), e2e 19/19. Nothing committed.
- 2026-12-12 Ali: "Commit it". 0.5.1 committed.
- 2026-12-12 Stage 4 / 0.6.0 built by Claude + 3 helpers (All results, Compare, history UI). Ali chose N-021 and N-022. Codex (gpt-6.3-astra, medium) reviewed the back end: 10 findings (rounded inputs, Friedewald cutoff bypassed by conversion, display unit changing verdicts, missing units and different specimens compared, duplicates on one report, HOMA-IR when not fasting, calc series ignoring method changes, calc unit ignored on Latest), all fixed with tests. Tests: typecheck 0, unit 703 (29 skipped), e2e 23/23. Nothing committed.
- 2026-12-12 Asked "Shall I commit 0.6.0 once the checklist passes?"; Ali: "yes". 0.6.0 committed; checklist results not yet reported.
- 2026-12-12 Stage 5 started (Ali: "Start Stage 5"). Back end by Claude: src/core/findings.ts (repeated out of range, sustained change, change from first result, one unusual result), services/findings.ts (HealthLine's own wording), ai/guard.ts (numbers must be in the input; also applied to Explain this report), ai/stage5.ts + stage5-service.ts (review wording, doctor-question drafts, Ask my records with app-built tables), services/questions.ts, migration 11 doctor_questions, API + IPC + preload. Demo profile gives 3 findings (LDL high 3 in a row, vitamin D low 3 in a row, ferritin falling 126 -> 38 over 29 months). Tests: typecheck 0, unit 727 (29 skipped). Astra mockups failed: Codex usage limit until 15:53; re-queued. Nothing committed.
- 2026-12-12 Stage 5 screens (0.7.0): Ali N-023 "Ask my records should be a simpler chat-like interface", "Own page (Recommended)", "Build A". Built AskScreen (chat, follow-ups with up to 3 earlier exchanges, chips, value tables, add to doctor questions, AI-off state) and VisitScreen (findings, AI rewording, questions list: add, edit, move, remove via own dialog). Explain this report input v3 with EFLM verdicts. Fixed visit-page column overlap after the screenshot look. Full suite: typecheck 0, unit 728 (29 skipped), e2e 25/25. Not committed; real-API run and 200% zoom not done.
- 2026-12-12 Stage 6 questions answered (N-024). Real-API run of Stage 5 (demo profile): Explain this report, Review my history, 3 questions drafted, 5 Ask questions; 8 calls, $0.43. Found the guard dropping a correct "no reports from 2015" answer, and that question numbers counted as evidence; fixed (0.7.1) and re-run ($0.04). Astra mockups failed: usage limit until 20:55. Tests: typecheck 0, unit 729 (37 skipped), e2e 25/25. Nothing committed.
- 2026-12-12 Ali: "Commit the working tree changes with a sensible message." 0.7.1 committed (238b688).
- 2026-12-12 Stage 6 Timeline mockups made by Astra (gpt-6.3-astra, medium): stage6-timeline-a.png departures board, -b lanes, -c chart with events, all 1440x1000 and in the approved header look. Shown to Ali; no choice yet. Nothing committed.
- 2026-12-12 Ali: "Lets build B" (N-025). Built the Timeline as 0.8.0: back end and lanes screen by Claude; entry dialogs, chart event lines and measurement chart by two helpers (Opus, medium). Codex review: 10 findings, all fixed with tests. Tests: typecheck 0, unit 742 (37 skipped), e2e 27/27. Nothing committed.
- 2026-12-12 Ali: "I'll check all those later. commit 0.8, and start the next tasts in a new session". 0.8.0 committed; Stage 6 part 2 handed to a new session.
- 2026-12-13 Stage 6 part 2 (side session). Three Astra mockups (A list with reader, B shelves, C search first); Ali: "lets  go with design B" (N-026); other questions unanswered, defaults recorded under Decisions. Built the Documents library as 0.9.0. Codex review: 10 findings, 8 fixed, 2 left OPEN. Tests: typecheck 0, unit 756 (37 skipped), e2e 29/29. Nothing committed.
- 2026-12-13 Ali: "Commit 0.9.0". Committed as 450351d.
- 2026-12-13 Search across everything (side session). Ali: "Both (Recommended)" (N-027). Built as 0.10.0: back end, Search page, header box/button, Ctrl+F, timeline deep links. Codex review: 10 findings, 8 fixed, 2 older ones left OPEN. Tests: typecheck 0, unit 767 (37 skipped), e2e 30/30. Nothing committed.
- 2026-12-13 Ali: "commit". 0.10.0 committed as 20d8cb9.
- 2026-12-13 Stage 6 part 4: timeline in Ask my records built as 0.11.0; Astra made 3 visit-report and 3 reminder mockups. Codex review: 8 findings, 7 fixed, 1 OPEN. Tests: typecheck 0, unit 777 (37 skipped), e2e 31/31. Not committed.
- 2026-12-13 Ali chose visit report "A · Checklist beside page" and reminders "A · Strip on Latest"; "Commit 0.11.0".
- 2026-12-13 Stage 6 part 5: doctor-visit report built as 0.12.0 (direction A). Codex review: 10 findings, 8 fixed, 1 kept by design, 1 half kept; found a pre-existing converted-flag bug elsewhere (OPEN). Tests: typecheck 0, unit 793 (37 skipped), e2e 32/32. Not committed.
- 2026-12-13 0.12.1 (side session): High/Low/In range from the reported value (own unit, unrounded) on Latest, history, All results, Compare, findings, AI input and visit report (`reportedStatus`); ruler and trend charts draw a value rounded onto an edge on its status's side (`drawnValue`). Tests: typecheck 0, unit 796 (37 skipped), e2e 32/32. Not committed.
- 2026-12-13 Ali: "commit, and continue the next steps". 0.12.0 + 0.12.1 committed (16747c7); 5.6-on-5.6 checked in the built app, ruler offset widened. Tests: typecheck 0, unit 796 (37 skipped), e2e 32/32 (Stage 3 import e2e timed out once in a full run under load, passed alone and in a full rerun). Reminders handed to a new session.
- 2026-12-13 Stage 6 part 6: retest reminders built as 0.13.0 (direction A). Codex and Gemini both out of quota; Opus fresh-eyes review: 0 must-fix, 4 should-fix, all fixed. Tests: typecheck 0, unit 812 (37 skipped), e2e 33/33. Not committed.
- 2026-12-13 Ali: "Commit 0.13.0". Committed as 9fc7f53.
- 2026-12-13 Ali: "continue". Codex review of 0.13.0 tried: out of quota until 15:23 (Gemini until tomorrow). Fixed the Stage 5 follow-up as 0.13.1: review and question sentences checked against their own finding's numbers only. Tests: typecheck 0, unit 813 (37 skipped), e2e 33/33. Not committed.
- 2026-12-13 Ali: "Yes, commit it". 0.13.1 committed.
- 2026-12-13 Ali: "ignore codex for now". Queued Codex review of 0.13.0 + 0.13.1 cancelled before it ran.
- 2026-12-13 Ali: Documents "Suggest a date", "add blood tests"; "Fix the problems, and start stage 7". 0.14.0 built by Claude + 3 Opus helpers (backup, installer, fixes); Opus review of backup: 6 should-fix, all fixed. Tests: typecheck 0, unit 840 (37 skipped), e2e 34/34. dist built (Setup 206 MB, Portable 180 MB). Not committed.
- 2026-12-13 Ali: "Commit it now" (before his 0.14.0 checklist). 0.14.0 committed.
- 2026-12-13 Release pieces (side session). Ali: repo "alistotleLB/HealthLine", mockups on Sol 6.2 medium, About C, tour A (N-030). Built 0.15.0: electron-updater + GitHub publish, About, What's new, tour, Settings Updates. Reviews: Opus (3), Sol 6.2 high (10), Fable (9); confirmed ones fixed (incl. the updater never starting in the installed app). Tests: typecheck 0, unit 867 (37 skipped), e2e 41/41.
- 2026-12-13 Ali: "Commit 0.15.0". 0.15.0 committed.
- 2026-12-13 First public release (side session). Ali: 1.0.0, public repo, MIT. README + 8 screenshots, LICENSE, DEVELOPING; fixed download names. Tests: typecheck 0, unit 867 (37 skipped), e2e 41/41 (twice). Published v1.0.0 (Setup 206.8 MB, Portable 180.5 MB) and, with Ali's yes, v1.0.1 (version only) to test updates: installed 1.0.0 found and downloaded 1.0.1. Restart to update not checked. No emails in repo or commits (no-reply only).
- 2026-12-14 Technical audit (Claude + Fable high + Sol high; A1-A32). Ali: "Start step 1", "run steps 2, 3 and 4 in parallel" (sessions), "Add a date box (Recommended)", "Run the rest of the steps (5, 6, 7)", "Merge everything". Steps 1+5 committed here, 6 branches merged (one ipc.ts conflict), regenerated screenshots left out. Version 1.1.0. Tests: typecheck 0, unit 938 (37 skipped), e2e 47 passed (2 opt-in skipped).
- 2026-12-14 Ali: "use Sol on high". Codex gpt-6.2-sol high reviewed the merge: 10 findings, 8 confirmed and, with Ali's "Fix all 8", fixed as 1.1.1 with tests (restore stops if anything was saved during the safety copy; one confirmed report per amendment family; delete brings back the other confirmed amendment and removes its AI outputs; "skip new" forgotten when the existing result changes; offered future dates refused; "> <40" refused; tiny chart steps labelled). 2 not fixed (privacy second pass, number guard meaning). Tests: typecheck 0, unit 947 (37 skipped), e2e 47 passed (2 skipped).
- 2026-12-14 Ali: "Yes, release it", "simplify them" (release words), "Ship it". Tests before release: typecheck 0, unit 947 (37 skipped), e2e 47 passed (2 skipped). Published v1.1.1 (Setup 182.6 MB, Portable 156.4 MB, smaller than 1.0.x: 206.8/180.5) with gh release create --publish never route; first try with a short commit id got HTTP 422 (target_commitish needs the full id), nothing was created. Live latest.yml sha512 matches. Not checked: an installed copy updating to 1.1.1; Ali has not run the 1.1.1 fix checklist.
- 2026-12-14 Ali: "Fix them as 1.1.2". The two open Sol findings fixed: final privacy check now uses every first-pass blanking rule plus international phone numbers and runs without a known name/birth date; number guard requires numbers used as changes to be HealthLine's own changes. Tests: typecheck 0, unit 955 (37 skipped), e2e 47 passed (2 skipped). Not committed.
- 2026-12-14 Ali: "yes". 1.1.2 committed (2722210). Not pushed or released.
- 2026-12-14 Ali: "Release it". Tests on this code earlier the same day: typecheck 0, unit 955 (37 skipped), e2e 47 passed (2 skipped). Published v1.1.2 (Setup 182.6 MB, Portable 156.4 MB) with --publish never + gh release create (full commit id). Live latest.yml says 1.1.2, sha512 matches; download button serves 1.1.2. Not checked: an installed copy updating to 1.1.2.
- 2026-12-14 Ali: "Run the AI check". Real API on 1.1.2, demo profile: Explain, Review, Suggest questions, 7 Ask questions (2 new "by how much" questions added to the test). 10 calls, $0.66. Number guard dropped 0 sentences; Explain kept HealthLine's own changes (vitamin D +5 ng/mL, ferritin -23 ng/mL, checked against 19->24 and 61->38). Two "can't answer" sentences replaced by HealthLine's own words under older rules: "no ferritin results from before 18 Jun 2024" (date not in the question) and "whether to stop a medicine is a question for your doctor" (ADVICE matches "stop"); both safe, less specific. Not committed.
- 2026-12-14 Ali: "Build both as 1.2.0". Ask my records gets HealthLine's own changes (previous and first comparable); refusals may name report dates; advice fallback wording. Opus review (high): 4 should-fix (percent rounding, direction/kind not checked, two dates in one year, referral too loose), all fixed with tests. Real API: 10 calls $0.80, 33 sentences, 32 kept and right, 1 wrongly dropped (HbA1c "0.1 %") -> fixed (amounts of % tests, "percent" word) and covered by a unit test; not re-run on the API. Tests: typecheck 0, unit 966 (39 skipped), e2e 47 passed (2 skipped). Not committed.
- 2026-12-14 Ali: "Commit and release". 1.2.0 committed (0a5b528), release commit a5b3603 pushed. Tests on this code the same day: typecheck 0, unit 966 (39 skipped), e2e 47 passed (2 skipped). Built with --publish never, published with gh release create (full commit id): Setup 182.6 MB, Portable 156.4 MB, blockmap, latest.yml. Live latest.yml says 1.2.0, sha512 matches; download button serves 1.2.0. Not checked: an installed copy updating to 1.2.0.
- 2026-12-14 Ali N-031 (demo off, multiple profiles, onboarding). Built 1.3.0: welcome step, New profile…, demo test-only, untouched old demo removed at start. Opus review (high): 5 problems (clean-up missed questions/targets/units/edits; closing at the welcome step lost the tour; a drop on the welcome form left the tour pending; a locked file stopped file clean-up), all fixed: exact row comparison against a fresh demo, tour kept pending, per-file try/catch. Tests: typecheck 0, unit 983 (39 skipped), e2e 49 passed (2 skipped; stage6-search failed once under load, passed 4 times alone). Screenshots restored except stage0-empty (demo link gone). Not committed.
- 2026-12-14 Ali: "Run my checklists". Claude + 4 Opus helpers ran every waiting checklist on the built app (results under Ali's checklists): about 75 items, 5 real failures (HEIC import, Latest not refreshed after Remove, no Alt+Left, t10 "born 1 Jan 0", Apps list keeps 1.0.0), 1 miss (h12 not added at once), 3 not run (2 need the real key removed, uninstall). 7 real AI actions. Another session was building 1.3.0 in this folder at the same time and rebuilt out/ at 18:44, near the end of the runs; the 5 failures were checked against the committed 1.2.0 code (none touched by the 1.3.0 work). Nothing committed.
- 2026-12-14 Ali: "Commit the working tree changes with a sensible message." 1.3.0 committed (1d3353a). Not pushed or released.
- 2026-12-14 Ali: "Fix them after 1.3.0". After 1.3.0 was committed (another session): 1.3.1 fixes 4 of the 5 checklist bugs with e2e tests (HEIC import through the built app; Latest updated after Remove on Review via the header tab; Alt+Left back from a test's history to Search; t10 "born 25 Sep 1987"). Apps-list version not fixed (cause not traced, see Known failures). Tests: typecheck 0, unit 983 (39 skipped), e2e 49 passed + 1 failed (a wrong check in the new test: "2026" ran into "5 lab results"; fixed and the 4 affected tests re-run, 4/4). docs/screenshots restored. Not committed.
- 2026-12-14 Ali: "yes" (commit 1.3.1). Committed acc16a0 (no-reply author). Not pushed or released.
- 2026-12-14 Ali: "can't you make 1.3.0 and 1.3.1 just one update?" Neither was released, so 1.3.1 is folded into 1.3.0: version back to 1.3.0, one CHANGELOG entry (5 lines, the app's limit; Alt+Left/Right left to "General performance…"), notes and test comments say 1.3.0.
- 2026-12-15 Ali: "Commit it". The fold into one 1.3.0 update committed. Not pushed or released.
