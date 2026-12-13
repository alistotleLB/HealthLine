// Plain-text search shared by Documents and the search across everything. Case and accents are ignored
// ("echographie" finds "Échographie"); every word typed must appear. A number typed matches whole numbers only
// ("160" finds 160 and "160 mg", never 1600, 2160 or 16.0), because a wrong figure is worse than a missed one.
// Pure: no I/O.
import { fmtDay } from './days'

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

/** Folded text without the position map (fast: used for every match; the map is only built for excerpts and marks).
 *  Whole-string NFD then dropping marks gives the same letters as folding one character at a time. */
export function foldText(s: string): string {
  return s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase()
}

/** The ways a day may be typed: 2025-05-12, 12 May 2025, 12 December 2025, 12/05/2025, 12.05.2025. */
export function dayWords(day: string | null | undefined): string[] {
  if (!day) return []
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(day)
  if (!m) return [day]
  const [, y, mo, d] = m
  return [day, fmtDay(day), `${Number(d)} ${MONTHS[Number(mo) - 1]} ${y}`, `${d}/${mo}/${y}`, `${d}.${mo}.${y}`]
}

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December']

/** The words of a query, folded; empty when nothing searchable was typed. Every word counts (callers cap the length).
 *  A comma between digits is a decimal comma ("4,1" is one number), elsewhere it separates words. */
export function queryWords(q: string): string[] {
  return [...new Set(foldText(q).replace(/(\d),(?=\d)/g, '$1.').split(/[\s,;]+/).map((w) => w.trim()).filter(Boolean))]
}

const escapeRe = (w: string): string => w.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&')
const patterns = new Map<string, RegExp>()

/** Where a folded word first appears in folded text, at or after `from`; -1 if not. A word with figures keeps them
 *  whole at its edges: "160" and "160mg" never find 1160mg, "20/80" never finds 120/80, "16" never finds 16.0;
 *  a decimal point and comma between figures are the same ("4.1mg" finds "4,1mg"). */
function indexOfWord(hay: string, w: string, from = 0): number {
  if (!/\d/.test(w)) return hay.indexOf(w, from)
  let re = patterns.get(w)
  if (!re) {
    const body = escapeRe(w).replace(/(\d)\\?[.,](?=\d)/g, '$1[.,]')
    re = new RegExp(`${/^\d/.test(w) ? '(?<!\\d[.,]?)' : ''}${body}${/\d$/.test(w) ? '(?![.,]?\\d)' : ''}`, 'g')
    if (patterns.size > 200) patterns.clear()
    patterns.set(w, re)
  }
  re.lastIndex = from
  return re.exec(hay)?.index ?? -1
}

/** True when every word appears somewhere in the texts together. */
export function matchesAll(texts: (string | null | undefined)[], words: string[]): boolean {
  if (!words.length) return false
  const hay = foldText(texts.filter(Boolean).join('\n'))
  return words.every((w) => indexOfWord(hay, w) >= 0)
}

/** The words that appear in the texts (for deciding which words a field already explains). */
export function wordsIn(texts: (string | null | undefined)[], words: string[]): string[] {
  const hay = foldText(texts.filter(Boolean).join('\n'))
  return words.filter((w) => indexOfWord(hay, w) >= 0)
}

/** Text cut into plain and matched pieces, for marking where the words appear (original text kept). A word is marked
 *  where it starts a word ("d" marks "D3", not the d in "Started"); only when it never does, everywhere it appears. */
export function markWords(text: string, words: string[]): { text: string; hit: boolean }[] {
  if (!text) return []
  const f = fold(text)
  const marked = new Array<boolean>(text.length).fill(false)
  const startsWord = (i: number): boolean => i === 0 || !/[\p{L}\p{N}]/u.test(f.text[i - 1])
  for (const w of words) {
    if (!w) continue
    const all: number[] = []
    for (let i = indexOfWord(f.text, w); i >= 0; i = indexOfWord(f.text, w, i + 1)) all.push(i)
    const starts = all.filter(startsWord)
    for (const i of starts.length ? starts : all) {
      const s = f.at[i]
      const e = f.at[i + w.length - 1]
      for (let k = s; k <= e; k++) marked[k] = true
    }
  }
  const out: { text: string; hit: boolean }[] = []
  for (let i = 0; i < text.length; i++) {
    const last = out[out.length - 1]
    if (last && last.hit === marked[i]) last.text += text[i]
    else out.push({ text: text[i], hit: marked[i] })
  }
  return out
}

/** The first place any of the words appears in text, with up to `radius` characters each side, on whole words
 *  where possible and with line breaks as spaces. Null when none appears. */
export function findExcerpt(text: string, words: string[], radius = 60): Excerpt | null {
  const f = fold(text)
  let best: { start: number; len: number } | null = null
  for (const w of words) {
    const i = indexOfWord(f.text, w)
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
