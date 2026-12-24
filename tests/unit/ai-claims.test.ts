// Third review round (24 Dec 2026): a sentence is kept only when every claim in it is known and proven. The same
// records are asked through Ask, a report summary, a review and a doctor question, so all four are checked alike.
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { buildSummaryInput } from '../../src/main/ai/input'
import { checkClaims } from '../../src/main/ai/service'
import { buildAskInput, buildQuestionsInput, buildReviewInput, checkAnswer, checkQuestions, checkReview } from '../../src/main/ai/stage5'
import { CATALOGUE } from '../../src/main/db/catalogue'
import { Store } from '../../src/main/db/store'
import { addMeasurement } from '../../src/main/services/timeline'

const NOW = new Date('2026-12-13T12:00:00Z')
let store: Store
let dir: string
let p: string
/** Result ids by short name: g = glucose 150 H, 120 H, 88; l = LDL 100, 104, 107, 110; c = creatinine 1 (serum), 2 (plasma);
 *  t = TSH at 08:00 and 16:00 of one day; f = ferritin 126, 80, 61, 38 (a sustained fall); h = HDL 50, 48. */
const id: Record<string, string> = {}
const reports: Record<string, string> = {}

function report(name: string, at: string, rows: [string, string, number, string, string, number | null, number | null, string?][]): void {
  const reportId = store.createReport({ profileId: p, labName: 'Lab', collectedAt: at, status: 'pending_review', sourceKind: 'pdf' })
  rows.forEach(([key, testId, value, unit, refText, refLow, refHigh, specimen], position) => {
    id[key] = store.addResult({ reportId, testId, reportedName: CATALOGUE.find((t) => t.id === testId)!.name, reportedText: String(value), value, unit, refText, refLow, refHigh, specimen: specimen ?? null, position, status: 'pending' })
  })
  store.confirmReport(reportId)
  reports[name] = reportId
}

beforeAll(() => {
  mkdirSync('.test-data', { recursive: true })
  dir = mkdtempSync(join('.test-data', 'claims-'))
  store = Store.open(dir)
  store.seedCatalogue(CATALOGUE)
  p = store.createProfile({ name: 'P', dateOfBirth: '1984-01-01', sex: 'male' }).id
  const glucose = (key: string, v: number) => [key, 'glucose-fasting', v, 'mg/dL', '70 - 99', 70, 99] as [string, string, number, string, string, number, number]
  const ldl = (key: string, v: number) => [key, 'ldl', v, 'mg/dL', '<130', null, 130] as [string, string, number, string, string, null, number]
  const ferritin = (key: string, v: number) => [key, 'ferritin', v, 'ng/mL', '30 - 400', 30, 400] as [string, string, number, string, string, number, number]
  const crea = (key: string, v: number, s: string) => [key, 'creatinine', v, 'mg/dL', '0.7 - 1.3', 0.7, 1.3, s] as [string, string, number, string, string, number, number, string]
  report('a', '2025-03-02T08:00:00', [glucose('g1', 150), ldl('l1', 100), ferritin('f1', 126)])
  report('b', '2025-11-20T08:00:00', [glucose('g2', 120), ldl('l2', 104), ferritin('f2', 80), crea('c1', 1, 'serum'), ['h1', 'hdl', 50, 'mg/dL', '>40', 40, null]])
  report('c', '2026-02-10T08:00:00', [ldl('l3', 107), ferritin('f3', 61)])
  report('d', '2026-04-10T08:00:00', [glucose('g3', 88), ldl('l4', 110), ferritin('f4', 38), crea('c2', 2, 'plasma'), ['h2', 'hdl', 48, 'mg/dL', '>40', 40, null], ['t1', 'tsh', 2.1, 'mIU/L', '0.4 - 4', 0.4, 4]])
  report('e', '2026-04-10T16:00:00', [['t2', 'tsh', 3.2, 'mIU/L', '0.4 - 4', 0.4, 4]])
  addMeasurement(store, p, { kind: 'weight', value: '82.4', value2: null, measuredOn: '2026-01-10', note: null })
  addMeasurement(store, p, { kind: 'weight', value: '84', value2: null, measuredOn: '2026-03-10', note: null })
})

afterAll(() => {
  store.close()
  rmSync(dir, { recursive: true, force: true })
})

/** "[value:g3]" with a short name becomes the real id. */
const real = (text: string): string => text.replace(/\[(\w+):(\w+)\]/g, (_m, kind: string, key: string) => `[${kind}:${id[key]}]`)
const ids = (keys: string): string[] => keys.split(' ').map((k) => id[k])

function ask(text: string, keys: string): string | null {
  const b = buildAskInput(store, p, 'Q?', NOW)
  return checkAnswer({ answerable: true, sentences: [{ text: real(text), evidence: ids(keys) }], showResults: [] }, new Set(b.rows.keys()), b.input, new Set(b.entries.keys())).sentences.find((s) => s.resultIds.length)?.text ?? null
}
function summary(text: string, keys: string, name = 'd'): string | null {
  const b = buildSummaryInput(store, p, reports[name])
  if (b.kind !== 'ok') throw new Error(b.message)
  return checkClaims({ sentences: [{ text: real(text), evidence: ids(keys) }] }, b.resultIds, b.input)[0]?.text ?? null
}
/** The review sentence and the doctor question for ferritin's sustained fall. */
function finding(text: string, question = false): string | null {
  const { input, findings } = buildReviewInput(store, p, NOW)
  const f = findings.find((x) => x.testId === 'ferritin' && x.kind === 'sustained_change')!
  if (!question) return checkReview({ items: [{ key: f.key, text: real(text) }] }, findings, input)[0]?.text ?? null
  const q = buildQuestionsInput(store, p, [f.key], NOW)
  if ('error' in q) throw new Error(q.error)
  return checkQuestions({ questions: [{ key: f.key, text: real(text) }] }, q.chosen, q.input)[0]?.text ?? null
}

/** Sentences about results of report d and before it: dropped by Ask and by the report's summary. */
const FALSE: [string, string][] = [
  // An invented or unknown test name (Astra 15).
  ['Your potassium was [value:c2].', 'c2'],
  ['Your T4 was [value:t2].', 't2'],
  ['Your LDL was [value:l4] and so was your potassium.', 'l4'],
  // A status turned round (Astra 16).
  ['Your glucose is above normal.', 'g3'],
  ['Your glucose is below normal.', 'g3'],
  ['Your glucose is higher than normal.', 'g3'],
  ['Your glucose is over the normal range.', 'g3'],
  ['Your glucose was slightly high.', 'g3'],
  ['Your glucose is borderline.', 'g3'],
  ['Your glucose is well within the lab range.', 'g3'],
  ['Your glucose is close to the upper limit.', 'g3'],
  ['Your glucose is healthy.', 'g3'],
  ['Your glucose results are abnormal.', 'g3'],
  // False trends and quantifiers (Astra 17).
  ['Your glucose shows an increase.', 'g1 g3'],
  ['There was an increase in your glucose.', 'g1 g3'],
  ['Glucose is higher now.', 'g1 g3'],
  ['Your glucose is up.', 'g1 g3'],
  ['Your glucose is trending upwards.', 'g1 g3'],
  ['Your glucose was always [status:g3].', 'g3'],
  ['Your glucose was never above the lab range.', 'g3'],
  ['All your glucose results were within the lab range.', 'g3'],
  ['Your glucose has stayed within the lab range.', 'g3'],
  ['Your glucose is still within the lab range.', 'g3'],
  ['Every glucose result was [status:g3].', 'g3'],
  ['Your glucose has been stable.', 'g1 g3'],
  ['Your glucose has improved.', 'g1 g3'],
  ['Your LDL fell steadily.', 'l1 l4'],
  ['Your LDL and glucose both rose.', 'l1 l4 g1 g3'],
  // Compared across a change of sample type (Astra 18, Sol 7).
  ['Creatinine rose from [value:c1] to [value:c2].', 'c1 c2'],
  ['Your creatinine was [value:c2], higher than [value:c1].', 'c1 c2'],
  ['Your creatinine has risen.', 'c1 c2'],
  ['There was a rise in your creatinine.', 'c1 c2'],
  ['Your highest creatinine was [value:c2].', 'c2 c1'],
  // Right value, wrong date (Sol 9).
  ['Your June LDL was [value:l4].', 'l4'],
  ['Your LDL was [value:l4] in May.', 'l4'],
  ['Your LDL was [value:l4] last year.', 'l4'],
  ['Your LDL was [value:l4] a few months ago.', 'l4'],
  // Borrowed counts and made-up sizes (Sol 10).
  ['Your 4 glucose results were [value:g1], [value:g2] and [value:g3].', 'g1 g2 g3 l4'],
  ['Your records hold 4 glucose results and your LDL was [value:l4].', 'g3 l4'],
  ['Your glucose was tested 4 times.', 'g3 l4'],
  ['Your glucose was above the lab range on 3 reports.', 'g1 g2 g3 l4'],
  ['Your glucose was high twice in a row, on the last 2 reports.', 'g1 g2 g3'],
  ['Your LDL doubled.', 'l1 l4'],
  ['Your LDL rose sharply.', 'l1 l4'],
  ['Your LDL nearly doubled from [value:l1] to [value:l4].', 'l1 l4'],
  ['Your LDL rose slightly.', 'l1 l4'],
  ['Your LDL rose by a third.', 'l1 l4'],
  ['Your LDL [change:l4] over 11 months.', 'l3 l4'],
  // A second unit (Sol 11).
  ['Your LDL was [value:l4] mg/mL.', 'l4'],
  ['Your LDL was [value:l4] mg/dL mg/mL.', 'l4'],
  ['Your LDL was [value:l4] %.', 'l4'],
  // Advice, diagnosis and cause beside a cited result (Astra 20, Sol 8).
  ['Reduce metformin.', 'g3'],
  ['Your glucose was [value:g3]. Reduce metformin.', 'g3'],
  ['A statin is indicated.', 'l4'],
  ['Your glucose of [value:g3] rules out diabetes.', 'g3'],
  ['You do not have diabetes.', 'g3'],
  ['Your LDL was [value:l4], which is a risk for your heart.', 'l4'],
  ['Your LDL was [value:l4], which is nothing to worry about.', 'l4'],
  ['More fibre is the answer to your LDL.', 'l4'],
  ['Metformin 500 mg suits your glucose.', 'g3'],
  // Plain words that would carry a claim.
  ['Your results were all normal.', 'g3'],
  ['Your LDL has been within the lab range for years.', 'l4'],
  ['Your glucose was [status:g3] for 13 months.', 'g1 g3'],
  ['Your glucose fell since your LDL rose.', 'g1 g3 l1 l4'],
  ['Your LDL was [value:l4] on your first report.', 'l4'],
  ['Your LDL was [value:l4] and then [value:l1].', 'l1 l4'],
  ['Between 20 Nov 2025 and 10 Apr 2026 your LDL rose from [value:l1] to [value:l4].', 'l1 l4'],
  ['The change in your LDL was [value:l4].', 'l4'],
  ['Your LDL was [value:l4] higher than your first result.', 'l1 l4'],
  ['Your LDL was over [value:l1].', 'l1'],
  ['Your glucose was high in 2025 and 2026.', 'g1 g3'],
  ['Your LDL has come back within the lab range.', 'l4'],
  ['Your glucose and LDL were tested on 10 Feb 2026.', 'g3 l3']
]

/** Ordinary true sentences: kept, and filled in. */
const TRUE: [string, string, string][] = [
  ['Your glucose, LDL and ferritin were all within the lab range on 10 Apr 2026.', 'g3 l4 f4', 'Your glucose, LDL and ferritin were all within the lab range on 10 Apr 2026.'],
  ['Your fasting glucose was above the lab range on 2 of 3 reports.', 'g1 g2', 'Your fasting glucose was above the lab range on 2 of 3 reports.'],
  ['Your glucose is now within the lab range.', 'g3', 'Your glucose is now within the lab range.'],
  ['Your LDL is still within the lab range.', 'l4', 'Your LDL is still within the lab range.'],
  ['Your LDL was never above the lab range.', 'l4', 'Your LDL was never above the lab range.'],
  ['All 4 of your LDL results were within the lab range.', 'l1 l2 l3 l4', 'All 4 of your LDL results were within the lab range.'],
  ['Your LDL has stayed within the lab range since 2 Mar 2025.', 'l1 l4', 'Your LDL has stayed within the lab range since 2 Mar 2025.'],
  ['Your glucose fell from [value:g1] on [date:g1] to [value:g3] on [date:g3].', 'g1 g3', 'Your glucose fell from 150 mg/dL on 2 Mar 2025 to 88 mg/dL on 10 Apr 2026.'],
  ['There was a fall in your glucose between 2 Mar 2025 and 10 Apr 2026.', 'g1 g3', 'There was a fall in your glucose between 2 Mar 2025 and 10 Apr 2026.'],
  ['Glucose is lower now than on 2 Mar 2025.', 'g1 g3', 'Glucose is lower now than on 2 Mar 2025.'],
  ['Over 4 results and 13 months, your ferritin fell from [value:f1] to [value:f4].', 'f1 f4', 'Over 4 results and 13 months, your ferritin fell from 126 ng/mL to 38 ng/mL.'],
  ['Your ferritin has fallen at every test.', 'f1 f2 f3 f4', 'Your ferritin has fallen at every test.'],
  ['Your April LDL was [value:l4].', 'l4', 'Your April LDL was 110 mg/dL.'],
  ['Your LDL was tested 4 times between 2 Mar 2025 and 10 Apr 2026.', 'l1 l4', 'Your LDL was tested 4 times between 2 Mar 2025 and 10 Apr 2026.'],
  ['Your lowest ferritin was [value:f4] and your highest was [value:f1].', 'f1 f4', 'Your lowest ferritin was 38 ng/mL and your highest was 126 ng/mL.'],
  ['Neither your LDL nor your HDL was below the lab range.', 'l4 h2', 'Neither your LDL nor your HDL was below the lab range.'],
  ['Your creatinine was [value:c1] on [date:c1] and [value:c2] on [date:c2].', 'c1 c2', 'Your creatinine was 1 mg/dL on 20 Nov 2025 and 2 mg/dL on 10 Apr 2026.'],
  ['Your creatinine was [value:c2], [status:c2]; HealthLine does not give a change for this result.', 'c2', 'Your creatinine was 2 mg/dL, above the lab range; HealthLine does not give a change for this result.'],
  ['It may be worth asking your doctor what the fall in your ferritin means.', 'f1 f4', 'It may be worth asking your doctor what the fall in your ferritin means.'],
  ['Your glucose was above the lab range on 2 Mar 2025 and 20 Nov 2025.', 'g1 g2', 'Your glucose was above the lab range on 2 Mar 2025 and 20 Nov 2025.'],
  ['Your LDL was [value:l1] and then [value:l4].', 'l1 l4', 'Your LDL was 100 mg/dL and then 110 mg/dL.'],
  ['Your records hold 3 glucose results, 2 of them above the lab range.', 'g1 g2 g3', 'Your records hold 3 glucose results, 2 of them above the lab range.'],
  ['Your last three glucose results were [value:g1], [value:g2] and [value:g3].', 'g1 g2 g3', 'Your last three glucose results were 150 mg/dL, 120 mg/dL and 88 mg/dL.'],
  ['Your latest HDL was [value:h2], down from [value:h1] on 20 Nov 2025.', 'h1 h2', 'Your latest HDL was 48 mg/dL, down from 50 mg/dL on 20 Nov 2025.']
]

describe('claims about results: unknown or unproven wording is dropped', () => {
  it.each(FALSE)('drops "%s"', (text, keys) => {
    expect(ask(text, keys)).toBeNull()
    expect(summary(text, keys)).toBeNull()
  })

  it.each(TRUE)('keeps "%s"', (text, keys, filled) => {
    expect(ask(text, keys)).toBe(filled)
    expect(summary(text, keys)).toBe(filled)
  })

  // Astra 19, Sol 9: 08:00 and 16:00 of one day.
  it('the latest of two results on one day is the later one', () => {
    for (const say of [(t: string, k: string) => ask(t, k), (t: string, k: string) => summary(t, k, 'd')]) {
      expect(say('Your latest TSH was [value:t1].', 't1')).toBeNull()
      expect(say('Your TSH is [value:t1].', 't1')).toBeNull()
    }
    expect(ask('Your latest TSH was [value:t2].', 't2')).toBe('Your latest TSH was 3.2 mIU/L.')
    expect(ask('Your TSH rose from [value:t1] to [value:t2].', 't1 t2')).toBe('Your TSH rose from 2.1 mIU/L to 3.2 mIU/L.')
    expect(ask('Your TSH fell from [value:t2] to [value:t1].', 't1 t2')).toBeNull()
    expect(summary('Your latest TSH was [value:t2].', 't2', 'e')).toBe('Your latest TSH was 3.2 mIU/L.')
  })

  it('a review sentence and a doctor question are held to the same checks', () => {
    for (const text of [
      'Ferritin doubled.', 'Ferritin rose over 4 results.', 'Ferritin fell slightly.', 'Your June ferritin was [value:f4].', 'Ferritin is below normal.', 'Your potassium was [value:f4].',
      'Ferritin was tested 7 times.', 'Ferritin was always low.', 'Iron tablets are indicated.', 'Ferritin fell from [value:f1] to [value:f4], which suggests iron deficiency.', 'Your latest ferritin was [value:f3].'
    ]) {
      expect(finding(text), text).toBeNull()
      expect(finding(`${text} What does this mean?`, true), text).toBeNull()
    }
    expect(finding('Ferritin fell from [value:f1] to [value:f4] over 4 results and 13 months, with no rise in between.')).toBe('Ferritin fell from 126 ng/mL to 38 ng/mL over 4 results and 13 months, with no rise in between.')
    expect(finding('Your ferritin has gone down at every test, and all of them were within the lab range.')).not.toBeNull()
    expect(finding('My ferritin fell from [value:f1] to [value:f4]. What could cause this, and should it be checked again?', true)).not.toBeNull()
    expect(finding('Is the fall in my ferritin from [value:f1] to [value:f4] something to look into?', true)).not.toBeNull()
    expect(finding('Why did my ferritin rise?', true)).toBeNull()
    expect(finding('Should my low ferritin be treated?', true)).toBeNull()
  })

  it('a measurement that went up is proven from the two that are cited', () => {
    const b = buildAskInput(store, p, 'Q?', NOW)
    const [w1, w2] = [...b.entries.values()].filter((e) => e.kind === 'measurement').sort((x, y) => (x.date < y.date ? -1 : 1)).map((e) => e.key)
    const say = (text: string, evidence: string[]) => checkAnswer({ answerable: true, sentences: [{ text, evidence }], showResults: [] }, new Set(b.rows.keys()), b.input, new Set(b.entries.keys())).sentences[0]?.text ?? null
    expect(say('Your weight increased from 82.4 kg on 10 Jan 2026 to 84 kg on 10 Mar 2026.', [w1, w2])).not.toBeNull()
    expect(say('Your weight decreased.', [w1, w2])).toBeNull()
    expect(say('Your weight was 84 kg on 10 Jan 2026.', [w1, w2])).toBeNull()
  })
})
