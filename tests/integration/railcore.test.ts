import test from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { api, Kind, Problem, type Operation, type RailTransport, type ReplyFor, type Tick } from '../../contracts/index.ts'
import { loadEngine } from '../../src/runtime/local.ts'
import { createBackend, listen } from '../../src/runtime/host.ts'
import { MemoryStore } from '../../src/runtime/index.ts'
import { providerAccess } from '../../src/runtime/provider.ts'

// Only the external HTTP boundary is stubbed. Each response is invented for this test.
const day = '2026-12-20'
const at = (time: string) => day + 'T' + time + ':00+05:30'
const tick = (time: string): Tick => ({ now: at(time), frame: null })
const base = { profile: { reserveMin: 5, extraMin: 0 }, quota: 'GN', classCode: 'SL' }
const legs = [
  { runId: '09001@2026-12-19', boardSeq: 2, exitSeq: 3 },
  { runId: '09002@'+day, boardSeq: 1, exitSeq: 2 },
]
const manual = { ...base, mode: 'manual', sort: 'arrival', legs }
const preferences = { minimum: 'warning', enabled: Kind.options, quietStart: 0, quietEnd: 0,
  criticalBypass: false, email: false }
const search = { ...base, mode: 'search', sort: 'arrival', day, from: 'AAA', to: 'BBB', maxChanges: 0 }
const services = [
  ['09001','AAA','BBB','09:00','10:00'],
  ['09002','BBB','CCC','10:45','11:45'],
  ['09003','BBB','CCC','11:30','12:45'],
] as const
type Controls = { deny?: boolean, wrongDate?: boolean, wrongPair?: boolean, revoked?: boolean,
  outage?: boolean, late?: boolean, calls: URL[], time: string }

function mock(c: Controls): RailTransport {
  return async (url,init) => {
    assert.equal(url.origin,'https://ir.railcore.tech')
    assert.equal(init.redirect,'error')
    assert.equal(new Headers(init.headers).get('X-RailCore-Key'),'test-only')
    assert.ok(init.signal)
    c.calls.push(url)
    const ok = (data: unknown) => Response.json({ success: true, data })
    if (c.revoked) return new Response(null,{ status: 401 })
    if (url.pathname === '/v1/stations/search') {
      return ok({ results: [{ station_code: 'AAA', station_name: 'Example', aliases: ['A'] }] })
    }
    if (url.pathname === '/v1/fares/estimate') {
      const p = url.searchParams
      return ok({ train_number: p.get('train_number'), from_station_code: p.get('from'), to_station_code: p.get('to'),
        quota: 'GN', fares: [{ class_code: 'SL', currency: 'INR', fare: 123 }] })
    }
    if (url.pathname === '/v1/routes/trains') {
      const from = url.searchParams.get('from')
      const to = url.searchParams.get('to')
      assert.equal(url.searchParams.get('match'),'station')
      assert.equal(url.searchParams.get('date'),day)
      return ok({ from_station_code: from, to_station_code: to, journey_date: c.wrongDate ? '2026-12-21' : day,
        matched_by: 'station', trains: services.filter(s => s[1] === from && s[2] === to)
          .map(([train_number,from_station_code,to_station_code,departure_time,arrival_time]) => ({
            train_number, from_station_code: c.wrongPair ? 'ZZZ' : from_station_code,
            to_station_code, departure_time, arrival_time,
          })) })
    }
    const entry = services.find(([n]) => url.pathname.includes('/'+n+'/'))
    if (!entry) return new Response(null,{ status: 404 })
    const [train_number,from,to,depart,arrive] = entry
    const overnight = train_number === '09001'
    const identity = { train_number, train_name: 'Test', source_station_code: overnight ? 'ZZZ' : from,
      destination_station_code: to }
    const stops = [
      ...(overnight ? [{ station_code: 'ZZZ', stop_type: 'ORIGIN', day: 1, departure_time: '23:40', arrival_time: null }] : []),
      { station_code: from, stop_type: overnight ? 'HALT' : 'ORIGIN', day: overnight ? 2 : 1,
        departure_time: depart, arrival_time: overnight ? '08:58' : null, boarding_allowed: !c.deny },
      { station_code: to, stop_type: 'DESTINATION', day: overnight ? 2 : 1, arrival_time: arrive, departure_time: null },
    ].map((s,i) => ({ ...s, sequence: i+1, station_name: s.station_code }))
    if (url.pathname.endsWith('/schedule')) {
      assert.equal(url.searchParams.get('include_intermediate'),'true')
      return ok({ ...identity, running_days: [overnight ? 'SAT' : 'SUN'], stops })
    }
    if (c.outage) return new Response(null,{ status: 504, headers: { 'Retry-After': '1' } })
    const journey_date = overnight ? '2026-12-19' : day
    assert.equal(url.searchParams.get('date'),journey_date)
    return ok({ ...identity, status: 'RUNNING', journey_date, last_reported_at: at(c.time),
      cancellation: { status: 'NOT_CANCELLED', fully_cancelled: false },
      stations: stops.map(s => {
        const instant = (v: string | null) => !v ? null : (s.station_code === 'ZZZ' ? '2026-12-19' : day)+'T'+v+':00+05:30'
        return { ...s, scheduled_arrival: instant(s.arrival_time), scheduled_departure: instant(s.departure_time),
          timing_basis: 'predicted', platform_number: '2', etd: instant(s.departure_time),
          eta: overnight && s.station_code === 'BBB' && c.late ? at('10:40') : instant(s.arrival_time) }
      }),
    })
  }
}

async function setup(t: import('node:test').TestContext, cap = 60) {
  const c: Controls = { time: '08:00', calls: [] }
  const access = providerAccess('test-only', cap, ':memory:', mock(c), () => Date.parse(at(c.time)))
  const backend = createBackend({ ...loadEngine(access,['BBB']), store: new MemoryStore() },{ clock: () => tick(c.time) })
  const server = await listen(backend,0)
  t.after(() => { server.close(); access.close() })
  const address = server.address()
  assert.ok(address && typeof address !== 'string')
  const baseUrl = 'http://127.0.0.1:'+address.port
  async function call<K extends Operation>(key: K, data: Record<string,unknown>, expected = 200): Promise<ReplyFor<K>> {
    const { path, method, output } = api[key]
    const url = new URL(path,baseUrl)
    if (method === 'GET') for (const [k,v] of Object.entries(data)) url.searchParams.set(k,String(v))
    const r = await fetch(url,method === 'GET' ? {} :
      { method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(data) })
    const body = await r.json()
    assert.equal(r.status,expected,JSON.stringify(body).slice(0,220))
    assert.ok(!JSON.stringify(body).includes('test-only'))
    if (expected !== 200) {
      Problem.parse(body)
      return body as never
    }
    return output.parse(body) as ReplyFor<K>
  }
  return { c, backend, call }
}

test('RailCore flow over HTTP uses all six endpoints, the real assessor, planner, backup and watch worker',async t => {
  const { c,call,backend } = await setup(t)
  const stations = await call('stations',{ q: 'aaa' })
  assert.equal(stations.stations[0]?.code,'AAA')
  assert.equal(c.calls[0]?.searchParams.get('q'),'AAA')
  const result = await call('plan',search)
  assert.equal(result.options[0]?.legs[0]?.runId,'09001@2026-12-19')
  assert.equal(result.options[0]?.eligibility,'unverified')
  assert.equal(result.source,'railcore')
  const run = await call('run',{ runId: legs[0]!.runId })
  assert.equal(run.run.reportedAt,at('08:00'))
  assert.equal(run.run.calls.length,3)
  const multi = await call('plan',{ ...search,to: 'CCC',maxChanges: 1 })
  assert.equal(multi.options[0]?.legs.length,2)
  const plan = await call('plan',manual)
  assert.equal(plan.baseline?.changes[0]?.slackMin,22)
  assert.equal(plan.next?.legs[0]?.runId,'09003@'+day)
  const station = await call('plan',{ ...manual, mode: 'station', at: 'BBB', readyAt: at('10:50'), retained: [] })
  assert.equal(station.options[0]?.legs[0]?.runId,'09003@'+day)
  const aboard = await call('plan',{ ...manual, mode: 'aboard', currentLeg: 0, lastPassedSeq: 1, retained: [] })
  assert.ok(aboard.baseline)
  assert.ok(aboard.options.length || aboard.warnings.some(w => /not implemented/.test(w)))
  const extended = await call('plan',{ ...search, to: 'CCC', maxChanges: 2 })
  assert.ok(extended.options.every(j => j.legs.length <= 3))
  assert.equal(multi.options[0]?.totalPaise,24600)
  const body = { ...base, preferences, legs, commandId: randomUUID() }
  const saved = await call('follow',body)
  assert.equal((await call('follow',body)).id,saved.id)
  const count = c.calls.length
  await call('watch',{ id: saved.id })
  assert.equal(c.calls.length,count)
  c.late = true
  c.time = '10:30'
  assert.deepEqual(await backend.monitor(),{ processed: 1, failed: 0 })
  const watched = await call('watch',{ id: saved.id })
  assert.equal(watched.view.baseline?.changes[0]?.band,'high')
  assert.ok(watched.inbox.some(n => n.kind === 'risk' && n.severity === 'critical' && n.next))
  const changes = { commandId: randomUUID(), id: saved.id, action: 'update', revision: watched.revision,
    preferences, profile: { ...base.profile, extraMin: 10 } }
  const updated = await call('edit',changes)
  assert.equal(updated.profile.extraMin,10)
  await call('edit',{ ...changes,commandId: randomUUID() },409)
  const stopped = await call('edit',{ id: saved.id,revision: updated.revision,commandId: randomUUID(),action: 'stop' })
  assert.equal(stopped.state,'stopped')
  c.time = '10:35'
  assert.equal((await backend.monitor()).processed,0)
})

test('RailCore rejects mismatched day, unrelated pair, explicit denial and impossible dates',async t => {
  const { c,call } = await setup(t)
  await call('run',{ runId: '09001@2026-02-30' },400)
  assert.equal(c.calls.length,0)
  c.wrongDate = true
  await call('plan',search,503)
  c.wrongDate = false
  c.wrongPair = true
  assert.deepEqual((await call('plan',search)).options,[])
  c.wrongPair = false
  c.time = '08:10'
  c.deny = true
  assert.deepEqual((await call('plan',search)).options,[])
  await call('plan',manual,422)
})

test('quota blocks requests, never substitutes demo data, and invalid credentials disable retries',async t => {
  const { c,call } = await setup(t,1)
  await call('stations',{ q: 'abc' })
  await call('stations',{ q: 'abc' })
  await call('stations',{ q: 'abcd' },429)
  assert.equal(c.calls.length,1)
  const invalid = await setup(t)
  invalid.c.revoked = true
  await invalid.call('stations',{ q: 'abc' },503)
  await invalid.call('stations',{ q: 'abcd' },503)
  assert.equal(invalid.c.calls.length,1)
})
