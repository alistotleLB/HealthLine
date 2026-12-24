import { mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { spawn } from 'node:child_process'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { CATALOGUE } from '../../src/main/db/catalogue'
import { Store } from '../../src/main/db/store'
import { ensureDemoProfile } from '../support/demo'
import { buildAskInput } from '../../src/main/ai/stage5'
import { buildTestHistory, setDisplayUnit } from '../../src/main/services/history'
import { buildLatest } from '../../src/main/services/latest'
import {
  ANTHROPIC_URL,
  type AiModelProvider,
  AnthropicProvider,
  buildSummaryInput,
  checkClaims,
  createAiService,
  type FetchLike,
  isCriticalFlag,
  MemoryCredentialStore,
  MESSAGES,
  type ModelRequest,
  StandInProvider,
  type SummaryInput,
  type StartHelper,
  WindowsCredentialStore
} from '../../src/main/ai'

const root = join(process.cwd(), '.test-data')
const opened: { store: Store; dir: string }[] = []

function freshStore(): Store {
  mkdirSync(root, { recursive: true })
  const dir = mkdtempSync(join(root, 'ai-'))
  const store = Store.open(dir)
  store.seedCatalogue(CATALOGUE)
  opened.push({ store, dir })
  return store
}

afterEach(() => {
  for (const { store, dir } of opened.splice(0)) {
    store.close()
    rmSync(dir, { recursive: true, force: true })
  }
})

const NAME = 'Synthetic Person Zed'

/** Two confirmed reports (mg/dL then mmol/L glucose) plus one pending report that must never reach the AI. */
function seed(store: Store) {
  const profile = store.createProfile({ name: NAME, dateOfBirth: '1980-03-15', sex: 'female' })
  const r1 = store.createReport({ profileId: profile.id, labName: 'Qadisha Lab', collectedAt: '2024-03-12T08:00:00', status: 'pending_review', sourceKind: 'pdf' })
  const g1 = store.addResult({ reportId: r1, testId: 'glucose-fasting', reportedName: 'Glucose (fasting)', reportedText: '92', value: 92, unit: 'mg/dL', refText: '70 - 99', refLow: 70, refHigh: 99, status: 'pending' })
  const g1b = store.addResult({ reportId: r1, testId: 'creatinine', reportedName: 'Creatinine', reportedText: '0.80', value: 0.8, unit: 'mg/dL', refText: '0.5 - 1.1', refLow: 0.5, refHigh: 1.1, status: 'pending' })
  store.confirmReport(r1)
  const r2 = store.createReport({ profileId: profile.id, labName: 'Zeitoun Lab', collectedAt: '2025-05-04T08:00:00', status: 'pending_review', sourceKind: 'pdf' })
  const g2 = store.addResult({ reportId: r2, testId: 'glucose-fasting', reportedName: 'Glycémie à jeun', reportedText: '6,2', value: 6.2, unit: 'mmol/L', refText: '3,9 - 5,5', refLow: 3.9, refHigh: 5.5, labFlag: 'H', status: 'pending', position: 0 })
  const k2 = store.addResult({ reportId: r2, testId: 'potassium', reportedName: 'Potassium', reportedText: '6,9', value: 6.9, unit: 'mmol/L', refText: '3,5 - 5,1', refLow: 3.5, refHigh: 5.1, labFlag: 'HH', status: 'pending', position: 1 })
  const c2 = store.addResult({ reportId: r2, testId: 'creatinine', reportedName: 'Créatinine', reportedText: '0.90', value: 0.9, unit: 'mg/dL', refText: '0.5 - 1.1', refLow: 0.5, refHigh: 1.1, status: 'pending', position: 2 })
  store.confirmReport(r2)
  const r3 = store.createReport({ profileId: profile.id, labName: 'Pending Lab', collectedAt: '2025-06-01T08:00:00', status: 'pending_review', sourceKind: 'pdf' })
  const p3 = store.addResult({ reportId: r3, testId: 'glucose-fasting', reportedName: 'Glucose', reportedText: '400', value: 400, unit: 'mg/dL', status: 'pending' })
  return { profile, r1, r2, r3, g1, g1b, g2, k2, c2, p3 }
}

function okFetch(json: unknown, model = 'claude-opus-5-6'): FetchLike {
  return vi.fn(async () => ({
    ok: true,
    status: 200,
    headers: { get: () => null },
    text: async () => JSON.stringify({ model, stop_reason: 'end_turn', content: [{ type: 'text', text: JSON.stringify(json) }] })
  }))
}

function errFetch(status: number, type: string, retryAfter: string | null = null): FetchLike {
  return vi.fn(async () => ({
    ok: false,
    status,
    headers: { get: (n: string) => (n.toLowerCase() === 'retry-after' ? retryAfter : null) },
    text: async () => JSON.stringify({ type: 'error', error: { type, message: 'x' } })
  }))
}

describe('summary input', () => {
  it('holds only confirmed data, age and sex, and never the name', () => {
    const store = freshStore()
    const s = seed(store)
    const built = buildSummaryInput(store, s.profile.id, s.r2)
    expect(built.kind).toBe('ok')
    if (built.kind !== 'ok') return
    const json = JSON.stringify(built.input)
    expect(json).not.toContain(NAME)
    expect(json).not.toContain('Synthetic')
    expect(json).not.toContain(s.r3) // pending report
    expect(json).not.toContain(s.p3) // pending row
    expect(json).not.toContain('1980-03-15') // date of birth: age only
    expect(built.input.person).toEqual({ ageYears: 45, sex: 'female' })
    expect(built.resultIds.has(s.p3)).toBe(false)
    expect(built.input.results.map((r) => r.resultId).sort()).toEqual([s.g2, s.k2, s.c2].sort())
  })

  it('compares glucose in the display unit through the verified rule table, with app-calculated change and pattern', () => {
    const store = freshStore()
    const s = seed(store)
    const withRule = buildSummaryInput(store, s.profile.id, s.r2)
    if (withRule.kind !== 'ok') throw new Error('expected ok')
    // Glucose is shown in mg/dL (its display unit), as on Latest: the 6,2 mmol/L result is converted.
    const res = withRule.input.results.find((r) => r.resultId === s.g2)!
    expect(res).toMatchObject({ value: 112, unit: 'mg/dL', converted: { printedValue: 6.2, printedUnit: 'mmol/L', printedRefText: '3,9 - 5,5' } })
    const g = withRule.input.history.find((h) => h.testId === 'glucose-fasting')!
    expect(g.unit).toBe('mg/dL')
    expect(g.points.map((p) => p.resultId)).toEqual([s.g1, s.g2])
    expect(g.points[0].converted).toBeNull()
    expect(g.points[1]).toMatchObject({ value: 112, converted: { printedValue: 6.2, printedUnit: 'mmol/L' } })
    expect(g.calculated.changeFromPrevious).toMatchObject({ previousResultId: s.g1, abs: 20, pct: expect.any(Number), unit: 'mg/dL' })
    // Glucose has published EFLM variation (as History shows): a 20 mg/dL move carries the verdict.
    expect(g.calculated.changeFromPrevious?.usualVariation).toMatchObject({ beyondUsual: expect.any(Boolean), risePct: expect.any(Number) })
    expect(g.calculated.pattern).toEqual({ kind: 'two_results', monthsApart: 13 })
    expect(g.calculated.onlyThisResultOutOfRange).toBe(true)
    expect(withRule.input.reports.map((r) => r.reportId)).toEqual([s.r1, s.r2])

    // A unit with no verified rule is listed as not compared, never guessed.
    const r0 = store.createReport({ profileId: s.profile.id, labName: 'Odd Lab', collectedAt: '2023-01-10T08:00:00', status: 'pending_review', sourceKind: 'pdf' })
    const odd = store.addResult({ reportId: r0, testId: 'glucose-fasting', reportedName: 'Glucose', reportedText: '5', value: 5, unit: 'blips', status: 'pending' })
    store.confirmReport(r0)
    const again = buildSummaryInput(store, s.profile.id, s.r2)
    if (again.kind !== 'ok') throw new Error('expected ok')
    const g0 = again.input.history.find((h) => h.testId === 'glucose-fasting')!
    expect(g0.points.map((p) => p.resultId)).toEqual([s.g1, s.g2])
    expect(g0.notCompared.map((n) => n.resultId)).toEqual([odd])
  })

  it('gives eGFR for SI creatinine, the same number Latest shows', () => {
    const store = freshStore()
    const s = seed(store)
    const r4 = store.createReport({ profileId: s.profile.id, labName: 'SI Lab', collectedAt: '2025-08-01T08:00:00', status: 'pending_review', sourceKind: 'pdf' })
    const c4 = store.addResult({ reportId: r4, testId: 'creatinine', reportedName: 'Créatinine', reportedText: '84', value: 84, unit: 'umol/L', refText: '45 - 90', refLow: 45, refHigh: 90, status: 'pending' })
    store.confirmReport(r4)
    const built = buildSummaryInput(store, s.profile.id, r4)
    if (built.kind !== 'ok') throw new Error('expected ok')
    const latest = buildLatest(store, s.profile.id)
    if (latest.kind !== 'report') throw new Error('expected report')
    const egfrRow = latest.view.rows.find((r) => r.calculated)!
    expect(built.input.calculated).toEqual([expect.objectContaining({ id: 'egfr', value: egfrRow.measure!.value, basedOnResultIds: [c4] })])
    const cr = built.input.results.find((r) => r.resultId === c4)!
    const crRow = latest.view.rows.find((r) => r.test.id === 'creatinine')!
    expect({ value: cr.value, unit: cr.unit }).toEqual({ value: crRow.measure!.value, unit: crRow.measure!.unit })
  })

  it('includes eGFR from src/core and critical flags', () => {
    const store = freshStore()
    const s = seed(store)
    const built = buildSummaryInput(store, s.profile.id, s.r2)
    if (built.kind !== 'ok') throw new Error('expected ok')
    expect(built.input.calculated).toEqual([expect.objectContaining({ id: 'egfr', unit: 'mL/min/1.73 m²', basedOnResultIds: [s.c2] })])
    expect(Number.isInteger(built.input.calculated[0].value)).toBe(true)
    expect(built.input.criticalFlags).toEqual([{ resultId: s.k2, testName: expect.any(String), flag: 'HH' }])
    expect(isCriticalFlag('H')).toBe(false)
    expect(isCriticalFlag('Critique')).toBe(true)
  })

  it('refuses a pending report and a report from another profile', () => {
    const store = freshStore()
    const s = seed(store)
    expect(buildSummaryInput(store, s.profile.id, s.r3)).toMatchObject({ kind: 'error' })
    const other = store.createProfile({ name: 'Other', dateOfBirth: '1990-01-01', sex: 'male' })
    expect(buildSummaryInput(store, other.id, s.r2)).toMatchObject({ kind: 'error' })
  })
})

describe('AI service', () => {
  it('defaults to Anthropic and claude-opus-5-6, and never returns the key', async () => {
    const store = freshStore()
    const creds = new MemoryCredentialStore()
    const ai = createAiService(store, { credentials: creds, standIn: false })
    expect(await ai.settings()).toEqual({ provider: 'anthropic', model: 'claude-opus-5-6', hasKey: false })
    const after = await ai.setKey('  sk-ant-api03-test-not-real  ')
    expect(after).toEqual({ provider: 'anthropic', model: 'claude-opus-5-6', hasKey: true })
    expect(JSON.stringify(after)).not.toContain('sk-ant')
    expect(await creds.get()).toBe('sk-ant-api03-test-not-real')
    await expect(ai.setKey('short')).rejects.toThrow()
    expect((await ai.clearKey()).hasKey).toBe(false)
    expect(await ai.setSettings({ provider: 'none', model: 'claude-opus-5-6' })).toMatchObject({ provider: 'none' })
    expect(await ai.status()).toMatchObject({ state: 'off', reason: 'disabled' })
    await ai.setSettings({ provider: 'local', model: '' })
    expect(await ai.status()).toMatchObject({ state: 'off', reason: 'local_not_set_up' })
  })

  it('moves a stored earlier default to the current one, and keeps a model the person typed', async () => {
    const store = freshStore()
    const ai = createAiService(store, { credentials: new MemoryCredentialStore(), standIn: false })
    store.setSetting('ai.model', 'claude-opus-5-5')
    expect((await ai.settings()).model).toBe('claude-opus-5-6')
    store.setSetting('ai.model', 'claude-sonnet-5-6')
    expect((await ai.settings()).model).toBe('claude-sonnet-5-6')
  })

  it('does not use an answer that stopped because it could not keep to the schema', async () => {
    const fetch: FetchLike = async () => ({
      ok: true,
      status: 200,
      headers: { get: () => null },
      text: async () => JSON.stringify({ stop_reason: 'schema_enforcement_failed', content: [{ type: 'text', text: '{"sentences":[]}' }] })
    })
    const p = new AnthropicProvider(async () => 'sk-ant-api03-test-not-real', 'claude-opus-5-6', { fetch })
    const res = await p.generate({ system: '', user: '', input: {}, schema: {} })
    expect(res).toMatchObject({ kind: 'failed', status: { state: 'unavailable' } })
  })

  // Audit A16 (2026-12-13): the key is read from Credential Manager once, not on every status check and call.
  it('reads the key store once; saving or removing the key through the app updates the remembered answer', async () => {
    const store = freshStore()
    const s = seed(store)
    const inner = new MemoryCredentialStore('sk-ant-api03-test-not-real')
    const reads = vi.spyOn(inner, 'get')
    const fetch = okFetch({ sentences: [{ text: `Glucose was [value:${s.g2}].`, evidence: [s.g2] }] })
    const ai = createAiService(store, { credentials: inner, fetch, standIn: false })
    for (let i = 0; i < 5; i++) expect((await ai.status()).state).toBe('ready')
    expect((await ai.settings()).hasKey).toBe(true)
    expect((await ai.summarize(s.profile.id, s.r2)).kind).toBe('ok')
    expect(reads).toHaveBeenCalledTimes(1)
    await ai.clearKey()
    expect(await ai.status()).toMatchObject({ state: 'off', reason: 'no_key' })
    await ai.setKey('sk-ant-api03-second-test-key')
    expect((await ai.status()).state).toBe('ready')
    await ai.summarize(s.profile.id, s.r2)
    const [, init] = (fetch as ReturnType<typeof vi.fn>).mock.calls.at(-1) as [string, { headers: Record<string, string> }]
    expect(init.headers['x-api-key']).toBe('sk-ant-api03-second-test-key')
    expect(reads).toHaveBeenCalledTimes(1)
  })

  it('a failed read of the key store is not remembered: the next check tries again', async () => {
    const store = freshStore()
    const inner = new MemoryCredentialStore('sk-ant-api03-test-not-real')
    const reads = vi.spyOn(inner, 'get').mockRejectedValueOnce(new Error('Windows Credential Manager did not answer in time.'))
    const ai = createAiService(store, { credentials: inner, standIn: false })
    expect((await ai.status()).state).toBe('off')
    expect((await ai.status()).state).toBe('ready')
    expect((await ai.status()).state).toBe('ready')
    expect(reads).toHaveBeenCalledTimes(2)
  })

  it('a failed save leaves no remembered key behind', async () => {
    const store = freshStore()
    const inner = new MemoryCredentialStore()
    vi.spyOn(inner, 'set').mockRejectedValueOnce(new Error('Could not save the key in Windows Credential Manager.'))
    const ai = createAiService(store, { credentials: inner, standIn: false })
    expect((await ai.status()).state).toBe('off')
    await expect(ai.setKey('sk-ant-api03-test-not-real')).rejects.toThrow()
    expect(await ai.status()).toMatchObject({ state: 'off', reason: 'no_key' })
    expect((await ai.settings()).hasKey).toBe(false)
  })

  it('no key: status off/no_key and summarize fails without calling fetch', async () => {
    const store = freshStore()
    const s = seed(store)
    const fetch = okFetch({ sentences: [] })
    const ai = createAiService(store, { credentials: new MemoryCredentialStore(), fetch, standIn: false })
    expect(await ai.status()).toEqual({ state: 'off', reason: 'no_key', message: MESSAGES.noKey })
    const res = await ai.summarize(s.profile.id, s.r2)
    expect(res).toEqual({ kind: 'failed', status: { state: 'off', reason: 'no_key', message: MESSAGES.noKey } })
    expect(fetch).not.toHaveBeenCalled()
  })

  it('sends the Messages API request with the key in a header and structured JSON output', async () => {
    const store = freshStore()
    const s = seed(store)
    const fetch = okFetch({ sentences: [{ text: `Glucose was [value:${s.g2}].`, evidence: [s.g2] }] })
    const ai = createAiService(store, { credentials: new MemoryCredentialStore('sk-ant-api03-test-not-real'), fetch, standIn: false })
    expect(await ai.status()).toEqual({ state: 'ready', provider: 'anthropic', model: 'claude-opus-5-6' })
    const res = await ai.summarize(s.profile.id, s.r2)
    expect(res.kind).toBe('ok')
    const [url, init] = (fetch as ReturnType<typeof vi.fn>).mock.calls[0] as [string, { headers: Record<string, string>; body: string }]
    expect(url).toBe(ANTHROPIC_URL)
    expect(init.headers['x-api-key']).toBe('sk-ant-api03-test-not-real')
    expect(init.headers['anthropic-version']).toBeTruthy()
    const body = JSON.parse(init.body)
    expect(body.model).toBe('claude-opus-5-6')
    expect(body.output_config.format.type).toBe('json_schema')
    expect(body.thinking).toBeUndefined()
    expect(body.temperature).toBeUndefined()
    expect(init.body).not.toContain(NAME)
    expect(body.system).toMatch(/diagnose/)
    expect(body.system).toMatch(/medication/)
    expect(body.system).toMatch(/probability/)
    expect(body.system).toMatch(/predict/)
  })

  it('strips sentences that cite ids not in the input, and keeps critical flags prominent', async () => {
    const store = freshStore()
    const s = seed(store)
    const fetch = okFetch({
      sentences: [
        { text: `Fasting glucose was [value:${s.g2}], [status:${s.g2}].`, evidence: [s.g2] },
        { text: 'Invented claim.', evidence: [s.g2, 'not-an-id'] },
        { text: 'Pending value leak.', evidence: [s.p3] },
        { text: 'No evidence at all.', evidence: [] },
        { text: 'Glucose rose since March 2024.', evidence: [s.g1, s.g2, s.g2] }
      ]
    })
    const ai = createAiService(store, { credentials: new MemoryCredentialStore('sk-ant-api03-test-not-real'), fetch, standIn: false })
    const res = await ai.summarize(s.profile.id, s.r2)
    if (res.kind !== 'ok') throw new Error('expected ok')
    const lines = res.summary.text.split('\n')
    expect(lines[0]).toMatch(/flag "HH"/) // app-added, first
    expect(lines).toHaveLength(3)
    expect(res.summary.text).not.toMatch(/Invented|leak|No evidence/)
    expect(res.summary.evidence.map((e) => e.resultIds)).toEqual([[s.k2], [s.g2], [s.g1, s.g2]])
    expect(checkClaims({ sentences: 'nope' }, new Set(), {})).toEqual([])
  })

  // Audit A12 (2026-12-13): a number must belong to the result the sentence cites.
  it('drops a value that belongs to another result than the one the sentence cites', () => {
    const input = {
      person: { ageYears: 42, sex: 'male' },
      report: { reportId: 'rep-b', collectedOn: '2026-11-28', labName: 'Lab', fasting: null },
      reports: [
        { reportId: 'rep-a', collectedOn: '2025-05-02', labName: 'Lab' },
        { reportId: 'rep-b', collectedOn: '2026-11-28', labName: 'Lab' }
      ],
      results: [
        { resultId: 'ldl-b', testId: 'ldl', testName: 'LDL cholesterol', reportedName: 'LDL', value: 120, comparator: null, unit: 'mg/dL', qualitative: null, refText: '<130', refLow: null, refHigh: 130, status: 'normal', labFlag: null, criticalFlag: false, converted: null },
        { resultId: 'crea-b', testId: 'creatinine', testName: 'Creatinine', reportedName: 'Creatinine', value: 0.96, comparator: null, unit: 'mg/dL', qualitative: null, refText: '0.7-1.3', refLow: 0.7, refHigh: 1.3, status: 'normal', labFlag: null, criticalFlag: false, converted: null }
      ],
      history: [
        {
          testId: 'ldl',
          testName: 'LDL cholesterol',
          unit: 'mg/dL',
          points: [
            { resultId: 'ldl-a', reportId: 'rep-a', collectedOn: '2025-05-02', labName: 'Lab', value: 100, comparator: null, unit: 'mg/dL', status: 'normal', converted: null },
            { resultId: 'ldl-b', reportId: 'rep-b', collectedOn: '2026-11-28', labName: 'Lab', value: 120, comparator: null, unit: 'mg/dL', status: 'normal', converted: null }
          ],
          notCompared: [],
          calculated: {
            changeFromPrevious: { previousResultId: 'ldl-a', abs: 20, pct: 20, unit: 'mg/dL', usualVariation: null },
            rate: { status: 'too_few', unit: null },
            pattern: { kind: 'two_results', monthsApart: 18 },
            outOfRangeCount: 0,
            onlyThisResultOutOfRange: false
          }
        }
      ],
      calculated: [{ id: 'egfr', name: 'eGFR (calculated)', value: 97, unit: 'mL/min/1.73m²', formula: 'CKD-EPI 2021', source: 'NKF', basedOnResultIds: ['crea-b'] }],
      criticalFlags: []
    }
    const ids = new Set(['ldl-a', 'ldl-b', 'crea-b'])
    const say = (text: string, evidence: string[]) => checkClaims({ sentences: [{ text, evidence }] }, ids, input)[0]?.text ?? null
    expect(say('Your latest LDL cholesterol was [value:ldl-b], with a lab range of [range:ldl-b].', ['ldl-b'])).toBe('Your latest LDL cholesterol was 120 mg/dL, with a lab range of <130 mg/dL.')
    // Audit A18: a typed value, right or wrong, and a range limit as the value.
    expect(say('Your latest LDL cholesterol was 100 mg/dL.', ['ldl-b'])).toBeNull()
    expect(say('Your latest LDL cholesterol is 130 mg/dL, in range.', ['ldl-b'])).toBeNull()
    expect(say('Your latest LDL cholesterol is 130.', ['ldl-b'])).toBeNull()
    // The app's own change and pattern for the cited result's test stay usable.
    expect(say('LDL cholesterol [change:ldl-b]; two results 18 months apart cannot show a trend.', ['ldl-b'])).toBe('LDL cholesterol rose by 20 mg/dL (20%); two results 18 months apart cannot show a trend.')
    expect(say('Compared with 2 May 2025, LDL cholesterol rose from [value:ldl-a] to [value:ldl-b].', ['ldl-a', 'ldl-b'])).toBe('Compared with 2 May 2025, LDL cholesterol rose from 100 mg/dL to 120 mg/dL.')
    // A value the app calculated from the cited result: cites what it rests on.
    expect(checkClaims({ sentences: [{ text: 'The app calculated eGFR as [value:egfr] (CKD-EPI 2021).', evidence: ['crea-b'] }] }, ids, input)).toEqual([
      { text: 'The app calculated eGFR as 97 mL/min/1.73m² (CKD-EPI 2021).', resultIds: ['crea-b'] }
    ])
    expect(say('LDL cholesterol was [value:egfr].', ['ldl-b'])).toBeNull()
    expect(say('Creatinine was [value:ldl-b].', ['crea-b'])).toBeNull()
    // Nothing to fill in: no change, no range, no comparison.
    expect(say('Creatinine [change:crea-b].', ['crea-b'])).toBeNull()
    expect(say('LDL cholesterol had a range of [range:ldl-a].', ['ldl-a'])).toBeNull()
  })

  // Audit A56: the model citing the result does not mean it said that the lab marked it.
  it('always says that the lab marked a result critical, even when the model only gave its value', async () => {
    const store = freshStore()
    const s = seed(store)
    const run = async (sentences: unknown[]) => {
      const ai = createAiService(store, { credentials: new MemoryCredentialStore('sk-ant-api03-test-not-real'), fetch: okFetch({ sentences }), standIn: false })
      const res = await ai.summarize(s.profile.id, s.r2)
      if (res.kind !== 'ok') throw new Error('expected ok')
      return res.summary.text.split('\n')
    }
    const flag = 'The lab marked Potassium with the flag "HH" on this report.'
    expect(await run([{ text: `Potassium was [value:${s.k2}].`, evidence: [s.k2] }])).toEqual([flag, 'Potassium was 6.9 mmol/L.'])
    // Said once, not twice.
    expect(await run([{ text: 'The lab marked Potassium with the flag "HH".', evidence: [s.k2] }])).toEqual([flag])
  })

  // Audit A58: citing a result does not make advice acceptable.
  it('drops advice from a summary', async () => {
    const store = freshStore()
    const s = seed(store)
    const fetch = okFetch({ sentences: [{ text: 'You should cut down on sugar.', evidence: [s.g2] }, { text: 'It may be worth asking your doctor about your glucose.', evidence: [s.g2] }] })
    const res = await createAiService(store, { credentials: new MemoryCredentialStore('sk-ant-api03-test-not-real'), fetch, standIn: false }).summarize(s.profile.id, s.r2)
    if (res.kind !== 'ok') throw new Error('expected ok')
    expect(res.summary.text).not.toMatch(/sugar/)
    expect(res.summary.text).toMatch(/worth asking your doctor/)
  })

  it('offline, timeout, 401, 429 and 5xx give accurate unavailable statuses', async () => {
    const store = freshStore()
    const s = seed(store)
    const creds = new MemoryCredentialStore('sk-ant-api03-test-not-real')
    const run = async (fetch: FetchLike) => createAiService(store, { credentials: creds, fetch, standIn: false }).summarize(s.profile.id, s.r2)
    const offline: FetchLike = vi.fn(async () => {
      throw new TypeError('fetch failed')
    })
    expect(await run(offline)).toEqual({ kind: 'failed', status: { state: 'unavailable', message: MESSAGES.offline } })
    expect(await run(errFetch(401, 'authentication_error'))).toEqual({ kind: 'failed', status: { state: 'unavailable', message: MESSAGES.badKey } })
    expect(await run(errFetch(429, 'rate_limit_error'))).toEqual({ kind: 'failed', status: { state: 'unavailable', message: MESSAGES.rateLimited } })
    expect(await run(errFetch(429, 'rate_limit_error', '600'))).toMatchObject({ status: { message: expect.stringMatching(/10 minutes/) } })
    expect(await run(errFetch(529, 'overloaded_error'))).toMatchObject({ status: { message: MESSAGES.overloaded } })
    expect(await run(errFetch(500, 'api_error'))).toMatchObject({ status: { message: MESSAGES.serverError } })
    const aborting: FetchLike = (
      (_u: string, init: Parameters<FetchLike>[1]): ReturnType<FetchLike> =>
        new Promise((_r, reject) => {
          init.signal.addEventListener('abort', () => reject(Object.assign(new Error('aborted'), { name: 'AbortError' })))
        })
    )
    // A short timeout, through the provider directly.
    const p = new AnthropicProvider(async () => 'sk-ant-api03-test-not-real', 'claude-opus-5-6', { fetch: aborting, timeoutMs: 10 })
    expect(await p.generate({ system: '', user: '{}', input: {}, schema: {} })).toEqual({ kind: 'failed', status: { state: 'unavailable', message: MESSAGES.timeout } })
  })

  it('status reports the last provider failure until a call succeeds', async () => {
    const store = freshStore()
    const s = seed(store)
    let fail = true
    const fetch: FetchLike = vi.fn(async (...args: Parameters<FetchLike>) =>
      fail ? errFetch(429, 'rate_limit_error')(...args) : okFetch({ sentences: [{ text: 'ok', evidence: [s.g2] }] })(...args)
    )
    const ai = createAiService(store, { credentials: new MemoryCredentialStore('sk-ant-api03-test-not-real'), fetch, standIn: false })
    await ai.summarize(s.profile.id, s.r2)
    expect(await ai.status()).toEqual({ state: 'unavailable', message: MESSAGES.rateLimited })
    fail = false
    await ai.summarize(s.profile.id, s.r2)
    expect((await ai.status()).state).toBe('ready')
  })

  it('stand-in: saves date, model and the exact input; latestSummary turns outdated after markAiOutdated', async () => {
    const store = freshStore()
    const s = seed(store)
    const standIn = new StandInProvider()
    const seen: ModelRequest[] = []
    const spy: AiModelProvider = {
      kind: standIn.kind,
      model: standIn.model,
      status: () => standIn.status(),
      generate: (req) => {
        seen.push(req)
        return standIn.generate(req)
      }
    }
    const fixed = new Date('2026-12-11T10:00:00.000Z')
    const ai = createAiService(store, { provider: spy, now: () => fixed })
    expect(await ai.latestSummary(s.profile.id, s.r2)).toBeNull()
    const res = await ai.summarize(s.profile.id, s.r2)
    if (res.kind !== 'ok') throw new Error(JSON.stringify(res))
    expect(res.summary.model).toBe('stand-in')
    expect(res.summary.createdAt).toBe(fixed.toISOString())
    // Evidence links the glucose claim to both reports.
    const both = res.summary.evidence.find((e) => e.resultIds.includes(s.g1) && e.resultIds.includes(s.g2))
    expect(both).toBeTruthy()
    const stored = store.latestAiOutput(s.profile.id, 'report_summary', s.r2)!
    expect(stored.inputJson).toBe(seen[0].user)
    expect(stored.createdAt).toBe(fixed.toISOString())
    expect((JSON.parse(stored.inputJson) as SummaryInput).schema).toBe('healthline.ai.report_summary')

    const latest = await ai.latestSummary(s.profile.id, s.r2)
    expect(latest).toMatchObject({ id: res.summary.id, outdated: false })
    store.markAiOutdated(s.profile.id)
    expect(await ai.latestSummary(s.profile.id, s.r2)).toMatchObject({ id: res.summary.id, outdated: true })
  })

  it('HEALTHLINE_AI_STANDIN selects the stand-in without a key and never touches the real vault', async () => {
    const store = freshStore()
    const s = seed(store)
    const fetch = okFetch({})
    const prev = process.env.HEALTHLINE_AI_STANDIN
    process.env.HEALTHLINE_AI_STANDIN = '1'
    try {
      const ai = createAiService(store, { fetch })
      expect(await ai.status()).toEqual({ state: 'ready', provider: 'anthropic', model: 'stand-in' })
      expect((await ai.summarize(s.profile.id, s.r2)).kind).toBe('ok')
      expect(fetch).not.toHaveBeenCalled()
    } finally {
      if (prev === undefined) delete process.env.HEALTHLINE_AI_STANDIN
      else process.env.HEALTHLINE_AI_STANDIN = prev
    }
  })
})

// Audit V6: a helper that stops at once, before reading the key, must give an error, not crash HealthLine.
describe('Windows credential store with a helper that stops at once', () => {
  const helper = (code: string): StartHelper => () => spawn(process.execPath, ['-e', code], { windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] })
  // Big enough that the pipe can't take it before the helper is gone.
  const secret = 'k'.repeat(20_000_000)
  it('reports the failure, also when the helper claims success', async () => {
    await expect(new WindowsCredentialStore('t', 30_000, helper('process.exit(3)')).set(secret)).rejects.toThrow('Could not save the key')
    await expect(new WindowsCredentialStore('t', 30_000, helper('process.exit(0)')).set(secret)).rejects.toThrow('closed too early')
  }, 60_000)
})

// Touches the real Windows Credential Manager with a throwaway target; opt in with HEALTHLINE_TEST_WINCRED=1.
describe.runIf(process.platform === 'win32' && process.env.HEALTHLINE_TEST_WINCRED === '1')('Windows credential store', () => {
  it('writes, reads and deletes a secret', async () => {
    const target = `HealthLine/unit-test-${process.pid}`
    const store = new WindowsCredentialStore(target)
    await store.clear()
    expect(await store.get()).toBeNull()
    await store.set('sk-ant-api03-synthetic-test-value')
    expect(await store.get()).toBe('sk-ant-api03-synthetic-test-value')
    await store.clear()
    expect(await store.get()).toBeNull()
  }, 60_000)
})

describe('summary written while the data changed', () => {
  // Audit A60: the answer holds the deleted report's values, so it must not be stored even as outdated.
  it('is not saved when a report was deleted during the model call', async () => {
    const store = freshStore()
    const s = seed(store)
    const standIn = new StandInProvider()
    const slow: AiModelProvider = {
      kind: standIn.kind,
      model: standIn.model,
      status: () => standIn.status(),
      generate: async (req) => {
        store.deleteConfirmedReport(s.r1)
        return standIn.generate(req)
      }
    }
    const res = await createAiService(store, { provider: slow }).summarize(s.profile.id, s.r2)
    expect(res).toMatchObject({ kind: 'failed', status: { message: expect.stringMatching(/deleted while/) } })
    expect(store.latestAiOutput(s.profile.id, 'report_summary', s.r2)).toBeNull()
  })

  it('is saved outdated when markAiOutdated ran during the model call', async () => {
    const store = freshStore()
    const s = seed(store)
    const standIn = new StandInProvider()
    const slow: AiModelProvider = {
      kind: standIn.kind,
      model: standIn.model,
      status: () => standIn.status(),
      generate: async (req) => {
        store.markAiOutdated(s.profile.id) // e.g. a correction to a confirmed row lands now
        return standIn.generate(req)
      }
    }
    const ai = createAiService(store, { provider: slow })
    const res = await ai.summarize(s.profile.id, s.r2)
    if (res.kind !== 'ok') throw new Error(JSON.stringify(res))
    expect(res.summary.outdated).toBe(true)
    expect(await ai.latestSummary(s.profile.id, s.r2)).toMatchObject({ id: res.summary.id, outdated: true })
  })
})

// Second review round (24 Dec 2026): what a summary may say of which result.
describe('summary: each fact stays with its own result', () => {
  type Row = { value: number; unit?: string; testId?: string; specimen?: string; ref?: [string, number | null, number | null] }
  function report(store: Store, profileId: string, day: string, rows: Row[]) {
    const reportId = store.createReport({ profileId, labName: 'Lab', collectedAt: `${day}T08:00:00`, status: 'pending_review', sourceKind: 'pdf' })
    const ids = rows.map((r, position) =>
      store.addResult({
        reportId, testId: r.testId ?? 'ferritin', reportedName: 'Ferritin', reportedText: String(r.value), value: r.value, unit: r.unit ?? 'ng/mL', specimen: r.specimen ?? null, position, status: 'pending',
        refText: r.ref?.[0] ?? null, refLow: r.ref?.[1] ?? null, refHigh: r.ref?.[2] ?? null
      })
    )
    store.confirmReport(reportId)
    return { reportId, ids }
  }
  const person = (store: Store) => store.createProfile({ name: 'P', dateOfBirth: '1980-01-01', sex: 'female' }).id
  const built = (store: Store, p: string, reportId: string) => {
    const b = buildSummaryInput(store, p, reportId)
    if (b.kind !== 'ok') throw new Error(b.message)
    return { input: b.input, say: (text: string, evidence: string[]) => checkClaims({ sentences: [{ text, evidence }] }, b.resultIds, b.input)[0]?.text ?? null }
  }

  // Audit A16, A51: one report with the test twice.
  it("never gives a result another row's change", () => {
    const store = freshStore()
    const p = person(store)
    const old = report(store, p, '2025-05-02', [{ value: 26, specimen: 'plasma' }])
    const now = report(store, p, '2026-11-28', [{ value: 31, specimen: 'plasma' }, { value: 98, specimen: 'serum' }])
    const { say } = built(store, p, now.reportId)
    expect(say(`Your ferritin [change:${now.ids[0]}].`, [old.ids[0], now.ids[0]])).toBe('Your ferritin rose by 5 ng/mL (19%).')
    expect(say(`Your ferritin [change:${now.ids[1]}].`, [now.ids[1]])).toBeNull()
  })

  it('each of three rows of one test has the change worked out for it', () => {
    const store = freshStore()
    const p = person(store)
    report(store, p, '2025-05-02', [{ value: 30 }])
    const now = report(store, p, '2026-11-28', [{ value: 15 }, { value: 8 }, { value: 18 }])
    const { input, say } = built(store, p, now.reportId)
    expect(input.history.map((h) => h.currentResultId)).toEqual(now.ids)
    expect(say(`Your ferritin of [value:${now.ids[0]}] [change:${now.ids[0]}].`, [now.ids[0]])).toBe('Your ferritin of 15 ng/mL fell by 15 ng/mL (50%).')
  })

  // Audit A17, A18: the unit was the corrected one, the value the first printed one.
  it('a result left out of the comparison keeps its corrected value, in the summary and in Ask', () => {
    const store = freshStore()
    const p = person(store)
    const old = report(store, p, '2025-05-02', [{ value: 18, specimen: 'plasma' }, { value: 18, unit: 'blips' }])
    for (const id of old.ids) store.correctResult(id, 'value', 20)
    store.correctResult(old.ids[0], 'comparator', '<')
    const now = report(store, p, '2026-11-28', [{ value: 98, specimen: 'serum' }])
    const { input, say } = built(store, p, now.reportId)
    expect(input.history[0].notCompared.map((n) => n.text).sort()).toEqual(['20', '<20'])
    expect(say(`An earlier ferritin was [value:${old.ids[0]}].`, [old.ids[0]])).toBe('An earlier ferritin was <20 ng/mL.')
    const ask = buildAskInput(store, p, 'Q?', new Date('2026-12-13T10:00:00Z'))
    expect(ask.rows.get(old.ids[1])?.text).toBe('20')
    expect(JSON.stringify(ask.input)).not.toContain('"value":"18"')
  })

  // Audit A16: 100 and 101 mg/dL are both shown as 5.6 mmol/L.
  it('a change too small for the shown values is still a change, in its true direction', () => {
    const store = freshStore()
    const p = person(store)
    const glucose = (value: number, unit = 'mg/dL'): Row => ({ value, unit, testId: 'glucose-fasting' })
    const a = report(store, p, '2025-05-02', [glucose(100)])
    const b = report(store, p, '2025-11-20', [glucose(101)])
    setDisplayUnit(store, p, 'glucose-fasting', 'mmol/L')
    const one = built(store, p, b.reportId)
    expect(one.input.history[0].calculated.changeFromPrevious).toMatchObject({ abs: 0, pct: 1 })
    expect(one.say(`Your fasting glucose [change:${b.ids[0]}].`, [a.ids[0], b.ids[0]])).toBe('Your fasting glucose rose by 1%.')
    expect(one.say('Your fasting glucose did not change.', [a.ids[0], b.ids[0]])).toBeNull()
    const again = report(store, p, '2026-02-01', [glucose(101)])
    expect(built(store, p, again.reportId).say(`Your fasting glucose [change:${again.ids[0]}].`, [again.ids[0]])).toBe('Your fasting glucose did not change.')
    // 5.56 mmol/L as printed, then 100 mg/dL (exactly 5.551, shown as 5.6): down, although the shown values go up.
    const c1 = report(store, p, '2026-03-01', [glucose(5.56, 'mmol/L')])
    const c2 = report(store, p, '2026-04-01', [glucose(100)])
    const c = built(store, p, c2.reportId)
    expect(c.input.history[0].calculated.changeFromPrevious).toMatchObject({ abs: 0, pct: -0.2 })
    expect(c.say(`Your fasting glucose [change:${c2.ids[0]}].`, [c1.ids[0], c2.ids[0]])).toBe('Your fasting glucose fell by 0.2%.')
    const point = buildTestHistory(store, p, 'glucose-fasting').points.at(-1)!
    expect(point.change!.abs).toBe(0)
  })

  it('"latest" and "is" are refused for a report that has a newer one', () => {
    const store = freshStore()
    const p = person(store)
    const old = report(store, p, '2025-05-02', [{ value: 95 }])
    const id = old.ids[0]
    expect(built(store, p, old.reportId).say(`Your latest ferritin was [value:${id}].`, [id])).toBe('Your latest ferritin was 95 ng/mL.')
    report(store, p, '2026-11-28', [{ value: 140 }])
    const { say } = built(store, p, old.reportId)
    expect(say(`Your latest ferritin was [value:${id}].`, [id])).toBeNull()
    expect(say(`Your ferritin is [value:${id}].`, [id])).toBeNull()
    expect(say(`Your ferritin was [value:${id}].`, [id])).toBe('Your ferritin was 95 ng/mL.')
  })

  // Audit A18: a summary checked by an older version is not shown as current.
  it('a summary saved by an older HealthLine is outdated', async () => {
    const store = freshStore()
    const s = seed(store)
    const ai = createAiService(store, { provider: new StandInProvider() })
    expect((await ai.summarize(s.profile.id, s.r2)).kind).toBe('ok')
    expect((await ai.latestSummary(s.profile.id, s.r2))?.outdated).toBe(false)
    const input = JSON.parse(store.latestAiOutput(s.profile.id, 'report_summary', s.r2)!.inputJson)
    store.saveAiOutput({ profileId: s.profile.id, reportId: s.r2, kind: 'report_summary', text: 'LDL is normal.', model: 'm', input: { ...input, version: 3 }, evidence: [], createdAt: '2099-01-01T00:00:00Z' })
    expect(await ai.latestSummary(s.profile.id, s.r2)).toMatchObject({ text: 'LDL is normal.', outdated: true })
    // Latest says the same (third review round, Astra and Sol 21).
    expect(buildLatest(store, s.profile.id)).toMatchObject({ view: { aiSummary: { text: 'LDL is normal.', outdated: true } } })
  })

  it('keeps every ordinary sentence the stand-in model writes, for each demo report', async () => {
    const store = freshStore()
    const p = ensureDemoProfile(store)
    let kept = 0
    for (const r of store.listReports(p.id, 'confirmed')) {
      const b = buildSummaryInput(store, p.id, r.id)
      if (b.kind !== 'ok') throw new Error(b.message)
      const res = await new StandInProvider().generate({ system: '', user: '', input: b.input, schema: {} })
      if (res.kind !== 'ok') throw new Error('expected ok')
      const said = (res.json as { sentences: unknown[] }).sentences
      kept += said.length
      expect(checkClaims(res.json, b.resultIds, b.input)).toHaveLength(said.length)
    }
    expect(kept).toBeGreaterThan(20)
  })
})
