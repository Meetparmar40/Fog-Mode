import { pathToFileURL } from 'node:url'
import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { Station } from '../../contracts/index.ts'
import { assess, createSource } from '../rail/index.ts'
import { plan } from '../planner/index.ts'
import { createBackend, listen, startPolling } from './host.ts'
import { localStorage } from './sqlite.ts'
import { coverage } from './coverage.ts'
import { providerAccess, type Access } from './provider.ts'

export function loadEngine(access: Access, hubs: string[] = []) {
  const source = coverage(access, (transport, permissions, reserve = access.reserve) => createSource({
    source: 'railcore', transport, permissions, reserve,
  }), hubs)
  return { source, assess, plan }
}

export function configure(env: NodeJS.ProcessEnv) {
  if (env.FOG_SOURCE !== 'railcore') throw Error('Set FOG_SOURCE=railcore to opt in to provider requests')
  const hubs = [...new Set((env.FOG_INTERCHANGES ?? '').split(',').map(x => x.trim().toUpperCase()).filter(Boolean))]
  if (hubs.length > 2 || hubs.some(x => !Station.shape.code.safeParse(x).success))
    throw Error('FOG_INTERCHANGES accepts up to two station codes')
  const directory = join(process.cwd(), 'src', 'runtime', '.local')
  mkdirSync(directory, { recursive: true })
  const access = providerAccess(env.FOG_RAILCORE_KEY ?? '', Number(env.FOG_MAX_PROVIDER_CALLS),
    join(directory, 'provider-budget.sqlite'))
  return { ...loadEngine(access, hubs), close: access.close }
}

async function main() {
  const engine = configure(process.env)
  const storage = localStorage('railcore')
  const backend = createBackend({ ...engine, store: storage.store })
  const port = Number(process.env.FOG_PORT ?? 3000)
  const server = await listen(backend, port)
  const stop = startPolling(backend.monitor, counts => {
    if (counts.processed || counts.failed) console.log('Watch tick', counts)
  })
  console.log('RailCore backend listening on loopback port', port)
  function close() {
    stop()
    server.close(() => {
      storage.close()
      engine.close()
    })
  }
  process.once('SIGTERM', close)
  process.once('SIGINT', close)
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  main().catch(error => {
    const message = error instanceof Error && /^(Set FOG_|FOG_|Invalid local port)/.test(error.message)
      ? error.message : 'Check port and local storage'
    console.error('Local startup failed.', message)
    process.exitCode = 1
  })
}
