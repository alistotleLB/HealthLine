// Report details read by the AI rows reading (collection date, report date, lab name) and how HealthLine settles
// them against the OCR reading's: HealthLine's own date parser decides; an ambiguous date never becomes a clear one;
// readers that disagree always ask.
import { describe, expect, it } from 'vitest'
import { NO_DETAILS, parseDetailsJson, parseRowsJson } from '../../src/main/ai/vision-rows'
import { aiPrintedDate, ambiguousDatesOn, mergeDate, mergeLabName } from '../../src/main/services/airead'
import { resolveDate } from '../../src/main/services/import'
import type { PrintedDate } from '../../src/main/extract/types'
import type { LabLayout } from '../../src/main/db/store'

const ctx = { previousDates: [] as string[], birthDates: ['1984-03-12'], today: '2026-12-12', ambiguousOnPage: [] as PrintedDate[] }
const row = { section: null, label: 'Glucose', label_alt: null, value: '98', unit: 'mg/dL', reference: null, flag: null, column: 'current', previous_date: null, row_box: [1, 1, 50, 10], value_box: [20, 1, 30, 10] }

describe('details in the model answer', () => {
  it('is checked strictly; a missing details object reads as none', () => {
    const d = { lab_name: ' Labo  Les Glycines ', collected: '14 novembre 2026, 08:10', reported: null }
    expect(parseDetailsJson({ rows: [], details: d })).toEqual({ labName: 'Labo Les Glycines', collected: '14 novembre 2026, 08:10', reported: null })
    expect(parseDetailsJson({ rows: [] })).toEqual(NO_DETAILS)
    expect(parseDetailsJson({ rows: [], details: { ...d, extra: 1 } })).toBeNull()
    expect(parseDetailsJson({ rows: [], details: { ...d, collected: 5 } })).toBeNull()
    expect(parseDetailsJson({ rows: [], details: null })).toBeNull()
    expect(parseRowsJson({ rows: [row], details: d }, 100, 100)).toHaveLength(1)
  })
})

describe('the model\'s printed date, parsed by HealthLine', () => {
  it('reads the formats OCR missed (h11, h12 style)', () => {
    expect(aiPrintedDate('14 novembre 2026, 08:10', ctx)?.iso).toBe('2026-11-14T08:10')
    expect(aiPrintedDate('Nov 20, 2026 09:12', ctx)?.iso).toBe('2026-11-20T09:12')
  })
  it('keeps an ambiguous date ambiguous', () => {
    const d = aiPrintedDate('03/09/2025 08:25', ctx)!
    expect(d.iso).toBeNull()
    expect(d.candidates.map((c) => c.slice(0, 10))).toEqual(['2025-09-03', '2025-03-09'])
  })
  it('never makes a clear date out of one the page prints ambiguously', () => {
    const page = ambiguousDatesOn([{ page: 1, source: 'ocr', width: 100, height: 100, items: [{ str: 'Collected 03/09/2025', x0: 0, x1: 10, top: 0, bottom: 1, h: 1, arabic: false }] }])
    const d = aiPrintedDate('3 September 2025', { ...ctx, ambiguousOnPage: page })!
    expect(d.iso).toBeNull()
    expect(d.printed).toBe('03/09/2025')
  })
  it('refuses a birth date, a future date, an earlier-results date and text that is not a date', () => {
    expect(aiPrintedDate('12/03/1984', ctx)).toBeNull()
    expect(aiPrintedDate('12 Mar 1984', ctx)).toBeNull()
    expect(aiPrintedDate('14 Jan 2027', ctx)).toBeNull()
    expect(aiPrintedDate('2026-06-03', { ...ctx, previousDates: ['03/06/2026'] })).toBeNull()
    expect(aiPrintedDate('see page 2', ctx)).toBeNull()
    expect(aiPrintedDate(null, ctx)).toBeNull()
  })
})

describe('settling a date between the OCR reading and the model', () => {
  const clear = (iso: string, printed = iso): PrintedDate => ({ printed, iso, candidates: [] })
  const amb: PrintedDate = { printed: '03/09/2025', iso: null, candidates: ['2025-09-03', '2025-03-09'] }

  it('uses whichever reader found one', () => {
    expect(mergeDate(null, clear('2026-11-20'))?.iso).toBe('2026-11-20')
    expect(mergeDate(clear('2026-11-20'), null)?.iso).toBe('2026-11-20')
    expect(mergeDate(null, null)).toBeNull()
  })
  it('keeps the OCR reading when they agree, so an ambiguous date stays ambiguous', () => {
    expect(mergeDate(amb, clear('2025-09-03', '3 Sep 2025'))).toBe(amb)
    const o = clear('2025-02-14T08:10', '14/02/2025 08:10')
    expect(mergeDate(o, clear('2025-02-14', '14/02/2025'))).toBe(o)
  })
  it('turns a disagreement into a question naming each reading, never settled by the lab\'s remembered format', () => {
    const d = mergeDate(clear('2025-02-14', '14/02/2025'), clear('2025-02-15', '15/02/2025'))!
    expect(d.iso).toBeNull()
    expect(d.disputed?.map((r) => r.printed)).toEqual(['14/02/2025', '15/02/2025'])
    const layout = { dateFormat: 'dmy' } as LabLayout
    const r = resolveDate(d, 'collectedAt', layout)
    expect(r.iso).toBeNull()
    expect(r.question?.options).toEqual([
      { iso: '2025-02-14', label: expect.any(String), printed: '14/02/2025' },
      { iso: '2025-02-15', label: expect.any(String), printed: '15/02/2025' }
    ])
    // An ordinary ambiguous date is still settled by the remembered format, and its options carry no reading.
    expect(resolveDate(amb, 'collectedAt', layout).iso).toBe('2025-09-03')
    expect(resolveDate(amb, 'collectedAt', null).question?.options.every((o) => o.printed === undefined)).toBe(true)
  })
  it('keeps exact printed-PDF details', () => {
    const o = clear('2025-02-14', '14/02/2025')
    expect(mergeDate(o, clear('2025-02-15'), true)).toBe(o)
  })
})

describe('lab name', () => {
  it('prefers the model\'s copy of the heading over garbled OCR, when it is sensible', () => {
    expect(mergeLabName("LaBoRAtoIRe D'AnaLYses MédICaLes", "Laboratoire d'Analyses Médicales Bayt Zeitoun")).toBe("Laboratoire d'Analyses Médicales Bayt Zeitoun")
    expect(mergeLabName(null, 'Northgate Example Clinical Laboratory')).toBe('Northgate Example Clinical Laboratory')
    expect(mergeLabName('Qadisha Ridge Laboratories', null)).toBe('Qadisha Ridge Laboratories')
    expect(mergeLabName('Qadisha Ridge Laboratories', 'Qa?isha')).toBe('Qadisha Ridge Laboratories')
    expect(mergeLabName('Qadisha Ridge Laboratories', '12')).toBe('Qadisha Ridge Laboratories')
    expect(mergeLabName('Qadisha Ridge Laboratories', 'Qadisha Lab', true)).toBe('Qadisha Ridge Laboratories')
  })
})

describe('blanking keeps a report-date column beside the patient visible', () => {
  const it2 = (str: string, x0: number, top: number) => ({ str, x0, x1: x0 + str.length * 9, top, bottom: top + 18, h: 16, arabic: false, conf: 0.9 })
  const page = {
    page: 1,
    source: 'ocr' as const,
    width: 1600,
    height: 400,
    items: [
      it2('CLIENT', 90, 200), it2('Rami', 160, 200), it2('Haddad', 210, 200), it2('OBTAINED', 1090, 200), it2('Nov', 1180, 200), it2('20,', 1215, 200), it2('2026', 1245, 200), it2('09:12', 1295, 200),
      it2('DOB', 90, 240), it2('Mar', 130, 240), it2('12,', 165, 240), it2('1984', 195, 240), it2('FINALISED', 1090, 240), it2('Nov', 1185, 240), it2('20,', 1220, 240), it2('2026', 1250, 240)
    ]
  }
  const covered = (boxes: { x0: number; x1: number; y0: number; y1: number }[], x: number, y: number) => boxes.some((b) => x > b.x0 && x < b.x1 && y > b.y0 && y < b.y1)
  it('paints the name and birth date, not the collection and report dates', async () => {
    const { redactionBoxes } = await import('../../src/main/ai/vision')
    const boxes = redactionBoxes(page, { names: ['Rami Haddad'], birthDates: ['1984-03-12'] })
    expect(covered(boxes, 220, 209)).toBe(true) // Haddad
    expect(covered(boxes, 200, 249)).toBe(true) // 1984
    expect(covered(boxes, 1260, 209)).toBe(false) // 2026 collected
    expect(covered(boxes, 1260, 249)).toBe(false) // 2026 reported
    // Without the birth date, a date cannot be told from it: the whole lines stay painted.
    const blind = redactionBoxes(page, { names: ['Rami Haddad'], birthDates: [] })
    expect(covered(blind, 1260, 209)).toBe(true)
  })
})
