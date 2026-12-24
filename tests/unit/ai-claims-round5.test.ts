// Fourth Codex review, 24 Dec 2026: false sentences that the check let through, each with the same fault in slightly
// other words, and a true sentence beside it that must stay. Invented data only.
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { buildSummaryInput } from '../../src/main/ai/input'
import { checkClaims } from '../../src/main/ai/service'
import { buildAskInput, buildQuestionsInput, buildReviewInput, checkAnswer, QUESTIONS_KIND } from '../../src/main/ai/stage5'
import { CATALOGUE } from '../../src/main/db/catalogue'
import { Store } from '../../src/main/db/store'
import { listQuestions } from '../../src/main/services/questions'
import { addMedicine, changeDose } from '../../src/main/services/timeline'

const NOW = new Date('2026-12-24T12:00:00Z')
let store: Store
let dir: string
let p: string
/** g = glucose 110, 120, 130 (all high, marked "H") then 90; l = LDL 60, 150 (high, "H"), 90; k = potassium 5.6 and 5.8,
 *  both high, on one report; trab = antibodies, tsh = the hormone; u = urine creatinine. Five reports. */
const id: Record<string, string> = {}
const reports: Record<string, string> = {}

type Row = [key: string, testId: string, value: number, unit: string, refText: string, refLow: number | null, refHigh: number | null, labFlag?: string]
function report(name: string, at: string, rows: Row[]): void {
  const reportId = store.createReport({ profileId: p, labName: 'Lab', collectedAt: at, status: 'pending_review', sourceKind: 'pdf' })
  rows.forEach(([key, testId, value, unit, refText, refLow, refHigh, labFlag], position) => {
    id[key] = store.addResult({ reportId, testId, reportedName: CATALOGUE.find((t) => t.id === testId)!.name, reportedText: String(value), value, unit, refText, refLow, refHigh, labFlag: labFlag ?? null, specimen: null, position, status: 'pending' })
  })
  store.confirmReport(reportId)
  reports[name] = reportId
}

beforeAll(() => {
  mkdirSync('.test-data', { recursive: true })
  dir = mkdtempSync(join('.test-data', 'round5-'))
  store = Store.open(dir)
  store.seedCatalogue(CATALOGUE)
  p = store.createProfile({ name: 'P', dateOfBirth: '1984-01-01', sex: 'male' }).id
  const glucose = (key: string, v: number, flag?: string): Row => [key, 'glucose-fasting', v, 'mg/dL', '70 - 99', 70, 99, flag]
  const ldl = (key: string, v: number, flag?: string): Row => [key, 'ldl', v, 'mg/dL', '<130', null, 130, flag]
  const potassium = (key: string, v: number): Row => [key, 'potassium', v, 'mmol/L', '3.5 - 5.1', 3.5, 5.1]
  report('a', '2025-01-10T08:00:00', [glucose('g1', 110, 'H'), ldl('l1', 60)])
  report('b', '2025-06-10T08:00:00', [glucose('g2', 120, 'H'), ldl('l2', 150, 'H')])
  report('c', '2025-12-10T08:00:00', [glucose('g3', 130, 'H'), potassium('k1', 5.6), potassium('k2', 5.8)])
  report('d', '2026-06-10T08:00:00', [
    glucose('g4', 90), ldl('l4', 90), ['hdl', 'hdl', 50, 'mg/dL', '>40', 40, null],
    ['tsh', 'tsh', 3.2, 'mIU/L', '0.4 - 4', 0.4, 4], ['trab', 'trab', 9, 'IU/L', '<1.75', null, 1.75], ['u', 'urine-creatinine', 110, 'mg/dL', '20 - 320', 20, 320]
  ])
  report('e', '2026-12-01T08:00:00', [['a1c', 'hba1c', 5.4, '%', '<5.7', null, 5.7], ['crea', 'creatinine', 1, 'mg/dL', '0.7 - 1.3', 0.7, 1.3]])
  const medicine = (name: string, dose: string, startsOn: string, endsOn: string | null = null): void => void addMedicine(store, p, { kind: 'supplement', name, dose, frequency: 'daily', startsOn, endsOn, note: null })
  medicine('Zinc', '10 mg', '2025-03-01')
  medicine('Magnesium', '250 mg', '2025-03-02')
  medicine('Iron', '20 mg', '2025-04-01', '2025-08-01')
  medicine('Selenium', '50 mcg', '2025-05-01')
  const selenium = store.listMedicines(p).find((m) => m.name === 'Selenium')!
  changeDose(store, selenium.id, { dose: '100 mcg', frequency: 'daily', on: '2025-09-01' })
})
afterAll(() => {
  store.close()
  rmSync(dir, { recursive: true, force: true })
})

const real = (text: string): string => text.replace(/\[(\w+):(\w+)\]/g, (_m, kind: string, key: string) => `[${kind}:${id[key] ?? key}]`)

/** What Ask shows of a sentence that cites these results, and every timeline entry of these names ("Iron/stop": only
 *  that one). */
function ask(text: string, cites: string): string | null {
  const b = buildAskInput(store, p, 'Q?', NOW)
  const evidence = cites.split(' ').flatMap((c) => {
    if (id[c]) return [id[c]]
    const [name, change] = c.split('/')
    const found = [...b.entries.values()].filter((e) => e.title === name && (!change || e.key.endsWith(`:${change}`)))
    if (!found.length) throw new Error(`nothing called ${c}`)
    return found.map((e) => e.key)
  })
  return checkAnswer({ answerable: true, sentences: [{ text: real(text), evidence }], showResults: [] }, new Set(b.rows.keys()), b.input, new Set(b.entries.keys())).sentences.find((s) => s.resultIds.length + s.entryKeys.length)?.text ?? null
}
function summary(text: string, cites: string, name = 'd'): string | null {
  const b = buildSummaryInput(store, p, reports[name])
  if (b.kind !== 'ok') throw new Error(b.message)
  return checkClaims({ sentences: [{ text: real(text), evidence: cites.split(' ').map((k) => id[k]) }] }, b.resultIds, b.input)[0]?.text ?? null
}

/** false: dropped by Ask, and by the summary of report d when it says something of results only. */
type Case = [text: string, cites: string]
const drops = (list: Case[]): void => {
  it.each(list)('drops "%s" (%s)', (text, cites) => {
    expect(ask(text, cites)).toBeNull()
    if (cites.split(' ').every((c) => id[c]) && !/\b(?:k1|a1c|crea)\b/.test(cites)) expect(summary(text, cites)).toBeNull()
  })
}
const keeps = (list: [text: string, cites: string, shown?: string][]): void => {
  it.each(list)('keeps "%s" (%s)', (text, cites, shown) => expect(ask(text, cites)).toBe(shown ?? text))
}

describe('a dose belongs to the entry it is said of (Astra 12, Sol 14)', () => {
  drops([
    ['You are taking Zinc 250 mg and Magnesium 10 mg.', 'Zinc Magnesium'],
    ['You are taking Zinc 250 mg.', 'Zinc Magnesium'],
    ['You started Zinc at 20 mg.', 'Zinc Iron'],
    ['You take 250 mg of Zinc and 10 mg of Magnesium.', 'Zinc Magnesium'],
    ['You take Zinc and a 10 mg dose of Magnesium.', 'Zinc Magnesium'],
    ['Your supplement dose was 250 mg.', 'Zinc Magnesium'],
    ['You take Zinc. The dose is 250 mg.', 'Zinc Magnesium'],
    ['Your Zinc dose is 250 mg.', 'Zinc Magnesium'],
    // The dose before or after a change of dose.
    ['You started Selenium at 100 mcg.', 'Selenium'],
    ['You are taking Selenium 50 mcg.', 'Selenium'],
    ['Your Selenium dose changed from 100 mcg to 50 mcg.', 'Selenium']
  ])
  keeps([
    ['You are taking Zinc 10 mg and Magnesium 250 mg.', 'Zinc Magnesium'],
    ['You started Zinc 10 mg on 1 Mar 2025.', 'Zinc'],
    ['You are taking Selenium 100 mcg.', 'Selenium'],
    ['Your Selenium dose changed from 50 mcg to 100 mcg on 1 Sep 2025.', 'Selenium']
  ])
})

describe('"you take" needs an entry that is still taken (Sol 14)', () => {
  drops([
    ['You take Iron.', 'Iron/stop'],
    ['You take Iron 20 mg daily.', 'Iron'],
    ['You are taking Zinc and Iron.', 'Zinc Iron'],
    ['Iron is a supplement you take.', 'Iron'],
    ['Your supplements are Zinc and Iron.', 'Zinc Iron'],
    ['Your supplements include Iron.', 'Iron'],
    ['Your daily supplement: Iron.', 'Iron'],
    ['You started Iron and are still taking it.', 'Iron'],
    ['You have been taking Iron since 1 Apr 2025.', 'Iron']
  ])
  keeps([
    ['You take Zinc.', 'Zinc'],
    ['Your supplements include Zinc.', 'Zinc'],
    ['You took Iron 20 mg from 1 Apr 2025 to 1 Aug 2025.', 'Iron'],
    ['You have been taking Zinc since 1 Mar 2025.', 'Zinc'],
    ['You are taking Zinc and Magnesium.', 'Zinc Magnesium'],
    ['You stopped Iron on 1 Aug 2025 and are still taking Zinc.', 'Iron Zinc'],
    ['You started taking Iron on 1 Apr 2025.', 'Iron']
  ])
})

describe('antibodies are not the hormone (Astra 13)', () => {
  drops([
    ['Your TSH is [value:trab].', 'trab'],
    ['Your TSH was [value:trab], [status:trab].', 'trab'],
    ['Your TSH was high.', 'trab'],
    // The same with another sample: urine creatinine is not "creatinine".
    ['Your creatinine was [value:u].', 'u']
  ])
  keeps([
    ['Your TSH receptor antibodies were [value:trab].', 'trab', 'Your TSH receptor antibodies were 9 IU/L.'],
    ['Your TRAb was [value:trab].', 'trab', 'Your TRAb was 9 IU/L.'],
    ['Your TSH is [value:tsh].', 'tsh', 'Your TSH is 3.2 mIU/L.'],
    ['Your glucose was [value:g4].', 'g4', 'Your glucose was 90 mg/dL.']
  ])
  it('nor under the name the lab printed', () => {
    const b = buildSummaryInput(store, p, reports.d)
    if (b.kind !== 'ok') throw new Error(b.message)
    const row = b.input.results.find((r) => r.resultId === id.trab)!
    row.reportedName = 'TSH (receptor Ab)'
    expect(checkClaims({ sentences: [{ text: `Your TSH is [value:${id.trab}].`, evidence: [id.trab] }] }, b.resultIds, b.input)).toEqual([])
  })
})

describe('between the last two, the way it really went (Astra 14, Sol 11)', () => {
  drops([
    ['Between your last two glucose results, your glucose rose to [value:g3].', 'g3 g4'],
    ['Between your last two glucose results, your glucose rose.', 'g2 g3 g4'],
    ['Your LDL rose between your last two LDL results and [change:l4].', 'l1 l2 l4'],
    ['Between your last two LDL results, your LDL fell to [value:l2].', 'l2 l4'],
    ['Between your last two LDL results, your LDL did not fall.', 'l2 l4'],
    ['Between your last two LDL results, your LDL fell from [value:l4] to [value:l2].', 'l2 l4'],
    ['Between your last two LDL results, your LDL was [value:l2].', 'l2 l4']
  ])
  keeps([
    ['Between your last two LDL results, your LDL fell from [value:l2] to [value:l4].', 'l2 l4', 'Between your last two LDL results, your LDL fell from 150 mg/dL to 90 mg/dL.'],
    ['Your LDL fell between your last two LDL results.', 'l2 l4']
  ])
})

describe('since the first result means up to the latest (Astra 15)', () => {
  drops([
    ['Since your first glucose result on 10 Jan 2025, your glucose [change_from_first:g3].', 'g1 g3'],
    ['Since your first glucose result, your glucose [change_from_first:g3].', 'g1 g3'],
    ['Since your first glucose result, your glucose rose to [value:g3].', 'g1 g3'],
    ['Since 10 Jan 2025, your glucose rose.', 'g1 g3'],
    ['Since your previous glucose result, your glucose [change:g3].', 'g2 g3'],
    ['Compared with your first glucose result, your glucose [change_from_first:g3].', 'g1 g3'],
    ['Your glucose was higher than on 10 Jan 2025.', 'g1 g3'],
    ['Your glucose is up from 10 Jan 2025.', 'g1 g3']
  ])
  keeps([
    ['Since your first glucose result on 10 Jan 2025, your glucose [change_from_first:g4].', 'g1 g4', 'Since your first glucose result on 10 Jan 2025, your glucose fell by 20 mg/dL (18%).'],
    // Another end, said with its date.
    ['Since your first glucose result, your glucose rose to [value:g3] on [date:g3].', 'g1 g3', 'Since your first glucose result, your glucose rose to 130 mg/dL on 10 Dec 2025.']
  ])
})

describe('an old status is not said of today (Astra 16, Sol 13)', () => {
  drops([
    ['Your glucose is still high at [value:g3].', 'g3'],
    ['Your glucose is high at [value:g3].', 'g3'],
    ['Your LDL is a high result.', 'l2'],
    ['Your LDL is a high [value:l2].', 'l2'],
    ['Your glucose remains a high result at [value:g3].', 'g2 g3'],
    ['Your LDL shows a high result.', 'l2'],
    ['High LDL: [value:l2].', 'l2'],
    ['You have high glucose.', 'g3'],
    ['Your glucose was [value:g3] and is still above the lab range.', 'g3'],
    ['Your glucose is marked "H".', 'g3']
  ])
  keeps([
    ['Your glucose was high at [value:g3] on [date:g3].', 'g3', 'Your glucose was high at 130 mg/dL on 10 Dec 2025.'],
    ['Your glucose is within the lab range at [value:g4].', 'g4', 'Your glucose is within the lab range at 90 mg/dL.'],
    ['Your LDL is a normal result.', 'l4'],
    ['Your LDL was [value:l2] on [date:l2], which is above the lab range.', 'l2', 'Your LDL was 150 mg/dL on 10 Jun 2025, which is above the lab range.']
  ])
})

describe('first and latest, in the order they are named (Sol 13)', () => {
  drops([
    ['Your first and latest LDL results were [value:l4] and [value:l1], respectively.', 'l1 l4'],
    ['Your latest and first LDL results were [value:l1] and [value:l4].', 'l1 l4'],
    ['Your first and latest glucose results were on [date:g4] and [date:g1], respectively.', 'g1 g4'],
    ['Your first and latest glucose results were [status:g4] and [status:g1], respectively.', 'g1 g4'],
    ['Your first and latest glucose results were on 10 Jun 2026 and 10 Jan 2025, respectively.', 'g1 g4'],
    ['Your first and latest glucose results were within the lab range.', 'g1 g4']
  ])
  keeps([
    ['Your first and latest LDL results were [value:l1] and [value:l4], respectively.', 'l1 l4', 'Your first and latest LDL results were 60 mg/dL and 90 mg/dL, respectively.'],
    ['Your latest and first LDL results were [value:l4] and [value:l1].', 'l1 l4', 'Your latest and first LDL results were 90 mg/dL and 60 mg/dL.']
  ])
})

describe("the lab's flag stays with its result (Astra 17, Sol 12)", () => {
  drops([
    ['Your glucose was [value:g4], marked "H".', 'g3 g4'],
    ['Your LDL was [value:l4] with the lab flag "H".', 'l2 l4'],
    ['Your latest LDL was marked "H".', 'l2 l4'],
    ['Your LDL on [date:l4] was marked "H".', 'l2 l4'],
    ['Your LDL was [value:l4]. It was marked "H".', 'l2 l4'],
    ['Your LDL was [value:l2] and [value:l4], marked "H".', 'l2 l4'],
    ['Your LDL results were marked "H".', 'l2']
  ])
  keeps([
    ['Your LDL was [value:l2] on [date:l2], marked "H".', 'l2 l4', 'Your LDL was 150 mg/dL on 10 Jun 2025, marked "H".'],
    ['Your LDL on 10 Jun 2025 was marked "H".', 'l2']
  ])
})

describe('a sign before a placeholder (Astra 18)', () => {
  drops([
    ['Your glucose is -[value:g4].', 'g4'],
    ['Your glucose is - [value:g4].', 'g4'],
    ['Your glucose is \u2212[value:g4].', 'g4'],
    ['Your glucose is \u2013[value:g4].', 'g4'],
    ['Your glucose is \u2011[value:g4].', 'g4'],
    ['Your glucose was [status:g4] (-[range:g4]).', 'g4'],
    ['You take Zinc at -10 mg.', 'Zinc']
  ])
  keeps([['Your glucose was [value:g4] - [status:g4].', 'g4', 'Your glucose was 90 mg/dL - within the lab range.']])
})

describe('the total in "3 of 5 reports in a row" (Astra 19, Sol 23)', () => {
  drops([
    ['Your glucose was high on 3 of 99 reports in a row over 11 months.', 'g1 g2 g3'],
    ['Your glucose was high on 3 of 99 reports in a row.', 'g1 g2 g3'],
    ['Your glucose was high on 3 of 5 reports in a row.', 'g1 g2 g3'],
    ['Your glucose was high on all 3 reports in a row.', 'g1 g2 g3']
  ])
  keeps([
    ['Your glucose was high on 3 reports in a row over 11 months.', 'g1 g2 g3'],
    ['Your glucose was high on 3 of 4 reports.', 'g1 g2 g3']
  ])
})

describe('two results of one report are one report (Astra 20, Sol 23)', () => {
  drops([
    ['Your potassium was high on two reports.', 'k1 k2'],
    ['Your potassium was high on both reports.', 'k1 k2'],
    ['Your potassium was high on 2 of 2 reports.', 'k1 k2'],
    ['Your potassium was measured on 2 reports.', 'k1 k2'],
    ['Your potassium was high twice.', 'k1 k2'],
    ['Two reports show high potassium.', 'k1 k2'],
    ['Your potassium was high on 2 reports in a row.', 'k1 k2'],
    ['Your potassium was high on more than one report.', 'k1 k2'],
    ['Your potassium was high more than once.', 'k1 k2'],
    ['These 2 reports hold your potassium.', 'k1 k2'],
    ['Your potassium was high on 2 occasions.', 'k1 k2']
  ])
  keeps([
    ['Both of your potassium results were high.', 'k1 k2'],
    ['Your 2 potassium results were high.', 'k1 k2'],
    ['Your potassium was high on 1 report.', 'k1 k2'],
    ['Your glucose was measured on 4 reports.', 'g1 g2 g3 g4'],
    ['Your glucose was high more than once.', 'g1 g2 g3']
  ])
})

describe('who worked it out, from what, and from which sample (Astra 21, Sol 15)', () => {
  drops([
    ['Your urine creatinine was [value:u] in your blood sample.', 'u'],
    ['Your urine creatinine was [value:u] in your blood test.', 'u'],
    ['The lab calculated your glucose at [value:g4].', 'g4'],
    ['Your LDL was calculated using your HDL.', 'l4 hdl'],
    ['Your LDL of [value:l4] is based on your HDL.', 'l4 hdl'],
    ['Your LDL was worked out from your HDL.', 'l4 hdl'],
    ['The formula for your LDL used your HDL.', 'l4 hdl'],
    ['HealthLine calculated your glucose as [value:g4].', 'g4'],
    ['Your HDL is included in your LDL.', 'l4 hdl']
  ])
  keeps([['Your glucose was [value:g4] in your blood test.', 'g4', 'Your glucose was 90 mg/dL in your blood test.']])
  it('a value HealthLine did work out is said to be so, by HealthLine and from nothing else', () => {
    const b = buildAskInput(store, p, 'Q?', NOW)
    const egfr = [...b.rows.values()].find((r) => /eGFR/.test(r.testName))!.resultId
    const say = (text: string): number => checkAnswer({ answerable: true, sentences: [{ text: real(text.replace('EGFR', egfr)), evidence: [egfr, id.hdl] }], showResults: [] }, new Set(b.rows.keys()), b.input).sentences.length
    expect(say('HealthLine calculated your eGFR as [value:EGFR].')).toBe(1)
    expect(say('The lab calculated your eGFR as [value:EGFR].')).toBe(0)
    expect(say('HealthLine calculated your eGFR using your HDL.')).toBe(0)
  })
})

describe('a day is not before or after itself (Sol 24)', () => {
  drops([
    ['Your LDL was high before 10 Jun 2025.', 'l2'],
    ['Your LDL was high after 10 Jun 2025.', 'l2'],
    ['Your LDL was [value:l2] after 10 Jun 2025.', 'l2'],
    ['Before 10 Jun 2025 your LDL was [value:l2].', 'l2'],
    ['Your LDL was high after June 2025.', 'l2'],
    ['Your LDL was high before 2025.', 'l2'],
    ['You started Zinc before 1 Mar 2025.', 'Zinc'],
    ['You started Zinc after 1 Mar 2025.', 'Zinc']
  ])
  keeps([
    ['Your LDL was high after 10 Jan 2025.', 'l2', undefined],
    ['Your LDL was [value:l4] after 10 Jun 2025.', 'l4', 'Your LDL was 90 mg/dL after 10 Jun 2025.'],
    ['Your glucose was high between 10 Jan 2025 and 10 Dec 2025.', 'g1 g2 g3']
  ])
})

describe('the age is that of today (Astra 29)', () => {
  drops([
    ['Your glucose was [value:g1] on 10 Jan 2025, when you were 42 years old.', 'g1'],
    ['At age 42, your glucose was [value:g1].', 'g1'],
    ['Your glucose was [value:g1] when you are 42 years old.', 'g1'],
    ['You were 42 years old and your glucose was [value:g1].', 'g1'],
    ['You are 42 years old, and were when your glucose was [value:g1].', 'g1']
  ])
  keeps([['You are 42 years old and your glucose was [value:g4].', 'g4', 'You are 42 years old and your glucose was 90 mg/dL.']])
  it('in a report summary, that of its own day', () => {
    expect(summary('Your HbA1c was [value:a1c] at age 42.', 'a1c', 'e')).toBe('Your HbA1c was 5.4 % at age 42.')
    expect(summary('Your glucose was [value:g1] at age 42.', 'g1', 'd')).toBeNull()
  })
})

// Last: it changes the records.
describe('a draft question that is out of date (Astra 28)', () => {
  it('is given to the AI as the list shows it, never with its old values', () => {
    const { input, findings } = buildReviewInput(store, p, NOW)
    const f = findings.find((x) => x.testId === 'glucose-fasting')!
    const out = store.saveAiOutput({ profileId: p, kind: QUESTIONS_KIND, text: 'x', model: 'm', input: { ...input, schema: 'healthline.ai.questions', version: 1 }, evidence: [{ label: 'x', resultIds: f.resultIds, key: f.key }], createdAt: NOW.toISOString() })
    store.addQuestion({ profileId: p, text: 'Why was my glucose 999 mg/dL?', source: 'ai', findingKey: f.key, aiOutputId: out })
    store.addQuestion({ profileId: p, text: 'My own question?', source: 'person', findingKey: null })
    const q = buildQuestionsInput(store, p, [f.key], NOW)
    if ('error' in q) throw new Error(q.error)
    expect(JSON.stringify(q.input)).not.toContain('999')
    expect(q.input.existingQuestions).toEqual(listQuestions(store, p).map((x) => x.text))
    expect(q.input.existingQuestions).toContain('My own question?')
  })
})
