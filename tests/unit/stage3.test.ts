// Stage 3 (N-020): own tests for names no catalogue test fits, the AI's test suggestion confirmed by Ali, and lab
// names corrected in place or merged after one question.
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { closeLab, distinctiveWords, labKey } from '../../src/core/labs'
import { matchTest } from '../../src/core/match'
import { StandInProvider } from '../../src/main/ai/providers'
import { askable, parseMatches } from '../../src/main/ai/test-match'
import { CATALOGUE } from '../../src/main/db/catalogue'
import { Store } from '../../src/main/db/store'
import type { ExtractedReport, ExtractedRow } from '../../src/main/extract/types'
import { buildTestHistory, mergeOwnTest } from '../../src/main/services/history'
import { importFiles } from '../../src/main/services/import'
import { answerLab, renameLab } from '../../src/main/services/labs'
import { planAmendment } from '../../src/main/services/amend'
import { acceptRows, confirmReport, correctRow, discardReport, getReview, OWN_TEST } from '../../src/main/services/review'
import type { ImportFile, Profile } from '../../src/shared/types'

const root = join(process.cwd(), '.test-data')
let store: Store
let dir: string
let rami: Profile

beforeEach(() => {
  mkdirSync(root, { recursive: true })
  dir = mkdtempSync(join(root, 'stage3-'))
  store = Store.open(dir)
  store.seedCatalogue(CATALOGUE)
  rami = store.createProfile({ name: 'Rami Haddad', dateOfBirth: '1984-03-12', sex: 'male' })
})
afterEach(() => {
  store.close()
  rmSync(dir, { recursive: true, force: true })
})

type RowSpec = { label: string; value: number; unit: string; testId?: string | null; candidates?: string[] }

function report(lab: string, date: string, rows: RowSpec[]): ExtractedReport {
  return {
    kind: 'text-pdf',
    language: 'en',
    pageCount: 1,
    layoutKey: `layout-${labKey(lab)}`,
    labName: lab,
    labLocation: null,
    accession: null,
    amended: false,
    patient: { name: 'Rami Haddad', dateOfBirth: { printed: '12/03/1984', iso: '1984-03-12', candidates: [] }, sex: 'male' },
    collected: { printed: date, iso: `${date}T08:00`, candidates: [] },
    reported: null,
    fasting: null,
    comments: [],
    rows: rows.map(
      (r, i): ExtractedRow => ({
        position: i,
        section: null,
        reportedName: r.label,
        labelAlt: null,
        reportedText: String(r.value),
        value: r.value,
        comparator: null,
        decimals: 0,
        qualitative: null,
        unit: r.unit,
        refText: null,
        refLow: null,
        refHigh: null,
        labFlag: null,
        current: true,
        testId: r.testId ?? null,
        candidates: (r.candidates ?? []).map((id) => ({ testId: id, name: CATALOGUE.find((t) => t.id === id)!.name })),
        box: { page: 1, x: 0.1, y: 0.2 + i * 0.03, w: 0.8, h: 0.025 },
        fieldBoxes: {},
        issues: []
      })
    )
  }
}

const file = (name: string): ImportFile => ({ name, bytes: new TextEncoder().encode(`%PDF-1.7 synthetic ${name}`).buffer as ArrayBuffer })

/** Accepts every row (text PDFs wait for Ali's accept) and confirms the report. */
function confirm(reportId: string): void {
  acceptRows(store, reportId, getReview(store, reportId).rows.map((r) => r.resultId))
  confirmReport(store, reportId, { patientConfirmed: false })
}

async function importOne(ext: ExtractedReport, name: string, ai = false): Promise<string> {
  const deps = { extract: vi.fn(async () => structuredClone(ext)), ...(ai ? { aiRows: { provider: () => new StandInProvider(), standIn: true } } : {}) }
  const [o] = await importFiles(store, rami.id, [file(name)], deps)
  if (o.kind !== 'imported') throw new Error(`not imported: ${JSON.stringify(o)}`)
  return o.reportId
}

describe('lab names (core)', () => {
  it('reads spellings of one lab as one key, and finds close names', () => {
    expect(labKey('HILLSIDE  Lab.')).toBe(labKey('Hillside lab'))
    expect(distinctiveWords('Hillside Example Medical Laboratory')).toEqual(['hillside'])
    expect(closeLab('Hillside Lab', ['Hillside Example Medical Laboratory', 'Qadisha Ridge Laboratories'])).toBe('Hillside Example Medical Laboratory')
    expect(closeLab('Qadisha Lab', ['Qadisha Ridge Laboratories'])).toBe('Qadisha Ridge Laboratories')
    expect(closeLab('Saint George Lab', ['Saint Joseph Laboratory'])).toBeNull()
    expect(closeLab('hillside lab', ['Hillside Lab'])).toBeNull() // same key: the same lab, nothing to ask
    expect(closeLab('Hillside Lab', ['Hillside Example Medical Laboratory'], () => true)).toBeNull()
  })
})

describe('AI test suggestions (parsing)', () => {
  const qs = [
    { label: 'White cell count', unit: '10^3/uL', section: null, candidates: ['wbc', 'platelets'] },
    { label: 'Mystery marker', unit: 'U/mL', section: null, candidates: ['psa-total'] }
  ]
  const ids = new Set(CATALOGUE.map((t) => t.id))
  it('takes known ids and null as "no known test"; refuses anything else', () => {
    expect(parseMatches({ matches: [{ n: 0, testId: 'wbc' }, { n: 1, testId: null }] }, qs, ids)).toEqual(['wbc', 'none'])
    expect(parseMatches({ matches: [{ n: 0, testId: 'made-up' }, { n: 1, testId: null }] }, qs, ids)).toBeNull()
    expect(parseMatches({ matches: [{ n: 0, testId: 'wbc' }] }, qs, ids)).toBeNull()
  })
  it('never takes a fasting/random glucose pick from the model, and never asks about it', () => {
    expect(parseMatches({ matches: [{ n: 0, testId: 'glucose-fasting' }, { n: 1, testId: null }] }, qs, ids)).toEqual([null, 'none'])
    expect(askable({ label: 'Glucose', unit: 'mg/dL', section: null, candidates: ['glucose-fasting', 'glucose-random'] })).toBe(false)
  })
})

describe('own tests', () => {
  it('adds a name no catalogue test fits as its own test, joined across labs', async () => {
    const a = await importOne(report('Hillside Example Medical Laboratory', '2026-03-10', [{ label: 'Troponin Q', value: 4, unit: 'ng/L' }]), 'a.pdf')
    const row = getReview(store, a).rows[0]
    expect(row.ownTest).toBe(true)
    expect(row.issues).toEqual([])
    expect(store.getTest(row.testId!)).toMatchObject({ name: 'Troponin Q', own: true, defaultUnit: 'ng/L', category: 'Other tests' })
    const b = await importOne(report('Qadisha Ridge Laboratories', '2026-05-10', [{ label: 'TROPONIN  Q', value: 5, unit: 'ng/L' }]), 'b.pdf')
    expect(getReview(store, b).rows[0].testId).toBe(row.testId)
    confirm(a)
    confirm(b)
    expect(buildTestHistory(store, rami.id, row.testId!).points).toHaveLength(2)
  })

  it('merges an own test into a known test: results move and each lab remembers its name', async () => {
    const a = await importOne(report('Hillside Example Medical Laboratory', '2026-03-10', [{ label: 'Ferritin level XYZ', value: 80, unit: 'ng/mL' }]), 'a.pdf')
    const own = getReview(store, a).rows[0].testId!
    confirm(a)
    const view = mergeOwnTest(store, rami.id, own, 'ferritin')
    expect(view.test.id).toBe('ferritin')
    expect(view.points).toHaveLength(1)
    expect(store.getTest(own)).toBeNull()
    expect(store.listLabAliases()).toContainEqual({ text: 'Ferritin level XYZ', testId: 'ferritin', labName: 'Hillside Example Medical Laboratory' })
    expect(() => mergeOwnTest(store, rami.id, 'ferritin', 'tsh')).toThrow(/not one of your own/)
  })

  it('keeps a row as its own test from Review, and removes unused own tests', async () => {
    const a = await importOne(report('Hillside Example Medical Laboratory', '2026-03-10', [{ label: 'Neutro thing', value: 3, unit: '10^3/uL', candidates: ['neutrophils-abs', 'neutrophils-pct'] }]), 'a.pdf')
    const row = getReview(store, a).rows[0]
    expect(row.testId).toBeNull()
    const v = correctRow(store, { reportId: a, resultId: row.resultId, field: 'test', value: OWN_TEST })
    const own = v.rows[0].testId!
    expect(store.getTest(own)?.own).toBe(true)
    expect(v.rows[0].issues.some((i) => i.kind === 'unknown_test')).toBe(false)
    expect(v.tests.at(-1)).toMatchObject({ testId: own, category: 'Your own tests' })
    discardReport(store, a)
    expect(store.getTest(own)).toBeNull()
  })
})

describe('AI suggestion on import', () => {
  it('pre-selects the suggestion, waits for one click, and the lab learns the name once accepted', async () => {
    const lab = 'Hillside Example Medical Laboratory'
    const a = await importOne(report(lab, '2026-03-10', [{ label: 'White cell count', value: 6, unit: '10^3/uL', candidates: ['wbc', 'platelets'] }]), 'a.pdf', true)
    const row = getReview(store, a).rows[0]
    expect(row.testId).toBe('wbc')
    expect(row.aiSuggested).toBe('wbc')
    expect(row.issues.map((i) => i.message)).toEqual(['Probably White blood cells (suggested by AI). Accept it, or choose another test.'])
    confirm(a)
    expect(store.listLabAliases()).toContainEqual({ text: 'White cell count', testId: 'wbc', labName: lab })
    // The next report from that lab matches it without asking.
    expect(matchTest('White cell count', store.listTests(), store.listLabAliases(), { labName: lab })).toMatchObject({ testId: 'wbc', via: 'lab-alias' })
  })

  it('does not suggest between fasting and random glucose', async () => {
    const a = await importOne(report('Hillside Example Medical Laboratory', '2026-03-10', [{ label: 'Glucose', value: 90, unit: 'mg/dL', candidates: ['glucose-fasting', 'glucose-random'] }]), 'a.pdf', true)
    const row = getReview(store, a).rows[0]
    expect(row.testId).toBeNull()
    expect(row.aiSuggested).toBeNull()
  })
})

describe('lab names (import, edit, merge)', () => {
  const rows = [{ label: 'Ferritin', value: 80, unit: 'ng/mL', testId: 'ferritin' }]

  it('files a different case of a known lab under it without asking', async () => {
    await importOne(report('Hillside Lab', '2026-03-10', rows), 'a.pdf')
    const b = await importOne(report('HILLSIDE LAB', '2026-05-10', rows), 'b.pdf')
    const r = getReview(store, b).report
    expect(r).toMatchObject({ labName: 'Hillside Lab', printedLabName: 'HILLSIDE LAB', labQuestion: null })
  })

  it('asks once about a close spelling; "same lab" files every report of it under the known lab', async () => {
    const a = await importOne(report('Hillside Example Medical Laboratory', '2026-03-10', rows), 'a.pdf')
    confirm(a)
    const b = await importOne(report('Hillside Lab', '2026-05-10', rows), 'b.pdf')
    expect(getReview(store, b).report.labQuestion).toEqual({ sameAs: 'Hillside Example Medical Laboratory' })
    answerLab(store, b, true)
    expect(getReview(store, b).report).toMatchObject({ labName: 'Hillside Example Medical Laboratory', printedLabName: 'Hillside Lab', labQuestion: null })
    // A later report printing that spelling goes straight to the lab.
    const c = await importOne(report('Hillside Lab', '2026-07-10', rows), 'c.pdf')
    expect(getReview(store, c).report).toMatchObject({ labName: 'Hillside Example Medical Laboratory', labQuestion: null })
  })

  it('"different labs" is never asked again', async () => {
    await importOne(report('Hillside Example Medical Laboratory', '2026-03-10', rows), 'a.pdf')
    const b = await importOne(report('Hillside Lab', '2026-05-10', rows), 'b.pdf')
    answerLab(store, b, false)
    expect(getReview(store, b).report.labQuestion).toBeNull()
    const c = await importOne(report('Hillside Lab', '2026-07-10', rows), 'c.pdf')
    expect(getReview(store, c).report).toMatchObject({ labName: 'Hillside Lab', labQuestion: null })
  })

  it('an edit renames the lab everywhere, keeps its aliases and the printed name, and later reports follow', async () => {
    const lab = 'HILLSIDE EXAMPLE MEDICAL LAB'
    const a = await importOne(report(lab, '2026-03-10', rows), 'a.pdf')
    store.addLabAlias('wbc', 'White cell count', 'en', lab)
    renameLab(store, a, 'Hillside Example Medical Laboratory')
    expect(getReview(store, a).report).toMatchObject({ labName: 'Hillside Example Medical Laboratory', printedLabName: lab })
    expect(store.listLabAliases()).toContainEqual({ text: 'White cell count', testId: 'wbc', labName: 'Hillside Example Medical Laboratory' })
    // The reader still finds the alias under the printed spelling.
    expect(store.listLabAliases()).toContainEqual({ text: 'White cell count', testId: 'wbc', labName: lab })
    const b = await importOne(report(lab, '2026-05-10', rows), 'b.pdf')
    expect(getReview(store, b).report.labName).toBe('Hillside Example Medical Laboratory')
    expect(() => renameLab(store, a, '   ')).toThrow(/Type the lab name/)
  })

  it('renaming "Unknown lab" changes only that report', async () => {
    const a = await importOne({ ...report('x', '2026-03-10', rows), labName: null }, 'a.pdf')
    const b = await importOne({ ...report('x', '2026-05-10', rows), labName: null }, 'b.pdf')
    renameLab(store, a, 'Hillside Example Medical Laboratory')
    expect(getReview(store, a).report.labName).toBe('Hillside Example Medical Laboratory')
    expect(getReview(store, b).report.labName).toBe('Unknown lab')
  })
})

// Codex review of 0.5.0 (2026-12-12): each case below was a confirmed bug.
describe('0.5.1 fixes', () => {
  it('joining an own test moves only this profile\'s results', async () => {
    const lab = 'Hillside Example Medical Laboratory'
    const a = await importOne(report(lab, '2026-03-10', [{ label: 'Ferritin level XYZ', value: 80, unit: 'ng/mL' }]), 'a.pdf')
    const own = getReview(store, a).rows[0].testId!
    confirm(a)
    const mona = store.createProfile({ name: 'Mona Haddad', dateOfBirth: '1986-05-02', sex: 'female' })
    const deps = { extract: vi.fn(async () => report(lab, '2026-04-10', [{ label: 'Ferritin level XYZ', value: 40, unit: 'ng/mL' }])) }
    const [o] = await importFiles(store, mona.id, [file('m.pdf')], deps)
    if (o.kind !== 'imported') throw new Error('not imported')
    expect(getReview(store, o.reportId).rows[0].testId).toBe(own)
    mergeOwnTest(store, rami.id, own, 'ferritin')
    expect(getReview(store, o.reportId).rows[0].testId).toBe(own) // Mona's result stays
    expect(store.getTest(own)?.own).toBe(true)
    expect(buildTestHistory(store, rami.id, 'ferritin').points).toHaveLength(1)
  })

  it('an AI-suggested test is not confirmed by correcting another field of the row', async () => {
    const a = await importOne(report('Hillside Example Medical Laboratory', '2026-03-10', [{ label: 'White cell count', value: 6, unit: '10^3/uL', candidates: ['wbc', 'platelets'] }]), 'a.pdf', true)
    const row = getReview(store, a).rows[0]
    correctRow(store, { reportId: a, resultId: row.resultId, field: 'ref', value: '4 - 11' })
    expect(() => confirmReport(store, a, { patientConfirmed: false })).toThrow()
    correctRow(store, { reportId: a, resultId: row.resultId, field: 'test', value: 'platelets' })
    confirmReport(store, a, { patientConfirmed: false })
    expect(getReview(store, a).report.status).toBe('confirmed')
  })

  it('a renamed lab still finds its duplicates and amendments under the printed name', async () => {
    const lab = 'Hillside Example Medical Laboratory'
    const rows = [{ label: 'Ferritin', value: 80, unit: 'ng/mL', testId: 'ferritin' }]
    const first = { ...report(lab, '2026-03-10', rows), accession: 'HS-1' }
    const a = await importOne(first, 'a.pdf')
    confirm(a)
    renameLab(store, a, 'Valley Diagnostics')
    const deps = { extract: vi.fn(async () => structuredClone(first)) }
    const [dup] = await importFiles(store, rami.id, [file('a-again.pdf')], deps)
    expect(dup).toMatchObject({ kind: 'duplicate_file', existingReportId: a }) // found by its rows, not by the file
    expect(planAmendment(store, rami.id, { ...first, amended: true }).supersedesReportId).toBe(a)
  })
})
