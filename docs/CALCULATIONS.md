# Calculations (Stage 4)

Every number here is worked out by tested code in `src/core`; the language model never does arithmetic.
Only confirmed results on confirmed reports are used. Tests: `tests/unit/derived.test.ts`, `variation.test.ts`, `stage4.test.ts`.

## Calculated values (`src/core/derived.ts`)

Worked out from results of the **same report** (one collection). Inputs are converted to the formula's units by the
verified rules in `src/core/units.ts` only; a bounded input (`<`, `>`), a missing input, or a test printed twice on
that report (also while the second row still waits to be checked) means no value. Ali, N-021: when the lab prints the same value (eGFR 88) HealthLine still shows its own
(91) as a separate "calculated" row and series (`calc:<testId>`). Calculated rows show no lab range and get no
variation verdict.

| Value | Formula | Units | Not calculated when | Source (citation checked on PubMed, 2026-12-12) |
|---|---|---|---|---|
| eGFR | 142 × min(Scr/κ,1)^α × max(Scr/κ,1)^−1.200 × 0.9938^age × 1.012 [female]; κ 0.7/0.9, α −0.241/−0.302 | creatinine mg/dL → mL/min/1.73 m², whole number | under 18; creatinine ≤ 0 | Inker LA et al. N Engl J Med 2021;385:1737-49 (coefficients also on kidney.org and NIDDK) |
| Non-HDL cholesterol | total cholesterol − HDL | both mg/dL (0 dp) or both mmol/L (2 dp) | | NCEP ATP III, Circulation 2002;106:3143-421 |
| LDL (Friedewald) | TC − HDL − TG/5 (mg/dL) or TG/2.2 (mmol/L) | mg/dL or mmol/L | TG above 400 mg/dL / 4.5 mmol/L | Friedewald WT et al. Clin Chem 1972;18:499-502 |
| Triglyceride/HDL ratio | TG ÷ HDL | both mg/dL (the usual convention; the molar ratio differs by 2.29×) | HDL ≤ 0 | McLaughlin T et al. Ann Intern Med 2003;139:802-9 |
| HOMA-IR | fasting glucose (mmol/L) × fasting insulin (µU/mL) ÷ 22.5 | | only the fasting glucose and fasting insulin tests | Matthews DR et al. Diabetologia 1985;28:412-9 |
| AST/ALT ratio | AST ÷ ALT | U/L | ALT ≤ 0 | De Ritis F et al. Clin Chim Acta 1957;2:70-4 |
| Transferrin saturation | iron ÷ TIBC × 100 | both µg/dL or both µmol/L | TIBC ≤ 0 | Elsayed ME et al. Adv Clin Chem 2016;75:71-97 (PubMed 27346617) |
| Corrected calcium | calcium − albumin + 4.0 | calcium mg/dL, albumin g/dL; SI inputs converted, result converts back by the calcium rule | | Payne RB et al. Br Med J 1973;4:643-6 (formula as printed in the PubMed abstract, 4758544) |
| Anion gap | Na − (Cl + HCO3) | mmol/L | | Kraut JA, Madias NE. Clin J Am Soc Nephrol 2007;2:162-74 |

Note on corrected calcium: many labs use the later simplified "+ 0.8 × (4 − albumin)" (or "+ 0.02 × (40 − albumin g/L)").
HealthLine uses Payne's published formula, so a lab-printed corrected calcium may differ slightly; both are shown (N-021).

## Change verdicts (`src/core/variation.ts`)

BUILD.md: say a change exceeds expected variation only when published within-person variation (CVI) and the assay's
imprecision (CVA) both apply. Labs do not print CVA, so Ali chose (N-021) "Use published typical values":
CVA = 0.5 × CVI, the desirable imprecision (Fraser CG et al. Ann Clin Biochem 1997;34:8-12). Every verdict says so.

Limit (log-normal, Fokkema MR et al. Clin Chem 2006;52:1602-3): CVT = √(CVA² + CVI²), σ = √ln(1 + CVT²),
rise limit = e^(1.96·√2·σ) − 1, fall limit = e^(−1.96·√2·σ) − 1. Example: ferritin CVI 12.9% gives +49% / −33%.

CVI values: EFLM Biological Variation Database meta-analysis "within subject" median, read on
https://biologicalvariation.eu/meta_calculations on 2026-12-12 (each value and the EFLM measurand name are in
`BIO_VARIATION`). HbA1c is always judged in % (NGSP, 1.2%), whatever unit is shown: the same change is another
percentage in mmol/mol, so the unit shown would otherwise change the verdict. The basis line says so. Verdicts and
percentages use unrounded values on every screen. Total ALP and NT-proBNP have no
meta-analysis there, so they get no verdict. The EFLM site restricts redistribution of its data; HealthLine keeps
only these values for the owner's own use.

## Baseline and unusual values (`src/core/unusual.ts`)

- Baseline = the earliest exact comparable result; change shown with the number of results and months it spans.
- "Possible decimal slip": 8-12× or 1/12-1/8 of the median of at least 3 other exact comparable results.
- "Unusual for you": more than 3.5 robust SDs (1.4826 × MAD) from that median and at least 50% away from it.
  (Claude's rules, 2026-12-12; a flag never changes a value, it points to the source page.)

## History comparability

A known change of method or sample type between consecutive results starts a new line segment: the points are not
joined and the rate per year uses only the latest segment. An unrecorded method never splits a series. Latest, All
results' "unusual" check and the AI summary use the same segments.
