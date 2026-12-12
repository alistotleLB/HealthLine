// OPT-IN measurement of AI-first import with automatic adding (N-018) against the REAL Anthropic API.
// Skipped unless HEALTHLINE_REAL_AI=1 (and never with HEALTHLINE_AI_STANDIN=1). It spends real money: the key is
// read from Windows Credential Manager (HealthLine Settings), never printed, logged or written.
//
//   $env:HEALTHLINE_REAL_AI='1'; npx vitest run tests/unit/ai-first-real.test.ts
//   Options: HEALTHLINE_AI_BUDGET_USD (default 3), HEALTHLINE_ACCURACY_ONLY=t03,h11 (id prefixes),
//            HEALTHLINE_AI_MEASURE_OUT=<folder> (default .test-data/ai-first-measure).
//
// Every non-Arabic scan or photo sample is imported once through the real import (readDocument, AI rows reading,
// checks, silent OCR check, automatic adding) into a fresh store whose profile is the report's patient. Scored per
// sample against samples/truth: rows added automatically, of those wrong (the number that must be 0), rows
// waiting on Review (right but flagged = friction; wrong and flagged = caught), rows missed, and why a report
// waited whole.
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { extname, join } from 'node:path'
import { afterAll, describe, expect, it } from 'vitest'
import { WindowsCredentialStore } from '../../src/main/ai/credentials'
import { AnthropicProvider, DEFAULT_MODEL, type FetchLike } from '../../src/main/ai/providers'
import { CATALOGUE } from '../../src/main/db/catalogue'
import { Store } from '../../src/main/db/store'
import type { ExtractedRow } from '../../src/main/extract/types'
import { terminatePaddle } from '../../src/main/extract/paddle'
import { holdReason } from '../../src/main/services/autoadd'
import { importFiles } from '../../src/main/services/import'
import { fieldsWrong, matchRows, type Truth } from './accuracy-score'

const REAL = process.env.HEALTHLINE_REAL_AI === '1' && process.env.HEALTHLINE_AI_STANDIN !== '1'
const SAMPLES = join(__dirname, '..', '..', 'samples')
const OUT = process.env.HEALTHLINE_AI_MEASURE_OUT || join(__dirname, '..', '..', '.test-data', 'ai-first-measure')
const BUDGET = Number(process.env.HEALTHLINE_AI_BUDGET_USD ?? 3)
const PRICE = { in: 4, out: 20 } // Claude Opus 5.5, $ per MTok (thinking included in output)
const IDS = [
  'tune/t03-qadisha-en-scan-si.pdf',
  'tune/t08-zeitoun-fr-photo.png',
  'tune/t11-qadisha-en-mixed.pdf',
  'tune/t12-hillside-en-photo-heic.heic',
  'tune/t13-zeitoun-fr-photo-tilted.jpg',
  'tune/t15-qadisha-en-photo-amended.jpg',
  'holdout/h02-corniche-en-photo.jpg',
  'holdout/h03-pins-fr-scan.pdf',
  'holdout/h07-arz-en-photo-prevfirst.jpg',
  'holdout/h08-mimosa-fr-scan-twocol.pdf',
  'holdout/h10-cedarvale-en-scan-unitcell.pdf',
  'holdout/h11-glycines-fr-photo-cumul.png',
  'holdout/h12-northgate-en-scan-panels.pdf'
]
const ONLY = (process.env.HEALTHLINE_ACCURACY_ONLY ?? '').split(',').map((x) => x.trim()).filter(Boolean)
const picked = ONLY.length ? IDS.filter((p) => ONLY.some((o) => p.split('/')[1].startsWith(o))) : IDS

let spent = 0
let calls = 0
let inTok = 0
let outTok = 0
const recordingFetch: FetchLike = async (url, init) => {
  const res = await (globalThis.fetch as unknown as FetchLike)(url, init)
  const text = await res.text()
  try {
    const u = (JSON.parse(text) as { usage?: { input_tokens?: number; output_tokens?: number; cache_creation_input_tokens?: number; cache_read_input_tokens?: number } }).usage ?? {}
    const i = (u.input_tokens ?? 0) + (u.cache_creation_input_tokens ?? 0) + (u.cache_read_input_tokens ?? 0)
    const o = u.output_tokens ?? 0
    calls++
    inTok += i
    outTok += o
    spent += (i * PRICE.in + o * PRICE.out) / 1e6
  } catch {
    calls++
  }
  return { ok: res.ok, status: res.status, headers: res.headers, text: async () => text }
}

interface Line {
  id: string
  truth: number
  added: number
  addedWrong: string[]
  waitingRight: string[]
  waitingWrong: string[]
  missed: string[]
  extra: string[]
  held: string | null
  aiFirst: boolean
  /** Collection date: ok, asked (a question waits), or WRONG <date>. Lab name: ok or the name stored. */
  date?: string
  lab?: string
  seconds: number
  error?: string
}
const lines: Line[] = []

describe.skipIf(!REAL)('AI-first import with automatic adding, real API (opt-in measurement)', () => {
  const creds = new WindowsCredentialStore()
  const provider = new AnthropicProvider(() => creds.get(), DEFAULT_MODEL, { fetch: recordingFetch, timeoutMs: 600_000 })
  const root = join(process.cwd(), '.test-data')

  afterAll(async () => {
    await terminatePaddle()
    mkdirSync(OUT, { recursive: true })
    writeFileSync(join(OUT, 'ai-first-measurement.json'), JSON.stringify({ calls, inTok, outTok, spent, lines }, null, 1))
    writeFileSync(join(OUT, 'ai-first-measurement.md'), markdown())
    console.log(`AI-first measurement: ${calls} calls, $${spent.toFixed(2)}; results in ${OUT}`)
  })

  it('has a key in Credential Manager (value never shown)', async () => {
    const k = await creds.get()
    expect(k && k.trim().length > 20).toBe(true)
  })

  for (const rel of picked) {
    const file = rel.split('/')[1]
    const id = file.replace(extname(file), '')
    it(`imports ${id}`, { timeout: 900_000 }, async () => {
      if (spent + 0.4 > BUDGET) {
        lines.push({ id, truth: 0, added: 0, addedWrong: [], waitingRight: [], waitingWrong: [], missed: [], extra: [], held: null, aiFirst: false, seconds: 0, error: `budget: $${spent.toFixed(2)} spent` })
        return
      }
      const truth = JSON.parse(readFileSync(join(SAMPLES, 'truth', `${id}.json`), 'utf8')) as Truth
      // The whole report is imported (a mixed PDF's text page too), so every current row counts.
      const want = truth.rows.filter((t) => t.current)
      mkdirSync(root, { recursive: true })
      const dir = mkdtempSync(join(root, 'aifirst-real-'))
      const store = Store.open(dir)
      try {
        store.seedCatalogue(CATALOGUE)
        const p = truth.patient!
        const profile = store.createProfile({ name: p.name, dateOfBirth: p.dob, sex: (p as { sex?: string }).sex === 'F' ? 'female' : 'male' })
        const bytes = readFileSync(join(SAMPLES, rel))
        const t0 = performance.now()
        const [o] = await importFiles(store, profile.id, [{ name: file, bytes: bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer }], {
          aiRows: { provider: () => provider }
        })
        const seconds = (performance.now() - t0) / 1000
        if (o.kind !== 'imported') {
          lines.push({ id, truth: want.length, added: 0, addedWrong: [], waitingRight: [], waitingWrong: [], missed: want.map((t) => t.label), extra: [], held: null, aiFirst: false, seconds, error: `${o.kind}: ${'message' in o ? o.message : ''}` })
          return
        }
        const report = store.getReport(o.reportId)!
        const results = store.listReportResults(o.reportId)
        const asRow = (r: (typeof results)[number]): ExtractedRow => ({
          position: r.position,
          section: r.review?.section ?? null,
          reportedName: r.reportedName,
          labelAlt: r.review?.labelAlt ?? null,
          reportedText: r.reportedText,
          value: r.value,
          comparator: r.comparator,
          decimals: r.valueDecimals,
          qualitative: r.qualitative,
          unit: r.review ? r.review.printedUnit : r.unit,
          refText: r.review ? r.review.printedRef : r.refText,
          refLow: r.refLow,
          refHigh: r.refHigh,
          labFlag: r.review ? r.review.printedFlag : r.labFlag,
          current: true,
          testId: r.testId,
          candidates: [],
          box: null,
          fieldBoxes: {},
          issues: r.review?.issues ?? []
        })
        const rows = results.map(asRow)
        const { found, used } = matchRows({ rows }, { rows: want })
        const line: Line = { id, truth: want.length, added: 0, addedWrong: [], waitingRight: [], waitingWrong: [], missed: [], extra: [], held: null, aiFirst: report.extract?.aiFirst === true, seconds }
        line.held = report.status === 'pending_review' ? holdReason(store, o.reportId, o.failedPages ?? []) : null
        const tr = truth as unknown as { collection?: { date: string }; lab?: { name: string } }
        const q = store.listDateQuestions(o.reportId).find((x) => x.field === 'collectedAt' && !x.answer)
        line.date = q ? `asked "${q.printed}"${q.options.some((x) => x.printed) ? ' (readers disagree)' : q.options.length ? '' : ' (none read)'}` : report.collectedAt.slice(0, 10) === tr.collection?.date ? 'ok' : `WRONG ${report.collectedAt}`
        line.lab = report.labName === tr.lab?.name ? 'ok' : `"${report.labName}"`
        for (const t of want) {
          const r = found.get(t)
          if (!r) {
            line.missed.push(t.label)
            continue
          }
          const res = results[rows.indexOf(r)]
          const bad = fieldsWrong(t, r).filter((b) => !b.startsWith('ref ') || !/\[|\(/.test(t.reference ?? ''))
          const why = `${t.label}: ${bad.join(', ')}`
          if (res.status === 'confirmed') {
            line.added++
            if (bad.length) line.addedWrong.push(why)
          } else if (bad.length) line.waitingWrong.push(why)
          else line.waitingRight.push(`${t.label}: ${(res.review?.issues ?? []).map((i) => i.message).join(' / ') || (report.status === 'pending_review' ? `report held (${line.held})` : 'no issue')}`)
        }
        line.extra = rows.filter((r) => !used.has(r)).map((r) => `${r.reportedName} = ${r.reportedText}`)
        lines.push(line)
        // The rule that matters: nothing wrong is ever added without a check.
        expect(line.addedWrong).toEqual([])
        expect(line.date?.startsWith('WRONG')).toBe(false)
      } finally {
        store.close()
        rmSync(dir, { recursive: true, force: true })
      }
    })
  }
})

function markdown(): string {
  const sum = (f: (l: Line) => number) => lines.reduce((n, l) => n + f(l), 0)
  const out = [
    `# AI-first import with automatic adding, real API (${new Date().toISOString().slice(0, 10)})`,
    '',
    `Model ${DEFAULT_MODEL}; ${calls} calls, input ${inTok}, output ${outTok} tokens, $${spent.toFixed(2)} at $4/$20 per MTok.`,
    '',
    '| sample | AI read | truth rows | added | added wrong | waiting, right | waiting, wrong (caught) | missed | extra | report held | collected | lab name | s |',
    '|---|---|---|---|---|---|---|---|---|---|---|---|---|'
  ]
  for (const l of lines)
    out.push(`| ${l.id} | ${l.aiFirst ? 'yes' : 'no'} | ${l.truth} | ${l.added} | ${l.addedWrong.length} | ${l.waitingRight.length} | ${l.waitingWrong.length} | ${l.missed.length} | ${l.extra.length} | ${l.held ?? '-'}${l.error ? ` (${l.error})` : ''} | ${l.date ?? '-'} | ${l.lab ?? '-'} | ${l.seconds.toFixed(0)} |`)
  out.push(`| **all** | | ${sum((l) => l.truth)} | ${sum((l) => l.added)} | ${sum((l) => l.addedWrong.length)} | ${sum((l) => l.waitingRight.length)} | ${sum((l) => l.waitingWrong.length)} | ${sum((l) => l.missed.length)} | ${sum((l) => l.extra.length)} | | | | |`)
  out.push('')
  for (const l of lines) {
    const d = [...l.addedWrong.map((x) => `added wrong: ${x}`), ...l.waitingWrong.map((x) => `waiting wrong: ${x}`), ...l.waitingRight.map((x) => `waiting right: ${x}`), ...l.missed.map((x) => `missed: ${x}`), ...l.extra.map((x) => `extra: ${x}`)]
    if (d.length) out.push(`### ${l.id}`, '', ...d.map((x) => `- ${x}`), '')
  }
  return out.join('\n')
}
