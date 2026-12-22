// Printed lines HealthLine did not read (N-014): the pure finder on synthetic pages and on the real tune samples
// (readDocument + readReport), and the stored list on Review (blockers, add, dismiss, refresh).
import { mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { extname, join } from 'node:path'
import { afterAll, afterEach, beforeEach, describe, expect, it } from 'vitest'
import { CATALOGUE } from '../../src/main/db/catalogue'
import { Store } from '../../src/main/db/store'
import { readReport } from '../../src/main/extract'
import { terminateOcr } from '../../src/main/extract/ocr'
import type { PageReading, TextItem } from '../../src/main/extract/page'
import { readDocument, type DocumentMime } from '../../src/main/extract/scan'
import { unreadLines } from '../../src/main/extract/unread'
import { acceptRows, confirmReport, correctRow, getReview } from '../../src/main/services/review'
import { answerUnread, refreshUnread, splitLine } from '../../src/main/services/unread'
import type { Profile, SourceBox } from '../../src/shared/types'

// ---------------------------------------------------------------------------
// A synthetic scanned page: 600 x 800 px, words at fixed columns.

const W = 600
const H = 800

function words(line: [number, string][], top: number, conf = 0.92): TextItem[] {
  return line.flatMap(([x, text]) => {
    let at = x
    return text.split(' ').map((w) => {
      const it: TextItem = { str: w, x0: at, x1: at + 6 * w.length, top, bottom: top + 10, h: 10, arabic: false, conf }
      at += 6 * w.length + 5
      return it
    })
  })
}

const ROWS: [string, string, string, string][] = [
  ['Glucose', '98', 'mg/dL', '70 - 100'],
  ['TSH', '1.76', 'mIU/L', '0.27-4.20'],
  ['Creatinine', '1.02', 'mg/dL', '0.70 - 1.30']
]
const ROW_TOP = (i: number) => 180 + 30 * i

function page(): PageReading {
  const items = [
    ...words([[50, 'Qadisha Ridge Laboratories']], 40),
    ...words([[50, 'Patient Rami Haddad'], [350, 'Collected 14/02/2025 08:10']], 80),
    ...words([[50, 'Accession no. QR-25-00731']], 100),
    ...words([[50, 'Test'], [250, 'Result'], [330, 'Unit'], [420, 'Reference range']], 150),
    ...ROWS.flatMap((r, i) => words([[50, r[0]], [250, r[1]], [330, r[2]], [420, r[3]]], ROW_TOP(i))),
    ...words([[50, 'Page 1 of 1']], 760)
  ]
  return { page: 1, source: 'ocr', width: W, height: H, items, meanConf: 0.92 }
}

/** The box of printed row i, as the reader would give it. */
function rowBox(i: number): SourceBox {
  return { page: 1, x: 50 / W, y: ROW_TOP(i) / H, w: (420 + 70 - 50) / W, h: 10 / H }
}

describe('unreadLines (synthetic page)', () => {
  it('shows only the printed row no row covers; report details, header and page number never', () => {
    const got = unreadLines([page()], { rows: [{ box: rowBox(0), fieldBoxes: {} }, { box: rowBox(1), fieldBoxes: {} }], comments: [] })
    expect(got.map((u) => u.text)).toEqual(['Creatinine 1.02 mg/dL 0.70 - 1.30'])
    expect(got[0].page).toBe(1)
    expect(got[0].box.y).toBeCloseTo(ROW_TOP(2) / H, 3)
  })

  it('a range such as 0.27-4.20 is never taken for a date', () => {
    const got = unreadLines([page()], { rows: [{ box: rowBox(0), fieldBoxes: {} }, { box: rowBox(2), fieldBoxes: {} }], comments: [] })
    expect(got.map((u) => u.text)).toEqual(['TSH 1.76 mIU/L 0.27-4.20'])
  })

  it('every row covered: nothing to show', () => {
    expect(unreadLines([page()], { rows: [0, 1, 2].map((i) => ({ box: rowBox(i), fieldBoxes: {} })), comments: [] })).toEqual([])
  })

  it('printed-text pages only when asked', () => {
    const text = { ...page(), source: 'text' as const }
    expect(unreadLines([text], { rows: [], comments: [] })).toEqual([])
    expect(unreadLines([text], { rows: [], comments: [] }, { textPages: true })).toHaveLength(3)
  })

  it('result lines holding a details word are shown; report details are not (review fix)', () => {
    const lines = [
      'Sex hormone binding globulin 45 nmol/L 18-54',
      'الرقم الهيدروجيني 6.0',
      'سكر البلاسما 5.4',
      'Glucose 5.6 mmol/L (prélevé à jeun)',
      'B.P. 120',
      'Lab no: 12345',
      'Age: 45',
      'Patient Rami Haddad 41',
      'رقم الملف 12345',
      'B.P.: 1234'
    ]
    const items = lines.flatMap((l, i) => words([[50, l]], 100 + 30 * i))
    const pg: PageReading = { page: 1, source: 'ocr', width: W, height: H, items, meanConf: 0.92 }
    // Arabic words may be joined right to left: compare by the words each shown line holds.
    const key = (t: string) => t.split(' ').sort().join(' ')
    expect(unreadLines([pg], { rows: [], comments: [] }).map((u) => key(u.text))).toEqual(lines.slice(0, 5).map(key))
  })

  it('splits a line into the label and the value text as read', () => {
    expect(splitLine('Creatinine 1.02 mg/dL 0.70 - 1.30')).toEqual({ name: 'Creatinine', rest: '1.02 mg/dL 0.70 - 1.30' })
    expect(splitLine('Vitamin B12 350 pg/mL')).toEqual({ name: 'Vitamin B12', rest: '350 pg/mL' })
    expect(splitLine('0.70 - 1.30 mg/dL 0.98')).toEqual({ name: '', rest: '0.70 - 1.30 mg/dL 0.98' })
  })
})

// ---------------------------------------------------------------------------
// The real tune samples: rows read never show; a row taken out of the reading does.

const TUNE = join(__dirname, '..', '..', 'samples', 'tune')
const MIME: Record<string, DocumentMime> = { '.pdf': 'application/pdf', '.jpg': 'image/jpeg', '.png': 'image/png', '.heic': 'image/heic' }
const SAMPLES = [
  't01-qadisha-en-text.pdf',
  't02-hillside-en-cumulative.pdf',
  't03-qadisha-en-scan-si.pdf',
  't04-zeitoun-fr-text-si.pdf',
  't05-sindyan-ar-text.pdf',
  't06-sindyan-ar-photo-critical.jpg',
  't08-zeitoun-fr-photo.png',
  't11-qadisha-en-mixed.pdf',
  't13-zeitoun-fr-photo-tilted.jpg',
  't14-sindyan-ar-scan-arabic.pdf',
  't15-qadisha-en-photo-amended.jpg'
]

afterAll(() => terminateOcr())

describe('unreadLines (tune samples)', () => {
  for (const f of SAMPLES) {
    it(
      f,
      async () => {
        const doc = await readDocument(new Uint8Array(readFileSync(join(TUNE, f))), MIME[extname(f)])
        const rep = readReport(doc.pages, { catalogue: CATALOGUE })
        // Lines that are rows never appear (text pages included).
        expect(unreadLines(doc.pages, rep, { textPages: true }).map((u) => u.text)).toEqual([])
        // Each current row with a number taken out of the reading in turn: its printed value shows as an unread line.
        // (A line with no number, such as "Colour Yellow", is outside what this safety net looks for.)
        const missed: string[] = []
        for (const r of rep.rows.filter((x) => x.current && x.box && /\d/.test(x.reportedText))) {
          const got = unreadLines(doc.pages, { ...rep, rows: rep.rows.filter((x) => x !== r) }, { textPages: true })
          const hit = got.find((u) => u.page === r.box!.page && u.text.includes(r.reportedText))
          if (!hit) missed.push(`${r.reportedName} ${r.reportedText}`)
        }
        expect(missed).toEqual([])
      },
      120000
    )
  }
})

// ---------------------------------------------------------------------------
// Stored lines on Review.

const root = join(process.cwd(), '.test-data')
let store: Store
let dir: string
let profile: Profile

beforeEach(() => {
  mkdirSync(root, { recursive: true })
  dir = mkdtempSync(join(root, 'unread-'))
  store = Store.open(dir)
  store.seedCatalogue(CATALOGUE)
  profile = store.createProfile({ name: 'Rami Haddad', dateOfBirth: '1984-03-12', sex: 'male' })
})

afterEach(() => {
  store.close()
  rmSync(dir, { recursive: true, force: true })
})

/** The synthetic page with extra printed lines (a title, a heading) above everything else on it. */
function titled(titles: [number, string][][]): PageReading {
  const p = page()
  return { ...p, items: [...titles.flatMap((t, i) => words(t, 2 + 12 * i)), ...p.items] }
}

/** A pending scanned report whose reading found Glucose and TSH but not the Creatinine line. */
function scannedReport(titles: [number, string][][] = []): { reportId: string; ids: string[] } {
  const reportId = store.createReport({
    profileId: profile.id,
    labName: 'Qadisha Ridge Laboratories',
    collectedAt: '2025-02-14T08:10',
    status: 'pending_review',
    sourceKind: 'scan',
    accession: 'QR-25-00731',
    extract: { language: 'en', printedPatient: { name: 'Rami Haddad', dateOfBirth: '12/03/1984', dobIso: '1984-03-12', dobCandidates: [], sex: 'male' }, comments: [], amended: false, previousRows: [] }
  })
  store.saveReportPage({ reportId, page: 1, view: 'image', reader: 'ocr', imageId: null, imagePath: null, failed: null, readingJson: JSON.stringify(titled(titles)) })
  const ids = [0, 1].map((i) =>
    store.addResult({
      reportId,
      testId: i === 0 ? 'glucose-fasting' : 'tsh',
      position: i,
      reportedName: ROWS[i][0],
      reportedText: ROWS[i][1],
      value: Number(ROWS[i][1]),
      unit: ROWS[i][2],
      status: 'pending',
      page: 1,
      review: { section: null, labelAlt: null, printedUnit: ROWS[i][2], printedRef: ROWS[i][3], printedFlag: null, issues: [], fieldBoxes: {}, candidates: [], box: rowBox(i) }
    })
  )
  refreshUnread(store, reportId, null)
  return { reportId, ids }
}

describe('unread lines on Review', () => {
  it('are stored at reading, block confirming, and bulk accept never answers them', () => {
    const { reportId, ids } = scannedReport()
    let v = getReview(store, reportId)
    expect(v.unreadLines).toHaveLength(1)
    expect(v.unreadLines[0]).toMatchObject({ page: 1, text: 'Creatinine 1.02 mg/dL 0.70 - 1.30', answer: null, resultId: null })
    v = acceptRows(store, reportId, ids)
    expect(v.unreadLines[0].answer).toBeNull()
    expect(v.blockers).toEqual(['1 printed line was not read. Add or dismiss it.'])
    expect(() => confirmReport(store, reportId, { patientConfirmed: false })).toThrow(/printed line was not read/)
    expect(store.getReport(reportId)!.pendingNote).toBe('1 row to check')
  })

  it('dismissed: confirming is allowed, and a reading again keeps the answer', () => {
    const { reportId, ids } = scannedReport()
    const id = getReview(store, reportId).unreadLines[0].id
    acceptRows(store, reportId, ids)
    let v = answerUnread(store, reportId, id, 'dismissed')
    expect(v.unreadLines[0].answer).toBe('dismissed')
    expect(v.blockers).toEqual([])
    refreshUnread(store, reportId, null)
    v = getReview(store, reportId)
    expect(v.unreadLines).toEqual([expect.objectContaining({ id, answer: 'dismissed' })])
    expect(confirmReport(store, reportId, { patientConfirmed: false }).confirmed).toBe(2)
  })

  it('added: a pending row with the text as read, corrected with the usual flow', () => {
    const { reportId, ids } = scannedReport()
    const id = getReview(store, reportId).unreadLines[0].id
    acceptRows(store, reportId, ids)
    let v = answerUnread(store, reportId, id, 'add')
    const line = v.unreadLines[0]
    expect(line.answer).toBe('added')
    const added = v.rows.find((r) => r.resultId === line.resultId)!
    expect(added).toMatchObject({ reportedName: 'Creatinine', reportedText: '1.02 mg/dL 0.70 - 1.30', measure: null, testId: 'creatinine', accepted: false })
    expect(added.box).toEqual(line.box)
    expect(added.issues.map((i) => [i.kind, i.severity])).toEqual([
      ['unparsed', 'meaning'],
      ['unknown_unit', 'meaning']
    ])
    expect(v.blockers).toEqual(['1 row still needs checking. Accept or correct each one.'])
    // Adding again does nothing; dismissing an added line is refused.
    expect(answerUnread(store, reportId, id, 'add').rows).toHaveLength(3)
    expect(() => answerUnread(store, reportId, id, 'dismissed')).toThrow(/already added/)
    v = correctRow(store, { resultId: added.resultId, field: 'value', value: '1.02' })
    // The value alone is not enough: creatinine is measured in a unit, and none was read from the line.
    expect(v.rows.find((r) => r.resultId === added.resultId)!.issues.map((i) => i.kind)).toEqual(['unknown_unit'])
    expect(v.blockers).toEqual(['1 row still needs checking. Accept or correct each one.'])
    expect(() => confirmReport(store, reportId, { patientConfirmed: false })).toThrow(/needs checking/)
    v = correctRow(store, { resultId: added.resultId, field: 'unit', value: 'mg/dL' })
    expect(v.blockers).toEqual([])
    // The row now covers the line: reading again does not offer it twice, and the added line stays answered.
    refreshUnread(store, reportId, null)
    expect(getReview(store, reportId).unreadLines).toEqual([expect.objectContaining({ id, answer: 'added', resultId: added.resultId })])
    expect(confirmReport(store, reportId, { patientConfirmed: false }).confirmed).toBe(3)
    expect(store.listReportResults(reportId).find((r) => r.id === added.resultId)).toMatchObject({ value: 1.02, unit: 'mg/dL', reportedText: '1.02 mg/dL 0.70 - 1.30' })
  })

  it('an added line follows the sample the page names: never a blood test on a urine page', () => {
    const urine = scannedReport([[[60, 'Urinalysis']]])
    const line = getReview(store, urine.reportId).unreadLines.find((l) => l.text.startsWith('Creatinine'))!
    const added = (v: ReturnType<typeof getReview>, id: string) => v.rows.find((r) => r.resultId === v.unreadLines.find((l) => l.id === id)!.resultId)!
    expect(added(answerUnread(store, urine.reportId, line.id, 'add'), line.id).testId).toBe('urine-creatinine')

    // A page naming both blood and urine: HealthLine asks, with the tests it could be offered.
    const both = scannedReport([[[60, 'Clinical chemistry']], [[60, 'Urine analysis']]])
    const l2 = getReview(store, both.reportId).unreadLines.find((l) => l.text.startsWith('Creatinine'))!
    const row = added(answerUnread(store, both.reportId, l2.id, 'add'), l2.id)
    expect(row.testId === null || row.testId === 'urine-creatinine').toBe(true)
    expect(row.candidates.map((c) => c.testId)).toContain('urine-creatinine')
  })

  it.each(['3 /HPF', '0-2 /HPF', '3 / HPF', '3 per HPF', '3 / HP field'])('an added line with a count per field (%s) is never filed as a blood count', (count) => {
    const { reportId } = scannedReport()
    const id = getReview(store, reportId).unreadLines[0].id
    store.replaceUnreadLines(reportId, [{ ...store.getUnreadLine(id)!, text: `Leukocytes ${count} 0 - 5` }])
    const v = answerUnread(store, reportId, id, 'add')
    expect(v.rows.find((r) => r.resultId === v.unreadLines[0].resultId)!.testId).not.toBe('wbc')
  })

  it('an added line with no close test offers every test to choose from', () => {
    const { reportId } = scannedReport()
    const id = getReview(store, reportId).unreadLines[0].id
    store.replaceUnreadLines(reportId, [{ ...store.getUnreadLine(id)!, text: '42 xq/L 10 - 50' }])
    const v = answerUnread(store, reportId, id, 'add')
    const added = v.rows.find((r) => r.resultId === v.unreadLines[0].resultId)!
    expect(added).toMatchObject({ reportedName: '', reportedText: '42 xq/L 10 - 50', testId: null })
    expect(added.candidates.length).toBe(store.listTests().length)
    expect(added.issues.map((i) => i.kind)).toEqual(['unparsed', 'unknown_test'])
  })

  it('checks its arguments and never changes a confirmed report', () => {
    const { reportId, ids } = scannedReport()
    const id = getReview(store, reportId).unreadLines[0].id
    expect(() => answerUnread(store, reportId, 'nope', 'dismissed')).toThrow(/no longer on this report/)
    answerUnread(store, reportId, id, 'dismissed')
    acceptRows(store, reportId, ids)
    confirmReport(store, reportId, { patientConfirmed: false })
    expect(() => answerUnread(store, reportId, id, 'add')).toThrow(/before the report is confirmed/)
    refreshUnread(store, reportId, null)
    expect(getReview(store, reportId).unreadLines).toHaveLength(1)
  })
})
