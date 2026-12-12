// The silent OCR check (now src/main/ai/ocr-check.ts) as measured by ai-rows-real.test.ts, plus the synthetic
// misreads used to measure what each rule would catch when the AI itself made no reading errors. Not a test file.
import { compact } from '../../src/main/ai/ocr-check'
export { CLEAR, compact, ocrCheck, type OcrCheckResult as CheckResult } from '../../src/main/ai/ocr-check'

// ---------------------------------------------------------------------------
// Synthetic misreads of correct AI rows: a digit swapped for a look-alike, or a unit swapped for a near unit.

const DIGIT: Record<string, string> = { '0': '8', '1': '7', '2': '7', '3': '8', '4': '9', '5': '6', '6': '5', '7': '1', '8': '3', '9': '4' }
const UNIT: Record<string, string> = {
  'mmol/l': 'µmol/L',
  'umol/l': 'mmol/L',
  'g/dl': 'g/L',
  'g/l': 'g/dL',
  'mg/l': 'mg/dL',
  'mg/dl': 'mg/L',
  '%': 'mmol/mol',
  'mui/l': 'mUI/mL',
  'miu/l': 'mIU/mL',
  'u/l': 'mU/L',
  'ui/l': 'mUI/L',
  'ng/ml': 'pg/mL',
  'pg/ml': 'ng/mL',
  'ug/l': 'mg/L',
  'fl': 'pg',
  'pg': 'fL'
}

/** The last digit swapped for a look-alike ("6,2" -> "6,7"); null when the value has no digit. */
export function misreadDigit(value: string): string | null {
  for (let i = value.length - 1; i >= 0; i--) if (DIGIT[value[i]]) return value.slice(0, i) + DIGIT[value[i]] + value.slice(i + 1)
  return null
}

/** A near unit ("mmol/L" -> "µmol/L"); null when none is listed. */
export function misreadUnit(unit: string | null): string | null {
  if (!unit) return null
  return UNIT[compact(unit)] ?? null
}
