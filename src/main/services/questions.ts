// Stage 5 "Questions for my doctor": the person's own ordered list. AI drafts arrive through the AI service;
// everything here is plain storage with checks. Stage 6's visit PDF reads listQuestions.
import type { DoctorQuestion } from '../../shared/types'
import { isCurrent } from '../ai/saved'
import { findingsNow, testIdOfKey } from '../ai/stage5'
import type { Store } from '../db/store'

const MAX = 300

export function listQuestions(store: Store, profileId: string): DoctorQuestion[] {
  let now: Map<string, unknown> | null = null
  return store.listQuestions(profileId).map((q) => {
    const shown = { id: q.id, text: q.text, source: q.source, findingKey: q.findingKey, position: q.position, updatedAt: q.updatedAt }
    // An AI draft nobody touched holds values. Once its results changed, or an older HealthLine checked it, the list
    // and the doctor's report show HealthLine's own question in its place, which has none (third review, 24 Dec 2026).
    if (q.source !== 'ai' || fits(store, q, (now ??= findingsNow(store, profileId)))) return shown
    return { ...shown, text: ownWording(store, q.findingKey), source: 'person' as const }
  })
}

/** True when a draft's wording was checked by this HealthLine, from what its finding still says. */
function fits(store: Store, q: { findingKey: string | null; aiOutputId: string | null }, now: Map<string, unknown>): boolean {
  const saved = q.aiOutputId ? store.getAiOutput(q.aiOutputId) : null
  if (!saved || !q.findingKey || !isCurrent(saved)) return false
  const findings = (JSON.parse(saved.inputJson) as { findings?: { key?: unknown }[] }).findings
  const from = Array.isArray(findings) ? findings.find((f) => f.key === q.findingKey) : undefined
  return from !== undefined && JSON.stringify(from) === JSON.stringify(now.get(q.findingKey))
}

/** The question HealthLine writes itself when AI is off (VisitScreen). */
function ownWording(store: Store, findingKey: string | null): string {
  const id = testIdOfKey(findingKey)?.replace(/^calc:/, '')
  const test = id ? store.listTests().find((t) => t.id === id) : undefined
  return test ? `Could we talk about my ${test.name} results?` : 'Could we talk about my results?'
}

function clean(text: unknown): string {
  const s = typeof text === 'string' ? text.replace(/\s+/g, ' ').trim() : ''
  if (!s) throw new Error('Type the question first.')
  if (s.length > MAX) throw new Error(`Keep each question under ${MAX} characters.`)
  return s
}

function profileOf(store: Store, id: unknown): string {
  const p = typeof id === 'string' ? store.questionProfile(id) : null
  if (!p) throw new Error('That question no longer exists.')
  return p
}

export function addQuestion(store: Store, profileId: string, text: unknown, findingKey: unknown): DoctorQuestion[] {
  if (!store.getProfile(profileId)) throw new Error('That profile does not exist.')
  store.addQuestion({ profileId, text: clean(text), source: 'person', findingKey: typeof findingKey === 'string' ? findingKey : null })
  return listQuestions(store, profileId)
}

export function updateQuestion(store: Store, id: unknown, text: unknown): DoctorQuestion[] {
  const p = profileOf(store, id)
  const said = clean(text)
  // Saved without a change: it stays the draft it was.
  if (listQuestions(store, p).find((q) => q.id === id)?.text !== said) store.updateQuestion(id as string, said)
  return listQuestions(store, p)
}

export function removeQuestion(store: Store, id: unknown): DoctorQuestion[] {
  const p = profileOf(store, id)
  store.removeQuestion(id as string)
  return listQuestions(store, p)
}

export function moveQuestion(store: Store, id: unknown, by: unknown): DoctorQuestion[] {
  const p = profileOf(store, id)
  if (by !== -1 && by !== 1) throw new Error('A question moves one place up or down.')
  store.moveQuestion(id as string, by)
  return listQuestions(store, p)
}
