import { mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { createAiService } from '../../src/main/ai'
import { allowedNumbers, numbersAllowed, numbersIn } from '../../src/main/ai/guard'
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
  REVIEW_KIND,
  withoutRecordDates
} from '../../src/main/ai/stage5'
import { SUMMARY_KIND } from '../../src/main/ai/service'
import { addMeasurement, AI_KINDS_USING_TIMELINE, buildTimeline } from '../../src/main/services/timeline'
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

  it('a sentence may use only its own finding\'s numbers, not another finding\'s', () => {
    const p = ensureDemoProfile(store)
    const { input, findings } = buildReviewInput(store, p.id, new Date('2026-12-13T12:00:00Z'))
    const [a, b] = findings
    const sent = input.findings as { key: string; evidence: { value: string }[] }[]
    const own = allowedNumbers([{ today: input.today, person: input.person, basedOn: input.basedOn }, sent.find((f) => f.key === a.key)])
    // A value from the second finding's evidence that the first finding's input does not hold.
    const borrowed = sent.find((f) => f.key === b.key)!.evidence.flatMap((e) => numbersIn(e.value)).find((n) => n > 2 && !own.has(n))
    expect(borrowed).toBeDefined()
    const text = `It was ${borrowed} once.`
    const kept = checkReview({ items: [{ key: a.key, text }, { key: b.key, text }] }, findings, input)
    expect(kept.map((k) => k.key)).toEqual([b.key])

    const q = buildQuestionsInput(store, p.id, [a.key, b.key], new Date('2026-12-13T12:00:00Z'))
    if ('error' in q) throw new Error(q.error)
    const ask = `Was ${borrowed} worth checking?`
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
    const input = { tests: [{ results: [{ resultId: 'r1', value: '5.4' }] }], timeline: { entries: [{ entryId: 'event:e1', date: '2026-01-04', title: 'Flu' }] } }
    const out = checkAnswer(
      {
        answerable: true,
        sentences: [
          { text: 'You had flu from 4 Jan 2026, and HbA1c was 5.4.', evidence: ['event:e1', 'r1'] },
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
        { entryId: 'med:s1:start', kind: 'medicine', date: '2026-02-03', title: 'Atorvastatin', detail: 'Started: 200 mg daily' },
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
    expect(check([{ text: 'Your LDL cholesterol was 130 mg/dL on 28 Nov 2026.', evidence: ['ldl1'] }])).toHaveLength(1)
    // HbA1c's 5.6 is not usable by a sentence citing only LDL.
    expect(check([{ text: 'LDL was 130 and HbA1c 5.6.', evidence: ['ldl1'] }])).toEqual([])
    expect(check([{ text: 'LDL was 130 and HbA1c 5.6.', evidence: ['ldl1', 'a1c1'] }])).toHaveLength(1)
    expect(check([{ text: 'You started Atorvastatin 200 mg on 3 Feb 2026.', evidence: ['med:s1:start'] }])).toHaveLength(1)
  })

  it('drops a sentence that makes a medicine the cause; timing words pass', () => {
    expect(check([{ text: 'Atorvastatin lowered your LDL cholesterol to 130 mg/dL.', evidence: ['med:s1:start', 'ldl1'] }])).toEqual([])
    // Naming the medicine without citing its entry is caught too.
    expect(check([{ text: 'Your LDL of 130 mg/dL improved after atorvastatin.', evidence: ['ldl1'] }])).toEqual([])
    expect(check([{ text: 'Your LDL was 130 mg/dL on 28 Nov 2026, after you started Atorvastatin on 3 Feb 2026.', evidence: ['med:s1:start', 'ldl1'] }])).toHaveLength(1)
    // A measurement may go up or down in words.
    expect(check([{ text: 'Your weight was 82.4 kg and increased since.', evidence: ['measure:w1'] }])).toHaveLength(1)
  })

  it('a "can\'t answer" sentence with advice or no refusal is replaced by HealthLine\'s words', () => {
    expect(check([{ text: 'Stop taking your medication immediately.', evidence: [] }], false)).toEqual([CANT_ADVISE])
    expect(check([{ text: 'Your LDL is fine.', evidence: [] }], false)).toEqual([CANT_ANSWER])
    expect(check([{ text: "Your records in HealthLine don\u2019t show an MRI.", evidence: [] }], false)).toEqual(["Your records in HealthLine don\u2019t show an MRI."])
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
        counts: { results: 3, high: 3, low: 0, outOfRange: 3, inRange: 0 },
        results: [
          { resultId: 'ldl-a', reportId: 'rep-a', collectedOn: '2025-05-02', value: '100', unit: 'mg/dL', labRange: '<130', status: 'normal', labFlag: null },
          { resultId: 'ldl-b', reportId: 'rep-b', collectedOn: '2026-11-28', value: '120', unit: 'mg/dL', labRange: '<130', status: 'normal', labFlag: null }
        ]
      }
    ],
    findings: [{ key: 'f1', label: 'Changed', testName: 'LDL cholesterol', appWording: 'LDL cholesterol rose from 100 to 120 mg/dL over 18 months.', resultIds: ['ldl-a', 'ldl-b'], results: 2, months: 18 }],
    timeline: { medicines: [], entries: [] }
  }
  const ids = new Set(['ldl-a', 'ldl-b'])
  const keep = (text: string, evidence: string[]) => checkAnswer({ answerable: true, sentences: [{ text, evidence }], showResults: [] }, ids, recs).sentences.length === 1

  it('drops a value taken from another result of the same test', () => {
    expect(keep('Your latest LDL cholesterol was 100 mg/dL on 28 Nov 2026.', ['ldl-b'])).toBe(false)
    expect(keep('Your latest LDL cholesterol was 120 mg/dL on 28 Nov 2026.', ['ldl-b'])).toBe(true)
    expect(keep('Your LDL cholesterol was 100 mg/dL on 2 May 2025 and 120 mg/dL on 28 Nov 2026.', ['ldl-a', 'ldl-b'])).toBe(true)
  })

  it('keeps ranges, dates, counts and the app\'s own wording that are not other results\' values', () => {
    expect(keep('It was 120 mg/dL, below the lab limit of 130.', ['ldl-b'])).toBe(true)
    expect(keep('LDL cholesterol was tested 3 times, first on 2 May 2025.', ['ldl-b'])).toBe(true)
    expect(keep('You are 42 and this result is from 28 Nov 2026.', ['ldl-b'])).toBe(true)
    expect(keep('LDL cholesterol rose over 18 months.', ['ldl-b'])).toBe(true)
    // The finding's wording holds 100, but the sentence cites only the 120 result.
    expect(keep('LDL cholesterol rose from 100 to 120 mg/dL over 18 months.', ['ldl-b'])).toBe(false)
    expect(keep('LDL cholesterol rose from 100 to 120 mg/dL over 18 months.', ['ldl-a', 'ldl-b'])).toBe(true)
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
    const keep = (text: string, ids: string[]) =>
      checkAnswer({ answerable: true, sentences: [{ text, evidence: ids }], showResults: [] }, new Set(rows.keys()), input).sentences.length === 1
    expect(keep('Your LDL cholesterol went up by 20 mg/dL, from 122 mg/dL on 6 Mar 2025 to 142 mg/dL on 28 Nov 2026.', [first, last])).toBe(true)
    // 28 and 11 are in the cited dates, 5 is a count: none is a change HealthLine worked out.
    expect(keep('Your LDL cholesterol went up by 28 mg/dL since 6 Mar 2025.', [first, last])).toBe(false)
    expect(keep('Your LDL cholesterol went up by 11 mg/dL since 6 Mar 2025.', [first, last])).toBe(false)
    // Real-API sentence (2026-12-14): HbA1c is measured in %, so its 0.1 rise is written "0.1 %".
    const a1c = rowsOf(input, 'hba1c').slice(-2).map((r) => r.resultId)
    expect(keep('Between these two reports, HbA1c went up by 0.1 %, which is a change of 2 percent.', a1c)).toBe(true)
  })

  it('withoutRecordDates removes only the given days, written as dates', () => {
    const days = ['2024-06-18']
    expect(withoutRecordDates('No ferritin results before 18 Jun 2024.', days)).not.toMatch(/\d/)
    expect(withoutRecordDates('No results before June 18, 2024 or 2024-06-18.', days)).not.toMatch(/\d/)
    expect(withoutRecordDates('Nothing before June 2024.', days)).not.toMatch(/\d/)
    // Two reports in one year: both whole dates go before the year does.
    expect(withoutRecordDates('Nothing before 3 Nov 2024 or 18 Jun 2024.', ['2024-06-18', '2024-11-03'])).not.toMatch(/\d/)
    // Another day keeps its digits; so does a bare number.
    expect(withoutRecordDates('No results before 17 Jun 2025.', days)).toMatch(/17/)
    expect(withoutRecordDates('Your LDL was not 18.', days)).toMatch(/18/)
  })

  it('a "can\'t answer" sentence may name a report date, never another number', () => {
    const records = { question: 'And the year before that?', today: '2026-12-14', reports: [{ reportId: 'r1', collectedOn: '2024-06-18', labName: 'Lab 7' }], tests: [], findings: [] }
    const refuse = (text: string) => checkAnswer({ answerable: false, sentences: [{ text, evidence: [] }], showResults: [] }, new Set(), records).sentences.map((x) => x.text)
    const ok = 'The records in HealthLine do not show any ferritin results from before 18 Jun 2024.'
    expect(refuse(ok)).toEqual([ok])
    // Not a report date, or a number that is not a date at all: HealthLine's own words instead.
    expect(refuse('The records in HealthLine do not show any ferritin results from before 17 Jun 2024.')).toEqual([CANT_ANSWER])
    expect(refuse('No, your ferritin was not 18 in 2024.')).toEqual([CANT_ANSWER])
    // The lab's name is not a source of numbers.
    expect(refuse('The records do not show any result from Lab 7.')).toEqual([CANT_ANSWER])
  })

  it('a "can\'t answer" sentence that names an action gets the advice wording', () => {
    const records = { today: '2026-12-14', reports: [], tests: [], findings: [] }
    const refuse = (text: string) => checkAnswer({ answerable: false, sentences: [{ text, evidence: [] }], showResults: [] }, new Set(), records).sentences.map((x) => x.text)
    expect(refuse('HealthLine can describe your results, but whether to stop a medicine is a question for your doctor.')).toEqual([CANT_ADVISE])
    expect(refuse('HealthLine can describe the results, but whether you have diabetes is a question for your doctor.')).toEqual([
      'HealthLine can describe the results, but whether you have diabetes is a question for your doctor.'
    ])
    expect(refuse('HealthLine can describe the results, but you have diabetes and kidney failure, which is a question for your doctor.')).toEqual([CANT_ANSWER])
    // A claim followed by a referral is not a refusal.
    expect(refuse('Your LDL is fine, but this is a question for your doctor.')).toEqual([CANT_ANSWER])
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
