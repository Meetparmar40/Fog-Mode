// The fictional incident as a story a viewer can follow. Simulation only, never a fallback for live data.
import type { RailSource, Tick, World } from '../../contracts/index.ts'
import { createSource } from '../rail/index.ts'
import { minute } from './store.ts'

export const frames: Tick[] = ['10:00', '10:06', '10:08', '10:24', '10:36', '10:38', '10:40', '10:44']
  .map((time, frame) => ({ now: '2026-12-20T' + time + ':00+05:30', frame }))

const places: Record<string, [string, string]> = {
  ORG: ['SNW', 'Sonwara'], W: ['BKR', 'Belkhera Road'], X: ['KPJ', 'Kohrapur Jn'],
  Y: ['TLN', 'Tilauni'], END: ['MDV', 'Madhavnagar'],
}
const trains: Record<string, string> = {
  90001: 'Sonwara Passenger', 90002: 'Madhavnagar Express', 90003: 'Kohrapur Mail',
}
const shift = (iso: string) =>
  new Date(Date.parse(iso) + (28 + 330) * minute).toISOString().replace('.000Z', '+05:30')

// The canonical backup reaches END at the same minute as the recovered plan.
// Here it leaves at 11:40, so keeping the original trip is worth something.
export function dress(world: World): World {
  return {
    ...world,
    stations: world.stations.map(s => ({ ...s, code: places[s.code]![0], name: places[s.code]![1] })),
    runs: world.runs.map(run => {
      const number = run.id.split('@')[0]!
      return {
        ...run, name: trains[number]!,
        calls: run.calls.map(call => {
          const c = structuredClone({ ...call, station: places[call.station]![0] })
          if (number === '90003') for (const t of [c.arrival, c.departure]) if (t) {
            t.scheduled = shift(t.scheduled)
            t.effective = shift(t.effective)
            for (const k of ['expected', 'actual', 'earliest', 'latest'] as const) if (t[k]) t[k] = shift(t[k])
          }
          return c
        }),
      }
    }),
  }
}

export function storySource(): RailSource {
  const source = createSource({ source: 'synthetic', reserve: async () => false })
  return { load: async tick => dress(await source.load(tick, [])) }
}
