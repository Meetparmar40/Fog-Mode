import { z } from 'zod'
import { Station, type Leg, type PlanInput, type RailSource, type Run, type SourceOptions, type Tick, type World,
  type RailTransport as Transport, type SearchWindow, type StopPermissions } from '../../contracts/index.ts'
import { network } from './network.ts'
import { Fault } from './index.ts'
import type { Access } from './provider.ts'
import { day, minute } from './store.ts'

const code = Station.shape.code
const name = z.string().trim().min(1)
const number = z.string().regex(/^\d{4,6}$/)
const clock = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/)
const flags = {
  board: z.boolean().nullish(), alight: z.boolean().nullish(),
  boarding_allowed: z.boolean().nullish(), alighting_allowed: z.boolean().nullish(),
}
const stop = z.object({
  station_code: code, sequence: z.int().positive(), day: z.int().positive(), is_stop: z.boolean().optional(),
  departure_time: clock.nullish(), arrival_time: clock.nullish(),
  stop_type: z.enum(['ORIGIN','DESTINATION','HALT','PASSING']), ...flags,
})
const schedule = z.object({ success: z.literal(true), data: z.object({
  train_number: number, stops: z.array(stop).min(2),
}) })
const pair = z.object({ success: z.literal(true), data: z.object({
  from_station_code: code, to_station_code: code, journey_date: z.iso.date(),
  matched_by: z.literal('station'), trains: z.array(z.object({
    train_number: number, from_station_code: code, to_station_code: code,
    from_station_name: name.optional(), to_station_name: name.optional(),
    departure_time: clock, arrival_time: clock, ...flags,
  })),
}) })
type Stop = z.infer<typeof stop>
type Listing = z.infer<typeof pair>['data']['trains'][number]
type Pair = { from: string, to: string, date: string }
type Factory = (send: Transport, permissions: StopPermissions, reserve?: SourceOptions['reserve']) => RailSource
type Segment = { id: string, board: number, exit: number }
const unavailable = () => new Fault('UNAVAILABLE','RailCore coverage could not be verified')
const shift = (date: string, days: number) => new Date(Date.parse(date)+day*days).toISOString().slice(0,10)
function departureDay(s: Stop) {
  return s.day - 1 + (s.arrival_time && s.departure_time && s.departure_time < s.arrival_time ? 1 : 0)
}
function resolve(row: Listing, route: Pair, stops: Stop[]): Segment | undefined {
  if (row.from_station_code !== route.from || row.to_station_code !== route.to ||
    row.board === false || row.boarding_allowed === false || row.alight === false || row.alighting_allowed === false) return
  const starts = stops.filter(s => s.station_code === route.from && s.departure_time === row.departure_time)
  const ends = stops.filter(s => s.station_code === route.to && s.arrival_time === row.arrival_time)
  if (starts.length !== 1 || ends.length !== 1) return
  const a = starts[0]!
  const b = ends[0]!
  if (a.sequence >= b.sequence || a.stop_type === 'PASSING' || b.stop_type === 'PASSING' ||
    a.is_stop === false || b.is_stop === false ||
    a.board === false || a.boarding_allowed === false || b.alight === false || b.alighting_allowed === false) return
  return { id: row.train_number+'@'+shift(route.date,-departureDay(a)), board: a.sequence, exit: b.sequence }
}

function admits(existing: Segment[], candidate: Segment) {
  if (existing.some(p => p.board === candidate.board && p.exit === candidate.exit)) return true
  const boards = new Set([...existing.map(p => p.board), candidate.board])
  const exits = new Set([...existing.map(p => p.exit), candidate.exit])
  const allowed = new Set([...existing, candidate].map(p => p.board + ':' + p.exit))
  for (const b of boards) {
    for (const e of exits) {
      if (b < e && !allowed.has(b + ':' + e)) return false
    }
  }
  return true
}

function memo<T>(access: Access, ttl: number) {
  const entries = new Map<string,{ until: number, value: Promise<T> }>()
  function get(key: string, read: () => Promise<T>) {
    const existing = entries.get(key)
    if (existing && existing.until > access.clock()) return existing.value
    if (entries.size >= 100) entries.delete(entries.keys().next().value!)
    const value = read()
    const entry = { until: access.clock()+ttl, value }
    entries.set(key,entry)
    function forget() {
      if (entries.get(key) === entry) entries.delete(key)
    }
    value.catch(forget)
    setTimeout(forget,ttl).unref()
    return value
  }
  const has = (key: string) => (entries.get(key)?.until ?? 0) > access.clock()
  const size = () => {
    const now = access.clock()
    let count = 0
    for (const entry of entries.values()) if (entry.until > now) count++
    return count
  }
  return Object.assign(get,{ has, size })
}

export function coverage(access: Access, factory: Factory, hubs: string[] = []) {
  const graph = network()
  const boards = memo<string[]>(access, 5*minute)
  const prices = memo<{ paise: number, checkedAt: string, expiresAt: string }>(access, 5*minute)
  const schedules = memo<unknown>(access, 50*minute)
  const routes = memo<Listing[]>(access, 5*minute)
  const lookup = memo<Station[]>(access, 10*minute)

  // Share schedule reads between origin-day resolution and the existing railway parser.
  async function timetable(train: string) {
    return schedules(train,async () => {
      const url = new URL('https://ir.railcore.tech/v1/trains/'+number.parse(train)+'/schedule?include_intermediate=true')
      const res = await access.transport(url,{})
      if (!res.ok) {
        await res.body?.cancel()
        if (res.status === 404) throw new Fault('MISSING','Unknown train')
        throw access.unavailable()
      }
      const body: unknown = await res.json()
      if (schedule.parse(body).data.train_number !== train) throw unavailable()
      graph.learn(train, schedule.parse(body).data.stops.filter(s => s.stop_type !== 'PASSING' && s.is_stop !== false)
        .sort((a,b) => a.sequence-b.sequence).map(s => s.station_code))
      return body
    })
  }
  const primaryCounts = new Map<string,number>()
  const tailCounts = new Map<string,number>()
  const adjust = (map: Map<string,number>, ids: Iterable<string>, delta: number) => {
    for (const id of ids) {
      const next = (map.get(id) ?? 0) + delta
      if (next > 0) map.set(id,next)
      else map.delete(id)
    }
  }
  const send: Transport = async (url,init) => {
    const scheduled = /^\/v1\/trains\/(\d{4,6})\/schedule$/.exec(url.pathname)
    if (scheduled) return Response.json(await timetable(scheduled[1]!))
    const live = /^\/v1\/trains\/(\d{4,6})\/live$/.exec(url.pathname)
    if (live) {
      const id = live[1]! + '@' + (url.searchParams.get('date') ?? '')
      if ((tailCounts.get(id) ?? 0) > 0 && (primaryCounts.get(id) ?? 0) === 0)
        throw new Fault('LIMIT','Skipped live refresh for cached overflow candidate')
    }
    return access.transport(url,init)
  }
  // Allow cached schedules to parse even when provider quota is paused.
  // Every uncached schedule or live call still charges atomically in access.transport.
  const canReserve: SourceOptions['reserve'] = async (now, source) =>
    source === 'railcore' && (await access.reserve(now,source) ||
      (schedules.size() > 0 && access.unavailable().code === 'LIMIT'))
  // Never retain a previous query's permissions in the rail adapter's shared cache.
  const adapter = factory(send,() => ({ board: false, alight: false }),canReserve)
  const stops = async (train: string) => schedule.parse(await timetable(train)).data.stops
  function listings(route: Pair) {
    return routes(JSON.stringify(route),async () => {
      const { data } = pair.parse(await access.query('routes/trains',{ ...route, match: 'station', trains: 'all' }))
      if (data.journey_date !== route.date || data.from_station_code !== route.from ||
        data.to_station_code !== route.to) throw unavailable()
      return data.trains.filter(r => r.from_station_code === route.from && r.to_station_code === route.to)
    })
  }

  async function stations(q: string) {
    return lookup(q,async () => {
      const envelope = z.object({ success: z.literal(true), data: z.unknown() })
        .parse(await access.query('stations/search',{ q, limit: '10' }))
      const rows = z.object({ results: z.array(z.unknown()) }).parse(envelope.data).results
      return rows.slice(0,10).map(raw => {
        const r = z.record(z.string(),z.unknown()).parse(raw)
        return Station.parse({ code: r.station_code, name: r.station_name, aliases: r.aliases ?? [] })
      })
    })
  }

  async function load(tick: Tick, refresh: readonly string[], input?: PlanInput, window?: SearchWindow) {
    if (tick.frame !== null) throw new Fault('INVALID','Replay frames cannot be used with RailCore')
    const required = new Set(refresh)
    for (const id of required) {
      // The underlying adapter folds schedule failures into partial coverage.
      // Check explicitly requested identities here so a 404/429 keeps its cause.
      const [train, date] = id.split('@')
      const data = schedule.parse(await timetable(train!)).data
      if (data.train_number !== train || !date) throw unavailable()
    }
    const include = new Set(refresh)
    const primary = new Set(refresh)
    const tailOnly = new Set<string>()
    const permissions: Segment[] = []
    const names = new Map<string,string>()
    const warnings = new Set<string>(['Scheduled service only. Verify ticket and boarding eligibility before travel.'])
    const partial = 'Partial coverage. Some services could not be checked.'
    const grant = (segment: Segment) => {
      const existing = permissions.filter(p => p.id === segment.id)
      if (existing.some(p => p.board === segment.board && p.exit === segment.exit)) return true
      if (!admits(existing,segment)) {
        warnings.add(partial)
        return false
      }
      permissions.push(segment)
      return true
    }
    const corridors: string[][] = []
    const search = input?.mode === 'search' ? input : undefined
    const add = async (route: Pair, limit: number, exclude?: string, ready?: string, inbound?: number[]) => {
      const rows = await listings(route)
      names.set(route.from,rows[0]?.from_station_name ?? route.from)
      names.set(route.to,rows[0]?.to_station_name ?? route.to)
      const direct = search && route.from === search.from && route.to === search.to
      const offset = direct ? window?.directOffset ?? 0 : 0
      const arrivals: number[] = []
      const minimum = (5 + (search?.profile.extraMin ?? 0) + (search?.profile.reserveMin ?? 0))*minute
      const candidates = rows.filter(row => {
        if (row.train_number === exclude || (ready && row.departure_time < ready) ||
          row.board === false || row.boarding_allowed === false || row.alight === false || row.alighting_allowed === false)
          return false
        if (!inbound?.length) return true
        const departure = Date.parse(route.date+'T'+row.departure_time+':00+05:30')
        return inbound.some(arrival => departure >= arrival+minimum && departure <= arrival+720*minute)
      })
        .sort((a,b) => a.departure_time.localeCompare(b.departure_time) || a.train_number.localeCompare(b.train_number))
        .slice(offset)
      if (window && direct) {
        window.directOffset += limit
        window.more = candidates.length > limit
      }
      if (candidates.length > limit) warnings.add(partial)
      // A later cached run can still serve a dated search when the budget runs out.
      // Never allow unrelated runs from previous searches into this snapshot.
      const selected = [
        ...candidates.slice(0,limit).map(row => ({ row, tail: false })),
        ...candidates.slice(limit).filter(row => schedules.has(row.train_number)).slice(0,4).map(row => ({ row, tail: true })),
      ]
      let failure: unknown
      let checked = 0
      for (const { row, tail } of selected) {
        try {
          const line = await stops(row.train_number)
          const segment = resolve(row,route,line)
          checked++
          if (!segment) { warnings.add(partial); continue }
          if (!grant(segment)) continue
          const exit = line.find(s => s.sequence === segment.exit)!
          const arriveDay = shift(segment.id.split('@')[1]!,exit.day-1)
          arrivals.push(Date.parse(arriveDay+'T'+row.arrival_time+':00+05:30'))
          if (direct) corridors.push(line.filter(s => s.sequence > segment.board && s.sequence < segment.exit &&
            s.stop_type === 'HALT' && s.is_stop !== false).sort((a,b) => a.sequence-b.sequence).map(s => s.station_code))
          include.add(segment.id)
          if (tail && !primary.has(segment.id)) tailOnly.add(segment.id)
          else {
            primary.add(segment.id)
            tailOnly.delete(segment.id)
          }
        } catch (error) {
          failure = error
          warnings.add(partial)
        }
      }
      if (failure && checked === 0) throw failure
      return arrivals
    }

    if (input?.mode === 'search') {
      if (input.from === input.to) throw new Fault('INFEASIBLE','Choose a different destination','to')
      const { from, to, day: date } = input
      const localNow = new Date(Date.parse(tick.now)+330*minute).toISOString()
      const ready = date === localNow.slice(0,10) ? localNow.slice(11,16) : undefined
      let directFailure: unknown
      try {
        await add({ from,to,date },input.maxChanges ? 4 : 6,undefined,ready)
      } catch (error) {
        if (input.maxChanges === 0 || !(error instanceof Fault) || !['LIMIT','MISSING'].includes(error.code)) throw error
        if (error.code === 'LIMIT') directFailure = error
        names.set(from,from)
        names.set(to,to)
        warnings.add(partial)
      }
      if (input.maxChanges > 0) {
        const rank = () => graph.paths(from,to,input.maxChanges,corridors,hubs)
        let paths = window?.paths ?? rank()
        // On a cold start a board provides candidate train numbers only. Always
        // recheck exact station pairs on the passenger's requested boarding day.
        if (!window?.paths && !corridors.length && !hubs.length && (!paths.length || !graph.score(from) || !graph.score(to))) {
          for (const station of [from,to]) {
            try {
              const trains = await boards(station,async () => {
                const body = await access.query(`stations/${station}/live`,{ window_hours: '8' })
                const rows = z.object({ success: z.literal(true), data: z.object({
                  trains: z.array(z.object({ train_number: z.string() })),
                }) }).parse(body).data.trains
                return [...new Set(rows.map(r => r.train_number).filter(n => number.safeParse(n).success))].slice(0,3)
              })
              await Promise.allSettled(trains.map(timetable))
            } catch { warnings.add(partial) }
          }
          paths = rank()
        }
        const batch = paths.slice(0,2)
        if (window) {
          window.paths = paths.slice(batch.length)
          window.more ||= window.paths.length > 0
        }
        if (!batch.length) warnings.add('Partial coverage. No further interchange candidates in this index.')
        if (paths.length > batch.length) warnings.add('More interchange candidates can be searched.')
        let probes = 0
        for (const path of batch) {
          let origin = from
          let arrivals: number[] = []
          for (const target of [...path,to]) {
            const days = new Map<string,string>()
            if (origin === from) days.set(date,ready ?? '00:00')
            else for (const arrival of arrivals) {
              const earliest = arrival + (5+input.profile.extraMin+input.profile.reserveMin)*minute
              const local = new Date(earliest+330*minute).toISOString()
              const d = local.slice(0,10)
              const time = local.slice(11,16)
              if ((days.get(d) ?? '24:00') > time) days.set(d,time)
              if (new Date(arrival+12*60*minute+330*minute).toISOString().slice(0,10) > d)
                days.set(shift(d,1),'00:00')
            }
            const inbound = arrivals
            arrivals = []
            if (days.size > 2) warnings.add(partial)
            for (const [date,after] of [...days].sort().slice(0,2)) {
              if (++probes > 12) { warnings.add(partial); break }
              try { arrivals.push(...await add({ from: origin,to: target,date },2,undefined,after,inbound)) }
              catch { warnings.add(partial) }
            }
            if (!arrivals.length) break
            origin = target
          }
        }
      }
      if (directFailure && include.size === 0) throw directFailure
    }

    const loadAdapter = async (ids: string[]) => {
      const p = ids.filter(id => primary.has(id))
      const t = ids.filter(id => tailOnly.has(id) && !primary.has(id))
      adjust(primaryCounts,p,1)
      adjust(tailCounts,t,1)
      try { return await adapter.load(tick,ids) } finally {
        adjust(primaryCounts,p,-1)
        adjust(tailCounts,t,-1)
      }
    }

    // Ask for named runs first. This also brings cold-start manual watches into the cache.
    let world: World | undefined
    if (include.size) {
      try { world = await loadAdapter([...include]) } catch { throw access.unavailable() }
    }
    if (required.size && !world) throw access.unavailable()
    if (world && input && input.mode !== 'search') {
      const parts = input.legs.map(leg => calls(world!,leg))
      for (const [i,p] of parts.entries()) {
        if (i > 0 && p.board.station !== parts[i-1]!.exit.station)
          throw new Fault('INFEASIBLE','Transfer requires the same station','legs['+i+'].boardSeq')
      }
      for (const [i,leg] of input.legs.entries()) {
        const { board, exit } = parts[i]!
        if (!board.departure || !exit.arrival || board.kind === 'pass' || exit.kind === 'pass' ||
          board.seq >= exit.seq) throw new Fault('INFEASIBLE','Invalid boarding or exit call','legs')
        const route = { from: board.station, to: exit.station, date: board.departure.scheduled.slice(0,10) }
        const rows = await listings(route)
        const train = leg.runId.split('@')[0]!
        const schedule = await stops(train)
        const listed = rows.filter(r => r.train_number === train).some(r => {
          const segment = resolve(r,route,schedule)
          return segment?.id === leg.runId && segment.board === board.seq && segment.exit === exit.seq
        })
        if (listed) grant({ id: leg.runId, board: board.seq, exit: exit.seq })
      }
      const last = parts.at(-1)!.exit.station
      const alternatives = input.mode === 'station'
        ? [{ from: input.at, to: last, date: new Date(Date.parse(input.readyAt)+330*minute).toISOString().slice(0,10) }]
        : parts.slice(1).map(p => ({ from: p.board.station, to: last, date: p.board.departure!.scheduled.slice(0,10) }))
      for (const route of alternatives) {
        if (route.from === route.to) continue
        try {
          const original = parts.find(p => p.board.station === route.from)
          const incoming = parts.find(p => p.exit.station === route.from)
          const incomingMs = incoming?.exit.arrival ? Date.parse(incoming.exit.arrival.effective) : -Infinity
          const nowMs = Date.parse(tick.now)
          const ready = input.mode === 'station' ? input.readyAt
            : Number.isFinite(incomingMs) ? new Date(Math.max(incomingMs,nowMs)).toISOString() : tick.now
          const local = new Date(Date.parse(ready)+330*minute).toISOString()
          const readyDate = local.slice(0,10)
          const target = readyDate > route.date ? { ...route, date: readyDate } : route
          if (readyDate > route.date)
            warnings.add('Backup search shifted to ' + readyDate + ' based on expected arrival.')
          await add(target,2,original?.run.id.split('@')[0],
            local.startsWith(target.date) ? local.slice(11,16) : undefined)
        } catch { warnings.add('Backup service lookup unavailable.') }
      }
      const extra = [...include].filter(id => !required.has(id))
      if (extra.length) {
        try { world = await loadAdapter(extra) } catch { warnings.add(partial) }
      }
    }

    const runs: Run[] = []
    for (const run of world?.runs ?? []) {
      if (!include.has(run.id)) continue
      const rights = permissions.filter(p => p.id === run.id)
      for (const c of run.calls) {
        c.board = c.kind === 'halt' && rights.some(p => p.board === c.seq)
        c.alight = c.kind === 'halt' && rights.some(p => p.exit === c.seq)
      }
      if (rights.length === 0) run.warnings.push('Boarding permissions unverified. Check an exact station pair.')
      runs.push(run)
    }
    if ([...required].some(id => !runs.some(run => run.id === id))) throw access.unavailable()
    if (runs.length < include.size) warnings.add(partial)
    if (runs.length && !await access.reserve(tick.now,'railcore'))
      warnings.add('Provider requests paused. Verify report times before changing trains.')
    for (const run of runs) for (const c of run.calls) names.set(c.station,c.station)
    const quotes: World['quotes'] = []
    if (search && ['GN','TQ'].includes(search.quota)) {
      if (permissions.length > 12) warnings.add('Fare estimate lookup limited to 12 segments.')
      for (const p of permissions.slice(0,12)) {
        const run = runs.find(r => r.id === p.id)
        const from = run?.calls.find(c => c.seq === p.board)?.station
        const to = run?.calls.find(c => c.seq === p.exit)?.station
        if (!from || !to || run?.status === 'cancelled') continue
        const params = { train_number: p.id.split('@')[0]!, from,to, class: search.classCode, quota: search.quota }
        try {
          const price = await prices(JSON.stringify(params),async () => {
            const body = await access.query('fares/estimate',params)
            const { data } = z.object({ success: z.literal(true), data: z.object({
              train_number: number, from_station_code: code, to_station_code: code, quota: z.string(),
              fares: z.array(z.object({ class_code: z.string(), currency: z.string(), fare: z.int().positive() })),
            }) }).parse(body)
            const rows = data.fares.filter(r => r.class_code === params.class && r.currency === 'INR')
            if (data.train_number !== params.train_number || data.from_station_code !== from ||
              data.to_station_code !== to || data.quota !== params.quota || rows.length !== 1) throw unavailable()
            const paise = rows[0]!.fare*100
            if (!Number.isSafeInteger(paise)) throw unavailable()
            return { paise, checkedAt: tick.now, expiresAt: new Date(Date.parse(tick.now)+5*minute).toISOString() }
          })
          quotes.push({ ...price, leg: { runId: p.id,boardSeq: p.board,exitSeq: p.exit },
            classCode: search.classCode, quota: search.quota, availability: 'unknown' })
        } catch { warnings.add('Some fare estimates unavailable. Verify with the booking provider.') }
      }
    }
    const known = new Map(world?.stations.map(s => [s.code,s]))
    return {
      source: 'railcore' as const, now: tick.now, version: tick.now,
      runs, stations: [...names].map(([code,name]) => known.get(code) ?? { code,name,aliases: [] }),
      quotes, warnings: [...warnings],
    }
  }

  function calls(world: World, leg: Leg) {
    const run = world.runs.find(r => r.id === leg.runId)
    if (!run) throw access.unavailable()
    const board = run.calls.find(c => c.seq === leg.boardSeq)
    const exit = run.calls.find(c => c.seq === leg.exitSeq)
    if (!board || !exit) throw new Fault('MISSING','Unknown stop sequence','legs')
    return { run, board, exit }
  }
  return { load, stations }
}
