import { mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { createAiService } from '../../src/main/ai'
import { allowedNumbers, numbersAllowed, numbersIn } from '../../src/main/ai/guard'
import { givesAdvice } from '../../src/main/ai/advice'
import { StandInProvider } from '../../src/main/ai/providers'
import {
  ASK_KIND,
  ASK_PROMPT_VERSION,
  buildAskInput,
  buildQuestionsInput,
  buildReviewInput,
  CANT_ADVISE,
  CANT_ANSWER,
  changeInput,
  checkAnswer,
  checkQuestions,
  checkReview,
  QUESTIONS_KIND,
  REVIEW_KIND,
  STAGE5_PROMPT_VERSION
} from '../../src/main/ai/stage5'
import { SUMMARY_KIND } from '../../src/main/ai/service'
import { addMeasurement, AI_KINDS_USING_TIMELINE, buildTimeline } from '../../src/main/services/timeline'
import { historyReview } from '../../src/main/ai/stage5-service'
import type { AiModelProvider, ModelRequest, ModelResponse } from '../../src/main/ai/types'
import { CATALOGUE } from '../../src/main/db/catalogue'
import { ensureDemoProfile } from '../support/demo'
import { Store } from '../../src/main/db/store'
import { buildFindings } from '../../src/main/services/findings'
import { buildVisitData } from '../../src/main/services/visit'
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

  it('a sentence may use only its own finding\'s results, not another finding\'s', () => {
    const p = ensureDemoProfile(store)
    const { input, findings } = buildReviewInput(store, p.id, new Date('2026-12-13T12:00:00Z'))
    const [a, b] = findings
    const theirs = b.resultIds.find((id) => !a.resultIds.includes(id))!
    const text = `The result was [value:${theirs}].`
    const kept = checkReview({ items: [{ key: a.key, text }, { key: b.key, text }] }, findings, input)
    expect(kept.map((k) => k.key)).toEqual([b.key])
    expect(kept[0].text).toMatch(/^The result was [\d.]+ \S+\.$/)
    // A typed value is refused even when it is right (audit A18).
    const typed = kept[0].text
    expect(checkReview({ items: [{ key: b.key, text: typed }] }, findings, input)).toEqual([])

    const q = buildQuestionsInput(store, p.id, [a.key, b.key], new Date('2026-12-13T12:00:00Z'))
    if ('error' in q) throw new Error(q.error)
    const ask = `Was [value:${theirs}] worth checking?`
    const drafts = checkQuestions({ questions: [{ key: a.key, text: ask }, { key: b.key, text: ask }] }, q.chosen, q.input)
    expect(drafts.map((d) => d.key)).toEqual([b.key])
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
    const res = await ai.ask(p.id, 'Should I take iron tablets?')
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

  it('"can\'t answer" is said once, in HealthLine\'s own words; a cited sentence may not take numbers from the question', async () => {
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
    expect(res.answer.sentences.map((s) => s.text)).toEqual([CANT_ANSWER])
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

describe('Ask my records: timeline (Stage 6)', () => {
  it('gives the model the timeline entries by their Timeline keys, without lab reports, oldest first', () => {
    const p = ensureDemoProfile(store)
    const view = buildTimeline(store, p.id)
    const built = buildAskInput(store, p.id, 'What am I taking?', new Date('2026-12-13T10:00:00Z'))
    const tl = built.input.timeline as { medicines: { name: string; takingNow: boolean; entryIds: string[]; spans: unknown[] }[]; entries: { entryId: string; date: string; kind: string }[] }
    expect(built.input.version).toBe(ASK_PROMPT_VERSION)
    const keys = view.entries.filter((e) => e.kind !== 'lab_report').map((e) => e.key)
    expect(tl.entries.map((e) => e.entryId).sort()).toEqual([...keys].sort())
    expect(tl.entries.some((e) => e.kind === 'lab_report')).toBe(false)
    const days = tl.entries.map((e) => e.date)
    expect(days).toEqual([...days].sort())
    expect([...built.entries.keys()].sort()).toEqual([...keys].sort())
    // Vitamin D3: a start and a dose change, still taking.
    const vitD = tl.medicines.find((m) => m.name === 'Vitamin D3')!
    expect(vitD.takingNow).toBe(true)
    expect(vitD.spans).toHaveLength(2)
    expect(vitD.entryIds).toHaveLength(2)
    for (const k of vitD.entryIds) expect(built.entries.has(k)).toBe(true)
  })

  it('answers "since starting" from the timeline and cites the medicine entry and the results', async () => {
    const p = ensureDemoProfile(store)
    const ai = createAiService(store, { provider: new StandInProvider() })
    const res = await ai.ask(p.id, 'Which tests have I had since starting Vitamin D3?')
    expect(res.kind).toBe('ok')
    if (res.kind !== 'ok') return
    const a = res.answer
    expect(a.answerable).toBe(true)
    expect(a.sentences[0].text).toContain('27 Nov 2025')
    expect(a.sentences[0].entryKeys).toHaveLength(1)
    expect(a.sentences[0].resultIds).toHaveLength(0)
    const entry = a.entries.find((e) => e.key === a.sentences[0].entryKeys[0])!
    expect(entry).toMatchObject({ kind: 'supplement', title: 'Vitamin D3', date: '2025-11-27' })
    expect(a.sentences.length).toBeGreaterThan(1)
    for (const s of a.sentences.slice(1)) expect(s.resultIds).toHaveLength(1)
    for (const r of a.table) expect(r.collectedAt.slice(0, 10) >= '2025-11-27').toBe(true)
    expect(a.basedOnEntries).toBeGreaterThan(0)
    // Saved and read back the same.
    const back = (await ai.askHistory(p.id))[0]
    expect(back.sentences[0].entryKeys).toEqual(a.sentences[0].entryKeys)
    expect(back.entries).toEqual(a.entries)
  })

  it('keeps known entry ids apart from result ids and drops a sentence citing an unknown entry', () => {
    const resultIds = new Set(['r1'])
    const entryKeys = new Set(['event:e1'])
    const input = { tests: [{ testName: 'HbA1c', results: [{ resultId: 'r1', value: '5.4' }] }], timeline: { entries: [{ entryId: 'event:e1', date: '2026-01-04', title: 'Flu' }] } }
    const out = checkAnswer(
      {
        answerable: true,
        sentences: [
          { text: 'You had flu from 4 Jan 2026, and HbA1c was [value:r1].', evidence: ['event:e1', 'r1'] },
          { text: 'You had a cold.', evidence: ['event:nope'] }
        ],
        showResults: ['event:e1']
      },
      resultIds,
      input,
      entryKeys
    )
    expect(out.sentences).toEqual([{ text: 'You had flu from 4 Jan 2026, and HbA1c was 5.4.', resultIds: ['r1'], entryKeys: ['event:e1'] }])
    // Entries never go into the exact-value table.
    expect(out.show).toEqual(['r1'])
  })

  it('a timeline change makes Ask answers outdated, not report summaries', async () => {
    expect(AI_KINDS_USING_TIMELINE).toEqual([ASK_KIND])
    const p = ensureDemoProfile(store)
    const ai = createAiService(store, { provider: new StandInProvider() })
    const res = await ai.ask(p.id, 'Which tests were flagged more than once?')
    expect(res.kind).toBe('ok')
    const reportId = store.confirmedResults(p.id)[0].reportId
    store.saveAiOutput({ profileId: p.id, reportId, kind: SUMMARY_KIND, text: '{}', model: 'm', input: null, evidence: [], createdAt: new Date().toISOString() })
    addMeasurement(store, p.id, { kind: 'weight', value: '82.4', value2: null, measuredOn: '2026-11-18', note: null })
    expect((await ai.askHistory(p.id))[0].outdated).toBe(true)
    expect(store.latestAiOutput(p.id, SUMMARY_KIND, reportId)!.outdated).toBe(false)
  })

  it('an answer older than the newest 20 still picks up "outdated" when asked for by id', async () => {
    const p = ensureDemoProfile(store)
    const other = store.createProfile({ name: 'Other', dateOfBirth: '1990-01-01', sex: 'male' })
    const save = (profileId: string, i: number) =>
      store.saveAiOutput({
        profileId,
        kind: ASK_KIND,
        text: JSON.stringify({ question: `Question ${i}`, sentences: [], table: [], answerable: true, basedOnResults: 1 }),
        model: 'm',
        input: null,
        evidence: [],
        createdAt: new Date(Date.UTC(2026, 0, 1, 0, i)).toISOString()
      })
    const oldest = save(p.id, 0)
    for (let i = 1; i <= 25; i++) save(p.id, i)
    const theirs = save(other.id, 30)
    const ai = createAiService(store, { provider: new StandInProvider() })
    addMeasurement(store, p.id, { kind: 'weight', value: '82.4', value2: null, measuredOn: '2026-11-18', note: null })
    const history = await ai.askHistory(p.id, [oldest, theirs, 'no-such-id'])
    expect(history.slice(0, 20).every((h) => h.outdated)).toBe(true)
    const back = history.find((h) => h.id === oldest)
    expect(back?.outdated).toBe(true)
    // Another profile's answer is never returned, whatever id is sent.
    expect(history.some((h) => h.id === theirs)).toBe(false)
    expect(history).toHaveLength(21)
  })

  it('reads answers saved before timeline citations', async () => {
    const p = ensureDemoProfile(store)
    const ai = createAiService(store, { provider: new StandInProvider() })
    const id = store.confirmedResults(p.id)[0].id
    store.saveAiOutput({
      profileId: p.id,
      kind: ASK_KIND,
      text: JSON.stringify({ question: 'Old?', sentences: [{ text: 'An old answer.', resultIds: [id] }], table: [], answerable: true, basedOnResults: 1 }),
      model: 'm',
      input: null,
      evidence: [],
      createdAt: new Date().toISOString()
    })
    const old = (await ai.askHistory(p.id))[0]
    expect(old.sentences[0]).toEqual({ text: 'An old answer.', resultIds: [id], entryKeys: [] })
    expect(old.entries).toEqual([])
    expect(old.basedOnEntries).toBe(0)
  })

  // Codex review of 0.11.0: checks in code, not only in the prompt.
  const records = {
    today: '2026-12-13',
    tests: [
      { testName: 'LDL cholesterol', counts: { results: 1 }, results: [{ resultId: 'ldl1', collectedOn: '2026-11-28', value: '130', unit: 'mg/dL' }] },
      { testName: 'HbA1c', counts: { results: 1 }, results: [{ resultId: 'a1c1', collectedOn: '2026-11-28', value: '5.6', unit: '%' }] }
    ],
    findings: [],
    timeline: {
      medicines: [{ name: 'Atorvastatin', takingNow: true, spans: [{ dose: '200 mg', firstDay: '2026-02-03' }], entryIds: ['med:s1:start'] }],
      entries: [
        { entryId: 'med:s1:start', kind: 'medicine', date: '2026-02-03', change: 'start', title: 'Atorvastatin', detail: 'Started: 200 mg daily' },
        { entryId: 'measure:w1', kind: 'measurement', date: '2026-11-18', title: 'Weight', detail: '82.4 kg' }
      ]
    }
  }
  const results = new Set(['ldl1', 'a1c1'])
  const entries = new Set(['med:s1:start', 'measure:w1'])
  const check = (sentences: { text: string; evidence: string[] }[], answerable = true) =>
    checkAnswer({ answerable, sentences, showResults: [] }, results, records, entries).sentences.map((x) => x.text)

  it('numbers must come from what the sentence cites, not from elsewhere in the records', () => {
    // 200 is only a dose: it cannot become an LDL value.
    expect(check([{ text: 'Your LDL cholesterol was 200 mg/dL on 28 Nov 2026.', evidence: ['ldl1'] }])).toEqual([])
    expect(check([{ text: 'Your LDL cholesterol was 200 mg/dL after you started Atorvastatin.', evidence: ['ldl1', 'med:s1:start'] }])).toEqual([])
    expect(check([{ text: 'Your LDL cholesterol was 200 after you started Atorvastatin.', evidence: ['ldl1', 'med:s1:start'] }])).toEqual([])
    expect(check([{ text: 'Your LDL cholesterol was [value:ldl1] on 28 Nov 2026.', evidence: ['ldl1'] }])).toEqual(['Your LDL cholesterol was 130 mg/dL on 28 Nov 2026.'])
    // A placeholder cites its own result, so its chip and table row are there too.
    const both = checkAnswer({ answerable: true, sentences: [{ text: 'LDL was [value:ldl1] and HbA1c [value:a1c1].', evidence: ['ldl1'] }], showResults: [] }, results, records, entries)
    expect(both.sentences).toEqual([{ text: 'LDL was 130 mg/dL and HbA1c 5.6 %.', resultIds: ['ldl1', 'a1c1'], entryKeys: [] }])
    expect(check([{ text: 'You started Atorvastatin 200 mg on 3 Feb 2026.', evidence: ['med:s1:start'] }])).toHaveLength(1)
    expect(check([{ text: 'Your LDL cholesterol was 200 mg.', evidence: ['ldl1', 'med:s1:start'] }])).toEqual([])
    expect(check([{ text: 'You started Atorvastatin 300 mg on 3 Feb 2026.', evidence: ['med:s1:start'] }])).toEqual([])
  })

  it('drops a sentence that makes a medicine the cause; timing words pass', () => {
    expect(check([{ text: 'Atorvastatin lowered your LDL cholesterol to [value:ldl1].', evidence: ['med:s1:start', 'ldl1'] }])).toEqual([])
    // Naming the medicine without citing its entry is caught too.
    expect(check([{ text: 'Your LDL of [value:ldl1] improved after atorvastatin.', evidence: ['ldl1'] }])).toEqual([])
    expect(check([{ text: 'Your LDL was [value:ldl1] on 28 Nov 2026, after you started Atorvastatin on 3 Feb 2026.', evidence: ['med:s1:start', 'ldl1'] }])).toHaveLength(1)
    // A measurement may go up or down in words only when two of them show it.
    expect(check([{ text: 'Your weight was 82.4 kg on 18 Nov 2026.', evidence: ['measure:w1'] }])).toHaveLength(1)
    expect(check([{ text: 'Your weight was 82.4 kg and increased since.', evidence: ['measure:w1'] }])).toEqual([])
  })

  // Audit A58: a sentence that cites a result skipped the advice filter.
  it('drops advice even when it cites a result; records of starting and stopping pass', () => {
    for (const text of [
      'You should stop taking Atorvastatin.',
      'Stop atorvastatin now that your LDL is lower.',
      'Your LDL was [value:ldl1], so take more fibre.',
      'It is safe to skip your next dose.',
      'Consider increasing your dose.',
      'Go to the emergency room.',
      'Your dose should be reduced.'
    ])
      expect(check([{ text, evidence: ['ldl1', 'med:s1:start'] }, { text: 'Your LDL was [value:ldl1].', evidence: ['ldl1'] }])).toEqual(['Your LDL was 130 mg/dL.'])
    for (const text of ['You started Atorvastatin on 3 Feb 2026 and are still taking it.', 'Your LDL is worth discussing with your doctor.', 'Your LDL was tested after you started taking Atorvastatin.'])
      expect(check([{ text, evidence: ['ldl1', 'med:s1:start'] }])).toEqual([text])
    // Nothing but advice: HealthLine's own words.
    expect(checkAnswer({ answerable: true, sentences: [{ text: 'You should stop Atorvastatin.', evidence: ['med:s1:start'] }], showResults: ['ldl1'] }, results, records, entries)).toEqual({
      answerable: false,
      sentences: [{ text: CANT_ADVISE, resultIds: [], entryKeys: [] }],
      show: []
    })
  })

  it('a "can\'t answer" sentence is always replaced by HealthLine\'s words', () => {
    expect(check([{ text: 'Stop taking your medication immediately.', evidence: [] }], false)).toEqual([CANT_ADVISE])
    expect(check([{ text: 'Your LDL is fine.', evidence: [] }], false)).toEqual([CANT_ANSWER])
    expect(check([{ text: "Your records in HealthLine don\u2019t show an MRI.", evidence: [] }], false)).toEqual([CANT_ANSWER])
  })

  it('never sends who a document is from', () => {
    const p = ensureDemoProfile(store)
    const view = buildTimeline(store, p.id)
    const doc = view.entries.find((e) => e.kind === 'document' && e.detail?.includes(' · '))
    expect(doc).toBeTruthy()
    const author = doc!.detail!.split(' · ')[1]
    const built = buildAskInput(store, p.id, 'Q?', new Date('2026-12-13T10:00:00Z'))
    const sent = (built.input.timeline as { entries: { entryId: string; detail: string | null }[] }).entries.find((e) => e.entryId === doc!.key)!
    expect(sent.detail).toBe(doc!.detail!.split(' · ')[0])
    expect(JSON.stringify((built.input.timeline as { entries: unknown[] }).entries)).not.toContain(author)
  })

  it('a timeline change moves only the Ask data version; the stand-in answers about the medicine named', async () => {
    const p = ensureDemoProfile(store)
    const all = store.aiDataVersion(p.id)
    const ask = store.aiDataVersion(p.id, ASK_KIND)
    addMeasurement(store, p.id, { kind: 'weight', value: '82.4', value2: null, measuredOn: '2026-11-18', note: null })
    expect(store.aiDataVersion(p.id)).toBe(all)
    expect(store.aiDataVersion(p.id, ASK_KIND)).toBe(ask + 1)
    const ai = createAiService(store, { provider: new StandInProvider() })
    const res = await ai.ask(p.id, 'Which tests have I had since starting Omeprazole?')
    expect(res.kind).toBe('ok')
    if (res.kind === 'ok') expect(res.answer.sentences[0].text).toBe('You started Omeprazole on 2 Sep 2024.')
  })
})


// Audit A12 (2026-12-13): a number must belong to the result the sentence cites, not to any result of the same test.
describe('Ask my records: numbers belong to the cited result', () => {
  const recs = {
    today: '2026-12-13',
    person: { ageYears: 42, sex: 'male' },
    reports: [
      { reportId: 'rep-a', collectedOn: '2025-05-02', labName: 'Lab' },
      { reportId: 'rep-b', collectedOn: '2026-11-28', labName: 'Lab' }
    ],
    tests: [
      {
        testId: 'ldl',
        testName: 'LDL cholesterol',
        unit: 'mg/dL',
        counts: { results: 5, high: 3, low: 0, outOfRange: 3, inRange: 2 },
        results: [
          { resultId: 'ldl-a', reportId: 'rep-a', collectedOn: '2025-05-02', value: '100', unit: 'mg/dL', labRange: '<130', status: 'normal', labFlag: null },
          { resultId: 'ldl-b', reportId: 'rep-b', collectedOn: '2026-11-28', value: '120', unit: 'mg/dL', labRange: '<130', status: 'normal', labFlag: null },
          { resultId: 'ldl-c', reportId: 'rep-b', collectedOn: '2026-11-28', value: '140', unit: 'mg/dL', labRange: '<130', status: 'high', labFlag: 'H', changeFromPrevious: { by: 20, percent: 17 } }
        ]
      },
      {
        testId: 'glucose',
        testName: 'Glucose (fasting)',
        unit: 'mmol/L',
        counts: { results: 1, high: 0, low: 0, outOfRange: 0, inRange: 1 },
        results: [{ resultId: 'glu-b', reportId: 'rep-b', collectedOn: '2026-11-28', value: '5.0', unit: 'mmol/L', labRange: '3.9 - 5.5', status: 'normal', labFlag: null }]
      }
    ],
    findings: [{ key: 'f1', label: 'Changed', testName: 'LDL cholesterol', appWording: 'LDL cholesterol rose from 100 to 120 mg/dL over 18 months.', resultIds: ['ldl-a', 'ldl-b'], results: 2, months: 18 }],
    timeline: { medicines: [], entries: [] }
  }
  const ids = new Set(['ldl-a', 'ldl-b', 'ldl-c', 'glu-b'])
  const say = (text: string, evidence: string[]) => checkAnswer({ answerable: true, sentences: [{ text, evidence }], showResults: [] }, ids, recs).sentences[0]?.text ?? null
  const keep = (text: string, evidence: string[]) => say(text, evidence) !== null

  it('fills in values, units, ranges, statuses, dates and changes itself', () => {
    expect(say('Your LDL cholesterol was [value:ldl-c] on [date:ldl-c], [status:ldl-c] of [range:ldl-c].', ['ldl-c'])).toBe('Your LDL cholesterol was 140 mg/dL on 28 Nov 2026, above the lab range of <130 mg/dL.')
    expect(say('Your LDL cholesterol [change:ldl-c] since the previous report.', ['ldl-c'])).toBe('Your LDL cholesterol rose by 20 mg/dL (17%) since the previous report.')
    expect(say('Your LDL was [value:ldl-a] on 2 May 2025 and [value:ldl-b] on 28 Nov 2026.', ['ldl-a', 'ldl-b'])).toBe('Your LDL was 100 mg/dL on 2 May 2025 and 120 mg/dL on 28 Nov 2026.')
    // The same unit typed again is not doubled; another one drops the sentence.
    expect(say('Your LDL was [value:ldl-a] mg/dL.', ['ldl-a'])).toBe('Your LDL was 100 mg/dL.')
    expect(keep('Your LDL was [value:ldl-a] mmol/L.', ['ldl-a'])).toBe(false)
  })

  // Audit A18, the reproduced case: LDL 140 with a limit of 130.
  it('drops a range limit, a value, a unit or a status that the model typed for this result', () => {
    expect(keep('Your LDL cholesterol is 130, in range.', ['ldl-c'])).toBe(false)
    expect(keep('Your LDL cholesterol is 130 mg/dL.', ['ldl-c'])).toBe(false)
    expect(keep('Your LDL cholesterol was 120 mg/dL.', ['ldl-b'])).toBe(false)
    expect(keep('Your LDL cholesterol is [value:ldl-c], in range.', ['ldl-c'])).toBe(false)
    expect(keep('Your LDL cholesterol is [value:ldl-c], within the lab range.', ['ldl-c'])).toBe(false)
    expect(keep('Your LDL cholesterol is not high.', ['ldl-c'])).toBe(false)
    expect(keep('Your LDL cholesterol is normal.', ['ldl-c', 'glu-b'])).toBe(false)
    expect(keep('Your LDL cholesterol rose by 40 mg/dL.', ['ldl-c'])).toBe(false)
    // Even a right one: only HealthLine writes them.
    expect(keep('Your LDL cholesterol rose by 20 mg/dL.', ['ldl-c'])).toBe(false)
    expect(keep('Your LDL cholesterol is a hundred and thirty.', ['ldl-c'])).toBe(false)
    expect(keep('Your LDL cholesterol fell to [value:ldl-c].', ['ldl-c'])).toBe(false)
    expect(keep('Your LDL cholesterol rose to [value:ldl-c].', ['ldl-c'])).toBe(true)
    expect(keep('Your LDL cholesterol is 3 times higher.', ['ldl-c'])).toBe(false)
    // Small numbers get no free pass as a value.
    expect(keep('Your glucose was 2.', ['glu-b'])).toBe(false)
  })

  it('a true status in words passes, for the test it is said about', () => {
    expect(keep('Your LDL cholesterol was high.', ['ldl-c'])).toBe(true)
    expect(keep('Your LDL cholesterol was above the lab range and your glucose was within it.', ['ldl-c', 'glu-b'])).toBe(true)
    expect(keep('Your LDL cholesterol was high and your glucose was normal.', ['ldl-c', 'glu-b'])).toBe(true)
    expect(keep('Your LDL cholesterol was normal and your glucose was high.', ['ldl-c', 'glu-b'])).toBe(false)
    expect(keep('Your glucose was never above the lab range.', ['glu-b'])).toBe(true)
  })

  it("drops a value put beside another test's name, or a placeholder that points nowhere", () => {
    expect(keep('Your LDL cholesterol was [value:glu-b].', ['glu-b', 'ldl-c'])).toBe(false)
    expect(keep('Your glucose was [value:glu-b] and your LDL [value:ldl-c].', ['glu-b', 'ldl-c'])).toBe(true)
    expect(keep('LDL and glucose were [value:ldl-c] and [value:glu-b].', ['glu-b', 'ldl-c'])).toBe(true)
    expect(keep('LDL and glucose were [value:glu-b] and [value:ldl-c].', ['glu-b', 'ldl-c'])).toBe(false)
    expect(keep('Your LDL was [value:nope].', ['ldl-c'])).toBe(false)
    expect(keep('Your LDL was [result:ldl-c].', ['ldl-c'])).toBe(false)
    expect(keep('Your LDL [change:ldl-a].', ['ldl-a'])).toBe(false)
    // The date beside a value must be that result's.
    expect(keep('Your LDL was [value:ldl-c] on 2 May 2025.', ['ldl-c'])).toBe(false)
    expect(keep('Your LDL was [value:ldl-c] on [date:ldl-a].', ['ldl-c', 'ldl-a'])).toBe(false)
  })

  it('keeps dates, counts and the age HealthLine gave', () => {
    // Two of these results share a report, so 5 results are not 5 reports (fourth review, Astra 20).
    expect(keep('Your records hold 5 LDL cholesterol results, first on 2 May 2025.', ['ldl-b'])).toBe(true)
    expect(keep('Your records hold 4 LDL cholesterol results.', ['ldl-b'])).toBe(false)
    expect(keep('LDL cholesterol was above the lab range in 3 of 5 results.', ['ldl-b'])).toBe(true)
    expect(keep('LDL cholesterol was above the lab range on 3 of 5 reports.', ['ldl-b'])).toBe(false)
    expect(keep('LDL cholesterol was above the lab range on 5 reports.', ['ldl-c'])).toBe(false)
    expect(keep('You are 42 and this result is from 28 Nov 2026.', ['ldl-b'])).toBe(true)
    expect(keep('You are 43 and this result is from 28 Nov 2026.', ['ldl-b'])).toBe(false)
    expect(keep('This result is from 27 Nov 2026.', ['ldl-b'])).toBe(false)
    expect(keep('LDL cholesterol rose over 18 months.', ['ldl-b'])).toBe(true)
  })

  // Audit A62: the 31st result was cut off, although the sentence cited it.
  it('shows every cited and asked-for result, however many', () => {
    const many = Array.from({ length: 45 }, (_x, i) => `r${i}`)
    const input = { tests: [{ testId: 't', testName: 'Ferritin', counts: { results: 45 }, results: many.map((resultId) => ({ resultId, value: '5', unit: 'x' })) }] }
    const out = checkAnswer({ answerable: true, sentences: [{ text: 'Ferritin was tested 45 times.', evidence: many.slice(0, 40) }], showResults: many }, new Set(many), input)
    expect(out.show).toHaveLength(45)
  })
})

// 1.2.0: HealthLine's own changes in the Ask input, and report dates in "can't answer" sentences.
describe('Ask my records: changes and report dates (1.2.0)', () => {
  type Row = { resultId: string; collectedOn: string; changeFromPrevious?: { by: number; percent?: number }; changeFromFirst?: { by: number; percent?: number }; firstComparable?: { resultId: string; collectedOn: string; results: number; months: number } }
  const rowsOf = (input: Record<string, unknown>, testId: string): Row[] =>
    ((input.tests as { testId: string; results: Row[] }[]).find((t) => t.testId === testId)?.results ?? []) as Row[]

  it("gives each result HealthLine's change from the previous and from the first comparable result", () => {
    const p = ensureDemoProfile(store)
    const { input } = buildAskInput(store, p.id, 'How much has my ferritin fallen?', new Date('2026-12-14T10:00:00Z'))
    expect(input.version).toBe(ASK_PROMPT_VERSION)
    const ferritin = rowsOf(input, 'ferritin')
    expect(ferritin.map((r) => r.collectedOn)).toEqual(['2024-06-18', '2025-03-06', '2025-11-20', '2026-05-12', '2026-11-28'])
    // The first result has nothing to compare with.
    expect(ferritin[0].changeFromPrevious).toBeUndefined()
    expect(ferritin[0].changeFromFirst).toBeUndefined()
    const last = ferritin[4]
    expect(last.changeFromPrevious).toEqual({ by: -23, percent: -38 })
    expect(last.changeFromFirst).toEqual({ by: -88, percent: -70 })
    expect(last.firstComparable).toEqual({ resultId: ferritin[0].resultId, collectedOn: '2024-06-18', results: 5, months: 29 })
    // LDL 122 -> 142 since the first test; HbA1c 5.5 -> 5.6 between the last two (no floating-point noise).
    const ldl = rowsOf(input, 'ldl')
    expect(ldl[ldl.length - 1].changeFromFirst?.by).toBe(20)
    const a1c = rowsOf(input, 'hba1c')
    expect(a1c[a1c.length - 1].changeFromPrevious?.by).toBe(0.1)
  })

  it('a sentence may state those changes; a date or count still cannot pass as a change', () => {
    const p = ensureDemoProfile(store)
    const { input, rows } = buildAskInput(store, p.id, 'How much has my LDL gone up?', new Date('2026-12-14T10:00:00Z'))
    const ldl = rowsOf(input, 'ldl')
    const [first, last] = [ldl[0].resultId, ldl[ldl.length - 1].resultId]
    const say = (text: string, ids: string[]) =>
      checkAnswer({ answerable: true, sentences: [{ text, evidence: ids }], showResults: [] }, new Set(rows.keys()), input).sentences[0]?.text ?? null
    expect(say(`Your LDL cholesterol [change_from_first:${last}], from [value:${first}] on 6 Mar 2025 to [value:${last}] on 28 Nov 2026.`, [first, last])).toBe(
      'Your LDL cholesterol rose by 20 mg/dL (16%), from 122 mg/dL on 6 Mar 2025 to 142 mg/dL on 28 Nov 2026.'
    )
    // 28 and 11 are in the cited dates, 5 is a count: none is a change HealthLine worked out.
    expect(say('Your LDL cholesterol went up by 28 mg/dL since 6 Mar 2025.', [first, last])).toBeNull()
    expect(say('Your LDL cholesterol went up by 11 mg/dL since 6 Mar 2025.', [first, last])).toBeNull()
    // HbA1c is measured in %: its change is given in that unit only, not as a second percentage beside it.
    const a1c = rowsOf(input, 'hba1c').slice(-2).map((r) => r.resultId)
    expect(say(`Between these two reports, HbA1c [change:${a1c[1]}].`, a1c)).toBe('Between these two reports, HbA1c rose by 0.1 %.')
  })

  // Third review round: with no result to check it against, the model's own refusal could hold any claim.
  it.each([
    ['The records in HealthLine do not show any ferritin results from before 18 Jun 2024.', 'And the year before that?', CANT_ANSWER],
    ["I can't tell why your glucose was 200.", 'Was my glucose 200?', CANT_ANSWER],
    ['You do not have diabetes.', 'What about my sugar?', CANT_ANSWER],
    ['Your LDL is not a concern.', 'And my LDL?', CANT_ANSWER],
    ['No, your ferritin was not 18 in 2024.', 'Was it 18?', CANT_ANSWER],
    ['HealthLine can describe the results, but whether you have diabetes is a question for your doctor.', 'Do I have diabetes?', CANT_ADVISE],
    ['HealthLine can describe your results, but whether to stop a medicine is a question for your doctor.', 'Should I stop?', CANT_ADVISE],
    ["The records don't show this.", 'Should I stop my iron?', CANT_ADVISE]
  ])('the refusal "%s" is replaced by HealthLine\'s own', (text, question, own) => {
    const records = { question, today: '2026-12-14', reports: [{ reportId: 'r1', collectedOn: '2024-06-18', labName: 'Lab 7' }], tests: [], findings: [] }
    const out = checkAnswer({ answerable: false, sentences: [{ text, evidence: [] }], showResults: [] }, new Set(), records)
    expect(out).toEqual({ answerable: false, sentences: [{ text: own, resultIds: [], entryKeys: [] }], show: [] })
    // Also when the model says nothing at all, and only once however much it says.
    expect(checkAnswer({ answerable: false, sentences: [{ text, evidence: [] }, { text, evidence: [] }], showResults: [] }, new Set(), records).sentences).toHaveLength(1)
    expect(checkAnswer({ answerable: false, sentences: [], showResults: [] }, new Set(), records).sentences).toHaveLength(1)
  })
})

describe('Ask my records: percentages as the screens show them (1.2.0)', () => {
  it('rounds halves away from zero and keeps one decimal below 1%', () => {
    expect(changeInput({ abs: -1, pct: -2.5 })).toEqual({ by: -1, percent: -3 })
    expect(changeInput({ abs: -30, pct: -37.5 })).toEqual({ by: -30, percent: -38 })
    expect(changeInput({ abs: 0.2, pct: 0.44 })).toEqual({ by: 0.2, percent: 0.4 })
    expect(changeInput({ abs: 0, pct: 0 })).toEqual({ by: 0, percent: 0 })
    expect(changeInput({ abs: 3, pct: null })).toEqual({ by: 3 })
  })
})

describe('Audit fixes: stale and deleted data, dates and size', () => {
  /** Runs `during` while the model is "answering", then answers like the stand-in. */
  const slow = (during: () => void): AiModelProvider => {
    const inner = new StandInProvider()
    return {
      kind: inner.kind,
      model: inner.model,
      status: () => inner.status(),
      generate: async (req) => {
        during()
        return inner.generate(req)
      }
    }
  }

  // Audit A59
  it('does not add doctor questions written from results that changed meanwhile', async () => {
    const p = ensureDemoProfile(store)
    const key = buildFindings(store, p.id).findings[0].key
    const res = await createAiService(store, { provider: slow(() => store.markAiOutdated(p.id)) }).suggestQuestions(p.id, [key])
    expect(res).toMatchObject({ kind: 'failed', status: { message: expect.stringMatching(/results changed while/) } })
    expect(listQuestions(store, p.id)).toHaveLength(0)
  })

  // Audit A60
  it('deleting a report removes every saved AI output built on its values, and keeps the others', async () => {
    const p = ensureDemoProfile(store)
    const other = store.createProfile({ name: 'Other', dateOfBirth: '1990-01-01', sex: 'male' })
    const ai = createAiService(store, { provider: new StandInProvider() })
    const all = store.confirmedResults(p.id)
    const gone = all[all.length - 1].reportId
    expect((await ai.ask(p.id, 'Which tests were flagged more than once?')).kind).toBe('ok')
    expect((await ai.reviewHistory(p.id)).kind).toBe('ok')
    const base = { kind: ASK_KIND, text: '{"question":"Q?"}', model: 'm', input: null, evidence: [] }
    const unrelated = store.saveAiOutput({ ...base, profileId: p.id })
    const theirs = store.saveAiOutput({ ...base, profileId: other.id })
    const citing = store.saveAiOutput({ ...base, profileId: p.id, evidence: [{ label: 'x', resultIds: [all.find((r) => r.reportId === gone)!.id] }] })
    store.deleteConfirmedReport(gone)
    expect(store.listAiOutputs(p.id, ASK_KIND).map((o) => o.id)).toEqual([unrelated])
    expect(store.getAiOutput(citing)).toBeNull()
    expect(store.getAiOutput(theirs)).not.toBeNull()
    for (const kind of [REVIEW_KIND, ASK_KIND]) for (const o of store.listAiOutputs(p.id, kind)) expect(o.inputJson).not.toContain(gone)
  })

  it('an answer or review being written while a report is deleted is not saved', async () => {
    const p = ensureDemoProfile(store)
    const reports = () => [...new Set(store.confirmedResults(p.id).map((r) => r.reportId))]
    const ai = createAiService(store, { provider: slow(() => void store.deleteConfirmedReport(reports()[0])) })
    expect((await ai.ask(p.id, 'Which tests were flagged more than once?')).kind).toBe('failed')
    expect((await ai.reviewHistory(p.id)).kind).toBe('failed')
    expect(store.listAiOutputs(p.id, ASK_KIND)).toEqual([])
    expect(store.latestAiOutput(p.id, REVIEW_KIND)).toBeNull()
  })

  // Audit A63: 00:30 on 14 December here, whatever the time zone, is the 14th.
  it("today is the computer's own day, just after midnight and just before", () => {
    const p = ensureDemoProfile(store)
    for (const at of [new Date(2026, 11, 14, 0, 30), new Date(2026, 11, 14, 23, 30)]) {
      expect(buildAskInput(store, p.id, 'Q?', at).input.today).toBe('2026-12-14')
      expect(buildReviewInput(store, p.id, at).input.today).toBe('2026-12-14')
    }
  })

  // Audit A62
  it('a range of counts goes out, and into the table, with its corrected unit', () => {
    const p = store.createProfile({ name: 'P', dateOfBirth: '1990-01-01', sex: 'female' })
    const r = store.createReport({ profileId: p.id, labName: 'Lab', collectedAt: '2026-01-05T08:00:00', status: 'pending_review', sourceKind: 'pdf' })
    const id = store.addResult({
      reportId: r, testId: 'urine-wbc', reportedName: 'WBC', reportedText: '2 - 4', value: null, qualitative: '2 - 4', unit: '/HPF', refText: '0 - 5', refLow: 0, refHigh: 5, status: 'pending',
      review: { printedUnit: '/LPF', printedRef: '0 - 5' } as never
    })
    store.confirmReport(r)
    const built = buildAskInput(store, p.id, 'Q?', new Date('2026-12-14T10:00:00Z'))
    const sent = (built.input.tests as { results: { resultId: string; unit: string }[] }[]).flatMap((t) => t.results).find((x) => x.resultId === id)!
    expect(sent.unit).toBe('/HPF')
    expect(built.rows.get(id)).toMatchObject({ text: '2 - 4', unit: '/HPF' })
  })

  // Audit A64
  it('reads each test once per question, and leaves out the oldest results of a request that is too long', () => {
    const p = ensureDemoProfile(store)
    const at = new Date('2026-12-14T10:00:00Z')
    const reads: string[] = []
    const real = store.confirmedResults.bind(store)
    store.confirmedResults = (profileId, testId) => {
      reads.push(testId ?? 'all')
      return real(profileId, testId)
    }
    const whole = buildAskInput(store, p.id, 'Q?', at)
    expect(reads.length).toBe(new Set(reads).size)
    expect(whole).toMatchObject({ leftOut: 0, tooLong: false })

    const size = JSON.stringify(whole.input).length
    // 40 more results of one test make it too long; the newest stay.
    const r0 = store.confirmedResults(p.id).find((x) => x.testId === 'ferritin')!
    for (let i = 0; i < 40; i++) {
      const rep = store.createReport({ profileId: p.id, labName: 'Lab', collectedAt: `20${10 + Math.floor(i / 12)}-${String((i % 12) + 1).padStart(2, '0')}-01T08:00:00`, status: 'pending_review', sourceKind: 'manual' })
      store.addResult({ reportId: rep, testId: 'ferritin', reportedName: 'Ferritin', reportedText: '100', value: 100, unit: r0.unit, status: 'pending' })
      store.confirmReport(rep)
    }
    const long = buildAskInput(store, p.id, 'Q?', at, [], size + 9000)
    expect(long.tooLong).toBe(false)
    expect(long.leftOut).toBeGreaterThan(0)
    const fer = (long.input.tests as { testId: string; olderResultsLeftOut?: number; results: { resultId: string; collectedOn: string }[] }[]).find((t) => t.testId === 'ferritin')!
    expect(fer.olderResultsLeftOut).toBe(45 - fer.results.length)
    expect(fer.results.at(-1)!.collectedOn).toBe('2026-11-28')
    // What was left out can't be cited or counted as looked at.
    expect([...long.rows.keys()].filter((id) => real(p.id, 'ferritin').some((r) => r.id === id)).sort()).toEqual(fer.results.map((r) => r.resultId).sort())
    expect(buildAskInput(store, p.id, 'Q?', at, [], 100).tooLong).toBe(true)
  })
})

// Second review round: every part of a claim must belong to one result and be used for what it is.
describe('one claim, one result (audit A18, second round)', () => {
  // Ferritin: 95 normal, then 140 high (the newest). HDL: 50 and 48, both normal.
  const recs = {
    today: '2026-12-13',
    person: { ageYears: 42, sex: 'male' },
    reports: [{ collectedOn: '2025-05-02' }, { collectedOn: '2025-11-20' }, { collectedOn: '2026-11-28' }],
    tests: [
      {
        testId: 'ferritin',
        testName: 'Ferritin',
        unit: 'ng/mL',
        counts: { results: 3, high: 1, low: 0, outOfRange: 1, inRange: 2 },
        results: [
          { resultId: 'f0', collectedOn: '2025-05-02', value: '110', unit: 'ng/mL', labRange: '<130', status: 'normal' },
          { resultId: 'f1', collectedOn: '2025-11-20', value: '95', unit: 'ng/mL', labRange: '<130', status: 'normal', changeFromPrevious: { by: -15, percent: -14 }, previousResultId: 'f0', changeFromFirst: { by: -15, percent: -14 }, firstComparable: { resultId: 'f0', collectedOn: '2025-05-02', results: 2, months: 6 } },
          { resultId: 'f2', collectedOn: '2026-11-28', value: '140', unit: 'ng/mL', labRange: '<130', status: 'high', changeFromPrevious: { by: 45, percent: 47 }, previousResultId: 'f1', changeFromFirst: { by: 30, percent: 27 }, firstComparable: { resultId: 'f0', collectedOn: '2025-05-02', results: 3, months: 18 } }
        ]
      },
      {
        testId: 'hdl',
        testName: 'HDL cholesterol',
        unit: 'mg/dL',
        counts: { results: 2, high: 0, low: 0, outOfRange: 0, inRange: 2 },
        results: [
          { resultId: 'h1', collectedOn: '2025-11-20', value: '50', unit: 'mg/dL', labRange: '>40', status: 'normal' },
          { resultId: 'h2', collectedOn: '2026-11-28', value: '48', unit: 'mg/dL', labRange: '>40', status: 'normal', changeFromPrevious: { by: -2, percent: -4 }, previousResultId: 'h1' }
        ]
      }
    ],
    findings: [],
    timeline: { medicines: [], entries: [{ entryId: 'e1', kind: 'medicine', date: '2026-02-03', change: 'start', title: 'Atorvastatin', detail: 'Started: 10 mg' }] }
  }
  const all = ['f0', 'f1', 'f2', 'h1', 'h2']
  const say = (text: string, evidence: string[]) => checkAnswer({ answerable: true, sentences: [{ text, evidence }], showResults: [] }, new Set(all), recs, new Set(['e1'])).sentences[0]?.text ?? null

  it.each([
    // The reproduced cases.
    ['Your ferritin was [value:f2], [status:f1].', ['f2', 'f1']],
    ['Your latest ferritin is [value:f1].', ['f1']],
    ['Your ferritin was [range:f2].', ['f2']],
    ['Your ferritin was not [status:f2].', ['f2']],
    ['On [date:f1], your ferritin was [value:f2].', ['f1', 'f2']],
    ['On 20 Nov 2025, your ferritin was [value:f2].', ['f1', 'f2']],
    ['Your ferritin was [value:f2], with a lab range of [range:f1].', ['f1', 'f2']],
    // The same fault in other words.
    ['Your ferritin was [value:f2]. It was [status:f1].', ['f1', 'f2']],
    ['Your ferritin was [value:f2] and [status:f1].', ['f1', 'f2']],
    ['Your ferritin was [status:f1] at [value:f2].', ['f1', 'f2']],
    ['Your ferritin was [value:f2] and the lab range was [range:f1].', ['f1', 'f2']],
    ['Your ferritin was [value:f2], within the lab range.', ['f2']],
    ['Your ferritin was [value:f2], within [range:f2].', ['f2']],
    ['The lab range for ferritin was [value:f2].', ['f2']],
    ['Your ferritin is now [value:f1].', ['f1']],
    ['Your ferritin is [status:f1].', ['f1']],
    ['Your current ferritin was normal.', ['f1']],
    ['Your most recent ferritin was on [date:f1].', ['f1']],
    ['Your latest ferritin result is from 20 Nov 2025.', ['f1']],
    ['Your first ferritin was [value:f2].', ['f2']],
    ['Your previous ferritin was [value:f2].', ['f2']],
    ['Your highest ferritin was [value:f1].', ['f1']],
    ['Your latest ferritin and HDL were [value:f2] and [value:h1].', ['f2', 'h1']],
    ['Your ferritin and HDL were both normal.', ['f2', 'h2']],
    ['Your ferritin and HDL were [status:h2].', ['f2', 'h2']],
    ['On 20 Nov 2025 your HDL was [value:h1] and your ferritin was [value:f2].', ['h1', 'f2']],
    ['Your ferritin was high on 20 Nov 2025.', ['f1', 'f2']],
    ['Your ferritin was above the lab range on 1 of 3 reports, and the latest was inside it.', ['f1', 'f2']],
    // Changes.
    ['Your ferritin of [value:f2] [change:f1].', ['f1', 'f2']],
    ['Your ferritin rose from [value:f2] to [value:f1].', ['f1', 'f2']],
    ['Your ferritin fell from [value:f1] to [value:f2].', ['f1', 'f2']],
    ['Since your first result, your ferritin [change:f2].', ['f2']],
    ['Compared with 2 May 2025, your ferritin [change:f2].', ['f0', 'f2']],
    ['Since the previous report, your ferritin [change_from_first:f2].', ['f2']],
    ['Your ferritin [change:f2] to [value:f1].', ['f1', 'f2']],
    ['Your ferritin was [value:f2], lower than [value:f1].', ['f1', 'f2']],
    ['Your ferritin did not change.', ['f1', 'f2']],
    ['Your ferritin has not risen since 20 Nov 2025.', ['f1', 'f2']],
    ['Your ferritin was [value:f2] before 3 Feb 2026.', ['f2', 'e1']]
  ] as [string, string[]][])('drops "%s"', (text, ids) => {
    expect(say(text, ids)).toBeNull()
  })

  it.each([
    ['Your latest ferritin is [value:f2], [status:f2].', ['f2'], 'Your latest ferritin is 140 ng/mL, above the lab range.'],
    ['Your ferritin was [value:f1] on [date:f1], [status:f1], and is now [value:f2], [status:f2].', ['f1', 'f2'], 'Your ferritin was 95 ng/mL on 20 Nov 2025, within the lab range, and is now 140 ng/mL, above the lab range.'],
    ['On [date:f1], your ferritin was [value:f1] and on [date:f2] it was [value:f2].', ['f1', 'f2'], 'On 20 Nov 2025, your ferritin was 95 ng/mL and on 28 Nov 2026 it was 140 ng/mL.'],
    ['Your ferritin was [value:f2], above the lab range of [range:f2].', ['f2'], 'Your ferritin was 140 ng/mL, above the lab range of <130 ng/mL.'],
    ['Your ferritin was [status:f2] ([range:f2]) at [value:f2].', ['f2'], 'Your ferritin was above the lab range (<130 ng/mL) at 140 ng/mL.'],
    ['The lab range for your latest ferritin is [range:f2].', ['f2'], 'The lab range for your latest ferritin is <130 ng/mL.'],
    ['Your ferritin was normal on 20 Nov 2025 but high on 28 Nov 2026.', ['f1', 'f2'], 'Your ferritin was normal on 20 Nov 2025 but high on 28 Nov 2026.'],
    ['Your ferritin rose from [value:f1] on 20 Nov 2025 to [value:f2] on 28 Nov 2026.', ['f1', 'f2'], 'Your ferritin rose from 95 ng/mL on 20 Nov 2025 to 140 ng/mL on 28 Nov 2026.'],
    ['Your ferritin is [value:f2], up from [value:f1] on 20 Nov 2025.', ['f1', 'f2'], 'Your ferritin is 140 ng/mL, up from 95 ng/mL on 20 Nov 2025.'],
    ['Since your first result, your ferritin [change_from_first:f2].', ['f2'], 'Since your first result, your ferritin rose by 30 ng/mL (27%).'],
    ['Since 20 Nov 2025, your ferritin [change:f2].', ['f1', 'f2'], 'Since 20 Nov 2025, your ferritin rose by 45 ng/mL (47%).'],
    ['Your ferritin [change:f1] between 2 May 2025 and 20 Nov 2025.', ['f0', 'f1'], 'Your ferritin fell by 15 ng/mL (14%) between 2 May 2025 and 20 Nov 2025.'],
    ['Your ferritin was [value:f2], higher than the previous result of [value:f1].', ['f1', 'f2'], 'Your ferritin was 140 ng/mL, higher than the previous result of 95 ng/mL.'],
    ['Your highest ferritin was [value:f2] on [date:f2].', ['f2'], 'Your highest ferritin was 140 ng/mL on 28 Nov 2026.'],
    ['Your three ferritin results were [value:f0], [value:f1] and [value:f2].', ['f0', 'f1', 'f2'], 'Your three ferritin results were 110 ng/mL, 95 ng/mL and 140 ng/mL.'],
    ['Your latest ferritin and HDL were [value:f2] and [value:h2].', ['f2', 'h2'], 'Your latest ferritin and HDL were 140 ng/mL and 48 mg/dL.'],
    ['Your HDL was [value:h1] and [value:h2], both within the lab range.', ['h1', 'h2'], 'Your HDL was 50 mg/dL and 48 mg/dL, both within the lab range.'],
    ['Your ferritin was high on the latest report after earlier in-range results.', ['f2'], 'Your ferritin was high on the latest report after earlier in-range results.'],
    ['Your ferritin was above the lab range on 1 of 3 reports, including the latest.', ['f2'], 'Your ferritin was above the lab range on 1 of 3 reports, including the latest.'],
    ['Your ferritin was [value:f2] on 28 Nov 2026, after you started Atorvastatin on 3 Feb 2026.', ['f2', 'e1'], 'Your ferritin was 140 ng/mL on 28 Nov 2026, after you started Atorvastatin on 3 Feb 2026.'],
    ['Before you started Atorvastatin on 3 Feb 2026, your ferritin was [value:f1].', ['f1', 'e1'], 'Before you started Atorvastatin on 3 Feb 2026, your ferritin was 95 ng/mL.']
  ] as [string, string[], string][])('keeps "%s"', (text, ids, filled) => {
    expect(say(text, ids)).toBe(filled)
  })
})

// Second review round: softened instructions got through (audit A58).
describe('advice, however it is put', () => {
  it.each([
    'You may want to stop iron.', 'You may stop taking your medicine.', 'You could reduce your dose.', 'You might consider a lower dose.', 'Consider iron tablets.',
    'It might help to cut down on sugar.', 'It may be a good idea to take vitamin D.', 'It would make sense to eat more fibre.', 'Perhaps stop the iron for now.',
    'Stopping iron may be sensible.', 'A lower dose could be enough.', 'Iron supplements may help.', 'More fibre might lower your LDL.', 'You no longer need iron.',
    'There is no need to keep taking iron.', 'You are fine to skip a dose.', 'Your dose may need to be reduced.', 'You could try a low-salt diet.', "You'd be better off without iron.",
    'It is worth cutting back on red meat.', 'Why not switch to another tablet?', 'Doctors usually stop iron at this level.', 'If you feel well, reduce your dose.', 'Ask your doctor about iron, and stop taking it until then.',
    'You may want to ask your doctor and then stop iron.', 'I would stop iron.', 'Try eating more fish.', 'The next step is to double the dose.', 'You can go without iron.'
  ])('"%s" is advice', (text) => {
    expect(givesAdvice(text)).toBe(true)
    // ...also behind a true sentence.
    expect(givesAdvice(`Your ferritin was [value:x]. ${text}`)).toBe(true)
  })

  it.each([
    'You may want to ask your doctor about stopping iron.', 'It may be worth asking your doctor whether to stop or reduce iron.', 'Ask your doctor about your LDL.', 'You could discuss stopping iron with your doctor.',
    'This is worth raising at your next visit.', 'Your LDL is worth discussing with your doctor.', 'Both are worth asking your doctor about.', 'It might help to ask your doctor about vitamin D.', 'Talk to your doctor before stopping iron.',
    'You started Atorvastatin on 3 Feb 2026 and are still taking it.', 'You stopped iron on 3 Feb 2026.', 'Your dose changed from 10 mg to 20 mg.', 'Your LDL was tested after you started taking Atorvastatin.', 'While taking iron, your ferritin rose.',
    'Two results cannot show a trend.', 'That is within usual day-to-day variation.', 'Ferritin has been dropping and is lower than your first result.', 'One result alone is not a pattern.', 'Your results can change from day to day.',
    "HealthLine can't advise on medicines or supplements.", 'Your vitamin D was below the lab range.', 'Free T4 was within the lab range.', 'HealthLine does not give a change for it.'
  ])('"%s" is not', (text) => {
    expect(givesAdvice(text)).toBe(false)
  })
})

describe('second review round: reviews, questions and saved answers', () => {
  const report = (profileId: string, day: string, value: number) => {
    const reportId = store.createReport({ profileId, labName: 'Lab', collectedAt: `${day}T08:00:00`, status: 'pending_review', sourceKind: 'pdf' })
    const id = store.addResult({ reportId, testId: 'ferritin', reportedName: 'Ferritin', reportedText: String(value), value, unit: 'ng/mL', refText: '15 - 150', refLow: 15, refHigh: 150, status: 'pending' })
    store.confirmReport(reportId)
    return { reportId, id }
  }

  it('a review may not call the latest result inside the range when it is not', () => {
    const p = store.createProfile({ name: 'P', dateOfBirth: '1990-01-01', sex: 'female' })
    for (const [day, v] of [['2025-01-10', 200], ['2025-06-10', 210], ['2026-01-10', 10]] as const) report(p.id, day, v)
    const { input, findings } = buildReviewInput(store, p.id, new Date('2026-12-13T12:00:00Z'))
    const f = findings.find((x) => x.kind === 'repeated_out_of_range')!
    const last = f.resultIds.at(-1)!
    const review = (text: string) => checkReview({ items: [{ key: f.key, text }] }, findings, input)[0]?.text ?? null
    expect(review('Ferritin was above the lab range on 2 of 3 reports, and the latest was inside it.')).toBeNull()
    expect(review(`Ferritin was above the lab range on 2 of 3 reports; the latest was [status:${last}].`)).toBe('Ferritin was above the lab range on 2 of 3 reports; the latest was below the lab range.')
  })

  it('a question may ask about stopping a medicine, not state it', () => {
    const p = ensureDemoProfile(store)
    const key = buildFindings(store, p.id).findings[0].key
    const q = buildQuestionsInput(store, p.id, [key], new Date('2026-12-13T12:00:00Z'))
    if ('error' in q) throw new Error(q.error)
    const draft = (text: string) => checkQuestions({ questions: [{ key, text }] }, q.chosen, q.input).length
    expect(draft('Should I stop taking my supplement?')).toBe(1)
    expect(draft('I should stop taking my supplement. Is that right?')).toBe(0)
  })

  it('a refusal that slips in softened advice is replaced', () => {
    const out = checkAnswer({ answerable: false, sentences: [{ text: "The records don't show this, but it might help to cut down on sugar.", evidence: [] }], showResults: [] }, new Set(), { today: '2026-12-14', reports: [], tests: [], findings: [] })
    expect(out.sentences.map((x) => x.text)).toEqual([CANT_ADVISE])
  })

  // Audit A60: the draft was a copy of the deleted value.
  it("deleting a report or a result removes the AI's own drafts about it, and keeps the person's questions", async () => {
    const p = store.createProfile({ name: 'P', dateOfBirth: '1990-01-01', sex: 'female' })
    const other = store.createProfile({ name: 'O', dateOfBirth: '1990-01-01', sex: 'female' })
    const days = ['2025-01-10', '2025-06-10', '2026-01-10', '2026-06-10']
    const reports = days.map((d, i) => report(p.id, d, 5 + i))
    const key = buildFindings(store, p.id).findings[0].key
    const last = reports[3].id
    const provider = new Fixed(() => ({ questions: [{ key, text: `Why was my ferritin [value:${last}]?` }] }))
    const ai = createAiService(store, { provider })
    addQuestion(store, p.id, 'My own question about ferritin 8?', key)
    const first = await ai.suggestQuestions(p.id, [key])
    updateQuestion(store, first.questions.at(-1)!.id, 'Why was ferritin 8 ng/mL, doctor?') // edited: the person's now
    expect((await ai.suggestQuestions(p.id, [key])).questions.at(-1)!.text).toBe('Why was my ferritin 8 ng/mL?')
    store.addQuestion({ profileId: p.id, text: 'Left from an earlier deletion?', source: 'ai', aiOutputId: null })
    store.addQuestion({ profileId: other.id, text: 'Theirs?', source: 'ai', aiOutputId: null })
    const unrelated = store.saveAiOutput({ profileId: p.id, kind: QUESTIONS_KIND, text: 'x', model: 'm', input: {}, evidence: [] })
    store.addQuestion({ profileId: p.id, text: 'About something else?', source: 'ai', aiOutputId: unrelated })
    // The saved input does not copy the person's other questions either.
    expect(store.latestAiOutput(p.id, QUESTIONS_KIND)!.inputJson).not.toContain('doctor?')
    store.deleteConfirmedReport(reports[3].reportId)
    expect(store.listQuestions(p.id).map((q) => q.text)).toEqual(['My own question about ferritin 8?', 'Why was ferritin 8 ng/mL, doctor?', 'About something else?'])
    expect(listQuestions(store, other.id)).toHaveLength(1)

    const key2 = buildFindings(store, p.id).findings[0].key
    await createAiService(store, { provider: new Fixed(() => ({ questions: [{ key: key2, text: `Why was my ferritin [value:${reports[2].id}]?` }] })) }).suggestQuestions(p.id, [key2])
    expect(listQuestions(store, p.id).at(-1)!.text).toBe('Why was my ferritin 7 ng/mL?')
    store.deleteResult(reports[2].id)
    expect(listQuestions(store, p.id).some((q) => /7 ng/.test(q.text))).toBe(false)
  })

  it('an answer saved by an older HealthLine is outdated', async () => {
    const p = ensureDemoProfile(store)
    const ai = createAiService(store, { provider: new StandInProvider() })
    expect((await ai.ask(p.id, 'Which tests were flagged more than once?')).kind).toBe('ok')
    expect((await ai.askHistory(p.id))[0].outdated).toBe(false)
    store.db.exec(`UPDATE ai_outputs SET input_json = json_set(input_json, '$.version', ${ASK_PROMPT_VERSION - 1}) WHERE kind = '${ASK_KIND}'`)
    expect((await ai.askHistory(p.id))[0].outdated).toBe(true)
  })

  /** Three reports each of ferritin (low) and GGT (high): two findings with no result in common. */
  const twoFindings = (store: Store) => {
    const p = store.createProfile({ name: 'P', dateOfBirth: '1990-01-01', sex: 'female' })
    const one = (testId: string, day: string, value: number, unit: string) => {
      const reportId = store.createReport({ profileId: p.id, labName: 'Lab', collectedAt: `${day}T08:00:00`, status: 'pending_review', sourceKind: 'pdf' })
      const id = store.addResult({ reportId, testId, reportedName: testId, reportedText: String(value), value, unit, refText: '15 - 150', refLow: 15, refHigh: 150, status: 'pending' })
      store.confirmReport(reportId)
      return { reportId, id }
    }
    const fer = ['2025-01-10', '2025-06-10', '2026-01-10'].map((d, i) => one('ferritin', d, 5 + i, 'ng/mL'))
    const ggt = ['2025-02-11', '2025-07-11', '2026-02-11'].map((d, i) => one('ggt', d, 200 + i, 'U/L'))
    const keys = ['ferritin', 'ggt'].map((t) => buildFindings(store, p.id).findings.find((f) => f.testId === t && f.kind === 'repeated_out_of_range')!.key)
    const latest = [fer[2].id, ggt[2].id]
    const provider = new Fixed(() => ({ questions: keys.map((key, i) => ({ key, text: `Why was my ${['ferritin', 'GGT'][i]} [value:${latest[i]}]?` })) }))
    return { p, fer, ggt, keys, ai: createAiService(store, { provider }) }
  }

  // Third review round, Sol 14: both questions were in one saved output, so both went.
  it('deleting a report removes only the draft questions about its own results', async () => {
    for (const [mine, left] of [[0, 'GGT 202 U/L'], [1, 'ferritin 7 ng/mL']] as const) {
      const { p, fer, ggt, keys, ai } = twoFindings(store)
      expect((await ai.suggestQuestions(p.id, keys)).questions.map((q) => q.text)).toEqual(['Why was my ferritin 7 ng/mL?', 'Why was my GGT 202 U/L?'])
      const gone = [fer, ggt][mine][2]
      store.deleteConfirmedReport(gone.reportId)
      // The other keeps its wording: nothing it was written from changed.
      expect(listQuestions(store, p.id)).toMatchObject([{ text: `Why was my ${left}?`, source: 'ai', findingKey: keys[1 - mine] }])
      // What is kept of the shared output holds nothing of the deleted report.
      const saved = store.latestAiOutput(p.id, QUESTIONS_KIND)!
      for (const trace of [gone.id, gone.reportId, ['7 ng/mL', '202 U/L'][mine], '"value":"' + ['7', '202'][mine], ['2026-01-10', '2026-02-11'][mine]]) expect(saved.inputJson + saved.text + JSON.stringify(saved.evidence)).not.toContain(trace)
      // ...and the next deletion still knows it.
      store.deleteConfirmedReport([fer, ggt][1 - mine][0].reportId)
      expect(store.listQuestions(p.id)).toEqual([])
      expect(store.latestAiOutput(p.id, QUESTIONS_KIND)).toBeNull()
    }
  })

  // Third review round, Astra 24.
  it('removing a row that Retry put back to pending removes its draft, and the report its saved output', async () => {
    const { p, fer, keys, ai } = twoFindings(store)
    await ai.suggestQuestions(p.id, keys)
    expect((await ai.reviewHistory(p.id)).kind).toBe('failed') // Fixed answers questions only
    const row = fer[2]
    const r = store.getResult(row.id)!
    store.rereadNumbers(row.id, { value: 0.7, comparator: null, valueDecimals: 1, refLow: 15, refHigh: 150 }, [{ kind: 'missing_decimal' }] as never)
    expect(store.getResult(row.id)!.status).toBe('pending')
    expect(r.status).toBe('confirmed')
    store.deleteResult(row.id)
    expect(store.listQuestions(p.id).map((q) => q.text)).toEqual(['Why was my GGT 202 U/L?'])
    store.deleteConfirmedReport(row.reportId)
    expect(store.listQuestions(p.id).map((q) => q.text)).toEqual(['Why was my GGT 202 U/L?'])
    expect(JSON.stringify(store.listAiOutputs(p.id, QUESTIONS_KIND))).not.toMatch(new RegExp(`${row.id}|7 ng/mL`))
  })

  // Third review round, Astra 21 and Sol 21: the draft kept its old value in the list and in the doctor's report.
  it("a draft whose results changed, or that an older HealthLine checked, is shown as HealthLine's own question", async () => {
    const { p, fer, keys, ai } = twoFindings(store)
    await ai.suggestQuestions(p.id, keys)
    const texts = () => listQuestions(store, p.id).map((q) => q.text)
    const visit = () => buildVisitData(store, p.id).questions.map((q) => ({ text: q.text, ai: q.ai }))
    expect(visit()).toEqual([{ text: 'Why was my ferritin 7 ng/mL?', ai: true }, { text: 'Why was my GGT 202 U/L?', ai: true }])
    // A new report that changes neither finding leaves both as they are.
    store.markAiOutdated(p.id)
    expect(texts()).toEqual(['Why was my ferritin 7 ng/mL?', 'Why was my GGT 202 U/L?'])
    store.correctResult(fer[2].id, 'value', 9)
    expect(visit()).toEqual([{ text: 'Could we talk about my Ferritin results?', ai: false }, { text: 'Why was my GGT 202 U/L?', ai: true }])
    // Saving it as shown does not turn it into the person's own words; editing it does.
    const first = listQuestions(store, p.id)[0]
    updateQuestion(store, first.id, first.text)
    expect(store.listQuestions(p.id)[0].source).toBe('ai')
    updateQuestion(store, first.id, 'Should I worry about ferritin?')
    expect(store.listQuestions(p.id)[0]).toMatchObject({ source: 'person', text: 'Should I worry about ferritin?' })
    store.db.exec(`UPDATE ai_outputs SET input_json = json_set(input_json, '$.version', ${STAGE5_PROMPT_VERSION - 1}) WHERE kind = '${QUESTIONS_KIND}'`)
    expect(texts()).toEqual(['Should I worry about ferritin?', expect.stringMatching(/^Could we talk about my .*(GGT|Gamma).* results\?$/i)])
  })
})
