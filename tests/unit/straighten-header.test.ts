// A phone photo whose page starts with a dark coloured header band (t12, Hillside): the straightened page must keep
// the band, so OCR reads the lab name and lab number printed in it. Reads the real sample with OCR (no AI).
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterAll, describe, expect, it } from 'vitest'
import { readReportDetails } from '../../src/main/extract/index'
import { terminatePaddle } from '../../src/main/extract/paddle'
import { readDocument } from '../../src/main/extract/scan'

describe('straightening keeps a coloured header band', () => {
  afterAll(async () => {
    await terminatePaddle()
  })

  it('reads the lab name and lab number from the header of the t12 photo', async () => {
    const bytes = new Uint8Array(readFileSync(join(process.cwd(), 'samples', 'tune', 't12-hillside-en-photo-heic.heic')))
    const doc = await readDocument(bytes, 'image/heic')
    expect(doc.failedPages).toEqual([])
    const text = doc.pages[0].items.map((i) => i.str).join(' ')
    expect(text).toContain('Hillside')
    expect(text.replace(/\s+/g, '')).toContain('HS-2026-031577')
    expect(readReportDetails(doc.pages).labName).toBe('Hillside Example Medical Laboratory')
  }, 120_000)
})
