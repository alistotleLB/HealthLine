import { mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { CATALOGUE } from '../../src/main/db/catalogue'
import { Store } from '../../src/main/db/store'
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

function okFetch(json: unknown, model = 'claude-opus-5-5'): FetchLike {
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
  it('defaults to Anthropic and claude-opus-5-5, and never returns the key', async () => {
    const store = freshStore()
    const creds = new MemoryCredentialStore()
    const ai = createAiService(store, { credentials: creds, standIn: false })
    expect(await ai.settings()).toEqual({ provider: 'anthropic', model: 'claude-opus-5-5', hasKey: false })
    const after = await ai.setKey('  sk-ant-api03-test-not-real  ')
    expect(after).toEqual({ provider: 'anthropic', model: 'claude-opus-5-5', hasKey: true })
    expect(JSON.stringify(after)).not.toContain('sk-ant')
    expect(await creds.get()).toBe('sk-ant-api03-test-not-real')
    await expect(ai.setKey('short')).rejects.toThrow()
    expect((await ai.clearKey()).hasKey).toBe(false)
    expect(await ai.setSettings({ provider: 'none', model: 'claude-opus-5-5' })).toMatchObject({ provider: 'none' })
    expect(await ai.status()).toMatchObject({ state: 'off', reason: 'disabled' })
    await ai.setSettings({ provider: 'local', model: '' })
    expect(await ai.status()).toMatchObject({ state: 'off', reason: 'local_not_set_up' })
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
    const fetch = okFetch({ sentences: [{ text: 'Glucose was 6.2 mmol/L.', evidence: [s.g2] }] })
    const ai = createAiService(store, { credentials: new MemoryCredentialStore('sk-ant-api03-test-not-real'), fetch, standIn: false })
    expect(await ai.status()).toEqual({ state: 'ready', provider: 'anthropic', model: 'claude-opus-5-5' })
    const res = await ai.summarize(s.profile.id, s.r2)
    expect(res.kind).toBe('ok')
    const [url, init] = (fetch as ReturnType<typeof vi.fn>).mock.calls[0] as [string, { headers: Record<string, string>; body: string }]
    expect(url).toBe(ANTHROPIC_URL)
    expect(init.headers['x-api-key']).toBe('sk-ant-api03-test-not-real')
    expect(init.headers['anthropic-version']).toBeTruthy()
    const body = JSON.parse(init.body)
    expect(body.model).toBe('claude-opus-5-5')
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
        { text: 'Fasting glucose was 6.2 mmol/L, above the lab range.', evidence: [s.g2] },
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
    expect(checkClaims({ sentences: 'nope' }, new Set())).toEqual([])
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
    const p = new AnthropicProvider(async () => 'sk-ant-api03-test-not-real', 'claude-opus-5-5', { fetch: aborting, timeoutMs: 10 })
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
