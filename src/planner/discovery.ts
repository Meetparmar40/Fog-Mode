import type { Call, Journey, Run } from '../../contracts/index.ts'
import {
  datedRun, epoch, journey, key, lexical, minute, risk, segment, signature, transfer,
  type Context, type Segment,
} from './journey.ts'

const hour = 60 * minute
const horizon = 48 * hour
const transferWindow = 12 * hour
const labelLimit = 32
const expansionLimit = 50_000
const resultLimit = 10

type Route = {
  start: string
  destination: string
  ready: number
  prior?: Segment
  excluded?: Set<string>
  baseline?: Journey
}

type Boarding = {
  run: Run
  board: Call
  index: number
  time: number
  end: Call | undefined
}

function alightable(call: Call) {
  return call.kind === 'halt' && call.alight && call.arrival && !call.arrival.actual
}

function validRoute(run: Run, stations: Set<string>) {
  if (!datedRun(run)) return false
  let last = -Infinity
  for (const [i, call] of run.calls.entries()) {
    if (!stations.has(call.station)) return false
    if (call.kind === 'halt' && ((!call.arrival && i > 0) || (!call.departure && i < run.calls.length - 1)))
      return false
    for (const event of [call.arrival, call.departure]) {
      if (!event) continue
      const scheduled = Date.parse(event.scheduled)
      if (scheduled < last) return false
      last = scheduled
    }
  }
  return true
}

// Build once per snapshot. A reverse scan also records the first reachable
// destination call after each boarding, including runs with repeated codes.
function departures(ctx: Context, route: Route, stations: Set<string>) {
  const index = new Map<string, Boarding[]>()
  let incomplete = false
  for (const run of ctx.world.runs) {
    if (route.excluded?.has(run.id) || run.status === 'cancelled' || run.status === 'complete') continue
    if (!validRoute(run, stations)) {
      incomplete = true
      continue
    }
    let end: Call | undefined
    for (let i = run.calls.length - 1; i >= 0; i--) {
      const board = run.calls[i]!
      if (board.seq <= (run.lastPassedSeq ?? 0) || board.departure?.actual) break
      if (board.station === route.destination && alightable(board)) end = board
      if (board.kind === 'halt' && board.board && board.departure && board.station !== route.destination) {
        const time = epoch(board.departure)
        if (time >= route.ready && (board.station === route.start || end || (ctx.input.mode === 'search' && ctx.input.maxChanges > 1))) {
          const list = index.get(board.station) ?? []
          list.push({ run, board, index: i, time, end })
          index.set(board.station, list)
        }
      }
      if (board.arrival?.actual) break
    }
  }
  for (const list of index.values()) {
    list.sort((a, b) => a.time - b.time || lexical(a.run.id, b.run.id) || a.board.seq - b.board.seq)
  }
  return { index, incomplete }
}

function lowerBound(list: Boarding[], time: number) {
  let lo = 0
  let hi = list.length
  while (lo < hi) {
    const mid = (lo + hi) >>> 1
    if (list[mid]!.time < time) lo = mid + 1
    else hi = mid
  }
  return lo
}

function admit(ctx: Context, prior: Segment | undefined, candidate: Segment, ready: number) {
  const { run, leg, departure, arrival } = candidate
  const depart = epoch(departure)
  const scheduled = Date.parse(departure.scheduled)
  const id = key(leg)
  if (depart < ready || epoch(arrival) < depart || Date.parse(arrival.scheduled) < scheduled ||
    (!ctx.retained.has(id) && ctx.quotes.get(id)?.availability === 'unavailable')) return null

  const discovery = ctx.input.mode === 'search'
  const start = prior ? epoch(prior.arrival) : ready
  if ((prior || !discovery) && depart - start > transferWindow) return null
  const change = prior && transfer(ctx, prior, candidate)
  if (change && (change.band === 'missed' || change.slackMin < 0)) return null
  const allowance = (change?.requiredMin ?? 0) * minute
  const needed = Math.max(ready, start + allowance)
  const short = prior && scheduled - Date.parse(prior.arrival.scheduled) < allowance
  if (depart < needed || (discovery && short)) return null

  const warnings: string[] = []
  const age = run.reportedAt ? ctx.now - Date.parse(run.reportedAt) : Infinity
  if (scheduled < needed || short) {
    if (age < -minute || age > 5 * minute || depart <= scheduled ||
      departure.basis === 'scheduled' || departure.basis === 'scenario') return null
    warnings.push('This change depends on delay. Verify the departure before changing trains.')
  }
  if (change?.band === 'unknown' || change?.reliability === 'low' || departure.basis === 'scheduled' ||
    age > 15 * minute || age < -minute)
    warnings.push('Timing uncertain. Verify the timetable and latest reports.')
  return { change, warnings }
}

function label(part: Segment, view: Journey, parts: Segment[] = [part]) {
  return {
    part, parts, view, path: signature(view), arrival: Date.parse(view.arrive), departure: Date.parse(view.depart),
    margin: Math.min(...view.changes.map(c => c.conservativeMin ?? -Infinity)),
  }
}
type Label = ReturnType<typeof label>

function arrival(a: Label, b: Label) {
  return a.arrival - b.arrival || a.view.legs.length - b.view.legs.length || lexical(a.path, b.path)
}

function rank(ctx: Context, a: Label, b: Label) {
  if (ctx.input.sort === 'cost') {
    const price = ctx.input.mode === 'search' ? 'totalPaise' : 'additionalPaise'
    const diff = (a.view[price] ?? Infinity) - (b.view[price] ?? Infinity)
    if (diff) return diff
  }
  if (ctx.input.sort === 'reliability')
    return risk(a.view) - risk(b.view) || b.margin - a.margin || arrival(a, b)
  return arrival(a, b)
}

// Keep the best label for each incoming run where possible. Each bucket
// belongs to one station in one boarding round and never grows past the cap.
function retain(ctx: Context, bucket: Label[], item: Label) {
  let lo = 0
  let hi = bucket.length
  while (lo < hi) {
    const mid = (lo + hi) >>> 1
    if (rank(ctx, bucket[mid]!, item) < 0) lo = mid + 1
    else hi = mid
  }
  if (bucket[lo]?.path === item.path) return false
  bucket.splice(lo, 0, item)
  if (bucket.length <= labelLimit) return false
  const seen = new Set<string>()
  let discard = labelLimit
  for (const [i, entry] of bucket.entries()) {
    if (seen.has(entry.part.run.id)) discard = i
    seen.add(entry.part.run.id)
  }
  bucket.splice(discard, 1)
  return true
}

export function enumerate(ctx: Context, route: Route, stations: Set<string>) {
  const { input } = ctx
  const { start, destination, ready, prior, baseline } = route
  const { index, incomplete } = departures(ctx, route, stations)
  const first = index.get(start) ?? []
  const day = input.mode === 'search' ? Date.parse(input.day + 'T00:00:00+05:30') : null
  const connect = input.mode !== 'search' || input.maxChanges > 0
  let prefixes = new Map<string, Label[]>()
  const direct: Label[] = []
  const connected: Label[] = []
  let next: Label | undefined
  let expanded = 0
  let limited = false

  function complete(item: Label, bucket: Label[]) {
    if (baseline && baseline.legs.length > 1 && (!next || item.departure < next.departure ||
      (item.departure === next.departure && arrival(item, next) < 0))) next = item
    if (input.mode !== 'manual' && retain(ctx, bucket, item)) limited = true
  }

  // First boarding is chosen by scheduled IST day, independent of the run's origin day.
  roundOne: for (const entry of first) {
    const { run, board, time } = entry
    const scheduled = Date.parse(board.departure!.scheduled)
    if (day !== null && (scheduled < ready || scheduled >= day + 24 * hour)) continue
    if (!connect && !entry.end) continue
    for (let i = entry.index + 1; i < run.calls.length; i++) {
      const exit = run.calls[i]!
      if (!alightable(exit)) continue
      if (++expanded > expansionLimit) break roundOne
      const final = exit.station === destination
      if (!final && (!connect || exit.station === start || exit.station === prior?.board.station ||
        !index.has(exit.station))) continue
      const part = segment(run, board, exit)
      const admission = epoch(part.arrival) <= time + horizon && admit(ctx, prior, part, ready)
      if (admission) {
        const item = label(part, journey(ctx, [part], [], baseline, admission.warnings))
        if (final) complete(item, direct)
        else {
          const group = prefixes.get(exit.station) ?? []
          if (retain(ctx, group, item)) limited = true
          prefixes.set(exit.station, group)
        }
      }
      if (final) break
    }
  }

  const rounds = input.mode === 'search' ? input.maxChanges : 1
  roundsLoop: for (let depth = 1; depth <= rounds && prefixes.size; depth++) {
    const following = new Map<string, Label[]>()
    for (const [station, labels] of prefixes) {
      const list = index.get(station)!
      for (const prefix of labels) {
        const until = Math.min(prefix.arrival + transferWindow, prefix.departure + horizon)
        for (let i = lowerBound(list, prefix.arrival); i < list.length; i++) {
          const { time, run, board, index: position, end } = list[i]!
          if (time > until) break
          if (prefix.parts.some(p => p.run.id === run.id)) continue
          if (depth === rounds && !end) continue
          const exits = depth === rounds ? [end!] : run.calls.slice(position + 1)
          for (const exit of exits) {
            if (++expanded > expansionLimit) break roundsLoop
            if (!alightable(exit)) continue
            const final = exit.station === destination
            if (!final && (!index.has(exit.station) || exit.station === station ||
              prefix.parts.some(p => p.board.station === exit.station))) continue
            const part = segment(run, board, exit)
            if (epoch(part.arrival) > prefix.departure + horizon) continue
            const admission = admit(ctx, prefix.part, part, ready)
            if (!admission?.change) continue
            const parts = [...prefix.parts, part]
            const view = journey(ctx, parts, [...prefix.view.changes, admission.change], baseline,
              [...prefix.view.warnings, ...admission.warnings])
            const item = label(part, view, parts)
            if (final) {
              complete(item, connected)
              break
            }
            const bucket = following.get(exit.station) ?? []
            if (retain(ctx, bucket, item)) limited = true
            following.set(exit.station, bucket)
          }
        }
      }
    }
    prefixes = following
  }
  const results = [...direct, ...connected].sort((a, b) => rank(ctx, a, b))
  const warnings: string[] = []
  if (incomplete) warnings.push('Partial coverage. Some runs have inconsistent dates, calls or stations.')
  if (limited) warnings.push('Search limit reached at ' + labelLimit + ' paths per station per boarding round. Other services may exist.')
  if (expanded > expansionLimit) warnings.push('Search limit reached at 50,000 downstream expansions.')
  if (results.length > resultLimit) warnings.push('Showing the top ' + resultLimit + ' ranked journeys.')
  return {
    options: results.slice(0, resultLimit).map(item => item.view),
    overflow: results.slice(resultLimit).map(item => item.view), next: next?.view ?? null,
    truncated: limited || expanded > expansionLimit, warnings,
  }
}
