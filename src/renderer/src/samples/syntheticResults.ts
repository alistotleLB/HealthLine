// Invented sample results (people, lab and values are all made up). Used by the style tile
// and by the DEV ONLY browser fixture. Rows are built with the same src/core functions the data layer uses.
import type { Comparator, HistoryPoint, LatestView, Profile, RefRange, ReportSummary, ResultRow } from '../../../shared/types'
import { changeBetween, rangeStatus, robustTrend } from '../../../core'
import { parseRange } from '../../../core/parse'

export const SAMPLE_DATES = ['2024-06-18T07:55:00', '2025-03-06T08:10:00', '2025-11-20T07:30:00', '2026-05-12T08:05:00', '2026-11-28T07:40:00']

export const SAMPLE_PROFILE: Profile = {
  id: 'dev-sample',
  name: 'Karim Haddad',
  dateOfBirth: '1984-03-15',
  sex: 'male',
  isDemo: false,
  createdAt: '2026-12-11T09:00:00'
}

export interface SampleSeed {
  id: string
  name: string
  description: string
  icon: string
  unit: string
  range: string
  values: (number | null)[] // aligned with DATES; null = not measured that day
  flag?: string
  decimals?: number // decimal places as printed, e.g. 2 for "2.10"
  latestComparator?: Comparator // e.g. '<' for a result printed as <0.01
  calculated?: { formula: string; source: string }
}

export const SAMPLE_SEEDS: SampleSeed[] = [
  { id: 'ferritin', name: 'Ferritin', description: 'Iron storage protein', icon: 'droplet', unit: 'ng/mL', range: '30 – 400', values: [126, 112, 84, 61, 38] },
  { id: 'haemoglobin', name: 'Haemoglobin', description: 'Carries oxygen in red blood cells', icon: 'blood', unit: 'g/dL', range: '13.5 – 17.5', values: [14.6, 14.2, 14.5, 14.4, 13.9] },
  { id: 'ldl', name: 'LDL cholesterol', description: '“Bad” cholesterol carried in the blood', icon: 'heart', unit: 'mg/dL', range: '< 130', values: [null, 118, 133, 136, 142], flag: 'H' },
  { id: 'hdl', name: 'HDL cholesterol', description: '“Good” cholesterol carried in the blood', icon: 'heart', unit: 'mg/dL', range: '> 40', values: [null, 52, 50, 49, 47] },
  { id: 'triglycerides', name: 'Triglycerides', description: 'Fat carried in the blood', icon: 'droplet', unit: 'mg/dL', range: '< 150', values: [null, 140, 128, 131, 118] },
  { id: 'glucose-fasting', name: 'Glucose, fasting', description: 'Blood sugar after not eating', icon: 'cube', unit: 'mg/dL', range: '70 – 99', values: [90, 92, 91, 93, 96] },
  { id: 'hba1c', name: 'HbA1c', description: 'Average blood sugar over about three months', icon: 'percent', unit: '%', range: '< 5.7', values: [null, null, 5.4, 5.5, 5.6] },
  { id: 'tsh', name: 'TSH', description: 'Thyroid-stimulating hormone', icon: 'thyroid', unit: 'mIU/L', range: '0.40 – 4.00', decimals: 2, values: [1.9, 2.2, 2.05, 2.34, 2.1] },
  { id: 'vitamin-d', name: 'Vitamin D, 25-OH', description: 'Vitamin D stored in the body', icon: 'sun', unit: 'ng/mL', range: '30 – 100', values: [null, null, 31, 19, 24], flag: 'L' },
  { id: 'creatinine', name: 'Creatinine', description: 'Waste product filtered by the kidneys', icon: 'kidney', unit: 'mg/dL', range: '0.70 – 1.30', values: [0.92, 0.94, 0.96, 0.95, 0.98] },
  {
    id: 'egfr',
    name: 'eGFR',
    description: 'Estimated kidney filtering rate',
    icon: 'kidney',
    unit: 'mL/min/1.73 m²',
    range: '> 60',
    values: [104, 102, 100, 99, 96],
    calculated: { formula: 'CKD-EPI 2021', source: 'Creatinine, age and sex' }
  },
  { id: 'alt', name: 'ALT', description: 'Liver enzyme', icon: 'liver', unit: 'U/L', range: '< 41', values: [24, 26, 27, 28, 31] }
]

const LAB = 'Laboratoire Al-Manara'

function report(id: string, collectedAt: string, extra: Partial<ReportSummary> = {}): ReportSummary {
  return {
    id,
    profileId: SAMPLE_PROFILE.id,
    labName: LAB,
    labLocation: 'Beirut',
    collectedAt,
    reportDate: collectedAt.slice(0, 10),
    fasting: true,
    pages: 2,
    status: 'confirmed',
    confirmedAt: '2026-11-29T10:12:00',
    sourceKind: 'pdf',
    pendingNote: null,
    ...extra
  }
}

export function buildSampleRow(seed: SampleSeed): ResultRow {
  const ref: RefRange | null = parseRange(seed.range)
  const history: HistoryPoint[] = []
  const lastIndex = seed.values.map((v, i) => (v === null ? -1 : i)).reduce((a, b) => Math.max(a, b), -1)
  seed.values.forEach((value, i) => {
    if (value === null) return
    const comparator = i === lastIndex ? (seed.latestComparator ?? null) : null
    history.push({
      resultId: `dev-${seed.id}-${i}`,
      collectedAt: SAMPLE_DATES[i],
      measure: { value, comparator, unit: seed.unit, decimals: seed.decimals ?? null },
      ref,
      status: rangeStatus(value, comparator, ref),
      labName: LAB
    })
  })
  const latest = history[history.length - 1]
  const prev = history.length > 1 ? history[history.length - 2] : null
  return {
    rowId: seed.calculated ? `calc:${seed.id}` : latest.resultId,
    test: { id: seed.id, name: seed.name, description: seed.description, icon: seed.icon, kind: 'quantitative' },
    reportedName: seed.name,
    measure: latest.measure,
    qualitative: null,
    ref,
    status: latest.status,
    labFlag: seed.flag ?? null,
    calculated: seed.calculated ?? null,
    previous: prev ? { measure: prev.measure, collectedAt: prev.collectedAt } : null,
    change: prev && !latest.measure.comparator && !prev.measure.comparator ? changeBetween(latest.measure.value, prev.measure.value) : null,
    rate: robustTrend(history.map((h) => ({ date: h.collectedAt, value: h.measure.value, comparator: h.measure.comparator }))),
    history,
    sameLabAndMethod: true
  }
}

export function buildSampleView(): LatestView {
  const rows = SAMPLE_SEEDS.map((s) => buildSampleRow(s))
  const byId = (id: string): string => rows.find((r) => r.test.id === id)!.rowId
  return {
    profile: SAMPLE_PROFILE,
    report: report('dev-report-5', SAMPLE_DATES[4]),
    previousReport: report('dev-report-4', SAMPLE_DATES[3]),
    counts: {
      labResults: rows.filter((r) => !r.calculated).length,
      calculated: rows.filter((r) => r.calculated).length,
      outsideRange: rows.filter((r) => r.status === 'high' || r.status === 'low').length
    },
    rows,
    pending: [
      report('dev-pending-1', '2023-09-03T08:00:00', { status: 'pending_review', confirmedAt: null, sourceKind: 'scan', pages: 2, pendingNote: '3 fields uncertain' }),
      report('dev-pending-2', '2022-01-14T08:20:00', { status: 'pending_review', confirmedAt: null, sourceKind: 'photo', pages: 1, pendingNote: 'possible duplicate' })
    ],
    aiSummary: {
      id: 'dev-ai-1',
      text: 'LDL cholesterol has been above the lab range on three reports in a row. Ferritin is in range but lower at each of five tests. Both are worth asking your doctor about.',
      model: 'Claude (sample text)',
      createdAt: '2026-11-29T10:15:00',
      outdated: false,
      evidence: [
        { label: 'LDL cholesterol, 3 reports', resultIds: [byId('ldl')] },
        { label: 'Ferritin, 5 reports', resultIds: [byId('ferritin')] }
      ]
    },
    reminders: {
      profileId: SAMPLE_PROFILE.id,
      today: '2026-12-13',
      reminders: [
        {
          id: 'dev-reminder-ldl',
          testId: 'ldl',
          testName: 'LDL cholesterol',
          icon: 'heart',
          rule: { kind: 'every', months: 6 },
          dueOn: '2027-05-28',
          state: 'later',
          dueWords: 'Due 28 May 2027',
          lastResultOn: '2026-11-28',
          doneOn: null,
          note: null
        }
      ],
      lastResults: {}
    },
    addedByHand: []
  }
}

