// The renderer's only door to data: window.healthline (src/shared/api.ts).
// When the page runs without the Electron preload (a plain-browser preview), a clearly named
// development fixture stands in. It is never used inside the app, where window.healthline exists.
import type { HealthlineApi } from '../../shared/api'

let cached: Promise<HealthlineApi> | null = null

export function usingDevFixture(): boolean {
  return typeof window.healthline === 'undefined'
}

export function getApi(): Promise<HealthlineApi> {
  if (!cached) {
    cached = usingDevFixture()
      ? import('./dev/DEV_ONLY_fixtureApi').then((m) => m.createDevFixtureApi())
      : Promise.resolve(window.healthline)
  }
  return cached
}
