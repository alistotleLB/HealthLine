// Saved AI wording is only as good as the checks it passed. The exact input is saved with every output and holds a
// version, so wording checked by an older HealthLine is recognised and treated as outdated (audit A18): the screens say
// so and offer a new one, and the doctor's report uses HealthLine's own current sentence.
import type { StoredAiOutput } from '../db/store'
import { SUMMARY_INPUT_SCHEMA, SUMMARY_INPUT_VERSION } from './input'
import { ASK_PROMPT_VERSION, ASK_SCHEMA, QUESTIONS_SCHEMA, REVIEW_SCHEMA, STAGE5_PROMPT_VERSION } from './stage5'

// A function: these files import each other, so the versions are read when needed, not while loading.
const versions = (): Record<string, number> => ({
  [SUMMARY_INPUT_SCHEMA]: SUMMARY_INPUT_VERSION,
  [REVIEW_SCHEMA]: STAGE5_PROMPT_VERSION,
  [QUESTIONS_SCHEMA]: STAGE5_PROMPT_VERSION,
  [ASK_SCHEMA]: ASK_PROMPT_VERSION
})

/** True when a saved output was written and checked with this HealthLine's input and checks. */
export function isCurrent(o: Pick<StoredAiOutput, 'inputJson'>): boolean {
  try {
    const input = JSON.parse(o.inputJson) as { schema?: unknown; version?: unknown } | null
    if (typeof input?.schema !== 'string') return false
    const now = versions()[input.schema]
    return now !== undefined && now === input.version
  } catch {
    return false
  }
}
