// Opens the SQLite database and applies ordered migrations.
// Uses Node/Electron's built-in node:sqlite (no native build). Never import electron here:
// vitest runs this file in plain Node.
import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'

export const DB_FILE = 'healthline.db'

interface Migration {
  version: number
  name: string
  sql: string
}

// Append new migrations at the end; never edit one that has shipped.
const MIGRATIONS: Migration[] = [
  {
    version: 1,
    name: 'initial schema',
    sql: `
CREATE TABLE profiles (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  date_of_birth TEXT NOT NULL,
  sex TEXT NOT NULL CHECK (sex IN ('female','male')),
  is_demo INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL
);

CREATE TABLE settings (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
);

CREATE TABLE tests (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  description TEXT,
  category TEXT NOT NULL,
  specimen TEXT NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('quantitative','qualitative')),
  default_unit TEXT,
  loinc TEXT,
  loinc_verified INTEGER NOT NULL DEFAULT 0,
  icon TEXT NOT NULL,
  sort_order INTEGER NOT NULL DEFAULT 0
);

-- lab_name '' = applies to every lab; otherwise an alias confirmed for that lab only.
CREATE TABLE test_aliases (
  id TEXT PRIMARY KEY,
  test_id TEXT NOT NULL REFERENCES tests(id) ON DELETE CASCADE,
  text TEXT NOT NULL,
  lang TEXT NOT NULL CHECK (lang IN ('en','fr','ar')),
  lab_name TEXT NOT NULL DEFAULT '',
  UNIQUE (test_id, text, lang, lab_name)
);
CREATE INDEX idx_test_aliases_text ON test_aliases(text COLLATE NOCASE);

CREATE TABLE source_files (
  id TEXT PRIMARY KEY,
  profile_id TEXT NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
  sha256 TEXT NOT NULL,
  stored_path TEXT NOT NULL,
  mime TEXT NOT NULL,
  original_name TEXT NOT NULL,
  size_bytes INTEGER,
  added_at TEXT NOT NULL,
  UNIQUE (profile_id, sha256)
);

CREATE TABLE reports (
  id TEXT PRIMARY KEY,
  profile_id TEXT NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
  source_file_id TEXT REFERENCES source_files(id) ON DELETE SET NULL,
  lab_name TEXT NOT NULL,
  lab_location TEXT,
  collected_at TEXT NOT NULL,
  report_date TEXT,
  fasting INTEGER,
  pages INTEGER NOT NULL DEFAULT 1,
  status TEXT NOT NULL CHECK (status IN ('pending_review','confirmed','superseded')),
  supersedes_report_id TEXT REFERENCES reports(id) ON DELETE SET NULL,
  accession TEXT,
  source_kind TEXT NOT NULL CHECK (source_kind IN ('pdf','scan','photo','manual','csv')),
  pending_note TEXT,
  confirmed_at TEXT,
  created_at TEXT NOT NULL
);
CREATE INDEX idx_reports_profile ON reports(profile_id, status, collected_at);

-- reported_name / reported_text are exactly as printed and are never updated.
-- value/unit/comparator/ref_* are the working fields; every change to them is logged in corrections.
CREATE TABLE results (
  id TEXT PRIMARY KEY,
  report_id TEXT NOT NULL REFERENCES reports(id) ON DELETE CASCADE,
  profile_id TEXT NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
  test_id TEXT REFERENCES tests(id),
  position INTEGER NOT NULL DEFAULT 0,
  reported_name TEXT NOT NULL,
  reported_text TEXT NOT NULL,
  value REAL,
  comparator TEXT CHECK (comparator IS NULL OR comparator IN ('<','<=','>','>=')),
  unit TEXT,
  ref_text TEXT,
  ref_low REAL,
  ref_high REAL,
  lab_flag TEXT,
  qualitative TEXT,
  specimen TEXT,
  method TEXT,
  fasting INTEGER,
  status TEXT NOT NULL CHECK (status IN ('pending','confirmed')),
  page INTEGER,
  bbox TEXT,
  note TEXT,
  created_at TEXT NOT NULL
);
CREATE INDEX idx_results_profile_test ON results(profile_id, test_id, status);
CREATE INDEX idx_results_report ON results(report_id, position);

CREATE TABLE corrections (
  id TEXT PRIMARY KEY,
  result_id TEXT NOT NULL REFERENCES results(id) ON DELETE CASCADE,
  field TEXT NOT NULL,
  old_value TEXT,
  new_value TEXT,
  reason TEXT,
  created_at TEXT NOT NULL
);
CREATE INDEX idx_corrections_result ON corrections(result_id, created_at);
-- Append-only edit history.
CREATE TRIGGER corrections_no_update BEFORE UPDATE ON corrections
BEGIN SELECT RAISE(ABORT, 'corrections are append-only'); END;
-- The printed text is never altered.
CREATE TRIGGER results_reported_immutable BEFORE UPDATE OF reported_text, reported_name ON results
WHEN NEW.reported_text IS NOT OLD.reported_text OR NEW.reported_name IS NOT OLD.reported_name
BEGIN SELECT RAISE(ABORT, 'reported text is never altered'); END;

CREATE TABLE ai_outputs (
  id TEXT PRIMARY KEY,
  profile_id TEXT NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
  report_id TEXT REFERENCES reports(id) ON DELETE SET NULL,
  kind TEXT NOT NULL,
  text TEXT NOT NULL,
  model TEXT NOT NULL,
  created_at TEXT NOT NULL,
  input_json TEXT NOT NULL,
  evidence_json TEXT NOT NULL,
  outdated INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX idx_ai_outputs_profile ON ai_outputs(profile_id, kind, created_at);

CREATE TABLE timeline_events (
  id TEXT PRIMARY KEY,
  profile_id TEXT NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
  kind TEXT NOT NULL,
  title TEXT NOT NULL,
  starts_at TEXT NOT NULL,
  ends_at TEXT,
  details TEXT,
  created_at TEXT NOT NULL
);

CREATE TABLE retest_reminders (
  id TEXT PRIMARY KEY,
  profile_id TEXT NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
  test_id TEXT NOT NULL REFERENCES tests(id),
  due_date TEXT NOT NULL,
  note TEXT,
  done_at TEXT,
  created_at TEXT NOT NULL
);
`
  },
  {
    version: 2,
    name: 'stage 1: review state, date questions, lab layouts, display units',
    sql: `
-- Per-row review state from the PDF reader: section, printed unit/range/flag, issues, field boxes, candidates.
ALTER TABLE results ADD COLUMN review_json TEXT;
ALTER TABLE results ADD COLUMN accepted INTEGER NOT NULL DEFAULT 0;
-- Decimal places to display (as printed, or as typed in a correction), so a printed zero is never dropped.
ALTER TABLE results ADD COLUMN value_decimals INTEGER;

ALTER TABLE reports ADD COLUMN layout_key TEXT;
-- Printed patient, language, comments, amended flag and previous-column rows (context only, never results).
ALTER TABLE reports ADD COLUMN extract_json TEXT;
CREATE INDEX idx_reports_source_file ON reports(source_file_id);

CREATE TABLE date_questions (
  report_id TEXT NOT NULL REFERENCES reports(id) ON DELETE CASCADE,
  field TEXT NOT NULL CHECK (field IN ('collectedAt','reportDate')),
  printed TEXT NOT NULL,
  options_json TEXT NOT NULL,
  answer TEXT,
  PRIMARY KEY (report_id, field)
);

-- What HealthLine learns about a lab's layout: only its date format (aliases live in test_aliases by lab name).
CREATE TABLE lab_layouts (
  layout_key TEXT PRIMARY KEY,
  lab_name TEXT,
  date_format TEXT CHECK (date_format IS NULL OR date_format IN ('dmy','mdy')),
  updated_at TEXT NOT NULL
);

-- Display unit chosen per profile and test; no row = the test's default unit.
CREATE TABLE display_units (
  profile_id TEXT NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
  test_id TEXT NOT NULL REFERENCES tests(id) ON DELETE CASCADE,
  unit TEXT NOT NULL,
  PRIMARY KEY (profile_id, test_id)
);
`
  },
  {
    version: 3,
    name: 'stage 2: page readings and page images',
    sql: `
-- One row per page of an imported report: how it was read, what Review shows, and the reading itself, so the
-- report can be read again (Retry of failed pages, the AI check) without reading the original again.
CREATE TABLE report_pages (
  report_id TEXT NOT NULL REFERENCES reports(id) ON DELETE CASCADE,
  page INTEGER NOT NULL,
  view TEXT NOT NULL CHECK (view IN ('pdf','image')),
  reader TEXT NOT NULL CHECK (reader IN ('text','ocr')),
  -- The straightened page picture (PNG) for OCR'd pages; image_path is relative to <dataDir>/files/.
  image_id TEXT UNIQUE,
  image_path TEXT,
  -- Plain sentence when the page could not be read; null when it was.
  failed TEXT,
  -- The PageReading (src/main/extract/page.ts) as JSON; null for failed pages.
  reading_json TEXT,
  PRIMARY KEY (report_id, page)
);
`
  },
  {
    version: 4,
    name: 'stage 2: AI vision cross-check',
    sql: `
-- Per report: the AI vision cross-check of scanned pages (not_needed, done, not_run, failed, running) and its plain message.
ALTER TABLE reports ADD COLUMN ai_check_state TEXT;
ALTER TABLE reports ADD COLUMN ai_check_message TEXT;
ALTER TABLE reports ADD COLUMN ai_check_at TEXT;

-- Per result: which readers found the row, the other reader's differing fields, and the OCR confidence.
CREATE TABLE result_readings (
  result_id TEXT PRIMARY KEY REFERENCES results(id) ON DELETE CASCADE,
  read_by TEXT NOT NULL,
  read_once INTEGER NOT NULL DEFAULT 0,
  other_json TEXT,
  confidence REAL
);
`
  },
  {
    version: 5,
    name: 'stage 2: duplicates and amendments',
    sql: `
-- Ali's answer to a possible-duplicate question, per new row. Never merges or deletes anything:
-- skip_new only keeps the new row out of confirmed results (it stays in its report for the record).
CREATE TABLE duplicate_answers (
  result_id TEXT PRIMARY KEY REFERENCES results(id) ON DELETE CASCADE,
  existing_result_id TEXT NOT NULL REFERENCES results(id) ON DELETE CASCADE,
  answer TEXT NOT NULL CHECK (answer IN ('keep_both','skip_new')),
  answered_at TEXT NOT NULL
);
-- Amended-report and identical-report checks look reports up by accession number.
CREATE INDEX idx_reports_accession ON reports(profile_id, accession);
`
  },
  {
    version: 6,
    name: 'stage 2: import batches',
    // Each file's original is stored when the batch starts, so Retry and interrupted batches can read it again.
    sql: `
CREATE TABLE import_batches (
  id TEXT PRIMARY KEY,
  profile_id TEXT NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
  started_at TEXT NOT NULL,
  finished_at TEXT
);
CREATE INDEX idx_import_batches_profile ON import_batches(profile_id, started_at);

CREATE TABLE import_batch_files (
  batch_id TEXT NOT NULL REFERENCES import_batches(id) ON DELETE CASCADE,
  idx INTEGER NOT NULL,
  file_name TEXT NOT NULL,
  -- Relative to <dataDir>/files/; null when nothing was kept (unsupported, duplicate, empty).
  stored_path TEXT,
  mime TEXT,
  sha256 TEXT,
  size_bytes INTEGER,
  state TEXT NOT NULL CHECK (state IN ('waiting','reading','checking','done','failed','duplicate','unsupported','interrupted')),
  pages_done INTEGER NOT NULL DEFAULT 0,
  page_count INTEGER,
  failed_pages_json TEXT NOT NULL DEFAULT '[]',
  report_id TEXT REFERENCES reports(id) ON DELETE SET NULL,
  existing_report_id TEXT,
  message TEXT,
  retryable INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (batch_id, idx)
);
`
  },
  {
    version: 7,
    name: 'stage 2: manual entry',
    // Manual entry needed no schema change (it saves a confirmed report with source_kind 'manual'); kept so the
    // version numbers stay in order.
    sql: `SELECT 1;`
  },
  {
    version: 8,
    name: 'stage 2: printed lines not read',
    // N-014: printed lines holding a number that no row covers, shown on Review until Ali adds or dismisses each.
    // answer: NULL (not answered), 'dismissed' (not a result) or 'added' (result_id is the row made from it).
    sql: `
CREATE TABLE report_unread_lines (
  id TEXT PRIMARY KEY,
  report_id TEXT NOT NULL REFERENCES reports(id) ON DELETE CASCADE,
  position INTEGER NOT NULL,
  page INTEGER NOT NULL,
  box_json TEXT NOT NULL,
  text TEXT NOT NULL,
  answer TEXT CHECK (answer IN ('dismissed','added')),
  result_id TEXT REFERENCES results(id) ON DELETE SET NULL
);
CREATE INDEX report_unread_lines_report ON report_unread_lines(report_id, position);
`
  },
  {
    version: 9,
    name: 'stage 3: own tests and lab names',
    // N-019/N-020: a test no catalogue entry fits becomes the lab's own test (origin 'own'), charted under its
    // printed name until Ali says which known test it is. lab_names: a printed lab spelling -> the lab it is filed
    // under (edits and merges); lab_pairs_distinct: two names Ali said are different labs, never asked again.
    sql: `
ALTER TABLE tests ADD COLUMN origin TEXT NOT NULL DEFAULT 'catalogue';
CREATE TABLE lab_names (
  printed TEXT PRIMARY KEY COLLATE NOCASE,
  lab_name TEXT NOT NULL
);
CREATE TABLE lab_pairs_distinct (
  a TEXT NOT NULL COLLATE NOCASE,
  b TEXT NOT NULL COLLATE NOCASE,
  PRIMARY KEY (a, b)
);
`
   },
  {
    version: 10,
    name: 'stage 4: personal target ranges and calculated-series units',
    // Stage 4: a personal target range per profile and test (BUILD.md section 4, "if my doctor gave me one").
    sql: `
CREATE TABLE personal_targets (
  profile_id TEXT NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
  test_id TEXT NOT NULL,
  low REAL,
  high REAL,
  unit TEXT NOT NULL,
  note TEXT,
  set_at TEXT NOT NULL,
  PRIMARY KEY (profile_id, test_id)
);
-- Unit choices for HealthLine's calculated series ("calc:<testId>"); display_units only holds catalogue ids.
CREATE TABLE calc_display_units (
  profile_id TEXT NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
  test_id TEXT NOT NULL,
  unit TEXT NOT NULL,
  PRIMARY KEY (profile_id, test_id)
);
`
  },
  {
    version: 11,
    name: 'stage 5: questions for my doctor',
    // Stage 5: the person's own list of questions for the doctor (BUILD.md section 4), read by the visit PDF in
    // Stage 6. source 'ai' while the text is exactly the AI's draft; 'person' once written or edited.
    sql: `
CREATE TABLE doctor_questions (
  id TEXT PRIMARY KEY,
  profile_id TEXT NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
  position INTEGER NOT NULL,
  text TEXT NOT NULL,
  source TEXT NOT NULL CHECK (source IN ('ai', 'person')),
  finding_key TEXT,
  ai_output_id TEXT REFERENCES ai_outputs(id) ON DELETE SET NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX idx_doctor_questions_profile ON doctor_questions(profile_id, position);
`
  },
  {
    version: 12,
    name: 'stage 6: timeline medicines, measurements and events',
    // Stage 6 Timeline. Dates are whole days (yyyy-mm-dd). A medicine's dose history is its spans; ends_on is the last
    // day taken at that dose, NULL = still taking. timeline_events (migration 1, unused until now) holds symptoms,
    // illnesses and doctor's notes; its starts_at/ends_at now hold days.
    sql: `
CREATE TABLE medicines (
  id TEXT PRIMARY KEY,
  profile_id TEXT NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
  kind TEXT NOT NULL CHECK (kind IN ('medicine','supplement')),
  name TEXT NOT NULL,
  note TEXT,
  created_at TEXT NOT NULL
);
CREATE INDEX idx_medicines_profile ON medicines(profile_id);

CREATE TABLE medicine_spans (
  id TEXT PRIMARY KEY,
  medicine_id TEXT NOT NULL REFERENCES medicines(id) ON DELETE CASCADE,
  dose TEXT NOT NULL,
  frequency TEXT,
  starts_on TEXT NOT NULL,
  ends_on TEXT,
  created_at TEXT NOT NULL
);
CREATE INDEX idx_medicine_spans_medicine ON medicine_spans(medicine_id, starts_on);

CREATE TABLE measurements (
  id TEXT PRIMARY KEY,
  profile_id TEXT NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
  kind TEXT NOT NULL CHECK (kind IN ('weight','blood_pressure','pulse','temperature')),
  value REAL NOT NULL,
  value2 REAL,
  unit TEXT NOT NULL,
  measured_on TEXT NOT NULL,
  note TEXT,
  created_at TEXT NOT NULL
);
CREATE INDEX idx_measurements_profile ON measurements(profile_id, kind, measured_on);

CREATE INDEX idx_timeline_events_profile ON timeline_events(profile_id, starts_at);
`
  },
  {
    version: 13,
    name: 'stage 6: documents library',
    // Documents are kept apart from source_files (lab reports): the same file may be both a lab report and a
    // document. Kind is checked in services/documents.ts, not here, so the list of kinds can grow without a
    // migration. document_pages holds the text read for search (one row per page); deleting a document removes
    // its pages and links. document_links points at any timeline item; links to an item are removed with it.
    sql: `
CREATE TABLE documents (
  id TEXT PRIMARY KEY,
  profile_id TEXT NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
  kind TEXT NOT NULL,
  title TEXT NOT NULL,
  dated_on TEXT NOT NULL,
  author TEXT,
  note TEXT,
  sha256 TEXT NOT NULL,
  stored_path TEXT NOT NULL,
  mime TEXT NOT NULL,
  original_name TEXT NOT NULL,
  size_bytes INTEGER NOT NULL,
  page_count INTEGER,
  text_state TEXT NOT NULL CHECK (text_state IN ('reading','read','no_text','failed')),
  failed_pages TEXT,
  added_at TEXT NOT NULL,
  UNIQUE (profile_id, sha256)
);
CREATE INDEX idx_documents_profile ON documents(profile_id, dated_on);

CREATE TABLE document_pages (
  document_id TEXT NOT NULL REFERENCES documents(id) ON DELETE CASCADE,
  page INTEGER NOT NULL,
  source TEXT NOT NULL CHECK (source IN ('text','ocr')),
  text TEXT NOT NULL,
  PRIMARY KEY (document_id, page)
);

CREATE TABLE document_links (
  document_id TEXT NOT NULL REFERENCES documents(id) ON DELETE CASCADE,
  target_type TEXT NOT NULL CHECK (target_type IN ('report','medicine','measurement','event')),
  target_id TEXT NOT NULL,
  created_at TEXT NOT NULL,
  PRIMARY KEY (document_id, target_type, target_id)
);
CREATE INDEX idx_document_links_target ON document_links(target_type, target_id);
`
  },
  {
    version: 14,
    name: 'stage 6: retest reminders with rules',
    // Stage 6 part 6. One reminder per test per profile: either every N months (counted from the newest confirmed
    // result, worked out when read) or on one date (due_on). since_day: a dated reminder is done once a confirmed
    // result was collected after it (the later of the newest result known and the day it was set). set_on: the day
    // it was saved (a repeating reminder on a test with no result counts from it). The Stage 0 table (dated only,
    // done_at) is rebuilt: open rows keep their date, the earliest per test wins, done rows go.
    sql: `
CREATE TABLE retest_reminders_v14 (
  id TEXT PRIMARY KEY,
  profile_id TEXT NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
  test_id TEXT NOT NULL REFERENCES tests(id),
  every_months INTEGER CHECK (every_months BETWEEN 1 AND 60),
  due_on TEXT,
  since_day TEXT NOT NULL,
  set_on TEXT NOT NULL,
  note TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  CHECK ((every_months IS NULL) <> (due_on IS NULL)),
  UNIQUE (profile_id, test_id)
);
INSERT OR IGNORE INTO retest_reminders_v14 (id, profile_id, test_id, every_months, due_on, since_day, set_on, note, created_at, updated_at)
SELECT m.id, m.profile_id, m.test_id, NULL, m.due_date,
  MAX(substr(m.created_at, 1, 10), COALESCE((SELECT MAX(substr(p.collected_at, 1, 10)) FROM results r JOIN reports p ON p.id = r.report_id
    WHERE r.profile_id = m.profile_id AND r.test_id = m.test_id AND r.status = 'confirmed' AND p.status = 'confirmed'), '')),
  substr(m.created_at, 1, 10), m.note, m.created_at, m.created_at
FROM retest_reminders m WHERE m.done_at IS NULL ORDER BY m.due_date, m.created_at;
DROP TABLE retest_reminders;
ALTER TABLE retest_reminders_v14 RENAME TO retest_reminders;
`
  }
]

export const LATEST_SCHEMA_VERSION = MIGRATIONS[MIGRATIONS.length - 1].version

export function currentSchemaVersion(db: DatabaseSync): number {
  const row = db.prepare('SELECT MAX(version) AS v FROM schema_version').get() as { v: number | null } | undefined
  return row?.v ?? 0
}

/** Applies every migration newer than the stored version (up to `upTo`, for tests that build an older database),
 *  each in its own transaction. Safe to call repeatedly. */
export function migrate(db: DatabaseSync, upTo = Number.POSITIVE_INFINITY): number {
  db.exec('CREATE TABLE IF NOT EXISTS schema_version (version INTEGER PRIMARY KEY, name TEXT NOT NULL, applied_at TEXT NOT NULL)')
  const from = currentSchemaVersion(db)
  for (const m of MIGRATIONS) {
    if (m.version <= from || m.version > upTo) continue
    db.exec('BEGIN')
    try {
      db.exec(m.sql)
      db.prepare('INSERT INTO schema_version (version, name, applied_at) VALUES (?, ?, ?)').run(m.version, m.name, new Date().toISOString())
      db.exec('COMMIT')
    } catch (err) {
      db.exec('ROLLBACK')
      throw err
    }
  }
  return currentSchemaVersion(db)
}

/** The data folder holds a database from a newer HealthLine than this one. */
export class NewerDataError extends Error {
  constructor() {
    super('This data was saved by a newer HealthLine. Update HealthLine to open it.')
    this.name = 'NewerDataError'
  }
}

/** Opens <dataDir>/healthline.db (creating dataDir and dataDir/files), WAL mode, foreign keys on, migrated. */
export function openDatabase(dataDir: string): DatabaseSync {
  mkdirSync(join(dataDir, 'files'), { recursive: true })
  const db = new DatabaseSync(join(dataDir, DB_FILE))
  // Data saved by a newer HealthLine (e.g. the portable exe on newer data) is refused before anything is written.
  const hasVersions = db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'schema_version'").get()
  if (hasVersions && currentSchemaVersion(db) > LATEST_SCHEMA_VERSION) {
    db.close()
    throw new NewerDataError()
  }
  db.exec('PRAGMA journal_mode = WAL')
  db.exec('PRAGMA foreign_keys = ON')
  db.exec('PRAGMA busy_timeout = 5000')
  migrate(db)
  return db
}
