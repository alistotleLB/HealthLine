// Stage 5 AI calls behind window.healthline.ai: reword findings, draft doctor questions, answer questions.
// Every output is saved with its date, model and exact input (ai_outputs) and is marked outdated when the
// profile's confirmed data changes, including while the model is answering.
import type { AskAnswer, AskResult, DoctorQuestion, HistoryReview, HistoryReviewResult, QuestionsResult } from '../../shared/types'
import type { Store, StoredAiOutput } from '../db/store'
import { buildFindings } from '../services/findings'
import { listQuestions } from '../services/questions'
import {
  ASK_KIND,
  ASK_OUTPUT_SCHEMA,
  ASK_SYSTEM_PROMPT,
  MAX_EARLIER,
  QUESTIONS_KIND,
  QUESTIONS_OUTPUT_SCHEMA,
  QUESTIONS_SYSTEM_PROMPT,
  REVIEW_KIND,
  REVIEW_OUTPUT_SCHEMA,
  REVIEW_SYSTEM_PROMPT,
  buildAskInput,
  buildQuestionsInput,
  buildReviewInput,
  checkAnswer,
  checkQuestions,
  checkReview,
  cleanQuestion,
  tableFor
} from './stage5'
import { isCurrent } from './saved'
import type { ModelRequest, ModelResponse } from './types'

type Call = (req: ModelRequest) => Promise<ModelResponse>

/** Said instead of saving an answer that holds values of a report deleted while the model was writing (audit A60). */
export const REPORT_DELETED = 'A report was deleted while the AI was writing, so its answer was not kept. Try again.'

const failed = (message: string) => ({ state: 'unavailable' as const, message })

/** Findings worded by HealthLine, with the newest AI wording laid over the findings it still matches. */
export function historyReview(store: Store, profileId: string): HistoryReview {
  const run = buildFindings(store, profileId)
  const out = store.latestAiOutput(profileId, REVIEW_KIND)
  if (!out) return { ...run, ai: null }
  const byKey = new Map(out.evidence.filter((e) => e.key).map((e) => [e.key!, e.label]))
  const order = new Map(out.evidence.filter((e) => e.key).map((e, i) => [e.key!, i]))
  const findings = run.findings
    .map((f) => ({ ...f, aiText: byKey.get(f.key) ?? null }))
    // The AI's order first (most worth raising), then findings it has not seen, in HealthLine's order.
    .sort((a, b) => (order.get(a.key) ?? 1e9) - (order.get(b.key) ?? 1e9))
  const matched = findings.some((f) => f.aiText)
  return { ...run, findings, ai: matched ? { id: out.id, model: out.model, createdAt: out.createdAt, outdated: out.outdated || !isCurrent(out) } : null }
}

function toAnswer(o: StoredAiOutput): AskAnswer {
  const saved = JSON.parse(o.text) as Omit<AskAnswer, 'id' | 'model' | 'createdAt' | 'outdated'>
  // Answers saved before 0.11.0 cite results only.
  const sentences = (saved.sentences ?? []).map((x) => ({ ...x, resultIds: x.resultIds ?? [], entryKeys: x.entryKeys ?? [] }))
  return { ...saved, sentences, entries: saved.entries ?? [], basedOnEntries: saved.basedOnEntries ?? 0, id: o.id, model: o.model, createdAt: o.createdAt, outdated: o.outdated || !isCurrent(o) }
}

export function createStage5(store: Store, call: Call, now: () => Date) {
  async function reviewHistory(profileId: string): Promise<HistoryReviewResult> {
    const version = store.aiDataVersion(profileId)
    const deletions = store.reportDeletions(profileId)
    const { input, findings } = buildReviewInput(store, profileId, now())
    if (findings.length === 0) return { kind: 'ok', review: historyReview(store, profileId) }
    const res = await call({ system: REVIEW_SYSTEM_PROMPT, user: JSON.stringify(input), input, schema: REVIEW_OUTPUT_SCHEMA })
    if (res.kind === 'failed') return res
    if (store.reportDeletions(profileId) !== deletions) return { kind: 'failed', status: failed(REPORT_DELETED) }
    const items = checkReview(res.json, findings, input)
    if (items.length === 0) return { kind: 'failed', status: failed('The AI answer had no wording HealthLine could check against your results. Try again.') }
    const byKey = new Map(findings.map((f) => [f.key, f]))
    store.saveAiOutput({
      profileId,
      kind: REVIEW_KIND,
      text: items.map((i) => i.text).join('\n'),
      model: res.model,
      input,
      evidence: items.map((i) => ({ label: i.text, resultIds: byKey.get(i.key)!.resultIds, key: i.key })),
      createdAt: now().toISOString(),
      outdated: store.aiDataVersion(profileId) !== version
    })
    return { kind: 'ok', review: historyReview(store, profileId) }
  }

  async function suggestQuestions(profileId: string, findingKeys: unknown): Promise<QuestionsResult> {
    const keys = Array.isArray(findingKeys) ? findingKeys.filter((k): k is string => typeof k === 'string').slice(0, 20) : []
    if (keys.length === 0) throw new Error('Choose at least one finding first.')
    const version = store.aiDataVersion(profileId)
    const built = buildQuestionsInput(store, profileId, keys, now())
    if ('error' in built) return { kind: 'failed', status: failed(built.error), questions: listQuestions(store, profileId) }
    const res = await call({ system: QUESTIONS_SYSTEM_PROMPT, user: JSON.stringify(built.input), input: built.input, schema: QUESTIONS_OUTPUT_SCHEMA })
    if (res.kind === 'failed') return { ...res, questions: listQuestions(store, profileId) }
    // The drafts go straight into the person's list, where nothing marks them as outdated: from changed results they
    // are not added at all (audit A59).
    if (store.aiDataVersion(profileId) !== version)
      return { kind: 'failed', status: failed('Your results changed while the AI was writing, so its questions were not added. Try again.'), questions: listQuestions(store, profileId) }
    const drafts = checkQuestions(res.json, built.chosen, built.input)
    if (drafts.length === 0)
      return { kind: 'failed', status: failed('The AI drafts used numbers HealthLine could not check against your results. Try again, or write the question yourself.'), questions: listQuestions(store, profileId) }
    const byKey = new Map(built.chosen.map((f) => [f.key, f]))
    const outputId = store.saveAiOutput({
      profileId,
      kind: QUESTIONS_KIND,
      text: drafts.map((d) => d.text).join('\n'),
      model: res.model,
      // Without the person's other questions: they may hold values of a report that is deleted later (audit A60).
      input: { ...built.input, existingQuestions: undefined },
      evidence: drafts.map((d) => ({ label: d.text, resultIds: byKey.get(d.key)!.resultIds, key: d.key })),
      createdAt: now().toISOString()
    })
    for (const d of drafts) store.addQuestion({ profileId, text: d.text, source: 'ai', findingKey: d.key, aiOutputId: outputId })
    return { kind: 'ok', questions: listQuestions(store, profileId) }
  }

  /** The earlier exchanges a follow-up refers to: this profile's own saved answers, oldest first. */
  function earlierExchanges(profileId: string, earlierIds: unknown): { question: string; answer: string }[] {
    const ids = Array.isArray(earlierIds) ? earlierIds.filter((x): x is string => typeof x === 'string').slice(-MAX_EARLIER) : []
    const out: { question: string; answer: string; at: string }[] = []
    for (const id of ids) {
      const o = store.getAiOutput(id)
      if (!o || o.profileId !== profileId || o.kind !== ASK_KIND) continue
      const a = toAnswer(o)
      out.push({ question: a.question, answer: a.sentences.map((s) => s.text).join(' '), at: o.createdAt })
    }
    return out.sort((a, b) => (a.at < b.at ? -1 : a.at > b.at ? 1 : 0)).map(({ question: qq, answer }) => ({ question: qq, answer }))
  }

  async function ask(profileId: string, question: unknown, earlierIds?: unknown): Promise<AskResult> {
    const q = cleanQuestion(question)
    const version = store.aiDataVersion(profileId, ASK_KIND)
    const deletions = store.reportDeletions(profileId)
    const built = buildAskInput(store, profileId, q, now(), earlierExchanges(profileId, earlierIds))
    if (built.resultCount === 0 && built.entries.size === 0)
      return { kind: 'failed', status: failed('There is nothing in your records to ask about yet. Import and confirm a report, or add to your timeline, first.') }
    if (built.tooLong) return { kind: 'failed', status: failed('Your records are too long to send with one question. Everything else in HealthLine works as usual.') }
    // No smaller output limit here: the model's thinking counts towards it, and an answer cut short is lost.
    const res = await call({ system: ASK_SYSTEM_PROMPT, user: JSON.stringify(built.input), input: built.input, schema: ASK_OUTPUT_SCHEMA })
    if (res.kind === 'failed') return res
    if (store.reportDeletions(profileId) !== deletions) return { kind: 'failed', status: failed(REPORT_DELETED) }
    const checked = checkAnswer(res.json, new Set(built.rows.keys()), built.input, new Set(built.entries.keys()))
    if (checked.sentences.length === 0) return { kind: 'failed', status: failed('The AI answer had no statements backed by your records. Try asking another way.') }
    const body: Omit<AskAnswer, 'id' | 'model' | 'createdAt' | 'outdated'> = {
      question: q,
      sentences: checked.sentences,
      table: tableFor(checked.show, built.rows),
      answerable: checked.answerable,
      basedOnResults: built.resultCount,
      basedOnEntries: built.entries.size,
      ...(built.leftOut ? { olderLeftOut: built.leftOut } : {}),
      entries: [...new Set(checked.sentences.flatMap((x) => x.entryKeys))].map((k) => built.entries.get(k)!).filter(Boolean)
    }
    const createdAt = now().toISOString()
    const outdated = store.aiDataVersion(profileId, ASK_KIND) !== version
    const id = store.saveAiOutput({
      profileId,
      kind: ASK_KIND,
      text: JSON.stringify(body),
      model: res.model,
      input: built.input,
      evidence: checked.sentences.map((s) => ({ label: s.text, resultIds: s.resultIds, entryKeys: s.entryKeys })),
      createdAt,
      outdated
    })
    return { kind: 'ok', answer: { ...body, id, model: res.model, createdAt, outdated } }
  }

  return {
    reviewHistory,
    suggestQuestions,
    ask,
    /** The newest 20 answers, then any of `alsoIds` (answers still shown in the conversation) older than those, so
     *  every answer on screen picks up "outdated". Only this profile's own Ask answers are returned. */
    async askHistory(profileId: string, alsoIds?: unknown): Promise<AskAnswer[]> {
      const newest = store.listAiOutputs(profileId, ASK_KIND, 20)
      const seen = new Set(newest.map((o) => o.id))
      const ids = Array.isArray(alsoIds) ? alsoIds.filter((x): x is string => typeof x === 'string' && x.length > 0 && x.length <= 100).slice(0, 500) : []
      const older: StoredAiOutput[] = []
      for (const id of ids) {
        if (seen.has(id)) continue
        seen.add(id)
        const o = store.getAiOutput(id)
        if (o && o.profileId === profileId && o.kind === ASK_KIND) older.push(o)
      }
      return [...newest, ...older].map(toAnswer)
    }
  }
}

export type { DoctorQuestion }
