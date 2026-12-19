// Manual only. Run once from the repo root with node tests/rail/railcore-smoke.ts --live
// This file is outside the *.test.ts suite. Never print provider data or thrown errors.
import { z } from 'zod'
import { readBoard, readLive, readSchedule } from '../../src/rail/railcore.ts'
import { ist, type Evidence } from '../../src/rail/snapshot.ts'

type Row = Record<string, unknown>
const object = (v: unknown): Row => v && typeof v === 'object' && !Array.isArray(v) ? v as Row : {}
const rows = (v: unknown): Row[] => Array.isArray(v) ? v.map(object) : []
const type = (v: unknown) => v === null ? 'null' : Array.isArray(v) ? 'array' : typeof v

function summarize(items: Row[], fields: string[]) {
  const kinds = fields.map(field => [field, [...new Set(items.map(r => type(r[field])))].sort().join('|')])
  console.log({ count: items.length, types: Object.fromEntries(kinds) })
}

function check<T>(label: string, fn: () => T) {
  try {
    const result = fn()
    console.log(label, 'adapter accepted')
    return result
  } catch (error) {
    process.exitCode = 1
    if (error instanceof z.ZodError) {
      // Only schema-defined paths and validation codes, never offending values.
      const issues = error.issues.map(i => i.path.map(p => typeof p === 'number' ? '[]' : p).join('.') + ' ' + i.code)
      console.log(label, 'schema mismatch', [...new Set(issues)].slice(0, 12))
    } else {
      const known = ['Unsupported service day or route', 'Invalid schedule stop', 'Reversed schedule',
        'Inconsistent run evidence', 'Live stop does not match timetable', 'Unexpected endpoint timing',
        'Unverified actual', 'Unexpected station board']
      console.log(label, error instanceof Error && known.includes(error.message) ? error.message : 'adapter rejected')
    }
  }
}

let attempts = 0
async function main() {
  const key = process.env.FOG_RAILCORE_KEY?.trim()
  const cap = Number(process.env.FOG_MAX_PROVIDER_CALLS)
  if (process.argv[2] !== '--live' || !key || process.env.FOG_SOURCE !== 'railcore' ||
    !Number.isSafeInteger(cap) || cap < 1 || cap > 10) {
    console.log('Skipped. Require --live, FOG_SOURCE=railcore, FOG_RAILCORE_KEY and a call limit of 1 to 10.')
    process.exitCode = 1
    return
  }

  async function get(label: string, path: string) {
    if (attempts >= cap) throw Error()
    attempts++
    const response = await fetch('https://ir.railcore.tech/v1/' + path, {
      headers: { 'X-RailCore-Key': key! }, redirect: 'error', signal: AbortSignal.timeout(2000),
    })
    console.log(attempts, label, response.status)
    if (!response.ok) {
      process.exitCode = 1
      await response.body?.cancel()
      if ([401, 403, 429].includes(response.status)) throw Error()
      return
    }
    const body = object(await response.json())
    if (body.success !== true) {
      console.log(label, 'unexpected success envelope')
      process.exitCode = 1
      return
    }
    return body
  }

  const start = Date.now()
  const today = ist(start).slice(0, 10)
  const yesterday = ist(start - 86_400_000).slice(0, 10)
  const search = await get('station search', 'stations/search?q=NDLS&limit=5')
  if (search) {
    const data = search.data
    const stations = Array.isArray(data) ? data : object(data).stations
    console.log('Station search has no adapter. Data shape', type(data), 'stations', type(stations))
    summarize(rows(stations), ['station_code', 'station_name', 'code', 'name', 'aliases'])
  }

  let overnight: Evidence | undefined
  for (const [number, date] of [['12951', today], ['12723', yesterday]] as const) {
    const base = 'trains/' + number
    const schedule = await get(number + ' schedule', base + '/schedule?include_intermediate=true')
    if (!schedule) continue
    const stops = rows(object(schedule.data).stops)
    summarize(stops, ['sequence', 'day', 'stop_type', 'arrival_time', 'departure_time', 'board', 'alight',
      'boarding_allowed', 'alighting_allowed', 'platform_number'])
    // Deny-all test double only exercises parsing. No permission or eligibility is inferred.
    const parsed = check('Schedule (permissions unverified)', () =>
      readSchedule(schedule, number + '@' + date, ist(Date.now()), () => ({ board: false, alight: false })))
    if (number === '12723') overnight = parsed
    const live = await get(number + ' live', base + '/live?date=' + date)
    if (!live) continue
    const data = object(live.data)
    const calls = rows(data.stations)
    summarize(calls, ['sequence', 'day', 'timing_basis', 'actual_arrival', 'actual_departure', 'eta', 'etd',
      'platform_number', 'platform_basis', 'is_stopping', 'board', 'alight'])
    console.log({
      originDayMatches: data.journey_date === date, report: type(data.last_reported_at),
      sameOrderedCalls: calls.length > 0 && calls.length === stops.length &&
        calls.every((c, i) => c.sequence === stops[i]?.sequence && c.station_code === stops[i]?.station_code),
    })
    if (parsed) check('Live', () => readLive(live, parsed, ist(Date.now())))
    else console.log('Live comparison blocked by schedule rejection')
  }

  const board = await get('station board', 'stations/NDLS/live?window_hours=8')
  if (board) {
    summarize(rows(object(board.data).trains), ['start_date', 'platform_basis', 'platform_number', 'scheduled_departure'])
    check('Station board', () => readBoard(board, 'NDLS'))
  }

  const calls = overnight?.run.calls
  const from = calls?.find(c => c.kind === 'halt' && c.departure?.scheduled.startsWith(today))?.station
  const to = calls?.at(-1)?.station
  console.log('Between-station search has no adapter. Overnight comparison available', !!from && !!to)
  for (const date of [today, ist(start + 86_400_000).slice(0, 10)]) {
    const pair = from && to ? 'from=' + from + '&to=' + to : 'from=BSL&to=ADI'
    const response = await get('between stations ' + date, 'routes/trains?' + pair + '&date=' + date + '&quota=GN&match=city&trains=all')
    if (!response) continue
    const data = object(response.data)
    const trains = rows(data.trains)
    summarize(trains, ['train_number', 'journey_date', 'start_date', 'departure_time', 'arrival_time', 'running_days'])
    if (from && to) console.log({
      exactEndpoints: data.from_station_code === from && data.to_station_code === to,
      requestedDateMatches: data.journey_date === date,
      exampleTrainListed: trains.some(r => r.train_number === '12723'),
    })
  }
}

try {
  await main()
} catch {
  console.log('Stopped on budget, access, rate limit, timeout, transport or response failure. No retry.')
  process.exitCode = 1
} finally {
  console.log('Provider attempts this run', attempts)
}
