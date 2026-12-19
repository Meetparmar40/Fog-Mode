import { z } from 'zod'
import { Run, Station, type Call } from '../../contracts/index.ts'
import { ist, minute, scheduled, type Evidence, type EventTime } from './snapshot.ts'

const code = Station.shape.code
const name = z.string().trim().min(1)
const date = z.iso.date()
const instant = z.iso.datetime({ offset: true }).transform(value => ist(Date.parse(value)))
const clock = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/)
const stop = z.object({
  sequence: z.int().positive(), station_code: code, station_name: name,
  stop_type: z.enum(['ORIGIN', 'HALT', 'PASSING', 'DESTINATION']),
  day: z.int().positive(),
})
const identity = {
  train_number: z.string().regex(/^\d{4,6}$/), train_name: name,
  source_station_code: code, destination_station_code: code,
}

// A board can identify candidate runs, but cannot establish their full itinerary or permissions.
const board = z.object({
  success: z.literal(true),
  data: z.object({
    station_code: code, window_hours: z.union([z.literal(4), z.literal(8)]),
    window: z.object({ from: instant, to: instant }),
    trains: z.array(z.object({
      train_number: name, start_date: date, scheduled_departure: instant.nullish(),
      estimated_departure: instant.nullish(), timing_basis: z.enum(['scheduled', 'live']),
      last_reported_at: instant.nullish(), platform_number: name.nullish(),
      platform_basis: z.enum(['announced', 'expected', 'usual']).nullish(),
      status: name, cancellation: z.object({ status: name }),
    })),
  }),
})

export function readBoard(body: unknown, station: string) {
  const { data } = board.parse(body)
  const { from, to } = data.window
  if (data.station_code !== station || Date.parse(to) - Date.parse(from) !== (2 + data.window_hours) * 60 * minute)
    throw Error('Unexpected station board')
  const departures = data.trains.flatMap(row => {
    const id = row.train_number + '@' + row.start_date
    if (!Run.shape.id.safeParse(id).success || !row.scheduled_departure ||
      row.cancellation.status !== 'NOT_CANCELLED' || ['DEPARTED', 'CANCELLED', 'DIVERTED'].includes(row.status))
      return []
    const basis = row.platform_basis
    const platform = basis === 'announced' || basis === 'expected' ? row.platform_number ?? null : null
    return [{
      id, scheduled: row.scheduled_departure,
      expected: row.timing_basis === 'live' ? row.estimated_departure ?? null : null,
      reportedAt: row.last_reported_at ?? null, platform, platformBasis: platform ? basis : 'unknown',
    }]
  })
  return { station, from, to, departures }
}

const days = ['SUN', 'MON', 'TUE', 'WED', 'THU', 'FRI', 'SAT'] as const
const timetable = z.object({
  success: z.literal(true),
  data: z.object({
    ...identity, running_days: z.array(z.enum(days)),
    valid_from: date.nullish(), valid_to: date.nullish(),
    stops: z.array(stop.extend({ arrival_time: clock.nullish(), departure_time: clock.nullish() })).min(2),
  }),
})

export type Permissions = (runId: string, seq: number) => Pick<Call, 'board' | 'alight'> | undefined

export function origin(id: string) {
  Run.shape.id.parse(id)
  return date.parse(id.split('@')[1])
}

export function readSchedule(body: unknown, id: string, now: string, permissions: Permissions): Evidence {
  const day = origin(id)
  const start = Date.parse(day + 'T00:00:00+05:30')
  const { data } = timetable.parse(body)
  const weekday = days[new Date(day).getUTCDay()]!
  if (data.train_number + '@' + day !== id || !data.running_days.includes(weekday) ||
    (data.valid_from && Date.parse(day) < Date.parse(data.valid_from)) ||
    (data.valid_to && Date.parse(day) > Date.parse(data.valid_to)) ||
    data.source_station_code !== data.stops[0]!.station_code ||
    data.destination_station_code !== data.stops.at(-1)!.station_code)
    throw Error('Unsupported service day or route')

  let previous = -Infinity
  let seq = 0
  const stations = new Map<string, Station>()
  const calls = data.stops.map((s, i): Call => {
    const first = i === 0
    const last = i === data.stops.length - 1
    const pass = s.stop_type === 'PASSING'
    if (s.sequence <= seq || first !== (s.stop_type === 'ORIGIN') || last !== (s.stop_type === 'DESTINATION') ||
      first !== (s.arrival_time == null) || last !== (s.departure_time == null) || (first && s.day !== 1))
      throw Error('Invalid schedule stop')
    seq = s.sequence
    stations.set(s.station_code, { code: s.station_code, name: s.station_name, aliases: [] })
    function event(value: string | null | undefined, departure: boolean) {
      if (!value) return null
      let ms = start + ((s.day - 1) * 1440 + Number(value.slice(0, 2)) * 60 + Number(value.slice(3))) * minute
      if (departure && s.arrival_time && ms < previous) ms += 1440 * minute
      if (ms < previous) throw Error('Reversed schedule')
      previous = ms
      return scheduled(ist(ms))
    }
    const rights = pass ? { board: false, alight: false } : permissions(id, seq)
    if (!rights || (first && rights.alight) || (last && rights.board)) throw Error('Unverified stop permissions')
    return {
      seq, station: s.station_code, kind: pass ? 'pass' : 'halt', board: rights.board, alight: rights.alight,
      arrival: event(s.arrival_time, false), departure: event(s.departure_time, true),
      // A booked platform alone is neither an expected nor an announced platform.
      platform: null, platformBasis: 'unknown', platformChanged: false,
    }
  })
  const run = Run.parse({
    id, name: data.train_name, source: 'railcore', calls, status: 'scheduled', reportedAt: null,
    fetchedAt: now, movement: 'unknown', lastPassedSeq: null, warnings: [],
  })
  return { run, stations: [...stations.values()], delay: null }
}

const observation = stop.extend({
  scheduled_arrival: instant.nullish(), scheduled_departure: instant.nullish(),
  actual_arrival: instant.nullish(), actual_departure: instant.nullish(),
  eta: instant.nullish(), etd: instant.nullish(),
  timing_basis: z.enum(['predicted', 'estimated', 'reported', 'scheduled', 'cancelled']),
  platform_number: name.nullish(),
  platform_basis: z.enum(['announced', 'expected', 'usual']).nullish(),
  is_diverted: z.boolean().optional(),
})
const live = z.object({
  success: z.literal(true),
  data: z.object({
    ...identity, journey_date: date, last_reported_at: instant.nullish(),
    status: name, delay_minutes: z.int().nullish(),
    cancellation: z.object({
      status: z.enum(['NOT_CANCELLED', 'CANCELLED', 'PARTIALLY_CANCELLED']),
      fully_cancelled: z.boolean(),
    }),
    official_notice: z.object({}).nullish(), stations: z.array(observation).min(2),
  }),
})

export function readLive(body: unknown, schedule: Evidence, now: string): Evidence {
  const { data } = live.parse(body)
  const base = schedule.run
  const until = Date.parse(now) + minute
  const report = data.last_reported_at ?? null
  const cancelled = data.cancellation.status === 'CANCELLED'
  const halts = base.calls.filter(c => c.kind !== 'pass')
  const haltOnly = data.stations.length !== base.calls.length && data.stations.length === halts.length
  const matched = data.stations.length === base.calls.length ? base.calls : haltOnly ? halts : null
  const denseSeq = haltOnly && data.stations.every((s, idx) => s.sequence === idx + 1)
  if (data.train_number + '@' + data.journey_date !== base.id ||
    data.source_station_code !== base.calls[0]!.station || data.destination_station_code !== base.calls.at(-1)!.station ||
    !matched || (report && Date.parse(report) > until) ||
    cancelled !== data.cancellation.fully_cancelled || cancelled !== (data.status === 'CANCELLED'))
    throw Error('Inconsistent run evidence')

  const diverted = data.status === 'DIVERTED' || data.stations.some(s => s.is_diverted)
  const uncertain = data.cancellation.status === 'PARTIALLY_CANCELLED' || data.official_notice != null
  const status = cancelled ? 'cancelled' : diverted ? 'diverted' : uncertain ? 'unknown'
    : ['RUNNING', 'AT_STATION'].includes(data.status) ? 'running'
      : ['COMPLETED', 'COMPLETE', 'ARRIVED'].includes(data.status) ? 'complete'
        : data.status === 'NOT_STARTED' ? 'scheduled' : 'unknown'
  const warnings: string[] = []
  if (diverted || uncertain) warnings.push('Route exception requires confirmation')
  else if (status === 'unknown') warnings.push('Unknown provider status')
  const run: Run = { ...base, reportedAt: report, fetchedAt: now, status, warnings }
  const updates = new Map<number, Call>()
  matched.forEach((c, i) => {
    const s = data.stations[i]!
    const kind = c.seq === base.calls[0]!.seq ? 'ORIGIN'
      : c.seq === base.calls.at(-1)!.seq ? 'DESTINATION'
        : c.kind === 'pass' ? 'PASSING' : 'HALT'
    const seqMatches = denseSeq ? s.sequence === i + 1 : s.sequence === c.seq
    if (!seqMatches || s.station_code !== c.station || s.stop_type !== kind ||
      (s.scheduled_arrival ?? null) !== (c.arrival?.scheduled ?? null) ||
      (s.scheduled_departure ?? null) !== (c.departure?.scheduled ?? null))
      throw Error('Live stop does not match timetable')
    function event(t: EventTime | null, forecast?: string | null, actual?: string | null): EventTime | null {
      if (!t) {
        if (forecast || actual) throw Error('Unexpected endpoint timing')
        return null
      }
      if (actual) {
        if (Date.parse(actual) > until || !report) throw Error('Unverified actual')
        return { ...t, actual, basis: 'reported' }
      }
      if (!cancelled && forecast && (s.timing_basis === 'predicted' || s.timing_basis === 'estimated'))
        return { ...t, expected: forecast, basis: s.timing_basis }
      return t
    }
    const platform = c.kind === 'pass' || s.platform_basis === 'usual' ? null : s.platform_number ?? null
    const platformBasis = !platform ? 'unknown' : s.platform_basis === 'announced' ? 'announced' : 'expected'
    updates.set(c.seq, {
      ...c, platform, platformBasis,
      arrival: event(c.arrival, s.eta, s.actual_arrival), departure: event(c.departure, s.etd, s.actual_departure),
    })
  })
  run.calls = base.calls.map(c => updates.get(c.seq) ?? c)
  return { ...schedule, run, delay: data.delay_minutes ?? null }
}
