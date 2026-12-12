// Stage 5 "Questions for my doctor": the person's own ordered list. AI drafts arrive through the AI service;
// everything here is plain storage with checks. Stage 6's visit PDF reads listQuestions.
import type { DoctorQuestion } from '../../shared/types'
import type { Store } from '../db/store'

const MAX = 300

export function listQuestions(store: Store, profileId: string): DoctorQuestion[] {
  return store.listQuestions(profileId).map((q) => ({ id: q.id, text: q.text, source: q.source, findingKey: q.findingKey, position: q.position, updatedAt: q.updatedAt }))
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
  store.updateQuestion(id as string, clean(text))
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
