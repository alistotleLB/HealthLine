import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { ExtractError, extractPdf } from '../../src/main/extract'
import { layoutReport, pdfBytes, type FixtureLayout, type FixtureReport } from '../../src/renderer/src/dev/fixturePdf'
import { CATALOGUE } from '../../src/main/db/catalogue'

const load = (p: string) => new Uint8Array(readFileSync(join(__dirname, '..', '..', 'samples', p)))
const read = (p: string) => extractPdf(load(p), { catalogue: CATALOGUE })

describe('extractPdf', () => {
  it('reads the English mg/dL report (t01)', async () => {
    const r = await read('tune/t01-qadisha-en-text.pdf')
    expect(r).toMatchObject({ kind: 'text-pdf', language: 'en', pageCount: 1, labName: 'Qadisha Ridge Laboratories', accession: 'QR-25-00731', amended: false })
    expect(r.patient).toMatchObject({ name: 'Rami Haddad', sex: 'male' })
    expect(r.collected).toEqual({ printed: '14/02/2025 08:10', iso: '2025-02-14T08:10', candidates: [] })
    expect(r.rows).toHaveLength(13)
    const glucose = r.rows[0]
    expect(glucose).toMatchObject({ reportedName: 'Glucose (fasting)', reportedText: '98', value: 98, unit: 'mg/dL', refLow: 70, refHigh: 100, testId: 'glucose-fasting', current: true, issues: [] })
    const chol = r.rows.find((x) => x.reportedName === 'Total cholesterol')!
    expect(chol).toMatchObject({ refText: '< 200', refLow: null, refHigh: 200, labFlag: 'H' })
    // Boxes are fractions of the page, top-left origin, and the value sits inside its row.
    for (const row of r.rows) {
      const b = row.box!
      const v = row.fieldBoxes.value!
      for (const n of [b.x, b.y, b.w, b.h, v.x, v.y, v.w, v.h]) expect(n).toBeGreaterThanOrEqual(0)
      expect(b.x + b.w).toBeLessThanOrEqual(1)
      expect(v.y).toBeGreaterThanOrEqual(b.y - 0.001)
      expect(v.y + v.h).toBeLessThanOrEqual(b.y + b.h + 0.001)
    }
    expect(glucose.box!.y).toBeLessThan(r.rows[12].box!.y)
    expect(glucose.fieldBoxes.test!.x).toBeLessThan(glucose.fieldBoxes.value!.x)
  })

  it('reads the French SI report (t04) and asks about 04/05/2025', async () => {
    const r = await read('tune/t04-zeitoun-fr-text-si.pdf')
    expect(r.language).toBe('fr')
    expect(r.collected).toEqual({ printed: '04/05/2025 à 07h55', iso: null, candidates: ['2025-05-04T07:55', '2025-04-05T07:55'] })
    const g = r.rows.find((x) => x.reportedName === 'Glycémie à jeun')!
    expect(g).toMatchObject({ reportedText: '5,6', value: 5.6, decimals: 1, unit: 'mmol/L', refText: '3,9 - 5,8', refLow: 3.9, refHigh: 5.8, testId: 'glucose-fasting', issues: [] })
    const wbc = r.rows.find((x) => x.reportedName === 'Leucocytes')!
    expect(wbc).toMatchObject({ reportedText: '7 800', value: 7800, refLow: 4000, refHigh: 10000 })
    const vitD = r.rows.find((x) => x.testId === 'vitamin-d')!
    expect(vitD).toMatchObject({ value: 48.5, labFlag: '↓', unit: 'nmol/L' })
  })

  it('keeps Previous-column values apart from current results (t02)', async () => {
    const r = await read('tune/t02-hillside-en-cumulative.pdf')
    const wbc = r.rows.filter((x) => x.reportedName === 'WBC')
    expect(wbc.map((x) => [x.current, x.value])).toEqual([[true, 6800], [false, 7200]])
    expect(wbc[1].issues.map((i) => i.kind)).toEqual(['previous_column'])
    expect(wbc[1].refText).toBeNull()
    const ldl = r.rows.filter((x) => x.reportedName === 'LDL cholesterol')
    expect(ldl.map((x) => [x.current, x.value, x.labFlag])).toEqual([[true, 128, null], [false, 141, 'H']])
    // The table continues on page 2 under the same section.
    expect(r.rows.find((x) => x.reportedName === 'ALT (SGPT)')).toMatchObject({ section: 'Clinical chemistry', box: { page: 2 } })
    // Every current row appears exactly once.
    const current = r.rows.filter((x) => x.current).map((x) => x.reportedName)
    expect(new Set(current).size).toBe(current.length)
  })

  it('reads an Arabic right-to-left page with its Arabic labels (t05)', async () => {
    const r = await read('tune/t05-sindyan-ar-text.pdf')
    expect(r.language).toBe('ar')
    const g = r.rows[0]
    expect(g).toMatchObject({ reportedName: 'Glucose (fasting)', labelAlt: 'السكر الصيامي', value: 101, labFlag: 'H', testId: 'glucose-fasting' })
    expect(r.rows.find((x) => x.reportedName === 'Ketones')).toMatchObject({ qualitative: 'Trace', value: null, labFlag: 'A', refText: 'Negative', testId: 'urine-ketones' })
  })

  it('asks which glucose a bare "Glucose" row is (t09a)', async () => {
    const r = await read('tune/t09a-qadisha-en-sameday-am.pdf')
    const g = r.rows[0]
    expect(g.testId).toBeNull()
    expect(g.candidates.map((c) => c.testId).sort()).toEqual(['glucose-fasting', 'glucose-random'])
    expect(g.issues.map((i) => i.kind)).toContain('unknown_test')
  })

  it('marks amended reports and keeps the lab note (t07b)', async () => {
    const r = await read('tune/t07b-qadisha-en-amended.pdf')
    expect(r.amended).toBe(true)
    expect(r.comments[0]).toMatch(/^AMENDED REPORT\..*transcription error\)\.$/)
  })

  it('gives the same layout key to reports from the same lab layout', async () => {
    const a = await read('tune/t01-qadisha-en-text.pdf')
    const b = await read('tune/t07a-qadisha-en-original.pdf')
    const c = await read('tune/t04-zeitoun-fr-text-si.pdf')
    expect(a.layoutKey).toBe(b.layoutKey)
    expect(a.layoutKey).not.toBe(c.layoutKey)
  })

  it('reads a bounded value and an urgent comment on unseen layouts (holdout)', async () => {
    const h01 = await read('holdout/h01-corniche-en-text-si.pdf')
    expect(h01.rows[0]).toMatchObject({ reportedText: '<0.01', value: 0.01, comparator: '<', decimals: 2 })
    const h06 = await read('holdout/h06-pins-fr-text-critical.pdf')
    expect(h06.comments.some((c) => c.startsWith('VALEUR CRITIQUE'))).toBe(true)
  })

  it('refuses scans and mixed PDFs as unsupported until Stage 2', async () => {
    await expect(read('tune/t03-qadisha-en-scan-si.pdf')).rejects.toMatchObject({ kind: 'unsupported' })
    await expect(read('tune/t11-qadisha-en-mixed.pdf')).rejects.toBeInstanceOf(ExtractError)
    await expect(read('tune/t11-qadisha-en-mixed.pdf')).rejects.toMatchObject({ kind: 'unsupported' })
  })

  it('fails plainly on damaged files', async () => {
    const junk = new TextEncoder().encode('this is not a pdf at all')
    await expect(extractPdf(junk, { catalogue: CATALOGUE })).rejects.toMatchObject({ kind: 'failed' })
    const truncated = load('tune/t01-qadisha-en-text.pdf').slice(0, 400)
    await expect(extractPdf(truncated, { catalogue: CATALOGUE })).rejects.toBeInstanceOf(ExtractError)
  })

  it('does not modify the caller bytes', async () => {
    const bytes = load('tune/t01-qadisha-en-text.pdf')
    const copy = bytes.slice()
    await extractPdf(bytes, { catalogue: CATALOGUE })
    expect(bytes.byteLength).toBe(copy.byteLength)
    expect(Buffer.from(bytes).equals(Buffer.from(copy))).toBe(true)
  })
})

describe('extractPdf: fasting note and neighbouring rows', () => {
  const report = (dateLine: string, rows: FixtureReport['rows']) =>
    layoutReport({
      lab: 'Invented Test Laboratory',
      address: 'Invented address',
      patientLine: 'Patient: Test Person',
      dateLine,
      heading: ['Test', 'Result', 'Unit', 'Reference', 'Flag'],
      rows
    })
  const glucose = [
    { name: 'Glucose', value: '92', unit: 'mg/dL', ref: '70 - 140', flag: '' },
    { name: 'Creatinine', value: '0.9', unit: 'mg/dL', ref: '0.7 - 1.3', flag: '' }
  ]
  const run = (pages: FixtureLayout['pages']) => extractPdf(new Uint8Array(pdfBytes(pages)), { catalogue: CATALOGUE })

  it('"Fasting state: No" is not a fasting report; a vague note decides nothing', async () => {
    const no = await run(report('Collected: 14/02/2025   Fasting state: No', glucose).pages)
    const g = no.rows.find((r) => r.reportedName === 'Glucose')!
    expect(no.fasting).toBe(false)
    expect(g.testId).toBe('glucose-random')
    // The report-wide note chose, not the label: Ali is asked to check.
    expect(g.issues.map((i) => i.field)).toContain('test')

    const vague = await run(report('Collected: 14/02/2025   Fasting sample: not required', glucose).pages)
    expect(vague.fasting).toBeNull()
    expect(vague.rows.find((r) => r.reportedName === 'Glucose')!.testId).toBeNull()

    const yes = await run(report('Collected: 14/02/2025   Fasting: Yes', glucose).pages)
    expect(yes.rows.find((r) => r.reportedName === 'Glucose')).toMatchObject({ testId: 'glucose-fasting' })
  })

  it('a labelled row with no current value never lends its range to the row above', async () => {
    const layout = report('Collected: 14/02/2025', [
      { name: 'HDL cholesterol', value: '45', unit: 'mg/dL', ref: '', flag: '' },
      { name: 'Total cholesterol', value: '', unit: '', ref: '< 200', flag: '' },
      { name: 'Triglycerides', value: '120', unit: 'mg/dL', ref: '< 150', flag: '' }
    ])
    // Tighten the table: rows 13 points apart, as on a dense report.
    const head = 690
    const pages = layout.pages.map((lines) =>
      lines.map((l) => (l.y < head ? { ...l, y: head - 20 - Math.round((head - 26 - l.y) / 24) * 13 } : l))
    )
    const ext = await run(pages)
    const hdl = ext.rows.find((r) => r.reportedName === 'HDL cholesterol')!
    expect(hdl.refText).toBeNull()
    expect(hdl.refLow).toBeNull()
    expect(hdl.refHigh).toBeNull()
  })
})
