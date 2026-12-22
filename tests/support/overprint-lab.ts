// TEST DATA ONLY: an invented four-page lab report that copies the layout tricks of a real lab's text PDFs
// (seen 2026-12-16), with made-up values and a made-up patient:
// - every reference range is drawn twice, 0.2 pt apart (a faux-bold overprint);
// - the H/L flag sits in its own narrow column with no heading, and the unit column has no heading either;
// - rows without a unit print "." in the unit column;
// - some ranges are printed as labelled levels over several lines ("Desirable: < 200 / Borderline ... / High ...");
// - urine results are words ("Negative", "Clear Amber", "Rare") and microscopy results are ranges ("0 - 2" /HPF).
import { pdfBytes } from '../../src/renderer/src/dev/fixturePdf'

const PAGE_H = 842
interface PdfLine {
  x: number
  y: number
  size: number
  bold: boolean
  text: string
}

export type Row =
  | { section: string }
  | { sub: string }
  | { note: string }
  | { name: string; indent?: boolean; value: string; flag?: 'H' | 'L'; unit: string; ref?: string | string[]; overprint?: boolean }

const width = (text: string, size: number) => text.length * size * 0.5

export const OVERPRINT_PAGES: Row[][] = [
  [
    { section: 'HEMATOLOGY' },
    { sub: 'COMPLETE BLOOD COUNT (CBC)' },
    { name: 'WBCs', value: '3.6', flag: 'L', unit: 'k/mm3', ref: '4 - 10' },
    { name: 'Neut.', indent: true, value: '56', unit: '%', ref: '40 - 65' },
    { name: 'Lymph.', indent: true, value: '42', flag: 'H', unit: '%', ref: '25 - 40' },
    { name: 'Mon.', indent: true, value: '2', unit: '%', ref: '2 - 8' },
    { name: 'Eos.', indent: true, value: '0', unit: '%', ref: '0 - 4' },
    { name: 'Baso.', indent: true, value: '0', unit: '%', ref: '0 - 1' },
    { name: 'RBCs', value: '5.08', unit: 'mil/mm3', ref: '4.5 - 6.5' },
    { name: 'Hb', indent: true, value: '15.6', unit: 'g/dl', ref: '13 - 18' },
    { name: 'Ht', indent: true, value: '46', unit: '%', ref: '40 - 54' },
    { name: 'MCV', indent: true, value: '91', unit: 'fl', ref: '80 - 96' },
    { name: 'MCH', indent: true, value: '33', flag: 'H', unit: 'pg', ref: '27 - 32' },
    { name: 'MCHC', indent: true, value: '34', unit: 'g/dl', ref: '30 - 35' },
    { name: 'RDW', indent: true, value: '13.8', unit: '%', ref: '10 - 15' },
    { name: 'Platelets', value: '141', flag: 'L', unit: 'k/mm3', ref: '150 - 400' },
    { sub: 'ESR' },
    { name: 'ESR - 1hr.', value: '4', unit: 'mm', ref: '0 - 15' },
    { section: 'BIOCHEMISTRY' },
    {
      name: 'Glucose Fasting',
      value: '93',
      unit: 'mg/dl',
      ref: ['Fasting Nl.: 70 - 110', 'Fasting Impaired: 110 - 125', 'Fasting Diab.: > 125', 'Post Prandial: < 140'],
      overprint: false
    }
  ],
  [
    { section: 'BIOCHEMISTRY' },
    { name: 'HbA1C', value: '5.2', unit: '%', ref: ['Normal: < 5.7', 'Prediabetes: 5.7 - 6.4', 'Diabetes: > 6.4'] },
    { sub: 'KIDNEY PROFILE' },
    { name: 'Urea', value: '31', unit: 'mg/dl', ref: '19 - 44' },
    { name: 'Creatinine', value: '0.94', unit: 'mg/dl', ref: '0.67 - 1.17' },
    { name: 'Uric Acid', value: '5.81', unit: 'mg/dl', ref: '3.4 - 7' },
    { sub: 'ELECTROLYTES' },
    { name: 'Na', value: '139', unit: 'mmol/L', ref: '135 - 145' },
    { name: 'K', value: '4.10', unit: 'mmol/L', ref: '3.5 - 5.1' },
    { name: 'Cl', value: '103', unit: 'mmol/L', ref: '98 - 109' },
    { name: 'CO2', value: '25', unit: 'mmol/L', ref: '22 - 30' },
    { name: 'Ca', value: '9.40', unit: 'mg/dl', ref: '8.6 - 10.2' },
    { name: 'Mg', value: '2.05', unit: 'mg/dl', ref: '1.6 - 2.6' },
    { sub: 'LIPID PROFILE' },
    { name: 'Chol. T', value: '218', flag: 'H', unit: 'mg/dl', ref: ['Desirable: < 200', 'Borderline: 200 - 239', 'High: >= 240'] },
    { name: 'HDL Chol.', value: '47', unit: 'mg/dl', ref: ['Desirable: >=60', 'High Risk: < 40'] },
    { name: 'Chol. T / HDL', value: '4.6', unit: '.', ref: '< 4.97' },
    { name: 'Triglycerides', value: '88', unit: 'mg/dl', ref: '< 200' },
    { name: 'LDL Chol.', value: '153', flag: 'H', unit: 'mg/dl', ref: ['Desirable: < 130', 'Borderline:130 - 159', 'High: >= 160'] },
    { sub: 'LIVER PROFILE' }
  ],
  [
    { section: 'BIOCHEMISTRY' },
    { name: 'SGOT - AST', value: '24', unit: 'U/L', ref: '0 - 40' },
    { name: 'SGPT - ALT', value: '44', flag: 'H', unit: 'U/L', ref: '0 - 41' },
    { name: 'GGT', value: '29', unit: 'U/L', ref: '10 - 71' },
    { sub: 'ANEMIA Profile' },
    { name: 'Fe = Iron', value: '102', unit: 'ug/dl', ref: '33 - 193' },
    { name: 'Ferritin', value: '156', unit: 'ng/ml', ref: '30 - 400' },
    { sub: 'SERUM PROTEINS Profile' },
    { name: 'CRP = C Reactive Protein', value: '2', unit: 'mg/L', ref: '0 - 5' },
    { section: 'IMMUNOLOGY' },
    { sub: 'HORMONES' },
    { name: 'TSH', value: '1.94', unit: 'uIU/ml', ref: '0.27 - 4.2' },
    { name: 'FT4', value: '1.31', unit: 'ng/dl', ref: '0.93 - 1.7' },
    { sub: 'VITAMINS' },
    { name: 'Vit. B12', value: '512', unit: 'pg/ml', ref: '208 - 963.5' },
    { name: 'Vit. D 25-(OH)', value: '81', unit: 'nmol/L', ref: ['Deficiency: < 25', 'Insufficiency: 25 - 74', 'Sufficiency: 75 - 250', 'Toxicity: > 250'] },
    { section: 'URINE MICROSCOPY & CHEMISTRY' },
    { sub: 'URINE ANALYSIS' },
    { name: 'Urine Color', value: 'Clear Amber', unit: '.' },
    { name: 'Sp. Gravity', value: '1020', unit: '.', ref: '1005 - 1025' }
  ],
  [
    { section: 'URINE MICROSCOPY & CHEMISTRY' },
    { name: 'pH', value: '6.0', unit: '.', ref: '5 - 8' },
    { name: 'Leuk. Esterase', value: 'Negative', unit: '.', ref: 'Negative' },
    { name: 'Nitrites', value: 'Negative', unit: '.', ref: 'Negative' },
    { name: 'Prot.', value: 'Negative', unit: '.', ref: 'Negative' },
    { name: 'Glucose', value: 'Negative', unit: '.', ref: 'Negative' },
    { name: 'Ketones', value: 'Negative', unit: '.', ref: 'Negative' },
    { name: 'Urobilinogen', value: 'Normal', unit: '.', ref: 'Normal' },
    { name: 'Bilirubin', value: 'Negative', unit: '.', ref: 'Negative' },
    { name: 'Blood', value: 'Negative', unit: '.', ref: 'Negative' },
    { sub: 'MICROSCOPY' },
    { name: 'RBC', value: '0 - 2', unit: '/ HPF', ref: '0 - 3' },
    { name: 'WBC', value: '2 - 4', unit: '/ HPF', ref: '0 - 3' },
    { name: 'Ep. Cells', value: 'None', unit: '.' },
    { name: 'Bacteria', value: 'Rare', unit: '.' },
    { name: 'Mucus', value: 'None', unit: '.' }
  ]
]

/**
 * The same lab's semen analysis (invented values): times and "3 days" in the result column, a description with a
 * comma ("White, opaque") beside a description range, counts per microscope field ("6-8 / HPF") beside a unit
 * column and range per millilitre, a note that is not a heading, and third-hour results printed as notes.
 */
export const SEMEN_PAGES: Row[][] = [
  [
    { section: 'SEMEN ANALYSIS' },
    { sub: 'CLINICAL DATA' },
    { name: 'Collection Time', value: '9:10', unit: '.', overprint: false },
    { name: 'Examination Time', value: '9:20', unit: '.', overprint: false },
    { name: 'Abstinency', value: '4 days', unit: 'Days' },
    { sub: 'MACROSCOPIC EXAMINATION' },
    { name: 'Appearance', value: 'White, opaque', unit: '.', ref: 'Grey, Opalescent' },
    { name: 'Volume', value: '1.2', flag: 'L', unit: 'ml', ref: '> 1.5' },
    { name: 'pH', value: '8.1', flag: 'H', unit: '.', ref: '7.2 - 7.8' },
    { name: 'Liquefaction', value: '20', unit: 'min', ref: '< 30' },
    { name: 'Viscosity', value: 'Moderate', unit: '.' },
    { sub: 'MICROSCOPIC EXAMINATION' },
    { name: 'Total Sperm Count / ml', value: '35', unit: 'million', ref: '> 20' },
    { note: 'Spermatids: Around 5,000,000' },
    // The test font is wider than the lab's: "million/ml" would run into the range column, so "mil/ml" here.
    { name: 'WBC', value: '6-8 / HPF', unit: 'mil/ml', ref: '< 1' },
    { name: 'RBC', value: '0-2 / HPF', unit: 'mil/ml', ref: 'None' },
    { sub: 'MOTILITY, First Hour' },
    { name: 'Progressive Motility', value: '45', flag: 'L', unit: '%', ref: '> 50' },
    { name: 'Non Motile', value: '30', unit: '%' },
    { note: 'Motility, Third Hour:' },
    { note: 'Progressive Motility: 20%' },
    { note: 'Non Motile: 50%' },
    { sub: 'MORPHOLOGY' },
    { name: 'Normal Forms', value: '60', unit: '%', ref: '> 34' }
  ]
]

/** Lines of one page, in PDF coordinates (baseline from the bottom). `top` is measured from the top, as on screen. */
function pageLines(rows: Row[], last: boolean): PdfLine[] {
  const out: PdfLine[] = []
  const at = (x: number, top: number, size: number, bold: boolean, text: string) => out.push({ x, y: PAGE_H - top, size, bold, text })
  // Patient block and column names.
  at(240, 120, 10, false, 'Patient:')
  at(300, 120, 10, true, 'Mr. Karim Nassar')
  at(240, 138, 10, false, 'Case No.:')
  at(300, 138, 10, true, 'O_21_0417')
  at(240, 156, 10, false, 'Age:')
  at(300, 156, 10, true, '41 Years')
  at(420, 156, 10, false, 'Gender:')
  at(462, 156, 10, true, 'Male')
  at(240, 174, 10, false, 'Physician:')
  at(300, 174, 10, true, 'R. TANNOUS')
  at(240, 192, 10, false, 'Date:')
  at(300, 192, 10, true, '14/03/2021')
  at(400, 192, 10, false, 'Print Date:')
  at(462, 192, 10, true, '15/03/2021')
  at(18, 222, 12, true, 'Test')
  at(201.6, 222, 12, true, 'Result')
  at(336, 222, 12, true, 'Normal Range')
  at(459, 222, 12, true, 'Previous Result')
  let top = 238
  for (const r of rows) {
    if ('section' in r) {
      at(297 - width(r.section, 9.5) / 2, top, 9.5, true, r.section)
      top += 21
      continue
    }
    if ('note' in r) {
      // A note under the rows, indented in the name column ("Progressive Motility: 10%").
      at(57, top, 7.5, false, r.note)
      top += 11.5
      continue
    }
    if ('sub' in r) {
      at(15, top, 8, true, r.sub)
      top += 19.5
      continue
    }
    at(r.indent ? 27.2 : 15, top + 1.2, 8, false, r.name)
    const words = /[A-Za-z]/.test(r.value)
    at(216 - width(r.value, 9) / 2, top + 1.1, 9, true, r.value)
    if (r.flag) at(282.3, top + 0.2, 8, true, r.flag)
    at(296.8, top, 8, false, r.unit)
    const tiers = typeof r.ref === 'string' ? [r.ref] : r.ref ?? []
    tiers.forEach((t, i) => {
      at(336, top - 0.2 + i * 9.9, 8, true, t)
      if (r.overprint !== false) at(336, top + i * 9.9, 8, true, t)
    })
    top += words ? 19.5 : 19.5
  }
  if (last) at(250, top + 10, 9, false, 'End of Report')
  at(15, 712, 9, false, 'Page 1 / 1')
  return out
}

/** The invented report as PDF bytes. */
export function overprintLabPdf(pages: Row[][] = OVERPRINT_PAGES): Uint8Array {
  return new Uint8Array(pdfBytes(pages.map((rows, i) => pageLines(rows, i === pages.length - 1))))
}
