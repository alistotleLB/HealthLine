# Medical records app: build instructions

Dec 11, 2026 · @Ali

## How to use this document

Export this doc as Markdown, save it as `BUILD.md` in an empty project folder, and start your coding agent there with: "Read BUILD.md and follow it. Start with the first session in the build order."

Everything below this section is written to the coding agent. It replaces the earlier build prompt: requirements, the chosen design and the build order are all here. The approved design mockup is the "A · Timetable" artboard on [the design canvas](https://claude.ai/artifact/GNzcXwePkdB3haByeKpuUj); the agent cannot open that link, so the design section describes it in full.

Two decisions are already made: privacy controls and encryption are left out of version 1, and the AI runs on a cloud model by default.

## 1. Goal, ground rules and stack

Build a Windows 11 desktop app for my personal medical records, with blood work as the main workflow. I drop in years of lab reports, check what the app extracted, see how my results have changed, and use AI to surface patterns worth discussing with my doctor and to answer questions about my records.

Design the app around three tasks: import a report, understand what changed, and prepare for a doctor's visit.

Two rules outrank every feature:

1. Only results I have confirmed feed the charts, the calculations and the AI.
2. The original file and the exact text the lab printed are never altered. Corrections and normalised values are stored beside them.

Ground rules:

- The app is local-first and used at one PC. Records live under profiles, each with name, date of birth and sex, because reference ranges and formulas depend on age and sex. Start with one profile for me and allow more for family.
- My reports come from labs in Lebanon. They are in English, French or Arabic, often mixed on one page with right-to-left text, and they mix conventional and SI units.
- I am not a programmer. You write, run and test everything, and explain choices in plain language.
- If the project-keeper skill is installed, use it to keep `PROJECT.md` up to date. If the design-devibify skill is installed, use it for all interface work; the direction in section 5 is already chosen, so skip its direction step.

Stack:

- Electron, TypeScript and React, with a SQLite database.
- Encryption and privacy controls are out of scope for version 1. Keep all storage behind one data layer so they can be added later without rewriting the app.
- Keep the AI API key in Windows Credential Manager, never in a file or in code.
- If you see a strong reason for a different stack, explain it and wait for my answer before starting.

## 2. Import and review

The review screen is the most important screen in the app. A wrong digit in a medical record is worse than a slow import.

Extraction:

- Accept drag-and-drop batches and a file picker for PDFs, scanned PDFs, JPG, PNG and HEIC. Handle PDFs that mix text and image pages, rotated or skewed phone photos, and tables that run across pages.
- Read embedded text where it exists. Use local OCR with English, French and Arabic for image-only pages or regions.
- Also read each scanned page with the AI vision model and compare the two readings. Any value they disagree on, and any row only one of them found, goes to review.
- Fill in lab name, collection date, report date, panel, test name, value, comparator such as < or >, unit, the lab's reference range and its flags. Capture specimen, method, fasting state and lab comments when present.
- Tell the current result apart from any previous result printed beside it. A previous value must never become a new result dated today.
- Ask me when a date such as 04/05/2025 is ambiguous. Handle decimal commas, thousands separators, and ranges printed as "3.5 - 5.0" or "< 200".

Review screen:

- Show the original page beside the extracted rows. Selecting a value highlights where it came from on the page.
- Let me accept clear rows in bulk and step through uncertain fields with the keyboard.
- Put errors that change meaning first: a missing decimal point, a dropped < sign, a value taken from the adjacent row, or a value implausible for that test.
- Learn from my corrections only what belongs to the lab's layout: column positions, date format and confirmed test aliases. A correction to a value applies to that one result and is never reused.

Integrity:

- Store corrections separately from the reported text, with an edit history.
- Block a repeat import of an identical file into the same profile. Treat a match on profile, test, date and value as a possible duplicate for me to review, using collection time, specimen and accession number when printed. Two genuine same-day results with the same value must both be kept.
- Recognise an amended report and let it supersede the earlier one.
- Warn me about a possible patient mismatch before anything is added to a profile.
- Show progress per file. A failed page or an interrupted batch leaves completed work intact and lets me retry only the affected items.
- Support manual entry and CSV import for results I have no document for.
- Accept prescriptions, imaging reports and visit notes into a document library that is searchable and linkable to timeline events. Do not extract structured rows from these in version 1.

## 3. Tests, units and calculations

Unit conversion and every calculation run in deterministic, tested application code. The language model never supplies a conversion factor or does arithmetic.

Test identity:

- Give each biomarker one consistent identity while keeping the lab's own label. Recognise abbreviations and aliases in all three languages, so "SGPT", "ALAT" and "ALT" are one test and "Glycémie à jeun" is fasting glucose.
- Use LOINC identifiers when the match is reliable, and UCUM-compatible units. Seed the catalogue with about 100 common blood and urine tests.
- When a match is uncertain, suggest the closest candidates and ask me once. Remember the answer as an alias for that lab.
- Keep clinically distinct measurements apart even when labels look alike: total and free testosterone, absolute neutrophil count and neutrophil percentage, fasting and random glucose.

Conversion:

- Support plain unit scaling and analyte-specific conversions through a versioned table of rules. Each rule cites a published source that you looked up; do not rely on memory.
- Recognise the spellings labs print, such as mg/dl, mg%, g/L, umol/l, 10^3/µL and K/uL.
- If a conversion needs information the report does not give, or no verified rule exists, keep the original value, explain what is missing, and leave it off the combined chart until I decide.
- Let me choose a display unit per biomarker. Convert the result and its reference range together, keep inequality signs and sensible precision, and show the original measurement in one click.
- Keep qualitative results such as "negative", "trace" or "inconclusive" exactly as reported.
- Do not silently merge results from different assay methods. Mark where the lab or method changed.

These pairs must pass as automated tests:

| Test | Conventional | SI |
| --- | --- | --- |
| Glucose | 90 mg/dL | 5.0 mmol/L |
| Total cholesterol | 200 mg/dL | 5.17 mmol/L |
| Creatinine | 1.0 mg/dL | 88.4 µmol/L |
| Vitamin D (25-OH) | 30 ng/mL | 74.9 nmol/L |
| HbA1c | 6.5 % | 48 mmol/mol |

Calculations:

- Change from the previous comparable result and from my own baseline, absolute and percentage. Always state how many comparable results the comparison rests on and the period they cover.
- Say that a change exceeds expected variation only when published within-person variation and the assay's analytical imprecision both apply to that test and method. Otherwise show the measured change with no verdict.
- A robust trend with direction and rate of change per year, only when at least four comparable results span at least twelve months. Otherwise say the data is too thin.
- Possible outliers and data-entry errors, judged against my own history.
- Derived values from results taken at the same collection, labelled as calculated and showing formula and source: eGFR by CKD-EPI 2021, non-HDL cholesterol, LDL by Friedewald when triglycerides allow, triglyceride to HDL ratio, HOMA-IR, AST to ALT ratio, transferrin saturation, corrected calcium and anion gap.
- No projection of when a value will cross a reference limit in version 1.

## 4. History, AI, backup and the rest of version 1

History:

- Each biomarker has a history view with a chart and an exact-value table, plotted by collection date with true time spacing. Draw the reference range that applied on each date, and my personal target range if my doctor gave me one.
- Filter by lab, specimen, method and fasting state. Show where comparability is uncertain, and leave incompatible measurements disconnected.
- Every chart point is inspectable: original result, normalised value, reference range, collection date, lab, my note and a link to the source page.
- A value such as <0.01 stays visibly bounded. Never plot it as exactly 0.01 or as zero.
- Compare two reports side by side, with equivalent tests aligned, new tests, absolute and percentage change, and "not measured on this report" for omitted tests.
- A searchable timeline holds prescriptions, medication and supplement starts and stops, dose changes, symptoms, illnesses, doctor's notes, and measurements I type in such as weight and blood pressure. Let me overlay chosen events on any chart.
- Search covers every result, note, timeline entry and document text.

AI features. The AI explains numbers the app has already calculated; every factual claim about my history links to the results or documents behind it.

| Feature | What it does |
| --- | --- |
| Explain this report | Summarises a new report in plain language, names the findings the lab flagged, compares them with relevant history and says which changes are worth asking my doctor about. |
| Review my history | Finds repeated out-of-range results, sustained directional changes and shifts from my own baseline, including movement still inside the lab's range. States how many results support each finding and over what period. |
| Ask my records | Answers questions such as "Which markers were flagged more than once?" or "Which tests have I had since starting this medication?" |
| Questions for my doctor | Turns the findings into a short list of questions I can edit and add to the visit report. |

Rules for the AI:

- The model receives only the confirmed results, the calculations from section 3, the timeline events it needs, and age and sex.
- Show clearly what the lab reported, what the app calculated and what the AI inferred. Label every AI output as AI-generated.
- Observed patterns are described with their evidence and limits. One unusual result, two points years apart, and a sustained change across six comparable tests get clearly different wording.
- Disease-risk estimates only from a published, validated calculator, showing its source, inputs, whether it applies to me and what is missing. Never a probability from the model's own judgment, and never a diagnosis from a trend line.
- Treat timing around a medication change as an observation, not proof of cause. Keep any critical flag or urgent instruction from the original report prominent.
- The AI does not diagnose and does not recommend starting, stopping or changing a medication.
- When I correct a value or an amended report replaces one, recalculate everything affected and mark earlier AI summaries as outdated.
- Save each AI output with its date, the model used and the exact data it was given.
- Put the model behind one interface so it can be swapped. Use a cloud model through its API by default, with a setting for a local model or none. If the model is unavailable, the AI panel says so accurately and the rest of the app works.

Backup and export:

- Import, search, charts, backup and export work with no internet connection. Only the AI features need one.
- A full backup includes originals, confirmed results, corrections, settings and timeline entries, with a scheduled option. Verify a backup before reporting success. Restore must work on a replacement computer.
- Export selected records as CSV or JSON.
- Generate a concise doctor-visit PDF with a chosen date range, key changes, exact values and units, relevant medication changes and my questions. Let me preview and edit the selection first.
- Deleting a record or a profile also removes its files, extracted text and search entries.

Also in version 1: retest reminders per test with a Windows notification, a demo profile filled with invented data, notes on any result, pinned tests and custom panels.

Later, but design so they can be added: encryption and a passphrase lock, removal of identity details before cloud calls, a projection of when a value would reach its limit, FHIR import and export, import from wearables, and a phone companion for photographing reports.

## 5. Design direction: Timetable

The app looks and reads like a printed railway timetable: black ink rules on pale paper, condensed capitals for headings, dense rows of tabular figures, and one signal yellow that marks where you are. It is built for scanning many results fast, so the home screen opens straight onto the latest report as a full table.

Record this as the `Design direction` in `PROJECT.md`: railway timetable · ink and signal yellow · Barlow Semi Condensed over Barlow · full-width results table with a side column · range ruler in every row · selecting a row updates the side column instantly.

Principles:

- Structure comes from rules and alignment, not boxes. No cards, no rounded corners, no gradients, no decorative shadows. Shadows only on menus and dialogs that float.
- Yellow means "selected or current" and the main action. Red means "outside the lab range" and always comes with a word and an arrow (▲ HIGH, ▼ LOW), never colour alone.
- Numbers use tabular figures and right alignment so columns line up. Units sit beside values in a smaller muted size.
- Changing numbers update instantly, without animation.

Tokens:

| Token | Value | Use |
| --- | --- | --- |
| paper | #F3F4F0 | Page background |
| ink | #111315 | Text, rules, header bar, secondary buttons |
| muted | #5A5F63 | Units, captions, secondary text on paper |
| muted-on-yellow | #3F4448 | Secondary text inside a selected row |
| signal | #FFD21F | Selected row, current nav item, primary button |
| alarm | #B42A18 | Out-of-range values and flags |
| band | #CFD2CA | Reference range band in the ruler |
| band-selected | #E0B400 | Range band inside a selected row |
| rule | 1 px ink | Between rows |
| heavy rule | 3 px ink | Under table headers and between page sections |
| radius | 0 | Everywhere |
| spacing | 4 px scale | Row padding 9 × 12 px, page margin 28 px |

Type. Both fonts are SIL Open Font License; bundle the WOFF2 files with the app and load them with `@font-face`, and confirm in the running app that both report as loaded.

| Role | Face | Size and style |
| --- | --- | --- |
| Report date masthead | Barlow Semi Condensed 700 | 64 px, line height 0.9 |
| Section title | Barlow Semi Condensed 700 | 26 px, uppercase, letter spacing 0.02 em |
| Column headers and small labels | Barlow Semi Condensed 600 | 13 px, uppercase, letter spacing 0.08 em |
| Navigation | Barlow Semi Condensed 600 | 15 px, uppercase, letter spacing 0.08 em |
| Body and table text | Barlow 400 and 600 | 15 px, line height 1.35 |
| Result value | Barlow 600, 700 when out of range | 19 px |
| Units and captions | Barlow 400 | 13 px, never smaller |

The range ruler is the signature element. Every result row has one, and it must stay exact:

- A horizontal track with a 1 px ink axis. The lab's reference range is a 6 px band in `band` colour; an open range such as "below 130" runs to the edge of the track.
- The current result is a vertical bar, 3 px wide in ink, or 5 px wide in `alarm` when out of range. The previous result is a small open circle.
- The scale is per test, covering the reference range and every value shown, with 10% padding. It is never shared between tests.
- A bounded value such as <0.01 is drawn as an open bracket pointing toward the possible values, never as an exact bar.
- The ruler has an accessible name that reads the value, range and previous result in words.

Accessibility: every control reachable by keyboard with a visible 2 px ink focus outline (yellow on the black header), text contrast at least 4.5:1, click targets at least 32 px, and nothing clipped at 200% Windows text scaling.

## 6. Screens in the Timetable direction

The home screen is fully specified by the approved mockup, described below. The other screens follow the same tokens, type and table language; their layouts are yours to propose.

Home screen ("Latest"), from top to bottom:

1. **Header bar** in ink. The app name in condensed capitals; navigation for Latest, All results, Timeline, Documents and Ask my records, with the current item on a yellow block; the profile button on the right with a 1 px paper outline; "Import reports" as a yellow primary button.
2. **Report masthead.** The collection date as the 64 px masthead ("28 NOV 2026"), the lab name and collection details beside it, and a strip of counts on the right: lab results and calculated values, how many are outside the lab range (in alarm red), and the previous report's date. A 3 px rule closes it.
3. **Results table**, taking most of the width. Columns: Test, Result with unit, Lab range, the range ruler, Previous with its date, Change (absolute, then percentage), Rate per year (calculated) with its basis underneath ("5 results · 29 mo" or "too few results"), and Lab flag. Calculated rows such as eGFR say so under the test name.
4. **Side column** on the right, about 340 px. For the selected test: its name as a section title, the basis line (results, period, same lab and method), an exact-value history table, one plain sentence about the change, and a link to the full history. Below that, "Waiting for your review" with each pending report and a Review button, then the AI summary labelled "Summary · AI-generated" with linked evidence, then the next retest due.

The live response: clicking a row or moving with the up and down arrow keys selects it, paints it yellow and updates the side column instantly. Enter opens that test's history. Switching a test's display unit redraws its values and ruler at once.

Narrow windows: the side column wraps below the table, the table scrolls sideways inside its own box, and the header's navigation wraps.

Other screens:

- **Review:** the original page on the left, the extracted rows on the right in the same table style. Uncertain fields are marked with a word and an alarm-red underline, not a coloured fill; the field in focus takes the yellow selection.
- **Test history:** the chart uses the same ruler language turned on its side: an ink line through the results, the range as a band that steps where the lab's range changed, out-of-range points in alarm red, event markers as thin vertical rules labelled in condensed capitals. The exact-value table sits under the chart.
- **Compare two reports:** one table with both reports' values in adjacent columns and "not measured on this report" in muted text where a test is missing.
- **Timeline and documents:** dated rows like a timetable's departures, newest first, with the date in the condensed face.
- **Empty first run:** the masthead area explains the first action in one sentence, with the Import reports button and a link to open the demo profile.

Before building any screen, build a style tile in the real app code (Stage 0 below) so I can approve the look once.

## 7. Build order and the first session

Work in stages. Each stage ends with an app I can open and a short numbered checklist of what to try. Wait for my go-ahead before the next stage.

First session, before any feature code:

1. Read this whole document. Ask me up to five questions about anything that would change the design, then wait for my answers.
2. Create `PROJECT.md` with the goal, the stack, the design direction line from section 5, and the stage list below.
3. Show me a short plan for Stage 0 and Stage 1.

Stages:

0. **Foundation and style tile.** Project setup, the SQLite data layer, profiles, the test catalogue seed, and the synthetic sample reports. Then one style tile in the real app code at 1440 × 1000: the header, the masthead and the results table with realistic synthetic data, every type size, one row in normal, hover, selected, keyboard-focused and out-of-range states, the range ruler including a bounded value, and the live row selection working. Screenshot it and wait for my approval of the look.
1. **First slice:** import two reports, review the extracted rows against the originals, confirm them, compare one biomarker across two units, open the source page from a chart point, and generate an AI summary that cites both reports.
2. **Full import:** batches, scans, photos, three languages, possible duplicates, amended reports and the complete review screen.
3. **Test matching and unit conversion** across the whole catalogue.
4. **History views,** report comparison and the calculations.
5. **The remaining AI features.**
6. **Timeline,** document library, doctor-visit PDF and reminders.
7. **Backup and restore,** then a Windows installer and a portable version.

## 8. Testing, acceptance cases and deliverables

Testing:

- Use only synthetic records during development. Generate invented lab reports as PDFs and images: English, French and Arabic, both unit systems, clean scans and skewed phone photos.
- Split the layouts in two. Build and tune on one set, then measure on layouts the extraction code has never been run on.
- Report extraction results as four numbers, broken down by language and by scan versus text PDF: rows missed entirely, wrong values or units that passed without a flag, correct rows sent to review unnecessarily, and overall accuracy. A missed row or an unflagged wrong value counts as a failure, whatever the overall accuracy.
- Write automated tests for every conversion rule, every derived formula and the trend calculations.
- Test the built app, not only the development version, and screenshot each screen you change at 1440 × 1000 and at a narrow window.

Regression tests for these cases:

| Scenario | Expected behaviour |
| --- | --- |
| A report has "Current", "Previous" and "Reference range" columns | The current result is imported once. The previous value stays distinct and does not become a second result dated today. |
| Two reports give glucose in mg/dL and mmol/L | A verified glucose-specific rule produces one comparable series. Both original values and their own ranges remain inspectable. |
| OCR reads 0.8 and I correct it to 0.08 | The chart, comparison and AI evidence update, and earlier summaries are marked outdated. The original document and the correction history remain available. |
| After that correction, a later report from the same lab prints 0.8 for the same test | The new value is imported as 0.8. Only layout, date format and aliases carry over from earlier corrections. |
| A lab issues an amended report, then the same PDF is imported again | The amendment supersedes the earlier result. Re-importing creates no duplicate. |
| Two genuine blood draws on the same day return the same value for one test | Both results are kept. The app may ask me to confirm they are not duplicates, but never merges them on its own. |
| I ask whether a marker is worsening, but the only two results use incompatible methods | The app explains why it cannot establish a reliable trend and links to both measurements. |
| A biomarker has only three comparable results, or four within one month | No trend rate is shown, and the app says the data is too thin. |
| A result is printed as <0.01 | It is stored, charted and drawn in the range ruler as bounded, and stays bounded after unit conversion. |
| Three reports are loaded: two for my profile and one for a family member with the same test. I ask "How has my ferritin changed?", then correct one value and ask again | Both answers use only my confirmed values, with correct dates and units, and each value links to its exact source row. The second answer reflects the correction, and the first is marked outdated. |
| The computer is offline or the AI provider fails | Import, review, browsing, charts, backup and export still work. The AI panel reports its status accurately. |
| A backup is restored into a fresh installation | The original files open, confirmed values match, and links from chart points to source pages still work. |

Deliverables: a runnable application, Windows installation instructions, the synthetic sample reports, and a short account of what was tested. State clearly which features still use a placeholder or have only been tested on synthetic documents.
