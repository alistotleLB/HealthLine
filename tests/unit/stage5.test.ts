import { mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { createAiService } from '../../src/main/ai'
import { allowedNumbers, numbersAllowed, numbersIn } from '../../src/main/ai/guard'
import { StandInProvider } from '../../src/main/ai/providers'
import { ASK_KIND, REVIEW_KIND } from '../../src/main/ai/stage5'
import { historyReview } from '../../src/main/ai/stage5-service'
import type { AiModelProvider, ModelRequest, ModelResponse } from '../../src/main/ai/types'
import { CATALOGUE } from '../../src/main/db/catalogue'
import { ensureDemoProfile } from '../../src/main/db/demo'
import { Store } from '../../src/main/db/store'
import { buildFindings } from '../../src/main/services/findings'
import { addQuestion, listQuestions, moveQuestion, removeQuestion, updateQuestion } from '../../src/main/services/questions'

const root = join(process.cwd(), '.test-data')
let store: Store
let dir: string

beforeEach(() => {
  mkdirSync(root, { recursive: true })
  dir = mkdtempSync(join(root, 'stage5-'))
  store = Store.open(dir)
  store.seedCatalogue(CATALOGUE)
})

afterEach(() => {
  store.close()
  rmSync(dir, { recursive: true, force: true })
})

/** A provider that answers with fixed JSON, to test what HealthLine keeps from a model's answer. */
class Fixed implements AiModelProvider {
  readonly kind = 'anthropic' as const
  readonly model = 'fixed-test-model'
  last: ModelRequest | null = null
  constructor(private answer: (req: ModelRequest) => unknown) {}
  async status() {
    return { state: 'ready' as const, provider: 'anthropic' as const, model: this.model }
  }
  async generate(req: ModelRequest): Promise<ModelResponse> {
    this.last = req
    return { kind: 'ok', json: this.answer(req), model: this.model }
  }
}

describe('number guard', () => {
  it('reads numbers as written, with decimal commas and thousands', () => {
    expect(numbersIn('Ferritin fell from 126 to 38 ng/mL (5,6 mmol/L; 1,234 cells) on 14 Feb 2025')).toEqual([126, 38, 5.6, 1234, 14, 2025])
  })

  it('allows only numbers found in the input, including date parts and printed text', () => {
    const allowed = allowedNumbers({ value: 2.1, change: -18, when: '2026-05-12', printed: '<0.01', n: 5 })
    expect(numbersAllowed('TSH was 2.10 on 12 May 2026, down by 18, over 5 results.', allowed)).toBe(true)
    expect(numbersAllowed('It was below 0.01.', allowed)).toBe(true)
    expect(numbersAllowed('That is a fall of 38%.', allowed)).toBe(false)
    expect(numbersAllowed('About 2.0 on average.', allowed)).toBe(true) // 2 is always allowed as a count
    expect(numbersAllowed('About 2.2 on average.', allowed)).toBe(false)
  })
})

describe('Review my history', () => {
  it('finds patterns in the demo profile with counts and periods from HealthLine', () => {
    const p = ensureDemoProfile(store)
    const run = buildFindings(store, p.id)
    expect(run.findings.length).toBeGreaterThan(0)
    const fer = run.findings.find((f) => f.testId === 'ferritin' && f.kind === 'sustained_change')
    expect(fer).toBeTruthy()
    expect(fer!.direction).toBe('falling')
    expect(fer!.text).toMatch(/^Ferritin went down from \d+ ng\/mL to \d+ ng\/mL over \d+ results and \d+ months/)
    expect(fer!.points.map((x) => x.resultId)).toEqual(fer!.resultIds)
    for (const f of run.findings) {
      expect(f.n).toBe(f.resultIds.length >= f.n ? f.n : f.resultIds.length)
      expect(f.text.length).toBeGreaterThan(20)
    }
    expect(run.basedOn.results).toBeGreaterThan(0)
  })

  it('the stand-in rewords every finding; the wording is saved with model, date and input, and goes outdated', async () => {
    const p = ensureDemoProfile(store)
    const ai = createAiService(store, { provider: new StandInProvider() })
    const res = await ai.reviewHistory(p.id)
    expect(res.kind).toBe('ok')
    if (res.kind !== 'ok') return
    expect(res.review.ai?.outdated).toBe(false)
    expect(res.review.findings.every((f) => f.aiText === f.text)).toBe(true)
    const saved = store.latestAiOutput(p.id, REVIEW_KIND)!
    expect(JSON.parse(saved.inputJson).findings.length).toBe(res.review.findings.length)
    store.markAiOutdated(p.id)
    expect(historyReview(store, p.id).ai?.outdated).toBe(true)
  })

  it('drops wording with a number the model made up, and keeps HealthLine\'s sentence', async () => {
    const p = ensureDemoProfile(store)
    const keys = buildFindings(store, p.id).findings.map((f) => f.key)
    const provider = new Fixed(() => ({
      items: [
        { key: keys[0], text: 'This changed by 987654 units, a made-up number.' },
        { key: 'not-a-finding', text: 'Invented finding.' },
        ...(keys[1] ? [{ key: keys[1], text: 'Worth asking about.' }] : [])
      ]
    }))
    const ai = createAiService(store, { provider })
    const res = await ai.reviewHistory(p.id)
    if (keys.length < 2) {
      expect(res.kind).toBe('failed')
      return
    }
    expect(res.kind).toBe('ok')
    if (res.kind !== 'ok') return
    const first = res.review.findings.find((f) => f.key === keys[0])!
    expect(first.aiText).toBeNull()
    expect(res.review.findings.find((f) => f.key === keys[1])!.aiText).toBe('Worth asking about.')
    // The model's order goes first.
    expect(res.review.findings[0].key).toBe(keys[1])
  })

  it('the model never sees the person\'s name', async () => {
    const p = ensureDemoProfile(store)
    const provider = new Fixed(() => ({ items: [] }))
    await createAiService(store, { provider }).reviewHistory(p.id)
    expect(provider.last!.user).not.toContain(p.name)
  })
})

describe('Questions for my doctor', () => {
  it('adds, edits, orders and removes questions; editing an AI draft makes it the person\'s', async () => {
    const p = ensureDemoProfile(store)
    let list = addQuestion(store, p.id, '  Should we recheck my LDL?  ', null)
    expect(list).toHaveLength(1)
    expect(list[0].text).toBe('Should we recheck my LDL?')
    expect(list[0].source).toBe('person')

    const keys = buildFindings(store, p.id).findings.slice(0, 2).map((f) => f.key)
    const ai = createAiService(store, { provider: new StandInProvider() })
    const res = await ai.suggestQuestions(p.id, keys)
    expect(res.kind).toBe('ok')
    list = res.questions
    expect(list).toHaveLength(1 + keys.length)
    const draft = list.find((q) => q.source === 'ai')!
    expect(draft.findingKey).toBe(keys[0])

    list = updateQuestion(store, draft.id, draft.text) // unchanged text stays an AI draft
    expect(list.find((q) => q.id === draft.id)!.source).toBe('ai')
    list = updateQuestion(store, draft.id, 'My own words?')
    expect(list.find((q) => q.id === draft.id)!.source).toBe('person')

    list = moveQuestion(store, draft.id, -1)
    expect(list[0].id).toBe(draft.id)
    list = removeQuestion(store, draft.id)
    expect(list.some((q) => q.id === draft.id)).toBe(false)
    expect(listQuestions(store, p.id)).toHaveLength(keys.length)
    expect(() => addQuestion(store, p.id, '   ', null)).toThrow(/Type the question/)
  })

  it('refuses drafts with numbers not in the findings', async () => {
    const p = ensureDemoProfile(store)
    const key = buildFindings(store, p.id).findings[0].key
    const ai = createAiService(store, { provider: new Fixed(() => ({ questions: [{ key, text: 'Is a fall of 12345% normal?' }] })) })
    const res = await ai.suggestQuestions(p.id, [key])
    expect(res.kind).toBe('failed')
    expect(listQuestions(store, p.id)).toHaveLength(0)
  })
})

describe('Ask my records', () => {
  it('answers from confirmed results, cites them, and builds the exact-value table itself', async () => {
    const p = ensureDemoProfile(store)
    const ai = createAiService(store, { provider: new StandInProvider() })
    const res = await ai.ask(p.id, 'Which tests were flagged more than once?')
    expect(res.kind).toBe('ok')
    if (res.kind !== 'ok') return
    const a = res.answer
    expect(a.answerable).toBe(true)
    expect(a.sentences.length).toBeGreaterThan(0)
    expect(a.table.length).toBeGreaterThan(0)
    for (const row of a.table) expect(['high', 'low']).toContain(row.status)
    expect(a.basedOnResults).toBeGreaterThan(0)
    const history = await ai.askHistory(p.id)
    expect(history[0].id).toBe(a.id)
    expect(history[0].question).toBe('Which tests were flagged more than once?')
    expect(store.latestAiOutput(p.id, ASK_KIND)!.model).toBe(new StandInProvider().model)
  })

  it('says plainly when the records cannot answer', async () => {
    const p = ensureDemoProfile(store)
    const ai = createAiService(store, { provider: new StandInProvider() })
    const res = await ai.ask(p.id, 'Which tests have I had since starting my medication?')
    expect(res.kind).toBe('ok')
    if (res.kind !== 'ok') return
    expect(res.answer.answerable).toBe(false)
    expect(res.answer.table).toHaveLength(0)
  })

  it('drops sentences with made-up numbers or ids, and uncited claims when answerable', async () => {
    const p = ensureDemoProfile(store)
    const id = store.confirmedResults(p.id)[0].id
    const ai = createAiService(store, {
      provider: new Fixed(() => ({
        answerable: true,
        sentences: [
          { text: 'Your average was 99999.', evidence: [id] },
          { text: 'This result is in your records.', evidence: ['made-up-id'] },
          { text: 'You are healthy.', evidence: [] },
          { text: 'This test is in your records.', evidence: [id] }
        ],
        showResults: []
      }))
    })
    const res = await ai.ask(p.id, 'Anything?')
    expect(res.kind).toBe('ok')
    if (res.kind !== 'ok') return
    expect(res.answer.sentences.map((s) => s.text)).toEqual(['This test is in your records.'])
    expect(res.answer.table.map((r) => r.resultId)).toEqual([id])
  })

  it('a "can\'t answer" sentence may repeat the question\'s numbers; a cited one may not take numbers from the question', async () => {
    const p = ensureDemoProfile(store)
    const id = store.confirmedResults(p.id)[0].id
    let answer: unknown = {
      answerable: false,
      sentences: [
        { text: 'Your records have no potassium result and no reports from 2015.', evidence: [] },
        { text: 'Your potassium was 4.7 in 2015.', evidence: [] }
      ],
      showResults: []
    }
    const ai = createAiService(store, { provider: new Fixed(() => answer) })
    const res = await ai.ask(p.id, 'What was my potassium in 2015?')
    expect(res.kind).toBe('ok')
    if (res.kind !== 'ok') return
    expect(res.answer.sentences.map((s) => s.text)).toEqual(['Your records have no potassium result and no reports from 2015.'])
    // The person's number is not evidence: "Was it 98765?" must not let "It was 98765" through.
    answer = { answerable: true, sentences: [{ text: 'It was 98765.', evidence: [id] }], showResults: [] }
    expect((await ai.ask(p.id, 'Was it 98765?')).kind).toBe('failed')
  })

  it('carries the last exchanges for a follow-up, but numbers must still come from the records', async () => {
    const p = ensureDemoProfile(store)
    const id = store.confirmedResults(p.id)[0].id
    let answer: unknown = { answerable: true, sentences: [{ text: 'The number 77777 came up.', evidence: [id] }], showResults: [] }
    const provider = new Fixed(() => answer)
    const ai = createAiService(store, { provider })
    // An earlier answer saved by hand with a number that is not in the records.
    const firstId = store.saveAiOutput({
      profileId: p.id,
      kind: ASK_KIND,
      text: JSON.stringify({ question: 'First?', sentences: [{ text: 'It was 77777.', resultIds: [id] }], table: [], answerable: true, basedOnResults: 1 }),
      model: 'm',
      input: null,
      evidence: [],
      createdAt: new Date().toISOString()
    })
    const res = await ai.ask(p.id, 'And the one after?', [firstId, 'not-an-answer'])
    const sent = provider.last!.input as { earlier?: { question: string; answer: string }[] }
    expect(sent.earlier).toEqual([{ question: 'First?', answer: 'It was 77777.' }])
    // The number only in the earlier answer is refused, so nothing checkable is left.
    expect(res.kind).toBe('failed')
    answer = { answerable: true, sentences: [{ text: 'This test is in your records.', evidence: [id] }], showResults: [] }
    expect((await ai.ask(p.id, 'And again?', [firstId])).kind).toBe('ok')
    // Without earlier ids there is no "earlier" in the input.
    await ai.ask(p.id, 'Fresh question')
    expect((provider.last!.input as { earlier?: unknown }).earlier).toBeUndefined()
  })

  it('refuses an empty or over-long question before calling the model', async () => {
    const p = ensureDemoProfile(store)
    const provider = new Fixed(() => ({}))
    const ai = createAiService(store, { provider })
    await expect(ai.ask(p.id, '   ')).rejects.toThrow(/Type a question/)
    await expect(ai.ask(p.id, 'x'.repeat(501))).rejects.toThrow(/under 500/)
    expect(provider.last).toBeNull()
  })
})
