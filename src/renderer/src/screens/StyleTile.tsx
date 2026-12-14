// Style tile (#/style-tile): every text size, the colour tokens, one table row in each state,
// the ruler variants, pills and buttons. All values are invented samples.
import { useState } from 'react'
import { ArrowLeft, ChevronRight, FileText, RefreshCw, Upload, User } from 'lucide-react'
import { rulerGeometry } from '../../../core/ruler'
import type { RangeStatus, RefRange } from '../../../shared/types'
import { rangeStatus } from '../../../core'
import { parseRange } from '../../../core/parse'
import { Dialog } from '../components/Dialog'
import { RulerSvg } from '../components/Ruler'
import { ChangeCell, RateCell, ResultRowView, TableHead, changeWords, type ForcedState } from '../components/ResultsTable'
import { changeQuality, rateConcern } from '../../../core/concern'
import { StatusPill } from '../components/StatusPill'
import { TEST_ICON_KEYS, TestIcon } from '../components/TestIcon'
import { TrendChart } from '../components/TrendChart'
import { trendSentence } from '../components/SideColumn'
import { SAMPLE_DATES, SAMPLE_SEEDS, buildSampleRow } from '../samples/syntheticResults'

const seed = (id: string) => SAMPLE_SEEDS.find((s) => s.id === id)!

const STATE_ROWS: { label: string; row: ReturnType<typeof buildSampleRow>; selected: boolean; forced?: ForcedState }[] = [
  { label: 'Normal', row: buildSampleRow(seed('haemoglobin')), selected: false },
  { label: 'Hover', row: buildSampleRow(seed('glucose-fasting')), selected: false, forced: 'hover' },
  { label: 'Selected', row: buildSampleRow(seed('ferritin')), selected: true },
  { label: 'Keyboard focus (selected row with focus)', row: buildSampleRow(seed('tsh')), selected: true, forced: 'focus' },
  { label: 'Out of range, high', row: buildSampleRow(seed('ldl')), selected: false },
  { label: 'Out of range, low', row: buildSampleRow(seed('vitamin-d')), selected: false },
  {
    label: 'Bounded value',
    row: buildSampleRow({
      id: 'troponin-i',
      name: 'Troponin I, high-sensitivity',
      description: 'Heart muscle protein',
      icon: 'heart',
      unit: 'ng/mL',
      range: '< 0.04',
      values: [null, null, 0.01, 0.02, 0.01],
      latestComparator: '<'
    }),
    selected: false
  },
  { label: 'Calculated', row: buildSampleRow(seed('egfr')), selected: false }
]


const NO_RANGE_ROW = buildSampleRow({
  id: 'no-range',
  name: 'Sample test without a range',
  description: 'Invented',
  icon: 'droplet',
  unit: 'U/L',
  range: '',
  values: [12, 14, 13, 15, 18]
})

const CHANGE_SAMPLES: { label: string; row: ReturnType<typeof buildSampleRow> }[] = [
  { label: 'Better: moving away from the edges', row: buildSampleRow(seed('triglycerides')) },
  { label: 'Worse: moving toward an edge', row: buildSampleRow(seed('glucose-fasting')) },
  { label: 'Better: back toward the range', row: buildSampleRow(seed('vitamin-d')) },
  { label: 'Worse: further outside', row: buildSampleRow(seed('ldl')) },
  { label: 'Neutral: no lab range', row: NO_RANGE_ROW }
]

const RATE_SAMPLES: { label: string; row: ReturnType<typeof buildSampleRow> }[] = [
  { label: 'Concerning: falling toward the lower limit', row: buildSampleRow(seed('ferritin')) },
  { label: 'Concerning: above the range and rising', row: buildSampleRow(seed('ldl')) },
  { label: 'Not concerning', row: buildSampleRow(seed('tsh')) },
  { label: 'Too few results', row: buildSampleRow(seed('hba1c')) }
]

function rulerSample(label: string, value: number, comparator: '<' | '>' | null, unit: string, rangeText: string) {
  const ref: RefRange | null = parseRange(rangeText)
  const status: RangeStatus = rangeStatus(value, comparator, ref)
  return { label, geometry: rulerGeometry({ value, comparator, unit, ref, status }) }
}

const RULERS = [
  rulerSample('In range, middle', 160, null, 'ng/mL', '30 - 400'),
  rulerSample('In range, near the lower limit', 38, null, 'ng/mL', '30 - 400'),
  rulerSample('In range, near the upper limit', 96, null, 'mg/dL', '70 - 99'),
  rulerSample('High', 142, null, 'mg/dL', '70 - 130'),
  rulerSample('Low', 24, null, 'ng/mL', '30 - 100'),
  rulerSample('Lower-open range (< 150)', 118, null, 'mg/dL', '< 150'),
  rulerSample('Upper-open range (> 40)', 47, null, 'mg/dL', '> 40'),
  rulerSample('High against a lower-open range', 142, null, 'mg/dL', '< 130'),
  rulerSample('Bounded value < 0.01', 0.01, '<', 'ng/mL', '< 0.04'),
  rulerSample('Bounded value > 90', 90, '>', 'mL/min/1.73 m²', '> 60'),
  rulerSample('No lab range', 18, null, 'U/L', '')
]

const TYPE: { token: string; px: number; sample: string; cls: string }[] = [
  { token: '--fs-masthead', px: 46, sample: '28', cls: 'tile-type-masthead' },
  { token: '--fs-big', px: 34, sample: '38 ng/mL', cls: 'tile-type-big' },
  { token: '--fs-title', px: 24, sample: 'Laboratoire Al-Manara, Beirut', cls: 'tile-type-title' },
  { token: '--fs-value', px: 20, sample: '13.9 g/dL · HealthLine', cls: 'tile-type-value' },
  { token: '--fs-body', px: 15, sample: 'Body and table text: Glucose, fasting 0.70 – 1.30. Łukasz Wiśniewski, Çağrı Öztürk.', cls: 'tile-type-body' },
  { token: '--fs-caption', px: 13, sample: 'Units and captions: 5 results · 29 mo. Never smaller than 13 px.', cls: 'tile-type-caption' }
]

const COLOURS: { token: string; hex: string; use: string }[] = [
  { token: '--paper', hex: '#F3F4F0', use: 'Page background' },
  { token: '--panel', hex: '#FFFFFF', use: 'Panels and table' },
  { token: '--header', hex: '#151922', use: 'Header bar' },
  { token: '--ink', hex: '#111315', use: 'Text, rules, secondary buttons' },
  { token: '--muted', hex: '#555A5F', use: 'Units, captions' },
  { token: '--signal', hex: '#FFD21F', use: 'Selected, current, main action' },
  { token: '--signal-pale', hex: '#FFF6D1', use: 'Selected row fill' },
  { token: '--signal-edge', hex: '#E8B800', use: 'Selected row outline, trend line' },
  { token: '--alarm', hex: '#B42A18', use: 'Outside, or moving toward a range edge (with a word or arrow)' },
  { token: '--alarm-pale', hex: '#FBE8E4', use: 'High / Low pill' },
  { token: '--ok', hex: '#1E6B3A', use: 'In range text, change moving away from the edges' },
  { token: '--ok-pale', hex: '#E4F2E7', use: 'In range pill' },
  { token: '--track', hex: '#E3E6E8', use: 'Ruler track' },
  { token: '--band', hex: '#9FD2AA', use: 'Ruler: middle of the lab range' },
  { token: '--zone-near', hex: '#F2B35B', use: 'Ruler: nearing a concerning edge (gradual)' },
  { token: '--zone', hex: '#E05A47', use: 'Ruler: beyond a concerning edge' },
  { token: '--chart-ok', hex: '#E3F2E6', use: 'Trend chart: middle of the lab range' },
  { token: '--chart-near', hex: '#FBE2B6', use: 'Trend chart: nearing an edge' },
  { token: '--chart-out', hex: '#F8D5CD', use: 'Trend chart: beyond an edge' },
  { token: '--ai-pale', hex: '#F1EEFB', use: 'AI summary box' }
]

export function StyleTile({ onBack }: { onBack: () => void }) {
  const [dialog, setDialog] = useState(false)
  const chartRow = buildSampleRow(seed('ferritin'))
  return (
    <div className="page-wide style-tile">
      <div className="tile-head">
        <h1 className="lab-name">Style tile</h1>
        <button type="button" className="btn btn-secondary" onClick={onBack}>
          <ArrowLeft aria-hidden="true" size={18} />
          Back to latest results
        </button>
      </div>
      <p className="caption">Invented sample values. Collected {SAMPLE_DATES.length} times between Jun 2024 and Nov 2026.</p>

      <section className="panel tile-section" aria-labelledby="tile-type">
        <h2 id="tile-type" className="section-title">
          Text sizes (Inter 400, 500, 600, 700)
        </h2>
        <dl className="tile-type">
          {TYPE.map((t) => (
            <div key={t.token} className="tile-type-row">
              <dt className="caption">
                {t.px} px <code>{t.token}</code>
              </dt>
              <dd className={t.cls}>{t.sample}</dd>
            </div>
          ))}
        </dl>
        <p className="tile-weights">
          <span style={{ fontWeight: 400 }}>Regular 400</span>
          <span style={{ fontWeight: 500 }}>Medium 500</span>
          <span style={{ fontWeight: 600 }}>Semibold 600</span>
          <span style={{ fontWeight: 700 }}>Bold 700</span>
          <span className="tile-tnum">Tabular 0123456789 · 1111.11</span>
          <span lang="ar" dir="rtl">
            فيريتين ٣٨
          </span>
        </p>
      </section>

      <section className="panel tile-section" aria-labelledby="tile-colours">
        <h2 id="tile-colours" className="section-title">
          Colour tokens
        </h2>
        <ul className="swatches">
          {COLOURS.map((c) => (
            <li key={c.token} className="swatch">
              <span className="swatch-chip" style={{ background: `var(${c.token})` }} />
              <span className="stack">
                <code>{c.token}</code>
                <span className="caption">
                  {c.hex} · {c.use}
                </span>
              </span>
            </li>
          ))}
        </ul>
      </section>

      <section className="panel tile-section" aria-labelledby="tile-rows">
        <h2 id="tile-rows" className="section-title">
          Table rows in each state
        </h2>
        <div className="table-scroll">
          <table className="results" aria-labelledby="tile-rows">
            <TableHead />
            <tbody>
              {STATE_ROWS.map((s) => (
                <ResultRowView key={s.label} row={s.row} reportDate={SAMPLE_DATES[4]} selected={s.selected} focusable={false} forced={s.forced} />
              ))}
            </tbody>
          </table>
        </div>
        <p className="caption">Rows top to bottom: {STATE_ROWS.map((s) => s.label.toLowerCase()).join(', ')}.</p>
      </section>

      <div className="tile-grid">
        <section className="panel tile-section" aria-labelledby="tile-change">
          <h2 id="tile-change" className="section-title">
            Change since the previous result
          </h2>
          <ul className="ruler-list">
            {CHANGE_SAMPLES.map((c) => (
              <li key={c.label} className="ruler-item tnum">
                <span className="ruler-name">{c.label}</span>
                <ChangeCell row={c.row} />
                <span className="caption">
                  {changeWords(changeQuality(c.row.previous!.measure, c.row.measure!, c.row.ref), c.row.status) ?? 'No colour: nothing to compare against'}
                </span>
              </li>
            ))}
          </ul>
        </section>

        <section className="panel tile-section" aria-labelledby="tile-rate">
          <h2 id="tile-rate" className="section-title">
            Rate per year
          </h2>
          <ul className="ruler-list">
            {RATE_SAMPLES.map((r) => (
              <li key={r.label} className="ruler-item tnum">
                <span className="ruler-name">{r.label}</span>
                <RateCell row={r.row} />
                <span className="caption">{rateConcern(r.row.rate, r.row.measure, r.row.ref).reason || 'Stays in ink'}</span>
              </li>
            ))}
          </ul>
        </section>
      </div>

      <div className="tile-grid">
        <section className="panel tile-section" aria-labelledby="tile-rulers">
          <h2 id="tile-rulers" className="section-title">
            Position in range
          </h2>
          <ul className="ruler-list">
            {RULERS.map((r) => (
              <li key={r.label} className="ruler-item">
                <span className="ruler-name">{r.label}</span>
                <RulerSvg geometry={r.geometry} />
                <span className="caption">{r.geometry.label}</span>
              </li>
            ))}
          </ul>
        </section>

        <section className="panel tile-section" aria-labelledby="tile-chart">
          <h2 id="tile-chart" className="section-title">
            Trend
          </h2>
          <TrendChart points={chartRow.history} refRange={chartRow.ref} unit="ng/mL" testName="Ferritin" />
          <p className="sentence">{trendSentence(chartRow, chartRow.history)}</p>
        </section>
      </div>

      <div className="tile-grid">
        <section className="panel tile-section" aria-labelledby="tile-pills">
          <h2 id="tile-pills" className="section-title">
            Pills, chips and icons
          </h2>
          <div className="tile-row">
            <StatusPill status="normal" />
            <StatusPill status="normal" check />
            <StatusPill status="high" />
            <StatusPill status="low" />
            <StatusPill status="unknown" />
          </div>
          <ul className="chips">
            <li className="chip">11 lab results</li>
            <li className="chip chip-alarm">2 outside lab range</li>
            <li className="chip">Previous report: 12 May 2026</li>
          </ul>
          <div className="tile-row">
            {TEST_ICON_KEYS.map((k) => (
              <span key={k} className="tile-icon" title={k}>
                <TestIcon icon={k} />
                <span className="caption">{k}</span>
              </span>
            ))}
          </div>
        </section>

        <section className="panel tile-section" aria-labelledby="tile-buttons">
          <h2 id="tile-buttons" className="section-title">
            Buttons
          </h2>
          <div className="tile-row">
            <button type="button" className="btn btn-primary" onClick={() => setDialog(true)}>
              <Upload aria-hidden="true" size={18} />
              Import reports
            </button>
            <button type="button" className="btn btn-secondary">
              <RefreshCw aria-hidden="true" size={18} />
              Try again
            </button>
            <button type="button" className="btn btn-ink">
              Review
            </button>
            <button type="button" className="link-button">
              Open the demo profile
            </button>
            <button type="button" className="btn btn-secondary" disabled>
              Not available
            </button>
          </div>
          <div className="tile-dark">
            <button type="button" className="btn btn-outline-light">
              <User aria-hidden="true" size={18} />
              Karim Haddad
            </button>
            <span className="nav-item is-current">Current nav item</span>
            <span className="nav-item">Other nav item</span>
          </div>
          <button type="button" className="row-button">
            <FileText aria-hidden="true" size={18} />
            <span>Open full history</span>
            <ChevronRight aria-hidden="true" size={18} className="row-button-chevron" />
          </button>
        </section>
      </div>

      {dialog && (
        <Dialog title="Importing arrives in Stage 1" onClose={() => setDialog(false)}>
          <p>This is the app's own dialog, used for every message. It never uses a system pop-up.</p>
        </Dialog>
      )}
    </div>
  )
}
