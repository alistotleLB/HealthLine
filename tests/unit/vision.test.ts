import { PNG } from 'pngjs'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { parseVisionJson, redactionBoxes, redactPng, stillPersonal, toPageReading, VisionError, visionRead } from '../../src/main/ai/vision'
import type { AiModelProvider, ModelRequest, ModelResponse } from '../../src/main/ai/types'
import type { PageReading, TextItem } from '../../src/main/extract/page'
import type { OcrWord } from '../../src/main/extract/ocr'

// The final "is anything personal still visible?" check reads the image to send with local OCR. Here that OCR is
// replaced by a scripted reading, one answer per call, so the test controls what it "sees".
const ocrAnswers: OcrWord[][] = []
const ocrCalls = vi.fn()
vi.mock('../../src/main/extract/paddle', () => ({
  paddleOcrPage: async () => {
    ocrCalls()
    return { words: ocrAnswers.shift() ?? [] }
  }
}))
beforeEach(() => {
  ocrAnswers.length = 0
  ocrCalls.mockClear()
})
const word = (text: string, x0: number, y0: number, w = 60, hh = 20): OcrWord => ({
  text,
  conf: 0.95,
  x0,
  y0,
  x1: x0 + w,
  y1: y0 + hh,
  line: { x0, y0, x1: x0 + w, y1: y0 + hh, baseY0: y0 + 0.8 * hh, baseY1: y0 + 0.8 * hh }
})

function item(str: string, x0: number, top: number, w = 60, hh = 20): TextItem {
  return { str, x0, x1: x0 + w, top, bottom: top + hh, h: hh / 1.15, arabic: /[؀-ۿ]/.test(str), conf: 0.9 }
}

const W = 400
const H = 300
function page(items: TextItem[]): PageReading {
  return { page: 1, source: 'ocr', width: W, height: H, items }
}

function greyPng(): Uint8Array {
  const png = new PNG({ width: W, height: H })
  png.data.fill(0) // black, so painted white is visible
  for (let i = 3; i < png.data.length; i += 4) png.data[i] = 255
  return new Uint8Array(PNG.sync.write(png))
}

const pixel = (png: Uint8Array, x: number, y: number) => {
  const img = PNG.sync.read(Buffer.from(png))
  const i = (y * img.width + x) * 4
  return [img.data[i], img.data[i + 1], img.data[i + 2]]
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

const personal = page([
  item('Patient:', 10, 10),
  item('Rami', 80, 10),
  item('Haddad', 150, 10),
  item('Collected:', 250, 10),
  item('14/02/2025', 320, 10),
  item('DOB', 10, 40),
  item('12/03/1984', 80, 40),
  item('Tél:', 10, 70),
  item('03', 80, 70),
  item('الاسم:', 10, 100),
  item('سامي', 80, 100),
  item('Test', 10, 150),
  item('name', 75, 150),
  item('Result', 150, 150),
  item('Glucose', 10, 180),
  item('98', 150, 180)
])

describe('redaction', () => {
  it('finds name, birth date and phone lines in English, French and Arabic, but not the table header', () => {
    const boxes = redactionBoxes(personal)
    expect(boxes).toHaveLength(4)
    const tops = boxes.map((b) => Math.round(b.y0 + 5))
    expect(tops).toEqual([10, 40, 70, 100])
    // The whole patient line is painted: a name can sit before or after its label.
    expect(boxes[0].x1).toBeGreaterThan(380)
  })

  it('paints labels without a colon, a title line, the line under a lone label and Arabic labels in any word order', () => {
    const boxes = redactionBoxes(
      page([
        item('PATIENT', 10, 10),
        item('NAME', 80, 10),
        item('Rami', 10, 40),
        item('Haddad', 80, 40),
        item('M.', 10, 70, 20),
        item('Nour', 40, 70),
        item('HADDAD', 110, 70),
        item('المريض', 10, 100),
        item('اسم', 80, 100),
        item('سامي', 150, 100),
        item('الولادة', 10, 130),
        item('تاريخ', 80, 130),
        item('01/02/1990', 150, 130),
        item('Test', 10, 200),
        item('Result', 150, 200),
        item('Glucose', 10, 230),
        item('98', 150, 230)
      ])
    )
    expect(boxes.map((b) => Math.round(b.y0 + 5))).toEqual([10, 40, 70, 100, 130])
  })

  it('paints any line that repeats the known name or birth date', () => {
    const boxes = redactionBoxes(page([item('Report', 10, 10), item('for', 80, 10), item('Rami', 150, 10), item('1984-03-12', 10, 40, 100), item('Glucose', 10, 230)]), {
      names: ['Rami Haddad'],
      birthDates: ['1984-03-12']
    })
    expect(boxes.map((b) => Math.round(b.y0 + 5))).toEqual([10, 40])
  })

  it('paints those lines white on a copy of the PNG and leaves the rest', () => {
    const src = greyPng()
    const out = redactPng(src, personal)
    expect(pixel(out, 100, 20)).toEqual([255, 255, 255]) // patient name
    expect(pixel(out, 100, 50)).toEqual([255, 255, 255]) // birth date
    expect(pixel(out, 100, 110)).toEqual([255, 255, 255]) // Arabic name
    expect(pixel(out, 160, 190)).toEqual([0, 0, 0]) // results stay
    expect(pixel(src, 100, 20)).toEqual([0, 0, 0]) // the original is untouched
  })
})

describe('parseVisionJson', () => {
  it('accepts lines of cells with boxes', () => {
    expect(parseVisionJson({ lines: [{ cells: [{ text: ' 5,9 ', box: [10, 20, 30, 40] }] }] })).toEqual([[{ text: '5,9', box: [10, 20, 30, 40] }]])
  })
  it.each([
    ['not an object', 'lines'],
    ['extra key', { lines: [], note: 'x' }],
    ['box out of range', { lines: [{ cells: [{ text: 'a', box: [0, 0, 1200, 10] }] }] }],
    ['box of three', { lines: [{ cells: [{ text: 'a', box: [0, 0, 10] }] }] }],
    ['inverted box', { lines: [{ cells: [{ text: 'a', box: [50, 0, 10, 10] }] }] }],
    ['text not a string', { lines: [{ cells: [{ text: 5.9, box: [0, 0, 10, 10] }] }] }],
    ['cells missing', { lines: [{}] }]
  ])('rejects %s', (_n, json) => {
    expect(parseVisionJson(json)).toBeNull()
  })
})

describe('toPageReading', () => {
  it('converts 0-1000 boxes to image pixels with one line height for the line', () => {
    const r = toPageReading([[{ text: 'Glucose', box: [100, 100, 300, 150] }, { text: '98', box: [500, 110, 550, 140] }]], page([]))
    expect(r.source).toBe('vision')
    expect(r.items[0]).toMatchObject({ str: 'Glucose', x0: 40, x1: 120, top: 30, bottom: 45 })
    expect(r.items[0].h).toBeCloseTo(15 / 1.15)
    expect(r.items[1].h).toBe(r.items[0].h)
  })
})

describe('visionRead', () => {
  it('sends the redacted PNG and returns a vision reading', async () => {
    const p = new FakeProvider(() => ({ kind: 'ok', model: 'fake-model', json: { lines: [{ cells: [{ text: 'Glucose', box: [25, 600, 175, 666] }] }] } }))
    const r = await visionRead(greyPng(), personal, { provider: p, standIn: false })
    expect(r.items.map((i) => i.str)).toEqual(['Glucose'])
    const sent = p.requests[0]
    expect(sent.images).toHaveLength(1)
    const png = new Uint8Array(Buffer.from(sent.images![0].data, 'base64'))
    expect(pixel(png, 100, 20)).toEqual([255, 255, 255])
    expect(sent.system).toMatch(/Never calculate/)
  })

  it('fails on malformed JSON instead of guessing', async () => {
    const p = new FakeProvider(() => ({ kind: 'ok', model: 'fake-model', json: { lines: [{ cells: [{ text: 'Glucose', box: [1, 2] }] }] } }))
    await expect(visionRead(greyPng(), personal, { provider: p, standIn: false })).rejects.toBeInstanceOf(VisionError)
  })

  it('passes on the plain offline message', async () => {
    const p = new FakeProvider(() => ({ kind: 'failed', status: { state: 'unavailable', message: 'No internet connection.' } }))
    await expect(visionRead(greyPng(), personal, { provider: p, standIn: false })).rejects.toMatchObject({ status: { state: 'unavailable', message: 'No internet connection.' } })
  })

  // Audit A14 (2026-12-13): "Check with AI" runs the same last check as the AI-first reading.
  it('reads the image to send again and paints a name the first reading missed before sending', async () => {
    const p = new FakeProvider(() => ({ kind: 'ok', model: 'fake-model', json: { lines: [] } }))
    // The first reading of this page has no name at all; the check of the image to send finds it at the foot.
    ocrAnswers.push([word('Rami', 100, 250), word('Haddad', 170, 250)], [])
    await visionRead(greyPng(), page([item('Glucose', 10, 180), item('98', 150, 180)]), { provider: p, standIn: false, identity: { names: ['Rami Haddad'], birthDates: [] } })
    expect(ocrCalls).toHaveBeenCalledTimes(2)
    const png = new Uint8Array(Buffer.from(p.requests[0].images![0].data, 'base64'))
    expect(pixel(png, 130, 260)).toEqual([255, 255, 255])
    expect(pixel(png, 20, 190)).toEqual([0, 0, 0])
  })

  it('never sends a page when the name is still visible after painting', async () => {
    const p = new FakeProvider(() => ({ kind: 'ok', model: 'fake-model', json: { lines: [] } }))
    const still = [word('Rami', 100, 250), word('Haddad', 170, 250)]
    ocrAnswers.push(still, still, still)
    await expect(
      visionRead(greyPng(), page([item('Glucose', 10, 180)]), { provider: p, standIn: false, identity: { names: ['Rami Haddad'], birthDates: [] } })
    ).rejects.toMatchObject({ status: { state: 'unavailable', message: 'This page image could not be prepared for the AI check.' } })
    expect(p.requests).toHaveLength(0)
  })

  it('stand-in copies the OCR items without calling the model', async () => {
    const p = new FakeProvider(() => {
      throw new Error('no network in tests')
    })
    const r = await visionRead(greyPng(), personal, { provider: p, standIn: true })
    expect(r.source).toBe('vision')
    expect(r.items.map((i) => i.str)).toEqual(personal.items.map((i) => i.str))
    expect(p.requests).toHaveLength(0)
  })
})

// Sol review (1.1.2): the final check on the image to send uses every first-pass rule, not only name and birth date.
describe('stillPersonal: the final check before a page is sent', () => {
  const wide = (str: string, x0: number, top: number) => item(str, x0, top, 12 * str.length)
  it('finds label lines and phone numbers with no name or birth date known', () => {
    const items = [wide('Tel: 03 123 456', 10, 10), wide('Call +961 3 123 456', 10, 50), wide('Patient', 10, 90), wide('Jane Example', 10, 120)]
    const boxes = stillPersonal({ width: W, height: H, items }, { names: [], birthDates: [] })
    for (const i of items) expect(boxes.some((b) => b.y0 <= i.top && b.y1 >= i.bottom && b.x0 <= i.x0 && b.x1 >= i.x1)).toBe(true)
    expect(stillPersonal({ width: W, height: H, items }, undefined).length).toBeGreaterThan(0)
  })
  it('leaves a results table alone', () => {
    const items = [wide('Test', 10, 10), wide('Result', 120, 10), wide('Unit', 220, 10), wide('Glucose', 10, 40), wide('98', 120, 40), wide('mg/dL', 220, 40), wide('LDL', 10, 70), wide('+12', 120, 70)]
    expect(stillPersonal({ width: W, height: H, items }, { names: ['Rami Haddad'], birthDates: ['1984-03-12'] })).toEqual([])
  })
})
