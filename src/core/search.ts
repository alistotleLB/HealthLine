// Plain-text search shared by Documents (and later the search across everything). Case and accents are ignored
// ("echographie" finds "Échographie"); every word typed must appear. Pure: no I/O.

export interface Excerpt {
  before: string
  match: string
  after: string
}

/** Folded text (lower case, no accents) and, for each folded character, its index in the original. */
function fold(s: string): { text: string; at: number[] } {
  let text = ''
  const at: number[] = []
  for (let i = 0; i < s.length; i++) {
    const f = s[i].normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase()
    for (const c of f) {
      text += c
      at.push(i)
    }
  }
  return { text, at }
}

export function foldText(s: string): string {
  return fold(s).text
}

/** The words of a query, folded; empty when nothing searchable was typed. Every word counts (callers cap the length). */
export function queryWords(q: string): string[] {
  return [...new Set(foldText(q).split(/[\s,;]+/).map((w) => w.trim()).filter(Boolean))]
}

/** True when every word appears somewhere in the texts together. */
export function matchesAll(texts: (string | null | undefined)[], words: string[]): boolean {
  if (!words.length) return false
  const hay = foldText(texts.filter(Boolean).join('\n'))
  return words.every((w) => hay.includes(w))
}

/** The first place any of the words appears in text, with up to `radius` characters each side, on whole words
 *  where possible and with line breaks as spaces. Null when none appears. */
export function findExcerpt(text: string, words: string[], radius = 60): Excerpt | null {
  const f = fold(text)
  let best: { start: number; len: number } | null = null
  for (const w of words) {
    const i = f.text.indexOf(w)
    if (i >= 0 && (!best || i < best.start)) best = { start: i, len: w.length }
  }
  if (!best) return null
  const s = f.at[best.start]
  const e = f.at[best.start + best.len - 1] + 1
  let from = Math.max(0, s - radius)
  let to = Math.min(text.length, e + radius)
  // Cut on whitespace (spaces or line breaks) so no word is shown in part.
  if (from > 0) {
    for (let i = from; i < s; i++)
      if (/\s/.test(text[i])) {
        from = i + 1
        break
      }
  }
  if (to < text.length) {
    for (let i = to; i > e; i--)
      if (/\s/.test(text[i])) {
        to = i
        break
      }
  }
  const flat = (t: string) => t.replace(/\s+/g, ' ')
  return { before: (from > 0 ? '…' : '') + flat(text.slice(from, s)), match: flat(text.slice(s, e)), after: flat(text.slice(e, to)) + (to < text.length ? '…' : '') }
}
