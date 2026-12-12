// Lab names: when two printed spellings are the same lab. Pure, no I/O.
// Same key (case, accents, punctuation and spacing aside) = the same lab, filed together without asking.
// Close names (they share most of their distinctive words) = maybe the same lab: Ali is asked once.

/** Lowercase, accents and punctuation removed, single spaces: "HILLSIDE  Lab." and "Hillside lab" share one key. */
export function labKey(name: string): string {
  return name
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[’'`]/g, ' ')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim()
    .replace(/\s+/g, ' ')
}

/** Words every lab name may carry; they say nothing about which lab it is. */
const GENERIC = new Set([
  'laboratory', 'laboratories', 'lab', 'labs', 'laboratoire', 'laboratoires', 'labo', 'medical', 'medicale', 'medicales',
  'analyses', 'analysis', 'analyse', 'clinical', 'clinique', 'clinic', 'diagnostic', 'diagnostics', 'diagnostique', 'center',
  'centre', 'centers', 'the', 'of', 'and', 'et', 'de', 'des', 'du', 'd', 'l', 'la', 'le', 'les', 'al', 'sal', 'sarl', 'ltd',
  'inc', 'group', 'groupe', 'biology', 'biologie', 'pathology', 'pathologie', 'hospital', 'hopital', 'polyclinic',
  'polyclinique', 'example', 'fictif', 'fictive', 'fictional', 'invented'
])

/** The words that tell one lab from another ("Hillside Example Medical Laboratory" -> hillside). */
export function distinctiveWords(name: string): string[] {
  return [...new Set(labKey(name).split(' ').filter((w) => w.length > 1 && !GENERIC.has(w) && !/^\d+$/.test(w)))]
}

/**
 * The known lab a new name most likely means, or null. Never returns a lab with the same key (those are simply the
 * same lab) or one in `distinct` (Ali said they differ). Close = the distinctive words of the shorter name are all in
 * the longer one, or they share at least two thirds of them.
 */
export function closeLab(name: string, known: string[], distinct: (a: string, b: string) => boolean = () => false): string | null {
  const key = labKey(name)
  const words = distinctiveWords(name)
  if (!key || words.length === 0) return null
  let best: { lab: string; score: number } | null = null
  for (const lab of known) {
    if (labKey(lab) === key || distinct(name, lab)) continue
    const other = distinctiveWords(lab)
    if (other.length === 0) continue
    const shared = words.filter((w) => other.includes(w)).length
    if (shared === 0) continue
    const short = Math.min(words.length, other.length)
    const score = shared / new Set([...words, ...other]).size
    if (shared === short || score >= 2 / 3) if (!best || score > best.score) best = { lab, score }
  }
  return best?.lab ?? null
}
