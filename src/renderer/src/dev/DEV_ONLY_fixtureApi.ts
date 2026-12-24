// DEV ONLY. A stand-in for window.healthline, loaded only when the preload bridge is missing
// (the renderer opened in a plain browser for a visual check). Inside the Electron app the real
// data layer is always used. All people, labs, values and files here are invented, and the one
// conversion factor below exists only so the preview can show a unit switch.
//
// Query switches for previews: ?fixture=empty | noprofile | error | slow | pending | scan | ai-down | ai-on
//   scan     = the two sample reports as OCR-read scans (page image, a failed page, one reading the AI disagrees with)
//   pending  = both Stage 1 sample reports already imported and waiting for review
//   ai-on    = an (invented) API key is already saved, so AI summaries can be written
//   ai-down  = a key is saved but the provider cannot be reached
import type { HealthlineApi } from '../../../shared/api'
import type {
  HandResult,
  ManualLineCheck,
  AiSettings,
  AiStatus,
  AiSummary,
  AppInfo,
  Comparator,
  BatchProgress,
  DateQuestion,
  DuplicateQuestion,
  FileProgress,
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
  TestHistoryView, TimelineView } from '../../../shared/types'
import { changeBetween, rangeStatus, robustTrend } from '../../../core'
import { parseRange } from '../../../core/parse'
import { SAMPLE_DATES, SAMPLE_PROFILE as PROFILE, SAMPLE_SEEDS as SEEDS, buildSampleRow, buildSampleView as buildView } from '../samples/syntheticResults'
import { layoutReport, pdfBytes, type FixtureReport } from './fixturePdf'
import { loadSourcePdf } from '../lib/pdf'

/** Draws a page of a preview PDF to PNG bytes (the preview's stand-in for a straightened page photo). */
async function renderPagePng(sourceFileId: string, page: number): Promise<ArrayBuffer> {
  const doc = await loadSourcePdf(sourceFileId)
  const p = await doc.getPage(Math.min(page, doc.numPages))
  const viewport = p.getViewport({ scale: 2 })
  const canvas = document.createElement('canvas')
  canvas.width = Math.ceil(viewport.width)
  canvas.height = Math.ceil(viewport.height)
  await p.render({ canvas, viewport }).promise
  const blob = await new Promise<Blob | null>((res) => canvas.toBlob(res, 'image/png'))
  if (!blob) throw new Error('The page picture could not be drawn.')
  return blob.arrayBuffer()
}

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
  /** ?fixture=scan: shown as a scanned report read by OCR alone (Stage 2 review preview). */
  aiCheck: ReviewView['aiCheck']
  pages: ReviewView['pages']
  duplicates: DuplicateQuestion[]
  /** ?fixture=scan: printed lines the preview pretends OCR did not read (N-014). */
  unreadLines: ReviewView['unreadLines']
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

  const info: AppInfo = { name: 'HealthLine', version: '0.1.0 (preview)', dataDir: '(browser preview, no data folder)', homepage: 'https://github.com/alistotleLB/HealthLine' }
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
  const progressListeners = new Set<(batch: BatchProgress) => void>()
  let batchCount = 0
  let manualCount = 0
  const handResults: HandResult[] = []
  let reportSeq = 0
  let ai: AiSettings = { provider: 'anthropic', model: 'claude-opus-5-6', hasKey: mode === 'ai-on' || mode === 'ai-down' }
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

  function createReport(t: Template, asScan = false): FxReport {
    const id = `dev-rep-${++reportSeq}`
    const layout = layoutReport({ ...t.report, rows: t.rows.map((r) => ({ name: r.name, value: r.value, unit: r.unit, ref: r.ref, flag: r.flag })) })
    const pdf = pdfBytes(layout.pages)
    const fileId = `dev-file-${id}`
    files.set(fileId, { name: t.fileName, bytes: pdf })
    const rows: ReviewRow[] = t.rows.map((spec, position) => {
      const measure = parseMeasure(spec.value, spec.unit)
      const ref = parseRange(spec.ref, { decimalComma: !!t.decimalComma })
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
        accepted: false,
        added: false,
        readBy: ['text'],
        readOnce: false,
        otherReading: null,
        confidence: null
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
      flagEdits: {},
      aiCheck: { state: 'not_needed', message: null },
      pages: [],
      duplicates: [],
      unreadLines: []
    }
    if (mode === 'scan' || asScan) {
      // N-014 preview: the last two printed rows were "not read"; they are offered as unread lines instead.
      for (const lost of rep.rows.splice(-2)) {
        if (!lost.box) continue
        rep.unreadLines.push({
          id: `dev-unread-${id}-${lost.position}`,
          page: lost.box.page,
          box: lost.box,
          text: [lost.reportedName, lost.reportedText, lost.printedUnit, lost.printedRef].filter(Boolean).join(' '),
          answer: null,
          resultId: null
        })
      }
      // Stage 2 preview: the report as a two-page scan read by OCR alone; one value read differently by the AI.
      rep.aiCheck = { state: 'not_run', message: null }
      // Page 1 shows as a page image (rendered from the preview PDF, so the outline boxes still fit).
      rep.pages = [
        { page: 1, view: 'image', imageId: `dev-page-${id}-1`, reader: 'ocr', failed: null },
        { page: 2, view: 'pdf', imageId: null, reader: 'ocr', failed: 'The photo of this page was too blurred to read.' }
      ]
      const pick = Math.max(0, rep.rows.findIndex((x) => /[.,]/.test(x.reportedText)))
      rep.rows = rep.rows.map((x, i) => {
        if (i !== pick) return { ...x, readBy: ['ocr'], readOnce: true, confidence: 0.86 }
        const other = x.reportedText.includes(',') ? x.reportedText.replace(',', '') : x.reportedText.replace('.', ',')
        return {
          ...x,
          readBy: ['ocr', 'vision'],
          otherReading: { reader: 'vision', fields: { value: other } },
          issues: [{ field: 'value', kind: 'readers_disagree', severity: 'meaning', message: `OCR read ${x.reportedText}, the AI read ${other}. Check the page.` }, ...x.issues],
          confidence: 0.41
        }
      })
    }
    reports.set(id, rep)
    return rep
  }

  if (mode === 'pending' || mode === 'scan') {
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
    const unread = r.unreadLines.filter((l) => l.answer === null).length
    if (unread) out.push(unread === 1 ? '1 printed line was not read. Add or dismiss it.' : `${unread} printed lines were not read. Add or dismiss each one.`)
    return out
  }

  function reviewView(r: FxReport): ReviewView {
    const t = r.template
    const rows = [...r.rows].sort((a, b) => severityRank(a) - severityRank(b) || a.position - b.position)
    return {
      tests: [],
      report: { ...summaryOf(r), accession: t.accession, fileName: t.fileName },
      sourceFileId: r.fileId,
      printedPatient: t.printedPatient,
      patientWarning: t.patientWarning,
      dateQuestions: r.dateQuestion ? [{ ...r.dateQuestion }] : [],
      rows: rows.map((x) => ({ ...x, issues: [...x.issues], corrected: [...x.corrected] })),
      blockers: blockers(r),
      pages: r.pages,
      aiCheck: r.aiCheck,
      duplicates: r.duplicates.map((d) => ({ ...d })),
      supersedes: null, amendQuestion: null,
      unreadLines: r.unreadLines.map((l) => ({ ...l })),
      autoAdded: null,
      aiFirst: false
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
    view.addedByHand = [...handResults]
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
    if (!/\.(pdf|jpe?g|png|heic)$/i.test(name))
      return { kind: 'unsupported', fileName: name, message: 'HealthLine reads lab reports saved as PDF, JPG, PNG or HEIC files, and this file is none of these.' }
    const existing = [...reports.values()].find((r) => r.template.fileName === name)
    if (existing) return { kind: 'duplicate_file', fileName: name, existingReportId: existing.id }
    if (/fail|broken/i.test(name) && !failedOnce.has(name)) {
      failedOnce.add(name)
      return { kind: 'failed', fileName: name, message: "Couldn't finish reading page 1. Your other files are safe.", retryable: true }
    }
    const photo = /\.(jpe?g|png|heic)$/i.test(name) || /scan|photo/i.test(name)
    const t = /zeitoun/i.test(name) ? ZEITOUN : /qadisha|fail|broken/i.test(name) || photo ? { ...QADISHA, fileName: name } : null
    if (!t) return { kind: 'failed', fileName: name, message: 'This PDF has no lab results HealthLine can read.', retryable: false }
    const rep = createReport(t, photo)
    return { kind: 'imported', fileName: name, reportId: rep.id, rows: rep.rows.length, needsReview: rep.rows.filter((r) => r.issues.length).length }
  }

  return {
    app: {
      info: async () => info,
      changelog: async () => [{ version: '0.1.0', items: ['Preview: invented sample data.'] }],
      intro: async () => ({ show: 'none', whatsNew: [] }),
      tourDone: async () => undefined,
      openHomepage: async () => undefined
    },
    updates: {
      state: async () => ({ state: 'unsupported', reason: 'dev' }),
      check: async () => ({ state: 'unsupported', reason: 'dev' }),
      restart: async () => undefined,
      onState: () => () => undefined
    },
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
      setActive: async () => undefined,
      delete: async () => {
        mode = 'noprofile'
      }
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
    import: {
      pickFiles: async () => ({ leftOut: null, files: [
        { name: QADISHA.fileName, bytes: new ArrayBuffer(8) },
        { name: ZEITOUN.fileName, bytes: new ArrayBuffer(8) },
        { name: 'phone-photo-2023.jpg', bytes: new ArrayBuffer(8) },
        { name: 'broken-report.pdf', bytes: new ArrayBuffer(8) }
      ] }),
      onProgress: (listener) => {
        progressListeners.add(listener)
        return () => progressListeners.delete(listener)
      },
      unfinished: async () => [],
      retry: async () => [],
      dismiss: async () => {},
      files: async (_profileId, list) => {
        // Emits per-file progress like the real import: waiting -> reading page n of m -> outcome.
        const batch: BatchProgress = {
          batchId: `dev-batch-${++batchCount}`,
          profileId: PROFILE.id,
          startedAt: new Date().toISOString().slice(0, 19),
          done: false,
          files: list.map((f, index): FileProgress => ({ index, fileName: f.name, state: 'waiting', pagesDone: 0, pageCount: null, failedPages: [], reportId: null, message: null }))
        }
        const emit = (): void => {
          const copy: BatchProgress = { ...batch, files: batch.files.map((f) => ({ ...f, failedPages: [...f.failedPages] })) }
          for (const l of progressListeners) l(copy)
        }
        emit()
        const out: ImportOutcome[] = []
        for (const [i, f] of list.entries()) {
          const row = batch.files[i]
          row.state = 'reading'
          row.pageCount = 2
          emit()
          for (let pg = 1; pg <= 2; pg++) {
            await wait(mode === 'slow' ? 750 : 250)
            row.pagesDone = pg
            emit()
          }
          const o = importOne(f)
          out.push(o)
          row.state = o.kind === 'imported' ? 'done' : o.kind === 'duplicate_file' ? 'duplicate' : o.kind
          row.reportId = o.kind === 'imported' ? o.reportId : null
          row.message = o.kind === 'imported' ? null : o.kind === 'duplicate_file' ? (o.message ?? null) : o.message
          emit()
        }
        batch.done = true
        emit()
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
          const ref = parseRange(text)
          if (!ref) throw new Error('Type the range like 3.5 - 5.0, < 200 or > 40.')
          x.ref = ref
        } else if (input.field === 'test') {
          if (!testName(text)) throw new Error('Choose a test from the list.')
          x.testId = text
          x.testName = testName(text)
        } else if (input.field === 'method' || input.field === 'specimen') {
          x[input.field] = text || null
          return reviewView(r)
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
      },
      deleteReport: async (reportId) => {
        await delay()
        const r = getReport(reportId)
        reports.delete(reportId)
        files.delete(r.fileId)
      },
      removeRow: async (reportId, resultId) => {
        await delay()
        const r = getReport(reportId)
        r.rows = r.rows.filter((x) => x.resultId !== resultId)
        return reviewView(r)
      },
      checkWithAi: async (reportId) => {
        const r = getReport(reportId)
        await wait(1500)
        r.aiCheck = { state: 'done', message: null }
        r.rows = r.rows.map((x) => ({ ...x, readOnce: false, readBy: x.readBy.includes('vision') ? x.readBy : ['ocr', 'vision'] }))
        return reviewView(r)
      },
      answerDuplicate: async (reportId, resultId, answer) => {
        const r = getReport(reportId)
        const d = r.duplicates.find((q) => q.resultId === resultId)
        if (!d) throw new Error('That question is no longer open.')
        d.answer = answer
        return reviewView(r)
      },
      answerAmendment: async (reportId) => reviewView(getReport(reportId)),
      answerUnread: async (reportId, lineId, answer) => {
        const r = getReport(reportId)
        const l = r.unreadLines.find((x) => x.id === lineId)
        if (!l) throw new Error('That printed line is no longer on this report.')
        if (l.answer === 'added') return reviewView(r)
        if (answer === 'dismissed') {
          l.answer = 'dismissed'
          return reviewView(r)
        }
        const m = /(^|\s)[<>]?\d/.exec(l.text)
        const name = m && m.index > 0 ? l.text.slice(0, m.index).trim() : ''
        const resultId = `dev-added-${lineId}`
        r.rows.push({
          resultId,
          position: r.rows.reduce((n, x) => Math.max(n, x.position + 1), 0),
          section: null,
          reportedName: name,
          reportedText: name ? l.text.slice(name.length).trim() : l.text,
          printedUnit: null,
          printedRef: null,
          printedFlag: null,
          testId: null,
          testName: null,
          candidates: [],
          measure: null,
          qualitative: null,
          ref: null,
          status: 'unknown',
          box: l.box,
          fieldBoxes: {},
          issues: [
            { field: 'value', kind: 'unparsed', severity: 'meaning', message: 'Added from a printed line HealthLine did not read. Type the value as printed.' },
            { field: 'test', kind: 'unknown_test', severity: 'check', message: 'Choose which test this line is.' }
          ],
          corrected: [],
          accepted: false,
          added: false,
          readBy: ['ocr'],
          readOnce: true,
          otherReading: null,
          confidence: null
        })
        l.answer = 'added'
        l.resultId = resultId
        return reviewView(r)
      }
    },
    files: {
      original: async (fileId) => {
        await delay()
        if (fileId.startsWith('dev-file-sample-')) sampleFile(Number(fileId.slice('dev-file-sample-'.length)) - 1)
        const f = files.get(fileId)
        if (!f) throw new Error('The original file is missing from the data folder.')
        return { mime: 'application/pdf', name: f.name, bytes: f.bytes.slice(0) }
      },
      dropped: async (files) => files.map(() => null),
      pageImage: async (imageId) => {
        // dev-page-<reportId>-<page>: the preview PDF's page drawn to a PNG, standing in for a straightened photo.
        const m = /^dev-page-(.+)-(\d+)$/.exec(imageId)
        const r = m ? reports.get(m[1]) : undefined
        if (!m || !r) throw new Error('That page picture is not in HealthLine.')
        return { mime: 'image/png', bytes: await renderPagePng(r.fileId, Number(m[2])) }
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
      },
      // Preview only: own tests do not exist in the fixture.
      mergeOwnTest: async (_profileId, _ownTestId, intoTestId) => historyView(intoTestId),
      // Preview only: targets are not kept in the fixture.
      setTarget: async (_profileId, testId) => historyView(testId),
      // Preview only: Stage 5 screens are checked against the built app, not the fixture.
      review: async () => ({ findings: [], basedOn: { results: 0, reports: 0, firstOn: null, lastOn: null }, ai: null })
    },
    questions: {
      list: async () => [],
      add: async () => [],
      update: async () => [],
      remove: async () => [],
      move: async () => []
    },
    // Preview only: the Timeline is checked against the built app, not the fixture.
    timeline: (() => {
      const empty = async (): Promise<TimelineView> => ({ profileId: PROFILE.id, today: '2026-12-12', range: null, entries: [], medicines: [], reports: [], measurements: [], events: [], documents: [] })
      const no = async (): Promise<TimelineView> => {
        throw new Error('Not in the preview.')
      }
      return {
        get: empty,
        addEvent: no,
        updateEvent: no,
        removeEvent: no,
        addMedicine: no,
        updateMedicine: no,
        changeDose: no,
        stopMedicine: no,
        updateSpan: no,
        removeLastSpan: no,
        removeMedicine: no,
        addMeasurement: no,
        updateMeasurement: no,
        removeMeasurement: no
      }
    })(),
    // Preview only: Documents are checked against the built app, not the fixture.
    documents: (() => {
      const no = async (): Promise<never> => {
        throw new Error('Not in the preview.')
      }
      return {
        list: async () => ({ profileId: PROFILE.id, documents: [] }),
        pickFiles: async () => ({ files: [], leftOut: null }),
        add: no,
        update: no,
        remove: no,
        readAgain: no,
        suggestDate: async () => null,
        link: no,
        unlink: no,
        text: async () => [],
        original: no,
        search: async () => [],
        onChanged: () => () => {}
      }
    })(),
    // Preview only: search is checked against the built app, not the fixture.
    search: {
      everything: async (profileId, query) => ({
        profileId,
        query,
        words: [],
        groups: [
          { key: 'results', hits: [], total: 0 },
          { key: 'timeline', hits: [], total: 0 },
          { key: 'documents', hits: [], total: 0 }
        ],
        documentsReading: 0
      })
    },
    // Preview only: the visit report needs the main process to print; it is checked against the built app.
    visit: {
      data: async () => {
        throw new Error('The visit report needs the desktop app.')
      },
      preview: async () => {
        throw new Error('The visit report needs the desktop app.')
      },
      save: async () => ({ kind: 'cancelled' }),
      showSaved: async () => {}
    },
    // Preview only: backup and restore need the main process; they are checked against the built app.
    backup: {
      saveNow: async () => ({ kind: 'cancelled' }),
      showSaved: async () => {},
      pickRestore: async () => ({ kind: 'cancelled' }),
      restore: async () => {
        throw new Error('Restore needs the desktop app.')
      },
      cancelRestore: async () => {},
      schedule: async () => ({ frequency: 'off', folder: null, defaultFolder: 'C:\\Users\\you\\Documents\\HealthLine backups', last: null, lastSavedAt: null, running: false }),
      setFrequency: async () => {
        throw new Error('Automatic backups need the desktop app.')
      },
      pickFolder: async () => ({ frequency: 'off', folder: null, defaultFolder: 'C:\\Users\\you\\Documents\\HealthLine backups', last: null, lastSavedAt: null, running: false }),
      showFolder: async () => {}
    },
    // Preview only: reminders are checked against the built app, not the fixture.
    reminders: {
      list: async () => buildView().reminders,
      set: async () => {
        throw new Error('Not in the preview.')
      },
      remove: async () => {
        throw new Error('Not in the preview.')
      }
    },
    // Preview only: the Stage 4 screens are checked against the built app, not the fixture.
    allResults: { get: async () => null },
    compare: { get: async () => null },
    labs: {
      rename: async () => {},
      answer: async () => {}
    },
    manual: {
      add: async (input, confirmed) => {
        await delay()
        const m = parseMeasure(input.valueText, input.unit ?? '')
        if (!m) return { kind: 'invalid', message: 'Type the result as a number, for example 5.6 or <0.01.' }
        if (!input.unit?.trim()) return { kind: 'invalid', message: 'Type the unit, for example mg/dL.' }
        if (!/^\d{4}-\d{2}-\d{2}/.test(input.collectedAt)) return { kind: 'invalid', message: 'Choose the date the sample was taken.' }
        if (!confirmed && m.value >= 1000) return { kind: 'check', messages: [`${input.valueText} is far outside what this test usually shows; check for a missing decimal point.`], duplicate: null }
        const n = ++manualCount
        return { kind: 'saved', reportId: `dev-manual-rep-${n}`, resultId: `dev-manual-res-${n}` }
      },
      // Preview only: simple checks (a missing unit, a value of 1000 or more), no duplicate search.
      addReport: async (input, confirmed) => {
        await delay()
        if (!/^\d{4}-\d{2}-\d{2}/.test(input.collectedAt)) return { kind: 'invalid', message: 'Enter the date the blood was taken, such as 2025-05-04.' }
        const lines: ManualLineCheck[] = input.lines.map((l, index) => {
          if (!l.valueText.trim()) return { index, state: 'empty', messages: [], duplicate: null }
          const m = parseMeasure(l.valueText, l.unit ?? '')
          if (!m) return { index, state: 'invalid', messages: ['Type a number such as 5.6, or <0.01 when the lab printed a sign.'], duplicate: null }
          if (m.value >= 1000) return { index, state: 'check', messages: [`The value "${l.valueText.trim()}" is too high to be real for this test; a decimal point may be missing.`], duplicate: null }
          return { index, state: 'ok', messages: [], duplicate: null }
        })
        const typed = lines.filter((c) => c.state !== 'empty')
        const ready = typed.length > 0 && typed.every((c) => c.state === 'ok' || (c.state === 'check' && input.lines[c.index].markedRight && c.messages.every((m) => (input.lines[c.index].approvedMessages ?? []).includes(m))))
        if (!confirmed || !ready) return { kind: 'checked', lines, ready }
        const n = ++manualCount
        const reportId = `dev-manual-rep-${n}`
        const resultIds = typed.map((c, k) => {
          const l = input.lines[c.index]
          const id = `dev-manual-res-${n}-${k}`
          const t = catalogue.find((x) => x.id === l.testId)
          handResults.unshift({ resultId: id, reportId, testId: l.testId, testName: t?.name ?? l.testId, icon: t?.icon ?? 'flask', collectedAt: input.collectedAt, text: l.valueText.trim(), unit: l.unit, status: 'unknown' })
          return id
        })
        return { kind: 'saved', reportId, resultIds }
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
      latestSummary: async () => summary,
      reviewHistory: async () => ({ kind: 'failed', status: { state: 'unavailable', message: 'Not in the preview.' } }),
      suggestQuestions: async () => ({ kind: 'failed', status: { state: 'unavailable', message: 'Not in the preview.' }, questions: [] }),
      ask: async () => ({ kind: 'failed', status: { state: 'unavailable', message: 'Not in the preview.' } }),
      askHistory: async () => []
    }
  }
}
