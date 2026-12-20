import test from 'node:test'
import assert from 'node:assert/strict'
import { Result, type RailTransport } from '../../contracts/index.ts'
import { createRuntime, MemoryStore } from '../../src/runtime/index.ts'
import { providerAccess } from '../../src/runtime/provider.ts'
import { loadEngine } from '../../src/runtime/local.ts'
import { network } from '../../src/runtime/network.ts'
import { plan } from '../../src/planner/index.ts'
import { assess, at, incident, train } from '../planner/incident.ts'

const day = '2026-12-20'
const tomorrow = '2026-12-21'
const tick = { now: at('10:00'), frame: null }
const search = { mode: 'search', day, from: 'FOG1', to: 'FOG5', sort: 'arrival',
  profile: { extraMin: 0, reserveMin: 5 }, classCode: 'SL', quota: 'GN' }

test('distinct trains, directed reachability and observed intermediate stations determine priority', () => {
  const graph = network({ coordinates: {}, routes: {
    a: ['A','X','Y','B'], b: ['Y','Y','C'], c: ['B','Z','A'], d: ['C','D'], e: ['D','E'],
  } })
  assert.equal(graph.score('Y'),2)
  assert.deepEqual(graph.paths('A','B',1,[['X','Y']],[]).slice(0,2),[['Y'],['X']])
  assert.deepEqual(graph.paths('A','B',1,[['X']],[])[0],['X'])
  assert.deepEqual(graph.paths('A','B',0,[['X']],[]),[])
  assert.ok(graph.paths('A','E',3,[],[]).some(path => path.join() === 'Y,C,D'))
  assert.ok(graph.paths('A','E',2,[],[]).every(path => path.length <= 2))
})

test('six results per page, query binding, expiry and no duplicate journeys',async () => {
  let clock = 0
  const world = incident()
  world.runs = Array.from({ length: 15 }, (_,i) => train(String(94000+i),at('11:00'),at('12:20'),'ORG'))
  const runtime = createRuntime({ source: { load: async () => world }, store: new MemoryStore(),
    assess,plan,wallClock: () => clock })
  const query = { ...search,from: 'ORG',to: 'END' }
  const request = async (data: object) => Result.parse(await runtime.request('POST','/v1/plan',data,tick))
  const first = await request(query)
  assert.equal(first.options.length,6)
  assert.ok(first.nextCursor)
  const more = { ...query,cursor: first.nextCursor }
  await assert.rejects(request({ ...more,maxChanges: 3 }),/cursor/i)
  const second = await request(more)
  assert.equal(second.options.length,6)
  const last = await request({ ...query,cursor: second.nextCursor })
  assert.equal(last.options.length,3)
  assert.equal(last.nextCursor,undefined)
  assert.equal(new Set([...first.options,...second.options,...last.options].map(j => j.legs[0]!.runId)).size,15)
  clock = 121000
  await assert.rejects(request(more),/expired/)
})

// Fictional RailCore envelopes. The first train arrives on the following IST day.
const services = [
  ['89001','FOG1','FOG2','22:10','00:30'],
  ['89002','FOG2','FOG3','01:10','02:00'],
  ['89003','FOG3','FOG4','02:30','03:20'],
  ['89004','FOG4','FOG5','04:00','05:20'],
] as const

test('no direct service, no configured hubs, three switches across midnight, verified fares and failed quote',async t => {
  const calls: URL[] = []
  const send: RailTransport = async url => {
    calls.push(url)
    const params = url.searchParams
    const ok = (data: unknown) => Response.json({ success: true,data })
    if (url.pathname.startsWith('/v1/stations/')) {
      const rows = url.pathname.includes('FOG1') ? services.slice(0,2) : services.slice(2)
      return ok({ trains: rows.map(([train_number]) => ({ train_number })) })
    }
    if (url.pathname.endsWith('/routes/trains')) {
      const from = params.get('from')
      const to = params.get('to')
      const date = params.get('date')
      const trains = services.filter(([,a,b]) => a === from && b === to && date === (a === 'FOG1' ? day : tomorrow))
        .map(([train_number,from_station_code,to_station_code,departure_time,arrival_time]) =>
          ({ train_number,from_station_code,to_station_code,departure_time,arrival_time }))
      return ok({ from_station_code: from,to_station_code: to,journey_date: date,matched_by: 'station',trains })
    }
    if (url.pathname.endsWith('/fares/estimate')) {
      const number = params.get('train_number')
      return ok({ train_number: number,from_station_code: params.get('from'),to_station_code: params.get('to'),
        quota: 'GN',fares: [{ class_code: params.get('class'),fare: 150,
          currency: params.get('class') === 'SL' || number !== '89004' ? 'INR' : 'USD' }] })
    }
    if (!url.pathname.endsWith('/schedule')) return new Response(null,{ status: 404 })
    const [train_number,a,b,departure_time,arrival_time] = services.find(([id]) => url.pathname.includes(id))!
    return ok({ train_number,train_name: 'Fiction',source_station_code: a,destination_station_code: b,
      running_days: ['SUN','MON'],stops: [
        { station_code: a,station_name: a,sequence: 1,day: 1,stop_type: 'ORIGIN',departure_time,arrival_time: null },
        { station_code: b,station_name: b,sequence: 2,day: a === 'FOG1' ? 2 : 1,stop_type: 'DESTINATION',
          departure_time: null,arrival_time },
      ] })
  }
  const access = providerAccess('fixture',60,':memory:',send,() => Date.parse(tick.now))
  t.after(() => access.close())
  const runtime = createRuntime({ ...loadEngine(access),store: new MemoryStore() })
  const request = async (params: object) => Result.parse(await runtime.request('POST','/v1/plan',params,tick))
  const first = await request({ ...search,maxChanges: 3 })
  const trip = first.options[0]
  assert.ok(trip,JSON.stringify(first.warnings))
  assert.equal(trip.legs.length,4)
  assert.equal(trip.changes.length,3)
  assert.equal(trip.totalPaise,60000)
  assert.equal(trip.elapsedMin,430)
  assert.equal(trip.legs[1]!.runId,'89002@'+tomorrow)
  assert.equal(trip.eligibility,'unverified')
  assert.ok(calls.some(u => u.searchParams.get('from') === 'FOG2' && u.searchParams.get('date') === tomorrow))
  const missing = await request({ ...search,maxChanges: 3,classCode: '3A' })
  assert.equal(missing.options[0]?.totalPaise,null)
  assert.equal(missing.options[0]?.quotes.length,3)
  assert.deepEqual((await request(search)).options,[])
  assert.deepEqual((await request({ ...search,maxChanges: 2 })).options,[])
})

test('direct schedule discovers halts and continuation probes a lower-ranked station once',async t => {
  const pairs: string[] = []
  const send: RailTransport = async url => {
    const params = url.searchParams
    const ok = (data: unknown) => Response.json({ success: true,data })
    if (url.pathname.endsWith('/routes/trains')) {
      const from = params.get('from')
      const to = params.get('to')
      pairs.push(from+'-'+to)
      return ok({ from_station_code: from,to_station_code: to,journey_date: day,matched_by: 'station',
        trains: to === 'FOG5' ? [{ train_number: '89005',from_station_code: from,to_station_code: to,
          departure_time: '11:00',arrival_time: '15:00' }] : [] })
    }
    if (!url.pathname.endsWith('/schedule')) return new Response(null,{ status: 404 })
    const stops = ['FOG1','FOG2','FOG3','FOG4','FOG5'].map((s,i) => ({
      station_code: s,station_name: s,sequence: i+1,day: 1,
      stop_type: i === 0 ? 'ORIGIN' : i === 4 ? 'DESTINATION' : 'HALT',
      arrival_time: i ? (11+i)+':00' : null,departure_time: i === 4 ? null : i ? (11+i)+':03' : '11:00',
    }))
    return ok({ train_number: '89005',train_name: 'Fiction',source_station_code: 'FOG1',
      destination_station_code: 'FOG5',running_days: ['SUN'],stops })
  }
  const access = providerAccess('fixture',40,':memory:',send,() => Date.parse(tick.now))
  t.after(() => access.close())
  const runtime = createRuntime({ ...loadEngine(access),store: new MemoryStore() })
  const request = async (params: object) => Result.parse(await runtime.request('POST','/v1/plan',params,tick))
  const direct = await request({ ...search,maxChanges: 0 })
  assert.equal(direct.options.length,1)
  assert.deepEqual(pairs,['FOG1-FOG5'])
  const first = await request(search)
  assert.ok(first.nextCursor)
  assert.deepEqual(pairs,['FOG1-FOG5','FOG1-FOG2','FOG1-FOG3'])
  const second = await request({ ...search,cursor: first.nextCursor })
  assert.equal(pairs.at(-1),'FOG1-FOG4')
  assert.deepEqual(second.options,[])
  assert.equal(second.nextCursor,undefined)
})
