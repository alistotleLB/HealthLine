// The one data layer. All SQL in the app lives in src/main/db. Encryption can be added later
// behind this class (e.g. by swapping openDatabase) without touching callers.
import { randomUUID } from 'node:crypto'
import { join } from 'node:path'
import type { DatabaseSync, SQLInputValue } from 'node:sqlite'
import type {
  Comparator,
  Lang,
  NewProfile,
  Profile,
  ReportStatus,
  ReportSummary,
  Sex,
  TestDef
} from '../../shared/types'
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
}

export interface StoredReport extends ReportSummary {
  sourceFileId: string | null
  supersedesReportId: string | null
  accession: string | null
  createdAt: string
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
}

/** A confirmed result joined with its (confirmed) report. */
export interface ConfirmedResult extends StoredResult {
  collectedAt: string
  labName: string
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

export interface Correction {
  id: string
  resultId: string
  field: string
  oldValue: string | null
  newValue: string | null
  reason: string | null
  createdAt: string
}

export interface NewAiOutput {
  profileId: string
  reportId?: string | null
  kind: string
  text: string
  model: string
  input: unknown
  evidence: { label: string; resultIds: string[] }[]
  createdAt?: string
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
  evidence: { label: string; resultIds: string[] }[]
  outdated: boolean
}

export interface RetestReminder {
  id: string
  profileId: string
  testId: string
  testName: string
  dueDate: string
  note: string | null
  doneAt: string | null
}

export interface NewTimelineEvent {
  profileId: string
  kind: string
  title: string
  startsAt: string
  endsAt?: string | null
  details?: string | null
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
    createdAt: String(r.created_at)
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
    createdAt: String(r.created_at)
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

export class Store {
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
    try {
      const out = fn()
      this.db.exec('COMMIT')
      return out
    } catch (err) {
      this.db.exec('ROLLBACK')
      throw err
    }
  }

  // ---------- settings ----------

  getSetting(key: string): string | null {
    const r = this.db.prepare('SELECT value FROM settings WHERE key = ?').get(key) as Row | undefined
    return r ? String(r.value) : null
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

  findDemoProfile(): Profile | null {
    const r = this.db.prepare('SELECT * FROM profiles WHERE is_demo = 1 ORDER BY created_at LIMIT 1').get() as Row | undefined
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
    })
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
      icon: String(t.icon)
    }))
  }

  getTest(id: string): TestDef | null {
    return this.listTests().find((t) => t.id === id) ?? null
  }

  /** Remembers a confirmed alias for one lab (Stage 3 matching). */
  addLabAlias(testId: string, text: string, lang: Lang, labName: string): void {
    this.db
      .prepare('INSERT OR IGNORE INTO test_aliases (id, test_id, text, lang, lab_name) VALUES (?, ?, ?, ?, ?)')
      .run(randomUUID(), testId, text, lang, labName)
  }

  // ---------- source files ----------

  findSourceFile(profileId: string, sha256: string): SourceFile | null {
    const r = this.db.prepare('SELECT * FROM source_files WHERE profile_id = ? AND sha256 = ?').get(profileId, sha256) as Row | undefined
    if (!r) return null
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
        status, supersedes_report_id, accession, source_kind, pending_note, confirmed_at, created_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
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
        now()
      )
    return id
  }

  getReport(id: string): StoredReport | null {
    const r = this.db.prepare('SELECT * FROM reports WHERE id = ?').get(id) as Row | undefined
    return r ? toReport(r) : null
  }

  /** Newest collection first. */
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
      this.db.prepare("UPDATE results SET status = 'confirmed' WHERE report_id = ?").run(reportId)
      if (report.supersedesReportId)
        this.db.prepare("UPDATE reports SET status = 'superseded' WHERE id = ?").run(report.supersedesReportId)
      this.markAiOutdated(report.profileId)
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
        ref_text, ref_low, ref_high, lab_flag, qualitative, specimen, method, fasting, status, page, bbox, note, created_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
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
        now()
      )
    return id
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
    const sql = `SELECT r.*, p.collected_at AS rep_collected_at, p.lab_name AS rep_lab_name
      FROM results r JOIN reports p ON p.id = r.report_id
      WHERE r.profile_id = ? AND r.status = 'confirmed' AND p.status = 'confirmed' ${testId ? 'AND r.test_id = ?' : ''}
      ORDER BY p.collected_at, r.position`
    const rows = (testId ? this.db.prepare(sql).all(profileId, testId) : this.db.prepare(sql).all(profileId)) as Row[]
    return rows.map((r) => ({ ...toResult(r), collectedAt: String(r.rep_collected_at), labName: String(r.rep_lab_name) }))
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
      .prepare('INSERT INTO ai_outputs (id, profile_id, report_id, kind, text, model, created_at, input_json, evidence_json, outdated) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 0)')
      .run(id, input.profileId, input.reportId ?? null, input.kind, input.text, input.model, input.createdAt ?? now(), JSON.stringify(input.input ?? null), JSON.stringify(input.evidence))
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

  markAiOutdated(profileId: string): void {
    this.db.prepare('UPDATE ai_outputs SET outdated = 1 WHERE profile_id = ? AND outdated = 0').run(profileId)
  }

  // ---------- reminders and timeline (minimal, for later stages) ----------

  addRetestReminder(input: { profileId: string; testId: string; dueDate: string; note?: string | null }): string {
    const id = randomUUID()
    this.db
      .prepare('INSERT INTO retest_reminders (id, profile_id, test_id, due_date, note, done_at, created_at) VALUES (?, ?, ?, ?, ?, NULL, ?)')
      .run(id, input.profileId, input.testId, input.dueDate, input.note ?? null, now())
    return id
  }

  /** Earliest open reminder. */
  nextRetest(profileId: string): RetestReminder | null {
    const r = this.db
      .prepare(`SELECT m.*, t.name AS test_name FROM retest_reminders m JOIN tests t ON t.id = m.test_id
        WHERE m.profile_id = ? AND m.done_at IS NULL ORDER BY m.due_date LIMIT 1`)
      .get(profileId) as Row | undefined
    if (!r) return null
    return {
      id: String(r.id),
      profileId: String(r.profile_id),
      testId: String(r.test_id),
      testName: String(r.test_name),
      dueDate: String(r.due_date),
      note: str(r.note),
      doneAt: str(r.done_at)
    }
  }

  addTimelineEvent(input: NewTimelineEvent): string {
    const id = randomUUID()
    this.db
      .prepare('INSERT INTO timeline_events (id, profile_id, kind, title, starts_at, ends_at, details, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
      .run(id, input.profileId, input.kind, input.title, input.startsAt, input.endsAt ?? null, input.details ?? null, now())
    return id
  }
}
