import { PNG } from 'pngjs'
import { describe, expect, it } from 'vitest'
import { decimalCommaOf, parseRowsJson, prepareRowsImage, rowsToExtracted, sentImageSize, visionReadRows, type VisionRow } from '../../src/main/ai/vision-rows'
import { VisionError } from '../../src/main/ai/vision'
import type { AiModelProvider, ModelRequest, ModelResponse } from '../../src/main/ai/types'
import type { PageReading, TextItem } from '../../src/main/extract/page'

function item(str: string, x0: number, top: number, w = 60, hh = 20): TextItem {
  return { str, x0, x1: x0 + w, top, bottom: top + hh, h: hh / 1.15, arabic: false, conf: 0.9 }
}

const W = 400
const H = 300
const page = (items: TextItem[]): PageReading => ({ page: 1, source: 'ocr', width: W, height: H, items })

function blackPng(w = W, h = H): Uint8Array {
  const png = new PNG({ width: w, height: h })
  png.data.fill(0)
  for (let i = 3; i < png.data.length; i += 4) png.data[i] = 255
  return new Uint8Array(PNG.sync.write(png))
}

class FakeProvider implements AiModelProvider {
  readonly kind = 'anthropic' as const
  readonly model = 'fake-model'
  requests: ModelRequest[] = []
  constructor(private readonly answer: () => ModelResponse) {}
  async status() {
    return { state: 'ready' as const, provider: 'anthropic' as const, model: this.model }
  }
  async generate(req: ModelRequest) {
    this.requests.push(req)
    return this.answer()
  }
}

const row = (over: Record<string, unknown> = {}) => ({
  section: 'Biochimie',
  label: 'Glycémie à jeun',
  label_alt: null,
  value: '6,2',
  unit: 'mmol/L',
  reference: '3,9 - 5,8',
  flag: '↑',
  column: 'current',
  previous_date: null,
  row_box: [20, 100, 380, 120],
  value_box: [200, 100, 240, 120],
  ...over
})

describe('AI rows reading', () => {
  it('scales an image to the size the model reads (Claude 4.7+ tier)', () => {
    expect(sentImageSize(1000, 1400)).toEqual({ width: 1000, height: 1400 })
    const s = sentImageSize(2480, 3508)
    expect(Math.max(s.width, s.height)).toBeLessThanOrEqual(2576)
    expect(Math.ceil(s.width / 28) * Math.ceil(s.height / 28)).toBeLessThanOrEqual(4784)
    expect(Math.abs(s.width / s.height - 2480 / 3508)).toBeLessThan(0.01)
  })

  it('validates the answer strictly and turns pixel boxes into 0-1000', () => {
    const rows = parseRowsJson({ rows: [row()] }, W, H)!
    expect(rows).toHaveLength(1)
    expect(rows[0].rowBox).toEqual([50, 333, 950, 400])
    expect(rows[0].label).toBe('Glycémie à jeun')
    expect(parseRowsJson({ rows: [row({ extra: 1 })] }, W, H)).toBeNull()
    expect(parseRowsJson({ rows: [row({ column: 'old' })] }, W, H)).toBeNull()
    expect(parseRowsJson({ rows: [row({ value_box: [10, 10, 5, 20] })] }, W, H)).toBeNull()
    expect(parseRowsJson({ rows: [row({ row_box: [0, 0, 900, 20] })] }, W, H)).toBeNull() // far outside the image
    expect(parseRowsJson({ rows: [row({ unit: 5 })] }, W, H)).toBeNull()
    expect(parseRowsJson({ rows: [], more: [] }, W, H)).toBeNull()
    // A row with an empty value is left out, not the whole page.
    expect(parseRowsJson({ rows: [row({ value: ' ' }), row()] }, W, H)).toHaveLength(1)
  })

  it('keeps printed text and parses numbers with the page decimal style, never converting', () => {
    const rows = parseRowsJson(
      {
        rows: [
          row(),
          row({ label: 'Leucocytes', value: '6 400', unit: '/mm³', reference: '4 000 - 10 000', flag: null }),
          row({ label: 'CRP', value: '<1,0', unit: 'mg/L', reference: '[< 5,0]', flag: null }),
          row({ label: 'Leucocytes', value: '5,2', column: 'previous', previous_date: '03/06/2026', reference: null, flag: null }),
          row({ label: 'Sérologie', value: 'Non détecté', unit: null, reference: null, flag: null })
        ]
      },
      W,
      H
    )!
    expect(decimalCommaOf(rows)).toBe(true)
    const ex = rowsToExtracted(rows, 1)
    expect(ex[0]).toMatchObject({ reportedName: 'Glycémie à jeun', reportedText: '6,2', value: 6.2, decimals: 1, unit: 'mmol/L', refText: '3,9 - 5,8', refLow: 3.9, refHigh: 5.8, labFlag: '↑', current: true })
    expect(ex[1]).toMatchObject({ reportedText: '6 400', value: 6400, refLow: 4000, refHigh: 10000 })
    expect(ex[2]).toMatchObject({ reportedText: '<1,0', value: 1, comparator: '<', refText: '< 5,0', refHigh: 5 })
    expect(ex[3]).toMatchObject({ current: false, value: 5.2 })
    expect(ex[4]).toMatchObject({ value: null, qualitative: 'Non détecté' })
    expect(ex[0].box).toEqual({ page: 1, x: 0.05, y: 0.333, w: 0.9, h: expect.closeTo(0.067, 5) })
  })

  it('reads comma thousands on a decimal-point page', () => {
    const rows: VisionRow[] = parseRowsJson({ rows: [row({ value: '11,450', reference: '4,000 - 11,000' }), row({ value: '5.4', reference: '3.5 - 5.0' })] }, W, H)!
    expect(decimalCommaOf(rows)).toBe(false)
    expect(rowsToExtracted(rows, 1)[0].value).toBe(11450)
  })

  it('sends the redacted page and fails whole on a malformed answer', async () => {
    const ocr = page([item('Patient:', 10, 10), item('Rami', 80, 10), item('Glucose', 10, 180), item('98', 150, 180)])
    const ok = new FakeProvider(() => ({ kind: 'ok', model: 'fake-model', json: { rows: [row()] } }))
    const res = await visionReadRows(blackPng(), ocr, { provider: ok, standIn: false, identity: { names: ['Rami Haddad'], birthDates: [] } })
    expect(res.rows).toHaveLength(1)
    const sent = PNG.sync.read(Buffer.from(Buffer.from(ok.requests[0].images![0].data, 'base64')))
    const i = (15 * sent.width + 90) * 4 // inside the painted patient line
    expect([sent.data[i], sent.data[i + 1], sent.data[i + 2]]).toEqual([255, 255, 255])
    const bad = new FakeProvider(() => ({ kind: 'ok', model: 'fake-model', json: { rows: [row({ flag: 7 })] } }))
    await expect(visionReadRows(blackPng(), ocr, { provider: bad, standIn: false })).rejects.toBeInstanceOf(VisionError)
  })

  it('scales a large page down after painting it', () => {
    const big = prepareRowsImage(blackPng(2480, 3508), { ...page([]), width: 2480, height: 3508 }, undefined)
    expect(big.width).toBeLessThan(2480)
    expect(PNG.sync.read(Buffer.from(big.png)).width).toBe(big.width)
  })

  it('the stand-in answers from the OCR reading without a provider call', async () => {
    const never = new FakeProvider(() => {
      throw new Error('no network in the stand-in')
    })
    const res = await visionReadRows(blackPng(), page([]), { provider: never, standIn: true })
    expect(res.rows).toEqual([])
    expect(never.requests).toHaveLength(0)
  })
})
