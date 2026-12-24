// The one data layer. All SQL in the app lives in src/main/db. Encryption can be added later
// behind this class (e.g. by swapping openDatabase) without touching callers.
import { randomUUID } from 'node:crypto'
import { join } from 'node:path'
import { DERIVED } from '../../core/derived'
import type { DatabaseSync, SQLInputValue } from 'node:sqlite'
import type {
  Comparator,
  PersonalTarget,
  DateQuestion,
  FileState,
  Lang,
  NewProfile,
  Profile,
  ReportStatus,
  ReportSummary,
  ReviewField,
  ReviewIssue,
  SampleKind,
  Sex,
  SourceBox,
  TestCandidate,
  TestDef,
  Measurement,
  MeasurementKind,
  Medicine,
  MedicineKind,
  MedicineSpan,
  TimelineEvent,
  TimelineEventKind,
  DocumentLinkRef,
  DocumentTextState
} from '../../shared/types'
import { labKey } from '../../core/labs'
import { normalizeLabel } from '../../core/match'
import { normaliseUnit } from '../../core/units'
import { decimalEvidence, rangeMisreadBy140, rereadAs, styleOfEvidence, valueMisreadBy140 } from '../../core/parse'
import { reportSampleKinds, sampleContradicts, sampleQuestion } from '../../core/sample'
import { possibleTests, waitingNote } from '../../core/review-rules'
import { currentSchemaVersion, openDatabase } from './database'

export type SourceKind = ReportSummary['sourceKind']
export type ResultStatus = 'pending' | 'confirmed'

export interface NewSourceFile {
  profileId: string
  sha256: string
  storedPath: string // relative to <dataDir>/files/
  mime: string
  originalName: string
  sizeBytes?: number | null
}

export interface SourceFile extends NewSourceFile {
  id: string
  addedAt: string
}

export interface NewReport {
  profileId: string
  sourceFileId?: string | null
  labName: string
  labLocation?: string | null
  collectedAt: string
  reportDate?: string | null
  fasting?: boolean | null
  pages?: number
  status: ReportStatus
  supersedesReportId?: string | null
  accession?: string | null
  sourceKind: SourceKind
  pendingNote?: string | null
  confirmedAt?: string | null
  layoutKey?: string | null
  extract?: ReportExtract | null
}

/** What the reader found on the report besides its rows. Kept for review and context; never results. */
export interface ReportExtract {
  language: Lang | 'mixed'
  printedPatient: { name: string | null; dateOfBirth: string | null; dobIso: string | null; dobCandidates: string[]; sex: Sex | null }
  /** The patient each page prints (a file can hold two people's reports). Missing on reports from before 1.4.0. */
  pagePatients?: { page: number; name: string | null; dateOfBirth: string | null; days: string[] }[]
  /** The collection date each page prints beside a label: compared with the report's own, also when that is answered later. */
  pageDates?: { page: number; printed: string; days: string[] }[]
  /** Pages read by a Retry whose printed lines were not checked yet (with linesUnchecked, on a report already added). */
  uncheckedPages?: number[]
  /** The check for printed lines no row covers has not finished: nothing is added automatically, and Review says so. */
  linesUnchecked?: boolean
  comments: string[]
  amended: boolean
  /** The report's decimal style (true = comma, false = point, null/missing = unknown); typed corrections are read the same way. */
  decimalComma?: boolean | null
  /** Values printed in a Previous column: context only, never imported as results. */
  previousRows: { reportedName: string; reportedText: string; unit: string | null; testId: string | null }[]
  /** No results table was found on the scan or photo: its lines were offered as unread lines (Review says so). */
  noTable?: boolean
  /** Scans and photos read by the AI rows reading (N-018): OCR rows and unread lines are not shown. */
  aiFirst?: boolean
  /** Rows HealthLine added automatically when the report was imported (N-018), when it did. */
  autoAdded?: number
  /** The lab name exactly as printed (N-020), when the report is filed under another spelling or an edited name. */
  printedLabName?: string | null
  /** A known lab this report's lab name looks like (N-020): Ali is asked once whether they are the same lab. */
  labQuestion?: { sameAs: string } | null
  /** Another report with the same number that may be another version of this one, but whose lab or collection date
   *  does not settle it (audit A2). Asked on Review. */
  amendQuestion?: { reportId: string } | null
  /** What Ali answered about it: versions of one report (`same`), or different reports. Kept for good, and read from either
   *  report (Store.amendAnswer), so nothing the app learns later goes against it. */
  amendAnswers?: { reportId: string; same: boolean }[]
}

export interface StoredReport extends ReportSummary {
  sourceFileId: string | null
  supersedesReportId: string | null
  accession: string | null
  createdAt: string
  layoutKey: string | null
  extract: ReportExtract | null
}

/** Per-row review state from the reader. Printed fields are exactly as printed. */
export interface ReviewState {
  section: string | null
  labelAlt: string | null
  printedUnit: string | null
  printedRef: string | null
  printedFlag: string | null
  issues: ReviewIssue[]
  fieldBoxes: Partial<Record<ReviewField, SourceBox>>
  candidates: TestCandidate[]
  /** The AI's suggested test (N-020), pre-selected; learned as the lab's alias once Ali accepts it. */
  aiSuggested?: string | null
  box: SourceBox | null
}

export interface LabLayout {
  layoutKey: string
  labName: string | null
  dateFormat: 'dmy' | 'mdy' | null
}

export interface NewResult {
  reportId: string
  /** Optional: the profile always comes from the report. A different profile here is rejected. */
  profileId?: string
  testId: string | null
  position?: number
  reportedName: string
  reportedText: string // exactly as printed
  value?: number | null
  comparator?: Comparator | null
  unit?: string | null
  refText?: string | null
  refLow?: number | null
  refHigh?: number | null
  labFlag?: string | null
  qualitative?: string | null
  specimen?: string | null
  method?: string | null
  fasting?: boolean | null
  status: ResultStatus
  page?: number | null
  bbox?: { x: number; y: number; w: number; h: number } | null
  note?: string | null
  review?: ReviewState | null
  accepted?: boolean
  valueDecimals?: number | null
}

export interface StoredResult {
  id: string
  reportId: string
  profileId: string
  testId: string | null
  position: number
  reportedName: string
  reportedText: string
  value: number | null
  comparator: Comparator | null
  unit: string | null
  refText: string | null
  refLow: number | null
  refHigh: number | null
  labFlag: string | null
  qualitative: string | null
  specimen: string | null
  method: string | null
  fasting: boolean | null
  status: ResultStatus
  page: number | null
  bbox: { x: number; y: number; w: number; h: number } | null
  note: string | null
  createdAt: string
  review: ReviewState | null
  accepted: boolean
  valueDecimals: number | null
}

/** A confirmed result joined with its (confirmed) report. */
export interface ConfirmedResult extends StoredResult {
  collectedAt: string
  labName: string
  sourceFileId: string | null
}

/** Fields of a result that a correction may change. reported_name / reported_text are never correctable. */
export type CorrectableField =
  | 'value'
  | 'comparator'
  | 'unit'
  | 'refText'
  | 'refLow'
  | 'refHigh'
  | 'labFlag'
  | 'qualitative'
  | 'specimen'
  | 'method'
  | 'testId'
  | 'note'

const CORRECTABLE_COLUMNS: Record<CorrectableField, string> = {
  value: 'value',
  comparator: 'comparator',
  unit: 'unit',
  refText: 'ref_text',
  refLow: 'ref_low',
  refHigh: 'ref_high',
  labFlag: 'lab_flag',
  qualitative: 'qualitative',
  specimen: 'specimen',
  method: 'method',
  testId: 'test_id',
  note: 'note'
}

const NUMERIC_FIELDS = new Set<CorrectableField>(['value', 'refLow', 'refHigh'])

/** Fields that decide whether a row matches a confirmed result (services/duplicates.ts sameMeasure). */
const DUPLICATE_FIELDS = new Set<CorrectableField>(['value', 'comparator', 'unit', 'qualitative', 'testId'])

export interface Correction {
  id: string
  resultId: string
  field: string
  oldValue: string | null
  newValue: string | null
  reason: string | null
  createdAt: string
}

/** One statement of an AI output and the results behind it; key ties it to a finding (Stage 5). */
export interface AiEvidence {
  label: string
  resultIds: string[]
  key?: string
  /** Timeline entries behind the sentence (Ask my records, 0.11.0). */
  entryKeys?: string[]
}

export interface NewAiOutput {
  profileId: string
  reportId?: string | null
  kind: string
  text: string
  model: string
  input: unknown
  evidence: AiEvidence[]
  createdAt?: string
  /** Save already outdated (the profile's confirmed data changed while the output was being written). */
  outdated?: boolean
}

export interface StoredAiOutput {
  id: string
  profileId: string
  reportId: string | null
  kind: string
  text: string
  model: string
  createdAt: string
  inputJson: string
  evidence: AiEvidence[]
  outdated: boolean
}

export interface DoctorQuestionRow {
  id: string
  profileId: string
  text: string
  source: 'ai' | 'person'
  findingKey: string | null
  aiOutputId: string | null
  position: number
  updatedAt: string
}

export interface StoredReminder {
  id: string
  profileId: string
  testId: string
  testName: string
  icon: string
  everyMonths: number | null
  dueOn: string | null
  sinceDay: string
  setOn: string
  note: string | null
}

export interface NewTimelineEvent {
  profileId: string
  kind: string
  title: string
  startsAt: string
  endsAt?: string | null
  details?: string | null
}

/** One file of an import batch (Stage 2, batches builder). */
export interface BatchFileRow {
  batchId: string
  idx: number
  fileName: string
  storedPath: string | null
  mime: string | null
  sha256: string | null
  sizeBytes: number | null
  state: FileState
  pagesDone: number
  pageCount: number | null
  failedPages: number[]
  reportId: string | null
  existingReportId: string | null
  message: string | null
  retryable: boolean
}

export interface StoredBatch {
  id: string
  profileId: string
  startedAt: string
  finishedAt: string | null
  files: BatchFileRow[]
}

type Row = Record<string, SQLInputValue>

const ACTIVE_PROFILE_KEY = 'activeProfileId'
const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/

const now = (): string => new Date().toISOString()
const b2i = (b: boolean | null | undefined): number | null => (b === null || b === undefined ? null : b ? 1 : 0)
const i2b = (v: SQLInputValue): boolean | null => (v === null || v === undefined ? null : Number(v) !== 0)
const str = (v: SQLInputValue): string | null => (v === null || v === undefined ? null : String(v))
const num = (v: SQLInputValue): number | null => (v === null || v === undefined ? null : Number(v))

function toProfile(r: Row): Profile {
  return {
    id: String(r.id),
    name: String(r.name),
    dateOfBirth: String(r.date_of_birth),
    sex: String(r.sex) as Sex,
    isDemo: Number(r.is_demo) === 1,
    createdAt: String(r.created_at)
  }
}

function toReport(r: Row): StoredReport {
  return {
    id: String(r.id),
    profileId: String(r.profile_id),
    labName: String(r.lab_name),
    labLocation: str(r.lab_location),
    collectedAt: String(r.collected_at),
    reportDate: str(r.report_date),
    fasting: i2b(r.fasting),
    pages: Number(r.pages),
    status: String(r.status) as ReportStatus,
    confirmedAt: str(r.confirmed_at),
    sourceKind: String(r.source_kind) as SourceKind,
    pendingNote: str(r.pending_note),
    sourceFileId: str(r.source_file_id),
    supersedesReportId: str(r.supersedes_report_id),
    accession: str(r.accession),
    createdAt: String(r.created_at),
    layoutKey: str(r.layout_key),
    extract: r.extract_json ? (JSON.parse(String(r.extract_json)) as ReportExtract) : null
  }
}

export interface NewDocument {
  profileId: string
  kind: string
  title: string
  datedOn: string
  author: string | null
  note: string | null
  sha256: string
  storedPath: string
  mime: string
  originalName: string
  sizeBytes: number
}

export interface StoredDocument extends NewDocument {
  id: string
  pageCount: number | null
  textState: DocumentTextState
  failedPages: number[]
  addedAt: string
}

function toDocument(r: Row): StoredDocument {
  return {
    id: String(r.id),
    profileId: String(r.profile_id),
    kind: String(r.kind),
    title: String(r.title),
    datedOn: String(r.dated_on),
    author: str(r.author),
    note: str(r.note),
    sha256: String(r.sha256),
    storedPath: String(r.stored_path),
    mime: String(r.mime),
    originalName: String(r.original_name),
    sizeBytes: Number(r.size_bytes),
    pageCount: num(r.page_count),
    textState: String(r.text_state) as DocumentTextState,
    failedPages: r.failed_pages ? (JSON.parse(String(r.failed_pages)) as number[]) : [],
    addedAt: String(r.added_at)
  }
}

function toSourceFile(r: Row): SourceFile {
  return {
    id: String(r.id),
    profileId: String(r.profile_id),
    sha256: String(r.sha256),
    storedPath: String(r.stored_path),
    mime: String(r.mime),
    originalName: String(r.original_name),
    sizeBytes: num(r.size_bytes),
    addedAt: String(r.added_at)
  }
}

function toResult(r: Row): StoredResult {
  return {
    id: String(r.id),
    reportId: String(r.report_id),
    profileId: String(r.profile_id),
    testId: str(r.test_id),
    position: Number(r.position),
    reportedName: String(r.reported_name),
    reportedText: String(r.reported_text),
    value: num(r.value),
    comparator: str(r.comparator) as Comparator | null,
    unit: str(r.unit),
    refText: str(r.ref_text),
    refLow: num(r.ref_low),
    refHigh: num(r.ref_high),
    labFlag: str(r.lab_flag),
    qualitative: str(r.qualitative),
    specimen: str(r.specimen),
    method: str(r.method),
    fasting: i2b(r.fasting),
    status: String(r.status) as ResultStatus,
    page: num(r.page),
    bbox: r.bbox ? JSON.parse(String(r.bbox)) : null,
    note: str(r.note),
    createdAt: String(r.created_at),
    review: r.review_json ? (JSON.parse(String(r.review_json)) as ReviewState) : null,
    accepted: Number(r.accepted ?? 0) === 1,
    valueDecimals: num(r.value_decimals)
  }
}

/** True for a real calendar date (no 31 February) in YYYY-MM-DD form, not after today and not before 1900. */
export function isRealPastDate(value: unknown): value is string {
  if (typeof value !== 'string' || !ISO_DATE.test(value)) return false
  const [y, m, d] = value.split('-').map(Number)
  const dt = new Date(Date.UTC(y, m - 1, d))
  if (dt.getUTCFullYear() !== y || dt.getUTCMonth() !== m - 1 || dt.getUTCDate() !== d) return false
  if (y < 1900) return false
  const today = new Date()
  const todayKey = today.getFullYear() * 10000 + (today.getMonth() + 1) * 100 + today.getDate()
  return y * 10000 + m * 100 + d <= todayKey
}

/** Every test a calculated value is worked out from. */
/** True when saved AI text names a result or report that no longer exists. */
function hasGone(saved: string, present: ReadonlySet<string>): boolean {
  return (saved.match(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/g) ?? []).some((id) => !present.has(id))
}

/** The part of a saved request for doctor questions that belongs to the given questions (finding key: text), without
 *  the time of the deleted report. Null when it can't be told apart. */
function partOf(o: Row, questions: Map<string, string>, deletedAt: string): { text: string; input: string; evidence: string } | null {
  try {
    type Item = { key?: string; latestResultAt?: string | null }
    const input = JSON.parse(String(o.input_json)) as { findings?: Item[] } | null
    const evidence = JSON.parse(String(o.evidence_json)) as Item[]
    if (!Array.isArray(input?.findings) || !Array.isArray(evidence)) return null
    const mine = (x: Item): boolean => typeof x.key === 'string' && questions.has(x.key)
    const findings = input.findings.filter(mine).map((f) => (f.latestResultAt === deletedAt ? { ...f, latestResultAt: null } : f))
    if (!findings.length) return null
    return { text: [...questions.values()].join('\n'), input: JSON.stringify({ ...input, findings }), evidence: JSON.stringify(evidence.filter(mine)) }
  } catch {
    return null
  }
}

const DERIVED_INPUTS = new Set(DERIVED.flatMap((d) => d.variants.flatMap((v) => v.inputs.map((i) => i.testId))))

/** Which of two reports was issued later, by the printed report date and, on one day, the printed time; 0 = can't tell. */
function issuedOrder(a: Pick<StoredReport, 'reportDate'>, b: Pick<StoredReport, 'reportDate'>): number {
  const [x, y] = [a.reportDate ?? '', b.reportDate ?? '']
  if (!x || !y) return 0
  if (x.slice(0, 10) !== y.slice(0, 10)) return x > y ? 1 : -1
  return x.includes('T') && y.includes('T') ? x.localeCompare(y) : 0
}

export class Store {
  private readonly aiVersions = new Map<string, number>()
  readonly db: DatabaseSync
  readonly dataDir: string
  readonly filesDir: string

  private constructor(db: DatabaseSync, dataDir: string) {
    this.db = db
    this.dataDir = dataDir
    this.filesDir = join(dataDir, 'files')
  }

  static open(dataDir: string): Store {
    return new Store(openDatabase(dataDir), dataDir)
  }

  close(): void {
    if (this.db.isOpen) this.db.close()
  }

  schemaVersion(): number {
    return currentSchemaVersion(this.db)
  }

  /** Runs fn in one transaction (nested calls join the outer one). */
  transaction<T>(fn: () => T): T {
    if (this.db.isTransaction) return fn()
    this.db.exec('BEGIN')
    this.rollbackSteps = []
    this.commitSteps = []
    try {
      const out = fn()
      this.db.exec('COMMIT')
      const steps = this.commitSteps
      this.rollbackSteps = this.commitSteps = []
      for (const step of steps) step()
      return out
    } catch (err) {
      this.db.exec('ROLLBACK')
      const steps = this.rollbackSteps
      this.rollbackSteps = this.commitSteps = []
      for (const step of steps.reverse()) step()
      throw err
    }
  }

  private rollbackSteps: (() => void)[] = []
  private commitSteps: (() => void)[] = []

  /** File work that must follow the database: `undo` runs if the open transaction rolls back (e.g. removing a page
   *  picture written in it); `done` runs once it commits (e.g. removing a picture it replaced). Outside a
   *  transaction `done` runs at once. Neither may throw. */
  onTransactionEnd(steps: { undo?: () => void; done?: () => void }): void {
    if (!this.db.isTransaction) {
      steps.done?.()
      return
    }
    if (steps.undo) this.rollbackSteps.push(steps.undo)
    if (steps.done) this.commitSteps.push(steps.done)
  }

  // ---------- settings ----------

  getSetting(key: string): string | null {
    const r = this.db.prepare('SELECT value FROM settings WHERE key = ?').get(key) as Row | undefined
    return r ? String(r.value) : null
  }

  /** True when any setting exists whose key does not start with `exceptPrefix` (a sign this data was used before). */
  hasSettingsOutside(exceptPrefix: string): boolean {
    return this.db.prepare('SELECT 1 FROM settings WHERE substr(key, 1, ?) <> ? LIMIT 1').get(exceptPrefix.length, exceptPrefix) !== undefined
  }

  setSetting(key: string, value: string): void {
    this.db.prepare('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value').run(key, value)
  }

  // ---------- profiles ----------

  listProfiles(): Profile[] {
    return (this.db.prepare('SELECT * FROM profiles ORDER BY is_demo, created_at').all() as Row[]).map(toProfile)
  }

  getProfile(id: string): Profile | null {
    const r = this.db.prepare('SELECT * FROM profiles WHERE id = ?').get(id) as Row | undefined
    return r ? toProfile(r) : null
  }

  createProfile(input: NewProfile, opts: { isDemo?: boolean } = {}): Profile {
    const name = typeof input?.name === 'string' ? input.name.trim() : ''
    if (!name) throw new Error('A profile needs a name.')
    if (name.length > 80) throw new Error('A profile name can be at most 80 characters.')
    if (!isRealPastDate(input.dateOfBirth)) throw new Error('Date of birth must be a real date, not in the future, such as 1984-03-14.')
    if (input.sex !== 'female' && input.sex !== 'male') throw new Error('Sex must be female or male.')
    const profile: Profile = {
      id: randomUUID(),
      name,
      dateOfBirth: input.dateOfBirth,
      sex: input.sex,
      isDemo: opts.isDemo === true,
      createdAt: now()
    }
    this.db
      .prepare('INSERT INTO profiles (id, name, date_of_birth, sex, is_demo, created_at) VALUES (?, ?, ?, ?, ?, ?)')
      .run(profile.id, profile.name, profile.dateOfBirth, profile.sex, profile.isDemo ? 1 : 0, profile.createdAt)
    return profile
  }

  /**
   * Deletes a profile and everything in it (every profile table cascades), and its settings (keys ending ":<id>").
   * Returns the stored file names it held, for the caller to remove from the files folder after the commit.
   * When it was the active profile, the first other profile becomes active (or none).
   */
  deleteProfile(id: string): string[] {
    return this.transaction(() => {
      if (!this.getProfile(id)) throw new Error('That profile does not exist.')
      const paths = this.db
        .prepare(
          `SELECT stored_path AS p FROM source_files WHERE profile_id = ?1
           UNION SELECT stored_path FROM documents WHERE profile_id = ?1
           UNION SELECT image_path FROM report_pages WHERE report_id IN (SELECT id FROM reports WHERE profile_id = ?1)
           UNION SELECT f.stored_path FROM import_batch_files f JOIN import_batches b ON b.id = f.batch_id WHERE b.profile_id = ?1`
        )
        .all(id) as Row[]
      this.db.prepare('DELETE FROM profiles WHERE id = ?').run(id)
      this.db.prepare("DELETE FROM settings WHERE key LIKE '%:' || ?").run(id)
      if (this.getSetting(ACTIVE_PROFILE_KEY) === id) {
        const next = this.listProfiles()[0]
        if (next) this.setSetting(ACTIVE_PROFILE_KEY, next.id)
        else this.db.prepare('DELETE FROM settings WHERE key = ?').run(ACTIVE_PROFILE_KEY)
      }
      // A file still named by another profile's rows stays (none should be shared; this keeps it safe if one is).
      const stillUsed = this.db.prepare(
        `SELECT 1 FROM source_files WHERE stored_path = ?1 UNION SELECT 1 FROM documents WHERE stored_path = ?1
         UNION SELECT 1 FROM report_pages WHERE image_path = ?1 UNION SELECT 1 FROM import_batch_files WHERE stored_path = ?1`
      )
      return paths
        .map((r) => r.p)
        .filter((p): p is string => typeof p === 'string' && p.length > 0 && !stillUsed.get(p))
    })
  }

  getActiveProfile(): Profile | null {
    const id = this.getSetting(ACTIVE_PROFILE_KEY)
    return id ? this.getProfile(id) : null
  }

  setActiveProfile(id: string): void {
    if (!this.getProfile(id)) throw new Error('That profile does not exist.')
    this.setSetting(ACTIVE_PROFILE_KEY, id)
  }

  // ---------- test catalogue ----------

  /** Inserts or updates every test and adds missing aliases. Idempotent; lab-specific aliases are kept. */
  seedCatalogue(defs: TestDef[]): void {
    const upsert = this.db.prepare(`
      INSERT INTO tests (id, name, description, category, specimen, kind, default_unit, loinc, loinc_verified, icon, sort_order)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(id) DO UPDATE SET name = excluded.name, description = excluded.description, category = excluded.category,
        specimen = excluded.specimen, kind = excluded.kind, default_unit = excluded.default_unit, loinc = excluded.loinc,
        loinc_verified = excluded.loinc_verified, icon = excluded.icon, sort_order = excluded.sort_order`)
    const alias = this.db.prepare(
      "INSERT OR IGNORE INTO test_aliases (id, test_id, text, lang, lab_name) VALUES (?, ?, ?, ?, '')"
    )
    this.transaction(() => {
      defs.forEach((d, i) => {
        upsert.run(d.id, d.name, d.description, d.category, d.specimen, d.kind, d.defaultUnit, d.loinc, d.loincVerified ? 1 : 0, d.icon, i)
        for (const a of d.aliases) alias.run(randomUUID(), d.id, a.text, a.lang)
      })
      this.recheckSavedRows()
    })
  }

  /**
   * Rows an earlier version saved wrongly wait on Review with a question (every start; a row asked about once no longer
   * fits the condition): a result whose printed sample cannot be its test's, in the records as a blood test, and a
   * decimal 1.4.0 read 1,000 times too high ("0.125" as 125). Numbers and ranges Ali typed himself are left alone. Also
   * when a deleted amendment brings a replaced report back, which was left out here until then.
   */
  private recheckSavedRows(): void {
    this.recheckSavedStyle()
    const rows = this.db
      .prepare(
        `SELECT r.* FROM results r JOIN reports p ON p.id = r.report_id WHERE p.status IN ('confirmed', 'pending_review')
           AND (r.specimen IS NOT NULL OR r.reported_text LIKE '%0.___%' OR r.ref_text LIKE '%0.___%')`
      )
      .all() as Row[]
    if (rows.length === 0) return
    const tests = new Map(this.listTests().map((t) => [t.id, t]))
    const reports = new Set<string>()
    for (const r of rows.map(toResult)) {
      const test = r.testId ? tests.get(r.testId) : undefined
      const asked = r.review?.issues.some((i) => i.field === 'test' && i.kind === 'unknown_test' && i.severity === 'meaning')
      if ((r.status === 'confirmed' || !asked) && test && sampleContradicts(r.specimen, test.specimen)) {
        if (r.status === 'confirmed') this.reopenResult(r.id)
        else this.setAccepted(r.reportId, [r.id], false)
        const message = sampleQuestion(r.specimen!, test.name)
        this.setReviewIssues(r.id, [{ field: 'test', kind: 'unknown_test', severity: 'meaning', message }, ...(r.review?.issues ?? []).filter((i) => i.message !== message)])
        reports.add(r.reportId)
      }
      const typed = new Set(this.listCorrections(r.id).map((c) => c.field))
      const value = typed.has('value') ? null : valueMisreadBy140(r.reportedText, r.value)
      const ref = typed.has('refText') ? null : rangeMisreadBy140(r.refText, { low: r.refLow, high: r.refHigh })
      if (!value && !ref) continue
      const message = value
        ? `An earlier version of HealthLine read "${r.reportedText}" as ${r.value}. It is now read as ${value.value}. Check it against the page.`
        : `An earlier version of HealthLine read the range "${r.refText}" without its decimal point. Check it against the page.`
      this.rereadNumbers(
        r.id,
        { value: value ? value.value : r.value, comparator: r.comparator, valueDecimals: value ? value.decimals : r.valueDecimals, refLow: ref ? ref.low : r.refLow, refHigh: ref ? ref.high : r.refHigh },
        [{ field: value ? 'value' : 'ref', kind: 'missing_decimal', severity: 'meaning', message }]
      )
      reports.add(r.reportId)
    }
    for (const id of reports) if (this.getReport(id)?.status === 'confirmed') this.noteWaitingRows(id)
  }

  /**
   * 1.4.0 did not see that "0,125" shows a report writes decimals with commas, so it read "1,250" on the same report as
   * 1250. Such a report gets its style now (so this happens once), and the numbers that change wait with a question.
   */
  private recheckSavedStyle(): void {
    const ids = this.db
      .prepare(
        `SELECT DISTINCT r.report_id AS id FROM results r JOIN reports p ON p.id = r.report_id WHERE p.status IN ('confirmed', 'pending_review')
           AND (r.reported_text LIKE '%0,___%' OR r.ref_text LIKE '%0,___%')`
      )
      .all() as Row[]
    for (const { id } of ids) {
      const report = this.getReport(String(id))
      if (!report?.extract || (report.extract.decimalComma ?? null) !== null) continue
      const rows = this.listReportResults(report.id)
      if (styleOfEvidence(decimalEvidence(rows.flatMap((r) => [r.reportedText, r.refText]))) !== true) continue
      this.updateReportHeader(report.id, { extract: { ...report.extract, decimalComma: true } })
      let asked = false
      for (const r of rows) {
        const typed = new Set(this.listCorrections(r.id).map((c) => c.field))
        const now = rereadAs(r, null, true)
        const value = typed.has('value') ? null : now.value
        const ref = typed.has('refText') ? null : now.ref
        if (!value && !ref) continue
        const why = 'This report writes decimals with a comma, which an earlier version of HealthLine missed:'
        const issue = (field: 'value' | 'ref', message: string): ReviewIssue => ({ field, kind: 'missing_decimal', severity: 'meaning', message })
        this.rereadNumbers(
          r.id,
          { value: value ? value.value : r.value, comparator: r.comparator, valueDecimals: value ? value.decimals : r.valueDecimals, refLow: ref ? ref.low : r.refLow, refHigh: ref ? ref.high : r.refHigh },
          [
            ...(value ? [issue('value', `${why} "${r.reportedText}" is now read as ${value.value}, not ${r.value}. Check it against the page.`)] : []),
            ...(ref ? [issue('ref', `${why} the range "${r.refText}" is now read differently. Check it against the page.`)] : [])
          ]
        )
        asked = true
      }
      if (asked && report.status === 'confirmed') this.noteWaitingRows(report.id)
    }
  }

  /** The note of an added report counts its rows that wait. */
  private noteWaitingRows(reportId: string): void {
    const n = this.db
      .prepare("SELECT COUNT(*) AS n FROM results WHERE report_id = ? AND status = 'pending' AND id NOT IN (SELECT result_id FROM duplicate_answers WHERE answer = 'skip_new')")
      .get(reportId) as Row
    this.setPendingNote(reportId, waitingNote(Number(n.n)))
  }

  listTests(): TestDef[] {
    const tests = this.db.prepare('SELECT * FROM tests ORDER BY sort_order, id').all() as Row[]
    const aliases = this.db.prepare("SELECT test_id, text, lang FROM test_aliases WHERE lab_name = '' ORDER BY rowid").all() as Row[]
    const byTest = new Map<string, { text: string; lang: Lang }[]>()
    for (const a of aliases) {
      const list = byTest.get(String(a.test_id)) ?? []
      list.push({ text: String(a.text), lang: String(a.lang) as Lang })
      byTest.set(String(a.test_id), list)
    }
    return tests.map((t) => ({
      id: String(t.id),
      name: String(t.name),
      description: str(t.description),
      category: String(t.category),
      specimen: String(t.specimen) as TestDef['specimen'],
      kind: String(t.kind) as TestDef['kind'],
      defaultUnit: str(t.default_unit),
      loinc: str(t.loinc),
      loincVerified: Number(t.loinc_verified) === 1,
      aliases: byTest.get(String(t.id)) ?? [],
      icon: String(t.icon),
      ...(String(t.origin) === 'own' ? { own: true } : {})
    }))
  }

  getTest(id: string): TestDef | null {
    return this.listTests().find((t) => t.id === id) ?? null
  }

  /**
   * Remembers a confirmed alias for one lab. Any older alias with the same lab and text is replaced, so the
   * latest confirmed answer wins. A blank lab name is ignored: it would turn the alias into a catalogue alias.
   */
  addLabAlias(testId: string, text: string, lang: Lang, labName: string): void {
    if (!labName.trim() || !text.trim()) return
    this.transaction(() => {
      this.db.prepare("DELETE FROM test_aliases WHERE lab_name = ? AND lab_name <> '' AND text = ? COLLATE NOCASE").run(labName, text)
      this.db
        .prepare('INSERT OR IGNORE INTO test_aliases (id, test_id, text, lang, lab_name) VALUES (?, ?, ?, ?, ?)')
        .run(randomUUID(), testId, text, lang, labName)
    })
  }

  // ---------- own tests (N-019/N-020) ----------

  /**
   * The lab's own test for a printed name no catalogue test fits, made on first use. One own test per printed name
   * (case, accents and punctuation aside), so the same name from any lab joins one series.
   */
  ensureOwnTest(printedName: string, unit: string | null, kind: TestDef['kind']): string {
    const name = printedName.replace(/\s+/g, ' ').trim()
    const key = normalizeLabel(name)
    if (!key) throw new Error('A test needs a name.')
    const own = this.db.prepare("SELECT id, name FROM tests WHERE origin = 'own'").all() as Row[]
    const found = own.find((r) => normalizeLabel(String(r.name)) === key)
    if (found) return String(found.id)
    const base = `own-${key.replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40) || 'test'}`
    let id = base
    for (let n = 2; this.db.prepare('SELECT 1 FROM tests WHERE id = ?').get(id); n++) id = `${base}-${n}`
    // What an older version left behind for a test that had this id never passes to the new one (audit A54).
    this.db.prepare('DELETE FROM personal_targets WHERE test_id = ?').run(id)
    const order = (this.db.prepare('SELECT COALESCE(MAX(sort_order), 0) AS m FROM tests').get() as Row).m
    this.db
      .prepare(
        `INSERT INTO tests (id, name, description, category, specimen, kind, default_unit, loinc, loinc_verified, icon, sort_order, origin)
         VALUES (?, ?, NULL, 'Other tests', 'other', ?, ?, NULL, 0, 'flask', ?, 'own')`
      )
      .run(id, name, kind, unit ? (normaliseUnit(unit) ?? unit.trim()) : null, Number(order) + 1)
    return id
  }

  /**
   * Ali says an own test is a known test: its results, display unit and lab aliases move to that test, each lab's
   * printed name is remembered as that lab's alias, and the own test is removed. Returns how many results moved.
   * Only this profile's results move: another family member's results stay on the own test, which then stays.
   */
  mergeOwnTest(ownId: string, testId: string, profileId: string, lang: Lang = 'en'): number {
    const own = this.db.prepare("SELECT id FROM tests WHERE id = ? AND origin = 'own'").get(ownId)
    if (!own) throw new Error('That test is not one of your own tests.')
    if (!this.db.prepare('SELECT 1 FROM tests WHERE id = ?').get(testId) || ownId === testId) throw new Error('Choose a test from the list.')
    return this.transaction(() => {
      const printed = this.db
        .prepare('SELECT DISTINCT p.lab_name AS lab, r.reported_name AS name FROM results r JOIN reports p ON p.id = r.report_id WHERE r.test_id = ? AND r.profile_id = ?')
        .all(ownId, profileId) as Row[]
      const moved = Number(this.db.prepare('UPDATE results SET test_id = ? WHERE test_id = ? AND profile_id = ?').run(testId, ownId, profileId).changes)
      this.db.prepare('UPDATE OR IGNORE display_units SET test_id = ? WHERE test_id = ? AND profile_id = ?').run(testId, ownId, profileId)
      this.db.prepare('DELETE FROM display_units WHERE test_id = ? AND profile_id = ?').run(ownId, profileId)
      // One reminder and one personal target per test and profile: where the joined test already has one, the
      // joined test's own wins and the own test's is dropped (OR IGNORE leaves it behind, the DELETE removes it).
      this.db.prepare('UPDATE OR IGNORE retest_reminders SET test_id = ? WHERE test_id = ? AND profile_id = ?').run(testId, ownId, profileId)
      this.db.prepare('DELETE FROM retest_reminders WHERE test_id = ? AND profile_id = ?').run(ownId, profileId)
      this.db.prepare('UPDATE OR IGNORE personal_targets SET test_id = ? WHERE test_id = ? AND profile_id = ?').run(testId, ownId, profileId)
      this.db.prepare('DELETE FROM personal_targets WHERE test_id = ? AND profile_id = ?').run(ownId, profileId)
      for (const p of printed) this.addLabAlias(testId, String(p.name), lang, String(p.lab))
      this.recheckSavedRows() // a urine result joined to a blood test is asked about, never filed as one
      // The own test stays while another profile still uses it: results, a reminder or a target.
      const othersUseIt = this.db
        .prepare(
          `SELECT 1 FROM results WHERE test_id = ?1 UNION ALL SELECT 1 FROM retest_reminders WHERE test_id = ?1
           UNION ALL SELECT 1 FROM personal_targets WHERE test_id = ?1 LIMIT 1`
        )
        .get(ownId)
      if (!othersUseIt) {
        this.db.prepare('UPDATE OR IGNORE test_aliases SET test_id = ? WHERE test_id = ?').run(testId, ownId)
        this.db.prepare('DELETE FROM test_aliases WHERE test_id = ?').run(ownId)
        this.db.prepare('DELETE FROM tests WHERE id = ?').run(ownId)
      }
      this.markAiOutdated(profileId)
      return moved
    })
  }

  /** Removes own tests no result uses any more (their report was discarded or the row removed), with the personal
   *  target set for them: a later own test can get the same id and would take the target over (audit A54). */
  pruneOwnTests(): void {
    this.db.exec(`DELETE FROM tests WHERE origin = 'own'
      AND id NOT IN (SELECT test_id FROM results WHERE test_id IS NOT NULL)
      AND id NOT IN (SELECT test_id FROM retest_reminders)`)
    this.db.exec("DELETE FROM personal_targets WHERE test_id LIKE 'own-%' AND test_id NOT IN (SELECT id FROM tests)")
  }

  // ---------- lab names (N-020) ----------

  /** Every lab name reports are filed under, most used first. */
  listLabNames(): string[] {
    const rows = this.db.prepare('SELECT lab_name, COUNT(*) AS n FROM reports GROUP BY lab_name ORDER BY n DESC, lab_name').all() as Row[]
    return rows.map((r) => String(r.lab_name)).filter((n) => n && n !== 'Unknown lab')
  }

  /**
   * The lab a printed name is filed under: a spelling Ali edited or merged before, else a known lab with the same
   * key (case and punctuation aside), else the printed name itself.
   */
  labFor(printed: string): string {
    const name = printed.replace(/\s+/g, ' ').trim()
    if (!name) return name
    const mapped = this.db.prepare('SELECT lab_name FROM lab_names WHERE printed = ?').get(name) as Row | undefined
    if (mapped) return String(mapped.lab_name)
    const key = labKey(name)
    return this.listLabNames().find((l) => labKey(l) === key) ?? name
  }

  /**
   * Files every report of lab `from` under `to` (an edit of the lab's name, or two spellings of one lab merged):
   * reports, the lab's aliases and layouts follow, and `from` is remembered so later reports printing it go to `to`.
   */
  renameLab(from: string, to: string): void {
    const target = to.replace(/\s+/g, ' ').trim()
    if (!target) throw new Error('Type the lab name.')
    if (target.length > 120) throw new Error('A lab name is at most 120 characters.')
    if (from === target) return
    this.transaction(() => {
      // The name each report printed stays beside it (reported text is never lost).
      this.db
        .prepare(`UPDATE reports SET extract_json = json_set(COALESCE(extract_json, '{}'), '$.printedLabName', lab_name)
          WHERE lab_name = ? AND json_extract(COALESCE(extract_json, '{}'), '$.printedLabName') IS NULL`)
        .run(from)
      this.db.prepare('UPDATE reports SET lab_name = ? WHERE lab_name = ?').run(target, from)
      this.db.prepare("UPDATE OR IGNORE test_aliases SET lab_name = ? WHERE lab_name = ? AND lab_name <> ''").run(target, from)
      this.db.prepare("DELETE FROM test_aliases WHERE lab_name = ? AND lab_name <> ''").run(from)
      this.db.prepare('UPDATE lab_layouts SET lab_name = ? WHERE lab_name = ?').run(target, from)
      this.db.prepare('UPDATE lab_names SET lab_name = ? WHERE lab_name = ?').run(target, from)
      this.db.prepare('INSERT INTO lab_names (printed, lab_name) VALUES (?, ?) ON CONFLICT(printed) DO UPDATE SET lab_name = excluded.lab_name').run(from, target)
      this.db.prepare('DELETE FROM lab_names WHERE printed = ? COLLATE NOCASE AND lab_name = ?').run(target, target)
    })
  }

  /** Ali said two names are different labs: never asked again. */
  markLabsDistinct(a: string, b: string): void {
    const [x, y] = [a, b].sort()
    this.db.prepare('INSERT OR IGNORE INTO lab_pairs_distinct (a, b) VALUES (?, ?)').run(x, y)
  }

  labsDistinct(a: string, b: string): boolean {
    const [x, y] = [a, b].sort()
    return !!this.db.prepare('SELECT 1 FROM lab_pairs_distinct WHERE a = ? AND b = ?').get(x, y)
  }

  // ---------- source files ----------

  findSourceFile(profileId: string, sha256: string): SourceFile | null {
    const r = this.db.prepare('SELECT * FROM source_files WHERE profile_id = ? AND sha256 = ?').get(profileId, sha256) as Row | undefined
    return r ? toSourceFile(r) : null
  }

  getSourceFile(id: string): SourceFile | null {
    const r = this.db.prepare('SELECT * FROM source_files WHERE id = ?').get(id) as Row | undefined
    return r ? toSourceFile(r) : null
  }

  /** The report made from a stored file (newest first when several). */
  findReportBySourceFile(sourceFileId: string): string | null {
    const r = this.db.prepare('SELECT id FROM reports WHERE source_file_id = ? ORDER BY created_at DESC LIMIT 1').get(sourceFileId) as Row | undefined
    return r ? String(r.id) : null
  }

  /** Removes a source file row (the caller removes the stored bytes). The import that brought the file in lets go of it too: its original is deleted, so nothing may still name it (audit A71). */
  deleteSourceFile(id: string): void {
    this.db.prepare('UPDATE import_batch_files SET stored_path = NULL WHERE stored_path = (SELECT stored_path FROM source_files WHERE id = ?)').run(id)
    this.db.prepare('DELETE FROM source_files WHERE id = ?').run(id)
  }

  /** Throws if the same file (by sha256) is already in this profile. */
  addSourceFile(input: NewSourceFile): string {
    if (this.findSourceFile(input.profileId, input.sha256)) throw new Error('This file is already in this profile.')
    const id = randomUUID()
    this.db
      .prepare('INSERT INTO source_files (id, profile_id, sha256, stored_path, mime, original_name, size_bytes, added_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
      .run(id, input.profileId, input.sha256, input.storedPath, input.mime, input.originalName, input.sizeBytes ?? null, now())
    return id
  }

  // ---------- reports ----------

  createReport(input: NewReport): string {
    const id = randomUUID()
    this.db
      .prepare(`INSERT INTO reports (id, profile_id, source_file_id, lab_name, lab_location, collected_at, report_date, fasting, pages,
        status, supersedes_report_id, accession, source_kind, pending_note, confirmed_at, created_at, layout_key, extract_json)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
      .run(
        id,
        input.profileId,
        input.sourceFileId ?? null,
        input.labName,
        input.labLocation ?? null,
        input.collectedAt,
        input.reportDate ?? null,
        b2i(input.fasting),
        input.pages ?? 1,
        input.status,
        input.supersedesReportId ?? null,
        input.accession ?? null,
        input.sourceKind,
        input.pendingNote ?? null,
        input.confirmedAt ?? null,
        now(),
        input.layoutKey ?? null,
        input.extract ? JSON.stringify(input.extract) : null
      )
    return id
  }

  getReport(id: string): StoredReport | null {
    const r = this.db.prepare('SELECT * FROM reports WHERE id = ?').get(id) as Row | undefined
    return r ? toReport(r) : null
  }

  /** Newest collection first. */
  /** N-033: the kinds of sample a report's matched tests were measured in, blood first. */
  reportSamples(reportId: string): SampleKind[] {
    const rows = this.db
      .prepare('SELECT DISTINCT t.specimen AS specimen FROM results r JOIN tests t ON t.id = r.test_id WHERE r.report_id = ?')
      .all(reportId) as { specimen: string }[]
    return reportSampleKinds(rows.map((r) => r.specimen as TestDef['specimen']))
  }

  listReports(profileId: string, status?: ReportStatus): StoredReport[] {
    const rows = status
      ? this.db.prepare('SELECT * FROM reports WHERE profile_id = ? AND status = ? ORDER BY collected_at DESC, created_at DESC').all(profileId, status)
      : this.db.prepare('SELECT * FROM reports WHERE profile_id = ? ORDER BY collected_at DESC, created_at DESC').all(profileId)
    return (rows as Row[]).map(toReport)
  }

  /**
   * Confirms a report and all its rows; marks a superseded report and the profile's AI outputs outdated.
   * Confirming an already-confirmed report changes nothing. A superseded report cannot be confirmed again,
   * so re-confirming an original never revives it beside its amendment.
   */
  confirmReport(reportId: string, confirmedAt: string = now()): void {
    this.transaction(() => {
      const report = this.getReport(reportId)
      if (!report) throw new Error('Report not found.')
      if (report.status === 'confirmed') return
      if (report.status === 'superseded') throw new Error('This report was replaced by an amended report and cannot be confirmed again.')
      this.db.prepare("UPDATE reports SET status = 'confirmed', confirmed_at = ?, pending_note = NULL WHERE id = ?").run(confirmedAt, reportId)
      // A row Ali answered "skip new" (possible duplicate) stays in the report for the record but is never confirmed.
      this.db
        .prepare("UPDATE results SET status = 'confirmed' WHERE report_id = ? AND id NOT IN (SELECT result_id FROM duplicate_answers WHERE answer = 'skip_new')")
        .run(reportId)
      this.applyAmendment(report)
      this.markAiOutdated(report.profileId)
    })
  }

  /**
   * Automatic adding (N-018): confirms a pending report with only the listed rows; its other rows stay pending
   * ("waiting") inside the confirmed report until Ali checks them on Review. Same side effects as confirmReport.
   */
  confirmReportRows(reportId: string, resultIds: string[], confirmedAt: string = now()): void {
    this.transaction(() => {
      const report = this.getReport(reportId)
      if (!report) throw new Error('Report not found.')
      if (report.status !== 'pending_review') throw new Error('Only a report waiting for review can be added.')
      this.db.prepare("UPDATE reports SET status = 'confirmed', confirmed_at = ?, pending_note = NULL WHERE id = ?").run(confirmedAt, reportId)
      const stmt = this.db.prepare("UPDATE results SET status = 'confirmed' WHERE id = ? AND report_id = ?")
      for (const id of resultIds) stmt.run(id, reportId)
      this.applyAmendment(report)
      this.markAiOutdated(report.profileId)
    })
  }

  /** An amended report: marked so by the lab, or linked to the report it amends. The link alone is not enough to go
   *  by: an amendment imported without its original has none (audit A1). */
  private isAmendment(r: StoredReport): boolean {
    return r.extract?.amended === true || r.supersedesReportId !== null
  }

  /**
   * Inside a confirm: exactly one report of an amendment family stays confirmed, or two versions would feed charts
   * and the AI. An amendment beats an original; of two amendments the later-issued one (by printed report date and time) wins;
   * with no dates to tell them apart, the one confirmed now wins. The winner is chosen before any status changes
   * (audit A1). The losers keep their rows for the record, superseded.
   */
  private applyAmendment(report: StoredReport): void {
    const others = this.amendmentFamily(report.id)
      .filter((id) => id !== report.id)
      .map((id) => this.getReport(id))
      .filter((r): r is StoredReport => r !== null)
    if (others.length === 0) return
    const later = (a: StoredReport, b: StoredReport): boolean => issuedOrder(a, b) > 0
    let winner = report
    for (const o of others) {
      if (o.status !== 'confirmed' || !this.isAmendment(o)) continue
      if (!this.isAmendment(winner) || later(o, winner)) winner = o
    }
    if (!this.isAmendment(winner)) return
    for (const r of [report, ...others]) {
      if (r.id === winner.id || r.status === 'superseded') continue
      // A report still waiting for review is replaced too when it is the original, or the one this report amends,
      // unless it was issued later than the winner: that one waits for its own review.
      const waiting = r.status === 'pending_review' && r.id !== report.id
      if (waiting && this.isAmendment(r) && (r.id !== report.supersedesReportId || later(r, winner))) continue
      this.supersede(r.id)
    }
  }

  /** A report already in the records turned out to be one of two versions (Retry, or Ali's answer): only one stays in use. */
  settleAmendment(reportId: string): void {
    this.transaction(() => {
      const report = this.getReport(reportId)
      if (!report || report.status !== 'confirmed') return
      this.applyAmendment(report)
      this.markAiOutdated(report.profileId)
    })
  }

  /** Marks a report replaced. Answers other waiting reports gave about its results no longer apply: "leave out the
   *  new one" about a replaced result would drop the new row with nothing on screen (audit A11). */
  supersede(reportId: string): void {
    this.forgetPendingDuplicateAnswers('report', reportId)
    this.db.prepare("UPDATE reports SET status = 'superseded', pending_note = NULL WHERE id = ?").run(reportId)
  }

  /** Before a report is deleted: the reports amending it stay one family (audit A3). They now amend what it amended;
   *  when it amended nothing, the first of them takes its place. What Ali answered about the deleted one goes on holding,
   *  and a question still open about it goes on about the report that takes its place. */
  private keepFamilyLinked(report: StoredReport): void {
    const children = (this.db.prepare('SELECT id FROM reports WHERE supersedes_report_id = ? ORDER BY created_at, rowid').all(report.id) as Row[]).map((r) => String(r.id))
    const parent = report.supersedesReportId ?? children[0]
    if (!parent) return
    for (const r of report.accession ? this.reportsByAccession(report.profileId, report.accession) : []) {
      if (this.amendAnswer(report.id, r.id) === false) this.saveAmendAnswer(parent, r.id, false)
      else if (r.id !== parent && r.extract?.amendQuestion?.reportId === report.id)
        this.updateReportHeader(r.id, { extract: { ...r.extract, amendQuestion: { reportId: parent } } })
    }
    for (const id of children) {
      if (id !== parent && (this.amendAnswer(id, report.id) || this.amendAnswer(parent, report.id))) this.saveAmendAnswer(id, parent, true)
      this.setSupersedes(id, id === parent ? null : parent)
    }
  }

  /** What Ali said about two reports with one number, from whichever side he was asked: versions of one report (true),
   *  different reports (false), or nothing yet (null). */
  amendAnswer(a: string, b: string): boolean | null {
    const said = (x: string, y: string): boolean | undefined => this.getReport(x)?.extract?.amendAnswers?.find((s) => s.reportId === y)?.same
    return said(a, b) ?? said(b, a) ?? null
  }

  /** Remembers that answer in place of an earlier one about the same two. The question itself is answered with it. */
  saveAmendAnswer(reportId: string, otherId: string, same: boolean): void {
    for (const [id, about] of [[reportId, otherId], [otherId, reportId]]) {
      const extract = this.getReport(id)?.extract
      if (!extract) continue
      const answers = [...(extract.amendAnswers ?? []).filter((s) => s.reportId !== about), ...(id === reportId ? [{ reportId: about, same }] : [])]
      const amendQuestion = extract.amendQuestion?.reportId === about ? null : (extract.amendQuestion ?? null)
      this.updateReportHeader(id, { extract: { ...extract, amendQuestion, amendAnswers: answers } })
    }
  }

  /** Ali said that these two, or other versions of them, are different reports: they are never linked by the app. */
  keptApart(a: string, b: string): boolean {
    const others = this.amendmentFamily(b)
    return this.amendmentFamily(a).some((x) => others.some((y) => this.amendAnswer(x, y) === false))
  }

  /**
   * The report this one still has a question about ("is it another version of...?"), or null when nothing is open. The one
   * condition for Review, its blockers and the waiting list. When the other was replaced meanwhile, the question is about
   * the version in use instead: two versions of one report must never both count.
   */
  openAmendQuestion(report: StoredReport): StoredReport | null {
    const asked = report.extract?.amendQuestion?.reportId
    if (!asked || report.status === 'superseded' || report.supersedesReportId) return null
    const family = this.amendmentFamily(asked)
    if (family.includes(report.id) || this.keptApart(report.id, asked)) return null
    const other = this.getReport(asked)
    if (other?.status !== 'superseded') return other
    const live = family.map((id) => this.getReport(id)).filter((r): r is StoredReport => r !== null && r.status !== 'superseded')
    return live.find((r) => r.status === 'confirmed') ?? live[0] ?? null
  }

  /**
   * Every report linked to this one by amendment ("supersedes") links, in either direction, this one included: an
   * original, its amendments, and amendments of those.
   */
  amendmentFamily(reportId: string): string[] {
    const seen = new Set<string>()
    let top: string | null = reportId
    while (top && !seen.has(top)) {
      seen.add(top)
      top = this.getReport(top)?.supersedesReportId ?? null
    }
    const down = this.db.prepare('SELECT id FROM reports WHERE supersedes_report_id = ?')
    const queue = [...seen]
    while (queue.length > 0) {
      for (const r of down.all(queue.pop()!) as Row[]) {
        const id = String(r.id)
        if (!seen.has(id)) {
          seen.add(id)
          queue.push(id)
        }
      }
    }
    return [...seen]
  }

  /** Adds waiting rows of a confirmed report (Ali checked them on Review). */
  confirmWaitingRows(reportId: string, resultIds: string[]): void {
    this.transaction(() => {
      const report = this.getReport(reportId)
      if (!report || report.status !== 'confirmed') throw new Error('Only rows of an added report can be added this way.')
      const stmt = this.db.prepare("UPDATE results SET status = 'confirmed' WHERE id = ? AND report_id = ? AND status = 'pending'")
      for (const id of resultIds) stmt.run(id, reportId)
      this.markAiOutdated(report.profileId)
    })
  }

  /** Confirmed reports of a profile that still have something to settle, newest first: rows waiting to be checked, or,
   *  from a page read later, printed lines nobody answered (audit A38) or the question whether it is another version. */
  listReportsWithWaitingRows(profileId: string): StoredReport[] {
    const rows = this.db
      .prepare(
        `SELECT * FROM (SELECT p.*, (EXISTS (SELECT 1 FROM results r WHERE r.report_id = p.id AND r.status = 'pending'
             AND r.id NOT IN (SELECT result_id FROM duplicate_answers WHERE answer = 'skip_new'))
             OR EXISTS (SELECT 1 FROM report_unread_lines u WHERE u.report_id = p.id AND u.answer IS NULL)) AS waits
           FROM reports p WHERE p.profile_id = ? AND p.status = 'confirmed')
         WHERE waits OR json_extract(extract_json, '$.amendQuestion.reportId') IS NOT NULL
         ORDER BY collected_at DESC, created_at DESC`
      )
      .all(profileId) as Row[]
    return rows.flatMap((r) => (r.waits || this.openAmendQuestion(toReport(r)) ? [toReport(r)] : []))
  }

  /**
   * Before results are deleted, replaced or changed: rows of added reports that were left out only because they repeated
   * one of them. The answer no longer holds, so each such row waits again and says why, instead of coming back without a
   * word or staying hidden (audit A11, A36). `what`: "deleted", "replaced" or "changed".
   */
  private reopenLeftOut(resultIds: string[], fromReportId: string, what = 'deleted'): void {
    const find = this.db.prepare(
      `SELECT r.id AS id, r.report_id AS report FROM duplicate_answers d JOIN results r ON r.id = d.result_id JOIN reports p ON p.id = r.report_id
         WHERE d.existing_result_id = ? AND d.answer = 'skip_new' AND r.status = 'pending' AND p.status = 'confirmed' AND p.id <> ?`
    )
    const reports = new Set<string>()
    for (const gone of resultIds) {
      for (const row of find.all(gone, fromReportId) as Row[]) {
        const id = String(row.id)
        const issues = this.getResult(id)?.review?.issues ?? []
        this.setReviewIssues(id, [...issues, { field: 'value', kind: 'low_confidence', severity: 'check', message: `You left this out because it repeated a result that has since been ${what}. Accept it, or remove it.` }])
        this.setAccepted(String(row.report), [id], false)
        this.db.prepare('DELETE FROM duplicate_answers WHERE result_id = ?').run(id)
        reports.add(String(row.report))
      }
    }
    for (const id of reports) {
      this.calculationsMayChange(id)
      this.noteWaitingRows(id)
    }
  }

  /** A fasting note read later (a page recovered by Retry): the report and its results learn it when they had none. */
  fillFasting(reportId: string, fasting: boolean | null): void {
    if (fasting === null) return
    this.transaction(() => {
      const report = this.getReport(reportId)
      if (!report || report.fasting !== null) return
      this.db.prepare('UPDATE reports SET fasting = ? WHERE id = ?').run(b2i(fasting), reportId)
      this.db.prepare('UPDATE results SET fasting = ? WHERE report_id = ? AND fasting IS NULL').run(b2i(fasting), reportId)
      if (report.status === 'confirmed') this.markAiOutdated(report.profileId)
    })
  }

  /** Removes one result (Ali: "Remove" on Review). Its corrections and reading info go with it. */
  deleteResult(resultId: string): void {
    this.transaction(() => {
      const r = this.getResult(resultId)
      if (!r) return
      if (r.status === 'confirmed') this.reopenLeftOut([resultId], r.reportId)
      this.calculationsMayChange(r.reportId, r)
      // Whatever its status now: a row that Retry put back to pending was in the records when the AI wrote about it. A
      // calculated value is known by its report.
      this.deleteAiDraftsUsing(r.profileId, [resultId, ...(r.testId && DERIVED_INPUTS.has(r.testId) ? [r.reportId] : [])])
      this.db.prepare('DELETE FROM results WHERE id = ?').run(resultId)
      if (r.status === 'confirmed') this.markAiOutdated(r.profileId)
    })
  }

  // ---------- results ----------

  /** Adds a result to a report. The result always belongs to the report's profile. */
  addResult(input: NewResult): string {
    const report = this.getReport(input.reportId)
    if (!report) throw new Error('Report not found.')
    if (input.profileId !== undefined && input.profileId !== report.profileId)
      throw new Error('This result belongs to a different profile than its report.')
    const id = randomUUID()
    this.db
      .prepare(`INSERT INTO results (id, report_id, profile_id, test_id, position, reported_name, reported_text, value, comparator, unit,
        ref_text, ref_low, ref_high, lab_flag, qualitative, specimen, method, fasting, status, page, bbox, note, created_at,
        review_json, accepted, value_decimals)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
      .run(
        id,
        input.reportId,
        report.profileId,
        input.testId,
        input.position ?? 0,
        input.reportedName,
        input.reportedText,
        input.value ?? null,
        input.comparator ?? null,
        input.unit ?? null,
        input.refText ?? null,
        input.refLow ?? null,
        input.refHigh ?? null,
        input.labFlag ?? null,
        input.qualitative ?? null,
        input.specimen ?? null,
        input.method ?? null,
        b2i(input.fasting),
        input.status,
        input.page ?? null,
        input.bbox ? JSON.stringify(input.bbox) : null,
        input.note ?? null,
        now(),
        input.review ? JSON.stringify(input.review) : null,
        input.accepted ? 1 : 0,
        input.valueDecimals ?? null
      )
    this.calculationsMayChange(input.reportId, { testId: input.testId, review: input.review ?? null })
    return id
  }

  /**
   * A waiting row of a report already in the records came, went or changed its test: it can block or free a calculated
   * value (services/derived.ts), so AI wording that may hold that value is no longer current (audit A20). Given the row,
   * only when it is, or may be, a test some formula uses.
   */
  private calculationsMayChange(reportId: string, row?: Pick<StoredResult, 'testId' | 'review'>): void {
    if (row && !possibleTests({ ...row, accepted: false }).some((t) => DERIVED_INPUTS.has(t))) return
    const report = this.getReport(reportId)
    if (report?.status === 'confirmed') this.markAiOutdated(report.profileId)
  }

  /**
   * The numbers of a row read again, once a later page showed how the report writes decimals ("1,250" is 1.25, not 1250:
   * audit A5). The printed text stays. The row waits with its questions (its value and its range each have their own),
   * also when it was already in the records.
   */
  rereadNumbers(resultId: string, now: Pick<StoredResult, 'value' | 'comparator' | 'valueDecimals' | 'refLow' | 'refHigh'>, issues: ReviewIssue[]): void {
    this.transaction(() => {
      const r = this.getResult(resultId)
      if (!r) return
      this.forgetPendingDuplicateAnswers('result', resultId)
      this.db
        .prepare("UPDATE results SET value = ?, comparator = ?, value_decimals = ?, ref_low = ?, ref_high = ?, accepted = 0, status = 'pending' WHERE id = ?")
        .run(now.value, now.comparator, now.valueDecimals, now.refLow, now.refHigh, resultId)
      this.setReviewIssues(resultId, [...issues, ...(r.review?.issues ?? []).filter((i) => i.kind !== 'missing_decimal')], r)
      if (r.status === 'confirmed') this.markAiOutdated(r.profileId)
    })
  }

  /** The sample a later reading of the same page found printed for a row that had none. */
  setPrintedSpecimen(resultId: string, specimen: string): void {
    this.db.prepare('UPDATE results SET specimen = ? WHERE id = ? AND specimen IS NULL').run(specimen, resultId)
  }

  /** A result in the records whose test is in doubt leaves them and waits on Review until it is settled. */
  reopenResult(resultId: string): void {
    this.transaction(() => {
      const r = this.getResult(resultId)
      if (!r || r.status !== 'confirmed') return
      this.forgetPendingDuplicateAnswers('result', resultId)
      this.db.prepare("UPDATE results SET status = 'pending', accepted = 0 WHERE id = ?").run(resultId)
      this.markAiOutdated(r.profileId)
    })
  }

  getResult(id: string): StoredResult | null {
    const r = this.db.prepare('SELECT * FROM results WHERE id = ?').get(id) as Row | undefined
    return r ? toResult(r) : null
  }

  listReportResults(reportId: string): StoredResult[] {
    return (this.db.prepare('SELECT * FROM results WHERE report_id = ? ORDER BY position, created_at').all(reportId) as Row[]).map(toResult)
  }

  /**
   * Confirmed results on confirmed reports only (superseded and pending reports excluded), oldest first.
   * This is the only query that may feed charts, calculations and the AI.
   */
  confirmedResults(profileId: string, testId?: string): ConfirmedResult[] {
    const sql = `SELECT r.*, p.collected_at AS rep_collected_at, p.lab_name AS rep_lab_name, p.source_file_id AS rep_source_file_id
      FROM results r JOIN reports p ON p.id = r.report_id
      WHERE r.profile_id = ? AND r.status = 'confirmed' AND p.status = 'confirmed' ${testId ? 'AND r.test_id = ?' : ''}
      ORDER BY p.collected_at, r.position`
    const rows = (testId ? this.db.prepare(sql).all(profileId, testId) : this.db.prepare(sql).all(profileId)) as Row[]
    return rows.map((r) => ({
      ...toResult(r),
      collectedAt: String(r.rep_collected_at),
      labName: String(r.rep_lab_name),
      sourceFileId: str(r.rep_source_file_id)
    }))
  }

  // ---------- corrections ----------

  /**
   * Changes one working field of a result and appends the change to the edit history.
   * The reported text is never touched (also enforced by a trigger). Marks the profile's AI outputs outdated.
   */
  correctResult(resultId: string, field: CorrectableField, newValue: string | number | null, reason: string | null = null): string {
    const column = CORRECTABLE_COLUMNS[field]
    if (!column) throw new Error(`Field ${String(field)} cannot be corrected.`)
    return this.transaction(() => {
      const current = this.db.prepare(`SELECT profile_id, ${column} AS v FROM results WHERE id = ?`).get(resultId) as Row | undefined
      if (!current) throw new Error('Result not found.')
      let stored: SQLInputValue = newValue
      if (NUMERIC_FIELDS.has(field) && newValue !== null) {
        // Number('') and Number('  ') are 0, so a blank entry must be rejected before converting.
        if (typeof newValue === 'string' && newValue.trim() === '') throw new Error('Not a number.')
        stored = typeof newValue === 'number' ? newValue : Number(newValue)
        if (!Number.isFinite(stored)) throw new Error('Not a number.')
      }
      if (field === 'comparator' && newValue !== null && !['<', '<=', '>', '>='].includes(String(newValue)))
        throw new Error('Not a comparator.')
      this.db.prepare(`UPDATE results SET ${column} = ? WHERE id = ?`).run(stored, resultId)
      // A possible-duplicate answer was given about what the row said then: when the row changes in a way that
      // decides the match, forget it, so the question is asked again if it still applies (never a silent "skip new").
      if (DUPLICATE_FIELDS.has(field) && str(current.v) !== (stored === null ? null : String(stored))) this.forgetPendingDuplicateAnswers('result', resultId)
      const id = randomUUID()
      this.db
        .prepare('INSERT INTO corrections (id, result_id, field, old_value, new_value, reason, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)')
        .run(id, resultId, field, str(current.v), stored === null ? null : String(stored), reason, now())
      this.markAiOutdated(String(current.profile_id))
      return id
    })
  }

  listCorrections(resultId: string): Correction[] {
    return (this.db.prepare('SELECT * FROM corrections WHERE result_id = ? ORDER BY created_at, rowid').all(resultId) as Row[]).map((r) => ({
      id: String(r.id),
      resultId: String(r.result_id),
      field: String(r.field),
      oldValue: str(r.old_value),
      newValue: str(r.new_value),
      reason: str(r.reason),
      createdAt: String(r.created_at)
    }))
  }

  // ---------- AI outputs ----------

  saveAiOutput(input: NewAiOutput): string {
    const id = randomUUID()
    this.db
      .prepare('INSERT INTO ai_outputs (id, profile_id, report_id, kind, text, model, created_at, input_json, evidence_json, outdated) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
      .run(id, input.profileId, input.reportId ?? null, input.kind, input.text, input.model, input.createdAt ?? now(), JSON.stringify(input.input ?? null), JSON.stringify(input.evidence), input.outdated ? 1 : 0)
    return id
  }

  /** Newest output of a kind, optionally for one report. */
  latestAiOutput(profileId: string, kind: string, reportId?: string): StoredAiOutput | null {
    const r = (
      reportId
        ? this.db.prepare('SELECT * FROM ai_outputs WHERE profile_id = ? AND kind = ? AND report_id = ? ORDER BY created_at DESC LIMIT 1').get(profileId, kind, reportId)
        : this.db.prepare('SELECT * FROM ai_outputs WHERE profile_id = ? AND kind = ? ORDER BY created_at DESC LIMIT 1').get(profileId, kind)
    ) as Row | undefined
    if (!r) return null
    return {
      id: String(r.id),
      profileId: String(r.profile_id),
      reportId: str(r.report_id),
      kind: String(r.kind),
      text: String(r.text),
      model: String(r.model),
      createdAt: String(r.created_at),
      inputJson: String(r.input_json),
      evidence: JSON.parse(String(r.evidence_json)),
      outdated: Number(r.outdated) === 1
    }
  }

  /** Changes whenever markAiOutdated runs for the profile (for all kinds, or for this kind): lets a slow AI call tell
   *  that its input went stale. A timeline change moves only the Ask version, so a report summary being written
   *  meanwhile is not saved as outdated. */
  aiDataVersion(profileId: string, kind?: string): number {
    return (this.aiVersions.get(profileId) ?? 0) + (kind ? (this.aiVersions.get(`${profileId}\u0000${kind}`) ?? 0) : 0)
  }

  /** Marks the profile's AI outputs outdated: all of them, or only the given kinds (a timeline change touches only
   *  outputs whose input held the timeline). */
  markAiOutdated(profileId: string, kinds?: readonly string[]): void {
    if (!kinds) {
      this.aiVersions.set(profileId, this.aiDataVersion(profileId) + 1)
      this.db.prepare('UPDATE ai_outputs SET outdated = 1 WHERE profile_id = ? AND outdated = 0').run(profileId)
      return
    }
    const stmt = this.db.prepare('UPDATE ai_outputs SET outdated = 1 WHERE profile_id = ? AND kind = ? AND outdated = 0')
    for (const k of kinds) {
      const key = `${profileId}\u0000${k}`
      this.aiVersions.set(key, (this.aiVersions.get(key) ?? 0) + 1)
      stmt.run(profileId, k)
    }
  }

  /** How many reports of this profile were deleted since HealthLine started: an AI answer being written across a
   *  deletion holds the deleted values and must not be saved (audit A60). */
  reportDeletions(profileId: string): number {
    return this.aiVersions.get(`${profileId}\u0000deleted reports`) ?? 0
  }

  /** Every saved AI output (summaries of other reports, reviews, questions, Ask answers) that was built on this
   *  report's results goes with it, so neither HealthLine nor later backups keep the values (audit A60). Rows of the
   *  report that were removed before are no longer listed here: outputs without report ids (reviews, questions) that
   *  hold a result which is gone go too. Doctor questions about other findings keep their part of a shared output. */
  private deleteAiOutputsUsing(report: StoredReport): void {
    const ids = [report.id, ...(this.db.prepare('SELECT id FROM results WHERE report_id = ?').all(report.id) as Row[]).map((r) => String(r.id))]
    const present = this.presentIds(report.profileId)
    const uses = (saved: string): boolean => ids.some((id) => saved.includes(id)) || (!saved.includes('"reportId"') && hasGone(saved, present))
    this.deleteAiDraftsUsing(report.profileId, ids)
    const outputs = this.db.prepare('SELECT id, report_id, text, input_json, evidence_json FROM ai_outputs WHERE profile_id = ?').all(report.profileId) as Row[]
    const del = this.db.prepare('DELETE FROM ai_outputs WHERE id = ?')
    for (const o of outputs) {
      if (o.report_id !== report.id && !uses(`${String(o.input_json)}\n${String(o.evidence_json)}\n${String(o.text)}`)) continue
      const left = this.db.prepare("SELECT finding_key, text FROM doctor_questions WHERE ai_output_id = ? AND source = 'ai'").all(String(o.id)) as Row[]
      const kept = left.length ? partOf(o, new Map(left.map((q) => [String(q.finding_key), String(q.text)])), report.collectedAt) : null
      if (kept && !uses(`${kept.input}\n${kept.evidence}`)) this.db.prepare('UPDATE ai_outputs SET text = ?, input_json = ?, evidence_json = ? WHERE id = ?').run(kept.text, kept.input, kept.evidence, String(o.id))
      else del.run(String(o.id))
    }
    const key = `${report.profileId}\u0000deleted reports`
    this.aiVersions.set(key, (this.aiVersions.get(key) ?? 0) + 1)
  }

  /** Doctor questions the AI drafted from these results still hold their values: they go too. Each is matched to its own
   *  finding (its key names the results), never to the other questions written in the same request. One whose results
   *  are already gone, or that has neither a finding nor an output to match, goes as well. Questions the person wrote
   *  or edited stay (audit A60). */
  private deleteAiDraftsUsing(profileId: string, ids: string[]): void {
    const drafts = this.db
      .prepare("SELECT q.id, q.finding_key, o.input_json || o.evidence_json AS saved FROM doctor_questions q LEFT JOIN ai_outputs o ON o.id = q.ai_output_id WHERE q.profile_id = ? AND q.source = 'ai'")
      .all(profileId) as Row[]
    const present = this.presentIds(profileId)
    for (const d of drafts) {
      const own = str(d.finding_key) ?? str(d.saved)
      if (own === null || ids.some((id) => own.includes(id)) || (d.finding_key !== null && hasGone(own, present))) this.removeQuestion(String(d.id))
    }
  }

  /** The ids of every result and report the profile has now. */
  private presentIds(profileId: string): Set<string> {
    return new Set((this.db.prepare('SELECT id FROM results WHERE profile_id = ? UNION SELECT id FROM reports WHERE profile_id = ?').all(profileId, profileId) as Row[]).map((r) => String(r.id)))
  }

  /** Newest outputs of a kind first (Stage 5: Ask my records history). */
  listAiOutputs(profileId: string, kind: string, limit = 20): StoredAiOutput[] {
    const rows = this.db.prepare('SELECT id FROM ai_outputs WHERE profile_id = ? AND kind = ? ORDER BY created_at DESC LIMIT ?').all(profileId, kind, limit) as Row[]
    return rows.map((r) => this.getAiOutput(String(r.id))).filter((o): o is StoredAiOutput => !!o)
  }

  getAiOutput(id: string): StoredAiOutput | null {
    const r = this.db.prepare('SELECT * FROM ai_outputs WHERE id = ?').get(id) as Row | undefined
    if (!r) return null
    return {
      id: String(r.id),
      profileId: String(r.profile_id),
      reportId: str(r.report_id),
      kind: String(r.kind),
      text: String(r.text),
      model: String(r.model),
      createdAt: String(r.created_at),
      inputJson: String(r.input_json),
      evidence: JSON.parse(String(r.evidence_json)),
      outdated: Number(r.outdated) === 1
    }
  }

  // ---------- questions for my doctor (Stage 5) ----------

  listQuestions(profileId: string): DoctorQuestionRow[] {
    const rows = this.db.prepare('SELECT * FROM doctor_questions WHERE profile_id = ? ORDER BY position, created_at').all(profileId) as Row[]
    return rows.map((r) => ({
      id: String(r.id),
      profileId: String(r.profile_id),
      text: String(r.text),
      source: String(r.source) === 'ai' ? 'ai' : 'person',
      findingKey: str(r.finding_key),
      aiOutputId: str(r.ai_output_id),
      position: Number(r.position),
      updatedAt: String(r.updated_at)
    }))
  }

  addQuestion(input: { profileId: string; text: string; source: 'ai' | 'person'; findingKey?: string | null; aiOutputId?: string | null }): string {
    const id = randomUUID()
    const t = now()
    const max = this.db.prepare('SELECT MAX(position) AS p FROM doctor_questions WHERE profile_id = ?').get(input.profileId) as { p: number | null }
    this.db
      .prepare('INSERT INTO doctor_questions (id, profile_id, position, text, source, finding_key, ai_output_id, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)')
      .run(id, input.profileId, (max?.p ?? -1) + 1, input.text, input.source, input.findingKey ?? null, input.aiOutputId ?? null, t, t)
    return id
  }

  /** Saves edited text; the question becomes the person's own unless the text is unchanged. */
  updateQuestion(id: string, text: string): void {
    const cur = this.db.prepare('SELECT text FROM doctor_questions WHERE id = ?').get(id) as { text: string } | undefined
    if (!cur) throw new Error('That question no longer exists.')
    if (cur.text === text) return
    this.db.prepare("UPDATE doctor_questions SET text = ?, source = 'person', updated_at = ? WHERE id = ?").run(text, now(), id)
  }

  removeQuestion(id: string): void {
    this.db.prepare('DELETE FROM doctor_questions WHERE id = ?').run(id)
  }

  /** Moves a question one place up or down in its profile's list. */
  moveQuestion(id: string, by: -1 | 1): void {
    const row = this.db.prepare('SELECT profile_id FROM doctor_questions WHERE id = ?').get(id) as { profile_id: string } | undefined
    if (!row) throw new Error('That question no longer exists.')
    const list = this.listQuestions(row.profile_id)
    const i = list.findIndex((q) => q.id === id)
    const j = i + by
    if (j < 0 || j >= list.length) return
    ;[list[i], list[j]] = [list[j], list[i]]
    const set = this.db.prepare('UPDATE doctor_questions SET position = ? WHERE id = ?')
    list.forEach((q, k) => set.run(k, q.id))
  }

  questionProfile(id: string): string | null {
    const row = this.db.prepare('SELECT profile_id FROM doctor_questions WHERE id = ?').get(id) as { profile_id: string } | undefined
    return row ? row.profile_id : null
  }

  // ---------- review (Stage 1) ----------

  /** Marks rows of one report accepted. Ids that are not in the report are rejected. */
  setAccepted(reportId: string, resultIds: string[], accepted = true): void {
    this.transaction(() => {
      const stmt = this.db.prepare('UPDATE results SET accepted = ? WHERE id = ? AND report_id = ?')
      for (const id of resultIds) {
        const res = stmt.run(accepted ? 1 : 0, id, reportId)
        if (Number(res.changes) !== 1) throw new Error('That row is not part of this report.')
      }
    })
  }

  /**
   * Replaces the review issues of one row (after a correction re-checks it). For a row with no review state yet,
   * pass `printed` (the row as read before the correction) so the printed unit, range and flag stay as printed.
   */
  /** A row's test decided again by HealthLine (not a correction by Ali): it has to be accepted again. */
  setMatchedTest(resultId: string, testId: string | null, candidates: TestCandidate[], section: string | null): void {
    const r = this.getResult(resultId)
    if (!r || r.status !== 'pending') return
    const { aiSuggested: _was, ...review } = r.review ?? { labelAlt: null, printedUnit: r.unit, printedRef: r.refText, printedFlag: r.labFlag, issues: [], fieldBoxes: {}, box: null }
    this.db
      .prepare('UPDATE results SET test_id = ?, accepted = 0, review_json = ? WHERE id = ?')
      .run(testId, JSON.stringify({ ...review, section, candidates }), resultId)
    this.calculationsMayChange(r.reportId)
    this.forgetPendingDuplicateAnswers('result', resultId)
  }

  setReviewIssues(resultId: string, issues: ReviewIssue[], printed?: Pick<StoredResult, 'unit' | 'refText' | 'labFlag'>): void {
    const r = this.getResult(resultId)
    if (!r) throw new Error('Result not found.')
    const src = printed ?? r
    const review: ReviewState = r.review ?? {
      section: null,
      labelAlt: null,
      printedUnit: src.unit,
      printedRef: src.refText,
      printedFlag: src.labFlag,
      issues: [],
      fieldBoxes: {},
      candidates: [],
      box: null
    }
    this.db.prepare('UPDATE results SET review_json = ? WHERE id = ?').run(JSON.stringify({ ...review, issues }), resultId)
  }

  /** Display precision of the working value (as printed or as typed in a correction). Not the reported text. */
  setValueDecimals(resultId: string, decimals: number | null): void {
    this.db.prepare('UPDATE results SET value_decimals = ? WHERE id = ?').run(decimals, resultId)
  }

  /** Review fields changed by at least one correction, per result id, for a whole report. */
  correctedFields(reportId: string): Map<string, Set<string>> {
    const rows = this.db
      .prepare('SELECT c.result_id, c.field FROM corrections c JOIN results r ON r.id = c.result_id WHERE r.report_id = ?')
      .all(reportId) as Row[]
    const out = new Map<string, Set<string>>()
    for (const r of rows) {
      const set = out.get(String(r.result_id)) ?? new Set<string>()
      set.add(String(r.field))
      out.set(String(r.result_id), set)
    }
    return out
  }

  /** Ids of a profile's results that have any correction. */
  correctedResultIds(profileId: string): Set<string> {
    const rows = this.db
      .prepare('SELECT DISTINCT c.result_id FROM corrections c JOIN results r ON r.id = c.result_id WHERE r.profile_id = ?')
      .all(profileId) as Row[]
    return new Set(rows.map((r) => String(r.result_id)))
  }

  setPendingNote(reportId: string, note: string | null): void {
    this.db.prepare('UPDATE reports SET pending_note = ? WHERE id = ?').run(note, reportId)
  }

  setSupersedes(reportId: string, supersedesReportId: string | null): void {
    this.db.prepare('UPDATE reports SET supersedes_report_id = ? WHERE id = ?').run(supersedesReportId, reportId)
  }

  /**
   * An original stored superseded at import whose amendment was then discarded: back to waiting for review.
   * Only when none of its results was ever confirmed (it never fed charts). True when it was restored.
   */
  restoreUnconfirmedOriginal(reportId: string): boolean {
    const res = this.db
      .prepare(
        `UPDATE reports SET status = 'pending_review' WHERE id = ? AND status = 'superseded' AND confirmed_at IS NULL
         AND NOT EXISTS (SELECT 1 FROM results WHERE report_id = ? AND status = 'confirmed')`
      )
      .run(reportId, reportId)
    if (Number(res.changes) !== 1) return false
    this.recheckSavedRows()
    return true
  }

  /** Report-level facts read again (a header page recovered by Retry). Only the given fields change. */
  updateReportHeader(
    reportId: string,
    patch: { labName?: string; labLocation?: string | null; accession?: string | null; reportDate?: string | null; collectedAt?: string; layoutKey?: string | null; extract?: ReportExtract }
  ): void {
    const cols: Record<string, string> = {
      labName: 'lab_name',
      labLocation: 'lab_location',
      accession: 'accession',
      reportDate: 'report_date',
      collectedAt: 'collected_at',
      layoutKey: 'layout_key',
      extract: 'extract_json'
    }
    const before = patch.collectedAt !== undefined ? this.getReport(reportId)?.collectedAt : undefined
    for (const [k, v] of Object.entries(patch)) {
      if (v === undefined || !cols[k]) continue
      const value = k === 'extract' ? JSON.stringify(v) : (v as string | null)
      this.db.prepare(`UPDATE reports SET ${cols[k]} = ? WHERE id = ?`).run(value, reportId)
    }
    if (patch.collectedAt !== undefined && before !== patch.collectedAt) this.forgetPendingDuplicateAnswers('report', reportId)
  }

  deleteDateQuestion(reportId: string, field: DateQuestion['field']): void {
    this.db.prepare('DELETE FROM date_questions WHERE report_id = ? AND field = ?').run(reportId, field)
  }

  /** Sets the working collection or report date (an answer to a date question). */
  setReportDate(reportId: string, field: 'collectedAt' | 'reportDate', iso: string): void {
    const column = field === 'collectedAt' ? 'collected_at' : 'report_date'
    const before = field === 'collectedAt' ? this.getReport(reportId)?.collectedAt : undefined
    this.db.prepare(`UPDATE reports SET ${column} = ? WHERE id = ?`).run(iso, reportId)
    if (field === 'collectedAt' && before !== iso) this.forgetPendingDuplicateAnswers('report', reportId)
  }

  saveDateQuestion(reportId: string, q: DateQuestion): void {
    this.db
      .prepare(`INSERT INTO date_questions (report_id, field, printed, options_json, answer) VALUES (?, ?, ?, ?, ?)
        ON CONFLICT(report_id, field) DO UPDATE SET printed = excluded.printed, options_json = excluded.options_json, answer = excluded.answer`)
      .run(reportId, q.field, q.printed, JSON.stringify(q.options), q.answer)
  }

  listDateQuestions(reportId: string): DateQuestion[] {
    const rows = this.db.prepare("SELECT * FROM date_questions WHERE report_id = ? ORDER BY CASE field WHEN 'collectedAt' THEN 0 ELSE 1 END").all(reportId) as Row[]
    return rows.map((r) => ({
      field: String(r.field) as DateQuestion['field'],
      printed: String(r.printed),
      options: JSON.parse(String(r.options_json)),
      answer: str(r.answer)
    }))
  }

  answerDateQuestion(reportId: string, field: DateQuestion['field'], iso: string): void {
    const res = this.db.prepare('UPDATE date_questions SET answer = ? WHERE report_id = ? AND field = ?').run(iso, reportId, field)
    if (Number(res.changes) !== 1) throw new Error('There is no date question for that field.')
  }

  /**
   * Deletes a pending report with its results, date questions and source file row.
   * Returns the stored path of the file when no other report uses it, so the caller can remove the bytes.
   */
  deletePendingReport(reportId: string): { storedPath: string | null } {
    return this.transaction(() => {
      const report = this.getReport(reportId)
      if (!report) throw new Error('Report not found.')
      if (report.status !== 'pending_review') throw new Error('Only a report still waiting for review can be discarded.')
      this.restoreAfterDelete(report)
      this.keepFamilyLinked(report)
      this.db.prepare('DELETE FROM results WHERE report_id = ?').run(reportId)
      this.db.prepare('DELETE FROM reports WHERE id = ?').run(reportId)
      this.recheckSavedRows()
      let storedPath: string | null = null
      if (report.sourceFileId) {
        const used = this.db.prepare('SELECT COUNT(*) AS n FROM reports WHERE source_file_id = ?').get(report.sourceFileId) as Row
        const file = this.getSourceFile(report.sourceFileId)
        if (file && Number(used.n) === 0) {
          this.deleteSourceFile(file.id)
          storedPath = file.storedPath
        }
      }
      return { storedPath }
    })
  }

  /**
   * Before a report is deleted or discarded: the report that should feed the records instead comes back. Another
   * amendment that had been confirmed wins over the original (the later-issued one, then the last confirmed);
   * with none, the original that had been confirmed; with none, the report it replaced waits for review again. A family
   * never ends up with replaced versions only: then the best of them waits for review, or it would stay out of sight.
   */
  private restoreAfterDelete(report: StoredReport): void {
    const family = this.amendmentFamily(report.id)
      .filter((id) => id !== report.id)
      .map((id) => this.getReport(id))
      .filter((r): r is StoredReport => r !== null)
    if (family.some((r) => r.status === 'confirmed')) return
    const earlier = family
      .filter((r) => r.status === 'superseded' && r.confirmedAt)
      .sort(
        (a, b) =>
          Number(this.isAmendment(b)) - Number(this.isAmendment(a)) || issuedOrder(b, a) || (b.confirmedAt ?? '').localeCompare(a.confirmedAt ?? '')
      )
    if (earlier.length > 0) {
      this.db.prepare("UPDATE reports SET status = 'confirmed' WHERE id = ?").run(earlier[0].id)
      return
    }
    const toReview = this.db.prepare("UPDATE reports SET status = 'pending_review' WHERE id = ? AND status = 'superseded'")
    if (report.supersedesReportId) toReview.run(report.supersedesReportId)
    if (family.some((r) => this.getReport(r.id)?.status === 'pending_review')) return
    const best = family.sort((a, b) => Number(this.isAmendment(b)) - Number(this.isAmendment(a)) || issuedOrder(b, a))[0]
    if (best) toReview.run(best.id)
  }

  /**
   * A27: deletes a confirmed report with its results (corrections, readings and answers go with them), its pages,
   * unread lines and document links, in one transaction. An earlier report this one replaced as an amendment comes
   * back (to the records if it had been confirmed, else to review). Returns the stored original to remove after
   * commit when no other report uses it.
   */
  deleteConfirmedReport(reportId: string): { storedPath: string | null } {
    return this.transaction(() => {
      const report = this.getReport(reportId)
      if (!report) throw new Error('That report is not in HealthLine.')
      if (report.status !== 'confirmed') throw new Error('Only a report already in your records can be deleted. Use Discard report instead.')
      this.reopenLeftOut(
        this.listReportResults(reportId).map((r) => r.id),
        reportId
      )
      this.restoreAfterDelete(report)
      this.keepFamilyLinked(report)
      this.deleteAiOutputsUsing(report)
      this.db.prepare("DELETE FROM document_links WHERE target_type = 'report' AND target_id = ?").run(reportId)
      this.db.prepare('DELETE FROM results WHERE report_id = ?').run(reportId)
      this.db.prepare('DELETE FROM reports WHERE id = ?').run(reportId)
      this.recheckSavedRows()
      let storedPath: string | null = null
      if (report.sourceFileId) {
        const used = this.db.prepare('SELECT COUNT(*) AS n FROM reports WHERE source_file_id = ?').get(report.sourceFileId) as Row
        const file = this.getSourceFile(report.sourceFileId)
        if (file && Number(used.n) === 0) {
          this.deleteSourceFile(file.id)
          storedPath = file.storedPath
        }
      }
      this.markAiOutdated(report.profileId)
      return { storedPath }
    })
  }

  // ---------- lab layouts and aliases ----------

  getLabLayout(layoutKey: string): LabLayout | null {
    const r = this.db.prepare('SELECT * FROM lab_layouts WHERE layout_key = ?').get(layoutKey) as Row | undefined
    return r ? { layoutKey: String(r.layout_key), labName: str(r.lab_name), dateFormat: str(r.date_format) as LabLayout['dateFormat'] } : null
  }

  /** Remembers a lab layout's date format (learned from an answered date question). */
  rememberDateFormat(layoutKey: string, labName: string | null, dateFormat: 'dmy' | 'mdy'): void {
    this.db
      .prepare(`INSERT INTO lab_layouts (layout_key, lab_name, date_format, updated_at) VALUES (?, ?, ?, ?)
        ON CONFLICT(layout_key) DO UPDATE SET date_format = excluded.date_format, lab_name = COALESCE(excluded.lab_name, lab_layouts.lab_name), updated_at = excluded.updated_at`)
      .run(layoutKey, labName, dateFormat, now())
  }

  /** Aliases confirmed for one lab (lab_name set), for the reader. */
  listLabAliases(): { text: string; testId: string; labName: string }[] {
    const rows = this.db.prepare("SELECT text, test_id, lab_name FROM test_aliases WHERE lab_name <> '' ORDER BY rowid").all() as Row[]
    const out = rows.map((r) => ({ text: String(r.text), testId: String(r.test_id), labName: String(r.lab_name) }))
    // A lab's other printed spellings (N-020) read with the lab's aliases too.
    const spellings = this.db.prepare('SELECT printed, lab_name FROM lab_names').all() as Row[]
    for (const sp of spellings) for (const a of out.filter((x) => x.labName === String(sp.lab_name))) out.push({ ...a, labName: String(sp.printed) })
    return out
  }

  // ---------- display units ----------

  /** Stage 4: the personal target range a doctor gave for a test (in its own unit), or null. */
  getTarget(profileId: string, testId: string): PersonalTarget | null {
    const r = this.db.prepare('SELECT low, high, unit, note, set_at FROM personal_targets WHERE profile_id = ? AND test_id = ?').get(profileId, testId) as Row | undefined
    if (!r) return null
    return { low: r.low === null ? null : Number(r.low), high: r.high === null ? null : Number(r.high), unit: String(r.unit), note: r.note === null ? null : String(r.note), setAt: String(r.set_at) }
  }

  /** null clears it. */
  setTarget(profileId: string, testId: string, t: Omit<PersonalTarget, 'setAt'> | null): void {
    if (t === null) {
      this.db.prepare('DELETE FROM personal_targets WHERE profile_id = ? AND test_id = ?').run(profileId, testId)
      return
    }
    this.db
      .prepare(
        `INSERT INTO personal_targets (profile_id, test_id, low, high, unit, note, set_at) VALUES (?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(profile_id, test_id) DO UPDATE SET low = excluded.low, high = excluded.high, unit = excluded.unit, note = excluded.note, set_at = excluded.set_at`
      )
      .run(profileId, testId, t.low, t.high, t.unit, t.note, new Date().toISOString())
  }

  /** Calculated series ("calc:<testId>") keep their unit choice in their own table (no catalogue foreign key). */
  private unitTable(testId: string): string {
    return testId.startsWith('calc:') ? 'calc_display_units' : 'display_units'
  }

  getDisplayUnit(profileId: string, testId: string): string | null {
    const r = this.db.prepare(`SELECT unit FROM ${this.unitTable(testId)} WHERE profile_id = ? AND test_id = ?`).get(profileId, testId) as Row | undefined
    return r ? String(r.unit) : null
  }

  /** null clears the choice (back to the test's default unit). */
  setDisplayUnit(profileId: string, testId: string, unit: string | null): void {
    const table = this.unitTable(testId)
    if (unit === null) this.db.prepare(`DELETE FROM ${table} WHERE profile_id = ? AND test_id = ?`).run(profileId, testId)
    else
      this.db
        .prepare(`INSERT INTO ${table} (profile_id, test_id, unit) VALUES (?, ?, ?) ON CONFLICT(profile_id, test_id) DO UPDATE SET unit = excluded.unit`)
        .run(profileId, testId, unit)
  }

  /** Every unit choice of a profile, catalogue tests and calculated series ("calc:<testId>") together. */
  listDisplayUnits(profileId: string): Map<string, string> {
    const rows = this.db
      .prepare('SELECT test_id, unit FROM display_units WHERE profile_id = ? UNION ALL SELECT test_id, unit FROM calc_display_units WHERE profile_id = ?')
      .all(profileId, profileId) as Row[]
    return new Map(rows.map((r) => [String(r.test_id), String(r.unit)]))
  }

  // ---------- import batches (Stage 2, batches builder) ----------

  createBatch(profileId: string): { id: string; startedAt: string } {
    const id = randomUUID()
    const startedAt = now()
    this.db.prepare('INSERT INTO import_batches (id, profile_id, started_at) VALUES (?, ?, ?)').run(id, profileId, startedAt)
    return { id, startedAt }
  }

  addBatchFile(f: Omit<BatchFileRow, 'pagesDone' | 'pageCount' | 'failedPages' | 'reportId' | 'existingReportId'>): void {
    this.db
      .prepare(`INSERT INTO import_batch_files (batch_id, idx, file_name, stored_path, mime, sha256, size_bytes, state, message, retryable)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
      .run(f.batchId, f.idx, f.fileName, f.storedPath, f.mime, f.sha256, f.sizeBytes, f.state, f.message, f.retryable ? 1 : 0)
  }

  updateBatchFile(batchId: string, idx: number, patch: Partial<Omit<BatchFileRow, 'batchId' | 'idx' | 'fileName'>>): void {
    const cols: Record<string, (v: unknown) => SQLInputValue> = {
      storedPath: (v) => (v as string | null) ?? null,
      mime: (v) => (v as string | null) ?? null,
      sha256: (v) => (v as string | null) ?? null,
      sizeBytes: (v) => (v as number | null) ?? null,
      state: (v) => v as string,
      pagesDone: (v) => v as number,
      pageCount: (v) => (v as number | null) ?? null,
      failedPages: (v) => JSON.stringify(v ?? []),
      reportId: (v) => (v as string | null) ?? null,
      existingReportId: (v) => (v as string | null) ?? null,
      message: (v) => (v as string | null) ?? null,
      retryable: (v) => (v ? 1 : 0)
    }
    const names: Record<string, string> = {
      storedPath: 'stored_path', sizeBytes: 'size_bytes', pagesDone: 'pages_done', pageCount: 'page_count',
      failedPages: 'failed_pages_json', reportId: 'report_id', existingReportId: 'existing_report_id'
    }
    const keys = Object.keys(patch).filter((k) => k in cols)
    if (keys.length === 0) return
    const sets = keys.map((k) => `${names[k] ?? k} = ?`).join(', ')
    const vals = keys.map((k) => cols[k]((patch as Record<string, unknown>)[k]))
    this.db.prepare(`UPDATE import_batch_files SET ${sets} WHERE batch_id = ? AND idx = ?`).run(...vals, batchId, idx)
  }

  finishBatch(batchId: string): void {
    this.db.prepare('UPDATE import_batches SET finished_at = ? WHERE id = ?').run(now(), batchId)
  }

  getBatch(batchId: string): StoredBatch | null {
    const b = this.db.prepare('SELECT * FROM import_batches WHERE id = ?').get(batchId) as Row | undefined
    if (!b) return null
    const files = (this.db.prepare('SELECT * FROM import_batch_files WHERE batch_id = ? ORDER BY idx').all(batchId) as Row[]).map(
      (r): BatchFileRow => ({
        batchId: String(r.batch_id),
        idx: Number(r.idx),
        fileName: String(r.file_name),
        storedPath: str(r.stored_path),
        mime: str(r.mime),
        sha256: str(r.sha256),
        sizeBytes: r.size_bytes === null ? null : Number(r.size_bytes),
        state: String(r.state) as FileState,
        pagesDone: Number(r.pages_done),
        pageCount: r.page_count === null ? null : Number(r.page_count),
        failedPages: JSON.parse(String(r.failed_pages_json ?? '[]')) as number[],
        reportId: str(r.report_id),
        existingReportId: str(r.existing_report_id),
        message: str(r.message),
        retryable: Number(r.retryable) === 1
      })
    )
    return { id: String(b.id), profileId: String(b.profile_id), startedAt: String(b.started_at), finishedAt: str(b.finished_at), files }
  }

  listBatchIds(profileId?: string): string[] {
    const rows = (
      profileId
        ? this.db.prepare('SELECT id FROM import_batches WHERE profile_id = ? ORDER BY started_at').all(profileId)
        : this.db.prepare('SELECT id FROM import_batches ORDER BY started_at').all()
    ) as Row[]
    return rows.map((r) => String(r.id))
  }

  /** Forgets one file of a batch (the rest of it is still needed). */
  deleteBatchFile(batchId: string, idx: number): void {
    this.db.prepare('DELETE FROM import_batch_files WHERE batch_id = ? AND idx = ?').run(batchId, idx)
  }

  deleteBatch(batchId: string): void {
    this.db.prepare('DELETE FROM settings WHERE key = ?').run(`import-cleared.${batchId}`)
    this.db.prepare('DELETE FROM import_batches WHERE id = ?').run(batchId)
  }

  /** Moves a pending result to a new printed-order position (Retry adds the rows of re-read pages in page order). */
  setResultPosition(resultId: string, position: number): void {
    this.db.prepare('UPDATE results SET position = ? WHERE id = ?').run(position, resultId)
  }

  /** True when a source file, a document, a page picture or a batch file (other than `except`) uses this stored path. */
  storedPathInUse(storedPath: string, except: { batchId: string; idx: number } = { batchId: '', idx: -1 }): boolean {
    return (
      this.db
        .prepare(
          `SELECT 1 FROM source_files WHERE stored_path = ?1 UNION ALL SELECT 1 FROM documents WHERE stored_path = ?1
           UNION ALL SELECT 1 FROM report_pages WHERE image_path = ?1
           UNION ALL SELECT 1 FROM import_batch_files WHERE stored_path = ?1 AND NOT (batch_id = ?2 AND idx = ?3) LIMIT 1`
        )
        .get(storedPath, except.batchId, except.idx) !== undefined
    )
  }

  // ---------- retest reminders (Stage 6 part 6; rules and states in core/reminders.ts, services/reminders.ts) ----------

  listReminders(profileId: string): StoredReminder[] {
    const rows = this.db
      .prepare(`SELECT m.*, t.name AS test_name, t.icon AS test_icon FROM retest_reminders m JOIN tests t ON t.id = m.test_id
        WHERE m.profile_id = ? ORDER BY m.created_at`)
      .all(profileId) as Row[]
    return rows.map((r) => ({
      id: String(r.id),
      profileId: String(r.profile_id),
      testId: String(r.test_id),
      testName: String(r.test_name),
      icon: String(r.test_icon),
      everyMonths: r.every_months === null ? null : Number(r.every_months),
      dueOn: str(r.due_on),
      sinceDay: String(r.since_day),
      setOn: String(r.set_on),
      note: str(r.note)
    }))
  }

  /** Adds or replaces the test's one reminder. The note and the first creation time are kept on replace. */
  setReminder(input: { profileId: string; testId: string; everyMonths: number | null; dueOn: string | null; sinceDay: string; setOn: string; note?: string | null }): string {
    const at = now()
    const old = this.db.prepare('SELECT id, note FROM retest_reminders WHERE profile_id = ? AND test_id = ?').get(input.profileId, input.testId) as Row | undefined
    if (old) {
      this.db
        .prepare('UPDATE retest_reminders SET every_months = ?, due_on = ?, since_day = ?, set_on = ?, note = ?, updated_at = ? WHERE id = ?')
        .run(input.everyMonths, input.dueOn, input.sinceDay, input.setOn, input.note === undefined ? str(old.note) : input.note, at, String(old.id))
      return String(old.id)
    }
    const id = randomUUID()
    this.db
      .prepare(
        'INSERT INTO retest_reminders (id, profile_id, test_id, every_months, due_on, since_day, set_on, note, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)'
      )
      .run(id, input.profileId, input.testId, input.everyMonths, input.dueOn, input.sinceDay, input.setOn, input.note ?? null, at, at)
    return id
  }

  removeReminder(profileId: string, testId: string): boolean {
    return Number(this.db.prepare('DELETE FROM retest_reminders WHERE profile_id = ? AND test_id = ?').run(profileId, testId).changes) > 0
  }

  // ---------- timeline ----------

  addTimelineEvent(input: NewTimelineEvent): string {
    const id = randomUUID()
    this.db
      .prepare('INSERT INTO timeline_events (id, profile_id, kind, title, starts_at, ends_at, details, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
      .run(id, input.profileId, input.kind, input.title, input.startsAt, input.endsAt ?? null, input.details ?? null, now())
    return id
  }

  // ---------- Stage 6: timeline (migration 12) ----------
  // Plain storage. Checks (dates, overlaps, numbers) live in services/timeline.ts.

  listMedicines(profileId: string): Medicine[] {
    const meds = this.db.prepare('SELECT * FROM medicines WHERE profile_id = ? ORDER BY created_at, rowid').all(profileId) as Row[]
    const spans = this.db
      .prepare('SELECT s.* FROM medicine_spans s JOIN medicines m ON m.id = s.medicine_id WHERE m.profile_id = ? ORDER BY s.starts_on, s.rowid')
      .all(profileId) as Row[]
    const by = new Map<string, MedicineSpan[]>()
    for (const r of spans) {
      const list = by.get(String(r.medicine_id)) ?? []
      list.push({ id: String(r.id), dose: String(r.dose), frequency: str(r.frequency), startsOn: String(r.starts_on), endsOn: str(r.ends_on) })
      by.set(String(r.medicine_id), list)
    }
    return meds
      .map((r) => {
        const list = by.get(String(r.id)) ?? []
        return {
          id: String(r.id),
          kind: String(r.kind) === 'supplement' ? 'supplement' : 'medicine',
          name: String(r.name),
          note: str(r.note),
          spans: list,
          current: list.length > 0 && list[list.length - 1].endsOn === null
        } as Medicine
      })
      .filter((m) => m.spans.length > 0)
      .sort((a, b) => (a.spans[0].startsOn < b.spans[0].startsOn ? -1 : a.spans[0].startsOn > b.spans[0].startsOn ? 1 : 0))
  }

  getMedicine(id: string): (Medicine & { profileId: string }) | null {
    const row = this.db.prepare('SELECT profile_id FROM medicines WHERE id = ?').get(id) as { profile_id: string } | undefined
    if (!row) return null
    const m = this.listMedicines(row.profile_id).find((x) => x.id === id)
    return m ? { ...m, profileId: row.profile_id } : null
  }

  /** The medicine a span belongs to. */
  spanMedicineId(spanId: string): string | null {
    const row = this.db.prepare('SELECT medicine_id FROM medicine_spans WHERE id = ?').get(spanId) as { medicine_id: string } | undefined
    return row ? row.medicine_id : null
  }

  addMedicine(profileId: string, input: { kind: MedicineKind; name: string; note: string | null }, span: Omit<MedicineSpan, 'id'>): string {
    const id = randomUUID()
    this.transaction(() => {
      this.db.prepare('INSERT INTO medicines (id, profile_id, kind, name, note, created_at) VALUES (?, ?, ?, ?, ?, ?)').run(id, profileId, input.kind, input.name, input.note, now())
      this.addSpan(id, span)
    })
    return id
  }

  updateMedicine(id: string, input: { kind: MedicineKind; name: string; note: string | null }): void {
    this.db.prepare('UPDATE medicines SET kind = ?, name = ?, note = ? WHERE id = ?').run(input.kind, input.name, input.note, id)
  }

  addSpan(medicineId: string, span: Omit<MedicineSpan, 'id'>): string {
    const id = randomUUID()
    this.db
      .prepare('INSERT INTO medicine_spans (id, medicine_id, dose, frequency, starts_on, ends_on, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)')
      .run(id, medicineId, span.dose, span.frequency, span.startsOn, span.endsOn, now())
    return id
  }

  updateSpan(spanId: string, span: Omit<MedicineSpan, 'id'>): void {
    this.db
      .prepare('UPDATE medicine_spans SET dose = ?, frequency = ?, starts_on = ?, ends_on = ? WHERE id = ?')
      .run(span.dose, span.frequency, span.startsOn, span.endsOn, spanId)
  }

  deleteSpan(spanId: string): void {
    this.db.prepare('DELETE FROM medicine_spans WHERE id = ?').run(spanId)
  }

  deleteMedicine(id: string): void {
    this.transaction(() => {
      this.db.prepare('DELETE FROM medicines WHERE id = ?').run(id)
      this.deleteLinksTo('medicine', id)
    })
  }

  listMeasurements(profileId: string): Measurement[] {
    const rows = this.db.prepare('SELECT * FROM measurements WHERE profile_id = ? ORDER BY measured_on, rowid').all(profileId) as Row[]
    return rows.map((r) => ({
      id: String(r.id),
      kind: String(r.kind) as MeasurementKind,
      value: Number(r.value),
      value2: r.value2 === null || r.value2 === undefined ? null : Number(r.value2),
      unit: String(r.unit),
      measuredOn: String(r.measured_on),
      note: str(r.note)
    }))
  }

  measurementProfile(id: string): string | null {
    const row = this.db.prepare('SELECT profile_id FROM measurements WHERE id = ?').get(id) as { profile_id: string } | undefined
    return row ? row.profile_id : null
  }

  addMeasurement(profileId: string, m: Omit<Measurement, 'id'>): string {
    const id = randomUUID()
    this.db
      .prepare('INSERT INTO measurements (id, profile_id, kind, value, value2, unit, measured_on, note, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)')
      .run(id, profileId, m.kind, m.value, m.value2, m.unit, m.measuredOn, m.note, now())
    return id
  }

  updateMeasurement(id: string, m: Omit<Measurement, 'id'>): void {
    this.db
      .prepare('UPDATE measurements SET kind = ?, value = ?, value2 = ?, unit = ?, measured_on = ?, note = ? WHERE id = ?')
      .run(m.kind, m.value, m.value2, m.unit, m.measuredOn, m.note, id)
  }

  deleteMeasurement(id: string): void {
    this.transaction(() => {
      this.db.prepare('DELETE FROM measurements WHERE id = ?').run(id)
      this.deleteLinksTo('measurement', id)
    })
  }

  /** Symptoms, illnesses and doctor's notes, oldest first. */
  listTimelineEvents(profileId: string): TimelineEvent[] {
    const rows = this.db
      .prepare("SELECT * FROM timeline_events WHERE profile_id = ? AND kind IN ('symptom','illness','note') ORDER BY starts_at, rowid")
      .all(profileId) as Row[]
    return rows.map((r) => ({
      id: String(r.id),
      kind: String(r.kind) as TimelineEventKind,
      title: String(r.title),
      startsOn: String(r.starts_at),
      endsOn: str(r.ends_at),
      details: str(r.details)
    }))
  }

  timelineEventProfile(id: string): string | null {
    const row = this.db.prepare('SELECT profile_id FROM timeline_events WHERE id = ?').get(id) as { profile_id: string } | undefined
    return row ? row.profile_id : null
  }

  updateTimelineEvent(id: string, e: Omit<TimelineEvent, 'id'>): void {
    this.db
      .prepare('UPDATE timeline_events SET kind = ?, title = ?, starts_at = ?, ends_at = ?, details = ? WHERE id = ?')
      .run(e.kind, e.title, e.startsOn, e.endsOn, e.details, id)
  }

  deleteTimelineEvent(id: string): void {
    this.transaction(() => {
      this.db.prepare('DELETE FROM timeline_events WHERE id = ?').run(id)
      this.deleteLinksTo('event', id)
    })
  }

  // ---------- Stage 6 part 2: documents (migration 13) ----------
  // Plain storage. Checks live in services/documents.ts; the stored file is removed by the caller.

  listDocuments(profileId: string): StoredDocument[] {
    const rows = this.db.prepare('SELECT * FROM documents WHERE profile_id = ? ORDER BY dated_on DESC, added_at DESC, rowid DESC').all(profileId) as Row[]
    return rows.map(toDocument)
  }

  getDocument(id: string): StoredDocument | null {
    const r = this.db.prepare('SELECT * FROM documents WHERE id = ?').get(id) as Row | undefined
    return r ? toDocument(r) : null
  }

  findDocumentBySha(profileId: string, sha256: string): StoredDocument | null {
    const r = this.db.prepare('SELECT * FROM documents WHERE profile_id = ? AND sha256 = ?').get(profileId, sha256) as Row | undefined
    return r ? toDocument(r) : null
  }

  /** Every document still waiting for its text (e.g. the app closed while reading). */
  documentsReading(): StoredDocument[] {
    return (this.db.prepare("SELECT * FROM documents WHERE text_state = 'reading' ORDER BY added_at, rowid").all() as Row[]).map(toDocument)
  }

  addDocument(input: NewDocument): string {
    const id = randomUUID()
    this.db
      .prepare(
        `INSERT INTO documents (id, profile_id, kind, title, dated_on, author, note, sha256, stored_path, mime, original_name, size_bytes,
           page_count, text_state, failed_pages, added_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, 'reading', NULL, ?)`
      )
      .run(id, input.profileId, input.kind, input.title, input.datedOn, input.author, input.note, input.sha256, input.storedPath, input.mime, input.originalName, input.sizeBytes, now())
    return id
  }

  updateDocument(id: string, d: { kind: string; title: string; datedOn: string; author: string | null; note: string | null }): void {
    this.db.prepare('UPDATE documents SET kind = ?, title = ?, dated_on = ?, author = ?, note = ? WHERE id = ?').run(d.kind, d.title, d.datedOn, d.author, d.note, id)
  }

  /** Back to 'reading' with its old text gone (read it again). */
  restartDocumentText(id: string): void {
    this.transaction(() => {
      this.db.prepare('DELETE FROM document_pages WHERE document_id = ?').run(id)
      this.db.prepare("UPDATE documents SET text_state = 'reading', failed_pages = NULL WHERE id = ?").run(id)
    })
  }

  /** Stores the text read from a document. False (nothing written) when the document was removed meanwhile. */
  saveDocumentText(id: string, r: { pageCount: number | null; state: Exclude<DocumentTextState, 'reading'>; failedPages: number[]; pages: { page: number; source: 'text' | 'ocr'; text: string }[] }): boolean {
    return this.transaction(() => {
      if (!this.getDocument(id)) return false
      this.db.prepare('DELETE FROM document_pages WHERE document_id = ?').run(id)
      const ins = this.db.prepare('INSERT INTO document_pages (document_id, page, source, text) VALUES (?, ?, ?, ?)')
      for (const p of r.pages) ins.run(id, p.page, p.source, p.text)
      this.db
        .prepare('UPDATE documents SET page_count = ?, text_state = ?, failed_pages = ? WHERE id = ?')
        .run(r.pageCount, r.state, r.failedPages.length ? JSON.stringify(r.failedPages) : null, id)
      return true
    })
  }

  documentPages(id: string): { page: number; source: 'text' | 'ocr'; text: string }[] {
    const rows = this.db.prepare('SELECT page, source, text FROM document_pages WHERE document_id = ? ORDER BY page').all(id) as Row[]
    return rows.map((r) => ({ page: Number(r.page), source: String(r.source) === 'ocr' ? 'ocr' : 'text', text: String(r.text) }))
  }

  /** Every page of text in a profile's documents (for search). */
  profileDocumentText(profileId: string): { documentId: string; page: number; text: string }[] {
    const rows = this.db
      .prepare('SELECT p.document_id, p.page, p.text FROM document_pages p JOIN documents d ON d.id = p.document_id WHERE d.profile_id = ? ORDER BY p.document_id, p.page')
      .all(profileId) as Row[]
    return rows.map((r) => ({ documentId: String(r.document_id), page: Number(r.page), text: String(r.text) }))
  }

  /** Removes the document, its text and links (cascade). Returns its stored file name for the caller to remove. */
  deleteDocument(id: string): string | null {
    const d = this.getDocument(id)
    if (!d) return null
    this.db.prepare('DELETE FROM documents WHERE id = ?').run(id)
    return d.storedPath
  }

  listDocumentLinks(profileId: string): { documentId: string; type: DocumentLinkRef['type']; id: string }[] {
    const rows = this.db
      .prepare('SELECT l.document_id, l.target_type, l.target_id FROM document_links l JOIN documents d ON d.id = l.document_id WHERE d.profile_id = ? ORDER BY l.created_at, l.rowid')
      .all(profileId) as Row[]
    return rows.map((r) => ({ documentId: String(r.document_id), type: String(r.target_type) as DocumentLinkRef['type'], id: String(r.target_id) }))
  }

  addDocumentLink(documentId: string, ref: DocumentLinkRef): void {
    this.db.prepare('INSERT OR IGNORE INTO document_links (document_id, target_type, target_id, created_at) VALUES (?, ?, ?, ?)').run(documentId, ref.type, ref.id, now())
  }

  removeDocumentLink(documentId: string, ref: DocumentLinkRef): void {
    this.db.prepare('DELETE FROM document_links WHERE document_id = ? AND target_type = ? AND target_id = ?').run(documentId, ref.type, ref.id)
  }

  /** Links pointing at a timeline item that is being removed. */
  deleteLinksTo(type: DocumentLinkRef['type'], id: string): void {
    this.db.prepare('DELETE FROM document_links WHERE target_type = ? AND target_id = ?').run(type, id)
  }

  /** The profile a timeline item belongs to, or null when it does not exist. Reports must be confirmed. */
  linkTargetProfile(ref: DocumentLinkRef): string | null {
    const sql: Record<DocumentLinkRef['type'], string> = {
      report: "SELECT profile_id FROM reports WHERE id = ? AND status = 'confirmed'",
      medicine: 'SELECT profile_id FROM medicines WHERE id = ?',
      measurement: 'SELECT profile_id FROM measurements WHERE id = ?',
      event: "SELECT profile_id FROM timeline_events WHERE id = ? AND kind IN ('symptom','illness','note')"
    }
    const row = this.db.prepare(sql[ref.type]).get(ref.id) as { profile_id: string } | undefined
    return row ? row.profile_id : null
  }

  // ---------- Stage 2: duplicates and amendments (migration 5) ----------

  /** Every report in a profile with this accession number (any status), newest first. */
  reportsByAccession(profileId: string, accession: string): StoredReport[] {
    const rows = this.db
      .prepare('SELECT * FROM reports WHERE profile_id = ? AND accession = ? ORDER BY created_at DESC, rowid DESC')
      .all(profileId, accession) as Row[]
    return rows.map(toReport)
  }

  /**
   * Drops possible-duplicate answers of a row (or of every row of a report) while its report, or the row itself, still waits:
   * the row or its collection date changed, so the old answer may no longer be about the same match. Answers on
   * confirmed reports are kept as the record of what Ali decided.
   */
  forgetPendingDuplicateAnswers(scope: 'result' | 'report', id: string): void {
    const rows =
      scope === 'result'
        ? `SELECT r.id FROM results r JOIN reports p ON p.id = r.report_id WHERE r.id = ? AND (p.status = 'pending_review' OR r.status = 'pending')`
        : `SELECT r.id FROM results r JOIN reports p ON p.id = r.report_id WHERE p.id = ? AND p.status = 'pending_review'`
    this.db.prepare(`DELETE FROM duplicate_answers WHERE result_id IN (${rows})`).run(id)
    // The same goes for answers other waiting reports gave about this row (or this report's rows) as the existing
    // result: a "skip new" about a value that has since changed would leave the new row out silently.
    const existing = scope === 'result' ? '?' : 'SELECT id FROM results WHERE report_id = ?'
    this.db
      .prepare(
        `DELETE FROM duplicate_answers WHERE existing_result_id IN (${existing})
           AND result_id IN (SELECT r.id FROM results r JOIN reports p ON p.id = r.report_id WHERE p.status = 'pending_review')`
      )
      .run(id)
    // On a report already in the records the row was hidden by the answer: it waits again, with a word why (audit A11).
    const from = scope === 'result' ? this.getResult(id)?.reportId : id
    if (from) this.reopenLeftOut(scope === 'result' ? [id] : this.listReportResults(id).map((r) => r.id), from, scope === 'result' ? 'changed' : 'replaced')
  }

  /** Records Ali's answer to a possible-duplicate question (replacing an earlier answer). Nothing is merged or deleted. */
  saveDuplicateAnswer(resultId: string, existingResultId: string, answer: 'keep_both' | 'skip_new'): void {
    const r = this.getResult(resultId)
    if (r) this.calculationsMayChange(r.reportId, r)
    this.db
      .prepare(`INSERT INTO duplicate_answers (result_id, existing_result_id, answer, answered_at) VALUES (?, ?, ?, ?)
        ON CONFLICT(result_id) DO UPDATE SET existing_result_id = excluded.existing_result_id, answer = excluded.answer, answered_at = excluded.answered_at`)
      .run(resultId, existingResultId, answer, now())
  }

  /** Answers for one report's rows: result id -> answer and the result it was compared with. */
  duplicateAnswers(reportId: string): Map<string, { existingResultId: string; answer: 'keep_both' | 'skip_new' }> {
    const rows = this.db
      .prepare('SELECT d.* FROM duplicate_answers d JOIN results r ON r.id = d.result_id WHERE r.report_id = ?')
      .all(reportId) as Row[]
    return new Map(rows.map((r) => [String(r.result_id), { existingResultId: String(r.existing_result_id), answer: String(r.answer) as 'keep_both' | 'skip_new' }]))
  }

  // ---------- AI vision cross-check (Stage 2, vision builder) ----------

  /** Stores the report's AI check state and its one plain sentence. */
  setAiCheck(reportId: string, state: import('../../shared/types').AiCheckState, message: string | null): void {
    this.db.prepare('UPDATE reports SET ai_check_state = ?, ai_check_message = ?, ai_check_at = ? WHERE id = ?').run(state, message, now(), reportId)
  }

  /** Every check left 'running' becomes 'failed' with this message (app start: no check can still be running). */
  failRunningAiChecks(message: string): number {
    const res = this.db.prepare("UPDATE reports SET ai_check_state = 'failed', ai_check_message = ?, ai_check_at = ? WHERE ai_check_state = 'running'").run(message, now())
    return Number(res.changes)
  }

  /** The report's AI check state, or null when none was stored (text PDFs from Stage 1). */
  getAiCheck(reportId: string): { state: import('../../shared/types').AiCheckState; message: string | null } | null {
    const r = this.db.prepare('SELECT ai_check_state, ai_check_message FROM reports WHERE id = ?').get(reportId) as Row | undefined
    if (!r || r.ai_check_state === null || r.ai_check_state === undefined) return null
    return { state: String(r.ai_check_state) as import('../../shared/types').AiCheckState, message: str(r.ai_check_message) }
  }

  /** Which readers found a row, the other reader's differing fields, and the OCR confidence. */
  setResultReading(
    resultId: string,
    info: { readBy: import('../../shared/types').ReaderName[]; readOnce: boolean; otherReading: import('../../shared/types').OtherReading | null; confidence: number | null }
  ): void {
    this.db
      .prepare(
        `INSERT INTO result_readings (result_id, read_by, read_once, other_json, confidence) VALUES (?, ?, ?, ?, ?)
         ON CONFLICT(result_id) DO UPDATE SET read_by = excluded.read_by, read_once = excluded.read_once, other_json = excluded.other_json, confidence = excluded.confidence`
      )
      .run(resultId, JSON.stringify(info.readBy), info.readOnce ? 1 : 0, info.otherReading ? JSON.stringify(info.otherReading) : null, info.confidence)
  }

  /** Reading info of every row of a report that has one, by result id. Rows without one are printed PDF text. */
  listResultReadings(reportId: string): Map<
    string,
    { readBy: import('../../shared/types').ReaderName[]; readOnce: boolean; otherReading: import('../../shared/types').OtherReading | null; confidence: number | null }
  > {
    const rows = this.db
      .prepare('SELECT x.* FROM result_readings x JOIN results r ON r.id = x.result_id WHERE r.report_id = ?')
      .all(reportId) as Row[]
    return new Map(
      rows.map((r) => [
        String(r.result_id),
        {
          readBy: JSON.parse(String(r.read_by)),
          readOnce: Number(r.read_once) === 1,
          otherReading: r.other_json ? JSON.parse(String(r.other_json)) : null,
          confidence: num(r.confidence)
        }
      ])
    )
  }

  // ---------- report pages and page images (Stage 2, images+OCR builder; migration 3) ----------

  /** Stores (or replaces) one page row of a report. */
  saveReportPage(p: StoredReportPage): void {
    this.db
      .prepare(
        `INSERT INTO report_pages (report_id, page, view, reader, image_id, image_path, failed, reading_json) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(report_id, page) DO UPDATE SET view = excluded.view, reader = excluded.reader, image_id = excluded.image_id,
           image_path = excluded.image_path, failed = excluded.failed, reading_json = excluded.reading_json`
      )
      .run(p.reportId, p.page, p.view, p.reader, p.imageId, p.imagePath, p.failed, p.readingJson)
  }

  /** A report's page rows in page order (none for reports imported before Stage 2). */
  listReportPages(reportId: string): StoredReportPage[] {
    const rows = this.db.prepare('SELECT * FROM report_pages WHERE report_id = ? ORDER BY page').all(reportId) as Row[]
    return rows.map(reportPageRow)
  }

  getReportPage(reportId: string, page: number): StoredReportPage | null {
    const r = this.db.prepare('SELECT * FROM report_pages WHERE report_id = ? AND page = ?').get(reportId, page) as Row | undefined
    return r ? reportPageRow(r) : null
  }

  /** The page row holding a stored page image, or null. */
  findPageImage(imageId: string): StoredReportPage | null {
    const r = this.db.prepare('SELECT * FROM report_pages WHERE image_id = ?').get(imageId) as Row | undefined
    return r ? reportPageRow(r) : null
  }

  // ---------- printed lines not read (Stage 2, N-014; migration 8) ----------

  /** A report's unread lines in page order. */
  listUnreadLines(reportId: string): StoredUnreadLine[] {
    const rows = this.db.prepare('SELECT * FROM report_unread_lines WHERE report_id = ? ORDER BY position').all(reportId) as Row[]
    return rows.map(unreadLineRow)
  }

  getUnreadLine(id: string): StoredUnreadLine | null {
    const r = this.db.prepare('SELECT * FROM report_unread_lines WHERE id = ?').get(id) as Row | undefined
    return r ? unreadLineRow(r) : null
  }

  /** Replaces a report's unread lines with this list (ids kept for lines that stay, so answers stay with them). */
  replaceUnreadLines(reportId: string, lines: StoredUnreadLine[]): void {
    this.transaction(() => {
      this.db.prepare('DELETE FROM report_unread_lines WHERE report_id = ?').run(reportId)
      const ins = this.db.prepare(
        'INSERT INTO report_unread_lines (id, report_id, position, page, box_json, text, answer, result_id) VALUES (?, ?, ?, ?, ?, ?, ?, ?)'
      )
      lines.forEach((l, i) => ins.run(l.id, reportId, i, l.page, JSON.stringify(l.box), l.text, l.answer, l.resultId))
    })
  }

  answerUnreadLine(id: string, answer: 'dismissed' | 'added', resultId: string | null): void {
    this.db.prepare('UPDATE report_unread_lines SET answer = ?, result_id = ? WHERE id = ?').run(answer, resultId, id)
  }
}

/** A printed line holding a number that no row covers (migration 8). */
export interface StoredUnreadLine {
  id: string
  reportId: string
  page: number
  box: import('../../shared/types').SourceBox
  text: string
  answer: 'dismissed' | 'added' | null
  resultId: string | null
}

function unreadLineRow(r: Row): StoredUnreadLine {
  return {
    id: String(r.id),
    reportId: String(r.report_id),
    page: Number(r.page),
    box: JSON.parse(String(r.box_json)),
    text: String(r.text),
    answer: (str(r.answer) as StoredUnreadLine['answer']) ?? null,
    resultId: str(r.result_id)
  }
}

/** One page of an imported report as stored (migration 3). */
export interface StoredReportPage {
  reportId: string
  page: number
  view: 'pdf' | 'image'
  reader: 'text' | 'ocr'
  imageId: string | null
  /** Relative to <dataDir>/files/. */
  imagePath: string | null
  failed: string | null
  readingJson: string | null
}

function reportPageRow(r: Row): StoredReportPage {
  return {
    reportId: String(r.report_id),
    page: Number(r.page),
    view: String(r.view) as StoredReportPage['view'],
    reader: String(r.reader) as StoredReportPage['reader'],
    imageId: str(r.image_id),
    imagePath: str(r.image_path),
    failed: str(r.failed),
    readingJson: str(r.reading_json)
  }
}
