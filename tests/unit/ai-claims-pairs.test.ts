// Which results a sentence means ("between your last two reports", "since your first result", "3 reports in a row over
// 12 months", "the year before your latest result"), a question for the doctor and a doctor's note: each wording the
// real model used is kept when it is true, and dropped as soon as one part of it is not (24 Dec 2026).
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { buildSummaryInput } from '../../src/main/ai/input'
import { checkClaims } from '../../src/main/ai/service'
import { buildAskInput, buildReviewInput, CANT_ADVISE, checkAnswer, checkReview } from '../../src/main/ai/stage5'
import { CATALOGUE } from '../../src/main/db/catalogue'
import { Store } from '../../src/main/db/store'
import { addEvent, addMedicine } from '../../src/main/services/timeline'
import { createDemoProfile } from '../support/demo'

const NOW = new Date('2026-12-24T17:00:00Z')
let store: Store
let dir: string
/** The demo profile, and an invented one whose sample types change, whose newest report holds one test and whose
 *  glucose and LDL came back into range. */
let demo: string
let other: string
/** Result ids by short name: "ldl5" is the demo LDL of the fifth report; in the other profile "c3" and so on. */
const id: Record<string, string> = {}
const reportOf: Record<string, string> = {}

const DEMO_DAYS = ['2024-06-18', '2025-03-06', '2025-11-20', '2026-05-12', '2026-11-28']
const SHORT: Record<string, string> = { ldl: 'ldl', ferritin: 'fer', 'vitamin-d': 'vit', hba1c: 'a1c', tsh: 'tsh' }

beforeAll(() => {
  mkdirSync('.test-data', { recursive: true })
  dir = mkdtempSync(join('.test-data', 'pairs-'))
  store = Store.open(dir)
  store.seedCatalogue(CATALOGUE)
  demo = createDemoProfile(store).id
  for (const r of store.confirmedResults(demo)) if (SHORT[r.testId ?? '']) id[SHORT[r.testId!] + (DEMO_DAYS.indexOf(r.collectedAt.slice(0, 10)) + 1)] = r.id
  for (const r of store.listReports(demo, 'confirmed')) reportOf[`demo${DEMO_DAYS.indexOf(r.collectedAt.slice(0, 10)) + 1}`] = r.id

  other = store.createProfile({ name: 'P', dateOfBirth: '1984-01-01', sex: 'male' }).id
  type Row = [key: string, testId: string, value: number, unit: string, refText: string, refLow: number | null, refHigh: number | null, specimen: string]
  const crea = (key: string, v: number, s: string): Row => [key, 'creatinine', v, 'mg/dL', '0.7 - 1.3', 0.7, 1.3, s]
  const ldl = (key: string, v: number): Row => [key, 'ldl', v, 'mg/dL', '< 130', null, 130, 'serum']
  const glucose = (key: string, v: number): Row => [key, 'glucose-fasting', v, 'mg/dL', '70 - 99', 70, 99, 'serum']
  const hdl = (key: string, v: number, s: string): Row => [key, 'hdl', v, 'mg/dL', '> 40', 40, null, s]
  const report = (at: string, rows: Row[]): void => {
    const reportId = store.createReport({ profileId: other, labName: 'Lab', collectedAt: at, status: 'pending_review', sourceKind: 'pdf' })
    rows.forEach(([key, testId, value, unit, refText, refLow, refHigh, specimen], position) => {
      id[key] = store.addResult({ reportId, testId, reportedName: CATALOGUE.find((t) => t.id === testId)!.name, reportedText: String(value), value, unit, refText, refLow, refHigh, specimen, position, status: 'pending' })
    })
    store.confirmReport(reportId)
  }
  report('2025-01-10T08:00:00', [crea('c1', 0.9, 'serum'), glucose('g1', 110)])
  report('2025-06-10T08:00:00', [crea('c2', 1.0, 'plasma'), glucose('g2', 120), ldl('l2', 140)])
  report('2025-12-10T08:00:00', [crea('c3', 1.2, 'plasma'), glucose('g3', 130), ldl('l3', 150)])
  report('2026-06-10T08:00:00', [glucose('g4', 90), ldl('l4', 120), hdl('h4', 50, 'serum')])
  report('2026-12-01T08:00:00', [hdl('h5', 55, 'plasma')])
  const note = (title: string, startsOn: string, details: string): void => void addEvent(store, other, { kind: 'note', title, startsOn, endsOn: null, details })
  note('Dr Haddad', '2025-12-15', 'LDL not high enough to treat.')
  note('Dr Nassar', '2025-12-16', 'Glucose is high. Stop sugar and start metformin.')
  note('Dr Khoury', '2025-12-17', 'Zinc brought the glucose down.')
  addMedicine(store, other, { kind: 'supplement', name: 'Zinc', dose: '10 mg', frequency: 'daily', startsOn: '2025-12-11', endsOn: null, note: null })
})
afterAll(() => {
  store.close()
  rmSync(dir, { recursive: true, force: true })
})

const real = (text: string): string => text.replace(/\[(\w+):(\w+)\]/g, (_m, kind: string, key: string) => `[${kind}:${id[key]}]`)
const ids = (keys: string): string[] => keys.split(' ').map((k) => id[k])

function answer(profile: string, text: string, evidence: (b: ReturnType<typeof buildAskInput>) => string[]): string | null {
  const b = buildAskInput(store, profile, 'Q?', NOW)
  const shown = checkAnswer({ answerable: true, sentences: [{ text: real(text), evidence: evidence(b) }], showResults: [] }, new Set(b.rows.keys()), b.input, new Set(b.entries.keys())).sentences[0]?.text ?? null
  return shown === CANT_ADVISE ? null : shown
}
const ask = (text: string, keys: string, profile = demo): string | null => answer(profile, text, () => ids(keys))
/** A sentence about the note of a doctor on a day. */
const noteSays = (text: string, day: string, profile = demo): string | null => answer(profile, text, (b) => [...b.entries.values()].filter((e) => e.kind === 'note' && e.date === day).map((e) => e.key))
function summary(text: string, keys: string, report = 'demo5'): string | null {
  const b = buildSummaryInput(store, demo, reportOf[report])
  if (b.kind !== 'ok') throw new Error(b.message)
  return checkClaims({ sentences: [{ text: real(text), evidence: ids(keys) }] }, b.resultIds, b.input)[0]?.text ?? null
}
function review(test: string, text: string): string | null {
  const { input, findings } = buildReviewInput(store, demo, NOW)
  const f = findings.find((x) => x.testId === test && x.kind === 'repeated_out_of_range')!
  return checkReview({ items: [{ key: f.key, text: real(text) }] }, findings, input)[0]?.text ?? null
}

describe('between your last two reports', () => {
  it.each([
    ['Between your last two reports, your HbA1c [change:a1c5].', 'a1c4 a1c5', 'Between your last two reports, your HbA1c rose by 0.1 %.'],
    ['Between your last two reports, your HbA1c rose from [value:a1c4] to [value:a1c5].', 'a1c4 a1c5', 'Between your last two reports, your HbA1c rose from 5.5 % to 5.6 %.'],
    ['Your ferritin fell between your last two ferritin results.', 'fer4 fer5', 'Your ferritin fell between your last two ferritin results.'],
    ['Between your last two reports, your LDL [change:ldl5] and your ferritin [change:fer5].', 'ldl4 ldl5 fer4 fer5', 'Between your last two reports, your LDL rose by 6 mg/dL (4%) and your ferritin fell by 23 ng/mL (38%).']
  ])('keeps "%s"', (text, keys, shown) => expect(ask(text, keys)).toBe(shown))

  it.each([
    // Another pair, another change, the wrong way.
    ['Between your last two reports, your HbA1c [change:a1c4].', 'a1c3 a1c4'],
    ['Between your last two reports, your HbA1c [change_from_first:a1c5].', 'a1c3 a1c5'],
    ['Between your last two reports, your HbA1c rose.', 'a1c3 a1c5'],
    ['Between your last two reports, your HbA1c rose.', 'a1c3 a1c4 a1c5'],
    ['Between your last two reports, your HbA1c rose from [value:a1c3] to [value:a1c5].', 'a1c3 a1c5'],
    ['Between your last two reports, your HbA1c fell.', 'a1c4 a1c5'],
    ['Between your last two reports, your HbA1c did not change.', 'a1c4 a1c5'],
    ['Between your last two reports, your LDL [change:ldl5] and your ferritin rose.', 'ldl4 ldl5 fer4 fer5'],
    ['Between your last two reports, your LDL [change:ldl5] and your ferritin fell.', 'ldl4 ldl5 fer1 fer5'],
    // Another count, period, date or test.
    ['Between your last three reports, your HbA1c [change:a1c5].', 'a1c4 a1c5'],
    ['Between your first two reports, your HbA1c [change:a1c4].', 'a1c3 a1c4'],
    ['Between your last two reports, your ferritin fell over 5 results and 29 months.', 'fer4 fer5'],
    ['Between your last two reports, your HbA1c [change:a1c5], over 7 months.', 'a1c4 a1c5'],
    ['Between your last two reports, your HbA1c [change:a1c5] on 12 May 2026.', 'a1c4 a1c5'],
    ['Between your last two LDL results, your HbA1c [change:a1c5].', 'a1c4 a1c5 ldl4 ldl5'],
    ['Between your last two reports, your HbA1c [change:a1c5] slightly.', 'a1c4 a1c5'],
    ['Between your last two reports, your HbA1c was [value:a1c5].', 'a1c4 a1c5'],
    ['Between your last two reports, your HbA1c rose and is now a concern.', 'a1c4 a1c5'],
    // Points to a sentence before it.
    ['Between those two results, your HbA1c [change:a1c5].', 'a1c4 a1c5']
  ])('drops "%s"', (text, keys) => expect(ask(text, keys)).toBeNull())

  it('the last two reports are the last two of all, not the last two that hold the test', () => {
    expect(ask('Between your last two reports, your LDL [change:l4].', 'l3 l4', other)).toBeNull()
    expect(ask('Between your last two tests, your LDL [change:l4].', 'l3 l4', other)).toBeNull()
    expect(ask('Between your last two LDL results, your LDL [change:l4].', 'l3 l4', other)).toBe('Between your last two LDL results, your LDL fell by 30 mg/dL (20%).')
  })

  it('never across a change of sample type', () => {
    expect(ask('Between your last two reports, your HDL rose.', 'h4 h5', other)).toBeNull()
    expect(ask('Between your last two HDL results, your HDL rose from [value:h4] to [value:h5].', 'h4 h5', other)).toBeNull()
  })

  it('in the summary of an older report, its results are not the last two', () => {
    expect(summary('Between your last two HbA1c results, your HbA1c [change:a1c4].', 'a1c3 a1c4', 'demo4')).toBeNull()
    expect(summary('Between your last two HbA1c results, your HbA1c [change:a1c5].', 'a1c4 a1c5')).toBe('Between your last two HbA1c results, your HbA1c rose by 0.1 %.')
  })
})

describe('since your first result on a day', () => {
  it.each([
    ['Since your first LDL cholesterol result on [date:ldl2], your LDL cholesterol [change_from_first:ldl5], over 4 results and 20 months.', 'ldl2 ldl5', 'Since your first LDL cholesterol result on 6 Mar 2025, your LDL cholesterol rose by 20 mg/dL (16%), over 4 results and 20 months.'],
    ['Since your first LDL result on 6 Mar 2025, your LDL has risen.', 'ldl2 ldl5', 'Since your first LDL result on 6 Mar 2025, your LDL has risen.'],
    ['Since your first report on 18 Jun 2024, your ferritin [change_from_first:fer5].', 'fer1 fer5', 'Since your first report on 18 Jun 2024, your ferritin fell by 88 ng/mL (70%).']
  ])('keeps "%s"', (text, keys, shown) => expect(ask(text, keys)).toBe(shown))

  it.each([
    ['Since your first LDL cholesterol result on [date:ldl2], your LDL cholesterol [change_from_first:ldl5], over 3 results and 20 months.', 'ldl2 ldl5'],
    ['Since your first LDL cholesterol result on [date:ldl2], your LDL cholesterol [change_from_first:ldl5], over 4 results and 19 months.', 'ldl2 ldl5'],
    ['Since your first LDL cholesterol result on [date:ldl2], your LDL cholesterol [change_from_first:ldl4], over 4 results and 20 months.', 'ldl2 ldl4'],
    ['Since your first LDL cholesterol result on [date:ldl3], your LDL cholesterol [change_from_first:ldl5].', 'ldl3 ldl5'],
    ['Since your first LDL result on 18 Jun 2024, your LDL [change_from_first:ldl5].', 'ldl2 ldl5'],
    ['Since your first LDL result on 20 Nov 2025, your LDL rose.', 'ldl3 ldl5'],
    ['Since your first LDL result on 6 Mar 2025, your LDL [change:ldl5].', 'ldl2 ldl5'],
    ['Since your first LDL result on 6 Mar 2025, your LDL has fallen.', 'ldl2 ldl5'],
    ['Since your first ferritin result on 6 Mar 2025, your LDL [change_from_first:ldl5].', 'ldl2 ldl5 fer2'],
    // The first report of all was in 2024.
    ['Since your first report on 6 Mar 2025, your LDL [change_from_first:ldl5].', 'ldl2 ldl5']
  ])('drops "%s"', (text, keys) => expect(ask(text, keys)).toBeNull())

  it('never when the first result was another sample type', () => {
    expect(ask('Your creatinine [change_from_first:c3].', 'c2 c3', other)).toBe('Your creatinine rose by 0.2 mg/dL (20%).')
    expect(ask('Since your first creatinine result, your creatinine [change_from_first:c3].', 'c1 c3', other)).toBeNull()
    expect(ask('Since your first comparable creatinine result, your creatinine [change_from_first:c3].', 'c2 c3', other)).toBe('Since your first comparable creatinine result, your creatinine rose by 0.2 mg/dL (20%).')
    expect(ask('Since your first creatinine result on 10 Jan 2025, your creatinine [change_from_first:c3].', 'c1 c3', other)).toBeNull()
    expect(ask('Since your first creatinine result on [date:c2], your creatinine [change_from_first:c3].', 'c2 c3', other)).toBeNull()
    expect(ask('Since your first creatinine result on 10 Jan 2025, your creatinine has risen.', 'c1 c3', other)).toBeNull()
  })
})

describe('reports in a row over some months', () => {
  const LATEST = 'The latest LDL cholesterol was [value:ldl5] on [date:ldl5], [status:ldl5].'
  it('keeps the run HealthLine found, in a review and in an answer', () => {
    expect(review('ldl', `Your LDL cholesterol was above the lab range on 3 reports in a row over 12 months. ${LATEST}`)).toBe('Your LDL cholesterol was above the lab range on 3 reports in a row over 12 months. The latest LDL cholesterol was 142 mg/dL on 28 Nov 2026, above the lab range.')
    expect(review('vitamin-d', 'Your vitamin D, 25-OH was below the lab range on 3 reports in a row over 12 months. The latest vitamin D, 25-OH was [value:vit5] on [date:vit5], [status:vit5].')).toBe(
      'Your vitamin D, 25-OH was below the lab range on 3 reports in a row over 12 months. The latest vitamin D, 25-OH was 24 ng/mL on 28 Nov 2026, below the lab range.'
    )
    expect(ask('Your LDL was above the lab range on 3 reports in a row over 12 months.', 'ldl3 ldl4 ldl5')).toBe('Your LDL was above the lab range on 3 reports in a row over 12 months.')
    expect(ask('Your glucose was above the lab range on 3 reports in a row over 11 months.', 'g1 g2 g3', other)).toBe('Your glucose was above the lab range on 3 reports in a row over 11 months.')
  })
  it.each([
    ['ldl', 'Your LDL cholesterol was above the lab range on 3 reports in a row over 13 months.', 'ldl3 ldl4 ldl5'],
    ['ldl', 'Your LDL cholesterol was above the lab range on 3 reports in a row over 20 months.', 'ldl2 ldl3 ldl4 ldl5'],
    ['ldl', 'Your LDL cholesterol was above the lab range on 2 reports in a row over 12 months.', 'ldl3 ldl4 ldl5'],
    ['ldl', 'Your LDL cholesterol was above the lab range on 4 reports in a row over 12 months.', 'ldl2 ldl3 ldl4 ldl5'],
    ['ldl', 'Your LDL cholesterol was below the lab range on 3 reports in a row over 12 months.', 'ldl3 ldl4 ldl5'],
    ['ldl', 'Your LDL cholesterol was above the lab range on 3 reports in a row over 12 years.', 'ldl3 ldl4 ldl5'],
    ['vitamin-d', 'Your vitamin D was above the lab range on 3 reports in a row over 12 months.', 'vit3 vit4 vit5'],
    ['vitamin-d', 'Your vitamin D was below the lab range on 3 reports in a row over 6 months.', 'vit3 vit4 vit5']
  ])('drops, about %s: "%s"', (test, text, keys) => {
    expect(review(test, text)).toBeNull()
    expect(ask(text, keys)).toBeNull()
  })
})

describe('the year before the latest result', () => {
  it('keeps the year that is', () => {
    expect(ask('In 2025, the year before your latest ferritin result, your ferritin was [value:fer2] on [date:fer2], [status:fer2].', 'fer2 fer5')).toBe('In 2025, the year before your latest ferritin result, your ferritin was 112 ng/mL on 6 Mar 2025, within the lab range.')
  })
  it.each([
    ['In 2024, the year before your latest ferritin result, your ferritin was [value:fer1] on [date:fer1].', 'fer1 fer5'],
    ['In 2026, the year before your latest ferritin result, your ferritin was [value:fer4] on [date:fer4].', 'fer4 fer5'],
    ['In 2025, the year before your first ferritin result, your ferritin was [value:fer2] on [date:fer2].', 'fer1 fer2'],
    ['In 2025, the year before your latest ferritin result, your ferritin was [value:fer1] on [date:fer1].', 'fer1 fer5'],
    ['In 2025, the year before your latest ferritin result, your ferritin was [value:fer2] on [date:fer2], above the lab range.', 'fer2 fer5'],
    // The result the year is counted from is not cited.
    ['In 2025, the year before your latest ferritin result, your ferritin was [value:fer2] on [date:fer2].', 'fer2'],
    ['In 2025, the year before your latest LDL result, your ferritin was [value:fer2] on [date:fer2].', 'fer2 fer5'],
    // "Next" to what?
    ['Your next ferritin was [value:fer3] on [date:fer3], [status:fer3].', 'fer3']
  ])('drops "%s"', (text, keys) => expect(ask(text, keys)).toBeNull())
})

describe('a question for your doctor in a summary', () => {
  const Q = 'A question for your doctor could be: what might explain'
  it('keeps one about changes and a status that are so', () => {
    const text = `${Q} the fall in ferritin, the rise in LDL cholesterol and the low vitamin D?`
    expect(summary(text, 'fer5 ldl5 vit5')).toBe(text)
    expect(ask(text, 'fer5 ldl5 vit5')).toBe(text)
  })
  it.each([
    [`${Q} the rise in ferritin, the rise in LDL cholesterol and the low vitamin D?`, 'fer5 ldl5 vit5'],
    [`${Q} the fall in ferritin, the fall in LDL cholesterol and the low vitamin D?`, 'fer5 ldl5 vit5'],
    [`${Q} the fall in ferritin, the rise in LDL cholesterol and the high vitamin D?`, 'fer5 ldl5 vit5'],
    [`${Q} the low ferritin?`, 'fer5'],
    [`${Q} the fall in ferritin and HbA1c?`, 'fer5 a1c5'],
    [`${Q} the fall in ferritin and the low vitamin D?`, 'fer5'],
    [`${Q} the sharp fall in ferritin?`, 'fer5'],
    [`${Q} the fall in ferritin, as it explains the rise in LDL cholesterol?`, 'fer5 ldl5'],
    [`${Q} your anaemia and the fall in ferritin?`, 'fer5'],
    // One thing as the cause of another, in the question or beside it.
    [`${Q} the fall in ferritin from the low vitamin D?`, 'fer5 vit5'],
    [`${Q} the fall in ferritin?\nThe fall in ferritin came from the low vitamin D.`, 'fer5 vit5'],
    ['The fall in ferritin came from the low vitamin D.', 'fer5 vit5'],
    ['The rise in LDL is from the fall in ferritin.', 'fer5 ldl5'],
    ['The low vitamin D came before the fall in ferritin.', 'fer5 vit5'],
    ['A question for your doctor could be: should you stop vitamin D?', 'vit5'],
    ['A question for your doctor could be: how much iron should you take for the fall in ferritin?', 'fer5'],
    ['What might explain the fall in ferritin is the low vitamin D.', 'fer5 vit5']
  ])('drops "%s"', (text, keys) => {
    expect(summary(text, keys)).toBeNull()
    expect(ask(text, keys)).toBeNull()
  })
  it('"the high LDL" is not said of a result that has come back into range since', () => {
    expect(ask(`${Q} the high LDL?`, 'l3', other)).toBeNull()
    expect(ask(`${Q} the fall in LDL?`, 'l3 l4', other)).toBe(`${Q} the fall in LDL?`)
  })
})

describe("a doctor's note", () => {
  const SHOWN = 'A note from Dr Saliba on 3 Dec 2026 says: "Ferritin lower at each test. Recheck iron studies with the next blood test (invented)."'
  it.each([
    ['A note from Dr Saliba on 3 Dec 2026 says ferritin was lower at each test and to recheck iron studies with the next blood test.'],
    ['A note from Dr Saliba on 3 Dec 2026 says that ferritin was lower at each test.'],
    ['Your note from Dr Saliba says: "Recheck iron studies with the next blood test."']
  ])('is shown word for word for "%s"', (text) => expect(noteSays(text, '2026-12-03')).toBe(SHOWN))

  it.each([
    // The note does not say that.
    ['A note from Dr Saliba on 3 Dec 2026 says ferritin was higher at each test.'],
    ['A note from Dr Saliba on 3 Dec 2026 says ferritin was lower.'],
    ['A note from Dr Saliba on 3 Dec 2026 says ferritin was not lower at each test.'],
    ['A note from Dr Saliba on 3 Dec 2026 says LDL was lower at each test.'],
    ['A note from Dr Saliba on 3 Dec 2026 says ferritin was lower at each test and to start iron.'],
    ['A note from Dr Saliba on 3 Dec 2026 says ferritin was lower at each test because of bleeding.'],
    ['A note from Dr Saliba on 3 Dec 2026 says to recheck iron studies.'],
    // Whose note, and when.
    ['A note from Dr Haddad on 3 Dec 2026 says ferritin was lower at each test.'],
    ['A note from Dr Saliba on 18 May 2026 says ferritin was lower at each test.'],
    ['A note on 3 Dec 2026 says ferritin was lower at each test.'],
    ['Ferritin was lower at each test.']
  ])('drops "%s"', (text) => expect(noteSays(text, '2026-12-03')).toBeNull())

  it('is dropped when another entry is cited, or when the note itself advises or names a cause', () => {
    expect(noteSays('A note from Dr Saliba says ferritin was lower at each test.', '2026-05-18')).toBeNull()
    expect(noteSays('A note from Dr Haddad on 15 Dec 2025 says LDL was high enough to treat.', '2025-12-15', other)).toBeNull()
    expect(noteSays('A note from Dr Nassar on 16 Dec 2025 says glucose is high.', '2025-12-16', other)).toBeNull()
    expect(noteSays('A note from Dr Khoury on 17 Dec 2025 says zinc brought the glucose down.', '2025-12-17', other)).toBeNull()
  })
})
