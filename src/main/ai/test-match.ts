// AI suggestion of which known test a printed name is (N-020: "AI suggests, I confirm").
// Only the printed test names, units and section headings are sent: no values, dates or patient details. The answer
// is a suggestion: HealthLine pre-selects it on Review and Ali confirms it with one click; nothing is added on it.
import { suggestionFits, type ReportSamples } from '../../core/sample'
import type { TestDef } from '../../shared/types'
import { STANDIN_MODEL } from './providers'
import type { AiModelProvider } from './types'

export interface MatchQuestion {
  /** The printed name, exactly as printed. */
  label: string
  unit: string | null
  section: string | null
  /** HealthLine's own closest tests, best first. */
  candidates: string[]
  /** The sample printed for the row, and the samples the report names. Never sent: the answer is checked against them. */
  specimen?: string | null
  report?: ReportSamples | null
}

/** Per question, in order: the suggested test id, 'none' when the AI says no known test fits, or null for no suggestion. */
export type MatchAnswers = (string | 'none' | null)[]

export const MATCH_SYSTEM_PROMPT = [
  'You match the test names a medical laboratory printed on a report to a fixed list of tests.',
  'For each printed name, answer with the id of the one test in the list it names, or null when no test in the list is that measurement.',
  'Use only ids from the list. Do not guess: answer null when unsure.',
  'Keep clinically distinct measurements apart: total vs free, absolute count vs percentage, blood vs urine vs semen vs stool, fasting vs random glucose, high-sensitivity vs standard assays, IgG vs IgM.',
  'The unit and section heading help: a % unit is a percentage; a urine, semen or stool section is a test of that specimen, never a blood test.',
  'Names may be in English or French, abbreviated or misspelled.'
].join(' ')

export const MATCH_OUTPUT_SCHEMA: Record<string, unknown> = {
  type: 'object',
  properties: {
    matches: {
      type: 'array',
      items: {
        type: 'object',
        properties: { n: { type: 'integer' }, testId: { type: ['string', 'null'] } },
        required: ['n', 'testId'],
        additionalProperties: false
      }
    }
  },
  required: ['matches'],
  additionalProperties: false
}

const FAMILY = new Set(['glucose-fasting', 'glucose-random', 'insulin-fasting'])

/** Questions worth asking: never the fasting/random glucose choice, which only the report can settle. */
export function askable(q: MatchQuestion): boolean {
  return q.candidates.length > 0 && !q.candidates.every((c) => FAMILY.has(c))
}

/**
 * Asks the model which known test each printed name is. Returns null when the AI is not available or the answer
 * is unusable (the rows then wait with HealthLine's own candidates, as before). A test measured in another sample than
 * the row's is no suggestion: that row keeps its own question.
 */
export async function suggestTests(questions: MatchQuestion[], catalogue: TestDef[], provider: AiModelProvider, standIn = false): Promise<MatchAnswers | null> {
  if (questions.length === 0) return []
  const fits = (q: MatchQuestion, id: string): boolean => {
    const test = catalogue.find((t) => t.id === id)
    return !test || suggestionFits(q, q.report ?? null, test.specimen)
  }
  // Deterministic: HealthLine's best candidate.
  if (standIn || provider.model === STANDIN_MODEL) return questions.map((q) => (q.candidates.length === 0 ? 'none' : (q.candidates.find((c) => fits(q, c)) ?? null)))
  try {
    const st = await provider.status()
    if (st.state !== 'ready') return null
    const tests = catalogue.filter((t) => !t.own).map((t) => ({ id: t.id, name: t.name, unit: t.defaultUnit, specimen: t.specimen }))
    const input = { tests, printed: questions.map((q, n) => ({ n, name: q.label, unit: q.unit, section: q.section })) }
    const res = await provider.generate({
      system: MATCH_SYSTEM_PROMPT,
      user: JSON.stringify(input),
      input,
      schema: MATCH_OUTPUT_SCHEMA,
      maxTokens: 4000
    })
    if (res.kind === 'failed') return null
    const answers = parseMatches(res.json, questions, new Set(tests.map((t) => t.id)))
    return answers?.map((a, n) => (a && a !== 'none' && !fits(questions[n], a) ? null : a)) ?? null
  } catch {
    return null
  }
}

/** Strict reading of the answer: every question answered once, only known ids, never a glucose-family pick. */
export function parseMatches(json: unknown, questions: MatchQuestion[], ids: Set<string>): MatchAnswers | null {
  const list = (json as { matches?: unknown } | null)?.matches
  if (!Array.isArray(list)) return null
  const out: MatchAnswers = questions.map((): string | 'none' | null => null)
  const seen = new Set<number>()
  for (const m of list) {
    const n = (m as { n?: unknown }).n
    const id = (m as { testId?: unknown }).testId
    if (typeof n !== 'number' || !Number.isInteger(n) || n < 0 || n >= questions.length || seen.has(n)) return null
    if (id !== null && (typeof id !== 'string' || !ids.has(id))) return null
    seen.add(n)
    // A fasting/random glucose pick is never taken from the model: the row keeps asking.
    out[n] = id === null ? 'none' : FAMILY.has(id as string) ? null : (id as string)
  }
  return seen.size === questions.length ? out : null
}
