// Amended reports and identical re-imports (BUILD.md §2 Integrity, §8 "a lab issues an amended report"),
// read from the real tune samples t07a (original) and t07b (amended: Ferritin 18 -> 81).
import { mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { CATALOGUE } from '../../src/main/db/catalogue'
import { Store, type StoredResult } from '../../src/main/db/store'
import { extractPdf } from '../../src/main/extract'
import type { ExtractedReport } from '../../src/main/extract/types'
import { amendChanges, answerAmendQuestion, recheckAmendLinks, sameLab } from '../../src/main/services/amend'
import { deleteReport } from '../../src/main/services/delete-report'
import { answerDuplicate } from '../../src/main/services/duplicates'
import { importFiles } from '../../src/main/services/import'
import { acceptRows, answerDate, confirmReport, discardReport, getReview } from '../../src/main/services/review'
import type { ImportFile, Profile } from '../../src/shared/types'

const T07A = 't07a-qadisha-en-original.pdf'
const T07B = 't07b-qadisha-en-amended.pdf'
const sample = (name: string): Uint8Array => new Uint8Array(readFileSync(join(process.cwd(), 'samples', 'tune', name)))
const file = (name: string, bytes: Uint8Array = sample(name)): ImportFile => ({ name, bytes: bytes.slice().buffer as ArrayBuffer })
const realReader = (b: Uint8Array, o: Parameters<typeof extractPdf>[1]) => extractPdf(b, o)

const root = join(process.cwd(), '.test-data')
let store: Store
let dir: string
let rami: Profile

beforeEach(() => {
  mkdirSync(root, { recursive: true })
  dir = mkdtempSync(join(root, 'amend-'))
  store = Store.open(dir)
  store.seedCatalogue(CATALOGUE)
  rami = store.createProfile({ name: 'Rami Haddad', dateOfBirth: '1984-03-12', sex: 'male' })
})

afterEach(() => {
  store.close()
  rmSync(dir, { recursive: true, force: true })
})

async function importRaw(f: ImportFile, extract = realReader) {
  const [o] = await importFiles(store, rami.id, [f], { extract })
  return o
}

/** Imports, answers dates as d/m/y (as printed by this lab) and accepts every row. */
async function importSettled(f: ImportFile, extract = realReader): Promise<string> {
  const o = await importRaw(f, extract)
  if (o.kind !== 'imported') throw new Error(`expected imported, got ${o.kind}`)
  for (const q of getReview(store, o.reportId).dateQuestions) {
    if (q.answer || store.getReport(o.reportId)!.status !== 'pending_review') continue
    answerDate(store, o.reportId, q.field, (q.options.find((x) => x.iso.slice(8, 10) === q.printed.slice(0, 2)) ?? q.options[0]).iso)
  }
  if (store.getReport(o.reportId)!.status === 'pending_review') acceptRows(store, o.reportId, getReview(store, o.reportId).rows.map((r) => r.resultId))
  return o.reportId
}

const ferritin = () => store.confirmedResults(rami.id, 'ferritin').map((r) => r.reportedText)

describe('identical reports', () => {
  it('refuses the same file again, naming the report already here', async () => {
    const a = await importSettled(file(T07A))
    confirmReport(store, a, {})
    const again = await importRaw(file(T07A))
    expect(again).toMatchObject({ kind: 'duplicate_file', existingReportId: a })
    expect(again.kind === 'duplicate_file' && again.message).toMatch(/already in HealthLine: Qadisha Ridge Laboratories, collected 4 November 2025, accession QR-25-04418/)
    expect(store.listReports(rami.id)).toHaveLength(1)
  })

  it('refuses a scan or photo of a report already here (same accession, date and rows)', async () => {
    const a = await importSettled(file(T07A))
    confirmReport(store, a, {})
    const reading = await extractPdf(sample(T07A), { catalogue: CATALOGUE })
    const photo = async () => ({ ...structuredClone(reading), kind: 'photo' as const })
    const o = await importRaw(file('IMG_2041.pdf', new TextEncoder().encode('%PDF-1.7 photo of t07a')), photo)
    expect(o).toMatchObject({ kind: 'duplicate_file', existingReportId: a })
    expect(store.listReports(rami.id)).toHaveLength(1)
    // A different value on the "same" report is not identical: it imports, and its rows are asked about.
    const changed = async () => {
      const r = structuredClone(reading)
      r.rows.find((x) => x.reportedName === 'TIBC')!.reportedText = '388'
      return r
    }
    expect((await importRaw(file('IMG_2042.pdf', new TextEncoder().encode('%PDF-1.7 other')), changed)).kind).toBe('imported')
  })

  it('a scan that reads units and ranges with other spacing or case is still the same report', async () => {
    const a = await importSettled(file(T07A))
    confirmReport(store, a, {})
    const reading = await extractPdf(sample(T07A), { catalogue: CATALOGUE })
    const scan = async () => {
      const r = { ...structuredClone(reading), kind: 'photo' as const }
      for (const row of r.rows) {
        if (row.unit) row.unit = ` ${row.unit.toLowerCase()} `
        if (row.refText) row.refText = row.refText.replace(/\s*-\s*/, ' – ').toUpperCase()
      }
      return r
    }
    expect(await importRaw(file('IMG_2050.pdf', new TextEncoder().encode('%PDF-1.7 scan')), scan)).toMatchObject({ kind: 'duplicate_file', existingReportId: a })
  })

  it('a reprint with the same accession and values but corrected units or ranges is not refused (A25)', async () => {
    const a = await importSettled(file(T07A))
    confirmReport(store, a, {})
    const reading = await extractPdf(sample(T07A), { catalogue: CATALOGUE })
    const newUnit = async () => {
      const r = structuredClone(reading)
      r.rows.find((x) => x.reportedName === 'Ferritin')!.unit = 'µg/L'
      return r
    }
    expect((await importRaw(file('reprint-unit.pdf', new TextEncoder().encode('%PDF-1.7 reprint unit')), newUnit)).kind).toBe('imported')
    const newRange = async () => {
      const r = structuredClone(reading)
      const row = r.rows.find((x) => x.reportedName === 'Ferritin')!
      row.refText = '24 - 336'
      return r
    }
    expect((await importRaw(file('reprint-range.pdf', new TextEncoder().encode('%PDF-1.7 reprint range')), newRange)).kind).toBe('imported')
  })
})

describe('identical reports, compared exactly (audit of 1.4.0, round 3)', () => {
  type Row = [name: string, text: string, specimen: string | null]
  /** A made-up report of a few rows, read from a file named `tag`. */
  async function bringRows(tag: string, rows: Row[], over: Partial<ExtractedReport> = {}): Promise<Awaited<ReturnType<typeof importRaw>>> {
    const base = await extractPdf(sample(T07A), { catalogue: CATALOGUE })
    const ext = async (): Promise<ExtractedReport> => ({
      ...base,
      accession: 'ID-1',
      collected: { printed: '2 January 2025', iso: '2025-01-02', candidates: [] },
      reported: null,
      rows: rows.map(([name, text, specimen], position) => ({ ...structuredClone(base.rows[0]), position, reportedName: name, reportedText: text, value: Number(text), specimen })),
      ...over
    })
    return importRaw(file(`${tag}.pdf`, new TextEncoder().encode(`%PDF-1.7 ${tag}`)), ext)
  }

  it('an ambiguous date is read in the lab\u2019s remembered format before it is compared', async () => {
    await bringRows('first', [['LDL', '90', null]])
    const printed = { printed: '01/02/2025', iso: null, candidates: ['2025-01-02', '2025-02-01'] }
    store.rememberDateFormat('lab-dmy', 'Lab', 'dmy')
    const o = await bringRows('second', [['LDL', '90', null]], { layoutKey: 'lab-dmy', collected: printed })
    expect(o.kind).toBe('imported')
    expect(o.kind === 'imported' && store.getReport(o.reportId)!.collectedAt).toBe('2025-02-01')
    // A copy of either one is still refused, a scan whose date could be either day included.
    expect((await bringRows('second again', [['LDL', '90', null]], { layoutKey: 'lab-dmy', collected: printed })).kind).toBe('duplicate_file')
    expect((await bringRows('scan', [['LDL', '90', null]], { layoutKey: null, collected: printed })).kind).toBe('duplicate_file')
  })

  it('a corrected sample is noticed on its own row, however the name is written', async () => {
    await bringRows('first', [['Creatinine', '90', 'Serum'], ['LDL', '90', 'Serum'], ['LDL', '110', 'Plasma']])
    expect((await bringRows('case', [['CREATININE', '90', 'Urine'], ['LDL', '90', 'Serum'], ['LDL', '110', 'Plasma']])).kind).toBe('imported')
    expect((await bringRows('swapped', [['Creatinine', '90', 'Serum'], ['LDL', '90', 'Plasma'], ['LDL', '110', 'Serum']])).kind).toBe('imported')
    // The same rows in capitals, in another order, with one sample not read: still the same report.
    expect((await bringRows('same', [['LDL', '110', 'Plasma'], ['CREATININE', '90', null], ['ldl', '90', 'serum']])).kind).toBe('duplicate_file')
  })

  it('two rows alike in everything but the sample are paired, not mixed up', async () => {
    await bringRows('first', [['LDL', '90', 'Serum'], ['LDL', '90', 'Plasma']])
    expect((await bringRows('turned', [['LDL', '90', 'Plasma'], ['LDL', '90', 'Serum']])).kind).toBe('duplicate_file')
    expect((await bringRows('both', [['LDL', '90', 'Serum'], ['LDL', '90', 'Serum']])).kind).toBe('imported')
    expect((await bringRows('one unread', [['LDL', '90', null], ['LDL', '90', 'Serum']])).kind).toBe('duplicate_file')
  })
})

describe('amended reports', () => {
  it('t07a then t07b: shows what changed, supersedes on confirm, earlier stays viewable, re-import refused', async () => {
    const a = await importSettled(file(T07A))
    confirmReport(store, a, {})
    store.saveAiOutput({ profileId: rami.id, reportId: a, kind: 'report_summary', text: 'Ferritin 18.', model: 'stand-in', input: {}, evidence: [] })

    const b = await importSettled(file(T07B))
    expect(store.getReport(b)!.pendingNote).toMatch(/^Amended report/)
    const v = getReview(store, b)
    expect(v.supersedes).toEqual({
      reportId: a,
      labName: 'Qadisha Ridge Laboratories',
      collectedAt: '2025-11-04T08:00',
      changes: [{ testName: 'Ferritin', kind: 'changed', before: '18 ng/mL', after: '81 ng/mL' }]
    })
    expect(v.duplicates).toEqual([]) // the rows it repeats from the report it amends are not duplicates
    expect(v.blockers).toEqual([])
    expect(ferritin()).toEqual(['18']) // nothing changes before confirming

    confirmReport(store, b, {})
    expect(store.getReport(a)!.status).toBe('superseded')
    expect(ferritin()).toEqual(['81'])
    expect(store.confirmedResults(rami.id)).toHaveLength(5)
    expect(store.latestAiOutput(rami.id, 'report_summary', a)?.outdated).toBe(true)
    const old = getReview(store, a)
    expect(old.report.status).toBe('superseded')
    expect(old.rows.find((r) => r.reportedName === 'Ferritin')?.reportedText).toBe('18')

    const again = await importRaw(file(T07B))
    expect(again).toMatchObject({ kind: 'duplicate_file', existingReportId: b })
    const original = await importRaw(file(T07A))
    expect(original.kind).toBe('duplicate_file')
    expect(store.listReports(rami.id)).toHaveLength(2)
  })

  it('t07b first, then t07a: the original is stored superseded right away and never feeds charts', async () => {
    const b = await importSettled(file(T07B))
    confirmReport(store, b, {})
    expect(getReview(store, b).supersedes).toBeNull()
    const o = await importRaw(file(T07A))
    if (o.kind !== 'imported') throw new Error('expected imported')
    expect(store.getReport(o.reportId)).toMatchObject({ status: 'superseded', pendingNote: null })
    expect(store.getReport(b)!.supersedesReportId).toBe(o.reportId)
    expect(getReview(store, b).supersedes?.changes).toEqual([{ testName: 'Ferritin', kind: 'changed', before: '18 ng/mL', after: '81 ng/mL' }])
    expect(ferritin()).toEqual(['81'])
    expect(() => confirmReport(store, o.reportId, {})).toThrow(/replaced by an amended report/)
    expect(store.listReports(rami.id, 'pending_review')).toHaveLength(0)
  })

  it('t07a imported while t07b still waits for review: t07a waits too, linked; confirming t07b supersedes it', async () => {
    const b = await importSettled(file(T07B))
    const a = await importSettled(file(T07A))
    expect(store.getReport(a)!.status).toBe('pending_review')
    expect(getReview(store, b).supersedes?.reportId).toBe(a)
    confirmReport(store, b, {})
    expect(store.getReport(a)!.status).toBe('superseded')
    expect(ferritin()).toEqual(['81'])
  })

  it('t07a imported while t07b waits, then t07b discarded: t07a can still be reviewed and confirmed', async () => {
    const b = await importSettled(file(T07B))
    const a = await importSettled(file(T07A))
    discardReport(store, b)
    expect(store.getReport(b)).toBeNull()
    expect(store.getReport(a)!.status).toBe('pending_review')
    confirmReport(store, a, {})
    expect(store.getReport(a)!.status).toBe('confirmed')
    expect(ferritin()).toEqual(['18'])
  })

  it('an original left superseded by an amendment that is then discarded waits for review again', async () => {
    const a = await importSettled(file(T07A))
    const b = await importSettled(file(T07B))
    expect(store.getReport(b)!.supersedesReportId).toBe(a)
    // Data from before this fix: the original was stored superseded while its amendment still waited.
    store.db.prepare("UPDATE reports SET status = 'superseded' WHERE id = ?").run(a)
    discardReport(store, b)
    expect(store.getReport(a)!.status).toBe('pending_review')
    confirmReport(store, a, {})
    expect(ferritin()).toEqual(['18'])
  })

  /** A second amendment of t07a (Ferritin 82), read from t07b with one value changed. */
  const secondAmendment = async () => {
    const r = await extractPdf(sample(T07B), { catalogue: CATALOGUE })
    const row = r.rows.find((x) => x.reportedName === 'Ferritin')!
    row.reportedText = '82'
    row.value = 82
    return r
  }
  const confirmedReports = () => store.listReports(rami.id, 'confirmed').map((r) => r.id)

  async function twoAmendments(order: 'first-then-second' | 'second-then-first'): Promise<void> {
    const a = await importSettled(file(T07A))
    confirmReport(store, a, {})
    const b1 = await importSettled(file(T07B))
    const b2 = await importSettled(file('t07c-second-amendment.pdf', new TextEncoder().encode('%PDF-1.7 second amendment')), secondAmendment)
    expect(store.getReport(b1)!.supersedesReportId).toBe(a)
    expect(store.getReport(b2)!.supersedesReportId).toBe(a)
    store.setReportDate(b1, 'reportDate', '2025-11-06')
    store.setReportDate(b2, 'reportDate', '2025-11-09')
    for (const id of order === 'first-then-second' ? [b1, b2] : [b2, b1]) confirmReport(store, id, {})
    expect(confirmedReports()).toEqual([b2])
    expect(store.getReport(a)!.status).toBe('superseded')
    expect(store.getReport(b1)!.status).toBe('superseded')
    expect(ferritin()).toEqual(['82'])
    expect(store.confirmedResults(rami.id)).toHaveLength(5)
  }

  it('two amendments imported before confirming either, confirmed in issue order: the later-issued one wins (A8)', () => twoAmendments('first-then-second'))
  it('two amendments imported before confirming either, confirmed out of order: the later-issued one still wins (A8)', () => twoAmendments('second-then-first'))

  it('two amendments with no report dates to tell them apart: the one confirmed last wins (A8)', async () => {
    const a = await importSettled(file(T07A))
    confirmReport(store, a, {})
    const b1 = await importSettled(file(T07B))
    const b2 = await importSettled(file('t07c-second-amendment.pdf', new TextEncoder().encode('%PDF-1.7 second amendment')), secondAmendment)
    store.db.prepare('UPDATE reports SET report_date = NULL WHERE id IN (?, ?)').run(b1, b2)
    confirmReport(store, b2, {})
    store.confirmReportRows(b1, store.listReportResults(b1).map((r) => r.id))
    expect(confirmedReports()).toEqual([b1])
    expect(store.getReport(b2)!.status).toBe('superseded')
    expect(ferritin()).toEqual(['81'])
  })

  /** A further amendment with Ferritin set to the given value (read from t07b with that value changed). */
  const amendmentWith = (text: string) => async () => {
    const r = await extractPdf(sample(T07B), { catalogue: CATALOGUE })
    const row = r.rows.find((x) => x.reportedName === 'Ferritin')!
    row.reportedText = text
    row.value = Number(text)
    return r
  }
  const fakePdf = (tag: string) => new TextEncoder().encode(`%PDF-1.7 ${tag}`)

  it('a chain of amendments never leaves two confirmed: an older amendment confirmed last loses (Codex review)', async () => {
    const a = await importSettled(file(T07A))
    confirmReport(store, a, {})
    const b1 = await importSettled(file(T07B))
    const b2 = await importSettled(file('t07c.pdf', fakePdf('b2')), secondAmendment)
    store.setReportDate(b1, 'reportDate', '2025-11-06')
    store.setReportDate(b2, 'reportDate', '2025-11-09')
    confirmReport(store, b2, {})
    // A third amendment arrives: it replaces b2, the confirmed one.
    const b3 = await importSettled(file('t07d.pdf', fakePdf('b3')), amendmentWith('83'))
    expect(store.getReport(b3)!.supersedesReportId).toBe(b2)
    store.setReportDate(b3, 'reportDate', '2025-11-12')
    confirmReport(store, b3, {})
    // The oldest amendment, still waiting, is confirmed last: it points at a, not at b2 or b3.
    confirmReport(store, b1, {})
    expect(confirmedReports()).toEqual([b3])
    expect(store.getReport(b1)!.status).toBe('superseded')
    expect(ferritin()).toEqual(['83'])
  })

  it('deleting the winning amendment brings back the other confirmed amendment, not the original (Codex review)', async () => {
    const a = await importSettled(file(T07A))
    confirmReport(store, a, {})
    const b1 = await importSettled(file(T07B))
    const b2 = await importSettled(file('t07c.pdf', fakePdf('b2')), secondAmendment)
    store.setReportDate(b1, 'reportDate', '2025-11-06')
    store.setReportDate(b2, 'reportDate', '2025-11-09')
    confirmReport(store, b1, {})
    confirmReport(store, b2, {})
    expect(confirmedReports()).toEqual([b2])
    deleteReport(store, b2)
    expect(confirmedReports()).toEqual([b1])
    expect(store.getReport(a)!.status).toBe('superseded')
    expect(ferritin()).toEqual(['81'])
  })

  it('deleting the only amendment still brings back the original', async () => {
    const a = await importSettled(file(T07A))
    confirmReport(store, a, {})
    const b = await importSettled(file(T07B))
    confirmReport(store, b, {})
    deleteReport(store, b)
    expect(confirmedReports()).toEqual([a])
    expect(ferritin()).toEqual(['18'])
  })

  it('t07a still waiting for review when t07b arrives: confirming t07b supersedes it', async () => {
    const a = await importSettled(file(T07A))
    const b = await importSettled(file(T07B))
    expect(store.getReport(b)!.supersedesReportId).toBe(a)
    confirmReport(store, b, {})
    expect(store.getReport(a)!.status).toBe('superseded')
    expect(ferritin()).toEqual(['81'])
  })
})

describe('amended reports, unusual orders (audit of 1.4.0)', () => {
  type Over = { accession?: string; labName?: string; collectedAt?: string; reportDate?: string | null; amended?: boolean; supersedes?: string | null; value?: number }
  const EXTRACT = { language: 'en', printedPatient: { name: null, dateOfBirth: null, dobIso: null, dobCandidates: [], sex: null }, comments: [], previousRows: [] }
  /** A made-up waiting report with one ferritin row. */
  function make(o: Over = {}): string {
    const id = store.createReport({
      profileId: rami.id, labName: o.labName ?? 'Lab X', collectedAt: o.collectedAt ?? '2025-11-04', reportDate: o.reportDate ?? null, fasting: null,
      status: 'pending_review', sourceKind: 'pdf', accession: o.accession ?? 'N-1', supersedesReportId: o.supersedes ?? null,
      extract: { ...EXTRACT, amended: o.amended ?? false } as never
    })
    const v = o.value ?? 18
    store.addResult({ reportId: id, testId: 'ferritin', reportedName: 'Ferritin', reportedText: String(v), value: v, unit: 'ng/mL', status: 'pending' } as never)
    return id
  }
  const status = (id: string) => store.getReport(id)!.status

  it('A1: an older amendment linked to the newer one and confirmed last does not replace it', () => {
    const o = make({ reportDate: '2025-11-05' })
    store.confirmReport(o)
    const newer = make({ amended: true, supersedes: o, reportDate: '2025-11-09', value: 82 })
    store.confirmReport(newer)
    const older = make({ amended: true, supersedes: newer, reportDate: '2025-11-06', value: 81 })
    store.confirmReport(older)
    expect([o, newer, older].map(status)).toEqual(['superseded', 'confirmed', 'superseded'])
    expect(ferritin()).toEqual(['82'])
  })

  it('A1: the same when the original was never imported, so the newer amendment has no link', () => {
    const newer = make({ amended: true, reportDate: '2025-11-09', value: 82 })
    store.confirmReport(newer)
    const older = make({ amended: true, supersedes: newer, reportDate: '2025-11-06', value: 81 })
    store.confirmReport(older)
    expect([newer, older].map(status)).toEqual(['confirmed', 'superseded'])
  })

  it('A1: a newer amendment still waiting for review is not retired by an older one, and wins once confirmed', () => {
    const newer = make({ amended: true, reportDate: '2025-11-09', value: 82 })
    const older = make({ amended: true, supersedes: newer, reportDate: '2025-11-06', value: 81 })
    store.confirmReport(older)
    expect([newer, older].map(status)).toEqual(['pending_review', 'confirmed'])
    store.confirmReport(newer)
    expect([newer, older].map(status)).toEqual(['confirmed', 'superseded'])
  })

  it('A3: deleting the middle amendment keeps the family together, so one version stays active', () => {
    const o = make({ reportDate: '2025-11-05' })
    store.confirmReport(o)
    const b = make({ amended: true, supersedes: o, reportDate: '2025-11-06', value: 81 })
    store.confirmReport(b)
    const c = make({ amended: true, supersedes: b, reportDate: '2025-11-09', value: 82 })
    deleteReport(store, b)
    expect(store.getReport(c)!.supersedesReportId).toBe(o)
    expect(status(o)).toBe('confirmed')
    store.confirmReport(c)
    expect([o, c].map(status)).toEqual(['superseded', 'confirmed'])
  })

  it('A3: the same when the first of a family without an original is deleted, or a waiting one is discarded', () => {
    const a = make({ amended: true, reportDate: '2025-11-05' })
    store.confirmReport(a)
    const b = make({ amended: true, supersedes: a, reportDate: '2025-11-06', value: 81 })
    const c = make({ amended: true, supersedes: a, reportDate: '2025-11-09', value: 82 })
    deleteReport(store, a)
    store.confirmReport(c)
    expect([b, c].map(status)).toEqual(['superseded', 'confirmed'])
    const d = make({ amended: true, supersedes: c, reportDate: '2025-11-10', value: 83 })
    const e = make({ amended: true, supersedes: d, reportDate: '2025-11-12', value: 84 })
    discardReport(store, d)
    store.confirmReport(e)
    expect([c, e].map(status)).toEqual(['superseded', 'confirmed'])
  })

  const reading = async (over: { amended: boolean; collected?: string; labName?: string | null; ext?: Partial<ExtractedReport>; ferritin?: string }) => {
    const r = await extractPdf(sample(over.amended ? T07B : T07A), { catalogue: CATALOGUE })
    if (over.ferritin) Object.assign(r.rows.find((x) => x.reportedName === 'Ferritin')!, { reportedText: over.ferritin, value: Number(over.ferritin) })
    const day = over.collected ?? '2025-11-04'
    return { ...r, collected: { printed: day, iso: day, candidates: [] }, reported: null, ...(over.labName !== undefined ? { labName: over.labName } : {}), ...over.ext }
  }
  const bring = async (tag: string, over: Parameters<typeof reading>[0]) => {
    const o = await importRaw(file(`${tag}.pdf`, fake(tag)), () => reading(over))
    if (o.kind !== 'imported') throw new Error(`expected imported, got ${o.kind}`)
    return o.reportId
  }
  const fake = (tag: string) => new TextEncoder().encode(`%PDF-1.7 ${tag}`)
  const settle = (id: string) => acceptRows(store, id, getReview(store, id).rows.map((r) => r.resultId))

  it('A2: the same number on another date is asked about, never replaced by itself', async () => {
    const o = await bring('o', { amended: false, collected: '2024-01-10' })
    settle(o)
    confirmReport(store, o, {})
    const a = await bring('a', { amended: true })
    settle(a)
    expect(store.getReport(a)!.supersedesReportId).toBeNull()
    expect(getReview(store, a).amendQuestion).toMatchObject({ reportId: o, thisIsAmended: true, collectedAt: '2024-01-10' })
    expect(() => confirmReport(store, a, {})).toThrow(/another version/)
    answerAmendQuestion(store, a, false)
    expect(getReview(store, a).amendQuestion).toBeNull()
    confirmReport(store, a, {})
    expect([o, a].map(status)).toEqual(['confirmed', 'confirmed'])
  })

  it('A2: answering "same report" links them, and confirming replaces the earlier one', async () => {
    const o = await bring('o', { amended: false, collected: '2024-01-10' })
    settle(o)
    confirmReport(store, o, {})
    const a = await bring('a', { amended: true })
    settle(a)
    answerAmendQuestion(store, a, true)
    expect(status(o)).toBe('confirmed') // nothing changes before confirming
    confirmReport(store, a, {})
    expect([o, a].map(status)).toEqual(['superseded', 'confirmed'])
  })

  it('A2: an original on another date than a confirmed amendment waits for review and is asked about', async () => {
    const a = await bring('a', { amended: true, labName: null })
    settle(a)
    confirmReport(store, a, {})
    const o = await bring('o', { amended: false, collected: '2024-01-10' })
    expect(status(o)).toBe('pending_review')
    expect(getReview(store, o).amendQuestion).toMatchObject({ reportId: a, thisIsAmended: false })
    answerAmendQuestion(store, o, true)
    expect([a, o].map(status)).toEqual(['confirmed', 'superseded'])
    expect(store.getReport(a)!.supersedesReportId).toBe(o)
  })

  const open = (printed: string, ...candidates: string[]) => ({ printed, iso: null, candidates })
  const link = (id: string) => store.getReport(id)!.supersedesReportId
  const confirmNow = (id: string) => {
    settle(id)
    confirmReport(store, id, {})
  }

  it('round 3: a collection date nobody answered yet settles nothing, also when only one is offered', async () => {
    // The original prints no collection date: its report date is only a suggestion.
    const o = await bring('o', { amended: false, ext: { collected: null, reported: { printed: '2025-11-04', iso: '2025-11-04', candidates: [] } } })
    const a = await bring('a', { amended: true })
    settle(a)
    expect(link(a)).toBeNull()
    expect(getReview(store, a).amendQuestion).toMatchObject({ reportId: o })
    expect(() => confirmReport(store, a, {})).toThrow(/another version/)
    // Once it is answered they are linked by themselves, and the question is gone.
    answerDate(store, o, 'collectedAt', '2025-11-04')
    expect(link(a)).toBe(o)
    expect(getReview(store, a).amendQuestion).toBeNull()
    confirmReport(store, a, {})
    expect([o, a].map(status)).toEqual(['superseded', 'confirmed'])
  })

  it('round 3: answering the report date does not link an amendment whose collection date is still open', async () => {
    const o = await bring('o', { amended: false, collected: '2025-04-05' })
    confirmNow(o)
    const a = await bring('a', { amended: true, ext: { layoutKey: null, collected: open('04/05/2025', '2025-04-05', '2025-05-04'), reported: open('smudged') } })
    answerDate(store, a, 'reportDate', '2025-05-06')
    expect(link(a)).toBeNull()
    answerDate(store, a, 'collectedAt', '2025-05-04')
    expect(link(a)).toBeNull()
    expect(getReview(store, a).amendQuestion).toMatchObject({ reportId: o })
  })

  it('round 3: "Different reports" holds when the date of either report is settled later', async () => {
    const a = await bring('a', { amended: true, ext: { layoutKey: null, collected: open('04/11/2025', '2025-04-11', '2025-11-04') } })
    const o = await bring('o', { amended: false })
    expect(getReview(store, o).amendQuestion).toMatchObject({ reportId: a, thisIsAmended: false })
    answerAmendQuestion(store, o, false)
    answerDate(store, a, 'collectedAt', '2025-11-04')
    expect([link(a), link(o)]).toEqual([null, null])
    expect(getReview(store, a).amendQuestion).toBeNull()
    confirmNow(o)
    // What they repeat of each other is asked row by row, as for any two reports of one day.
    for (const g of getReview(store, a).duplicates) answerDuplicate(store, a, g.resultId, 'keep_both')
    confirmNow(a)
    expect([o, a].map(status)).toEqual(['confirmed', 'confirmed'])
  })

  it('round 3: that answer also covers the other versions of the same report, and outlives the one it was given about', async () => {
    const o = await bring('o', { amended: false, collected: '2024-01-10' })
    const a = await bring('a', { amended: true })
    expect(getReview(store, a).amendQuestion).toMatchObject({ reportId: o })
    answerAmendQuestion(store, a, false)
    const b = make({ accession: store.getReport(o)!.accession!, labName: store.getReport(o)!.labName, collectedAt: '2024-01-10', amended: true, supersedes: o, value: 81 })
    store.confirmReport(b)
    discardReport(store, a)
    const again = make({ accession: store.getReport(o)!.accession!, labName: store.getReport(o)!.labName, collectedAt: '2024-01-10', amended: true, value: 90 })
    store.updateReportHeader(again, { extract: { ...store.getReport(again)!.extract!, amendAnswers: [{ reportId: b, same: false }] } })
    deleteReport(store, b)
    recheckAmendLinks(store, again)
    expect(link(again)).toBeNull()
    expect(getReview(store, again).amendQuestion).toBeNull()
  })

  it('round 3: "Same report" on two different days is not asked again by a later answer', async () => {
    const o = await bring('o', { amended: false, collected: '2024-01-10' })
    confirmNow(o)
    const a = await bring('a', { amended: true, ext: { reported: open('smudged') } })
    answerAmendQuestion(store, a, true)
    answerDate(store, a, 'reportDate', '2025-11-06')
    expect(link(a)).toBe(o)
    expect(getReview(store, a).amendQuestion).toBeNull()
    confirmNow(a)
    expect([o, a].map(status)).toEqual(['superseded', 'confirmed'])
  })

  it('round 3: a link version 1.4.0 made between two days is asked about before it replaces anything', () => {
    const legacy = (): [string, string] => {
      const o = make({ collectedAt: '2025-01-10' })
      store.confirmReport(o)
      const a = make({ collectedAt: '2025-10-04', amended: true, supersedes: o, value: 81 })
      acceptRows(store, a, store.listReportResults(a).map((r) => r.id))
      return [o, a]
    }
    const [o, a] = legacy()
    expect(() => confirmReport(store, a, {})).toThrow(/another version/)
    const v = getReview(store, a)
    expect(v.supersedes).toBeNull()
    expect(v.amendQuestion).toMatchObject({ reportId: o, collectedAt: '2025-01-10' })
    answerAmendQuestion(store, a, false)
    confirmReport(store, a, {})
    expect([o, a].map(status)).toEqual(['confirmed', 'confirmed'])
  })

  it('round 3: the same link still replaces the earlier report when the person says so, or when both days agree', () => {
    const o = make({ collectedAt: '2025-01-10' })
    store.confirmReport(o)
    const a = make({ collectedAt: '2025-10-04', amended: true, supersedes: o, value: 81 })
    acceptRows(store, a, store.listReportResults(a).map((r) => r.id))
    answerAmendQuestion(store, a, true)
    confirmReport(store, a, {})
    expect([o, a].map(status)).toEqual(['superseded', 'confirmed'])
    const o2 = make({ accession: 'N-7', collectedAt: '2025-01-10' })
    store.confirmReport(o2)
    const a2 = make({ accession: 'N-7', collectedAt: '2025-01-10T09:15', amended: true, supersedes: o2, value: 82 })
    acceptRows(store, a2, store.listReportResults(a2).map((r) => r.id))
    expect(getReview(store, a2).supersedes?.reportId).toBe(o2)
    confirmReport(store, a2, {})
    expect(status(o2)).toBe('superseded')
  })

  it('round 3: a question moves to the version in use when the report it was about is replaced', async () => {
    const o = await bring('o', { amended: false })
    confirmNow(o)
    const a = await bring('a', { amended: true, labName: null })
    expect(getReview(store, a).amendQuestion).toMatchObject({ reportId: o })
    const b = await bring('b', { amended: true, ferritin: '82' })
    confirmNow(b)
    expect(status(o)).toBe('superseded')
    expect(getReview(store, a).amendQuestion).toMatchObject({ reportId: b })
  })

  it('round 3: a report whose question was settled from the other side leaves the waiting list', () => {
    const o = make()
    store.confirmReport(o)
    const a = make({ amended: true, value: 81 })
    store.saveDateQuestion(a, { field: 'collectedAt', printed: '04/11/2025', options: [{ iso: '2025-04-11', label: '' }, { iso: '2025-11-04', label: '' }], answer: null })
    store.updateReportHeader(o, { extract: { ...store.getReport(o)!.extract!, amendQuestion: { reportId: a } } }) // asked by Retry
    expect(store.listReportsWithWaitingRows(rami.id).map((r) => r.id)).toEqual([o])
    answerDate(store, a, 'collectedAt', '2025-11-04')
    expect(link(a)).toBe(o)
    expect(getReview(store, o).amendQuestion).toBeNull()
    expect(getReview(store, o).blockers).toEqual([])
    expect(store.listReportsWithWaitingRows(rami.id)).toEqual([])
  })

  it('round 3: with every amendment gone, whichever way, the original can be used again', async () => {
    for (const first of ['a', 'b'] as const) {
      const n = `CH-${first}`
      const a = await bring(`${n}a`, { amended: true, ext: { accession: n } })
      const b = await bring(`${n}b`, { amended: true, ferritin: '82', ext: { accession: n } })
      const [keep, wait] = first === 'a' ? [b, a] : [a, b]
      confirmNow(keep)
      const o = await bring(`${n}o`, { amended: false, ext: { accession: n } })
      expect(status(o), first).toBe('superseded')
      deleteReport(store, keep)
      expect(status(wait), first).toBe('pending_review')
      discardReport(store, wait)
      expect(status(o), first).toBe('pending_review')
      discardReport(store, o)
    }
  })

  it('round 3: deleting every other version never leaves the last one hidden', () => {
    const o = make({ reportDate: '2025-11-05' })
    const older = make({ amended: true, supersedes: o, reportDate: '2025-11-07', value: 80 })
    const newer = make({ amended: true, supersedes: older, reportDate: '2025-11-09', value: 81 })
    store.confirmReport(o)
    store.confirmReport(newer)
    expect([o, older, newer].map(status)).toEqual(['superseded', 'superseded', 'confirmed'])
    deleteReport(store, newer)
    expect([o, older].map(status)).toEqual(['confirmed', 'superseded'])
    deleteReport(store, o)
    expect(status(older)).toBe('pending_review')
  })

  it('round 4: a link 1.4.0 made to a report whose lab nobody could read is asked about', () => {
    const o = make()
    store.confirmReport(o)
    const a = make({ labName: 'Unknown lab', amended: true, supersedes: o, value: 81 })
    settle(a)
    expect(() => confirmReport(store, a, {})).toThrow(/another version/)
    expect(link(a)).toBeNull()
    expect(getReview(store, a).amendQuestion).toMatchObject({ reportId: o })
    answerAmendQuestion(store, a, true)
    confirmReport(store, a, {})
    expect([o, a].map(status)).toEqual(['superseded', 'confirmed'])
  })

  it('round 4: a question about an amendment that is deleted goes on about the version that comes back', () => {
    const o = make()
    store.confirmReport(o)
    const b = make({ amended: true, supersedes: o, value: 81 })
    store.confirmReport(b)
    const c = make({ labName: 'Unknown lab', amended: true, value: 82 })
    store.updateReportHeader(c, { extract: { ...store.getReport(c)!.extract!, amendQuestion: { reportId: b } } })
    settle(c)
    deleteReport(store, b)
    expect(getReview(store, c).amendQuestion).toMatchObject({ reportId: o })
    expect(() => confirmReport(store, c, {})).toThrow(/another version/)
  })

  it('round 4: of two reports he called different, an amendment never picks one by itself', async () => {
    const first = await bring('one', { amended: false })
    const second = make({ accession: store.getReport(first)!.accession!, labName: store.getReport(first)!.labName, value: 44 })
    store.saveAmendAnswer(second, first, false)
    confirmNow(first)
    store.confirmReport(second)
    const a = await bring('a', { amended: true, ferritin: '82' })
    expect(link(a)).toBeNull()
    const asked = getReview(store, a).amendQuestion!.reportId
    expect([first, second]).toContain(asked)
    // Not that one: the other is the only one left, so it is the one amended.
    answerAmendQuestion(store, a, false)
    expect(link(a) ?? getReview(store, a).amendQuestion?.reportId).toBe([first, second].find((x) => x !== asked))
  })

  it('round 4: a report is not refused as a repeat of one whose own date is still open', async () => {
    await bring('o', { amended: false, ext: { layoutKey: null, collected: open('01/02/2025', '2025-02-01', '2025-01-02') } })
    const clear = await importRaw(file('n.pdf', fake('n')), () => reading({ amended: false, collected: '2025-01-02', ext: { layoutKey: null } }))
    expect(clear.kind).toBe('imported')
    // A photo of the same page prints the same date: still a repeat.
    const photo = await importRaw(file('p.pdf', fake('p')), () => reading({ amended: false, ext: { layoutKey: null, collected: open('01/02/2025', '2025-02-01', '2025-01-02') } }))
    expect(photo.kind).toBe('duplicate_file')
  })

  it('A11: "leave out the new one" is forgotten when the report it was about is replaced', () => {
    const o = make({ reportDate: '2025-11-05' })
    store.confirmReport(o)
    const other = make({ accession: 'N-2' })
    const row = store.listReportResults(other)[0].id
    store.saveDuplicateAnswer(row, store.listReportResults(o)[0].id, 'skip_new')
    const amended = make({ amended: true, supersedes: o, reportDate: '2025-11-09', value: 81 })
    store.confirmReport(amended)
    expect(store.duplicateAnswers(other).size).toBe(0)
    store.confirmReport(other)
    expect(ferritin().sort()).toEqual(['18', '81'])
  })
})

describe('amendChanges and sameLab', () => {
  const row = (testId: string | null, reportedName: string, reportedText: string, unit: string | null): StoredResult =>
    ({ testId, reportedName, reportedText, unit, review: null }) as unknown as StoredResult
  it('lists changed, added and removed rows as printed and leaves unchanged rows out', () => {
    const before = [row('ferritin', 'Ferritin', '18', 'ng/mL'), row('tsh', 'TSH', '2.1', 'mIU/L'), row(null, 'Odd test', '4', null)]
    const after = [row('ferritin', 'Ferritin', '18', 'ng/mL'), row('tsh', 'TSH', '2.4', 'mIU/L'), row('hba1c', 'HbA1c', '5.6', '%')]
    expect(amendChanges(before, after)).toEqual([
      { testName: 'TSH', kind: 'changed', before: '2.1 mIU/L', after: '2.4 mIU/L' },
      { testName: 'HbA1c', kind: 'added', before: null, after: '5.6 %' },
      { testName: 'Odd test', kind: 'removed', before: '4', after: null }
    ])
  })
  it('compares lab names loosely', () => {
    expect(sameLab('Qadisha Ridge Laboratories', 'QADISHA RIDGE  laboratories.')).toBe(true)
    expect(sameLab('Qadisha Ridge Laboratories', 'Hillside Medical Lab')).toBe(false)
  })
})
