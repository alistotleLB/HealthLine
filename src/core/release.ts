// Release pieces with no I/O: version order, CHANGELOG.md entries, update release notes as plain items, and what the
// app shows when it opens (the first-run tour on a fresh install, What's new once after an update, otherwise nothing).

export interface ChangelogEntry {
  version: string
  items: string[]
}

/** The only line a fix-only release has (Ali's release-notes rule). */
export const STABILITY_LINE = 'General performance and stability improvements.'

function parts(v: string): number[] | null {
  const m = /^v?(\d+)\.(\d+)\.(\d+)/.exec(v.trim())
  return m ? [Number(m[1]), Number(m[2]), Number(m[3])] : null
}

export function isVersion(v: string): boolean {
  return parts(v) !== null
}

/** Negative when a is older than b, 0 when the same, positive when newer. Text that is not a version sorts oldest. */
export function compareVersions(a: string, b: string): number {
  const pa = parts(a)
  const pb = parts(b)
  if (!pa || !pb) return (pa ? 1 : 0) - (pb ? 1 : 0)
  for (let i = 0; i < 3; i++) if (pa[i] !== pb[i]) return pa[i] - pb[i]
  return 0
}

/**
 * CHANGELOG.md as entries, in file order (newest first). A version heading is "## 0.14.0", optionally followed by
 * anything ("(unreleased)", a date). Items are "- " lines; an indented line continues the item above it.
 */
export function parseChangelog(md: string): ChangelogEntry[] {
  const out: ChangelogEntry[] = []
  let cur: ChangelogEntry | null = null
  for (const raw of md.split(/\r?\n/)) {
    const heading = /^##\s+v?(\d+\.\d+\.\d+)\b/.exec(raw)
    if (heading) {
      cur = { version: heading[1], items: [] }
      out.push(cur)
      continue
    }
    if (/^#{1,2}\s/.test(raw)) {
      cur = null
      continue
    }
    if (!cur) continue
    const item = /^[-*]\s+(.*)$/.exec(raw)
    if (item) cur.items.push(item[1].trim())
    else if (/^\s+\S/.test(raw) && cur.items.length > 0) cur.items[cur.items.length - 1] += ' ' + raw.trim()
  }
  return out
}

/** Entries newer than `since` (all of them when null) up to and including `current`, newest first. */
export function entriesBetween(entries: ChangelogEntry[], since: string | null, current: string): ChangelogEntry[] {
  return entries
    .filter((e) => compareVersions(e.version, current) <= 0 && (since === null || compareVersions(e.version, since) > 0))
    .sort((a, b) => compareVersions(b.version, a.version))
}

const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", '#39': "'", nbsp: ' ' }

function plain(html: string): string {
  return html
    .replace(/<[^>]*>/g, '')
    .replace(/&(#\d+|#x[0-9a-f]+|[a-z]+);/gi, (m, name: string) => {
      const known = ENTITIES[name.toLowerCase()]
      if (known !== undefined) return known
      const code = /^#x/i.test(name) ? parseInt(name.slice(2), 16) : name.startsWith('#') ? parseInt(name.slice(1), 10) : NaN
      // An out-of-range number (fromCodePoint would throw) is left as written.
      return Number.isInteger(code) && code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : m
    })
    .replace(/\*\*(.+?)\*\*/g, '$1')
    .replace(/\s+/g, ' ')
    .trim()
}

/**
 * An update's release notes (electron-updater gives the GitHub release body as HTML, as markdown, or per version) as
 * plain items: the list items when there are any, otherwise the non-heading lines. Never more than `max` items.
 */
export function releaseNoteItems(notes: string | { version: string; note: string | null }[] | null | undefined, max = 8): string[] {
  if (!notes) return []
  const text = Array.isArray(notes) ? notes.map((n) => n.note ?? '').join('\n') : notes
  const li = [...text.matchAll(/<li[^>]*>([\s\S]*?)<\/li>/gi)].map((m) => plain(m[1])).filter(Boolean)
  if (li.length > 0) return li.slice(0, max)
  const lines = text
    .replace(/<\/(p|h\d|div)>|<br\s*\/?>/gi, '\n')
    .split(/\r?\n/)
    .filter((l) => !/^\s*(#|<h\d)/i.test(l))
    .map((l) => plain(l.replace(/^\s*[-*]\s+/, '')))
    .filter(Boolean)
  return lines.slice(0, max)
}

export type IntroShow = 'tour' | 'whats-new' | 'none'

/**
 * What the app shows when it opens. `lastSeen` is the version that last opened with this data (null before 0.15.0
 * recorded it); `hasProfiles` tells a fresh install from an older version's data. The tour shows only on a fresh
 * install, never after an update; What's new shows once when a newer version opens on older data.
 */
export function introToShow(input: { lastSeen: string | null; current: string; hasProfiles: boolean; tourDone: boolean }): IntroShow {
  const { lastSeen, current, hasProfiles, tourDone } = input
  if (lastSeen === null) {
    // A profile with no version recorded is data from before 0.15.0, unless the tour was done (1.3.0: a fresh install
    // records the version only once the tour can show, so a profile made in the welcome step comes first).
    if (hasProfiles) return tourDone ? 'none' : 'whats-new'
    return tourDone ? 'none' : 'tour'
  }
  return compareVersions(current, lastSeen) > 0 ? 'whats-new' : 'none'
}
