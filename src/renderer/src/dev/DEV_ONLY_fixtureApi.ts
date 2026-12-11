// DEV ONLY. A stand-in for window.healthline, loaded only when the preload bridge is missing
// (the renderer opened in a plain browser for a visual check). Inside the Electron app the real
// data layer is always used. All people, labs and values here are invented.
//
// Query switches for previews: ?fixture=empty | noprofile | error | slow
import type { HealthlineApi } from '../../../shared/api'
import type { AppInfo, LatestResponse, TestDef } from '../../../shared/types'
import { SAMPLE_PROFILE as PROFILE, SAMPLE_SEEDS as SEEDS, buildSampleView as buildView } from '../samples/syntheticResults'

export function createDevFixtureApi(): HealthlineApi {
  let mode = new URLSearchParams(window.location.search).get('fixture') ?? 'full'
  const wait = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms))
  const delay = (): Promise<void> => wait(mode === 'slow' ? 1500 : 60)

  const info: AppInfo = { name: 'HealthLine', version: '0.1.0 (preview)', dataDir: '(browser preview, no data folder)' }
  const catalogue: TestDef[] = SEEDS.map((s) => ({
    id: s.id,
    name: s.name,
    description: s.description,
    category: 'Blood',
    specimen: 'serum',
    kind: 'quantitative',
    defaultUnit: s.unit,
    loinc: null,
    loincVerified: false,
    aliases: [],
    icon: s.icon
  }))

  return {
    app: { info: async () => info },
    profiles: {
      list: async () => (mode === 'noprofile' ? [] : [PROFILE]),
      create: async (input) => ({ ...PROFILE, ...input, id: 'dev-new', isDemo: false }),
      getActive: async () => {
        await delay()
        return mode === 'noprofile' ? null : PROFILE
      },
      setActive: async () => undefined
    },
    tests: { catalogue: async () => catalogue },
    home: {
      latest: async (): Promise<LatestResponse> => {
        await delay()
        if (mode === 'error') throw new Error('The results database could not be opened (preview fixture).')
        if (mode === 'empty' || mode === 'noprofile') return { kind: 'empty', profile: mode === 'empty' ? PROFILE : null }
        return { kind: 'report', view: buildView() }
      }
    },
    demo: {
      open: async () => {
        await delay()
        mode = 'full'
        return PROFILE
      }
    }
  }
}
