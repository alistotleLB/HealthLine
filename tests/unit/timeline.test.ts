// Stage 6 Timeline: day helpers, measurement checks, the view and every change's checks.
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { addDays, daysBetween, fmtDayRange, isDay, monthEnd } from '../../src/core/days'
import { checkMeasurement, measurementText } from '../../src/core/measurements'
import { CATALOGUE } from '../../src/main/db/catalogue'
import { ensureDemoProfile } from '../../src/main/db/demo'
import { Store } from '../../src/main/db/store'
import {
  addEvent,
  addMeasurement,
  addMedicine,
  buildTimeline,
  changeDose,
  removeLastSpan,
  removeMedicine,
  stopMedicine,
  updateEvent,
  updateMeasurement,
  updateSpan
} from '../../src/main/services/timeline'

const root = join(process.cwd(), '.test-data')
let store: Store
let dir: string
let pid: string

beforeEach(() => {
  process.env.HEALTHLINE_TODAY = '2026-12-12'
  mkdirSync(root, { recursive: true })
  dir = mkdtempSync(join(root, 'timeline-'))
  store = Store.open(dir)
  store.seedCatalogue(CATALOGUE)
  pid = store.createProfile({ name: 'Rami Haddad', dateOfBirth: '1984-03-12', sex: 'male' }).id
})

afterEach(() => {
  store.close()
  rmSync(dir, { recursive: true, force: true })
  delete process.env.HEALTHLINE_TODAY
})

describe('days', () => {
  it('knows real days and does calendar arithmetic', () => {
    expect(isDay('2026-02-29')).toBe(false)
    expect(isDay('2024-02-29')).toBe(true)
    expect(isDay('2026-1-04')).toBe(false)
    expect(addDays('2026-03-01', -1)).toBe('2026-02-28')
    expect(monthEnd('2024-02-10')).toBe('2024-02-29')
    expect(daysBetween('2025-12-31', '2026-01-01')).toBe(1)
  })
  it('writes ranges the short way', () => {
    expect(fmtDayRange('2026-01-04', '2026-01-09')).toBe('4–9 Jan 2026')
    expect(fmtDayRange('2025-12-28', '2026-01-03')).toBe('28 Dec 2025 – 3 Jan 2026')
    expect(fmtDayRange('2026-01-04', null)).toBe('since 4 Jan 2026')
  })
})

describe('measurement checks', () => {
  it('accepts decimal commas and keeps one fixed unit', () => {
    expect(checkMeasurement('weight', '82,4', null)).toEqual({ ok: true, value: 82.4, value2: null })
    expect(measurementText({ kind: 'weight', value: 82.4, value2: null })).toBe('82.4 kg')
    expect(measurementText({ kind: 'blood_pressure', value: 128, value2: 84 })).toBe('128/84 mmHg')
  })
  it('catches typing slips and says which field', () => {
    expect(checkMeasurement('weight', '824', null)).toMatchObject({ ok: false, field: 'value' })
    expect(checkMeasurement('weight', '', null)).toMatchObject({ ok: false, message: 'Type the weight.' })
    expect(checkMeasurement('weight', '<80', null)).toMatchObject({ ok: false })
    expect(checkMeasurement('pulse', '72.5', null)).toMatchObject({ ok: false, message: 'Type the pulse as a whole number.' })
    expect(checkMeasurement('blood_pressure', '84', '128')).toMatchObject({ ok: false, field: 'value2' })
    expect(checkMeasurement('blood_pressure', '128', '')).toMatchObject({ ok: false, field: 'value2' })
  })
})

describe('timeline view', () => {
  it('is empty with no range for a new profile', () => {
    const v = buildTimeline(store, pid)
    expect(v.entries).toEqual([])
    expect(v.range).toBeNull()
  })

  it('lists starts, dose changes and stops, newest first, and spans the axis to the month ends', () => {
    let v = addMedicine(store, pid, { kind: 'medicine', name: ' Atorvastatin ', dose: '10 mg', frequency: 'daily', startsOn: '2025-02-03', endsOn: null, note: null })
    const med = v.medicines[0]
    expect(med.name).toBe('Atorvastatin')
    v = changeDose(store, med.id, { dose: '20 mg', frequency: 'daily', on: '2026-02-03' })
    expect(v.medicines[0].spans.map((s) => [s.dose, s.startsOn, s.endsOn])).toEqual([
      ['10 mg', '2025-02-03', '2026-02-02'],
      ['20 mg', '2026-02-03', null]
    ])
    expect(v.medicines[0].current).toBe(true)
    v = stopMedicine(store, med.id, '2026-06-30')
    expect(v.medicines[0].current).toBe(false)
    expect(v.entries.map((e) => [e.date, e.detail])).toEqual([
      ['2026-06-30', 'Stopped (last day taken): was 20 mg daily, taken since 3 Feb 2025'],
      ['2026-02-03', 'Dose changed: 10 mg daily → 20 mg daily'],
      ['2025-02-03', 'Started: 10 mg daily']
    ])
    expect(v.range).toEqual({ from: '2025-02-01', to: '2026-12-31' })
  })

  it('refuses impossible medicine changes with plain words', () => {
    const v = addMedicine(store, pid, { kind: 'supplement', name: 'Vitamin D3', dose: '1000 IU', frequency: 'daily', startsOn: '2025-11-27', endsOn: null, note: null })
    const id = v.medicines[0].id
    expect(() => changeDose(store, id, { dose: '2000 IU', frequency: 'daily', on: '2025-11-27' })).toThrow(/after the current dose started/)
    expect(() => changeDose(store, id, { dose: '1000 IU', frequency: 'daily', on: '2026-01-01' })).toThrow(/already recorded/)
    expect(() => changeDose(store, id, { dose: '2000 IU', frequency: 'daily', on: '2027-01-01' })).toThrow(/future/)
    expect(() => stopMedicine(store, id, '2025-11-01')).toThrow(/before the current dose started/)
    expect(() => removeLastSpan(store, id)).toThrow(/only one dose/)
    expect(() => addMedicine(store, pid, { kind: 'medicine', name: 'X', dose: '', frequency: null, startsOn: '2025-01-01', endsOn: null, note: null })).toThrow('Type the dose.')
    expect(() => addMedicine(store, pid, { kind: 'medicine', name: 'X', dose: '5 mg', frequency: null, startsOn: '2025-02-01', endsOn: '2025-01-01', note: null })).toThrow(/before the start/)
    expect(() => addMedicine(store, pid, { kind: 'medicine', name: 'X', dose: '5 mg', frequency: null, startsOn: '2025-02-30', endsOn: null, note: null })).toThrow('Choose the start date.')
  })

  it('corrects a span only when it keeps clear of its neighbours, and undoes the last change', () => {
    let v = addMedicine(store, pid, { kind: 'medicine', name: 'Atorvastatin', dose: '10 mg', frequency: 'daily', startsOn: '2025-02-03', endsOn: null, note: null })
    const id = v.medicines[0].id
    v = changeDose(store, id, { dose: '20 mg', frequency: 'daily', on: '2026-02-03' })
    const [first, second] = v.medicines[0].spans
    expect(() => updateSpan(store, first.id, { dose: '10 mg', frequency: 'daily', startsOn: '2025-02-03', endsOn: '2026-02-03' })).toThrow(/before the next one starts/)
    expect(() => updateSpan(store, first.id, { dose: '10 mg', frequency: 'daily', startsOn: '2025-02-03', endsOn: null })).toThrow(/needs an end date/)
    expect(() => updateSpan(store, second.id, { dose: '20 mg', frequency: 'daily', startsOn: '2026-02-02', endsOn: null })).toThrow(/after the one before it ended/)
    v = updateSpan(store, first.id, { dose: '10 mg', frequency: 'at night', startsOn: '2025-02-01', endsOn: '2026-02-02' })
    expect(v.medicines[0].spans[0]).toMatchObject({ frequency: 'at night', startsOn: '2025-02-01' })
    v = removeLastSpan(store, id)
    expect(v.medicines[0].spans).toHaveLength(1)
    expect(v.medicines[0].spans[0].endsOn).toBeNull()
    v = removeMedicine(store, id)
    expect(v.medicines).toEqual([])
    expect(() => removeMedicine(store, id)).toThrow(/no longer on your timeline/)
  })

  it('treats a gap between doses as a stop and a restart, and keeps the gap when the restart is undone', () => {
    let v = addMedicine(store, pid, { kind: 'medicine', name: 'Atorvastatin', dose: '10 mg', frequency: 'daily', startsOn: '2025-01-01', endsOn: null, note: null })
    const id = v.medicines[0].id
    v = changeDose(store, id, { dose: '20 mg', frequency: 'daily', on: '2025-01-10' })
    const first = v.medicines[0].spans[0]
    // Corrected by hand: the first dose really ended on 5 Jan; the 20 mg course started on 10 Jan.
    v = updateSpan(store, first.id, { dose: '10 mg', frequency: 'daily', startsOn: '2025-01-01', endsOn: '2025-01-05' })
    expect(v.entries.map((e) => [e.date, e.detail])).toEqual([
      ['2025-01-10', 'Started again: 20 mg daily'],
      ['2025-01-05', 'Stopped (last day taken): was 10 mg daily, taken since 1 Jan 2025'],
      ['2025-01-01', 'Started: 10 mg daily']
    ])
    v = removeLastSpan(store, id)
    expect(v.medicines[0].spans).toEqual([expect.objectContaining({ dose: '10 mg', endsOn: '2025-01-05' })])
    expect(v.medicines[0].current).toBe(false)
  })

  it('never reads a missing or malformed end date as "still taking"', () => {
    let v = addMedicine(store, pid, { kind: 'medicine', name: 'Omeprazole', dose: '20 mg', frequency: 'daily', startsOn: '2024-09-02', endsOn: '2024-11-30', note: null })
    const span = v.medicines[0].spans[0]
    expect(() => updateSpan(store, span.id, { dose: '20 mg', frequency: 'daily', startsOn: '2024-09-02' })).toThrow('Say whether this dose has ended.')
    expect(() => updateSpan(store, span.id, { dose: '20 mg', frequency: 'daily', startsOn: '2024-09-02', endsOn: 20241130 })).toThrow(/Choose the end date/)
    v = buildTimeline(store, pid)
    expect(v.medicines[0].spans[0].endsOn).toBe('2024-11-30')
  })

  it('stores measurements in their fixed unit and refuses slips', () => {
    let v = addMeasurement(store, pid, { kind: 'blood_pressure', value: '128', value2: '84', measuredOn: '2026-11-18', note: null })
    expect(v.measurements[0]).toMatchObject({ value: 128, value2: 84, unit: 'mmHg' })
    expect(v.entries[0]).toMatchObject({ kind: 'measurement', title: 'Blood pressure', detail: '128/84 mmHg' })
    expect(() => addMeasurement(store, pid, { kind: 'weight', value: '8240', value2: null, measuredOn: '2026-11-18', note: null })).toThrow(/outside 2 to 400 kg/)
    expect(() => addMeasurement(store, pid, { kind: 'height', value: '180', value2: null, measuredOn: '2026-11-18', note: null })).toThrow('Choose what you measured.')
    v = updateMeasurement(store, v.measurements[0].id, { kind: 'blood_pressure', value: '126', value2: '82', measuredOn: '2026-11-18', note: 'Morning' })
    expect(v.entries[0].detail).toBe('126/82 mmHg · Morning')
  })

  it('keeps notes without an end and shows illness spans', () => {
    let v = addEvent(store, pid, { kind: 'illness', title: 'Flu', startsOn: '2026-01-04', endsOn: '2026-01-09', details: null })
    expect(v.entries[0]).toMatchObject({ kind: 'illness', detail: '4–9 Jan 2026' })
    v = addEvent(store, pid, { kind: 'note', title: 'Dr Saliba', startsOn: '2026-12-08', endsOn: '2026-12-10', details: 'Recheck lipids in 3 months.' })
    const note = v.events.find((e) => e.kind === 'note')!
    expect(note.endsOn).toBeNull()
    expect(() => addEvent(store, pid, { kind: 'note', title: 'Dr Saliba', startsOn: '2026-12-08', endsOn: null, details: '' })).toThrow('Type the note.')
    v = addEvent(store, pid, { kind: 'symptom', title: 'Tiredness', startsOn: '2026-11-12', endsOn: null, details: null })
    expect(v.entries.find((e) => e.title === 'Tiredness')!.detail).toBe('Ongoing')
    v = updateEvent(store, note.id, { kind: 'note', title: 'Dr N. Saliba', startsOn: '2026-12-08', endsOn: null, details: 'Recheck lipids.' })
    expect(v.events.find((e) => e.id === note.id)!.title).toBe('Dr N. Saliba')
  })

  it('gives the demo profile its invented timeline once, with report counts from confirmed results', () => {
    const demo = ensureDemoProfile(store)
    const v = buildTimeline(store, demo.id)
    const again = buildTimeline(store, demo.id)
    expect(again.entries).toHaveLength(v.entries.length)
    expect(v.reports).toHaveLength(5)
    const newest = v.reports[v.reports.length - 1]
    expect(newest).toMatchObject({ date: '2026-11-28', results: 11 })
    expect(newest.high + newest.low).toBeGreaterThan(0)
    expect(v.entries.find((e) => e.key === `report:${newest.reportId}`)!.alarm).toMatch(/high|low/)
    expect(v.medicines.map((m) => m.name)).toEqual(['Omeprazole', 'Vitamin D3'])
    expect(v.range).toEqual({ from: '2024-03-01', to: '2026-12-31' })
    // Newest first, same-day order: report before measurement.
    const sameDay = v.entries.filter((e) => e.date === '2026-11-28').map((e) => e.kind)
    expect(sameDay).toEqual(['lab_report', 'measurement'])
  })
})
