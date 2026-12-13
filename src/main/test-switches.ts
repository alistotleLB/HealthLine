// HEALTHLINE_* environment switches are for tests and development (the stand-in AI model, a fixed "today", the
// update stand-in, OCR tuning, no relaunch after a restore...). The packaged app ignores them all, so nothing on a
// user's computer can switch HealthLine into a test mode. HEALTHLINE_DATA_DIR is kept: it only chooses where the
// data folder is, and changes no behaviour.
// No electron import: unit tests run this in plain Node.

const KEPT = new Set(['HEALTHLINE_DATA_DIR'])

export function scrubTestSwitches(env: NodeJS.ProcessEnv, isPackaged: boolean): void {
  if (!isPackaged) return
  for (const key of Object.keys(env)) if (key.toUpperCase().startsWith('HEALTHLINE_') && !KEPT.has(key.toUpperCase())) delete env[key]
}
