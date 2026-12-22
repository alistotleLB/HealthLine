import { mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { createAiService } from '../../src/main/ai'
import { StandInProvider } from '../../src/main/ai/providers'
import { CATALOGUE } from '../../src/main/db/catalogue'
import { ensureDemoProfile } from '../support/demo'
import { Store } from '../../src/main/db/store'
import { requireActiveReport, requireProfile, requireReportOf } from '../../src/main/profile-check'
import { buildCompare } from '../../src/main/services/sheets'

const root = join(process.cwd(), '.test-data')
let store: Store
let dir: string

beforeEach(() => {
  mkdirSync(root, { recursive: true })
  dir = mkdtempSync(join(root, 'profile-check-'))
  store = Store.open(dir)
  store.seedCatalogue(CATALOGUE)
})

afterEach(() => {
  store.close()
  rmSync(dir, { recursive: true, force: true })
})

const other = () => store.createProfile({ name: 'Other', dateOfBirth: '1990-01-01', sex: 'female' })

describe('profile checks in main', () => {
  it('requireProfile accepts an existing profile and refuses anything else', () => {
    const p = ensureDemoProfile(store)
    expect(requireProfile(store, p.id)).toBe(p.id)
    expect(() => requireProfile(store, 'no-such-profile')).toThrow('That profile does not exist.')
    expect(() => requireProfile(store, '')).toThrow('Profile id must be text.')
    expect(() => requireProfile(store, 42)).toThrow('Profile id must be text.')
    expect(() => requireProfile(store, 'x'.repeat(201))).toThrow('Profile id must be text.')
  })

  it("requireReportOf refuses another profile's report", () => {
    const p = ensureDemoProfile(store)
    const o = other()
    const reportId = store.listReports(p.id, 'confirmed')[0].id
    expect(requireReportOf(store, p.id, reportId)).toBe(reportId)
    expect(() => requireReportOf(store, o.id, reportId)).toThrow('That report belongs to another profile.')
    expect(() => requireReportOf(store, p.id, null)).toThrow('Report id must be text.')
  })

  it("Review is refused for a report of a person who is not the one shown, by name, and allowed after switching", () => {
    const p = ensureDemoProfile(store)
    const o = other()
    const reportId = store.listReports(p.id, 'confirmed')[0].id
    store.setActiveProfile(o.id)
    expect(() => requireActiveReport(store, reportId)).toThrow(`This report is ${p.name}'s. Switch to that profile to open it.`)
    store.setActiveProfile(p.id)
    expect(requireActiveReport(store, reportId)).toBe(reportId)
    // A report that is gone is left to the service, which says so in its own words.
    expect(requireActiveReport(store, 'gone')).toBe('gone')
    expect(() => requireActiveReport(store, 7)).toThrow('Report id must be text.')
  })

  it("Compare refuses another profile's report instead of quietly showing its own", () => {
    const p = ensureDemoProfile(store)
    const o = other()
    const [b, a] = store.listReports(p.id, 'confirmed')
    expect(buildCompare(store, p.id, a.id, b.id)).not.toBeNull()
    expect(() => buildCompare(store, o.id, a.id, b.id)).toThrow('That report belongs to another profile.')
  })

  it("a report summary is refused for another profile's report, and its saved summary is not returned", async () => {
    const p = ensureDemoProfile(store)
    const o = other()
    const reportId = store.listReports(p.id, 'confirmed')[0].id
    const ai = createAiService(store, { provider: new StandInProvider() })
    expect((await ai.summarize(p.id, reportId)).kind).toBe('ok')
    const res = await ai.summarize(o.id, reportId)
    expect(res.kind).toBe('failed')
    expect(await ai.latestSummary(o.id, reportId)).toBeNull()
    expect(await ai.latestSummary(p.id, reportId)).not.toBeNull()
  })
})
