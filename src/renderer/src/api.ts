// The renderer's only door to data: window.healthline (src/shared/api.ts).
// In a development build that runs without the Electron preload (a plain-browser preview), a clearly named
// development fixture stands in. A release build never uses it (Vite drops it from the build): without
// window.healthline it shows a start-up error instead (main.tsx), so invented records can never appear as real ones.
import type { HealthlineApi } from '../../shared/api'

let cached: Promise<HealthlineApi> | null = null

/** The app's link to its data is missing (a damaged install, or the preload failed). */
export function apiMissing(): boolean {
  return typeof window.healthline === 'undefined'
}

export function usingDevFixture(): boolean {
  return import.meta.env.DEV && apiMissing()
}

export function getApi(): Promise<HealthlineApi> {
  if (!cached) {
    if (!apiMissing()) cached = Promise.resolve(window.healthline)
    else if (import.meta.env.DEV) cached = import('./dev/DEV_ONLY_fixtureApi').then((m) => m.createDevFixtureApi())
    else cached = Promise.reject(new Error("HealthLine couldn't reach your data."))
  }
  return cached
}
