// The lab's method and sample (audit A26): read from the page, saved with the result, correctable on Review, and used to
// decide which results can be compared.
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { methodInName, methodKey, methodsDiffer, specimenKey, specimensDiffer } from '../../src/core/method'
import { CATALOGUE } from '../../src/main/db/catalogue'
import { Store } from '../../src/main/db/store'
import { readReport } from '../../src/main/extract'
import type { PageReading, TextItem } from '../../src/main/extract/page'
import { readRowDetails } from '../../src/main/extract/row-details'
import { segmentsOf } from '../../src/main/services/history'
import { importFiles } from '../../src/main/services/import'
import { correctRow, getReview } from '../../src/main/services/review'
import { canAnswerLine } from '../../src/renderer/src/lib/review'

// ---------- a printed page: each line is [y, [x, text], ...] in points ----------
type Cell = [number, string]
const page = (lines: [number, ...Cell[]][], source: PageReading['source'] = 'text'): PageReading => ({
  page: 1,
  source,
  width: 600,
  height: 800,
  items: lines.flatMap(([y, ...cells]) =>
    cells.map(([x, str]): TextItem => ({ str, x0: x, x1: x + str.length * 5, top: y, bottom: y + 10, h: 10, arabic: /[\u0600-\u06ff]/.test(str), ...(source === 'text' ? {} : { conf: 0.95 }) }))
  )
})
const HEAD: [number, ...Cell[]][] = [
  [40, [40, 'Cedar Test Lab']],
  [60, [40, 'Patient: Rami Haddad'], [300, 'Collected: 14/02/2025']]
]
const COLUMNS: [number, ...Cell[]] = [120, [40, 'Test'], [200, 'Result'], [270, 'Unit'], [340, 'Reference range']]
const read = (lines: [number, ...Cell[]][]) => readReport([page([...HEAD, ...lines])], { catalogue: CATALOGUE })
const details = (lines: [number, ...Cell[]][]) => read(lines).rows.filter((r) => r.current).map((r) => [r.reportedName, r.reportedText, r.refText, r.method ?? null, r.specimen ?? null])

describe('a sample that contradicts the test', () => {
  const TABLE: [number, ...Cell[]] = [120, [40, 'Test'], [160, 'Result'], [210, 'Unit'], [270, 'Reference range'], [380, 'Method'], [500, 'Sample type']]
  const of = (sample: string, name = 'Creatinine', value = '1.0', unit = 'mg/dL') =>
    read([TABLE, [140, [40, 'TSH'], [160, '2.10'], [210, 'mIU/L'], [270, '0.40 - 4.00'], [500, 'Serum']], [160, [40, name], [160, value], [210, unit], [270, '0.7 - 1.3'], [500, sample]]]).rows[1]
  it('is never kept as the blood test', () => {
    expect(of('Serum')).toMatchObject({ testId: 'creatinine', specimen: 'Serum' })
    const urine = of('Urine')
    expect(urine.specimen).toBe('Urine')
    expect(urine.testId).not.toBe('creatinine')
    if (urine.testId === null) expect(urine.issues.map((i) => i.message).join()).toMatch(/sample is printed as "Urine"/)
    else expect(CATALOGUE.find((t) => t.id === urine.testId)!.specimen).toBe('urine')
  })
  it('is asked about when no test fits', () => {
    const r = of('Urine', 'Ferritin', '88', 'ng/mL')
    expect(r.testId).toBeNull()
    expect(r.candidates.map((c) => c.testId)).toContain('ferritin')
    expect(r.issues[0]).toMatchObject({ field: 'test', kind: 'unknown_test', severity: 'meaning' })
  })
})

describe('reading the method and sample', () => {
  it('reads columns of their own, and keeps them out of the range', () => {
    expect(
      details([
        [120, [40, 'Test'], [160, 'Result'], [210, 'Unit'], [270, 'Reference range'], [380, 'Method'], [500, 'Sample type']],
        [140, [40, 'TSH'], [160, '2.10'], [210, 'mIU/L'], [270, '0.40 - 4.00'], [380, 'ECLIA'], [500, 'Serum']],
        [160, [40, 'Glucose'], [160, '92'], [210, 'mg/dL'], [270, '70 - 99'], [380, 'Hexokinase'], [500, 'Plasma']]
      ])
    ).toEqual([
      ['TSH', '2.10', '0.40 - 4.00', 'ECLIA', 'Serum'],
      ['Glucose', '92', '70 - 99', 'Hexokinase', 'Plasma']
    ])
  })

  it('reads a line under its row, both on one line, and never as a row or a range', () => {
    expect(
      details([
        COLUMNS,
        [140, [40, 'TSH'], [200, '2.10'], [270, 'mIU/L'], [340, '0.40 - 4.00']],
        [153, [40, 'Method: ECLIA (Cobas e601)'], [250, 'Specimen: Serum']],
        [175, [40, 'Ferritin'], [200, '88'], [270, 'ng/mL'], [340, '30 - 400']],
        [188, [40, 'Méthode : Turbidimétrie']]
      ])
    ).toEqual([
      ['TSH', '2.10', '0.40 - 4.00', 'ECLIA (Cobas e601)', 'Serum'],
      ['Ferritin', '88', '30 - 400', 'Turbidimétrie', null]
    ])
  })

  it('gives a line printed over a group to that group only', () => {
    const rows = details([
      COLUMNS,
      [140, [40, 'Thyroid']],
      [155, [40, 'Method: CMIA']],
      [170, [40, 'TSH'], [200, '2.10'], [270, 'mIU/L'], [340, '0.40 - 4.00']],
      [185, [40, 'Free T4'], [200, '1.20'], [270, 'ng/dL'], [340, '0.80 - 1.80']],
      [205, [40, 'Iron studies']],
      [220, [40, 'Ferritin'], [200, '88'], [270, 'ng/mL'], [340, '30 - 400']]
    ])
    expect(rows.map((r) => [r[0], r[3]])).toEqual([['TSH', 'CMIA'], ['Free T4', 'CMIA'], ['Ferritin', null]])
  })

  it('does not guess: one line under the last of several rows may stand for all of them', () => {
    const rows = details([
      COLUMNS,
      [140, [40, 'TSH'], [200, '2.10'], [270, 'mIU/L'], [340, '0.40 - 4.00']],
      [155, [40, 'Free T4'], [200, '1.20'], [270, 'ng/dL'], [340, '0.80 - 1.80']],
      [168, [40, 'Method: ECLIA']]
    ])
    expect(rows.map((r) => r[3])).toEqual([null, null])
  })

  it('a sample printed once for the report goes only to tests measured in it', () => {
    const rows = details([
      [80, [40, 'Specimen: Serum']],
      COLUMNS,
      [140, [40, 'TSH'], [200, '2.10'], [270, 'mIU/L'], [340, '0.40 - 4.00']],
      [155, [40, 'Hemoglobin'], [200, '14.2'], [270, 'g/dL'], [340, '13.0 - 17.0']]
    ])
    expect(rows.map((r) => r[4])).toEqual(['Serum', null])
  })

  it('takes no number, date or pointer for a sample or method', () => {
    const rows = details([
      [80, [40, 'Sample: 88213'], [300, 'Specimen: 14/02/2025']],
      COLUMNS,
      [140, [40, 'TSH'], [200, '2.10'], [270, 'mIU/L'], [340, '0.40 - 4.00']],
      [153, [40, 'Method: see last page']]
    ])
    expect(rows[0].slice(3)).toEqual([null, null])
  })

  it('finds them for rows the AI read, from the OCR of the same page', () => {
    const rows = read([COLUMNS, [140, [40, 'TSH'], [200, '2.10'], [270, 'mIU/L'], [340, '0.40 - 4.00']], [153, [40, 'Method: ECLIA']]]).rows.map((r) => ({ ...r, method: null }))
    readRowDetails([page([COLUMNS, [140, [40, 'TSH'], [200, '2.10'], [270, 'mIU/L'], [340, '0.40 - 4.00']], [153, [40, 'Method:'], [90, 'ECLIA']]], 'ocr')], rows, CATALOGUE)
    expect(rows[0].method).toBe('ECLIA')
  })
})

describe('what counts as a different method or sample', () => {
  it('two spellings of one method are the same; a general word is not a known method', () => {
    expect(methodsDiffer('ECLIA', 'Electrochemiluminescence (ECLIA), Cobas e801')).toBe(false)
    expect(methodsDiffer('Électrochimiluminescence', 'ECL1A')).toBe(false)
    expect(methodsDiffer('Chemiluminescence', 'ECLIA')).toBe(false)
    expect(methodsDiffer('ECLIA', 'CMIA')).toBe(true)
    expect(methodsDiffer('Immunoassay', 'LC-MS/MS')).toBe(true)
    expect(methodsDiffer('CKD-EPI 2009', 'CKD-EPI (2021)')).toBe(true)
    expect(methodKey('Roche Tina-quant')).toBe('roche tina quant')
    expect(methodKey('jaffe + enzymatic')).toBe('enzymatic + jaffe')
    expect(methodKey(' ')).toBeNull()
  })
  it('blood alone says neither serum nor plasma', () => {
    expect(specimensDiffer('Venous blood', 'Serum')).toBe(false)
    expect(specimensDiffer('Serum (SST)', 'sérum')).toBe(false)
    expect(specimensDiffer('Serum', 'EDTA plasma')).toBe(true)
    expect(specimenKey('24h urine')).toBe('urine 24h')
    expect(specimenKey('Urine')).toBe('urine')
  })
  it('a method in brackets after the name', () => {
    expect(methodInName('TSH (ECLIA)')).toBe('ECLIA')
    expect(methodInName('eGFR (CKD-EPI 2021)')).toBe('CKD-EPI 2021')
    expect(methodInName('Bilirubin (direct)')).toBeNull()
    expect(methodInName('Vitamin D (25-OH)')).toBeNull()
  })
  it('history starts a new group only at a known change', () => {
    expect(segmentsOf([{ method: 'ECLIA' }, { method: 'Electrochemiluminescence' }, { method: null }, { method: 'Chemiluminescence' }, { method: 'CMIA' }])).toEqual([0, 0, 0, 0, 1])
  })
})

describe('saving and correcting', () => {
  let dir: string
  let store: Store
  beforeEach(() => {
    const root = join(process.cwd(), '.test-data')
    mkdirSync(root, { recursive: true })
    dir = mkdtempSync(join(root, 'row-details-'))
    store = Store.open(dir)
    store.seedCatalogue(CATALOGUE)
  })
  afterEach(() => {
    store.close()
    rmSync(dir, { recursive: true, force: true })
  })

  it('import saves them, Review shows them, and a correction keeps its history', async () => {
    const p = store.createProfile({ name: 'Rami Haddad', dateOfBirth: '1984-03-12', sex: 'male' })
    const ext = read([COLUMNS, [140, [40, 'TSH'], [200, '2.10'], [270, 'mIU/L'], [340, '0.40 - 4.00']], [153, [40, 'Method: ECLIA'], [250, 'Specimen: Serum']]])
    const file = { name: 'tsh.pdf', bytes: new TextEncoder().encode('%PDF-1.7 synthetic').buffer as ArrayBuffer }
    const [out] = await importFiles(store, p.id, [file], { extract: async () => ext })
    if (out.kind !== 'imported') throw new Error(JSON.stringify(out))
    const id = out.reportId
    const row = getReview(store, id).rows[0]
    expect([row.method, row.specimen]).toEqual(['ECLIA', 'Serum'])
    const after = correctRow(store, { resultId: row.resultId, field: 'method', value: ' CMIA ' }).rows[0]
    expect([after.method, after.specimen, after.accepted]).toEqual(['CMIA', 'Serum', row.accepted])
    expect(store.listCorrections(row.resultId).map((c) => [c.field, c.oldValue, c.newValue])).toEqual([['method', 'ECLIA', 'CMIA']])
    expect(correctRow(store, { resultId: row.resultId, field: 'method', value: '' }).rows[0].method).toBeNull()
  })
})

describe('A printed line not read, on a report already in the records (audit A38, second review)', () => {
  it('can be answered when nobody answered it yet, and stays as answered otherwise', () => {
    expect(canAnswerLine('confirmed', null)).toBe(true)
    expect(canAnswerLine('confirmed', 'dismissed')).toBe(false)
    expect(canAnswerLine('pending_review', 'dismissed')).toBe(true)
    expect(canAnswerLine('superseded', null)).toBe(false)
  })
})
