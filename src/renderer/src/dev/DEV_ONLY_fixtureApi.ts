// DEV ONLY. A stand-in for window.healthline, loaded only when the preload bridge is missing
// (the renderer opened in a plain browser for a visual check). Inside the Electron app the real
// data layer is always used. All people, labs, values and files here are invented, and the one
// conversion factor below exists only so the preview can show a unit switch.
//
// Query switches for previews: ?fixture=empty | noprofile | error | slow | pending | ai-down | ai-on
//   pending  = both Stage 1 sample reports already imported and waiting for review
//   ai-on    = an (invented) API key is already saved, so AI summaries can be written
//   ai-down  = a key is saved but the provider cannot be reached
import type { HealthlineApi } from '../../../shared/api'
import type {
  AiSettings,
  AiStatus,
  AiSummary,
  AppInfo,
  Comparator,
  DateQuestion,
  HistoryPoint,
  HistoryPointDetail,
  ImportFile,
  ImportOutcome,
  LatestResponse,
  Measure,
  RefRange,
  ReportSummary,
  ResultRow,
  ReviewIssue,
  ReviewRow,
  ReviewView,
  TestDef,
  TestHistoryView
} from '../../../shared/types'
import { changeBetween, parseRefRange, rangeStatus, robustTrend } from '../../../core'
import { SAMPLE_DATES, SAMPLE_PROFILE as PROFILE, SAMPLE_SEEDS as SEEDS, buildSampleRow, buildSampleView as buildView } from '../samples/syntheticResults'
import { layoutReport, pdfBytes, type FixtureReport } from './fixturePdf'

const SAMPLE_LAB = 'Laboratoire Al-Manara'
// Preview only: glucose mg/dL per mmol/L. The app's real conversion rules live in the main process.
const GLUCOSE_FACTOR = 18.016
const GLUCOSE = 'glucose-fasting'

interface RowSpec {
  name: string
  value: string
  unit: string
  ref: string
  flag: string
  testId: string | null
  candidates?: string[]
  issues?: ReviewIssue[]
}

interface Template {
  fileName: string
  report: FixtureReport
  labName: string
  labLocation: string
  collectedAt: string
  accession: string
  decimalComma: boolean
  printedPatient: ReviewView['printedPatient']
  patientWarning: string | null
  dateQuestion: DateQuestion | null
  rows: RowSpec[]
}

const QADISHA: Template = {
  fileName: 't01-qadisha-en-text.pdf',
  labName: 'Qadisha Medical Laboratory',
  labLocation: 'Zgharta',
  collectedAt: '2025-11-12T08:15:00',
  accession: 'QML-25-118204',
  decimalComma: false,
  printedPatient: { name: 'Karim Haddad', dateOfBirth: '1984-03-15', sex: 'male' },
  patientWarning: null,
  dateQuestion: null,
  report: {
    lab: 'Qadisha Medical Laboratory',
    address: 'Main Road, Zgharta  -  Tel. 06 000 000 (invented)',
    patientLine: 'Patient: Karim Haddad     Born: 15/03/1984     Sex: M     Accession: QML-25-118204',
    dateLine: 'Collected: 11/12/2025 08:15     Reported: 11/12/2025',
    heading: ['Test', 'Result', 'Unit', 'Reference range', 'Flag'],
    rows: [],
    comments: ['Fasting sample.', 'Results checked by the laboratory director.']
  },
  rows: [
    { name: 'Glucose, fasting', value: '96', unit: 'mg/dL', ref: '70 - 99', flag: '', testId: GLUCOSE },
    {
      name: 'Creatinine',
      value: '08',
      unit: 'mg/dL',
      ref: '0.70 - 1.30',
      flag: '',
      testId: 'creatinine',
      issues: [{ field: 'value', kind: 'missing_decimal', severity: 'meaning', message: 'Read as 08; a creatinine of 0.8 is far more likely. Check the decimal point on the page.' }]
    },
    {
      name: 'TSH',
      value: '0.01',
      unit: 'mIU/L',
      ref: '0.40 - 4.00',
      flag: 'L',
      testId: 'tsh',
      issues: [{ field: 'value', kind: 'dropped_comparator', severity: 'meaning', message: 'Results this low are usually printed as <0.01. Check whether the page shows a < sign.' }]
    },
    { name: 'HbA1c', value: '5.6', unit: '%', ref: '< 5.7', flag: '', testId: 'hba1c' },
    { name: 'LDL cholesterol', value: '142', unit: 'mg/dL', ref: '< 130', flag: 'H', testId: 'ldl' },
    {
      name: 'Serum iron stores',
      value: '38',
      unit: 'ng/mL',
      ref: '30 - 400',
      flag: '',
      testId: null,
      candidates: ['ferritin', 'haemoglobin'],
      issues: [{ field: 'test', kind: 'unknown_test', severity: 'check', message: 'This label is not in the test list yet. Choose the test it means.' }]
    },
    { name: 'ALT', value: '31', unit: 'U/L', ref: '< 41', flag: '', testId: 'alt' },
    {
      name: 'Triglycerides',
      value: '118',
      unit: 'mg/dl.',
      ref: '< 150',
      flag: '',
      testId: 'triglycerides',
      issues: [{ field: 'unit', kind: 'unknown_unit', severity: 'check', message: 'The unit "mg/dl." is not a spelling HealthLine knows. Check it on the page.' }]
    }
  ]
}

const ZEITOUN: Template = {
  fileName: 't04-zeitoun-fr-text-si.pdf',
  labName: 'Laboratoire Zeitoun',
  labLocation: 'Jounieh',
  collectedAt: '2025-05-04T07:50:00',
  accession: 'LZ-2025-04417',
  decimalComma: true,
  printedPatient: { name: 'Karim Hadad', dateOfBirth: '1984-03-15', sex: 'male' },
  patientWarning: 'The report names Karim Hadad; this profile is Karim Haddad. The date of birth matches. Confirm only if this report is yours.',
  dateQuestion: {
    field: 'collectedAt',
    printed: '04/05/2025',
    options: [
      { iso: '2025-05-04', label: '4 May 2025' },
      { iso: '2025-04-05', label: '5 April 2025' }
    ],
    answer: null
  },
  report: {
    lab: 'Laboratoire Zeitoun',
    address: 'Rue du Port, Jounieh  -  Tél. 09 000 000 (fictif)',
    patientLine: 'Patient : HADAD Karim     Né le : 15/03/1984     Sexe : M     Dossier : LZ-2025-04417',
    dateLine: 'Prélèvement : 04/05/2025 07:50',
    heading: ['Analyse', 'Résultat', 'Unité', 'Valeurs de référence', 'Ind.'],
    rows: []
  },
  rows: [
    { name: 'Glycémie à jeun', value: '5,3', unit: 'mmol/L', ref: '3,9 - 5,8', flag: '', testId: GLUCOSE },
    { name: 'Créatinine', value: '84', unit: 'µmol/L', ref: '62 - 115', flag: '', testId: 'creatinine' },
    { name: 'Cholestérol LDL', value: '3,7', unit: 'mmol/L', ref: '< 3,4', flag: 'H', testId: 'ldl' },
    {
      name: 'Ferritine',
      value: '84',
      unit: 'µg/L',
      ref: '30 - 400',
      flag: '',
      testId: 'ferritin',
      issues: [{ field: 'value', kind: 'adjacent_row', severity: 'meaning', message: 'This value sits between two rows on the page and may belong to Créatinine above.' }]
    },
    { name: 'Vitamine D (25-OH)', value: '62', unit: 'nmol/L', ref: '75 - 250', flag: 'B', testId: 'vitamin-d' }
  ]
}

interface FxReport {
  id: string
  template: Template
  fileId: string
  pdf: ArrayBuffer
  status: 'pending_review' | 'confirmed'
  confirmedAt: string | null
  dateQuestion: DateQuestion | null
  rows: ReviewRow[]
  flagEdits: Record<string, string>
}

function parseMeasure(text: string, unit: string): Measure | null {
  const m = /^\s*(<=|>=|<|>)?\s*([0-9]+(?:[.,][0-9]+)?)\s*$/.exec(text)
  if (!m) return null
  const num = m[2].replace(',', '.')
  const dot = num.indexOf('.')
  return { value: Number(num), comparator: (m[1] as Comparator) ?? null, unit, decimals: dot === -1 ? 0 : num.length - dot - 1 }
}

const severityRank = (r: ReviewRow): number => (r.issues.some((i) => i.severity === 'meaning') ? 0 : r.issues.length ? 1 : 2)

export function createDevFixtureApi(): HealthlineApi {
  const params = new URLSearchParams(window.location.search).get('fixture') ?? 'full'
  let mode = params
  const wait = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms))
  const delay = (): Promise<void> => wait(mode === 'slow' ? 1500 : 60)

  const info: AppInfo = { name: 'HealthLine', version: '0.1.0 (preview)', dataDir: '(browser preview, no data folder)' }
  const catalogue: TestDef[] = SEEDS.map((s) => ({
    id: s.id,
    name: s.name,
    description: s.description,
    category: 'Blood',
    specimen: 'serum',
    kind: 'quantitative',
    defaultUnit: s.unit,
    loinc: null,
    loincVerified: false,
    aliases: [],
    icon: s.icon
  }))
  const testName = (id: string | null): string | null => catalogue.find((t) => t.id === id)?.name ?? null

  // ----- state -----
  const reports = new Map<string, FxReport>()
  const files = new Map<string, { name: string; bytes: ArrayBuffer }>()
  const displayUnits = new Map<string, string>()
  const failedOnce = new Set<string>()
  let reportSeq = 0
  let ai: AiSettings = { provider: 'anthropic', model: 'claude-opus-5-5', hasKey: mode === 'ai-on' || mode === 'ai-down' }
  let summary: AiSummary | null = null

  // Sample (already confirmed) reports: one invented PDF per date, built on first use.
  const sampleRowsAt = (i: number) => SEEDS.filter((s) => s.values[i] !== null && !s.calculated)
  const sampleFile = (i: number): { fileId: string; boxes: ReturnType<typeof layoutReport>['rows'] } => {
    const fileId = `dev-file-sample-${i + 1}`
    const seeds = sampleRowsAt(i)
    const layout = layoutReport({
      lab: SAMPLE_LAB,
      address: 'Hamra Street, Beirut  -  invented sample report',
      patientLine: 'Patient: Karim Haddad     Born: 15/03/1984     Sex: M',
      dateLine: `Collected: ${SAMPLE_DATES[i].slice(0, 10)}`,
      heading: ['Test', 'Result', 'Unit', 'Reference range', 'Flag'],
      rows: seeds.map((s) => ({ name: s.name, value: String(s.values[i]), unit: s.unit, ref: s.range.replace('–', '-'), flag: '' }))
    })
    if (!files.has(fileId)) files.set(fileId, { name: `sample-report-${i + 1}.pdf`, bytes: pdfBytes(layout.pages) })
    return { fileId, boxes: layout.rows }
  }

  function createReport(t: Template): FxReport {
    const id = `dev-rep-${++reportSeq}`
    const layout = layoutReport({ ...t.report, rows: t.rows.map((r) => ({ name: r.name, value: r.value, unit: r.unit, ref: r.ref, flag: r.flag })) })
    const pdf = pdfBytes(layout.pages)
    const fileId = `dev-file-${id}`
    files.set(fileId, { name: t.fileName, bytes: pdf })
    const rows: ReviewRow[] = t.rows.map((spec, position) => {
      const measure = parseMeasure(spec.value, spec.unit)
      const ref = parseRefRange(spec.ref, { decimalSeparator: t.decimalComma ? ',' : '.' })
      return {
        resultId: `${id}-r${position}`,
        position,
        section: null,
        reportedName: spec.name,
        reportedText: spec.value,
        printedUnit: spec.unit,
        printedRef: spec.ref,
        printedFlag: spec.flag || null,
        testId: spec.testId,
        testName: testName(spec.testId),
        candidates: (spec.candidates ?? []).map((c) => ({ testId: c, name: testName(c) ?? c })),
        measure,
        qualitative: null,
        ref,
        status: measure ? rangeStatus(measure.value, measure.comparator, ref) : 'unknown',
        box: layout.rows[position].box,
        fieldBoxes: layout.rows[position].fields,
        issues: spec.issues ?? [],
        corrected: [],
        accepted: false
      }
    })
    const rep: FxReport = {
      id,
      template: t,
      fileId,
      pdf,
      status: 'pending_review',
      confirmedAt: null,
      dateQuestion: t.dateQuestion ? { ...t.dateQuestion, options: [...t.dateQuestion.options] } : null,
      rows,
      flagEdits: {}
    }
    reports.set(id, rep)
    return rep
  }

  if (mode === 'pending') {
    createReport(QADISHA)
    createReport(ZEITOUN)
  }

  function summaryOf(r: FxReport): ReportSummary {
    const t = r.template
    const open = r.rows.filter((x) => !x.accepted).length
    const collectedAt = r.dateQuestion?.answer ? `${r.dateQuestion.answer}T${t.collectedAt.slice(11)}` : t.collectedAt
    return {
      id: r.id,
      profileId: PROFILE.id,
      labName: t.labName,
      labLocation: t.labLocation,
      collectedAt,
      reportDate: collectedAt.slice(0, 10),
      fasting: true,
      pages: t.report.comments?.length ? 2 : 1,
      status: r.status,
      confirmedAt: r.confirmedAt,
      sourceKind: 'pdf',
      pendingNote:
        r.status === 'pending_review'
          ? [r.dateQuestion && !r.dateQuestion.answer ? 'date to choose' : null, open ? `${open} ${open === 1 ? 'row' : 'rows'} to check` : null].filter(Boolean).join(' · ') || null
          : null
    }
  }

  function blockers(r: FxReport): string[] {
    const out: string[] = []
    if (r.dateQuestion && !r.dateQuestion.answer) out.push(`Choose which date ${r.dateQuestion.printed} means.`)
    const noTest = r.rows.filter((x) => !x.testId).length
    if (noTest) out.push(`${noTest} ${noTest === 1 ? 'row has' : 'rows have'} no test chosen.`)
    const open = r.rows.filter((x) => !x.accepted).length
    if (open) out.push(`${open} ${open === 1 ? 'row is' : 'rows are'} not accepted yet.`)
    return out
  }

  function reviewView(r: FxReport): ReviewView {
    const t = r.template
    const rows = [...r.rows].sort((a, b) => severityRank(a) - severityRank(b) || a.position - b.position)
    return {
      report: { ...summaryOf(r), accession: t.accession, fileName: t.fileName },
      sourceFileId: r.fileId,
      printedPatient: t.printedPatient,
      patientWarning: t.patientWarning,
      dateQuestions: r.dateQuestion ? [{ ...r.dateQuestion }] : [],
      rows: rows.map((x) => ({ ...x, issues: [...x.issues], corrected: [...x.corrected] })),
      blockers: blockers(r)
    }
  }

  const getReport = (id: string): FxReport => {
    const r = reports.get(id)
    if (!r) throw new Error('This report is no longer here. It may have been discarded.')
    return r
  }

  // ----- units (preview: glucose only) -----
  const roundTo = (v: number, d: number): number => Number(v.toFixed(d))
  function toUnit(m: Measure, unit: string): Measure | null {
    if (m.unit === unit) return m
    if (m.unit === 'mmol/L' && unit === 'mg/dL') return { ...m, value: roundTo(m.value * GLUCOSE_FACTOR, 0), unit, decimals: 0 }
    if (m.unit === 'mg/dL' && unit === 'mmol/L') return { ...m, value: roundTo(m.value / GLUCOSE_FACTOR, 1), unit, decimals: 1 }
    return null
  }
  function refToUnit(ref: RefRange | null, from: string, unit: string): RefRange | null {
    if (!ref || from === unit) return ref
    const conv = (v: number | null): number | null => (v === null ? null : toUnit({ value: v, comparator: null, unit: from }, unit)?.value ?? null)
    const low = conv(ref.low)
    const high = conv(ref.high)
    const text = low !== null && high !== null ? `${low} – ${high}` : high !== null ? `< ${high}` : `> ${low}`
    return { text, low, high }
  }
  const unitChoices = (testId: string): string[] => {
    const seed = SEEDS.find((s) => s.id === testId)
    if (testId === GLUCOSE) return ['mg/dL', 'mmol/L']
    return seed ? [seed.unit] : []
  }
  const displayUnit = (testId: string): string | null => displayUnits.get(testId) ?? SEEDS.find((s) => s.id === testId)?.unit ?? null

  // Confirmed results of one test from the sample reports and the confirmed imports, oldest first, as printed.
  interface RawPoint {
    resultId: string
    reportId: string
    collectedAt: string
    labName: string
    measure: Measure
    ref: RefRange | null
    printedText: string
    printedRef: string | null
    corrected: boolean
    fileId: string
    box: ReviewRow['box']
  }
  function rawPoints(testId: string): RawPoint[] {
    const out: RawPoint[] = []
    const seed = SEEDS.find((s) => s.id === testId)
    if (seed && !seed.calculated) {
      const row = buildSampleRow(seed)
      for (const h of row.history) {
        const i = SAMPLE_DATES.indexOf(h.collectedAt)
        const { fileId, boxes } = sampleFile(i)
        const pos = sampleRowsAt(i).findIndex((s) => s.id === testId)
        out.push({
          resultId: h.resultId,
          reportId: `dev-report-${i + 1}`,
          collectedAt: h.collectedAt,
          labName: SAMPLE_LAB,
          measure: h.measure,
          ref: h.ref,
          printedText: String(h.measure.value),
          printedRef: seed.range,
          corrected: false,
          fileId,
          box: boxes[pos]?.box ?? null
        })
      }
    }
    for (const r of reports.values()) {
      if (r.status !== 'confirmed') continue
      const s = summaryOf(r)
      for (const x of r.rows) {
        if (x.testId !== testId || !x.measure) continue
        out.push({
          resultId: x.resultId,
          reportId: r.id,
          collectedAt: s.collectedAt,
          labName: s.labName,
          measure: x.measure,
          ref: x.ref,
          printedText: x.reportedText,
          printedRef: x.printedRef,
          corrected: x.corrected.length > 0,
          fileId: r.fileId,
          box: x.box
        })
      }
    }
    return out.sort((a, b) => a.collectedAt.localeCompare(b.collectedAt))
  }

  function historyView(testId: string): TestHistoryView {
    const def = catalogue.find((t) => t.id === testId)
    if (!def) throw new Error('This test is not in the test list.')
    const unit = displayUnit(testId)
    const points: HistoryPointDetail[] = []
    const excluded: TestHistoryView['excluded'] = []
    for (const p of rawPoints(testId)) {
      const m = unit ? toUnit(p.measure, unit) : p.measure
      if (!m) {
        excluded.push({
          resultId: p.resultId,
          collectedAt: p.collectedAt,
          text: p.printedText,
          unit: p.measure.unit,
          reason: `No verified rule converts ${p.measure.unit} to ${unit} for this test yet.`
        })
        continue
      }
      const ref = refToUnit(p.ref, p.measure.unit, m.unit)
      points.push({
        resultId: p.resultId,
        reportId: p.reportId,
        collectedAt: p.collectedAt,
        labName: p.labName,
        measure: m,
        ref,
        status: rangeStatus(m.value, m.comparator, ref),
        original: { text: p.printedText, unit: p.measure.unit, refText: p.printedRef },
        conversion:
          m.unit === p.measure.unit
            ? null
            : {
                from: p.measure.unit,
                to: m.unit,
                ruleId: 'glucose-mass-molar',
                ruleVersion: 1,
                factor: p.measure.unit === 'mmol/L' ? GLUCOSE_FACTOR : 1 / GLUCOSE_FACTOR,
                source: 'Preview rule only (glucose molar mass 180.16 g/mol). The app uses its versioned table.'
              },
        corrected: p.corrected,
        note: null,
        sourceFileId: p.fileId,
        box: p.box
      })
    }
    return {
      profile: PROFILE,
      test: { id: def.id, name: def.name, description: def.description, icon: def.icon, kind: def.kind, defaultUnit: def.defaultUnit },
      displayUnit: unit,
      unitChoices: unitChoices(testId),
      points,
      excluded,
      rate: robustTrend(points.filter((p) => p.measure).map((p) => ({ date: p.collectedAt, value: p.measure!.value, comparator: p.measure!.comparator })))
    }
  }

  function latestView(): LatestResponse {
    const view = buildView()
    view.rows = view.rows.map((row): ResultRow => {
      if (row.calculated) return row
      const unit = displayUnit(row.test.id) ?? row.measure?.unit ?? ''
      const raw = rawPoints(row.test.id)
      const history: HistoryPoint[] = raw.flatMap((p) => {
        const m = toUnit(p.measure, unit)
        if (!m) return []
        const ref = refToUnit(p.ref, p.measure.unit, unit)
        return [{ resultId: p.resultId, collectedAt: p.collectedAt, measure: m, ref, status: rangeStatus(m.value, m.comparator, ref), labName: p.labName }]
      })
      const latest = history.find((h) => h.resultId === row.rowId) ?? history[history.length - 1]
      const idx = history.indexOf(latest)
      const prev = idx > 0 ? history[idx - 1] : null
      return {
        ...row,
        measure: latest.measure,
        ref: latest.ref,
        status: latest.status,
        previous: prev ? { measure: prev.measure, collectedAt: prev.collectedAt } : null,
        change: prev && !latest.measure.comparator && !prev.measure.comparator ? changeBetween(latest.measure.value, prev.measure.value) : null,
        rate: robustTrend(history.map((h) => ({ date: h.collectedAt, value: h.measure.value, comparator: h.measure.comparator }))),
        history,
        sameLabAndMethod: history.every((h) => h.labName === SAMPLE_LAB)
      }
    })
    view.pending = [...reports.values()].filter((r) => r.status === 'pending_review').map(summaryOf)
    view.aiSummary = summary
    return { kind: 'report', view }
  }

  function aiStatus(): AiStatus {
    if (ai.provider === 'none') return { state: 'off', reason: 'disabled', message: 'AI is turned off in Settings.' }
    if (ai.provider === 'local') return { state: 'off', reason: 'local_not_set_up', message: 'No model on this computer is set up yet.' }
    if (!ai.hasKey) return { state: 'off', reason: 'no_key', message: 'Add an Anthropic API key in Settings to turn on AI summaries.' }
    if (mode === 'ai-down') return { state: 'unavailable', message: "Couldn't reach Anthropic. Check the internet connection, then try again." }
    return { state: 'ready', provider: ai.provider, model: ai.model }
  }

  function writeSummary(): AiSummary {
    const glucose = rawPoints(GLUCOSE).filter((p) => p.reportId.startsWith('dev-rep-'))
    const parts: string[] = []
    const evidence: AiSummary['evidence'] = []
    for (const p of glucose) {
      const mg = toUnit(p.measure, 'mg/dL')!
      const when = p.collectedAt.slice(0, 10)
      parts.push(
        `Fasting glucose was ${p.printedText.replace(',', '.')} ${p.measure.unit}${p.measure.unit !== 'mg/dL' ? ` (${mg.value} mg/dL)` : ''} at ${p.labName} on ${when}, inside that lab's range.`
      )
      evidence.push({ label: `Glucose, ${p.labName}`, resultIds: [p.resultId] })
    }
    parts.push('LDL cholesterol is above the lab range on the latest report and worth asking your doctor about.')
    const ldl = buildView().rows.find((r) => r.test.id === 'ldl')!
    evidence.push({ label: 'LDL cholesterol, latest report', resultIds: [ldl.rowId] })
    return { id: `dev-ai-${Date.now()}`, text: parts.join(' '), model: ai.model, createdAt: new Date().toISOString().slice(0, 19), outdated: false, evidence }
  }

  function importOne(file: ImportFile): ImportOutcome {
    const name = file.name
    if (/\.(jpe?g|png|heic)$/i.test(name) || /scan|photo/i.test(name))
      return { kind: 'unsupported', fileName: name, message: 'Scans and phone photos can be imported from the next version. This file has no text to read.' }
    const existing = [...reports.values()].find((r) => r.template.fileName === name)
    if (existing) return { kind: 'duplicate_file', fileName: name, existingReportId: existing.id }
    if (/fail|broken/i.test(name) && !failedOnce.has(name)) {
      failedOnce.add(name)
      return { kind: 'failed', fileName: name, message: "Couldn't finish reading page 1. Your other files are safe.", retryable: true }
    }
    const t = /zeitoun/i.test(name) ? ZEITOUN : /qadisha|fail|broken/i.test(name) ? { ...QADISHA, fileName: name } : null
    if (!t) return { kind: 'failed', fileName: name, message: 'This PDF has no lab results HealthLine can read.', retryable: false }
    const rep = createReport(t)
    return { kind: 'imported', fileName: name, reportId: rep.id, rows: rep.rows.length, needsReview: rep.rows.filter((r) => r.issues.length).length }
  }

  return {
    app: { info: async () => info },
    profiles: {
      list: async () => (mode === 'noprofile' ? [] : [PROFILE]),
      create: async (input) => {
        mode = 'empty'
        return { ...PROFILE, ...input, id: PROFILE.id, isDemo: false }
      },
      getActive: async () => {
        await delay()
        return mode === 'noprofile' ? null : PROFILE
      },
      setActive: async () => undefined
    },
    tests: { catalogue: async () => catalogue },
    home: {
      latest: async (): Promise<LatestResponse> => {
        await delay()
        if (mode === 'error') throw new Error('The results database could not be opened (preview fixture).')
        if (mode === 'empty' || mode === 'noprofile') {
          if (mode === 'empty' && reports.size) return latestView()
          return { kind: 'empty', profile: mode === 'empty' ? PROFILE : null, pending: [] }
        }
        return latestView()
      }
    },
    demo: {
      open: async () => {
        await delay()
        mode = 'full'
        return PROFILE
      }
    },
    import: {
      pickFiles: async () => [
        { name: QADISHA.fileName, bytes: new ArrayBuffer(8) },
        { name: ZEITOUN.fileName, bytes: new ArrayBuffer(8) },
        { name: 'phone-photo-2023.jpg', bytes: new ArrayBuffer(8) },
        { name: 'broken-report.pdf', bytes: new ArrayBuffer(8) }
      ],
      files: async (_profileId, list) => {
        const out: ImportOutcome[] = []
        for (const f of list) {
          await wait(mode === 'slow' ? 1500 : 500)
          out.push(importOne(f))
        }
        return out
      }
    },
    review: {
      get: async (reportId) => {
        await delay()
        return reviewView(getReport(reportId))
      },
      accept: async (reportId, ids) => {
        const r = getReport(reportId)
        for (const x of r.rows) if (ids.includes(x.resultId)) x.accepted = true
        return reviewView(r)
      },
      correct: async (input) => {
        await delay()
        const r = [...reports.values()].find((rep) => rep.rows.some((x) => x.resultId === input.resultId))
        if (!r) throw new Error('This result is no longer here.')
        const x = r.rows.find((row) => row.resultId === input.resultId)!
        const text = input.value.trim()
        if (input.field === 'value') {
          const m = parseMeasure(text, x.measure?.unit ?? x.printedUnit ?? '')
          if (!m) throw new Error(`Type the result as a number, for example 0.8 or <0.01.`)
          x.measure = m
        } else if (input.field === 'unit') {
          if (!text) throw new Error('Type the unit, for example mg/dL.')
          if (x.measure) x.measure = { ...x.measure, unit: text }
        } else if (input.field === 'ref') {
          const ref = parseRefRange(text)
          if (!ref) throw new Error('Type the range like 3.5 - 5.0, < 200 or > 40.')
          x.ref = ref
        } else if (input.field === 'test') {
          if (!testName(text)) throw new Error('Choose a test from the list.')
          x.testId = text
          x.testName = testName(text)
        } else {
          r.flagEdits[x.resultId] = text
        }
        x.status = x.measure ? rangeStatus(x.measure.value, x.measure.comparator, x.ref) : 'unknown'
        x.issues = x.issues.filter((i) => i.field !== input.field)
        if (!x.corrected.includes(input.field)) x.corrected.push(input.field)
        return reviewView(r)
      },
      answerDate: async (reportId, _field, iso) => {
        const r = getReport(reportId)
        if (r.dateQuestion) r.dateQuestion.answer = iso
        return reviewView(r)
      },
      confirm: async (reportId, opts) => {
        await delay()
        const r = getReport(reportId)
        const b = blockers(r)
        if (b.length) throw new Error(b[0])
        if (r.template.patientWarning && !opts.patientConfirmed) throw new Error('Confirm that this report is yours first.')
        r.status = 'confirmed'
        r.confirmedAt = new Date().toISOString().slice(0, 19)
        if (summary) summary = { ...summary, outdated: true }
        return { confirmed: r.rows.length }
      },
      discard: async (reportId) => {
        await delay()
        const r = getReport(reportId)
        reports.delete(reportId)
        files.delete(r.fileId)
      }
    },
    files: {
      original: async (fileId) => {
        await delay()
        if (fileId.startsWith('dev-file-sample-')) sampleFile(Number(fileId.slice('dev-file-sample-'.length)) - 1)
        const f = files.get(fileId)
        if (!f) throw new Error('The original file is missing from the data folder.')
        return { mime: 'application/pdf', name: f.name, bytes: f.bytes.slice(0) }
      }
    },
    history: {
      test: async (_profileId, testId) => {
        await delay()
        return historyView(testId)
      },
      setDisplayUnit: async (_profileId, testId, unit) => {
        if (unit === null) displayUnits.delete(testId)
        else displayUnits.set(testId, unit)
      }
    },
    ai: {
      status: async () => {
        await delay()
        return aiStatus()
      },
      settings: async () => ai,
      setSettings: async (input) => {
        ai = { ...ai, ...input }
        return ai
      },
      setKey: async (key) => {
        if (!key.trim()) throw new Error('Paste the key first.')
        ai = { ...ai, hasKey: true }
        return ai
      },
      clearKey: async () => {
        ai = { ...ai, hasKey: false }
        return ai
      },
      summarize: async () => {
        await wait(1200)
        const status = aiStatus()
        if (status.state !== 'ready') return { kind: 'failed', status }
        summary = writeSummary()
        return { kind: 'ok', summary }
      },
      latestSummary: async () => summary
    }
  }
}
