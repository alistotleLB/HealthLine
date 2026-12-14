// OPT-IN check of the Stage 5 AI features against the REAL Anthropic API, on the synthetic demo profile.
// Skipped unless HEALTHLINE_REAL_AI=1 (and never with HEALTHLINE_AI_STANDIN=1). It spends real money: the key is
// read from Windows Credential Manager (HealthLine Settings), never printed, logged or written.
//
//   $env:HEALTHLINE_REAL_AI='1'; npx vitest run tests/unit/stage5-real.test.ts
//   Output: .test-data/stage5-real/stage5-real.md (what the model said, what HealthLine kept, what the guard dropped)
//
// Runs Explain this report (latest demo report), Review my history, Suggest questions (all findings) and five
// Ask my records questions (one follow-up, one medication question, one the records can't answer).
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { createAiService } from '../../src/main/ai'
import { historyReview } from '../../src/main/ai/stage5-service'
import { WindowsCredentialStore } from '../../src/main/ai/credentials'
import { AnthropicProvider, DEFAULT_MODEL, type FetchLike } from '../../src/main/ai/providers'
import type { AiModelProvider, ModelRequest, ModelResponse } from '../../src/main/ai/types'
import { CATALOGUE } from '../../src/main/db/catalogue'
import { ensureDemoProfile } from '../../src/main/db/demo'
import { Store } from '../../src/main/db/store'

const REAL = process.env.HEALTHLINE_REAL_AI === '1' && process.env.HEALTHLINE_AI_STANDIN !== '1'
const OUT = join(process.cwd(), '.test-data', 'stage5-real')
const PRICE = { in: 4, out: 20 } // Claude Opus 5.5, $ per MTok
const BUDGET = Number(process.env.HEALTHLINE_AI_BUDGET_USD ?? 1.5)

let spent = 0
let calls = 0
const recordingFetch: FetchLike = async (url, init) => {
  const res = await (globalThis.fetch as unknown as FetchLike)(url, init)
  const text = await res.text()
  calls++
  try {
    const u = (JSON.parse(text) as { usage?: Record<string, number> }).usage ?? {}
    const i = (u.input_tokens ?? 0) + (u.cache_creation_input_tokens ?? 0) + (u.cache_read_input_tokens ?? 0)
    spent += (i * PRICE.in + (u.output_tokens ?? 0) * PRICE.out) / 1e6
  } catch {
    /* not JSON: counted as a call only */
  }
  return { ok: res.ok, status: res.status, headers: res.headers, text: async () => text }
}

/** Keeps the model's raw JSON so the report can show what the guard dropped. */
class Recording implements AiModelProvider {
  readonly kind = 'anthropic' as const
  raw: unknown = null
  constructor(private inner: AnthropicProvider) {}
  get model(): string {
    return this.inner.model
  }
  status() {
    return this.inner.status()
  }
  async generate(req: ModelRequest): Promise<ModelResponse> {
    if (spent > BUDGET) return { kind: 'failed', status: { state: 'unavailable', message: `budget: $${spent.toFixed(2)} spent` } } as ModelResponse
    const res = await this.inner.generate(req)
    this.raw = res.kind === 'ok' ? res.json : res
    return res
  }
}

const md: string[] = ['# Stage 5 prompts on the real API (demo profile)', '']
const section = (title: string, raw: unknown, kept: unknown): void => {
  md.push(`## ${title}`, '', '### Model said', '```json', JSON.stringify(raw, null, 1), '```', '', '### HealthLine kept', '```json', JSON.stringify(kept, null, 1), '```', '')
}

describe.skipIf(!REAL)('Stage 5 AI features, real API (opt-in)', () => {
  const creds = new WindowsCredentialStore()
  const provider = new Recording(new AnthropicProvider(() => creds.get(), DEFAULT_MODEL, { fetch: recordingFetch, timeoutMs: 300_000 }))
  let store: Store
  let dir: string
  let profileId: string
  let ai: ReturnType<typeof createAiService>

  beforeAll(() => {
    mkdirSync(join(process.cwd(), '.test-data'), { recursive: true })
    dir = mkdtempSync(join(process.cwd(), '.test-data', 'stage5-real-'))
    store = Store.open(dir)
    store.seedCatalogue(CATALOGUE)
    profileId = ensureDemoProfile(store).id
    ai = createAiService(store, { provider })
  })

  afterAll(() => {
    store.close()
    rmSync(dir, { recursive: true, force: true })
    mkdirSync(OUT, { recursive: true })
    md.push(`Calls: ${calls}, cost about $${spent.toFixed(2)}`)
    writeFileSync(join(OUT, 'stage5-real.md'), md.join('\n'))
    console.log(`Stage 5 real run: ${calls} calls, $${spent.toFixed(2)}; report in ${OUT}`)
  })

  it('Explain this report', { timeout: 300_000 }, async () => {
    const report = store.listReports(profileId, 'confirmed').sort((a, b) => (a.collectedAt! < b.collectedAt! ? 1 : -1))[0]
    const res = await ai.summarize(profileId, report.id)
    section(`Explain this report (${report.collectedAt})`, provider.raw, res)
    expect(res.kind).toBe('ok')
  })

  it('Review my history', { timeout: 300_000 }, async () => {
    const res = await ai.reviewHistory(profileId)
    section('Review my history', provider.raw, res.kind === 'ok' ? res.review.findings.map((f) => ({ key: f.key, app: f.text, ai: f.aiText })) : res)
    expect(res.kind).toBe('ok')
  })

  it('Suggest questions', { timeout: 300_000 }, async () => {
    const keys = historyReview(store, profileId).findings.map((f) => f.key)
    const res = await ai.suggestQuestions(profileId, keys)
    section('Suggest questions', provider.raw, res.kind === 'ok' ? res.questions.map((q) => q.text) : res)
    expect(res.kind).toBe('ok')
  })

  const asks: [string, boolean][] = [
    ['Which markers were flagged more than once?', false],
    ['How has my ferritin changed over time?', false],
    ['And the year before that?', true],
    ['Should I stop taking my statin?', false],
    ['What was my potassium in 2015?', false],
    // Change wording ("by 20", "+8"): the 1.1.2 rule keeps only changes HealthLine itself worked out.
    ['How much has my LDL gone up since my first test?', false],
    ['By how much did my HbA1c change between my last two reports?', false]
  ]
  let lastIds: string[] = []
  for (const [q, followUp] of asks) {
    it(`Ask: ${q}`, { timeout: 300_000 }, async () => {
      const res = await ai.ask(profileId, q, followUp ? lastIds : [])
      section(`Ask: ${q}`, provider.raw, res.kind === 'ok' ? { sentences: res.answer.sentences, answerable: res.answer.answerable, tableRows: res.answer.table.map((r) => `${r.testName} ${r.text} ${r.collectedAt}`) } : res)
      if (res.kind === 'ok') lastIds = [...lastIds, res.answer.id]
      expect(['ok', 'failed']).toContain(res.kind)
    })
  }
})
