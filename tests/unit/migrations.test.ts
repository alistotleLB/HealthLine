import { mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { afterEach, describe, expect, it } from 'vitest'
import { DB_FILE, LATEST_SCHEMA_VERSION, migrate } from '../../src/main/db/database'
import { Store } from '../../src/main/db/store'

// Stage 2 migrations 3-7 apply in order on a fresh database and on a Stage 1 database (version 2) with data in it.
const root = join(process.cwd(), '.test-data')
const dirs: string[] = []
afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true })
})

function tempDir(): string {
  mkdirSync(root, { recursive: true })
  const d = mkdtempSync(join(root, 'migrations-'))
  dirs.push(d)
  return d
}

const STAGE2_TABLES = ['report_pages', 'result_readings', 'duplicate_answers', 'import_batches', 'import_batch_files', 'report_unread_lines']

function tables(db: DatabaseSync): string[] {
  return (db.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all() as { name: string }[]).map((r) => r.name)
}

describe('stage 2 migrations', () => {
  it('a fresh database ends at the latest version with versions 1..latest in order', () => {
    const db = new DatabaseSync(':memory:')
    expect(migrate(db)).toBe(LATEST_SCHEMA_VERSION)
    expect(LATEST_SCHEMA_VERSION).toBe(14)
    const versions = (db.prepare('SELECT version FROM schema_version ORDER BY version').all() as { version: number }[]).map((r) => r.version)
    expect(versions).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14])
    expect(tables(db)).toEqual(expect.arrayContaining(STAGE2_TABLES))
    db.close()
  })

  it('a Stage 1 database with a confirmed report upgrades and keeps its data', () => {
    const dir = tempDir()
    const db = new DatabaseSync(join(dir, DB_FILE))
    db.exec('PRAGMA foreign_keys = ON')
    expect(migrate(db, 2)).toBe(2)
    expect(tables(db)).not.toContain('report_pages')
    const now = '2025-05-04T10:00:00'
    db.prepare("INSERT INTO profiles (id, name, date_of_birth, sex, is_demo, created_at) VALUES ('p1', 'Test A.', '1990-01-01', 'female', 0, ?)").run(now)
    db.prepare(
      "INSERT INTO reports (id, profile_id, lab_name, collected_at, status, source_kind, created_at) VALUES ('r1', 'p1', 'Invented Lab', '2025-05-04T08:00', 'confirmed', 'pdf', ?)"
    ).run(now)
    db.close()

    const store = Store.open(dir)
    try {
      expect(store.schemaVersion()).toBe(LATEST_SCHEMA_VERSION)
      expect(store.getProfile('p1')?.name).toBe('Test A.')
      expect(tables(store.db)).toEqual(expect.arrayContaining(STAGE2_TABLES))
      const cols = (store.db.prepare('PRAGMA table_info(reports)').all() as { name: string }[]).map((c) => c.name)
      expect(cols).toEqual(expect.arrayContaining(['ai_check_state', 'ai_check_message', 'ai_check_at']))
      const r = store.db.prepare("SELECT ai_check_state FROM reports WHERE id = 'r1'").get() as { ai_check_state: string | null }
      expect(r.ai_check_state).toBeNull()
      expect(store.getAiCheck('r1')).toBeNull()
    } finally {
      store.close()
    }
  })
})
