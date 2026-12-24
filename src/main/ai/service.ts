// The AI service behind window.healthline.ai. Settings live in the store's settings table; the key lives in the
// credential store and never leaves the main process (settings only report hasKey).
import type { HealthlineApi } from '../../shared/api'
import type { AiProvider, AiSettings, AiStatus, AiSummary, AiSummaryResult } from '../../shared/types'
import type { Store } from '../db/store'
import { CachedCredentialStore, type CredentialStore, MemoryCredentialStore, WindowsCredentialStore } from './credentials'
import { buildSummaryInput } from './input'
import { SUMMARY_OUTPUT_SCHEMA, SUMMARY_SYSTEM_PROMPT } from './prompt'
import { AnthropicProvider, DEFAULT_MODEL, type FetchLike, LocalProvider, NoneProvider, OLD_DEFAULT_MODELS, StandInProvider } from './providers'
import type { AiModelProvider, ModelRequest, ModelResponse } from './types'
import { givesAdvice } from './advice'
import { fillAndCheck, Records, type Side } from './result-tokens'
import { isCurrent } from './saved'
import { createStage5, REPORT_DELETED } from './stage5-service'

export type AiService = HealthlineApi['ai'] & {
  /** The model provider chosen in Settings (main process only; used by the AI vision cross-check). */
  provider(): AiModelProvider
}

export const SUMMARY_KIND = 'report_summary'
const PROVIDER_KEY = 'ai.provider'
const MODEL_KEY = 'ai.model'
const PROVIDERS: AiProvider[] = ['anthropic', 'local', 'none']
const MAX_SENTENCE = 600

export interface AiServiceOptions {
  credentials?: CredentialStore
  /** Replaces model selection entirely (tests). */
  provider?: AiModelProvider
  now?: () => Date
  /** Network function for the Anthropic provider (tests mock it). */
  fetch?: FetchLike
  /** Defaults to process.env.HEALTHLINE_AI_STANDIN === '1'. */
  standIn?: boolean
}

function defaultCredentials(standIn: boolean): CredentialStore {
  // Stand-in runs (tests, e2e) never touch the real Windows credential vault.
  if (standIn || process.platform !== 'win32') return new MemoryCredentialStore()
  return new WindowsCredentialStore()
}

/** One sentence the model returned, after checking. */
interface Claim {
  text: string
  resultIds: string[]
}

type Json = Record<string, unknown>
const list = (v: unknown): Json[] => (Array.isArray(v) ? (v as unknown[]).filter((x): x is Json => !!x && typeof x === 'object') : [])
const str = (v: unknown): string | null => (typeof v === 'string' && v.trim() ? v : null)
const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null)

/** What a report summary may point to and say, from the model's exact input (result-tokens.ts, audit A12 and A18). */
function summaryRecords(input: unknown): Records {
  const o = (input ?? {}) as Json
  const rec = new Records()
  const report = (o.report ?? {}) as Json
  const at = str(report.collectedAt)
  rec.addDay(report.collectedOn)
  for (const r of list(o.reports)) rec.addDay(r.collectedOn)
  rec.ageYears = num((o.person as Json | undefined)?.ageYears)
  const valueOf = (r: Json): string | null => (num(r.value) === null ? (str(r.qualitative) ?? str(r.text)) : `${str(r.comparator) ?? ''}${r.value}`)
  for (const r of list(o.results)) {
    const test = str(r.testId) ?? str(r.testName) ?? ''
    if (r.newerResultExists === true) rec.newest.set(test, null)
    rec.addName(r.testName, test, r.testId)
    rec.addName(r.reportedName, test)
    const range = str(r.refText)
    const unit = str(r.unit)
    rec.addFact(r.resultId, {
      test,
      value: valueOf(r),
      unit,
      range: range && unit && !/[\p{L}%]/u.test(range) ? `${range} ${unit}` : range,
      status: r.partlyOutside === 'above the lab range' ? 'partly high' : r.partlyOutside === 'below the lab range' ? 'partly low' : str(r.status),
      day: str(report.collectedOn),
      at,
      // Not comparable with anything until a history below says so.
      group: `alone:${String(r.resultId)}`,
      flag: str(r.labFlag)
    })
    const fact = rec.facts.get(String(r.resultId))
    if (fact) rec.anchors.add(fact)
  }
  for (const h of list(o.history)) {
    const test = str(h.testId) ?? str(h.testName) ?? ''
    rec.addName(h.testName, test)
    const points = list(h.points)
    // The results of one history can be compared with each other, and with no other (History's groups, segmentsOf).
    const group = `with:${String(points[0]?.resultId)}`
    for (const p of [...points, ...list(h.notCompared)]) {
      const id = str(p.resultId)
      if (id && !rec.facts.has(id)) rec.addFact(id, { test, value: valueOf(p), unit: str(p.unit), range: null, status: str(p.status), day: str(p.collectedOn), at: str(p.collectedAt), group: `alone:${id}` })
    }
    for (const p of points) {
      const fact = rec.facts.get(String(p.resultId))
      if (fact) fact.group = group
    }
    // Results that were not compared have no status here, so what holds for every result is not known.
    if (list(h.notCompared).length) rec.partial.add(test)
    const calc = (h.calculated ?? {}) as Json
    const pattern = (calc.pattern ?? {}) as Json
    rec.addCount(test, points.length)
    const status = (x: Side): number => points.filter((p) => (x === 'out' ? p.status === 'high' || p.status === 'low' : p.status === x)).length
    for (const x of ['high', 'low', 'out', 'normal'] as const) rec.addCount(test, status(x), x)
    rec.addStreaks(test)
    rec.addMonths(test, pattern.months)
    rec.addMonths(test, pattern.monthsApart)
    if (pattern.sustained === true) rec.sustained.set(test, pattern.direction === 'rising' ? 1 : -1)
    if (calc.onlyThisResultOutOfRange === true) rec.unusual.add(test)
    // The change and rate are those of the one result this history was worked out for, never of another row of the
    // same test on the report. Without its id (older input) only a test with a single row can have them.
    const rows = list(o.results).filter((r) => (str(r.testId) ?? str(r.testName) ?? '') === test)
    const own = str(h.currentResultId) ?? (rows.length === 1 ? str(rows[0].resultId) : null)
    const fact = own === null ? undefined : rec.facts.get(own)
    if (!fact || fact.test !== test) continue
    const change = calc.changeFromPrevious as Json | null | undefined
    const rate = (calc.rate ?? {}) as Json
    const by = num(change?.abs)
    if (by !== null) fact.change = { by, percent: num(change?.pct), unit: str(change?.unit), from: str(change?.previousResultId) ?? undefined, beyond: ((change?.usualVariation as Json | null | undefined)?.beyondUsual as boolean | undefined) ?? null }
    const perYear = rate.status === 'ok' ? num(rate.perYear) : null
    if (perYear !== null) fact.rate = { perYear, unit: str(rate.unit) }
  }
  // Without a history nothing is known of the test's other results ("always", "first").
  const known = new Set(list(o.history).map((h) => str(h.testId) ?? str(h.testName) ?? ''))
  for (const f of rec.facts.values()) if (!known.has(f.test)) rec.partial.add(f.test)
  for (const c of list(o.calculated)) {
    const basedOn = Array.isArray(c.basedOnResultIds) ? c.basedOnResultIds.filter((x): x is string => typeof x === 'string') : []
    // Its own "test", so a printed eGFR and the calculated one are never taken for each other.
    const test = `calculated:${String(c.id)}`
    rec.addName(c.name, test, c.id)
    rec.partial.add(test)
    if (c.newerResultExists === true) rec.newest.set(test, null)
    if (str(c.formula)) rec.fixedTexts.add(c.formula as string)
    if (typeof c.id === 'string' && !rec.facts.has(c.id)) rec.addFact(c.id, { test, value: valueOf(c), unit: str(c.unit), range: null, status: null, day: str(report.collectedOn), at, basedOn })
  }
  return rec
}

/** Keeps only sentences whose every cited id is in the input, whose every claim holds for what
 *  they cite, and that give no advice (audit A58). Sentences without evidence are dropped. */
export function checkClaims(json: unknown, validIds: Set<string>, input: unknown): Claim[] {
  const rec = summaryRecords(input)
  const out: Claim[] = []
  for (const s of list((json as { sentences?: unknown } | null)?.sentences)) {
    const text = typeof s.text === 'string' ? s.text.trim() : ''
    const ev = s.evidence
    if (!text || !Array.isArray(ev) || ev.length === 0) continue
    if (!ev.every((id) => typeof id === 'string' && validIds.has(id))) continue
    if (givesAdvice(text)) continue
    const checked = fillAndCheck(text, [...new Set(ev as string[])], rec, (id) => validIds.has(id))
    if (checked && checked.text.length <= MAX_SENTENCE) out.push({ text: checked.text, resultIds: checked.ids })
  }
  return out
}

export function createAiService(store: Store, opts: AiServiceOptions = {}): AiService {
  const standIn = opts.standIn ?? process.env.HEALTHLINE_AI_STANDIN === '1'
  // Read once and remembered in this process (A16): a status check or AI call no longer starts PowerShell each time.
  const credentials = new CachedCredentialStore(opts.credentials ?? defaultCredentials(standIn))
  const now = opts.now ?? (() => new Date())
  // The last provider failure, shown by status() until settings or the key change or a call succeeds.
  let lastFailure: AiStatus | null = null

  function readSettings(): { provider: AiProvider; model: string } {
    const p = store.getSetting(PROVIDER_KEY) as AiProvider | null
    const m = store.getSetting(MODEL_KEY)
    return { provider: p && PROVIDERS.includes(p) ? p : 'anthropic', model: m && m.trim() && !OLD_DEFAULT_MODELS.includes(m) ? m : DEFAULT_MODEL }
  }

  async function hasKey(): Promise<boolean> {
    try {
      const k = await credentials.get()
      return !!(k && k.trim())
    } catch {
      return false
    }
  }

  async function settings(): Promise<AiSettings> {
    return { ...readSettings(), hasKey: await hasKey() }
  }

  function resolveProvider(): AiModelProvider {
    if (opts.provider) return opts.provider
    const s = readSettings()
    if (s.provider === 'none') return new NoneProvider()
    if (s.provider === 'local') return new LocalProvider(s.model)
    if (standIn) return new StandInProvider()
    return new AnthropicProvider(() => credentials.get(), s.model, { fetch: opts.fetch })
  }

  async function status(): Promise<AiStatus> {
    const s = await resolveProvider().status()
    if (s.state === 'ready' && lastFailure) return lastFailure
    return s
  }

  function toSummary(o: NonNullable<ReturnType<Store['latestAiOutput']>>): AiSummary {
    return { id: o.id, text: o.text, model: o.model, createdAt: o.createdAt, outdated: o.outdated || !isCurrent(o), evidence: o.evidence }
  }

  async function summarize(profileId: string, reportId: string): Promise<AiSummaryResult> {
    const provider = resolveProvider()
    const st = await provider.status()
    if (st.state !== 'ready') return { kind: 'failed', status: st }

    // Noted before the input is built: if the profile's confirmed data changes while the model answers,
    // the summary is saved as outdated instead of looking current.
    const version = store.aiDataVersion(profileId)
    const deletions = store.reportDeletions(profileId)
    const built = buildSummaryInput(store, profileId, reportId)
    if (built.kind === 'error') return { kind: 'failed', status: { state: 'unavailable', message: built.message } }
    const { input, resultIds } = built
    const user = JSON.stringify(input)

    const res = await provider.generate({ system: SUMMARY_SYSTEM_PROMPT, user, input, schema: SUMMARY_OUTPUT_SCHEMA })
    if (res.kind === 'failed') {
      if (res.status.state === 'unavailable') lastFailure = res.status
      return res
    }
    lastFailure = null

    // A summary holding a report deleted meanwhile must not be stored (audit A60).
    if (store.reportDeletions(profileId) !== deletions) return { kind: 'failed', status: { state: 'unavailable', message: REPORT_DELETED } }

    const claims = checkClaims(res.json, resultIds, input)
    // A critical flag or urgent mark from the lab always comes first, in HealthLine's own words: the model citing the
    // result does not mean it mentioned the flag (audit A56). Its own sentence saying only that is not repeated.
    const urgent: Claim[] = input.criticalFlags.map((c) => ({ text: `The lab marked ${c.testName} with the flag "${c.flag}" on this report.`, resultIds: [c.resultId] }))
    const repeats = (c: Claim): boolean =>
      input.criticalFlags.some((f) => c.resultIds.length === 1 && c.resultIds[0] === f.resultId && /^The lab marked [^.]{1,120} flag ["\u201c][^"\u201d]*["\u201d](?: on this report)?\.$/i.test(c.text))
    const all = [...urgent, ...claims.filter((c) => !repeats(c))]
    if (claims.length === 0)
      return { kind: 'failed', status: { state: 'unavailable', message: 'The AI answer had no statements backed by your results. Try again.' } }

    const text = all.map((c) => c.text).join('\n')
    const evidence = all.map((c) => ({ label: c.text, resultIds: c.resultIds }))
    const createdAt = now().toISOString()
    const outdated = store.aiDataVersion(profileId) !== version
    const id = store.saveAiOutput({ profileId, reportId, kind: SUMMARY_KIND, text, model: res.model, input, evidence, createdAt, outdated })
    return { kind: 'ok', summary: { id, text, model: res.model, createdAt, outdated, evidence } }
  }

  /** One model call with the shared status handling: the last 'unavailable' failure is kept for status(). */
  async function call(req: ModelRequest): Promise<ModelResponse> {
    const provider = resolveProvider()
    const st = await provider.status()
    if (st.state !== 'ready') return { kind: 'failed', status: st }
    const res = await provider.generate(req)
    if (res.kind === 'failed') {
      if (res.status.state === 'unavailable') lastFailure = res.status
      return res
    }
    lastFailure = null
    return res
  }

  return {
    ...createStage5(store, call, now),
    provider: resolveProvider,
    status,
    settings,
    async setSettings(input) {
      const provider = input?.provider
      const model = typeof input?.model === 'string' ? input.model.trim() : ''
      if (!PROVIDERS.includes(provider)) throw new Error('Choose Anthropic, a local model or none.')
      if (!/^[A-Za-z0-9][A-Za-z0-9._:\-]{0,99}$/.test(model || DEFAULT_MODEL)) throw new Error('That model name is not valid.')
      store.setSetting(PROVIDER_KEY, provider)
      store.setSetting(MODEL_KEY, model || DEFAULT_MODEL)
      lastFailure = null
      return settings()
    },
    async setKey(key) {
      const k = typeof key === 'string' ? key.trim() : ''
      if (!/^\S{10,500}$/.test(k)) throw new Error('That does not look like an API key. Paste the whole key, with no spaces.')
      await credentials.set(k)
      lastFailure = null
      return settings()
    },
    async clearKey() {
      await credentials.clear()
      lastFailure = null
      return settings()
    },
    summarize,
    async latestSummary(profileId, reportId) {
      const o = store.latestAiOutput(profileId, SUMMARY_KIND, reportId)
      return o ? toSummary(o) : null
    }
  }
}

