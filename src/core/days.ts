// Whole-day dates (yyyy-mm-dd) for the timeline. Pure string and UTC arithmetic, so no time zone can move a day.
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']

function parts(day: string): [number, number, number] | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(day)
  if (!m) return null
  const y = Number(m[1])
  const mo = Number(m[2])
  const d = Number(m[3])
  const t = new Date(Date.UTC(y, mo - 1, d))
  if (t.getUTCFullYear() !== y || t.getUTCMonth() !== mo - 1 || t.getUTCDate() !== d) return null
  return [y, mo, d]
}

/** A real calendar day written yyyy-mm-dd. */
export function isDay(day: unknown): day is string {
  return typeof day === 'string' && parts(day) !== null
}

function fromUtc(t: Date): string {
  return `${t.getUTCFullYear()}-${String(t.getUTCMonth() + 1).padStart(2, '0')}-${String(t.getUTCDate()).padStart(2, '0')}`
}

export function addDays(day: string, n: number): string {
  const p = parts(day)
  if (!p) throw new Error(`Not a day: ${day}`)
  return fromUtc(new Date(Date.UTC(p[0], p[1] - 1, p[2] + n)))
}

export function monthStart(day: string): string {
  return `${day.slice(0, 7)}-01`
}

export function monthEnd(day: string): string {
  const p = parts(day)
  if (!p) throw new Error(`Not a day: ${day}`)
  return fromUtc(new Date(Date.UTC(p[0], p[1], 0)))
}

/** Days from a to b (b - a). */
export function daysBetween(a: string, b: string): number {
  const pa = parts(a)
  const pb = parts(b)
  if (!pa || !pb) throw new Error('Not a day')
  return Math.round((Date.UTC(pb[0], pb[1] - 1, pb[2]) - Date.UTC(pa[0], pa[1] - 1, pa[2])) / 86_400_000)
}

/** The day part of an ISO date-time as written ("2026-11-28T07:40:00" -> "2026-11-28"). */
export function dayOf(iso: string): string {
  return iso.slice(0, 10)
}

/** "12 May 2026" */
export function fmtDay(day: string): string {
  const p = parts(day)
  if (!p) return day
  return `${p[2]} ${MONTHS[p[1] - 1]} ${p[0]}`
}

/** "4–9 Jan 2026", "28 Dec 2025 – 3 Jan 2026", "since 4 Jan 2026" (no end). */
export function fmtDayRange(from: string, to: string | null): string {
  if (!to) return `since ${fmtDay(from)}`
  if (from === to) return fmtDay(from)
  const a = parts(from)
  const b = parts(to)
  if (!a || !b) return `${from} – ${to}`
  if (a[0] === b[0] && a[1] === b[1]) return `${a[2]}–${b[2]} ${MONTHS[b[1] - 1]} ${b[0]}`
  if (a[0] === b[0]) return `${a[2]} ${MONTHS[a[1] - 1]} – ${b[2]} ${MONTHS[b[1] - 1]} ${b[0]}`
  return `${fmtDay(from)} – ${fmtDay(to)}`
}

/** Today in the computer's own calendar. */
export function localToday(now: Date = new Date()): string {
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`
}
