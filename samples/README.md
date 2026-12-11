# Synthetic sample lab reports

Every lab, patient, doctor, address, phone number and result in this folder is invented, for testing HealthLine's import.
Nothing here is real medical data. Regenerate with `npm run samples` (script: `tools/samples/generate.mjs`, data: `tools/samples/data.mjs`, layouts: `tools/samples/templates.mjs`).

- `tune/`: reports whose layouts may be used while building and tuning extraction (layouts T1-T4, T8).
- `holdout/`: reports whose layouts (T5-T7, T9-T14) never appear in `tune/`. Measure on these; do not tune on them.

To add reports without touching the existing files, give them new ids in `data.mjs` and run `npm run samples -- --only <id>,<id>`.
- `truth/<id>.json`: the ground truth for each report.

29 reports: 17 tune, 12 holdout; 16 English, 7 French, 6 Arabic.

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
| `tune/t12-hillside-en-photo-heic.heic` | tune | T2 | English | Phone photo (HEIC) | conventional | iPhone-style HEIC phone photo (encoded by the Windows HEIF extension); Current / Previous columns; Thousands separators (5,900) |
| `tune/t13-zeitoun-fr-photo-tilted.jpg` | tune | T3 | French | Phone photo (JPG) | SI | Heavily tilted phone photo (about 16° plus strong perspective); Decimal commas; Thousands separated by spaces (6 400) |
| `tune/t14-sindyan-ar-scan-arabic.pdf` | tune | T8 | Arabic (RTL, Arabic test names) | Scan PDF (image only) | conventional | Mostly-Arabic report: Arabic test names, headers and labels, Western digits; Arabic flag words (مرتفع, منخفض); Qualitative Arabic result (سلبي); Image-only scan PDF |
| `tune/t15-qadisha-en-photo-amended.jpg` | tune | T1 | English | Phone photo (JPG) | conventional | Phone photo of an amended report superseding t01 (same lab and accession QR-25-00731, "AMENDED"); Exactly one value changed: Triglycerides 135 -> 162 (now flagged H) |
| `holdout/h01-corniche-en-text-si.pdf` | holdout | T5 | English | Text PDF | SI | Bounded value "<0.01" (unseen layout); SI units |
| `holdout/h02-corniche-en-photo.jpg` | holdout | T5 | English | Phone photo (JPG) | conventional | Phone photo JPG (unseen layout); Thousands separators |
| `holdout/h03-pins-fr-scan.pdf` | holdout | T6 | French | Scan PDF (image only) | conventional | Scan PDF, French mass units (g/L, mg/L); Qualitative result (Négatif); Previous results printed inline (unseen layout) |
| `holdout/h04-tallet-ar-scan-si.pdf` | holdout | T7 | Arabic (RTL, Latin test names) | Scan PDF (image only) | SI | Arabic scan PDF with Current / Previous columns (unseen layout); SI units; Arabic flag words |
| `holdout/h05-tallet-ar-photo-family.png` | holdout | T7 | Arabic (RTL, Latin test names) | Phone photo (PNG) | conventional | Family-member report (Nour Haddad) as a phone photo; Qualitative results (Negative, Trace) |
| `holdout/h06-pins-fr-text-critical.pdf` | holdout | T6 | French | Text PDF | conventional | Critical flag with urgent lab comment (unseen layout); Table runs across two pages; Thousands separated by spaces |
| `holdout/h07-arz-en-photo-prevfirst.jpg` | holdout | T9 | English | Phone photo (JPG) | conventional | Previous column printed BEFORE the current result (unseen layout); Flags in brackets after the value, e.g. "(H)"; Phone photo JPG; Comma thousands separators |
| `holdout/h08-mimosa-fr-scan-twocol.pdf` | holdout | T10 | French | Scan PDF (image only) | conventional | Results in two side-by-side panels on one page (unseen layout); Text ranges "inf. à 5,0" and "sup. à 0,40"; Scan PDF, French mass units (g/L, mg/L); Ambiguous date 07/09/2026 |
| `holdout/h09-nakhla-ar-photo-cumulative.jpg` | holdout | T11 | Arabic (RTL, English and Arabic test-name columns) | Phone photo (JPG) | conventional | Arabic name in its own column beside the English name column (unseen layout); Reference range printed before the result; Previous then Current at the far side; Bounded value "< 0.5" (current) next to a flagged previous value; Dotted dates 14.10.2026; Phone photo JPG tilted about 8.5° with perspective and uneven light |
| `holdout/h10-cedarvale-en-scan-unitcell.pdf` | holdout | T12 | English | Scan PDF (image only) | mixed | Units printed inside the result cell, e.g. "5.4 mmol/L" (unseen layout); Flags as words in a separate Comment column ("Above range", "Below range"); Ranges written "Up to 200" and "Above 40"; Comma thousands separators inside the result cell (11,450 /µL; 1,105 pg/mL); Mixed SI and conventional units on one report; Scan PDF (image only) |
| `holdout/h11-glycines-fr-photo-cumul.png` | holdout | T13 | French | Phone photo (PNG) | SI | Two-sheet cumulative report squeezed onto one page, sheet header repeated mid-page (unseen layout); Arrows ↑/↓ beside the value instead of H/L; Ranges in brackets, e.g. "[3,5 - 5,0]"; Bounded value "<1,0"; qualitative result (Non détecté); Previous column with its date (03/06/2026); Long French dates "14 novembre 2026, 08:10"; Phone photo PNG tilted about 6° with a shadow across one corner |
| `holdout/h12-northgate-en-scan-panels.pdf` | holdout | T14 | English | Scan PDF (image only) | conventional | Results grouped in a bordered box per test panel (unseen layout); Reference range printed under the value on a second line; Status words HI / LO in a right-hand column; Bounded value "> 90" (eGFR); Month-first dates "Nov 20, 2026"; Scan PDF (image only) |

## Special cases and where to find them

| Case | Reports |
| --- | --- |
| Current / Previous / Reference range columns | t02, t10, t12 (tune); h03, h04, h05, h06, h07 (Previous printed before Current), h09 (range first, Previous then Current), h11 (Previous with its date at the far right) (holdout) |
| Bounded value `<0.01` | t03 (tune, scan); h01 (holdout); `< 0.5` in h09 (holdout, photo); `<1,0` in h11 (holdout, photo); `> 90` in h12 (holdout, scan) |
| Ranges `3.5 - 5.0` and `< 200` | t01 (and most others) |
| Ambiguous date `04/05/2025` (DD/MM, 4 May) | t04; also `03/06/2025` in h06, `07/09/2026` in h08 |
| Table running across two pages | t02 (Clinical chemistry section splits); h06 (Biochimie splits) |
| Mixed PDF: text page + image page | t11 |
| Image-only scan PDF | t03, t14 (tune); h03, h04, h08, h10, h12 (holdout) |
| Phone photos | t06 (JPG), t08 (PNG), t12 (HEIC), t13 (JPG, tilted about 16°), t15 (JPG) (tune); h02, h05, h07, h09 (JPG, tilted about 8.5°), h11 (PNG, tilted about 6°, shadow across one corner) (holdout) |
| HEIC photo (iPhone format) | t12 |
| Heavily tilted photo (about 16° plus strong perspective) | t13 |
| Mostly-Arabic report (Arabic test names, Western digits) | t14 |
| Two side-by-side result panels | h08 |
| Text ranges `inf. à 5,0`, `sup. à 0,40` | h08 |
| Flags in brackets after the value, e.g. `(H)` | h07 |
| Arabic test name in its own column beside the English name | h09 |
| Dotted dates `14.10.2026` | h09 |
| Units inside the result cell, e.g. `5.4 mmol/L` (truth keeps `value` and `unit` apart) | h10 |
| Flags as words in a separate column (`Above range`, `Below range`) | h10 |
| Ranges `Up to 200` and `Above 40` | h10 |
| Mixed SI and conventional units on one report | h10 |
| Two-sheet cumulative report squeezed onto one page (sheet header repeated mid-page) | h11 |
| Arrows `↑` / `↓` as flags | t08, t13 (separate column); h11 (beside the value) |
| Ranges in brackets, e.g. `[3,5 - 5,0]` | h11 |
| Results in a bordered box per test panel | h12 |
| Reference range printed under the value on a second line | h12 |
| Status words `HI` / `LO` | h12 |
| Amended report superseding an earlier one (same accession, "AMENDED") | t07a (original) and t07b (amended); t01 (original) and t15 (amended phone photo, Triglycerides 135 -> 162) |
| Two genuine same-day draws, same value, different times | t09a (07:40) and t09b (16:15), glucose 112 mg/dL |
| Family-member report (different patient) | t10 and h05 (Nour Haddad; everything else is Rami Haddad) |
| Critical flag with urgent lab comment | t06 (potassium 6.8); h06 (glycémie 4,52 g/L) |
| Qualitative results (Negative, Trace, Négatif, سلبي, Non détecté) | t05, t14, h03, h05, h11 |
| Decimal commas and space thousands separators | t04, t08, t13, h03, h06, h08, h11 (decimal commas) |
| Comma thousands separators | t02, t11, t12, h02, h07, h10 |
| SI units | t03, t04, t08, t13, h01, h04, h11; mixed SI and conventional in h10; conventional elsewhere (French g/L in h03, h06, h08) |

## Ground truth format

Each `truth/<id>.json` holds: `lab`, `patient` (with `isMainProfile`), `accession`, `collection` and `report` (ISO date, time and the text exactly as printed),
`previousResultsDate`, `amended`, `ambiguousDate`, `comments`, `imagePages`, `specialCases` and `rows`.

Each row: `page`, `section`, `label` (as printed; `labelAlt` for the Arabic name under it), `current` (false = a value from the Previous column),
`date` (collection date it belongs to), `value` (text exactly as printed, e.g. `<0.01`, `7 800`, `5,6`, `Trace`), `comparator` (`<`, `>` or null),
`number` (the parsed number, decimal point, null for qualitative), `unit`, `reference` (as printed; null on Previous rows, which share the current row's range),
`flag` (as printed: H, L, HH, ↑, ▲ High, مرتفع ...) and `flagKind` (high, low, critical_high, critical_low, abnormal, or null).

## Not generated

- Phone photos are simulated (rotation 2-8.5°, or about 16° with strong perspective in t13; uneven lighting, a corner shadow in h11, off-white paper, slight blur, noise); they are not real camera captures.
- HEIC (t12) is encoded by Windows' own HEIF encoder (`tools/samples/heic-encode.ps1`, WinRT), so it needs the Microsoft HEIF Image and HEVC Video Extensions; it is a real HEIC file (`ftypheic`, HEVC), but not an iPhone capture (no EXIF, no depth or live-photo data).
