// What the first screen shows: the person HealthLine is open on, and their latest report. Newest turn only (turns.ts).
import type { HealthlineApi } from '../../../shared/api'
import type { LatestResponse, Profile } from '../../../shared/types'
import type { Turns } from './turns'

export interface ActiveView {
  profile: Profile | null
  data: LatestResponse
}

/** `onPerson` is told who it is as soon as that is known, before their report has loaded. */
export function loadActive(
  loads: Turns,
  getApi: () => Promise<Pick<HealthlineApi, 'profiles' | 'home'>>,
  on: { person: (p: Profile | null) => void; ready: (v: ActiveView) => void; failed: (e: unknown) => void }
): Promise<void> {
  return loads.run(
    async (current) => {
      const api = await getApi()
      const active = await api.profiles.getActive()
      if (current()) on.person(active)
      const data: LatestResponse = active ? await api.home.latest(active.id) : { kind: 'empty', profile: null, pending: [] }
      return { profile: data.kind === 'report' ? data.view.profile : active, data }
    },
    on.ready,
    on.failed
  )
}
