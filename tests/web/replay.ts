// The fictional incident behind a real loopback server, for the demo and browser checks.
// Real assessor, planner, watch worker and HTTP. Only the source and the clock are scripted.
import type { RailSource, World } from '../../contracts/index.ts'
import { createBackend, listen } from '../../src/runtime/host.ts'
import { MemoryStore } from '../../src/runtime/index.ts'
import { frames, incident } from '../runtime/scenario.ts'

// Invented names, so a viewer can follow the story. Still labelled simulated on screen.
const places: Record<string, [string, string]> = {
  ORG: ['SNW', 'Sonwara'], W: ['BKR', 'Belkhera Road'], X: ['KPJ', 'Kohrapur Jn'],
  Y: ['TLN', 'Tilauni'], END: ['MDV', 'Madhavnagar'],
}
const trains: Record<string, string> = {
  90001: 'Sonwara Passenger', 90002: 'Madhavnagar Express', 90003: 'Kohrapur Mail',
}
const later = 28 * 60_000
function shift(iso: string) {
  return new Date(Date.parse(iso) + later + 330 * 60_000).toISOString().replace('.000Z', '+05:30')
}

// The canonical backup reaches END at the same minute as the recovered plan.
// For the demo it leaves at 11:40, so keeping the original trip is worth something.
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

export interface ReplayOptions {
  port?: number
  origins?: string[]
  // Follow the live code path: saved endpoints, pending edits and stale monitoring. No provider is contacted.
  live?: boolean
}
export async function startReplay({ port = 0, origins, live = false }: ReplayOptions = {}) {
  let index = 0
  let outage = false
  const backend = create()
  function tick() {
    const { now, frame } = frames[index]!
    return { now, frame: live ? null : frame }
  }
  function create() {
    const source: RailSource = {
      async load({ now }) {
        if (outage) throw Error('Scripted outage')
        const world = dress(await incident.source.load({ now, frame: index }, []))
        return live ? { ...world, source: 'railcore', runs: world.runs.map(r => ({ ...r, source: 'railcore' })) } : world
      },
    }
    return createBackend({ source, plan: incident.plan, assess: incident.assess, store: new MemoryStore() },
      { clock: tick, ...(origins ? { origins } : {}) })
  }
  const server = await listen(backend, port)
  const address = server.address()
  if (!address || typeof address === 'string') throw Error('No listener')
  return {
    port: address.port,
    get frame() { return index },
    get time() { return frames[index]!.now.slice(11, 16) },
    async advance() {
      if (index + 1 >= frames.length) return false
      index++
      await backend.monitor()
      return true
    },
    setOutage(value: boolean) { outage = value },
    request: (method: string, path: string, input: unknown) => backend.runtime.request(method, path, input, tick()),
    close: () => new Promise<void>(done => {
      server.close(() => done())
      server.closeAllConnections()
    }),
  }
}
export type Replay = Awaited<ReturnType<typeof startReplay>>
