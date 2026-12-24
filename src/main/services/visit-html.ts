// The printed doctor-visit report: one A4 HTML page set that Electron prints to PDF (src/main/visit-pdf.ts).
// Pure: every value comes from pickVisitReport and is printed with the same formatting as the screens.
// All text is escaped; the page carries no script.
import { fmtDay } from '../../core/days'
import { fmtValue, rangeText, unitLabel } from '../../core/format'
import type { VisitReport, VisitTable } from '../../core/visit'
import type { VisitValue } from '../../shared/types'

export const VISIT_FOOTER_TEXT = 'Values as reported by the lab. Calculated values marked. This report does not diagnose.'

function esc(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;')
}

/** Electron's footer template: drawn in the bottom margin of every page, with the page numbers. */
export function visitFooterTemplate(): string {
  return `<div style="width:100%;margin:0 15mm;padding-top:2mm;border-top:0.5pt solid #cfd2ca;display:flex;justify-content:space-between;font-family:Inter,'Segoe UI',sans-serif;font-size:7.5pt;color:#555a5f;-webkit-print-color-adjust:exact"><span>${esc(VISIT_FOOTER_TEXT)}</span><span>Page <span class="pageNumber"></span> of <span class="totalPages"></span></span></div>`
}

const CSS = `
@page { size: A4; margin: 14mm 15mm 20mm 15mm; }
* { box-sizing: border-box; }
html { -webkit-print-color-adjust: exact; print-color-adjust: exact; }
body { margin: 0; font-family: Inter, 'Segoe UI', sans-serif; font-size: 9.5pt; line-height: 1.35; color: #111315; font-variant-numeric: tabular-nums; }
.top { display: flex; align-items: center; justify-content: space-between; padding-bottom: 3mm; border-bottom: 0.75pt solid #cfd2ca; }
.brand { display: flex; align-items: center; gap: 2mm; font-size: 12pt; font-weight: 700; }
.prepared { color: #555a5f; font-size: 8.5pt; }
h1 { font-size: 20pt; font-weight: 700; margin: 5mm 0 3mm; letter-spacing: -0.01em; }
.who { display: flex; flex-wrap: wrap; align-items: baseline; background: #f4f5f2; border-radius: 4px; padding: 2.5mm 4mm; margin-bottom: 2mm; }
.who > span { padding: 0 3.5mm; border-left: 0.75pt solid #cfd2ca; }
.who > span:first-child { padding-left: 0; border-left: 0; font-size: 11.5pt; font-weight: 700; }
h2 { font-size: 13pt; font-weight: 700; margin: 6mm 0 2mm; break-after: avoid; }
h3 { font-size: 10.5pt; font-weight: 600; margin: 4mm 0 1.5mm; break-after: avoid; }
ul.lines, ol.lines { list-style: none; margin: 0; padding: 0; }
.lines li { display: flex; gap: 4mm; justify-content: space-between; padding: 1.6mm 0; border-bottom: 0.5pt solid #e5e7e2; break-inside: avoid; }
.lines .text { flex: 1; padding-left: 4mm; text-indent: -4mm; }
.lines .text::before { content: '\\2022'; display: inline-block; width: 4mm; text-indent: 0; }
ol.lines .text { padding-left: 5mm; text-indent: -5mm; }
ol.lines .text::before { content: none; }
/* Inline blocks inherit the hanging indent above: reset it inside them. */
.num, .day { text-indent: 0; }
.num { display: inline-block; min-width: 5mm; font-weight: 600; }
.evidence { color: #555a5f; white-space: nowrap; }
.mark { color: #4b3a8c; font-weight: 700; }
.note { color: #555a5f; font-size: 8pt; margin: 1.5mm 0 0; }
.day { display: inline-block; min-width: 24mm; white-space: nowrap; }
.med { font-weight: 600; }
table { width: 100%; border-collapse: collapse; border: 0.75pt solid #cfd2ca; }
thead { display: table-header-group; }
tr { break-inside: avoid; }
th { background: #f4f5f2; text-align: right; font-size: 8pt; font-weight: 600; padding: 1.6mm 2mm; border-bottom: 0.75pt solid #cfd2ca; white-space: nowrap; }
th.test, td.test { text-align: left; }
td { padding: 1.6mm 2mm; border-bottom: 0.5pt solid #e5e7e2; text-align: right; vertical-align: top; }
td.test { font-weight: 600; min-width: 34mm; }
td.range { white-space: nowrap; }
td.flag, th.flag { text-align: left; width: 17mm; }
.v { display: block; }
.v b, .out { white-space: nowrap; }
.v b { font-size: 10pt; font-weight: 600; }
.u { color: #555a5f; font-size: 7pt; white-space: nowrap; }
.out { color: #b42a18; font-size: 7pt; }
.calc { display: inline-block; font-size: 7pt; font-weight: 500; color: #555a5f; border: 0.5pt solid #cfd2ca; border-radius: 3px; padding: 0 1mm; margin-left: 1mm; vertical-align: 1px; }
.pill { display: inline-block; font-size: 7.5pt; font-weight: 600; border-radius: 3px; padding: 0.3mm 1.2mm; white-space: nowrap; }
.pill.bad { color: #b42a18; background: #fbe8e4; }
.pill.ok { color: #1e6b3a; background: #e4f2e7; }
.none { color: #555a5f; }
.labflag { font-size: 7.5pt; font-weight: 600; white-space: nowrap; }
.labflag.critical { color: #b42a18; }
.empty { color: #555a5f; margin-top: 10mm; text-align: center; }
`

const LOGO =
  '<svg viewBox="0 0 32 32" width="22" height="22" aria-hidden="true"><circle cx="16" cy="16" r="15" fill="#1f8a86"/><path d="M6 17h5l2.5-6 4 11 2.8-7H26" fill="none" stroke="#fff" stroke-width="2.25" stroke-linecap="round" stroke-linejoin="round"/></svg>'

/** The lab's own critical mark, printed whatever HealthLine's status is (audit A19). */
function criticalHtml(v: VisitValue): string {
  return v.critical && v.labFlag ? `<span class="labflag critical">Lab: ${esc(v.labFlag)}</span>` : ''
}

function valueHtml(v: VisitValue): string {
  const side = v.status === 'high' || v.interval?.partly === 'above' ? '▲' : v.status === 'low' || v.interval?.partly === 'below' ? '▼' : ''
  const arrow = side ? ` <span class="out">${side}</span>` : ''
  if (v.interval) {
    const per = unitLabel(v.interval.unit)
    return `<span class="v"><b>${esc(v.qualitative ?? '')}</b>${per ? ` <span class="u">${esc(per)}</span>` : ''}${arrow}</span>`
  }
  if (!v.measure) return `<span class="v">${esc(v.qualitative ?? '—')}</span>`
  const unit = unitLabel(v.measure.unit)
  return `<span class="v"><b>${esc(fmtValue(v.measure))}</b>${unit ? ` <span class="u">${esc(unit)}</span>` : ''}${arrow}</span>`
}

function rangeHtml(v: VisitValue): string {
  if (!v.ref) return v.printedRange ? esc(v.printedRange) : '<span class="none">—</span>'
  const own = v.ownUnit && v.measure ? unitLabel(v.measure.unit) : ''
  return esc(rangeText(v.ref)) + (own ? ` <span class="u">${esc(own)}</span>` : '')
}

function flagHtml(v: VisitValue): string {
  const status = statusHtml(v)
  return v.critical ? `${status ? `${status}<br>` : ''}${criticalHtml(v)}` : status || (v.labFlag ? `<span class="labflag">Lab: ${esc(v.labFlag)}</span>` : '<span class="none">—</span>')
}

function statusHtml(v: VisitValue): string {
  if (v.interval?.partly) return `<span class="pill bad">${v.interval.partly === 'above' ? '▲ Partly high' : '▼ Partly low'}</span>`
  if (v.status === 'high') return '<span class="pill bad">▲ High</span>'
  if (v.status === 'low') return '<span class="pill bad">▼ Low</span>'
  if (v.status === 'normal') return '<span class="pill ok">In range</span>'
  // No range HealthLine can read: the lab's own flag as printed, without a colour HealthLine can't vouch for.
  return ''
}

function tableHtml(t: VisitTable): string {
  // Two reports on one day: the collection time tells them apart.
  const sameDay = (day: string): boolean => t.columns.filter((c) => c.day === day).length > 1
  const head = t.columns
    .map((c) => `<th>${esc(fmtDay(c.day))}${sameDay(c.day) && /T\d\d:\d\d/.test(c.collectedAt) ? `<br>${esc(c.collectedAt.slice(11, 16))}` : ''}</th>`)
    .join('')
  const rows = t.rows
    .map((r) => {
      const cells = r.cells.map((list) => `<td>${list.length ? list.map((v) => valueHtml(v) + (v === r.latest ? '' : criticalHtml(v))).join('') : '<span class="none">—</span>'}</td>`).join('')
      const name = `${esc(r.name)}${r.calculated ? '<span class="calc">Calculated</span>' : ''}`
      return `<tr><td class="test">${name}</td>${cells}<td class="range">${rangeHtml(r.latest)}</td><td class="flag">${flagHtml(r.latest)}</td></tr>`
    })
    .join('')
  return `<table><thead><tr><th class="test">Test</th>${head}<th>Lab range</th><th class="flag">Flag</th></tr></thead><tbody>${rows}</tbody></table>`
}

/** The whole printable page. `fontCss` holds the @font-face rules (embedded Inter), or '' to fall back to Segoe UI. */
export function renderVisitHtml(report: VisitReport, fontCss = ''): string {
  const sex = report.profile.sex === 'female' ? 'Female' : 'Male'
  const parts: string[] = []
  parts.push(
    `<header class="top"><span class="brand">${LOGO}HealthLine</span><span class="prepared">Prepared ${esc(fmtDay(report.preparedOn))} with HealthLine</span></header>`,
    '<h1>Visit report</h1>',
    `<div class="who"><span>${esc(report.profile.name)}</span><span>Born ${esc(fmtDay(report.profile.dateOfBirth))}</span><span>${sex}</span><span>Date range: ${esc(fmtDay(report.from))} – ${esc(fmtDay(report.to))}</span></div>`
  )

  if (report.keyChanges.length) {
    const items = report.keyChanges
      .map((k) => `<li><span class="text">${esc(k.text)}${k.ai ? ' <span class="mark">*</span>' : ''}</span><span class="evidence">${esc(k.evidence)}</span></li>`)
      .join('')
    parts.push(`<section><h2>Key changes</h2><ul class="lines">${items}</ul>`)
    if (report.keyChanges.some((k) => k.ai)) parts.push(`<p class="note"><span class="mark">*</span> Worded by AI from HealthLine's own findings. The counts and values are HealthLine's.</p>`)
    parts.push('</section>')
  }

  report.tables.forEach((t, i) => {
    parts.push(`<section>${i === 0 ? '<h2>Results</h2>' : '<h3>Earlier results</h3>'}${tableHtml(t)}</section>`)
  })

  if (report.medicineChanges.length) {
    const items = report.medicineChanges
      .map((m) => `<li><span class="text"><span class="day">${esc(fmtDay(m.day))}</span><span class="med">${esc(m.name)}</span> · ${esc(m.text)}</span></li>`)
      .join('')
    parts.push(`<section><h2>Medicine changes</h2><ul class="lines">${items}</ul></section>`)
  }

  if (report.questions.length) {
    const items = report.questions
      .map((q, i) => `<li><span class="text"><span class="num">${i + 1}.</span>${esc(q.text)}${q.ai ? ' <span class="mark">*</span>' : ''}</span></li>`)
      .join('')
    const note = report.questions.some((q) => q.ai) ? `<p class="note"><span class="mark">*</span> Drafted by AI (AI-generated) and not yet edited.</p>` : ''
    parts.push(`<section><h2>Your questions</h2><ol class="lines">${items}</ol>${note}</section>`)
  }

  if (report.empty) parts.push('<p class="empty">Nothing is ticked yet. Tick what to include in the checklist.</p>')

  return `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; font-src data:; img-src data:"><title>Visit report</title><style>${fontCss}${CSS}</style></head><body>${parts.join('')}</body></html>`
}
