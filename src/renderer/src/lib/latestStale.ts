// Latest keeps the results it loaded while another screen is open. A change made there that Latest shows too (a test's
// unit, two tests joined) marks them stale, and Latest reloads when it is opened again (audit A52).
let stale = false

export function markLatestStale(): void {
  stale = true
}

/** True once after a mark. */
export function latestIsStale(): boolean {
  const was = stale
  stale = false
  return was
}
