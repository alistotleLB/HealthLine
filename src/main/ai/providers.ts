// Model providers behind the one AiModelProvider interface.
// AnthropicProvider calls the Messages API with plain fetch (no SDK) and maps every failure to an accurate,
// plain AiStatus. The key is asked of the credential store per call (the AI service's store remembers it in memory
// after the first read, credentials.ts CachedCredentialStore) and never logged or returned.
import type { AiStatus } from '../../shared/types'
import type { InputResult, InputTestHistory, SummaryInput } from './input'
import { ASK_SCHEMA, QUESTIONS_SCHEMA, REVIEW_SCHEMA } from './stage5'
import type { AiModelProvider, ModelRequest, ModelResponse } from './types'

export const DEFAULT_MODEL = 'claude-opus-5-6'
/** Earlier defaults. Settings' Save stored the default, so a stored one means "no choice made". */
export const OLD_DEFAULT_MODELS = ['claude-opus-5-5']
export const STANDIN_MODEL = 'stand-in'
export const ANTHROPIC_URL = 'https://api.anthropic.com/v1/messages'
export const ANTHROPIC_VERSION = '2026-10-21'
const FALLBACK_BETA = 'server-side-fallback-2026-07-01'

export const MESSAGES = {
  noKey: 'AI is off. Add an Anthropic API key in Settings to turn it on.',
  disabled: 'AI is turned off in Settings.',
  localNotSetUp: 'A local model is not set up yet. Choose Anthropic in Settings, or turn AI off.',
  offline: 'No internet connection, or Anthropic could not be reached. Everything else in HealthLine works offline.',
  timeout: 'Anthropic did not answer in time. Try again in a few minutes.',
  badKey: 'Anthropic did not accept the API key. Check the key in Settings, or paste a new one.',
  forbidden: 'This API key is not allowed to use this model. Check the key in Settings.',
  billing: 'Anthropic reports a billing problem on this account. Check your Anthropic Console.',
  rateLimited: 'Anthropic is limiting requests on this key right now. Try again in a minute.',
  overloaded: 'Anthropic is busy right now. Try again in a few minutes.',
  serverError: 'Anthropic had a problem on its side. Try again later.',
  refused: 'The AI declined to summarise this report.',
  badAnswer: 'The AI answer could not be read. Try again.'
} as const

const unavailable = (message: string): AiStatus => ({ state: 'unavailable', message })

/** Calls are injectable so tests can mock the network. */
export type FetchLike = (url: string, init: { method: string; headers: Record<string, string>; body: string; signal: AbortSignal }) => Promise<{
  ok: boolean
  status: number
  headers: { get(name: string): string | null }
  text(): Promise<string>
}>

/** Models that take the server-side refusal fallback by default (claude-api guidance). */
function supportsFallbacks(model: string): boolean {
  return /^claude-(opus-5|fable-5|sonnet-5-5)/.test(model)
}

export class AnthropicProvider implements AiModelProvider {
  readonly kind = 'anthropic' as const
  private readonly fetchFn: FetchLike
  private readonly timeoutMs: number

  constructor(
    private readonly getKey: () => Promise<string | null>,
    readonly model: string = DEFAULT_MODEL,
    opts: { fetch?: FetchLike; timeoutMs?: number } = {}
  ) {
    this.fetchFn = opts.fetch ?? (globalThis.fetch as unknown as FetchLike)
    this.timeoutMs = opts.timeoutMs ?? 120_000
  }

  async status(): Promise<AiStatus> {
    const key = await this.safeKey()
    if (!key) return { state: 'off', reason: 'no_key', message: MESSAGES.noKey }
    return { state: 'ready', provider: 'anthropic', model: this.model }
  }

  private async safeKey(): Promise<string | null> {
    try {
      const k = await this.getKey()
      return k && k.trim() ? k.trim() : null
    } catch {
      return null
    }
  }

  async generate(req: ModelRequest): Promise<ModelResponse> {
    const key = await this.safeKey()
    if (!key) return { kind: 'failed', status: { state: 'off', reason: 'no_key', message: MESSAGES.noKey } }

    const headers: Record<string, string> = {
      'content-type': 'application/json',
      'x-api-key': key,
      'anthropic-version': ANTHROPIC_VERSION
    }
    const body: Record<string, unknown> = {
      model: this.model,
      max_tokens: req.maxTokens ?? 16000,
      system: req.system,
      // Thinking is always on for Opus 5.6 (adaptive); effort is the depth control.
      output_config: { effort: 'high', format: { type: 'json_schema', schema: req.schema } },
      messages: [
        {
          role: 'user',
          content: req.images?.length
            ? [
                ...req.images.map((im) => ({ type: 'image', source: { type: 'base64', media_type: im.mediaType, data: im.data } })),
                { type: 'text', text: req.user }
              ]
            : req.user
        }
      ]
    }
    if (supportsFallbacks(this.model)) {
      headers['anthropic-beta'] = FALLBACK_BETA
      body.fallbacks = 'default'
    }

    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), this.timeoutMs)
    let res: Awaited<ReturnType<FetchLike>>
    let text: string
    try {
      res = await this.fetchFn(ANTHROPIC_URL, { method: 'POST', headers, body: JSON.stringify(body), signal: controller.signal })
      text = await res.text()
    } catch (err) {
      const aborted = controller.signal.aborted || (err instanceof Error && err.name === 'AbortError')
      return { kind: 'failed', status: unavailable(aborted ? MESSAGES.timeout : MESSAGES.offline) }
    } finally {
      clearTimeout(timer)
    }

    if (!res.ok) return { kind: 'failed', status: unavailable(messageForStatus(res.status, errorType(text), res.headers.get('retry-after'))) }

    let msg: { model?: string; stop_reason?: string; content?: { type: string; text?: string }[] }
    try {
      msg = JSON.parse(text)
    } catch {
      return { kind: 'failed', status: unavailable(MESSAGES.badAnswer) }
    }
    if (msg.stop_reason === 'refusal') return { kind: 'failed', status: unavailable(MESSAGES.refused) }
    // Opus 5.6 can stop because it could not keep to the schema: that answer must not be used.
    if (msg.stop_reason === 'max_tokens' || msg.stop_reason === 'schema_enforcement_failed') return { kind: 'failed', status: unavailable(MESSAGES.badAnswer) }
    const out = (msg.content ?? []).filter((b) => b.type === 'text').map((b) => b.text ?? '').join('')
    try {
      return { kind: 'ok', json: JSON.parse(out), model: msg.model ?? this.model }
    } catch {
      return { kind: 'failed', status: unavailable(MESSAGES.badAnswer) }
    }
  }
}

function errorType(body: string): string | null {
  try {
    const j = JSON.parse(body) as { error?: { type?: string } }
    return j.error?.type ?? null
  } catch {
    return null
  }
}

/** Branches on status code and error.type only, never on message text. */
export function messageForStatus(status: number, type: string | null, retryAfter: string | null = null): string {
  if (status === 401 || type === 'authentication_error') return MESSAGES.badKey
  if (status === 402 || type === 'billing_error') return MESSAGES.billing
  if (status === 403 || type === 'permission_error') return MESSAGES.forbidden
  if (status === 404 || type === 'not_found_error') return 'This model is not available to this API key. Choose another model in Settings.'
  if (status === 429 || type === 'rate_limit_error') {
    const s = retryAfter !== null ? Number(retryAfter) : NaN
    return Number.isFinite(s) && s > 60
      ? `Anthropic is limiting requests on this key right now. Try again in about ${Math.ceil(s / 60)} minutes.`
      : MESSAGES.rateLimited
  }
  if (status === 529 || type === 'overloaded_error') return MESSAGES.overloaded
  if (status === 504 || type === 'timeout_error') return MESSAGES.timeout
  if (status >= 500) return MESSAGES.serverError
  if (status === 413) return 'This report is too large to send to the AI.'
  return `Anthropic could not process the request (error ${status}).`
}

export class NoneProvider implements AiModelProvider {
  readonly kind = 'none' as const
  readonly model = ''
  async status(): Promise<AiStatus> {
    return { state: 'off', reason: 'disabled', message: MESSAGES.disabled }
  }
  async generate(): Promise<ModelResponse> {
    return { kind: 'failed', status: await this.status() }
  }
}

/** Placeholder for a local model (later stage). Always off for now. */
export class LocalProvider implements AiModelProvider {
  readonly kind = 'local' as const
  constructor(readonly model: string = '') {}
  async status(): Promise<AiStatus> {
    return { state: 'off', reason: 'local_not_set_up', message: MESSAGES.localNotSetUp }
  }
  async generate(): Promise<ModelResponse> {
    return { kind: 'failed', status: await this.status() }
  }
}

const STATUS_WORDS: Record<string, string> = { low: 'below the lab range', high: 'above the lab range', normal: 'within the lab range', unknown: 'without a range comparison' }

function valueText(r: { value: number | null; comparator: string | null; unit: string | null; qualitative?: string | null }): string {
  if (r.value === null) return r.qualitative ?? 'not a number'
  return `${r.comparator ?? ''}${r.value}${r.unit ? ` ${r.unit}` : ''}`
}

/**
 * Deterministic offline model for tests and e2e (HEALTHLINE_AI_STANDIN=1). Answers only from the input,
 * citing only ids it was given, and copies numbers without doing any arithmetic.
 */
export class StandInProvider implements AiModelProvider {
  readonly kind = 'anthropic' as const
  readonly model = STANDIN_MODEL
  calls = 0
  async status(): Promise<AiStatus> {
    return { state: 'ready', provider: 'anthropic', model: this.model }
  }
  async generate(req: ModelRequest): Promise<ModelResponse> {
    this.calls++
    const stage5 = standInStage5(req.input as { schema?: string } & Record<string, unknown>)
    if (stage5) return { kind: 'ok', json: stage5, model: this.model }
    const input = req.input as SummaryInput
    const sentences: { text: string; evidence: string[] }[] = []
    for (const c of input.criticalFlags ?? []) sentences.push({ text: `The lab marked ${c.testName} with the flag "${c.flag}".`, evidence: [c.resultId] })
    const byTest = new Map<string, InputTestHistory>((input.history ?? []).map((h) => [h.testId, h]))
    // Flags first, then results outside the range; within each, results with an earlier comparable result first.
    const compared = (r: InputResult): number => (r.testId && byTest.get(r.testId)?.calculated.changeFromPrevious ? 0 : 1)
    const ordered = [...(input.results ?? [])].sort((a, b) => rank(a) - rank(b) || compared(a) - compared(b))
    for (const r of ordered.slice(0, 6)) {
      sentences.push({ text: `${r.testName} was ${valueText(r)}, ${r.partlyOutside ? `partly ${r.partlyOutside}` : (STATUS_WORDS[r.status] ?? STATUS_WORDS.unknown)}.`, evidence: [r.resultId] })
      const h = r.testId ? byTest.get(r.testId) : undefined
      const ch = h?.calculated.changeFromPrevious
      if (h && ch) {
        const prev = h.points.find((p) => p.resultId === ch.previousResultId)
        const pat = h.calculated.pattern
        const uv = ch.usualVariation
        const usual = uv ? (uv.beyondUsual ? ' That is bigger than usual day-to-day variation.' : ' That is within usual day-to-day variation.') : ''
        const basis = `${usual}${pat.kind === 'two_results' ? ` These are two results ${pat.monthsApart} months apart, which cannot show a trend.` : ''}`
        sentences.push({
          text: `Compared with ${prev ? humanDate(prev.collectedOn) : 'the previous result'}, ${r.testName} ${ch.abs < 0 ? 'fell' : 'rose'} by ${Math.abs(ch.abs)} ${ch.unit}.${basis}`,
          evidence: [ch.previousResultId, r.resultId]
        })
      }
    }
    for (const c of input.calculated ?? []) sentences.push({ text: `The app calculated ${c.name} as ${c.value} ${c.unit} (${c.formula}).`, evidence: c.basedOnResultIds })
    return { kind: 'ok', json: { sentences }, model: this.model }
  }
}

function rank(r: InputResult): number {
  if (r.criticalFlag) return 0
  if (r.status === 'low' || r.status === 'high') return 1
  return 2
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
/** "2025-02-14" -> "14 Feb 2025" (the stand-in follows the prompt's date rule). */
function humanDate(iso: string): string {
  const [y, m, d] = iso.slice(0, 10).split('-').map(Number)
  return `${d} ${MONTHS[m - 1]} ${y}`
}

type S5Finding = { key: string; testName: string; appWording: string }
type S5Test = { testName: string; counts: { outOfRange: number }; results: { resultId: string; status: string; collectedOn?: string }[] }
type S5Medicine = { name: string; takingNow: boolean; spans: { firstDay: string }[]; entryIds: string[] }

/** Stage 5 stand-in answers: findings in HealthLine's own words, one plain question per finding, and an answer to
 *  "flagged more than once" style questions from the app's counts. Never calls a network. */
function standInStage5(input: { schema?: string } & Record<string, unknown>): unknown | null {
  if (input?.schema === REVIEW_SCHEMA) {
    return { items: (input.findings as S5Finding[]).map((f) => ({ key: f.key, text: f.appWording })) }
  }
  if (input?.schema === QUESTIONS_SCHEMA) {
    return { questions: (input.findings as S5Finding[]).map((f) => ({ key: f.key, text: `Could we talk about my ${f.testName} results and whether anything should be checked?` })) }
  }
  if (input?.schema === ASK_SCHEMA) {
    const q = String(input.question ?? '').toLowerCase()
    // "Since starting my medicine": the medicine's start entry, then the results collected from that day on.
    const tl = input.timeline as { medicines?: S5Medicine[] } | undefined
    const meds = tl?.medicines ?? []
    const med = meds.find((m) => q.includes(m.name.toLowerCase())) ?? meds.find((m) => m.takingNow)
    if (/since (starting|i started)/.test(q) && med) {
      const first = med.spans[0].firstDay
      const after = ((input.tests as S5Test[]) ?? []).flatMap((t) =>
        t.results.filter((r) => (r.collectedOn ?? '') >= first).map((r) => ({ ...r, testName: t.testName }))
      )
      const sentences = [{ text: `You started ${med.name} on ${humanDate(first)}.`, evidence: med.entryIds.slice(0, 1) }]
      for (const r of after.slice(0, 3)) sentences.push({ text: `${r.testName} was tested on ${humanDate(r.collectedOn!)}, after that start.`, evidence: [r.resultId] })
      return { answerable: true, sentences, showResults: after.map((r) => r.resultId) }
    }
    if (/medic|drug|pill|tablet|supplement|symptom/.test(q))
      return { answerable: false, sentences: [{ text: "HealthLine can't advise on medicines or supplements. That is a good question for your doctor.", evidence: [] }], showResults: [] }
    const tests = (input.tests as S5Test[]) ?? []
    const flagged = tests.filter((t) => t.counts.outOfRange >= 2)
    if (flagged.length === 0) {
      const first = tests[0]?.results.map((r) => r.resultId) ?? []
      return { answerable: true, sentences: [{ text: 'No test was outside the lab range more than once.', evidence: first.slice(0, 1) }], showResults: [] }
    }
    const sentences = flagged.map((t) => {
      const ids = t.results.filter((r) => r.status === 'high' || r.status === 'low').map((r) => r.resultId)
      return { text: `${t.testName} was outside the lab range ${t.counts.outOfRange} times.`, evidence: ids }
    })
    // A follow-up shows that the earlier exchange reached the model.
    if (Array.isArray(input.earlier) && input.earlier.length) sentences[0].text = `Following on from your earlier question: ${sentences[0].text}`
    return { answerable: true, sentences, showResults: sentences.flatMap((s) => s.evidence) }
  }
  return null
}