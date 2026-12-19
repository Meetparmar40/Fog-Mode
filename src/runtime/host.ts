import type { Tick } from '../../contracts/index.ts'
import { createRuntime, type Dependencies, type Runtime } from './index.ts'
import { localServer, respond, type HttpInput } from './http.ts'
import { minute } from './store.ts'

export interface HostOptions {
  clock?: () => Tick
  origins?: string[]
}

export function currentTick(): Tick {
  const ist = new Date(Date.now() + 330 * minute).toISOString().slice(0, -1) + '+05:30'
  return { now: ist, frame: null }
}

// Composition boundary for a long-running server or separate request and timer handlers.
// Construction does not bind a socket, start a timer or select a database.
export function createBackend(deps: Dependencies, options: HostOptions = {}) {
  const runtime = createRuntime(deps)
  const clock = options.clock ?? currentTick
  return {
    runtime,
    http: (input: HttpInput) => respond(runtime, clock(), input, options.origins),
    monitor: (tick = clock()) => runtime.tick(tick),
    server: () => localServer(runtime, clock, options.origins),
  }
}

export type Backend = ReturnType<typeof createBackend>

// A cloud scheduler can invoke monitor directly instead of starting this loop.
export function startPolling(monitor: Backend['monitor'], onResult: (outcome: Awaited<ReturnType<Runtime['tick']>>) => void) {
  let running = false
  async function run() {
    if (running) return
    running = true
    try {
      onResult(await monitor())
    } catch {
      onResult({ processed: 0, failed: 1 })
    } finally {
      running = false
    }
  }
  const timer = setInterval(run, minute)
  timer.unref()
  void run()
  return () => clearInterval(timer)
}

export async function listen(backend: Backend, port = 3000) {
  if (!Number.isInteger(port) || port < 0 || port > 65535) throw Error('Invalid local port')
  const server = backend.server()
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject)
    server.listen(port, '127.0.0.1', () => {
      server.off('error', reject)
      resolve()
    })
  })
  return server
}
