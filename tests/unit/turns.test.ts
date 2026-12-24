// Quick switches (audit V4): an answer for the person, test or report chosen before never replaces the newer one.
import { describe, expect, it } from 'vitest'
import type { LatestResponse, Profile } from '../../src/shared/types'
import { loadActive } from '../../src/renderer/src/lib/loadActive'
import { Turns } from '../../src/renderer/src/lib/turns'

const later = () => {
  let done!: () => void
  const wait = new Promise<void>((r) => (done = r))
  return { wait, done }
}
const tick = () => new Promise((r) => setTimeout(r, 0))

describe('switching person twice in a row', () => {
  it('a slow answer for the first person is dropped', async () => {
    const people = { a: { id: 'a', name: 'Rami' }, b: { id: 'b', name: 'Lina' } } as unknown as Record<string, Profile>
    const slow = later()
    let active = 'a'
    const api = {
      profiles: { getActive: async () => people[active] },
      home: {
        latest: async (id: string) => {
          if (id === 'a') await slow.wait
          return { kind: 'empty', profile: people[id], pending: [] } as LatestResponse
        }
      }
    }
    const loads = new Turns()
    let person: string | null = null
    let shown: string | null = null
    const go = () =>
      loadActive(loads, async () => api as never, {
        person: (p) => (person = p?.name ?? null),
        ready: (v) => {
          person = v.profile?.name ?? null
          shown = v.data.kind === 'empty' ? (v.data.profile?.name ?? null) : null
        },
        failed: () => (shown = 'failed')
      })
    const first = go()
    await tick()
    active = 'b'
    await go()
    expect([person, shown]).toEqual(['Lina', 'Lina'])
    slow.done()
    await first
    expect([person, shown]).toEqual(['Lina', 'Lina'])
  })

  it('a late failure of an older load is dropped too', async () => {
    const loads = new Turns()
    const slow = later()
    const seen: string[] = []
    const first = loads.run(async () => { await slow.wait; throw new Error('old') }, () => seen.push('old'), () => seen.push('old failed'))
    await loads.run(async () => 'new', (v) => seen.push(v), () => seen.push('failed'))
    slow.done()
    await first
    expect(seen).toEqual(['new'])
  })
})
