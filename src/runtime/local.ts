import { pathToFileURL } from 'node:url'
import type { Assess, CreateSource, Planner } from '../../contracts/index.ts'
import { createBackend, listen, startPolling } from './host.ts'
import { localStorage } from './sqlite.ts'

// Load only public entry points at startup. This checkout can compile before
// the other backend modules have shipped.
export async function loadEngine() {
  const ext = import.meta.url.endsWith('.ts') ? 'ts' : 'js'
  const rail: { createSource: CreateSource, assess: Assess } = await import(`../rail/index.${ext}`)
  const planner: { plan: Planner } = await import(`../planner/index.${ext}`)
  if (typeof rail.createSource !== 'function' || typeof rail.assess !== 'function' ||
    typeof planner.plan !== 'function') throw Error('Missing railway or planner exports')
  const source = rail.createSource({ source: 'synthetic', reserve: async () => false })
  return { source, assess: rail.assess, plan: planner.plan }
}

async function main() {
  const engine = await loadEngine()
  const storage = localStorage('synthetic')
  const backend = createBackend({ ...engine, store: storage.store })
  const port = Number(process.env.FOG_PORT ?? 3000)
  const server = await listen(backend, port)
  const stop = startPolling(backend.monitor, counts => {
    if (counts.processed || counts.failed) console.log('Watch tick', counts)
  })
  console.log('Synthetic backend listening on loopback port', port)
  function close() {
    stop()
    server.close(storage.close)
  }
  process.once('SIGTERM', close)
  process.once('SIGINT', close)
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  main().catch(error => {
    if (error?.code === 'ERR_MODULE_NOT_FOUND') {
      console.error('Missing module. Check the rail and planner entry points. For the standalone demo run node tests/integration/replay.ts')
    } else console.error('Local startup failed', error?.code ?? error?.name)
    process.exitCode = 1
  })
}
