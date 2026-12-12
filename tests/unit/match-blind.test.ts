// Blind measurement of test matching (Stage 3). The cases in fixtures/match-blind.json were written by a helper that
// saw only the catalogue's ids and names, never the matcher or its aliases. Wrong = a certain match to the wrong test
// (or to any test when the name is ambiguous or not in the catalogue); that must be 0. A name HealthLine is unsure of
// is asked (with the AI's suggestion when a key is set), which is safe but costs Ali a click.
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { matchTest } from '../../src/core/match'
import { CATALOGUE } from '../../src/main/db/catalogue'

interface Case { label: string; unit: string | null; section: string | null; lang: 'en' | 'fr'; expect: string; why: string }
const CASES: Case[] = JSON.parse(readFileSync(join(__dirname, 'fixtures', 'match-blind.json'), 'utf8'))

export function score() {
  const out = { right: 0, wrong: [] as string[], askedWithIt: 0, askedWithout: [] as string[], none: { ok: 0 }, ask: { ok: 0 } }
  for (const c of CASES) {
    const m = matchTest(c.label, CATALOGUE, [], { unit: c.unit, section: c.section })
    const tag = `${c.lang} "${c.label}" [${c.unit ?? '-'}|${c.section ?? '-'}] -> ${m.testId ?? `? (${m.candidates.map((x) => x.testId).join(',')})`}, expected ${c.expect}`
    if (c.expect === 'none' || c.expect === 'ask') {
      if (m.testId) out.wrong.push(tag)
      else out[c.expect].ok++
    } else if (m.testId === c.expect) out.right++
    else if (m.testId) out.wrong.push(tag)
    else if (m.candidates.some((x) => x.testId === c.expect)) out.askedWithIt++
    else out.askedWithout.push(tag)
  }
  return out
}

describe('blind test-name set', () => {
  it('never matches a name to the wrong test', () => {
    const s = score()
    const named = CASES.filter((c) => c.expect !== 'none' && c.expect !== 'ask').length
    console.log(`BLIND ${CASES.length} cases: right ${s.right}/${named}, wrong ${s.wrong.length}, asked with the right test offered ${s.askedWithIt}, asked without it ${s.askedWithout.length}, none ok ${s.none.ok}, ask ok ${s.ask.ok}`)
    for (const w of s.wrong) console.log(`WRONG ${w}`)
    for (const w of s.askedWithout) console.log(`MISS ${w}`)
    expect(s.wrong).toEqual([])
    // Before Stage 3 tuning: 243 right, 8 wrong. After: 248 right, 0 wrong (2026-12-12).
    expect(s.right).toBeGreaterThanOrEqual(240)
  })
})
