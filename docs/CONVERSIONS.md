# Unit conversions

Code: `src/core/units.ts` (spelling, conversion, precision) and `src/core/conversion-rules.ts` (the versioned rule table, `RULES_VERSION = 1`). Tests: `tests/unit/units.test.ts`.

Every factor below was looked up on 2026-12-11 from the source shown. None comes from memory. To change a rule, look the value up again, update the rule and its `version`, raise `RULES_VERSION`, and update this page in the same commit.

## Spelling

`normaliseUnit(printed)` returns a UCUM-compatible spelling, or null when the unit is not recognised. These are the same spellings the catalogue uses for `defaultUnit`.

| Printed | Canonical |
| --- | --- |
| mg/dl, mg%, mg/100ml | mg/dL |
| g/l, g/L | g/L |
| umol/l, µmol/L, μmol/L | umol/L |
| mcg/dL, µg/dL | ug/dL |
| 10^3/µL, 10*3/uL, 10³/µL, K/uL, 10^3/mm3 | 10*3/uL |
| x10^9/L, ×10⁹/L, G/L | 10*9/L |
| IU/L, UI/L | [IU]/L |
| mIU/L, mUI/L | m[IU]/L |
| µIU/mL, µUI/mL | u[IU]/mL |
| % (NGSP), %, % DCCT | % |
| mmol/mol, mmol/mol Hb | mmol/mol |
| mL/min/1.73m² | mL/min/{1.73_m2} |

Case matters in one place: `G/L` is giga per litre (a cell count), but `g/L` is grams per litre.

## Plain scaling

Units of the same kind convert by their metric prefixes alone. No analyte information is needed. Rules: `scale-mass`, `scale-molar`, `scale-count`, `scale-iu`, `scale-enzyme`.

- Source: UCUM, Table 1 §27 (metric prefixes) and the definitions of `10*` and `%`. https://ucum.org/ucum
- Examples: g/L ↔ mg/dL (×100), ng/mL = ug/L, 10*3/uL = 10*9/L, 10*6/uL = 10*12/L, 1 mm3 = 1 uL, m[IU]/mL = [IU]/L.
- IU and enzyme U are kept as separate kinds, so there is no IU/L ↔ U/L rule yet.

## Analyte rules: mass ↔ molar

mol/L = (g/L) ÷ molar mass. For example, mg/dL → mmol/L = × 10 ÷ M.

| Rule id | Catalogue tests | Substance | M (g/mol) | Source |
| --- | --- | --- | --- | --- |
| glucose-mw | glucose-fasting, glucose-random | D-Glucose C6H12O6 | 180.16 | https://pubchem.ncbi.nlm.nih.gov/compound/5793 |
| cholesterol-mw | cholesterol-total, hdl, ldl, non-hdl | Cholesterol C27H46O | 386.7 | https://pubchem.ncbi.nlm.nih.gov/compound/5997 |
| triglycerides-mw | triglycerides | Triolein C57H104O6 (the usual reference triglyceride) | 885.4 | https://pubchem.ncbi.nlm.nih.gov/compound/5497163 |
| creatinine-mw | creatinine | Creatinine C4H7N3O | 113.12 | https://pubchem.ncbi.nlm.nih.gov/compound/588 |
| urea-mw | urea | Urea CH4N2O | 60.056 | https://pubchem.ncbi.nlm.nih.gov/compound/1176 |
| bun-n2 | bun | Urea nitrogen: 2 N per urea (N2) | 28.014 | https://pubchem.ncbi.nlm.nih.gov/compound/947 (with urea's formula from CID 1176) |
| vitamin-d-25oh-mw | vitamin-d | 25-Hydroxyvitamin D3 C27H44O2 | 400.6 | https://pubchem.ncbi.nlm.nih.gov/compound/5283731 |
| calcium-aw | calcium | Calcium | 40.08 | https://pubchem.ncbi.nlm.nih.gov/compound/5460341 |
| iron-aw | iron, tibc | Iron | 55.84 | https://pubchem.ncbi.nlm.nih.gov/compound/23925 |
| magnesium-aw | magnesium | Magnesium | 24.305 | https://pubchem.ncbi.nlm.nih.gov/compound/5462224 |
| phosphorus-aw | phosphorus | Phosphorus (as P) | 30.974 | https://pubchem.ncbi.nlm.nih.gov/compound/5462309 |
| uric-acid-mw | uric-acid | Uric acid C5H4N4O3 | 168.11 | https://pubchem.ncbi.nlm.nih.gov/compound/1175 |
| bilirubin-mw | bilirubin-total, -direct, -indirect | Bilirubin C33H36N4O6 | 584.7 | https://pubchem.ncbi.nlm.nih.gov/compound/5280352 |

Notes:
- **BUN** stays a separate test from **urea**, and no rule converts one into the other. BUN in mg/dL converts only to mmol/L of urea.
- **Vitamin D** uses the D3 molar mass, which is what labs use for total 25-OH vitamin D. D2 has a different mass, so a D2-only result would need its own rule.
- **Ferritin** is converted by plain scaling only (ng/mL = ug/L). There is no molar rule, so asking for pmol/L returns an error.

## Analyte rules: equations

HbA1c is converted with the IFCC-NGSP master equation, not a plain factor. Source: NGSP, "IFCC Standardization of HbA1c", Table 2, https://ngsp.org/ifccngsp.asp

- `hba1c-ngsp-to-ifcc`: IFCC (mmol/mol) = 10.93 × NGSP (%) − 23.50
- `hba1c-ifcc-to-ngsp`: NGSP (%) = 0.09148 × IFCC (mmol/mol) + 2.152

Results are rounded to 0 decimals in mmol/mol and 1 decimal in %. For these rules, `ConversionInfo.factor` holds the slope, and the full equation is in `source`.

## Precision and comparators

- **Comparators are kept.** `<0.2 mg/dL` becomes `<17.7 umol/L`. Every rule is increasing, so the direction never flips.
- **Power-of-ten scaling** only moves the decimal point: 4.2 g/dL → 42 g/L, and 0,70 g/L → 70 mg/dL.
- **Other factors** keep the printed number of significant figures, with at least 3. The result is then limited to the number of decimals labs print for that unit (`maxDecimals` in each rule). So 90 mg/dL → 5.0 mmol/L, 1.0 mg/dL → 88.4 umol/L, and 30 ng/mL → 74.9 nmol/L.
- **Reverse conversions** can show one more digit than the other lab printed. For example, 88.4 umol/L → 1.00 mg/dL: three significant figures in, three out.
- **Ranges:** each bound is converted with the decimals printed in the range text, and the text is rebuilt. "70 - 100" becomes "3.9 - 5.6". "< 200" becomes "< 5.17", so a strict bound stays strict. "≤", "up to" and "ou égal" become "≤". "supérieur à" becomes ">". An open end stays open.

## Errors

When a conversion can't be done, the functions return `{ error }`: one plain sentence saying what is missing. That happens when a unit isn't recognised, when converting mass ↔ molar for a test with no molar-mass rule, or when the two units are different kinds. Callers keep the original value and leave it off the combined chart.

`unitChoices(testId, units)` lists only units that every given result can reach. It starts with the analyte's usual units, then adds the results' own units. Tests with no analyte rule also get plain-scaling partners (10*3/uL ↔ 10*9/L, ng/mL ↔ ug/L, g/dL ↔ g/L).
