// Invented demo profile. Every name, lab, value and text below is made up for illustration;
// it reproduces the approved mockup (docs/mockups/approved-home.webp). The profile is isDemo: true.
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { parseRange } from '../../core/parse'
import type { Comparator, Profile } from '../../shared/types'
import { CATALOGUE } from './catalogue'
import { removeOriginal } from '../files'
import { addDemoDocuments } from './demo-documents'
import { Store } from './store'

export const DEMO_LAB = 'Laboratoire Al-Manara' // invented
export const DEMO_LOCATION = 'Beirut'

// Five confirmed collections (local time of the draw).
const REPORTS = [
  { key: 'r1', collectedAt: '2024-06-18T08:05:00', confirmedAt: '2024-06-19T18:20:00' },
  { key: 'r2', collectedAt: '2025-03-06T07:55:00', confirmedAt: '2025-03-07T19:02:00' },
  { key: 'r3', collectedAt: '2025-11-20T08:10:00', confirmedAt: '2025-11-21T17:45:00' },
  { key: 'r4', collectedAt: '2026-05-12T07:50:00', confirmedAt: '2026-05-13T20:10:00' },
  { key: 'r5', collectedAt: '2026-11-28T07:40:00', confirmedAt: '2026-11-29T09:15:00' }
] as const

type Key = (typeof REPORTS)[number]['key']

interface DemoTest {
  testId: string
  reportedName: string // the lab's own label
  unit: string
  ref: string // as printed
  values: Partial<Record<Key, string>> // as printed
}

// Row order matches the mockup. Lab flags are derived from the printed range below (H / L).
const TESTS: DemoTest[] = [
  { testId: 'ferritin', reportedName: 'Ferritine', unit: 'ng/mL', ref: '30 - 400', values: { r1: '126', r2: '112', r3: '84', r4: '61', r5: '38' } },
  { testId: 'haemoglobin', reportedName: 'Hémoglobine', unit: 'g/dL', ref: '13.5 - 17.5', values: { r1: '14.6', r2: '14.3', r3: '14.5', r4: '14.4', r5: '13.9' } },
  { testId: 'ldl', reportedName: 'Cholestérol LDL', unit: 'mg/dL', ref: '< 130', values: { r2: '122', r3: '134', r4: '136', r5: '142' } },
  { testId: 'hdl', reportedName: 'Cholestérol HDL', unit: 'mg/dL', ref: '> 40', values: { r2: '51', r3: '50', r4: '49', r5: '47' } },
  { testId: 'triglycerides', reportedName: 'Triglycérides', unit: 'mg/dL', ref: '< 150', values: { r2: '142', r3: '125', r4: '131', r5: '118' } },
  { testId: 'glucose-fasting', reportedName: 'Glycémie à jeun', unit: 'mg/dL', ref: '70 - 99', values: { r1: '91', r2: '94', r3: '92', r4: '93', r5: '96' } },
  { testId: 'hba1c', reportedName: 'HbA1c', unit: '%', ref: '< 5.7', values: { r3: '5.4', r4: '5.5', r5: '5.6' } },
  { testId: 'tsh', reportedName: 'TSH us', unit: 'mIU/L', ref: '0.40 - 4.00', values: { r1: '2.61', r2: '2.45', r3: '2.20', r4: '2.34', r5: '2.10' } },
  { testId: 'vitamin-d', reportedName: '25-OH Vitamine D', unit: 'ng/mL', ref: '30 - 100', values: { r3: '17', r4: '19', r5: '24' } },
  { testId: 'creatinine', reportedName: 'Créatinine', unit: 'mg/dL', ref: '0.70 - 1.30', values: { r1: '0.91', r2: '0.93', r3: '0.96', r4: '0.95', r5: '0.98' } },
  { testId: 'alt', reportedName: 'ALAT (SGPT)', unit: 'U/L', ref: '< 41', values: { r1: '24', r2: '26', r3: '25', r4: '28', r5: '31' } }
]

function flagFor(value: number, low: number | null, high: number | null): string | null {
  if (low !== null && value < low) return 'L'
  if (high !== null && value > high) return 'H'
  return null
}

/** Creates the invented demo profile with its reports, results, AI summary and reminders. Returns the profile. */
export function createDemoProfile(store: Store): Profile {
  return store.transaction(() => {
    if (!store.getTest('ferritin')) store.seedCatalogue(CATALOGUE)
    const profile = store.createProfile({ name: 'Karim H.', dateOfBirth: '1984-03-14', sex: 'male' }, { isDemo: true })
    const reportIds = {} as Record<Key, string>
    const resultIds: Record<string, Partial<Record<Key, string>>> = {}

    for (const r of REPORTS) {
      reportIds[r.key] = store.createReport({
        profileId: profile.id,
        labName: DEMO_LAB,
        labLocation: DEMO_LOCATION,
        collectedAt: r.collectedAt,
        reportDate: r.collectedAt.slice(0, 10),
        fasting: true,
        pages: 2,
        status: 'confirmed',
        sourceKind: 'pdf',
        confirmedAt: r.confirmedAt
      })
    }

    TESTS.forEach((t, position) => {
      const range = parseRange(t.ref)
      resultIds[t.testId] = {}
      for (const r of REPORTS) {
        const printed = t.values[r.key]
        if (printed === undefined) continue
        const value = Number(printed)
        resultIds[t.testId][r.key] = store.addResult({
          reportId: reportIds[r.key],
          profileId: profile.id,
          testId: t.testId,
          position,
          reportedName: t.reportedName,
          reportedText: printed,
          value,
          comparator: null,
          unit: t.unit,
          refText: t.ref,
          refLow: range?.low ?? null,
          refHigh: range?.high ?? null,
          labFlag: flagFor(value, range?.low ?? null, range?.high ?? null),
          specimen: t.testId === 'haemoglobin' || t.testId === 'hba1c' ? 'whole blood' : 'serum',
          fasting: true,
          status: 'confirmed',
          page: position < 6 ? 1 : 2
        })
      }
    })

    // Two reports waiting for review. Their rows are pending and must never feed calculations.
    const pendingScan = store.createReport({
      profileId: profile.id,
      labName: DEMO_LAB,
      labLocation: DEMO_LOCATION,
      collectedAt: '2023-09-03T08:00:00',
      reportDate: '2023-09-04',
      fasting: null,
      pages: 2,
      status: 'pending_review',
      sourceKind: 'scan',
      pendingNote: '3 fields uncertain'
    })
    const pendingRows: { report: string; testId: string; name: string; text: string; unit: string; ref: string; c?: Comparator }[] = [
      { report: pendingScan, testId: 'ferritin', name: 'Ferritine', text: '310', unit: 'ng/mL', ref: '30 - 400' },
      { report: pendingScan, testId: 'ldl', name: 'Cholestérol LDL', text: '98', unit: 'mg/dL', ref: '< 130' },
      { report: pendingScan, testId: 'vitamin-d', name: '25-OH Vitamine D', text: '41', unit: 'ng/mL', ref: '30 - 100' }
    ]
    const pendingPhoto = store.createReport({
      profileId: profile.id,
      labName: DEMO_LAB,
      labLocation: DEMO_LOCATION,
      collectedAt: '2022-01-14T09:30:00',
      reportDate: '2022-01-14',
      fasting: null,
      pages: 1,
      status: 'pending_review',
      sourceKind: 'photo',
      pendingNote: 'possible duplicate'
    })
    pendingRows.push(
      { report: pendingPhoto, testId: 'glucose-fasting', name: 'Glycémie à jeun', text: '104', unit: 'mg/dL', ref: '70 - 99' },
      { report: pendingPhoto, testId: 'ferritin', name: 'Ferritine', text: '205', unit: 'ng/mL', ref: '30 - 400' }
    )
    pendingRows.forEach((p, position) => {
      const range = parseRange(p.ref)
      store.addResult({
        reportId: p.report,
        profileId: profile.id,
        testId: p.testId,
        position,
        reportedName: p.name,
        reportedText: p.text,
        value: Number(p.text),
        comparator: p.c ?? null,
        unit: p.unit,
        refText: p.ref,
        refLow: range?.low ?? null,
        refHigh: range?.high ?? null,
        status: 'pending',
        page: 1
      })
    })

    // Saved AI summary (invented text, as in the mockup).
    const ldlHigh = (['r3', 'r4', 'r5'] as Key[]).map((k) => resultIds.ldl[k]!)
    const ferritinAll = REPORTS.map((r) => resultIds.ferritin[r.key]!)
    store.saveAiOutput({
      profileId: profile.id,
      reportId: reportIds.r5,
      kind: 'report_summary',
      model: 'demo - invented text',
      createdAt: '2026-11-29T09:16:00.000Z',
      text:
        'LDL cholesterol has been above the lab range on three reports in a row. Ferritin is in range but lower at each of five tests. Both are worth asking your doctor about.',
      input: { note: 'Demo profile: invented text, no model was called.' },
      evidence: [
        { label: 'LDL cholesterol above the lab range', resultIds: ldlHigh },
        { label: 'Ferritin lower at each test', resultIds: ferritinAll }
      ]
    })

    // Retest reminders (Stage 6 part 6), set on invented days after the last report.
    const remind = (testId: string, everyMonths: number | null, dueOn: string | null, setOn: string, note: string | null): void => {
      store.setReminder({ profileId: profile.id, testId, everyMonths, dueOn, sinceDay: setOn, setOn, note })
    }
    remind('ldl', 6, null, '2026-11-29', null)
    remind('vitamin-d', 3, null, '2026-11-29', 'Recheck vitamin D in 3 months (invented).')
    remind('ferritin', null, '2027-01-05', '2026-12-03', 'Dr Saliba asked for a recheck (invented).')
    addDemoTimeline(store, profile.id)
    return profile
  })
}

const DEMO_TIMELINE_KEY = 'demo_timeline_v1:'

/** Stage 6: invented medicines, measurements, symptoms, an illness and doctor's notes for the demo profile.
 *  Added once per demo profile (demo profiles made before Stage 6 get them on their next open). */
export function addDemoTimeline(store: Store, profileId: string): void {
  if (store.getSetting(DEMO_TIMELINE_KEY + profileId)) {
    addDemoDocuments(store, profileId)
    return
  }
  store.transaction(() => {
    const vitD = store.addMedicine(profileId, { kind: 'supplement', name: 'Vitamin D3', note: 'Invented demo entry.' }, { dose: '1000 IU', frequency: 'daily', startsOn: '2025-11-27', endsOn: '2026-05-19' })
    store.addSpan(vitD, { dose: '2000 IU', frequency: 'daily', startsOn: '2026-05-20', endsOn: null })
    store.addMedicine(profileId, { kind: 'medicine', name: 'Omeprazole', note: 'Invented demo entry.' }, { dose: '20 mg', frequency: 'daily', startsOn: '2024-09-02', endsOn: '2024-11-30' })
    const weights: [string, number][] = [
      ['2024-03-10', 84.2], ['2024-08-15', 83.6], ['2025-01-20', 83.9], ['2025-06-02', 83.0],
      ['2025-11-20', 82.7], ['2026-03-15', 82.9], ['2026-08-01', 82.1], ['2026-12-01', 82.4]
    ]
    for (const [day, kg] of weights) store.addMeasurement(profileId, { kind: 'weight', value: kg, value2: null, unit: 'kg', measuredOn: day, note: null })
    const bp: [string, number, number][] = [['2025-11-20', 128, 84], ['2026-05-12', 126, 82], ['2026-11-28', 124, 80]]
    for (const [day, a, b] of bp) store.addMeasurement(profileId, { kind: 'blood_pressure', value: a, value2: b, unit: 'mmHg', measuredOn: day, note: null })
    const ev = (kind: string, title: string, startsAt: string, endsAt: string | null, details: string | null): void => {
      store.addTimelineEvent({ profileId, kind, title, startsAt, endsAt, details })
    }
    ev('symptom', 'Heartburn', '2024-08-20', '2024-11-15', 'After meals (invented).')
    ev('note', 'Dr Saliba', '2025-11-24', null, 'Vitamin D low. Start vitamin D3 1000 IU daily and recheck at the next blood test (invented).')
    ev('illness', 'Flu', '2026-01-04', '2026-01-09', null)
    ev('note', 'Dr Saliba', '2026-05-18', null, 'Vitamin D still low: raise to 2000 IU daily. LDL above range: diet changes first, recheck lipids at the next test (invented).')
    ev('symptom', 'Tiredness', '2026-10-20', '2026-11-03', null)
    ev('note', 'Dr Saliba', '2026-12-03', null, 'Ferritin lower at each test. Recheck iron studies with the next blood test (invented).')
    store.setSetting(DEMO_TIMELINE_KEY + profileId, new Date().toISOString())
  })
  addDemoDocuments(store, profileId)
}

/**
 * 1.3.0: the demo profile is no longer offered to users (Ali, 2026-12-14). A demo made by an older version is deleted
 * at start-up, with its stored files, but only while every row it holds is one the demo itself makes: anything the
 * person added or changed (a file, a report or result, a correction, a question, a target, a unit choice, an edited
 * or added timeline entry, dose or measurement...) keeps it. Rows the person deleted don't count. Returns true when
 * a demo was deleted.
 */
export function removeUntouchedDemo(store: Store): boolean {
  const demo = store.findDemoProfile()
  if (!demo || !isUntouchedDemo(store, demo.id)) return false
  for (const p of store.deleteProfile(demo.id)) {
    try {
      removeOriginal(store, p)
    } catch (err) {
      console.error(`Could not remove the demo file ${p}:`, err) // a locked file stays; nothing refers to it any more
    }
  }
  return true
}

/** True when every row of the profile is one a freshly made demo has (compared without ids and write times). */
export function isUntouchedDemo(store: Store, profileId: string): boolean {
  const left = new Map<string, number>()
  for (const row of demoFingerprint()) left.set(row, (left.get(row) ?? 0) + 1)
  for (const row of store.profileFingerprint(profileId)) {
    const n = left.get(row) ?? 0
    if (n === 0) return false
    left.set(row, n - 1)
  }
  return true
}

let reference: string[] | null = null
/** The rows of a freshly made demo, made once in a throwaway data folder (removed afterwards). */
function demoFingerprint(): string[] {
  if (reference) return reference
  const dir = mkdtempSync(join(tmpdir(), 'healthline-demo-check-'))
  try {
    mkdirSync(join(dir, 'files'), { recursive: true })
    const scratch = Store.open(dir)
    try {
      reference = scratch.profileFingerprint(createDemoProfile(scratch).id)
    } finally {
      scratch.close()
    }
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
  return reference
}

/** Returns the demo profile, creating it if missing. Tests only (HEALTHLINE_DEMO=1); users are never offered it. */
export function ensureDemoProfile(store: Store): Profile {
  const found = store.findDemoProfile()
  if (!found) return createDemoProfile(store)
  addDemoTimeline(store, found.id)
  return found
}
