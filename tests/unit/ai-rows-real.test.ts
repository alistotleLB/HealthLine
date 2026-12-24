// OPT-IN measurement of the AI rows reading (src/main/ai/vision-rows.ts) against the REAL Anthropic API.
// Skipped unless HEALTHLINE_REAL_AI=1 (and never with HEALTHLINE_AI_STANDIN=1). It spends real money: the key is
// read from Windows Credential Manager (HealthLine Settings), never printed, logged or written.
//
//   $env:HEALTHLINE_REAL_AI='1'; npx vitest run tests/unit/ai-rows-real.test.ts
//   Options: HEALTHLINE_AI_BUDGET_USD (default 10; stops before the estimated spend would pass it),
//            HEALTHLINE_AI_RUNS (default 2), HEALTHLINE_ACCURACY_ONLY=t03,h02 (id prefixes),
//            HEALTHLINE_AI_MEASURE_OUT=<folder> for the JSON and Markdown results (default .test-data/ai-measure).
//
// Every non-Arabic scan or photo sample is read RUNS times. Each run is scored with the accuracy scorer
// (accuracy-score.ts); the AI rows are checked against the PaddleOCR reading at each row's place with a strict and
// a loose rule (ai-ocr-check.ts), also on synthetic misreads of the correct rows; and the image actually sent is
// OCR'd again to confirm the patient's name and birth date were blanked.
// h11 is also read with its page turned upright by hand (UPRIGHT): the straightener leaves that photo sideways,
// and the extra reading shows what the AI does once a page reaches it the right way up.
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { extname, join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { afterAll, describe, expect, it } from 'vitest'
import { PNG } from 'pngjs'
import { stripRangeBrackets, type NumberOptions } from '../../src/core/parse'
import { WindowsCredentialStore } from '../../src/main/ai/credentials'
import { AnthropicProvider, DEFAULT_MODEL, type FetchLike } from '../../src/main/ai/providers'
import { decimalCommaOf, rowsToExtracted, visionReadRows, type VisionRow } from '../../src/main/ai/vision-rows'
import type { PatientIdentity } from '../../src/main/ai/vision'
import { CATALOGUE } from '../../src/main/db/catalogue'
import type { ExtractedRow } from '../../src/main/extract'
import { encodePng } from '../../src/main/extract/image/decode'
import { rotateQuarter, toGray, type Raster } from '../../src/main/extract/image/raster'
import { wordsToItems } from '../../src/main/extract/ocr'
import type { PageReading, TextItem } from '../../src/main/extract/page'
import { paddleOcrPage, terminatePaddle } from '../../src/main/extract/paddle'
import { reportOfReadings } from '../../src/main/extract/report'
import { readDocument, type DocumentMime } from '../../src/main/extract/scan'
import { fieldsWrong, matchRows, normRef, type Truth, type TruthRow } from './accuracy-score'
import { misreadDigit, misreadUnit, ocrCheck } from './ai-ocr-check'

const REAL = process.env.HEALTHLINE_REAL_AI === '1' && process.env.HEALTHLINE_AI_STANDIN !== '1'
const ROOT = join(__dirname, '..', '..', 'samples')
const OUT = process.env.HEALTHLINE_AI_MEASURE_OUT || join(__dirname, '..', '..', '.test-data', 'ai-measure')
const BUDGET = Number(process.env.HEALTHLINE_AI_BUDGET_USD ?? 10)
const RUNS = Number(process.env.HEALTHLINE_AI_RUNS ?? 2)
// Claude Opus 5.6 list prices (models overview, 2026-12-24): $4 / MTok input, $20 / MTok output (thinking included).
const PRICE: Record<string, { in: number; out: number }> = { 'claude-opus-5-6': { in: 4, out: 20 } }

const TUNE = ['t03-qadisha-en-scan-si', 't08-zeitoun-fr-photo', 't11-qadisha-en-mixed', 't12-hillside-en-photo-heic', 't13-zeitoun-fr-photo-tilted', 't15-qadisha-en-photo-amended']
const HOLDOUT = ['h02-corniche-en-photo', 'h03-pins-fr-scan', 'h07-arz-en-photo-prevfirst', 'h08-mimosa-fr-scan-twocol', 'h10-cedarvale-en-scan-unitcell', 'h11-glycines-fr-photo-cumul', 'h12-northgate-en-scan-panels']
const UPRIGHT = new Set(['h11-glycines-fr-photo-cumul'])
const ONLY = (process.env.HEALTHLINE_ACCURACY_ONLY ?? '').split(',').map((x) => x.trim()).filter(Boolean)
const picked = (ids: string[]) => (ONLY.length ? ids.filter((id) => ONLY.some((o) => id.startsWith(o))) : ids)
const MIME: Record<string, DocumentMime> = { '.pdf': 'application/pdf', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.png': 'image/png', '.heic': 'image/heic' }

// ---------------------------------------------------------------------------
// Spend: usage read from each response body (never the request, which carries the key in a header).
interface Call {
  sample: string
  page: number
  run: number
  ms: number
  status: number
  inputTokens: number
  outputTokens: number
  cost: number
  error?: string
}
const calls: Call[] = []
let lastUsage: { status: number; input: number; output: number; model: string | null; error?: string } | null = null
const usage = () => lastUsage
const spent = () => calls.reduce((n, c) => n + c.cost, 0)
const priceOf = (model: string | null) => PRICE[model ?? DEFAULT_MODEL] ?? PRICE['claude-opus-5-6']

const recordingFetch: FetchLike = async (url, init) => {
  const res = await (globalThis.fetch as unknown as FetchLike)(url, init)
  const text = await res.text()
  try {
    const j = JSON.parse(text) as { model?: string; usage?: { input_tokens?: number; output_tokens?: number; cache_creation_input_tokens?: number; cache_read_input_tokens?: number }; error?: { type?: string } }
    const u = j.usage ?? {}
    lastUsage = { status: res.status, input: (u.input_tokens ?? 0) + (u.cache_creation_input_tokens ?? 0) + (u.cache_read_input_tokens ?? 0), output: u.output_tokens ?? 0, model: j.model ?? null, error: j.error?.type }
  } catch {
    lastUsage = { status: res.status, input: 0, output: 0, model: null, error: 'unreadable body' }
  }
  return { ok: res.ok, status: res.status, headers: res.headers, text: async () => text }
}

/** The model chosen in HealthLine Settings (read-only), else the default. */
function settingsModel(): string {
  try {
    const db = new DatabaseSync(join(process.env.APPDATA ?? '', 'HealthLine', 'healthline.db'), { readOnly: true })
    const r = db.prepare("SELECT value FROM settings WHERE key = 'ai.model'").get() as { value?: string } | undefined
    db.close()
    return r?.value && String(r.value).trim() ? String(r.value) : DEFAULT_MODEL
  } catch {
    return DEFAULT_MODEL
  }
}

// ---------------------------------------------------------------------------
// Redaction: OCR the image actually sent and look for the patient's name words and birth date.

const fold = (s: string) => s.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase()
function leaks(items: TextItem[], truth: Truth): string[] {
  const text = fold(items.map((i) => i.str).join(' '))
  const out: string[] = []
  const names = new Set<string>()
  for (const n of [truth.patient?.name, truth.patient?.printedName]) for (const w of fold(n ?? '').split(/[^\p{L}]+/u)) if (w.length >= 3) names.add(w)
  for (const w of names) if (new RegExp(`(^|[^\\p{L}])${w}([^\\p{L}]|$)`, 'u').test(text)) out.push(`name "${w}"`)
  const dob = truth.patient?.dob
  if (dob) {
    const [y, m, d] = dob.split('-')
    const yy = y.slice(2)
    const full = [`${d}[/.\\- ]${m}[/.\\- ](${y}|${yy})`, `${m}[/.\\- ]${d}[/.\\- ](${y}|${yy})`, `${y}[/.\\- ]${m}[/.\\- ]${d}`]
    if (full.some((p) => new RegExp(p).test(text))) out.push('birth date')
    else if (new RegExp(`\\b${y}\\b`).test(text)) out.push(`birth year ${y}`)
  }
  return out
}

const rasterOf = (png: Uint8Array): Raster => {
  const img = PNG.sync.read(Buffer.from(png))
  return { width: img.width, height: img.height, channels: 4, data: new Uint8Array(img.data.buffer, img.data.byteOffset, img.data.byteLength) }
}
async function ocrPng(png: Uint8Array): Promise<TextItem[]> {
  return wordsToItems((await paddleOcrPage(toGray(rasterOf(png)))).words)
}

/** The straightened page turned a quarter each way, read by PaddleOCR as it is (no straightening): the better one. */
async function uprightPage(png: Uint8Array, page: number): Promise<{ reading: PageReading; png: Uint8Array }> {
  let best: { reading: PageReading; png: Uint8Array; score: number } | null = null
  for (const q of [1, 3]) {
    const img = rotateQuarter(rasterOf(png), q)
    const ocr = await paddleOcrPage(toGray(img))
    const score = ocr.words.filter((w) => w.conf >= 0.9 && /[\p{L}\p{N}]{3}/u.test(w.text)).length
    if (!best || score > best.score) best = { reading: { page, source: 'ocr', width: img.width, height: img.height, items: wordsToItems(ocr.words), meanConf: ocr.meanConf ?? 0 }, png: encodePng(img), score }
  }
  return { reading: best!.reading, png: best!.png }
}

// ---------------------------------------------------------------------------

interface ErrorRow {
  label: string
  printed: string
  ai: string
  fields: string[]
  /** The only difference is decorative brackets around the range (the truth files are not consistent on these). */
  bracketsOnly: boolean
  strict: boolean
  loose: boolean
  ocr: string
}

interface RunResult {
  run: number
  ok: boolean
  error?: string
  vrows: VisionRow[]
  missed: string[]
  wrong: ErrorRow[]
  spurious: { label: string; value: string; strict: boolean; loose: boolean; ocr: string }[]
  correct: number
  falseStrict: string[]
  falseLoose: string[]
  /** Synthetic misreads of correct rows: how many, and how many each rule flagged. */
  synthetic: { digit: { n: number; strict: number; loose: number }; unit: { n: number; strict: number; loose: number }; missedStrict: string[] }
  signature: Map<TruthRow, string>
  previousDates: string[]
  seconds: number
}

interface SampleResult {
  id: string
  split: 'tune' | 'holdout' | 'extra'
  truthRows: number
  pages: number
  runs: RunResult[]
  redaction: { page: number; before: string[]; after: string[] }[]
  disagreements: string[]
}
const results: SampleResult[] = []

const fmtRow = (r: { reportedText: string; unit: string | null; refText: string | null; labFlag: string | null }, current: boolean) =>
  `${r.reportedText} | ${r.unit ?? '-'}${current ? ` | ${r.refText ?? '-'}` : ''} | ${r.labFlag ?? '-'}`
const fmtTruth = (t: TruthRow) => `${t.value} | ${t.unit ?? '-'}${t.current ? ` | ${t.reference ?? '-'}` : ''} | ${t.flag ?? '-'}`

describe.skipIf(!REAL)('AI rows reading, real API (opt-in measurement)', () => {
  // Created on first use, so collecting this skipped suite opens nothing.
  let model = DEFAULT_MODEL
  let store: WindowsCredentialStore | null = null
  let provider: AnthropicProvider | null = null
  const setup = () => {
    if (provider && store) return { store, provider }
    model = settingsModel()
    const s = new WindowsCredentialStore()
    store = s
    provider = new AnthropicProvider(() => s.get(), model, { fetch: recordingFetch, timeoutMs: 600_000 })
    return { store: s, provider }
  }
  let stopped: string | null = null

  afterAll(async () => {
    await terminatePaddle()
    if (!calls.length) return
    mkdirSync(OUT, { recursive: true })
    writeFileSync(join(OUT, 'ai-measurement.json'), JSON.stringify({ model, calls, results: results.map((r) => ({ ...r, runs: r.runs.map((x) => ({ ...x, signature: undefined })) })), stopped }, null, 1))
    writeFileSync(join(OUT, 'ai-measurement.md'), markdown(model, stopped))
    console.log(`AI rows measurement: ${calls.length} calls, $${spent().toFixed(2)}; results in ${OUT}`)
  })

  it('has a key in Credential Manager (value never shown)', async () => {
    const k = await setup().store.get()
    expect(k && k.trim().length > 20).toBe(true)
  })

  /** Reads the pages RUNS times and scores every run. */
  async function measure(id: string, split: SampleResult['split'], truth: Truth, pages: { reading: PageReading; png: Uint8Array }[], identity: PatientIdentity): Promise<void> {
    const photo = truth.kind.startsWith('photo')
    const scored: Truth = { ...truth, rows: truth.rows.filter((t) => photo || truth.imagePages.includes(t.page)) }
    const sr: SampleResult = { id, split, truthRows: scored.rows.length, pages: pages.length, runs: [], redaction: [], disagreements: [] }
    results.push(sr)

    for (let run = 1; run <= RUNS; run++) {
      const vrows: VisionRow[] = []
      const rows: ExtractedRow[] = []
      let ok = true
      let error: string | undefined
      let runMs = 0
      for (const { reading: p, png } of pages) {
        // Budget: stop before a call whose likely cost (the dearest call so far, at least $0.40) would pass the cap.
        const next = Math.max(0.4, ...calls.map((c) => c.cost))
        if (spent() + next > BUDGET) {
          stopped = `stopped before ${id} run ${run} page ${p.page}: $${spent().toFixed(2)} spent, next call up to $${next.toFixed(2)}`
          ok = false
          error = 'budget'
          break
        }
        lastUsage = null
        const c0 = performance.now()
        let ms = 0
        try {
          const res = await visionReadRows(png, p, { provider: setup().provider, standIn: false, identity })
          ms = performance.now() - c0 // redaction, scaling and the API call; not the redaction check below
          vrows.push(...res.rows)
          rows.push(...rowsToExtracted(res.rows, p.page))
          if (run === 1 && res.sent) sr.redaction.push({ page: p.page, before: leaks(p.items, truth), after: leaks(await ocrPng(res.sent.png), truth) })
        } catch (err) {
          ok = false
          error = (err as Error).message
          ms = performance.now() - c0
        }
        runMs += ms
        const u = usage()
        const price = priceOf(u?.model ?? model)
        calls.push({ sample: id, page: p.page, run, ms, status: u?.status ?? 0, inputTokens: u?.input ?? 0, outputTokens: u?.output ?? 0, cost: ((u?.input ?? 0) * price.in + (u?.output ?? 0) * price.out) / 1e6, ...(u?.error || error ? { error: u?.error ?? error } : {}) })
        if (!ok) break
      }
      const rr: RunResult = {
        run,
        ok,
        error,
        vrows,
        missed: [],
        wrong: [],
        spurious: [],
        correct: 0,
        falseStrict: [],
        falseLoose: [],
        synthetic: { digit: { n: 0, strict: 0, loose: 0 }, unit: { n: 0, strict: 0, loose: 0 }, missedStrict: [] },
        signature: new Map(),
        previousDates: [],
        seconds: runMs / 1000
      }
      sr.runs.push(rr)
      if (!ok) break

      const { found, used } = matchRows({ rows }, scored)
      const opts: NumberOptions = { decimalComma: decimalCommaOf(vrows) }
      const pageOf = (r: ExtractedRow) => pages.find((p) => p.reading.page === (r.box?.page ?? 1))!.reading
      const check = (r: ExtractedRow, v: VisionRow = vrows[rows.indexOf(r)]) => ocrCheck(v, pageOf(r), opts)
      rr.previousDates = [...new Set(vrows.filter((v) => v.column === 'previous').map((v) => v.previousDate ?? '(none)'))]
      for (const t of scored.rows) {
        const r = found.get(t)
        const label = `${t.label}${t.current ? '' : ' (previous)'}`
        if (!r) {
          rr.missed.push(label)
          rr.signature.set(t, 'MISSED')
          continue
        }
        rr.signature.set(t, `${r.reportedName} = ${fmtRow(r, t.current)}`)
        const bad = fieldsWrong(t, r)
        const c = check(r)
        if (bad.length) {
          const bracketsOnly = bad.every((b) => b.startsWith('ref ')) && normRef(stripRangeBrackets(r.refText ?? '')) === normRef(stripRangeBrackets(t.reference ?? ''))
          rr.wrong.push({ label, printed: fmtTruth(t), ai: fmtRow(r, t.current), fields: bad, bracketsOnly, strict: c.strict, loose: c.loose, ocr: c.ocrText })
          continue
        }
        rr.correct++
        if (c.strict) rr.falseStrict.push(`${label}: ${c.why.join('; ')} (OCR "${c.ocrText}")`)
        if (c.loose) rr.falseLoose.push(`${label}: ${c.why.join('; ')} (OCR "${c.ocrText}")`)
        // Synthetic misreads of this correct row: would the check have caught them?
        const v = vrows[rows.indexOf(r)]
        const dv = misreadDigit(v.value)
        if (dv) {
          const s = check(r, { ...v, value: dv })
          rr.synthetic.digit.n++
          if (s.strict) rr.synthetic.digit.strict++
          else rr.synthetic.missedStrict.push(`${label} ${v.value}->${dv} (OCR "${s.ocrText}")`)
          if (s.loose) rr.synthetic.digit.loose++
        }
        const du = t.current ? misreadUnit(v.unit) : null
        if (du) {
          const s = check(r, { ...v, unit: du })
          rr.synthetic.unit.n++
          if (s.strict) rr.synthetic.unit.strict++
          else rr.synthetic.missedStrict.push(`${label} ${v.unit}->${du}`)
          if (s.loose) rr.synthetic.unit.loose++
        }
      }
      for (const r of rows) {
        if (used.has(r)) continue
        const c = check(r)
        rr.spurious.push({ label: `${r.reportedName}${r.current ? '' : ' (previous)'}`, value: fmtRow(r, r.current), strict: c.strict, loose: c.loose, ocr: c.ocrText })
      }
    }
    // Run-to-run: truth rows read differently (or found once, missed once), and spurious rows in only one run.
    const done = sr.runs.filter((r) => r.ok)
    if (done.length >= 2) {
      const [a, b] = done
      for (const t of scored.rows) if (a.signature.get(t) !== b.signature.get(t)) sr.disagreements.push(`${t.label}${t.current ? '' : ' (previous)'}: [${a.signature.get(t)}] vs [${b.signature.get(t)}]`)
      const sa = new Set(a.spurious.map((s) => `${s.label}=${s.value}`))
      const sb = new Set(b.spurious.map((s) => `${s.label}=${s.value}`))
      for (const s of sa) if (!sb.has(s)) sr.disagreements.push(`spurious only in run 1: ${s}`)
      for (const s of sb) if (!sa.has(s)) sr.disagreements.push(`spurious only in run 2: ${s}`)
    }
  }

  const all: [string, 'tune' | 'holdout'][] = [...picked(TUNE).map((id) => [id, 'tune'] as [string, 'tune']), ...picked(HOLDOUT).map((id) => [id, 'holdout'] as [string, 'holdout'])]
  for (const [id, split] of all) {
    it(`${split} ${id}`, async () => {
      const truth = JSON.parse(readFileSync(join(ROOT, 'truth', `${id}.json`), 'utf8')) as Truth
      const file = join(ROOT, truth.files[0])
      const doc = await readDocument(new Uint8Array(readFileSync(file)), MIME[extname(file).toLowerCase()])
      const pages = doc.pages.filter((p) => p.source === 'ocr' && doc.images.has(p.page)).map((p) => ({ reading: p, png: doc.images.get(p.page)! }))
      // Who the report is for, as the import knows it: the profile's name and birth date, and what OCR read.
      let ocrPatient: { name: string | null; dob: (string | null)[] } = { name: null, dob: [] }
      try {
        const rep = reportOfReadings(doc.pages, { catalogue: CATALOGUE }, null)
        ocrPatient = { name: rep.patient.name, dob: [rep.patient.dateOfBirth?.iso ?? null, ...(rep.patient.dateOfBirth?.candidates ?? [])] }
      } catch {
        /* no table: the profile's details alone */
      }
      const identity: PatientIdentity = {
        names: [truth.patient?.name, ocrPatient.name].filter((n): n is string => !!n),
        birthDates: [truth.patient?.dob, ...ocrPatient.dob].filter((n): n is string => !!n)
      }
      await measure(id, split, truth, pages, identity)
      if (UPRIGHT.has(id)) {
        const turned = await Promise.all(pages.map((p) => uprightPage(p.png, p.reading.page)))
        await measure(`${id} (page turned upright by hand)`, 'extra', truth, turned, identity)
      }
    }, 1_800_000)
  }
})

// ---------------------------------------------------------------------------

function markdown(model: string, stopped: string | null): string {
  const out: string[] = []
  const totalIn = calls.reduce((n, c) => n + c.inputTokens, 0)
  const totalOut = calls.reduce((n, c) => n + c.outputTokens, 0)
  const okCalls = calls.filter((c) => !c.error)
  out.push('# AI-first reading of scans and photos: measurement', '')
  out.push(`Model ${model} (effort high, adaptive thinking, structured JSON output). Runs per sample: ${RUNS}. Date ${new Date().toISOString().slice(0, 10)}.`)
  out.push(`Calls ${calls.length} (${calls.length - okCalls.length} failed). Tokens: input ${totalIn}, output ${totalOut} (thinking included). Cost $${spent().toFixed(2)} at $4/$20 per MTok.`)
  out.push(`Seconds per page (redact, scale, API call): mean ${(okCalls.reduce((n, c) => n + c.ms, 0) / 1000 / Math.max(1, okCalls.length)).toFixed(1)}, max ${(Math.max(0, ...okCalls.map((c) => c.ms)) / 1000).toFixed(1)}.`)
  if (stopped) out.push(`Budget stop: ${stopped}.`)
  out.push('')
  for (const split of ['tune', 'holdout', 'extra'] as const) {
    const rs = results.filter((r) => r.split === split)
    if (!rs.length) continue
    out.push(
      `## ${split}`,
      '',
      '| sample | run | rows | missed | wrong (brackets only) | correct | spurious | accuracy | strict caught/missed/false | loose caught/missed/false | synthetic digit strict/loose/n | synthetic unit strict/loose/n | s |',
      '|---|---|---|---|---|---|---|---|---|---|---|---|---|'
    )
    for (const s of rs)
      for (const r of s.runs) {
        if (!r.ok) {
          out.push(`| ${s.id} | ${r.run} | ${s.truthRows} | failed: ${r.error} | | | | | | | | | |`)
          continue
        }
        const errs = [...r.wrong, ...r.spurious]
        const y = r.synthetic
        out.push(
          `| ${s.id} | ${r.run} | ${s.truthRows} | ${r.missed.length} | ${r.wrong.length} (${r.wrong.filter((w) => w.bracketsOnly).length}) | ${r.correct} | ${r.spurious.length} | ${((100 * r.correct) / s.truthRows).toFixed(1)}% | ${errs.filter((e) => e.strict).length}/${errs.filter((e) => !e.strict).length}/${r.falseStrict.length} | ${errs.filter((e) => e.loose).length}/${errs.filter((e) => !e.loose).length}/${r.falseLoose.length} | ${y.digit.strict}/${y.digit.loose}/${y.digit.n} | ${y.unit.strict}/${y.unit.loose}/${y.unit.n} | ${r.seconds.toFixed(0)} |`
        )
      }
    out.push('')
  }
  out.push('## Details per sample', '')
  for (const s of results) {
    out.push(`### ${s.id} (${s.split}, ${s.truthRows} rows on ${s.pages} image page(s))`, '')
    for (const r of s.redaction) out.push(`- Redaction, page ${r.page}: OCR of the original page finds ${r.before.join(', ') || 'nothing'}; OCR of the image sent finds ${r.after.join(', ') || 'nothing'}.`)
    for (const r of s.runs) {
      if (!r.ok) {
        out.push(`- Run ${r.run}: failed (${r.error}).`)
        continue
      }
      out.push(`- Run ${r.run}: ${r.correct} correct, ${r.missed.length} missed, ${r.wrong.length} wrong, ${r.spurious.length} spurious, ${r.seconds.toFixed(0)} s.${r.previousDates.length ? ` Previous-column dates read: ${r.previousDates.join(', ')}.` : ''}`)
      for (const m of r.missed) out.push(`  - missed: ${m}`)
      for (const w of r.wrong) out.push(`  - wrong${w.bracketsOnly ? ' (range brackets only)' : ''}: ${w.label}: printed [${w.printed}] AI [${w.ai}] (${w.fields.join('; ')}); OCR at value "${w.ocr}"; strict ${w.strict ? 'CAUGHT' : 'missed'}, loose ${w.loose ? 'CAUGHT' : 'missed'}`)
      for (const w of r.spurious) out.push(`  - spurious: ${w.label} = ${w.value}; OCR "${w.ocr}"; strict ${w.strict ? 'CAUGHT' : 'missed'}, loose ${w.loose ? 'CAUGHT' : 'missed'}`)
      for (const f of r.falseStrict) out.push(`  - strict false alarm: ${f}`)
      for (const f of r.falseLoose) out.push(`  - loose false alarm: ${f}`)
      for (const m of r.synthetic.missedStrict) out.push(`  - synthetic misread not caught by strict: ${m}`)
    }
    if (s.disagreements.length) for (const d of s.disagreements) out.push(`- run-to-run: ${d}`)
    else if (s.runs.filter((r) => r.ok).length >= 2) out.push('- run-to-run: identical')
    out.push('')
  }
  out.push('## Calls', '', '| sample | page | run | status | input | output | $ | s |', '|---|---|---|---|---|---|---|---|')
  for (const c of calls) out.push(`| ${c.sample} | ${c.page} | ${c.run} | ${c.status}${c.error ? ` ${c.error}` : ''} | ${c.inputTokens} | ${c.outputTokens} | ${c.cost.toFixed(3)} | ${(c.ms / 1000).toFixed(1)} |`)
  return out.join('\n') + '\n'
}
