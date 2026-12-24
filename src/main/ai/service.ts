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
import { numbersAllowed, recordNumbers } from './guard'
import { createStage5 } from './stage5-service'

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

/**
 * Per result id, the parts of a report summary input a sentence citing it may take numbers from (audit A12): the
 * result's own row (value, unit, lab range, printed value), its test's name, unit and the app's calculations on that
 * test (change, rate, pattern, count out of range), values the app calculated from it, and its critical flag. Never
 * another result's value: "Your latest LDL was 100" citing the 120 result is dropped.
 */
function claimScopes(input: unknown): { base: unknown; scope: Map<string, unknown[]> } {
  const o = (input ?? {}) as Record<string, unknown>
  const scope = new Map<string, unknown[]>()
  const add = (id: unknown, part: unknown): void => {
    if (typeof id !== 'string') return
    const list = scope.get(id) ?? []
    list.push(part)
    scope.set(id, list)
  }
  const list = (v: unknown): Record<string, unknown>[] => (Array.isArray(v) ? (v as Record<string, unknown>[]) : [])
  for (const r of list(o.results)) add(r.resultId, r)
  for (const h of list(o.history)) {
    const { points, notCompared, ...meta } = h
    for (const p of [...list(points), ...list(notCompared)]) {
      add(p.resultId, meta)
      add(p.resultId, p)
    }
  }
  for (const c of list(o.calculated)) for (const id of Array.isArray(c.basedOnResultIds) ? c.basedOnResultIds : []) add(id, c)
  for (const f of list(o.criticalFlags)) add(f.resultId, f)
  // Any sentence may use the person's age and the report dates.
  return { base: { person: o.person, report: o.report, reports: o.reports }, scope }
}

/** Keeps only well-formed sentences whose every cited id is in the input. Sentences without evidence are dropped. */
export function checkClaims(json: unknown, validIds: Set<string>, input?: unknown): Claim[] {
  // Stage 5: a sentence whose numbers do not all belong to what it cites is dropped (guard.ts, audit A12).
  const scopes = input === undefined ? null : claimScopes(input)
  const list = (json as { sentences?: unknown })?.sentences
  if (!Array.isArray(list)) return []
  const out: Claim[] = []
  for (const s of list) {
    const text = typeof (s as { text?: unknown })?.text === 'string' ? (s as { text: string }).text.trim() : ''
    const ev = (s as { evidence?: unknown })?.evidence
    if (!text || text.length > MAX_SENTENCE || !Array.isArray(ev) || ev.length === 0) continue
    if (!ev.every((id) => typeof id === 'string' && validIds.has(id))) continue
    if (scopes && !numbersAllowed(text, recordNumbers([scopes.base, ...(ev as string[]).flatMap((id) => scopes.scope.get(id) ?? [])]))) continue
    out.push({ text, resultIds: [...new Set(ev as string[])] })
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
    return { id: o.id, text: o.text, model: o.model, createdAt: o.createdAt, outdated: o.outdated, evidence: o.evidence }
  }

  async function summarize(profileId: string, reportId: string): Promise<AiSummaryResult> {
    const provider = resolveProvider()
    const st = await provider.status()
    if (st.state !== 'ready') return { kind: 'failed', status: st }

    // Noted before the input is built: if the profile's confirmed data changes while the model answers,
    // the summary is saved as outdated instead of looking current.
    const version = store.aiDataVersion(profileId)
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

    const claims = checkClaims(res.json, resultIds, input)
    // A critical flag or urgent mark from the lab stays prominent even if the model left it out.
    const cited = new Set(claims.flatMap((c) => c.resultIds))
    const missing = input.criticalFlags.filter((c) => !cited.has(c.resultId))
    const urgent: Claim[] = missing.map((c) => ({ text: `The lab marked ${c.testName} with the flag "${c.flag}" on this report.`, resultIds: [c.resultId] }))
    const all = [...urgent, ...claims]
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

