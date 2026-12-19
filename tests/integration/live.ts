// Opt-in only. No raw provider bodies, watch IDs or credentials in logs.
import { randomUUID } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { parseEnv } from 'node:util'
import { api, Kind, Problem, type Operation, type ReplyFor } from '../../contracts/index.ts'
import { loadEngine } from '../../src/runtime/local.ts'
import { createBackend, currentTick } from '../../src/runtime/host.ts'
import { MemoryStore } from '../../src/runtime/store.ts'
import { providerAccess } from '../../src/runtime/provider.ts'

async function main() {
  if (process.argv[2] !== '--live') throw Error()
  const directory = 'src/runtime/.local/'
  const key = process.env.FOG_RAILCORE_KEY ?? parseEnv(readFileSync('.env','utf8')).FOG_RAILCORE_KEY
  const cap = Number(process.argv[3] ?? '10')
  if (!key || !Number.isSafeInteger(cap) || cap < 1 || cap > 12) throw Error()
  let attempts = 0
  const access = providerAccess(key,Number(process.env.FOG_MAX_PROVIDER_CALLS ?? 10),
    directory+'provider-budget.sqlite',async (url, init) => {
      if (attempts >= cap) throw Error()
      attempts++
      const label = url.pathname.split('/').at(-1)
      const start = Date.now()
      try {
        const response = await fetch(url,init)
        console.log('RailCore',attempts,label,response.status,Date.now()-start,'ms')
        return response
      } catch (error) {
        console.log('RailCore',attempts,label,init.signal?.aborted ? 'timeout' : 'transport failure', Date.now()-start,'ms')
        throw error
      }
    })
  const backend = createBackend({ ...loadEngine(access), store: new MemoryStore() })
  async function request<K extends Operation>(op: K, input: Record<string,unknown>): Promise<ReplyFor<K>> {
    const { method, path, output } = api[op]
    const response = await backend.http({
      method,path,contentType: 'application/json',
      query: method === 'GET' ? new URLSearchParams(input as Record<string,string>).toString() : '',
      body: method === 'POST' ? JSON.stringify(input) : '',
    })
    const data: unknown = JSON.parse(response.body)
    if (response.statusCode !== 200) {
      const failure = Problem.parse(data)
      console.log(op,response.statusCode,failure.code,failure.field)
      throw Error()
    }
    const parsed = output.parse(data)
    console.log(op,response.statusCode,'schema OK')
    return parsed as ReplyFor<K>
  }
  try {
    const date = currentTick().now.slice(0,10)
    const day = process.argv[4] ?? new Date(Date.parse(date)+86400000).toISOString().slice(0,10)
    if (process.argv[5] !== '--pair-only') {
      const locations = await request('stations',{ q: 'ADI' })
      console.log('Matched stations',locations.stations.length)
    }
    const legs = []
    for (const number of ['12009','12931']) {
      const { run } = await request('run',{ runId: number+'@'+day })
      console.log('Calls',run.calls.length,'status',run.status,'reported',!!run.reportedAt,
        'live unavailable',run.warnings.includes('Live refresh unavailable'))
      const change = run.calls.find(c => c.station === 'BRC' && c.kind === 'halt')
      if (!change) throw Error()
      legs.push({ runId: run.id, boardSeq: legs.length ? change.seq : run.calls[0]!.seq,
        exitSeq: legs.length ? run.calls.at(-1)!.seq : change.seq })
    }
    const base = { classCode: 'CC', quota: 'GN', profile: { extraMin: 0, reserveMin: 5 } }
    const preferences = { enabled: Kind.options, minimum: 'warning', email: false,
      quietStart: 0, quietEnd: 0, criticalBypass: false }
    const pair = await request('plan',{ ...base,legs,mode: 'manual',sort: 'arrival' })
    console.log('Connection evaluated',pair.baseline?.changes.length,'backup',!!pair.next)
    const watch = await request('follow',{ ...base,legs,commandId: randomUUID(),preferences })
    const read = await request('watch',{ id: watch.id })
    const updated = await request('edit',{ id: watch.id,revision: read.revision,commandId: randomUUID(),
      action: 'update',profile: base.profile,preferences })
    await request('edit',{ id: watch.id,revision: updated.revision,commandId: randomUUID(),action: 'stop' })
    const routes = await request('plan',{ ...base,mode: 'search',from: 'BRC',to: 'ADI',day,
      maxChanges: 0,sort: 'arrival' })
    console.log('Direct options',routes.options.length)
  } finally {
    access.close()
    console.log('Total provider attempts',attempts)
  }
}

main().catch(() => {
  console.error('Live verification stopped. Check opt-in, key file, budget, service day and the last reported status.')
  process.exitCode = 1
})
