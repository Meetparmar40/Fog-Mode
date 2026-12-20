// The fictional incident behind a real loopback server, for the demo and browser checks.
// Real assessor, planner, watch worker and HTTP. Only the source and the clock are scripted.
import type { RailSource } from '../../contracts/index.ts'
import { createBackend, listen } from '../../src/runtime/host.ts'
import { MemoryStore } from '../../src/runtime/index.ts'
import { dress, frames } from '../../src/runtime/replay.ts'
import { incident } from '../runtime/scenario.ts'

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
