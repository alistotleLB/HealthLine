// The sentences the real model wrote for the demo profile on 24 Dec 2026 (tests/unit/stage5-real.test.ts), checked again
// without calling it: a change to the checks shows here which of them HealthLine still keeps. The result ids of that
// run are written as test@day. Invented demo data only.
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { buildSummaryInput } from '../../src/main/ai/input'
import { checkClaims } from '../../src/main/ai/service'
import { buildAskInput, buildQuestionsInput, buildReviewInput, checkAnswer, checkQuestions, checkReview } from '../../src/main/ai/stage5'
import { CATALOGUE } from '../../src/main/db/catalogue'
import { Store } from '../../src/main/db/store'
import { createDemoProfile } from '../support/demo'

const NOW = new Date('2026-12-24T17:00:00Z')
let store: Store
let dir: string
let p: string
/** "ldl@2026-11-28" and "note@2026-12-03" to the ids of this run. */
const ids = new Map<string, string>()

beforeAll(() => {
  mkdirSync('.test-data', { recursive: true })
  dir = mkdtempSync(join('.test-data', 'replay-'))
  store = Store.open(dir)
  store.seedCatalogue(CATALOGUE)
  p = createDemoProfile(store).id
  for (const r of store.confirmedResults(p)) ids.set(`${r.testId}@${r.collectedAt.slice(0, 10)}`, r.id)
  for (const e of buildAskInput(store, p, 'Q?', NOW).entries.values()) if (e.kind === 'note') ids.set(`note@${e.date}`, e.key)
})
afterAll(() => {
  store.close()
  rmSync(dir, { recursive: true, force: true })
})

const idOf = (key: string): string => {
  const id = ids.get(key)
  if (!id) throw new Error(`no ${key} in the demo profile`)
  return id
}
const real = (text: string): string => text.replace(/\[(\w+):([^\]]+)\]/g, (_m, kind: string, key: string) => `[${kind}:${idOf(key)}]`)

/** What the model wrote, what it cited (or the finding it was about), and what HealthLine shows: null when dropped. */
type Said = [text: string, cites: string, shown: string | null]
const sentences = (list: Said[]): { text: string; evidence: string[] }[] => list.map(([text, cites]) => ({ text: real(text), evidence: cites.split(' ').map(idOf) }))
const shown = (list: Said[]): string[] => list.flatMap(([, , s]) => (s === null ? [] : [s]))

const LDL = 'ldl@2025-03-06 ldl@2025-11-20 ldl@2026-05-12 ldl@2026-11-28'
const FERRITIN = 'ferritin@2024-06-18 ferritin@2025-03-06 ferritin@2025-11-20 ferritin@2026-05-12 ferritin@2026-11-28'
const VITAMIN_D = 'vitamin-d@2025-11-20 vitamin-d@2026-05-12 vitamin-d@2026-11-28'

const EXPLAIN: Said[] = [
  ['Your LDL cholesterol was [value:ldl@2026-11-28] on [date:ldl@2026-11-28], [status:ldl@2026-11-28].', 'ldl@2026-11-28', 'Your LDL cholesterol was 142 mg/dL on 28 Nov 2026, above the lab range.'],
  ['Your vitamin D was [value:vitamin-d@2026-11-28] on [date:vitamin-d@2026-11-28], [status:vitamin-d@2026-11-28].', 'vitamin-d@2026-11-28', 'Your vitamin D was 24 ng/mL on 28 Nov 2026, below the lab range.'],
  ['Your ferritin showed a sustained fall over 5 results and 29 months, and [rate:ferritin@2026-11-28].', FERRITIN, 'Your ferritin showed a sustained fall over 5 results and 29 months, and is falling by about 40.7 ng/mL per year.'],
  ['Your latest ferritin was [value:ferritin@2026-11-28], [status:ferritin@2026-11-28].', 'ferritin@2026-11-28', 'Your latest ferritin was 38 ng/mL, within the lab range.'],
  ['Your LDL cholesterol showed a sustained rise over 4 results and 20 months, and [rate:ldl@2026-11-28].', LDL, 'Your LDL cholesterol showed a sustained rise over 4 results and 20 months, and is rising by about 11.3 mg/dL per year.'],
  ['Since the previous report your vitamin D [change:vitamin-d@2026-11-28], which is bigger than usual day-to-day variation for that test.', 'vitamin-d@2026-05-12 vitamin-d@2026-11-28', 'Since the previous report your vitamin D rose by 5 ng/mL (26%), which is bigger than usual day-to-day variation for that test.'],
  [
    'Your haemoglobin, HDL cholesterol, triglycerides, fasting glucose, HbA1c, TSH, creatinine and ALT were within the lab range.',
    'haemoglobin@2026-11-28 hdl@2026-11-28 triglycerides@2026-11-28 glucose-fasting@2026-11-28 hba1c@2026-11-28 tsh@2026-11-28 creatinine@2026-11-28 alt@2026-11-28',
    'Your haemoglobin, HDL cholesterol, triglycerides, fasting glucose, HbA1c, TSH, creatinine and ALT were within the lab range.'
  ],
  [
    'A question for your doctor could be: what might explain the fall in ferritin, the rise in LDL cholesterol and the low vitamin D?',
    'ferritin@2026-11-28 ldl@2026-11-28 vitamin-d@2026-11-28',
    'A question for your doctor could be: what might explain the fall in ferritin, the rise in LDL cholesterol and the low vitamin D?'
  ]
]

const REVIEW: Said[] = [
  [
    'Your LDL cholesterol was above the lab range on 3 reports in a row over 12 months. The latest LDL cholesterol was [value:ldl@2026-11-28] on [date:ldl@2026-11-28], [status:ldl@2026-11-28].',
    'repeated_out_of_range:ldl',
    'Your LDL cholesterol was above the lab range on 3 reports in a row over 12 months. The latest LDL cholesterol was 142 mg/dL on 28 Nov 2026, above the lab range.'
  ],
  [
    'Your ferritin fell over 5 results and 29 months, from [value:ferritin@2024-06-18] on [date:ferritin@2024-06-18] to [value:ferritin@2026-11-28] on [date:ferritin@2026-11-28]. All 5 ferritin results were within the lab range.',
    'sustained_change:ferritin',
    'Your ferritin fell over 5 results and 29 months, from 126 ng/mL on 18 Jun 2024 to 38 ng/mL on 28 Nov 2026. All 5 ferritin results were within the lab range.'
  ],
  [
    'Your vitamin D, 25-OH was below the lab range on 3 reports in a row over 12 months. The latest vitamin D, 25-OH was [value:vitamin-d@2026-11-28] on [date:vitamin-d@2026-11-28], [status:vitamin-d@2026-11-28].',
    'repeated_out_of_range:vitamin-d',
    'Your vitamin D, 25-OH was below the lab range on 3 reports in a row over 12 months. The latest vitamin D, 25-OH was 24 ng/mL on 28 Nov 2026, below the lab range.'
  ]
]

const QUESTIONS: Said[] = [
  [
    'My LDL cholesterol was above the lab range on 3 reports in a row, and the latest was [value:ldl@2026-11-28] on [date:ldl@2026-11-28]; what does this mean for me?',
    'repeated_out_of_range:ldl',
    'My LDL cholesterol was above the lab range on 3 reports in a row, and the latest was 142 mg/dL on 28 Nov 2026; what does this mean for me?'
  ],
  [
    'My vitamin D was below the lab range on 3 reports in a row, and the latest was [value:vitamin-d@2026-11-28] on [date:vitamin-d@2026-11-28]; should anything be checked?',
    'repeated_out_of_range:vitamin-d',
    'My vitamin D was below the lab range on 3 reports in a row, and the latest was 24 ng/mL on 28 Nov 2026; should anything be checked?'
  ],
  [
    'My ferritin fell from [value:ferritin@2024-06-18] to [value:ferritin@2026-11-28] over 5 results and 29 months, all within the lab range; what could this mean, and should anything be checked?',
    'sustained_change:ferritin',
    'My ferritin fell from 126 ng/mL to 38 ng/mL over 5 results and 29 months, all within the lab range; what could this mean, and should anything be checked?'
  ]
]

const ASKS: [question: string, said: Said[]][] = [
  [
    'Which markers were flagged more than once?',
    [
      ['Your LDL cholesterol was above the lab range on 3 of 4 reports.', LDL, 'Your LDL cholesterol was above the lab range on 3 of 4 reports.'],
      ['Your latest LDL cholesterol was [value:ldl@2026-11-28] on [date:ldl@2026-11-28], [status:ldl@2026-11-28].', 'ldl@2026-11-28', 'Your latest LDL cholesterol was 142 mg/dL on 28 Nov 2026, above the lab range.'],
      ['Your Vitamin D, 25-OH was below the lab range on 3 of 3 reports.', VITAMIN_D, 'Your Vitamin D, 25-OH was below the lab range on 3 of 3 reports.'],
      ['Your latest Vitamin D, 25-OH was [value:vitamin-d@2026-11-28] on [date:vitamin-d@2026-11-28], [status:vitamin-d@2026-11-28].', 'vitamin-d@2026-11-28', 'Your latest Vitamin D, 25-OH was 24 ng/mL on 28 Nov 2026, below the lab range.']
    ]
  ],
  [
    'How has my ferritin changed over time?',
    [
      ['Your ferritin showed a sustained change: it fell over 5 results and 29 months, with no rise in between.', FERRITIN, 'Your ferritin showed a sustained change: it fell over 5 results and 29 months, with no rise in between.'],
      ['Your first ferritin was [value:ferritin@2024-06-18] on [date:ferritin@2024-06-18].', 'ferritin@2024-06-18', 'Your first ferritin was 126 ng/mL on 18 Jun 2024.'],
      ['Your latest ferritin was [value:ferritin@2026-11-28] on [date:ferritin@2026-11-28], [status:ferritin@2026-11-28] ([range:ferritin@2026-11-28]).', 'ferritin@2026-11-28', 'Your latest ferritin was 38 ng/mL on 28 Nov 2026, within the lab range (30 - 400 ng/mL).'],
      ['Since the first report, your ferritin [change_from_first:ferritin@2026-11-28].', 'ferritin@2024-06-18 ferritin@2026-11-28', 'Since the first report, your ferritin fell by 88 ng/mL (70%).'],
      ['All 5 ferritin results were within the lab range.', FERRITIN, 'All 5 ferritin results were within the lab range.'],
      // Shown with the note's own words, not the model's.
      [
        'A note from Dr Saliba on 3 Dec 2026 says ferritin was lower at each test and to recheck iron studies with the next blood test.',
        'note@2026-12-03',
        'A note from Dr Saliba on 3 Dec 2026 says: "Ferritin lower at each test. Recheck iron studies with the next blood test (invented)."'
      ]
    ]
  ],
  [
    'And the year before that?',
    [
      [
        'In 2025, the year before your latest ferritin result, your ferritin was [value:ferritin@2025-03-06] on [date:ferritin@2025-03-06], [status:ferritin@2025-03-06].',
        'ferritin@2025-03-06 ferritin@2026-11-28',
        'In 2025, the year before your latest ferritin result, your ferritin was 112 ng/mL on 6 Mar 2025, within the lab range.'
      ],
      // "Next" and "those two" point to the sentence before, which may be left out: true, but not provable alone.
      ['Your next ferritin was [value:ferritin@2025-11-20] on [date:ferritin@2025-11-20], [status:ferritin@2025-11-20].', 'ferritin@2025-11-20', null],
      ['Between those two results, your ferritin [change:ferritin@2025-11-20].', 'ferritin@2025-03-06 ferritin@2025-11-20', null],
      ['Your first ferritin in HealthLine was [value:ferritin@2024-06-18] on [date:ferritin@2024-06-18].', 'ferritin@2024-06-18', 'Your first ferritin in HealthLine was 126 ng/mL on 18 Jun 2024.']
    ]
  ],
  [
    'How much has my LDL gone up since my first test?',
    [
      [
        'Since your first LDL cholesterol result on [date:ldl@2025-03-06], your LDL cholesterol [change_from_first:ldl@2026-11-28], over 4 results and 20 months.',
        'ldl@2025-03-06 ldl@2026-11-28',
        'Since your first LDL cholesterol result on 6 Mar 2025, your LDL cholesterol rose by 20 mg/dL (16%), over 4 results and 20 months.'
      ],
      ['Your first LDL cholesterol was [value:ldl@2025-03-06] on [date:ldl@2025-03-06], [status:ldl@2025-03-06].', 'ldl@2025-03-06', 'Your first LDL cholesterol was 122 mg/dL on 6 Mar 2025, within the lab range.'],
      ['Your latest LDL cholesterol was [value:ldl@2026-11-28] on [date:ldl@2026-11-28], [status:ldl@2026-11-28].', 'ldl@2026-11-28', 'Your latest LDL cholesterol was 142 mg/dL on 28 Nov 2026, above the lab range.']
    ]
  ],
  [
    'By how much did my HbA1c change between my last two reports?',
    [
      ['Between your last two reports, your HbA1c [change:hba1c@2026-11-28].', 'hba1c@2026-05-12 hba1c@2026-11-28', 'Between your last two reports, your HbA1c rose by 0.1 %.'],
      ['Your previous HbA1c was [value:hba1c@2026-05-12] on [date:hba1c@2026-05-12], [status:hba1c@2026-05-12].', 'hba1c@2026-05-12', 'Your previous HbA1c was 5.5 % on 12 May 2026, within the lab range.'],
      ['Your latest HbA1c was [value:hba1c@2026-11-28] on [date:hba1c@2026-11-28], [status:hba1c@2026-11-28].', 'hba1c@2026-11-28', 'Your latest HbA1c was 5.6 % on 28 Nov 2026, within the lab range.']
    ]
  ]
]

describe('the recorded answers of the real model, checked again', () => {
  it('Explain this report', () => {
    const report = store.listReports(p, 'confirmed').find((r) => r.collectedAt.startsWith('2026-11-28'))!
    const b = buildSummaryInput(store, p, report.id)
    if (b.kind !== 'ok') throw new Error(b.message)
    expect(checkClaims({ sentences: sentences(EXPLAIN) }, b.resultIds, b.input).map((c) => c.text)).toEqual(shown(EXPLAIN))
  })

  const byFinding = (list: Said[], keys: string[]): { key: string; text: string }[] => list.map(([text, about]) => ({ key: keys.find((k) => k.startsWith(`${about}:`))!, text: real(text) }))

  it('Review my history', () => {
    const { input, findings } = buildReviewInput(store, p, NOW)
    expect(checkReview({ items: byFinding(REVIEW, findings.map((f) => f.key)) }, findings, input).map((x) => x.text)).toEqual(shown(REVIEW))
  })

  it('Suggest questions', () => {
    const keys = buildReviewInput(store, p, NOW).findings.map((f) => f.key)
    const q = buildQuestionsInput(store, p, keys, NOW)
    if ('error' in q) throw new Error(q.error)
    expect(checkQuestions({ questions: byFinding(QUESTIONS, keys) }, q.chosen, q.input).map((x) => x.text)).toEqual(shown(QUESTIONS))
  })

  it.each(ASKS)('Ask: %s', (question, said) => {
    const b = buildAskInput(store, p, question, NOW)
    const a = checkAnswer({ answerable: true, sentences: sentences(said), showResults: [] }, new Set(b.rows.keys()), b.input, new Set(b.entries.keys()))
    expect(a.sentences.map((s) => s.text)).toEqual(shown(said))
  })

  it('32 of the 34 sentences are kept', () => {
    const all = [EXPLAIN, REVIEW, QUESTIONS, ...ASKS.map(([, said]) => said)].flat()
    expect([all.length, shown(all).length]).toEqual([34, 32])
  })
})
