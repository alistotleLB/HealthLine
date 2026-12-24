// Stage 6 part 3: one search across everything (BUILD.md section 4): confirmed results, lab reports, timeline
// entries (medicines, measurements, symptoms, illnesses, doctor's notes) and documents. Same rules as the Documents
// search (src/core/search.ts): case and accents ignored, every word typed must appear, numbers match whole numbers.
// Only confirmed results on confirmed reports are searched. Every hit says where it opens.
import { dayOf } from '../../core/days'
import { outsideWords } from '../../core/format'
import { dayWords, findExcerpt, matchesAll, queryWords, wordsIn } from '../../core/search'
import type { MeasurementKind, SearchGroup, SearchHit, SearchResultLine, SearchView, TimelineEntry, TimelineReport } from '../../shared/types'
import type { ConfirmedResult, Store } from '../db/store'
import { measureOf, printedDecimals, reportedStatus, resultInterval } from './history'
import { DOCUMENT_KINDS, searchDocuments } from './documents'
import { buildTimeline } from './timeline'

/** Hits shown per group; the group's total is always the true number. */
export const SEARCH_GROUP_LIMIT = 50
/** Results listed under one test hit. */
const RESULTS_PER_TEST = 3

export { dayWords }

const KIND_WORDS: Record<TimelineEntry['kind'], string> = {
  lab_report: 'lab report',
  medicine: 'medicine',
  supplement: 'supplement',
  measurement: 'measurement',
  symptom: 'symptom',
  illness: 'illness',
  note: "doctor's note doctors note",
  document: 'document'
}

const newestFirst = (a: { date: string | null }, b: { date: string | null }): number => ((a.date ?? '') < (b.date ?? '') ? 1 : (a.date ?? '') > (b.date ?? '') ? -1 : 0)

function group(key: SearchGroup['key'], hits: SearchHit[]): SearchGroup {
  return { key, hits: hits.slice(0, SEARCH_GROUP_LIMIT), total: hits.length }
}

/** The texts a value may be typed as: as stored (corrections included) with and without its printed decimals, and as
 *  printed only while the printed text still says the same number (a corrected 400 -> 140 is not found by "400"). */
function valueTexts(r: ConfirmedResult): string[] {
  const m = measureOf(r)
  const out = !m || printedDecimals(r.reportedText, m.value) !== null ? [r.reportedText] : []
  if (m) {
    out.push(String(m.value))
    if (m.decimals != null && m.decimals >= 0 && m.decimals <= 6) out.push(m.value.toFixed(m.decimals))
  }
  return out
}

// ---------- results and lab reports ----------

function searchResults(store: Store, profileId: string, words: string[], reportCounts: Map<string, Pick<TimelineReport, 'results' | 'high' | 'low' | 'partlyHigh' | 'partlyLow'>>): SearchHit[] {
  const tests = store.listTests()
  const testOrder = new Map(tests.map((t, i) => [t.id, i]))
  const testById = new Map(tests.map((t) => [t.id, t]))
  const reports = store.listReports(profileId, 'confirmed') // newest first
  const reportText = new Map(
    reports.map((p) => [
      p.id,
      [p.labName, p.labLocation, 'lab report', p.sourceKind === 'manual' ? 'added by hand' : null, ...dayWords(dayOf(p.collectedAt)), ...dayWords(p.reportDate ? dayOf(p.reportDate) : null)]
    ])
  )

  // Lab reports: found by their own details (lab, place, dates). Opening one shows the report with its page.
  const reportHits: SearchHit[] = []
  for (const p of reports) {
    if (!matchesAll(reportText.get(p.id)!, words)) continue
    const c = reportCounts.get(p.id) ?? { results: 0, high: 0, low: 0 }
    const flags = outsideWords(c).join(', ')
    reportHits.push({
      key: `report:${p.id}`,
      kind: 'report',
      title: p.labName,
      date: dayOf(p.collectedAt),
      detail: [`${c.results} ${c.results === 1 ? 'result' : 'results'}`, flags || null, p.sourceKind === 'manual' ? 'added by hand' : null].filter(Boolean).join(' · '),
      excerpt: null,
      results: [],
      count: c.results,
      open: { to: 'report', reportId: p.id }
    })
  }

  // Tests: a result matches when every word is in it or its report, and at least one word is the result's own
  // (its test, value, unit, note), so "2025" or a lab's name alone lists reports, not every test on them, while
  // "12" still finds a result of 12 on a report dated the 12th.
  const byTest = new Map<string, { title: string; testId: string | null; order: number; all: number; hits: ConfirmedResult[] }>()
  for (const r of store.confirmedResults(profileId)) {
    const key = r.testId ?? `unmatched:${r.reportedName.toLowerCase()}`
    const t = r.testId ? testById.get(r.testId) : undefined
    let g = byTest.get(key)
    if (!g) {
      g = { title: t ? t.name : r.reportedName, testId: t ? t.id : null, order: t ? testOrder.get(t.id)! : 1e9, all: 0, hits: [] }
      byTest.set(key, g)
    }
    g.all++
    const rep = reportText.get(r.reportId) ?? []
    const status = reportedStatus(r)
    // "high" / "low" find results outside their range, the same words the result shows.
    const partly = resultInterval(r)?.partly
    const statusWord = partly ? (partly === 'above' ? 'partly high' : 'partly low') : status === 'high' ? 'high' : status === 'low' ? 'low' : status === 'normal' ? 'in range' : null
    const own = [t?.name, ...(t?.aliases.map((a) => a.text) ?? []), t?.category, r.reportedName, ...valueTexts(r), r.unit, r.qualitative, r.note, r.specimen, r.method, statusWord]
    if (!wordsIn(own, words).length) continue
    if (matchesAll([...own, ...rep], words)) g.hits.push(r)
  }
  const testHits: { order: number; hit: SearchHit }[] = []
  for (const [key, g] of byTest) {
    if (!g.hits.length) continue
    const newest = [...g.hits].sort((a, b) => (a.collectedAt < b.collectedAt ? 1 : a.collectedAt > b.collectedAt ? -1 : 0))
    const lines: SearchResultLine[] = newest.slice(0, RESULTS_PER_TEST).map((r) => {
      const m = measureOf(r)
      return {
        resultId: r.id,
        reportId: r.reportId,
        date: dayOf(r.collectedAt),
        labName: r.labName,
        measure: m,
        text: m ? null : (r.qualitative ?? r.reportedText),
        interval: resultInterval(r),
        status: reportedStatus(r)
      }
    })
    const n = g.hits.length
    testHits.push({ order: g.order, hit: {
      key: `test:${key}`,
      kind: 'test',
      title: g.title,
      date: lines[0].date,
      detail: n === g.all ? `${n} ${n === 1 ? 'result' : 'results'}` : `${n} of ${g.all} results`,
      excerpt: null,
      results: lines,
      count: n,
      // A test outside the catalogue has no history page; its newest matching report opens instead.
      open: g.testId ? { to: 'history', testId: g.testId } : { to: 'report', reportId: newest[0].reportId }
    } })
  }
  testHits.sort((a, b) => a.order - b.order || a.hit.title.localeCompare(b.hit.title))
  return [...testHits.map((t) => t.hit), ...reportHits]
}

// ---------- timeline ----------

function searchTimeline(view: ReturnType<typeof buildTimeline>, words: string[]): SearchHit[] {
  const hits: SearchHit[] = []
  const entryText = (e: TimelineEntry, extra: (string | null)[] = []): (string | null)[] => [e.title, e.detail, KIND_WORDS[e.kind], ...dayWords(e.date), ...extra]

  // Medicines and supplements: one hit each, when one of its entries (start, dose change, stop) with the medicine's
  // note holds every word, so a dose and a date never match from two different entries. It opens the oldest such
  // entry: "omeprazole" opens the start, "2000 IU" the change to 2000 IU.
  for (const m of view.medicines) {
    const es = view.entries.filter((e) => e.ref.type === 'medicine' && e.ref.medicineId === m.id).sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0))
    const best = es.find((e) => matchesAll(entryText(e, [m.note]), words))
    if (!best) continue
    const inNote = m.note ? words.filter((w) => !wordsIn(entryText(best), [w]).length) : []
    const ex = inNote.length && m.note ? findExcerpt(m.note, inNote, 48) : null
    hits.push({
      key: `med:${m.id}`,
      kind: m.kind,
      title: m.name,
      date: best.date,
      detail: best.detail,
      excerpt: ex ? { ...ex, page: null } : null,
      results: [],
      count: es.length,
      open: { to: 'timeline', entryKey: best.key }
    })
  }

  // Measurements: when every measurement of a kind matches ("weight"), one hit opens its chart; otherwise each
  // matching measurement opens its row.
  const kinds = new Map<MeasurementKind, TimelineEntry[]>()
  for (const e of view.entries) {
    if (e.ref.type !== 'measurement') continue
    const list = kinds.get(e.ref.measurementKind)
    if (list) list.push(e)
    else kinds.set(e.ref.measurementKind, [e])
  }
  for (const [kind, es] of kinds) {
    const match = es.filter((e) => matchesAll(entryText(e), words)) // newest first, as in the view
    if (!match.length) continue
    if (match.length === es.length && es.length > 1) {
      hits.push({
        key: `measurements:${kind}`,
        kind: 'measurements',
        title: es[0].title,
        date: es[0].date,
        detail: `${es.length} measurements · latest ${es[0].detail ?? ''}`.trim(),
        excerpt: null,
        results: [],
        count: es.length,
        open: { to: 'measurement', kind }
      })
    } else
      for (const e of match)
        hits.push({ key: e.key, kind: 'measurement', title: e.title, date: e.date, detail: e.detail, excerpt: null, results: [], count: 1, open: { to: 'timeline', entryKey: e.key } })
  }

  // Symptoms, illnesses and doctor's notes: one hit each; a word found only in the details shows with its excerpt.
  const events = new Map(view.events.map((e) => [e.id, e]))
  for (const e of view.entries) {
    if (e.ref.type !== 'event') continue
    const ev = events.get(e.ref.eventId)
    if (!ev) continue
    const own = [ev.title, KIND_WORDS[ev.kind], ...dayWords(ev.startsOn), ...dayWords(ev.endsOn)]
    if (!matchesAll([...own, ev.details], words)) continue
    const span = ev.kind === 'note' ? null : (e.detail?.split(' · ')[0] ?? null)
    const need = words.filter((w) => !wordsIn(own, [w]).length)
    const ex = ev.details ? findExcerpt(ev.details, need.length ? need : words, 60) : null
    hits.push({
      key: e.key,
      kind: ev.kind,
      title: ev.title,
      date: e.date,
      detail: span,
      // Short details are shown whole; long ones around the first word found.
      excerpt: ev.details ? (ex ? { ...ex, page: null } : { before: '', match: '', after: ev.details.length > 140 ? ev.details.slice(0, 140).trimEnd() + '…' : ev.details, page: null }) : null,
      results: [],
      count: 1,
      open: { to: 'timeline', entryKey: e.key }
    })
  }
  return hits.sort(newestFirst)
}

// ---------- documents ----------

function searchDocs(store: Store, profileId: string, query: string): SearchHit[] {
  const docs = new Map(store.listDocuments(profileId).map((d) => [d.id, d]))
  const hits: SearchHit[] = []
  for (const h of searchDocuments(store, profileId, query)) {
    const d = docs.get(h.documentId)
    if (!d) continue
    const kind = DOCUMENT_KINDS.find((k) => k.kind === d.kind)
    hits.push({
      key: `doc:${d.id}`,
      kind: kind ? kind.kind : 'other',
      title: d.title,
      date: d.datedOn,
      detail: [kind?.label ?? 'Other', d.author].filter(Boolean).join(' · '),
      excerpt: h.inText ? { ...h.inText.excerpt, page: h.inText.page } : null,
      results: [],
      count: 1,
      open: { to: 'document', documentId: d.id }
    })
  }
  return hits.sort(newestFirst)
}

/** Everything in the profile's records that matches every word typed, in three groups (results, timeline, documents). */
export function searchEverything(store: Store, profileId: unknown, query: unknown): SearchView {
  if (typeof profileId !== 'string' || !store.getProfile(profileId)) throw new Error('That profile does not exist.')
  if (typeof query !== 'string' || query.length > 200) throw new Error('Type at most 200 characters to search.')
  const words = queryWords(query)
  const reading = store.listDocuments(profileId).filter((d) => d.textState === 'reading').length
  if (!words.length) return { profileId, query, words, groups: [group('results', []), group('timeline', []), group('documents', [])], documentsReading: reading }
  const timeline = buildTimeline(store, profileId)
  const counts = new Map(timeline.reports.map((r) => [r.reportId, r]))
  return {
    profileId,
    query,
    words,
    groups: [group('results', searchResults(store, profileId, words, counts)), group('timeline', searchTimeline(timeline, words)), group('documents', searchDocs(store, profileId, query))],
    documentsReading: reading
  }
}
