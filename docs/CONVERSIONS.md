# Unit conversions

Code: `src/core/units.ts` (spelling, conversion, precision) and `src/core/conversion-rules.ts` (the versioned rule table, `RULES_VERSION = 2`). Tests: `tests/unit/units.test.ts`.

Every factor below was looked up on 2026-12-11 (version 1 rules) or 2026-12-12 (version 2 additions) from the source shown. None comes from memory. To change a rule, look the value up again, update the rule and its `version`, raise `RULES_VERSION`, and update this page in the same commit.

## Spelling

`normaliseUnit(printed)` returns a UCUM-compatible spelling, or null when the unit is not recognised. These are the same spellings the catalogue uses for `defaultUnit`.

| Printed | Canonical |
| --- | --- |
| mg/dl, mg%, mg/100ml | mg/dL |
| g/l, g/L | g/L |
| umol/l, µmol/L, μmol/L | umol/L |
| mcg/dL, µg/dL | ug/dL |
| 10^3/µL, 10*3/uL, 10³/µL, K/uL, K/mm³, 10^3/mm3 | 10*3/uL |
| 10^6/µL, M/uL, M/mm³, M/mm3 | 10*6/uL |
| /µL, /mm³, cells/µL, cells/mm3 | /uL |
| x10^9/L, ×10⁹/L, G/L | 10*9/L |
| IU/L, UI/L | [IU]/L |
| IU/mL, UI/mL | [IU]/mL |
| mIU/L, mUI/L | m[IU]/L |
| mIU/mL, mUI/mL | m[IU]/mL |
| µIU/mL, µUI/mL, uUI/mL | u[IU]/mL |
| U/L, U/mL, kU/L | U/L, U/mL, kU/L |
| µkat/L, ukat/l, nkat/L | ukat/L, nkat/L |
| mEq/L, meq/l | meq/L |
| ng/dl, pg/ml, µg/l, mmol/l | ng/dL, pg/mL, ug/L, mmol/L |
| mm, mm/h, mm/hr, mm/1h, mm/1st hour (ESR) | mm/h |
| mg/g, mg/g creat | mg/g |
| mg/mmol, mg/mmol creat | mg/mmol |
| g/24h, mg/24h, mg/24 hr | g/(24.h), mg/(24.h) |
| /HPF, /hpf | /[HPF] |
| % (NGSP), %, % DCCT | % |
| mmol/mol, mmol/mol Hb | mmol/mol |
| mL/min/1.73m² | mL/min/{1.73_m2} |

Case matters in one place: `G/L` is giga per litre (a cell count), but `g/L` is grams per litre.

## Plain scaling

Units of the same kind convert by their metric prefixes alone. No analyte information is needed. Rules: `scale-mass`, `scale-molar`, `scale-count`, `scale-iu`, `scale-enzyme`.

- Source: UCUM, Table 1 §27 (metric prefixes) and the definitions of `10*` and `%`. https://ucum.org/ucum
- Examples: g/L ↔ mg/dL (×100), ng/mL = ug/L, 10*3/uL = 10*9/L, 10*6/uL = 10*12/L, 1 mm3 = 1 uL, m[IU]/mL = [IU]/L.
- IU and enzyme U are separate kinds in general. The only bridge is the enzyme rule below.
- Rules `scale-eq`, `scale-per-creatinine-mass`, `scale-per-creatinine-molar` and `scale-mass-per-day` scale meq/L, mg/g, mg/mmol and g/(24.h) ↔ mg/(24.h) the same way.

## Enzyme activity: IU = U, and katal

- `enzyme-iu-is-u`: for enzyme tests only, an enzyme "international unit" is the enzyme unit U, so [IU]/L = U/L (factor 1). Both are 1 µmol of substrate per minute.
  - UCUM Table 19 (§45): U = 1 umol/min, kat = 1 mol/s. UCUM lists [IU] as an arbitrary unit with no fixed relation, which is why this bridge is limited to enzymes. https://ucum.org/ucum
  - IUPAC Technical Report (Dybkær 2001), "Unit 'katal' for catalytic activity", Pure Appl. Chem. 73:927: the IUB "(enzyme) unit" = 1 µmol/min = 16.67 nkat. https://doi.org/10.1351/pac200173060927
  - GPnotebook, enzyme kinetics measurement: enzyme activity "is expressed in International Units per litre (IU/l)", the amount that metabolises 1 µmol of substrate per minute. https://gpnotebook.com/en-GB/pages/general-information/enzyme-kinetics/measurement
- The enzyme tests are the exported set `ENZYME_TESTS` in `conversion-rules.ts`: alt, ast, alp, ggt, ldh, ck, ck-mb, amylase, lipase, cholinesterase. The catalogue can add ids to it, or a caller can pass `{ enzyme: true }` to `convertMeasure`, `convertRange` or `unitChoices`.
- Hormone IU (TSH, LH, FSH, insulin, prolactin) are WHO biological standards, not enzyme units. They never convert to U, katal or mass.
- `enzyme-u-katal`: 1 U = 1 µmol/min = 10⁻⁶ mol ÷ 60 s = (1/60) µkat. So 1 U/L = 0.016667 µkat/L and 1 µkat/L = 60 U/L. Sources: the UCUM and IUPAC entries above. Example: ALT 60 U/L = 1.00 µkat/L. IU/L → µkat/L for an enzyme uses both rules (`enzyme-iu-is-u+enzyme-u-katal`).

## Equivalents ↔ moles (valence)

mmol/L = meq/L ÷ valence. UCUM Table 19 (§45) defines eq = 1 mol and says "1 eq of Na+ ions is 1 mol, but 1 eq of Ca++ ions is 0.5 mol" (https://ucum.org/ucum). Each ion's charge is from its PubChem page.

| Rule id | Test | Ion | Valence | Charge source |
| --- | --- | --- | --- | --- |
| sodium-valence | sodium | Na+ | 1 | https://pubchem.ncbi.nlm.nih.gov/compound/923 |
| potassium-valence | potassium | K+ | 1 | https://pubchem.ncbi.nlm.nih.gov/compound/813 |
| chloride-valence | chloride | Cl- | 1 | https://pubchem.ncbi.nlm.nih.gov/compound/312 |
| bicarbonate-valence | bicarbonate | HCO3- | 1 | https://pubchem.ncbi.nlm.nih.gov/compound/769 |
| calcium-valence | calcium | Ca2+ | 2 | https://pubchem.ncbi.nlm.nih.gov/compound/271 |
| magnesium-valence | magnesium | Mg2+ | 2 | https://pubchem.ncbi.nlm.nih.gov/compound/888 |

Calcium and magnesium also have molar-mass rules, so meq/L → mg/dL works for them in two steps (`calcium-valence+calcium-aw`): 5.0 meq/L = 2.50 mmol/L = 10.0 mg/dL. Any other test in meq/L gets an error.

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
| calcium-aw | calcium, calcium-corrected | Calcium | 40.08 | https://pubchem.ncbi.nlm.nih.gov/compound/5460341 |
| iron-aw | iron, tibc | Iron | 55.84 | https://pubchem.ncbi.nlm.nih.gov/compound/23925 |
| magnesium-aw | magnesium | Magnesium | 24.305 | https://pubchem.ncbi.nlm.nih.gov/compound/5462224 |
| phosphorus-aw | phosphorus | Phosphorus (as P) | 30.974 | https://pubchem.ncbi.nlm.nih.gov/compound/5462309 |
| uric-acid-mw | uric-acid | Uric acid C5H4N4O3 | 168.11 | https://pubchem.ncbi.nlm.nih.gov/compound/1175 |
| bilirubin-mw | bilirubin-total, -direct, -indirect | Bilirubin C33H36N4O6 | 584.7 | https://pubchem.ncbi.nlm.nih.gov/compound/5280352 |
| testosterone-total-mw | testosterone-total | Testosterone C19H28O2 | 288.4 | https://pubchem.ncbi.nlm.nih.gov/compound/6013 |
| testosterone-free-mw | testosterone-free | Testosterone C19H28O2 | 288.4 | https://pubchem.ncbi.nlm.nih.gov/compound/6013 |
| estradiol-mw | estradiol | Estradiol C18H24O2 | 272.4 | https://pubchem.ncbi.nlm.nih.gov/compound/5757 |
| progesterone-mw | progesterone | Progesterone C21H30O2 | 314.5 | https://pubchem.ncbi.nlm.nih.gov/compound/5994 |
| cortisol-mw | cortisol | Cortisol C21H30O5 | 362.5 | https://pubchem.ncbi.nlm.nih.gov/compound/5754 |
| dhea-s-mw | dhea-s | Dehydroepiandrosterone sulfate C19H28O5S | 368.5 | https://pubchem.ncbi.nlm.nih.gov/compound/12594 |
| vitamin-b12-mw | vitamin-b12 | Cyanocobalamin C63H88CoN14O14P | 1355.4 | https://pubchem.ncbi.nlm.nih.gov/compound/5311498 |
| folate-mw | folate | Folic acid C19H19N7O6 | 441.4 | https://pubchem.ncbi.nlm.nih.gov/compound/135398658 |
| ft4-mw | ft4 | Thyroxine C15H11I4NO4 | 776.87 | https://pubchem.ncbi.nlm.nih.gov/compound/5819 |
| t4-total-mw | t4-total | Thyroxine C15H11I4NO4 | 776.87 | https://pubchem.ncbi.nlm.nih.gov/compound/5819 |
| ft3-mw | ft3 | Liothyronine (T3) C15H12I3NO4 | 650.97 | https://pubchem.ncbi.nlm.nih.gov/compound/5920 |
| t3-total-mw | t3-total | Liothyronine (T3) C15H12I3NO4 | 650.97 | https://pubchem.ncbi.nlm.nih.gov/compound/5920 |
| homocysteine-mw | homocysteine | L-Homocysteine C4H9NO2S | 135.19 | https://pubchem.ncbi.nlm.nih.gov/compound/91552 |
| ammonia-nh3-mw | ammonia | Ammonia NH3 | 17.031 | https://pubchem.ncbi.nlm.nih.gov/compound/222 |
| lactate-mw | lactate | L-Lactic acid C3H6O3 | 90.08 | https://pubchem.ncbi.nlm.nih.gov/compound/107689 |

Worked examples (tested): testosterone 300 ng/dL = 3.0×10⁻⁶ g/L ÷ 288.4 = 10.4 nmol/L; estradiol 100 pg/mL = 367 pmol/L; cortisol 15 µg/dL = 414 nmol/L; vitamin B12 400 pg/mL = 295 pmol/L; free T4 1.2 ng/dL = 15.4 pmol/L; ammonia 50 µg/dL = 29 µmol/L; lactate 18 mg/dL = 2.0 mmol/L.

Cross-check (not the source of any number): the LabCorp SI conversion table (https://www.labcorp.com/resource/si-unit-conversion-table) lists testosterone ng/dL × 0.0347, estradiol pg/mL × 3.67, progesterone ng/mL × 3.18, cortisol µg/dL × 27.6, B12 ng/mL × 738, folate ng/mL × 2.265, T4 µg/dL × 12.9, T3 ng/dL × 0.0154, lactic acid mg/dL × 0.111 and ammonia µg/dL × 0.59. All match the masses above. Its DHEA-S factor (0.026) is slightly lower than 10 ÷ 368.5 = 0.0271; HealthLine uses the PubChem mass.

Notes:
- **BUN** stays a separate test from **urea**, and no rule converts one into the other. BUN in mg/dL converts only to mmol/L of urea.
- **Vitamin D** uses the D3 molar mass, which is what labs use for total 25-OH vitamin D. D2 has a different mass, so a D2-only result would need its own rule.
- **Vitamin B12** uses cyanocobalamin (1355.4, PubChem CID 5311498), the form B12 assays are calibrated with and the mass behind the usual 738 pmol/L per ng/mL. The forms in blood, methylcobalamin (1344.4) and hydroxocobalamin (1346.4), are under 1% lighter. PubChem's "cobalamin" entry (CID 73415824, 1329.3) has no upper ligand, so it was not used.
- **Folate** uses folic acid (441.4), the usual calibrator. Serum folate is mostly 5-methyltetrahydrofolate, which has a different mass, so results are traceable to the folic-acid convention, as labs report them.
- **Ammonia** mass is taken as NH3 (17.031), not as nitrogen (14.007). This matches the LabCorp table above (µg/dL × 0.59 = µmol/L). A lab that reports "ammonia nitrogen" would need a separate rule.
- **Lactate** uses lactic acid's mass (90.08), as SI tables do (× 0.111). The lactate ion is 89.07, about 1% lighter.
- **Haemoglobin** has no g/dL ↔ mmol/L rule. The usual factor (0.6206) assumes the Hb monomer (about 16 114 g/mol), but no standards-body source for that convention was found on 2026-12-12, so it was left out.
- **Ferritin** is converted by plain scaling only (ng/mL = ug/L). There is no molar rule, so asking for pmol/L returns an error.

## Ratio to urine creatinine

`urine-acr-creatinine-mw` (urine-acr): mg/mmol = mg/g × 113.12 ÷ 1000 (× 0.11312). Derivation: 1 g of creatinine is 1000 ÷ 113.12 = 8.840 mmol, so "per gram of creatinine" ÷ 8.840 = "per mmol of creatinine". Creatinine C4H7N3O, 113.12 g/mol, https://pubchem.ncbi.nlm.nih.gov/compound/588. Example: 30 mg/g = 3.4 mg/mmol. Shown to 0 decimals in mg/g and 1 in mg/mmol.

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

## No rule on purpose

These pairs have no fixed factor. HealthLine refuses them with one plain sentence (the `NO_RULES` table in `conversion-rules.ts`). Plain scaling inside one kind (mg/dL ↔ mg/L, ng/mL ↔ ug/L, µIU/mL ↔ mIU/L) still works.

| Id | Test | Refused pair | Why | Source |
| --- | --- | --- | --- | --- |
| lpa-no-mass-molar | lpa | mg/dL ↔ nmol/L | The factor depends on apo(a) isoform size and the assay. The EAS panel "does not recommend using a standard factor to convert between mg/dL and nmol/L". | Kronenberg et al., EAS consensus statement, Eur Heart J 2022;43:3925–3946. https://doi.org/10.1093/eurheartj/ehac361 |
| prolactin-no-mass-iu | prolactin | ng/mL ↔ mIU/L | The WHO prolactin standard is defined in IU per ampoule (no mass), calibrated against the previous standard, and that standard is not commutable between methods. The factor depends on the standard and assay. | NIBSC/WHO 4th IS 83/573 instructions for use, https://nibsc.org/documents/ifu/83-573.pdf; Saleem et al., Clin Biochem Rev 2018;39:3–16, https://pubmed.ncbi.nlm.nih.gov/30072818/ |
| insulin-no-iu-molar | insulin-fasting, insulin | µIU/mL ↔ pmol/L | Two factors are in use (6.00 and 6.945 pmol/L per µIU/mL), so the result depends on which one was assumed. | Knopp, Holder-Pearson, Chase, J Diabetes Sci Technol 2019;13:597–600. https://doi.org/10.1177/1932296818805074 |

## Errors

When a conversion can't be done, the functions return `{ error }`: one plain sentence saying what is missing. That happens when a unit isn't recognised, when converting mass ↔ molar for a test with no molar-mass rule, or when the two units are different kinds. Callers keep the original value and leave it off the combined chart.

`unitChoices(testId, units)` lists only units that every given result can reach. It starts with the analyte's usual units, then adds the results' own units. Tests with no analyte rule also get plain-scaling partners (10*3/uL ↔ 10*9/L, ng/mL ↔ ug/L, g/dL ↔ g/L).
