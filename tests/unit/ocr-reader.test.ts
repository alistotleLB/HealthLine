// The table reader on OCR-style readings (synthetic word boxes, no OCR run), and the OCR page cleaning steps
// that keep table text readable: dotted leader rules and lone dashes in ranges.
import { describe, expect, it } from 'vitest'
import { readReport } from '../../src/main/extract'
import { headerKind } from '../../src/main/extract/layout'
import type { PageReading, TextItem } from '../../src/main/extract/page'
import { eraseDottedRules, cutLines } from '../../src/main/extract/image/segment'
import { makeRaster, type Raster } from '../../src/main/extract/image/raster'
import { CATALOGUE } from '../../src/main/db/catalogue'

const AR = /[؀-ۿ]/
/** One OCR word: x from x0 to x1 on the line centred at y. */
const w = (str: string, x0: number, x1: number, y: number, conf = 0.95, h = 14): TextItem => ({
  str,
  x0,
  x1,
  top: y - 0.6 * h,
  bottom: y + 0.4 * h,
  h,
  arabic: AR.test(str),
  conf
})
const page = (items: TextItem[]): PageReading => ({ page: 1, source: 'ocr', width: 1400, height: 1000, items, meanConf: 0.9 })
const read = (items: TextItem[]) => readReport([page(items)], { catalogue: CATALOGUE })

describe('header words read by OCR', () => {
  it('accepts one misread letter in a column name only when asked (OCR pages)', () => {
    expect(headerKind('RESULY')).toBeNull()
    expect(headerKind('RESULY', true)).toBe('result')
    expect(headerKind('This resuit', true)).toBe('result')
    expect(headerKind('Valeurs usuelles')).toBe('reference')
    expect(headerKind('المجال المرجعي')).toBe('reference')
    // Short words are never guessed.
    expect(headerKind('Tost', true)).toBeNull()
  })

  it('reads a Previous column named over two words on the line above, printed before the current one', () => {
    const r = read([
      w('Last', 400, 440, 90),
      w('result', 447, 500, 90),
      w('Test', 60, 100, 104),
      w('This', 600, 640, 104),
      w('resuit', 647, 700, 104),
      w('Units', 800, 850, 104),
      w('Expected', 950, 1030, 104),
      w('range', 1037, 1085, 104),
      w('Creatinine', 60, 160, 150),
      w('1.08', 402, 440, 150),
      w('1.21', 602, 640, 150),
      w('mg/dL', 800, 860, 150),
      w('0.70', 950, 990, 150),
      w('-', 996, 1002, 150),
      w('1.30', 1010, 1050, 150),
      w('Potassium', 60, 160, 190),
      w('4.4', 402, 430, 190),
      w('4.6', 602, 630, 190),
      w('mmol/L', 800, 870, 190),
      w('3.5', 950, 980, 190),
      w('-', 986, 992, 190),
      w('5.1', 1000, 1030, 190)
    ])
    const crea = r.rows.filter((x) => x.reportedName === 'Creatinine')
    expect(crea.find((x) => x.current)?.value).toBe(1.21)
    expect(crea.find((x) => !x.current)?.value).toBe(1.08)
    expect(crea.find((x) => x.current)?.refText).toBe('0.70 - 1.30')
  })
})

describe('tables printed side by side', () => {
  it('reads each table under a header line that names its columns twice', () => {
    const r = read([
      w('Examen', 60, 130, 100),
      w('Résultat', 300, 370, 100),
      w('Unité', 420, 470, 100),
      w('Normes', 500, 570, 100),
      w('Examen', 700, 770, 100),
      w('Résultat', 950, 1020, 100),
      w('Unité', 1070, 1120, 100),
      w('Normes', 1150, 1220, 100),
      w('Hémoglobine', 60, 180, 150),
      w('15,1', 320, 360, 150),
      w('g/dL', 420, 460, 150),
      w('13,0', 500, 540, 150),
      w('-', 546, 552, 150),
      w('17,0', 558, 598, 150),
      w('TSH', 700, 740, 150),
      w('2,47', 970, 1010, 150),
      w('mUI/L', 1070, 1130, 150),
      w('0,27', 1150, 1190, 150),
      w('-', 1196, 1202, 150),
      w('4,20', 1208, 1248, 150)
    ])
    const hb = r.rows.find((x) => x.reportedName === 'Hémoglobine')
    const tsh = r.rows.find((x) => x.reportedName === 'TSH')
    expect(hb).toMatchObject({ value: 15.1, unit: 'g/dL', refText: '13,0 - 17,0' })
    expect(tsh).toMatchObject({ value: 2.47, unit: 'mUI/L', refText: '0,27 - 4,20' })
  })
})

describe('labels in two languages on one line', () => {
  const header = [w('المرجعي', 160, 220, 100), w('المجال', 228, 280, 100), w('الوحدة', 370, 430, 100), w('النتيجة', 900, 960, 100), w('الفحص', 1300, 1360, 100)]
  it('keeps the Latin name and the Arabic one apart', () => {
    const r = read([...header, w('3.9', 160, 190, 150), w('-', 196, 202, 150), w('5.6', 210, 240, 150), w('mmol/L', 360, 430, 150), w('5.4', 920, 950, 150), w('الصيامي', 1060, 1120, 150), w('السكر', 1128, 1170, 150), w('Glucose', 1190, 1260, 150), w('(fasting)', 1268, 1360, 150)])
    expect(r.rows[0]).toMatchObject({ reportedName: 'Glucose (fasting)', labelAlt: 'السكر الصيامي', value: 5.4 })
  })
  it('keeps a Latin abbreviation as part of an Arabic name', () => {
    const r = read([...header, w('1.0', 160, 190, 150), w('-', 196, 202, 150), w('1.5', 210, 240, 150), w('mmol/L', 360, 430, 150), w('1.2', 920, 950, 150), w('HDL', 1100, 1140, 150), w('الجيد', 1150, 1200, 150), w('الكولسترول', 1210, 1360, 150)])
    expect(r.rows[0].reportedName).toContain('HDL')
    expect(r.rows[0].reportedName).toContain('الكولسترول')
    expect(r.rows[0].labelAlt).toBeNull()
  })
})

describe('safety net for table lines OCR could not read as results', () => {
  it('keeps a table line holding a number as a row to check, never drops it', () => {
    const r = read([
      w('Test', 60, 100, 100),
      w('Result', 400, 460, 100),
      w('Units', 600, 650, 100),
      w('Reference', 800, 890, 100),
      w('Sodium', 60, 130, 150),
      w('140', 400, 430, 150),
      w('mmol/L', 600, 670, 150),
      w('135', 800, 830, 150),
      w('-', 836, 842, 150),
      w('145', 848, 878, 150),
      // The value was read under the units column: no current value, but a number in the table.
      w('Potassium', 60, 160, 190),
      w('4.1mmol/L', 600, 700, 190),
      w('3.5', 800, 830, 190),
      w('-', 836, 842, 190),
      w('5.1', 848, 878, 190),
      w('Chloride', 60, 140, 230),
      w('101', 400, 430, 230),
      w('mmol/L', 600, 670, 230),
      w('98', 800, 820, 230),
      w('-', 826, 832, 230),
      w('107', 838, 868, 230)
    ])
    const k = r.rows.find((x) => x.reportedName === 'Potassium')
    expect(k).toBeDefined()
    expect(k!.value).toBeNull()
    expect(k!.reportedText).toContain('4.1mmol/L')
    expect(k!.issues).toEqual([expect.objectContaining({ kind: 'unparsed', severity: 'meaning', field: 'value' })])
    expect(r.rows.map((x) => x.reportedName)).toEqual(['Sodium', 'Potassium', 'Chloride'])
  })
})

describe('OCR page cleaning', () => {
  const ink = (img: Raster, x0: number, y0: number, x1: number, y1: number) => {
    for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) img.data[y * img.width + x] = 0
  }
  const inkIn = (img: Raster, x0: number, y0: number, x1: number, y1: number) => {
    let n = 0
    for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) n += img.data[y * img.width + x] < 128 ? 1 : 0
    return n
  }

  it('erases a dotted leader under a label and keeps the letters', () => {
    const img = makeRaster(600, 80, 1)
    // "Letters": tall blocks; a dotted rule just below them running far to the right.
    for (let i = 0; i < 6; i++) ink(img, 20 + i * 14, 20, 30 + i * 14, 40)
    for (let x = 20; x < 560; x += 5) ink(img, x, 46, x + 2, 48)
    const out = eraseDottedRules(img, 20)
    expect(inkIn(out, 0, 44, 600, 50)).toBe(0)
    expect(inkIn(out, 0, 18, 120, 42)).toBe(inkIn(img, 0, 18, 120, 42))
  })

  it('keeps a lone dash with the numbers either side of it, however wide the spacing', () => {
    const img = makeRaster(400, 60, 1)
    // "7,0" "-" "12,0": the dash stands more than a column gap from both.
    ink(img, 20, 20, 30, 40)
    ink(img, 34, 20, 44, 40)
    ink(img, 66, 29, 76, 31)
    ink(img, 98, 20, 108, 40)
    ink(img, 112, 20, 122, 40)
    const boxes = cutLines(img, 20)
    expect(boxes.length).toBe(1)
    expect(boxes[0].x0).toBeLessThanOrEqual(20)
    expect(boxes[0].x1).toBeGreaterThanOrEqual(122)
  })
})
