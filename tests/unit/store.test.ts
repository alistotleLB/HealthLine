import { mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { CATALOGUE } from '../../src/main/db/catalogue'
import { LATEST_SCHEMA_VERSION, migrate } from '../../src/main/db/database'
import { Store } from '../../src/main/db/store'

const root = join(process.cwd(), '.test-data')
const opened: { store: Store; dir: string }[] = []

function freshStore(): Store {
  mkdirSync(root, { recursive: true })
  const dir = mkdtempSync(join(root, 'store-'))
  const store = Store.open(dir)
  opened.push({ store, dir })
  return store
}

afterEach(() => {
  for (const { store, dir } of opened.splice(0)) {
    store.close()
    rmSync(dir, { recursive: true, force: true })
  }
})

describe('database', () => {
  it('migrations are idempotent', () => {
    const store = freshStore()
    expect(store.schemaVersion()).toBe(LATEST_SCHEMA_VERSION)
    expect(migrate(store.db)).toBe(LATEST_SCHEMA_VERSION)
    expect(migrate(store.db)).toBe(LATEST_SCHEMA_VERSION)
    const rows = store.db.prepare('SELECT COUNT(*) AS n FROM schema_version').get() as { n: number }
    expect(rows.n).toBe(LATEST_SCHEMA_VERSION)
    // Reopening the same folder applies nothing new and keeps data.
    const p = store.createProfile({ name: 'Test A.', dateOfBirth: '1990-01-01', sex: 'female' })
    store.close()
    const again = Store.open(opened[0].dir)
    opened[0].store = again
    expect(again.schemaVersion()).toBe(LATEST_SCHEMA_VERSION)
    expect(again.getProfile(p.id)?.name).toBe('Test A.')
  })

  it('uses WAL and foreign keys', () => {
    const store = freshStore()
    expect((store.db.prepare('PRAGMA journal_mode').get() as { journal_mode: string }).journal_mode).toBe('wal')
    expect((store.db.prepare('PRAGMA foreign_keys').get() as { foreign_keys: number }).foreign_keys).toBe(1)
  })
})

describe('catalogue', () => {
  it('seeds the catalogue idempotently with distinct clinical identities', () => {
    const store = freshStore()
    store.seedCatalogue(CATALOGUE)
    store.seedCatalogue(CATALOGUE)
    const tests = store.listTests()
    expect(tests.length).toBe(CATALOGUE.length)
    expect(tests.length).toBeGreaterThanOrEqual(95)
    expect(new Set(tests.map((t) => t.id)).size).toBe(tests.length)
    for (const id of ['neutrophils-abs', 'neutrophils-pct', 'glucose-fasting', 'glucose-random', 'testosterone-total', 'testosterone-free'])
      expect(tests.some((t) => t.id === id)).toBe(true)
    // Stage 3: a code is marked verified only when one is given (checked by tools/catalogue/verify-loinc.mjs).
    expect(tests.every((t) => !t.loincVerified || /^\d+-\d$/.test(t.loinc ?? ''))).toBe(true)
    const alt = tests.find((t) => t.id === 'alt')!
    expect(alt.aliases.map((a) => a.text)).toEqual(expect.arrayContaining(['SGPT', 'ALAT']))
    const fg = tests.find((t) => t.id === 'glucose-fasting')!
    expect(fg.aliases).toContainEqual({ text: 'Glycémie à jeun', lang: 'fr' })
    expect(tests.find((t) => t.id === 'ferritin')!.description).toBe('Iron storage protein')
    const aliasCount = store.db.prepare('SELECT COUNT(*) AS n FROM test_aliases').get() as { n: number }
    expect(aliasCount.n).toBe(CATALOGUE.reduce((n, t) => n + new Set(t.aliases.map((a) => a.lang + '|' + a.text)).size, 0))
  })
})

describe('profiles', () => {
  it('creates, lists and activates profiles; rejects bad input', () => {
    const store = freshStore()
    expect(store.getActiveProfile()).toBeNull()
    const p = store.createProfile({ name: '  Test B. ', dateOfBirth: '1988-05-02', sex: 'male' })
    expect(p.name).toBe('Test B.')
    expect(p.isDemo).toBe(false)
    store.setActiveProfile(p.id)
    expect(store.getActiveProfile()?.id).toBe(p.id)
    expect(store.listProfiles()).toHaveLength(1)
    expect(() => store.createProfile({ name: '', dateOfBirth: '1988-05-02', sex: 'male' })).toThrow()
    expect(() => store.createProfile({ name: 'X', dateOfBirth: '02/05/1988', sex: 'male' })).toThrow()
    expect(() => store.createProfile({ name: 'X', dateOfBirth: '1988-02-31', sex: 'male' })).toThrow(/real date/)
    expect(() => store.createProfile({ name: 'X', dateOfBirth: '1988-13-01', sex: 'male' })).toThrow(/real date/)
    expect(() => store.createProfile({ name: 'X', dateOfBirth: `${new Date().getFullYear() + 1}-01-01`, sex: 'male' })).toThrow(/real date/)
    expect(() => store.createProfile({ name: 'X'.repeat(81), dateOfBirth: '1988-05-02', sex: 'male' })).toThrow(/80/)
    expect(store.createProfile({ name: 'Leap', dateOfBirth: '1988-02-29', sex: 'male' }).dateOfBirth).toBe('1988-02-29')
    expect(() => store.setActiveProfile('nope')).toThrow()
  })
})

describe('integrity', () => {
  function seedOne(store: Store) {
    store.seedCatalogue(CATALOGUE)
    const p = store.createProfile({ name: 'Test C.', dateOfBirth: '1980-01-01', sex: 'female' })
    const report = store.createReport({ profileId: p.id, labName: 'Invented Lab', collectedAt: '2026-01-10T08:00:00', status: 'confirmed', sourceKind: 'manual' })
    const resultId = store.addResult({
      reportId: report,
      profileId: p.id,
      testId: 'ferritin',
      reportedName: 'Ferritine',
      reportedText: '3,8',
      value: 3.8,
      unit: 'ng/mL',
      status: 'confirmed'
    })
    return { p, report, resultId }
  }

  it('a correction keeps the reported text and logs old and new values', () => {
    const store = freshStore()
    const { p, resultId } = seedOne(store)
    const ai = store.saveAiOutput({ profileId: p.id, kind: 'report_summary', text: 'x', model: 'test', input: {}, evidence: [] })
    store.correctResult(resultId, 'value', 38, 'decimal comma misread')
    const r = store.getResult(resultId)!
    expect(r.reportedText).toBe('3,8')
    expect(r.value).toBe(38)
    const history = store.listCorrections(resultId)
    expect(history).toHaveLength(1)
    expect(history[0]).toMatchObject({ field: 'value', oldValue: '3.8', newValue: '38', reason: 'decimal comma misread' })
    expect(store.latestAiOutput(p.id, 'report_summary')?.id).toBe(ai)
    expect(store.latestAiOutput(p.id, 'report_summary')?.outdated).toBe(true)
  })

  it('the printed text cannot be updated and corrections are append-only', () => {
    const store = freshStore()
    const { resultId } = seedOne(store)
    expect(() => store.db.prepare("UPDATE results SET reported_text = '38' WHERE id = ?").run(resultId)).toThrow(/never altered/)
    expect(() => store.correctResult(resultId, 'reportedText' as never, '38')).toThrow()
    store.correctResult(resultId, 'unit', 'ug/L')
    expect(() => store.db.prepare("UPDATE corrections SET new_value = 'x'").run()).toThrow(/append-only/)
    expect(store.getResult(resultId)!.reportedText).toBe('3,8')
  })

  it('blocks a repeat file in the same profile only', () => {
    const store = freshStore()
    const { p } = seedOne(store)
    const other = store.createProfile({ name: 'Test D.', dateOfBirth: '1979-01-01', sex: 'male' })
    const f = { sha256: 'a'.repeat(64), storedPath: 'aa/report.pdf', mime: 'application/pdf', originalName: 'report.pdf' }
    store.addSourceFile({ profileId: p.id, ...f })
    expect(() => store.addSourceFile({ profileId: p.id, ...f })).toThrow()
    expect(() => store.addSourceFile({ profileId: other.id, ...f })).not.toThrow()
  })

  it('confirmedResults excludes pending rows and superseded reports', () => {
    const store = freshStore()
    const { p, report } = seedOne(store)
    const pending = store.createReport({ profileId: p.id, labName: 'Invented Lab', collectedAt: '2026-02-10T08:00:00', status: 'pending_review', sourceKind: 'scan' })
    store.addResult({ reportId: pending, profileId: p.id, testId: 'ferritin', reportedName: 'Ferritine', reportedText: '500', value: 500, unit: 'ng/mL', status: 'pending' })
    expect(store.confirmedResults(p.id, 'ferritin')).toHaveLength(1)
    const amended = store.createReport({ profileId: p.id, labName: 'Invented Lab', collectedAt: '2026-01-10T08:00:00', status: 'pending_review', sourceKind: 'pdf', supersedesReportId: report })
    store.addResult({ reportId: amended, profileId: p.id, testId: 'ferritin', reportedName: 'Ferritine', reportedText: '39', value: 39, unit: 'ng/mL', status: 'pending' })
    store.confirmReport(amended)
    expect(store.getReport(report)!.status).toBe('superseded')
    const rows = store.confirmedResults(p.id, 'ferritin')
    expect(rows.map((r) => r.value)).toEqual([39])
  })

  it('a result always takes its profile from the report; a mismatched profile is rejected', () => {
    const store = freshStore()
    const { p, report } = seedOne(store)
    const other = store.createProfile({ name: 'Test G.', dateOfBirth: '1985-05-05', sex: 'male' })
    expect(() =>
      store.addResult({ reportId: report, profileId: other.id, testId: 'ferritin', reportedName: 'Ferritine', reportedText: '50', value: 50, unit: 'ng/mL', status: 'confirmed' })
    ).toThrow(/different profile/)
    expect(store.confirmedResults(other.id)).toHaveLength(0)
    const id = store.addResult({ reportId: report, testId: 'ferritin', reportedName: 'Ferritine', reportedText: '50', value: 50, unit: 'ng/mL', status: 'confirmed' })
    expect(store.getResult(id)!.profileId).toBe(p.id)
    expect(() => store.addResult({ reportId: 'missing', testId: null, reportedName: 'x', reportedText: '1', status: 'pending' })).toThrow(/Report not found/)
  })

  it('a superseded report cannot be confirmed again; re-confirming a confirmed report changes nothing', () => {
    const store = freshStore()
    const { p, report } = seedOne(store)
    const amended = store.createReport({ profileId: p.id, labName: 'Invented Lab', collectedAt: '2026-01-10T08:00:00', status: 'pending_review', sourceKind: 'pdf', supersedesReportId: report })
    store.addResult({ reportId: amended, testId: 'ferritin', reportedName: 'Ferritine', reportedText: '39', value: 39, unit: 'ng/mL', status: 'pending' })
    store.confirmReport(amended, '2026-01-12T09:00:00')
    expect(() => store.confirmReport(report)).toThrow(/replaced by an amended report/)
    expect(store.getReport(report)!.status).toBe('superseded')
    expect(store.confirmedResults(p.id, 'ferritin').map((r) => r.value)).toEqual([39])
    const ai = store.saveAiOutput({ profileId: p.id, kind: 'report_summary', text: 'x', model: 'test', input: {}, evidence: [] })
    store.confirmReport(amended, '2026-02-01T09:00:00')
    expect(store.getReport(amended)!.confirmedAt).toBe('2026-01-12T09:00:00')
    expect(store.latestAiOutput(p.id, 'report_summary')?.id).toBe(ai)
    expect(store.latestAiOutput(p.id, 'report_summary')?.outdated).toBe(false)
  })

  it('a blank or non-finite numeric correction is rejected and nothing changes', () => {
    const store = freshStore()
    const { resultId } = seedOne(store)
    for (const bad of ['', '   ', 'abc', 'Infinity', Number.NaN, Number.POSITIVE_INFINITY]) {
      expect(() => store.correctResult(resultId, 'value', bad)).toThrow(/Not a number/)
      expect(() => store.correctResult(resultId, 'refLow', bad)).toThrow(/Not a number/)
    }
    expect(store.getResult(resultId)!.value).toBe(3.8)
    expect(store.listCorrections(resultId)).toHaveLength(0)
    store.correctResult(resultId, 'value', ' 4.1 ')
    expect(store.getResult(resultId)!.value).toBe(4.1)
  })
})

describe('stage 1 storage (migration 2)', () => {
  function pending(store: Store): { profileId: string; reportId: string; resultId: string } {
    const p = store.createProfile({ name: 'Test S.', dateOfBirth: '1980-01-01', sex: 'female' })
    const reportId = store.createReport({ profileId: p.id, labName: 'Invented Lab', collectedAt: '2025-01-01', status: 'pending_review', sourceKind: 'pdf', layoutKey: 'L1' })
    const resultId = store.addResult({ reportId, testId: null, reportedName: 'X', reportedText: '1', value: 1, status: 'pending' })
    return { profileId: p.id, reportId, resultId }
  }

  it('is at schema version 2 and new columns have safe defaults', () => {
    const store = freshStore()
    expect(LATEST_SCHEMA_VERSION).toBeGreaterThanOrEqual(2)
    const { reportId, resultId } = pending(store)
    expect(store.getResult(resultId)).toMatchObject({ review: null, accepted: false, valueDecimals: null })
    expect(store.getReport(reportId)).toMatchObject({ layoutKey: 'L1', extract: null })
  })

  it('date questions, layouts, display units and lab aliases round-trip', () => {
    const store = freshStore()
    store.seedCatalogue(CATALOGUE)
    const { profileId, reportId } = pending(store)
    const q = { field: 'collectedAt' as const, printed: '04/05/2025', options: [{ iso: '2025-05-04', label: '4 May 2025' }], answer: null }
    store.saveDateQuestion(reportId, q)
    expect(store.listDateQuestions(reportId)).toEqual([q])
    store.answerDateQuestion(reportId, 'collectedAt', '2025-05-04')
    expect(store.listDateQuestions(reportId)[0].answer).toBe('2025-05-04')
    expect(() => store.answerDateQuestion(reportId, 'reportDate', '2025-05-04')).toThrow()

    expect(store.getLabLayout('L1')).toBeNull()
    store.rememberDateFormat('L1', 'Invented Lab', 'dmy')
    expect(store.getLabLayout('L1')).toEqual({ layoutKey: 'L1', labName: 'Invented Lab', dateFormat: 'dmy' })

    store.setDisplayUnit(profileId, 'glucose-fasting', 'mmol/L')
    expect(store.getDisplayUnit(profileId, 'glucose-fasting')).toBe('mmol/L')
    expect(store.listDisplayUnits(profileId).get('glucose-fasting')).toBe('mmol/L')
    store.setDisplayUnit(profileId, 'glucose-fasting', null)
    expect(store.getDisplayUnit(profileId, 'glucose-fasting')).toBeNull()

    store.addLabAlias('ferritin', 'Ferr.', 'en', 'Invented Lab')
    expect(store.listLabAliases()).toEqual([{ text: 'Ferr.', testId: 'ferritin', labName: 'Invented Lab' }])
  })

  it('deleting a pending report removes its rows and file record; a confirmed one is refused', () => {
    const store = freshStore()
    const { profileId, reportId, resultId } = pending(store)
    const fileId = store.addSourceFile({ profileId, sha256: 'h', storedPath: 'a.pdf', mime: 'application/pdf', originalName: 'a.pdf' })
    store.db.prepare('UPDATE reports SET source_file_id = ? WHERE id = ?').run(fileId, reportId)
    expect(store.findReportBySourceFile(fileId)).toBe(reportId)
    expect(store.deletePendingReport(reportId)).toEqual({ storedPath: 'a.pdf' })
    expect(store.getResult(resultId)).toBeNull()
    expect(store.getSourceFile(fileId)).toBeNull()

    const other = pending(store)
    store.confirmReport(other.reportId)
    expect(() => store.deletePendingReport(other.reportId)).toThrow(/Only a report still waiting/)
  })

  it('accepting rows is limited to the report they belong to', () => {
    const store = freshStore()
    const a = pending(store)
    const b = pending(store)
    store.setAccepted(a.reportId, [a.resultId])
    expect(store.getResult(a.resultId)?.accepted).toBe(true)
    expect(() => store.setAccepted(a.reportId, [b.resultId])).toThrow()
    expect(store.getResult(b.resultId)?.accepted).toBe(false)
  })
})
