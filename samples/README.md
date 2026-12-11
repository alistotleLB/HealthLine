# Synthetic sample lab reports

Every lab, patient, doctor, address, phone number and result in this folder is invented, for testing HealthLine's import.
Nothing here is real medical data. Regenerate with `npm run samples` (script: `tools/samples/generate.mjs`, data: `tools/samples/data.mjs`, layouts: `tools/samples/templates.mjs`).

- `tune/`: reports whose layouts may be used while building and tuning extraction (layouts T1-T4).
- `holdout/`: reports whose layouts (T5-T7) never appear in `tune/`. Measure on these; do not tune on them.
- `truth/<id>.json`: the ground truth for each report.

19 reports: 13 tune, 6 holdout; 11 English, 4 French, 4 Arabic.

| File | Split | Layout | Language | Kind | Units | Special cases covered |
| --- | --- | --- | --- | --- | --- | --- |
| `tune/t01-qadisha-en-text.pdf` | tune | T1 | English | Text PDF | conventional | Range formats "3.5 - 5.0" and "< 200"; Baseline report for main profile |
| `tune/t02-hillside-en-cumulative.pdf` | tune | T2 | English | Text PDF | conventional | Current / Previous / Reference range columns; Table runs across two pages; Thousands separators (6,800 and 248,000) |
| `tune/t03-qadisha-en-scan-si.pdf` | tune | T1 | English | Scan PDF (image only) | SI | Bounded value "<0.01"; SI units (mmol/L, µmol/L); Image-only scan PDF |
| `tune/t04-zeitoun-fr-text-si.pdf` | tune | T3 | French | Text PDF | SI | Ambiguous date 04/05/2025; Decimal commas; Thousands separated by spaces (7 800, 265 000) |
| `tune/t05-sindyan-ar-text.pdf` | tune | T4 | Arabic (RTL, Latin test names) | Text PDF | conventional | Arabic RTL page with Latin test names and units; Qualitative results (Negative, Trace) |
| `tune/t06-sindyan-ar-photo-critical.jpg` | tune | T4 | Arabic (RTL, Latin test names) | Phone photo (JPG) | conventional | Critical flag with urgent lab comment; Phone photo (rotated, perspective, uneven light) |
| `tune/t07a-qadisha-en-original.pdf` | tune | T1 | English | Text PDF | conventional | Original report later superseded by t07b (same accession) |
| `tune/t07b-qadisha-en-amended.pdf` | tune | T1 | English | Text PDF | conventional | Amended report superseding t07a (same accession, "AMENDED") |
| `tune/t08-zeitoun-fr-photo.png` | tune | T3 | French | Phone photo (PNG) | SI | Phone photo PNG of a French report; Decimal commas |
| `tune/t09a-qadisha-en-sameday-am.pdf` | tune | T1 | English | Text PDF | conventional | Same-day draw 1 of 2: same glucose value as t09b, different collection time and accession |
| `tune/t09b-qadisha-en-sameday-pm.pdf` | tune | T1 | English | Text PDF | conventional | Same-day draw 2 of 2: same glucose value as t09a, different collection time and accession |
| `tune/t10-hillside-en-family.pdf` | tune | T2 | English | Text PDF | conventional | Family-member report (Nour Haddad, not the main profile) for mismatch warnings; Current / Previous columns |
| `tune/t11-qadisha-en-mixed.pdf` | tune | T1 | English | Mixed PDF (text page + image page) | conventional | Mixed PDF: page 1 is text, page 2 is a scanned image |
| `holdout/h01-corniche-en-text-si.pdf` | holdout | T5 | English | Text PDF | SI | Bounded value "<0.01" (unseen layout); SI units |
| `holdout/h02-corniche-en-photo.jpg` | holdout | T5 | English | Phone photo (JPG) | conventional | Phone photo JPG (unseen layout); Thousands separators |
| `holdout/h03-pins-fr-scan.pdf` | holdout | T6 | French | Scan PDF (image only) | conventional | Scan PDF, French mass units (g/L, mg/L); Qualitative result (Négatif); Previous results printed inline (unseen layout) |
| `holdout/h04-tallet-ar-scan-si.pdf` | holdout | T7 | Arabic (RTL, Latin test names) | Scan PDF (image only) | SI | Arabic scan PDF with Current / Previous columns (unseen layout); SI units; Arabic flag words |
| `holdout/h05-tallet-ar-photo-family.png` | holdout | T7 | Arabic (RTL, Latin test names) | Phone photo (PNG) | conventional | Family-member report (Nour Haddad) as a phone photo; Qualitative results (Negative, Trace) |
| `holdout/h06-pins-fr-text-critical.pdf` | holdout | T6 | French | Text PDF | conventional | Critical flag with urgent lab comment (unseen layout); Table runs across two pages; Thousands separated by spaces |

## Special cases and where to find them

| Case | Reports |
| --- | --- |
| Current / Previous / Reference range columns | t02, t10 (tune); h03, h04, h05, h06 (holdout) |
| Bounded value `<0.01` | t03 (tune, scan); h01 (holdout) |
| Ranges `3.5 - 5.0` and `< 200` | t01 (and most others) |
| Ambiguous date `04/05/2025` (DD/MM, 4 May) | t04; also `03/06/2025` in h06 |
| Table running across two pages | t02 (Clinical chemistry section splits); h06 (Biochimie splits) |
| Mixed PDF: text page + image page | t11 |
| Amended report superseding an earlier one (same accession, "AMENDED") | t07a (original) and t07b (amended) |
| Two genuine same-day draws, same value, different times | t09a (07:40) and t09b (16:15), glucose 112 mg/dL |
| Family-member report (different patient) | t10 and h05 (Nour Haddad; everything else is Rami Haddad) |
| Critical flag with urgent lab comment | t06 (potassium 6.8); h06 (glycémie 4,52 g/L) |
| Qualitative results (Negative, Trace, Négatif) | t05, h03, h05 |
| Decimal commas and space thousands separators | t04, t08, h03, h06 |
| Comma thousands separators | t02, t11, h02 |
| SI units | t03, t04, t08, h01, h04; conventional elsewhere (French g/L in h03, h06) |

## Ground truth format

Each `truth/<id>.json` holds: `lab`, `patient` (with `isMainProfile`), `accession`, `collection` and `report` (ISO date, time and the text exactly as printed),
`previousResultsDate`, `amended`, `ambiguousDate`, `comments`, `imagePages`, `specialCases` and `rows`.

Each row: `page`, `section`, `label` (as printed; `labelAlt` for the Arabic name under it), `current` (false = a value from the Previous column),
`date` (collection date it belongs to), `value` (text exactly as printed, e.g. `<0.01`, `7 800`, `5,6`, `Trace`), `comparator` (`<`, `>` or null),
`number` (the parsed number, decimal point, null for qualitative), `unit`, `reference` (as printed; null on Previous rows, which share the current row's range),
`flag` (as printed: H, L, HH, ↑, ▲ High, مرتفع ...) and `flagKind` (high, low, critical_high, critical_low, abnormal, or null).

## Not generated

- HEIC photos: Electron/Chromium has no HEIC encoder, so no HEIC samples are generated. Test HEIC import with a real phone photo of one of these printed reports, or a converted file.
- Phone photos are simulated (rotation 2-6°, mild perspective, uneven lighting, off-white paper, slight blur, noise); they are not real camera captures.
