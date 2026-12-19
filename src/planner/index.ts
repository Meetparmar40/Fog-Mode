import {
  PlanInput, Result, World, type Journey, type Planner, type PlanOutcome, type Run,
} from '../../contracts/index.ts'
import { datedRun, ist, journey, lexical, segment, tickets, transfer, type Context, type Request, type Segment } from './journey.ts'
import { enumerate } from './discovery.ts'
import { recover } from './recovery.ts'

type Failure = Extract<PlanOutcome, { ok: false }>
function failure(field: string, message: string, code: Failure['code'] = 'INFEASIBLE'): Failure {
  return { ok: false, code, field, message }
}

function manual(ctx: Context<Request>, runs: Map<string, Run>, stations: Set<string>): Segment[] | Failure {
  const parts: Segment[] = []
  const used = new Set<string>()
  const visited = new Set<string>()
  for (const [i, leg] of ctx.input.legs.entries()) {
    const field = 'legs[' + i + '].'
    const day = leg.runId.split('@')[1]!
    const date = Date.parse(day)
    if (!Number.isFinite(date) || new Date(date).toISOString().slice(0, 10) !== day)
      return failure(field + 'runId', 'Invalid train origin date.')
    const run = runs.get(leg.runId)
    if (!run) return failure(field + 'runId', 'Dated run outside snapshot coverage.', 'MISSING')
    if (used.has(run.id)) return failure(field + 'runId', 'A run cannot be used twice.')
    used.add(run.id)
    if (!datedRun(run)) return failure(field + 'runId', 'Invalid origin date or call sequence order.')
    const board = run.calls.find(c => c.seq === leg.boardSeq)
    const exit = run.calls.find(c => c.seq === leg.exitSeq)
    if (!board || !stations.has(board.station)) return failure(field + 'boardSeq', 'Boarding call or station missing.', 'MISSING')
    if (!exit || !stations.has(exit.station)) return failure(field + 'exitSeq', 'Exit call or station missing.', 'MISSING')
    if (run.calls.some(c => !stations.has(c.station)))
      return failure(field + 'runId', 'Run references a missing station.', 'MISSING')
    if (board.seq >= exit.seq) return failure(field + 'exitSeq', 'Choose a later exit call.')
    // Explicit disruptions can remove a previously valid permission on an existing ticket.
    if (!board.departure || board.kind === 'pass' || (!board.board && board.kind !== 'skipped' && run.status !== 'cancelled'))
      return failure(field + 'boardSeq', 'Boarding is not permitted here.')
    if (!exit.arrival || exit.kind === 'pass' || (!exit.alight && exit.kind !== 'skipped' && run.status !== 'cancelled'))
      return failure(field + 'exitSeq', 'Alighting is not permitted here.')
    const previous = parts.at(-1)
    if (previous && previous.exit.station !== board.station)
      return failure(field + 'boardSeq', 'Board at the preceding exit station.')
    if (previous && Date.parse(board.departure.scheduled) < Date.parse(previous.arrival.scheduled))
      return failure(field + 'boardSeq', 'Scheduled departure precedes the incoming arrival.')
    visited.add(board.station)
    if (visited.has(exit.station) || Date.parse(exit.arrival.scheduled) < Date.parse(board.departure.scheduled))
      return failure(field + 'exitSeq', 'Repeated station or reversed scheduled times.')
    parts.push(segment(run, board, exit))
  }
  return parts
}

export const plan: Planner = (snapshot, request, assess) => {
  const parsed = PlanInput.safeParse(request)
  if (!parsed.success) return failure(parsed.error.issues[0]?.path.join('.') || 'input', 'Invalid planning input.')
  const input = parsed.data
  const checked = World.safeParse(snapshot)
  if (!checked.success) return failure('world', 'Invalid timetable snapshot.')
  const world = checked.data
  const now = Date.parse(world.now)
  const runs = new Map(world.runs.map(r => [r.id, r]))
  const stations = new Set(world.stations.map(s => s.code))
  if (runs.size !== world.runs.length || stations.size !== world.stations.length ||
    world.runs.some(r => r.source !== world.source)) return failure('world', 'Ambiguous or mixed snapshot.')

  const warnings = [...world.warnings]
  function success(baseline: Journey | null, options: Journey[], next: Journey | null, truncated = false): PlanOutcome {
    const referenced = new Set([baseline, ...options, next].flatMap(j => j?.legs.map(l => l.runId) ?? []))
    const selected = world.runs.filter(r => referenced.has(r.id)).sort((a, b) => lexical(a.id, b.id))
    const codes = new Set(selected.flatMap(r => r.calls.map(c => c.station)))
    const names = world.stations.filter(s => codes.has(s.code)).sort((a, b) => lexical(a.code, b.code))
    return { ok: true, result: Result.parse({
      now: ist(now), source: world.source, version: world.version, stations: names, runs: selected,
      baseline, options, next, truncated, warnings,
    }) }
  }

  if (input.mode === 'search') {
    if (!stations.has(input.from)) return failure('from', 'Unknown origin station.', 'MISSING')
    if (!stations.has(input.to)) return failure('to', 'Unknown destination station.', 'MISSING')
    if (input.from === input.to) return failure('to', 'Choose a different destination.')
    const ready = Math.max(now, Date.parse(input.day + 'T00:00:00+05:30'))
    const ctx = { world, now, input, assess, ...tickets(world, input, now) }
    const search = enumerate(ctx, { start: input.from, destination: input.to, ready }, stations)
    warnings.push(...search.warnings)
    if (input.maxChanges === 2) warnings.push('Partial coverage. Only direct and one-change journeys were searched.')
    if (!search.options.length) warnings.push('No feasible journey in this snapshot for the requested IST boarding day.')
    if (!search.options.length || search.truncated || input.maxChanges === 2)
      warnings.push(input.maxChanges === 0 ? 'Direct trains only, within 48 hours of departure.' :
        'Search allows one change, 12 hours per transfer and 48 hours from first departure.')
    return success(null, search.options, null, search.truncated || input.maxChanges === 2)
  }
  if (input.mode === 'station') {
    if (!stations.has(input.at)) return failure('at', 'Unknown recovery station.', 'MISSING')
    if (Date.parse(input.readyAt) < now) return failure('readyAt', 'Ready time must be at or after now.')
  }
  const ctx = { world, now, input, assess, ...tickets(world, input, now) }
  const parts = manual(ctx, runs, stations)
  if (!Array.isArray(parts)) return parts
  const changes = parts.slice(1).map((part, i) => transfer(ctx, parts[i]!, part))
  const baseline = journey(ctx, parts, changes)
  if (input.mode === 'aboard') {
    warnings.push('Aboard recovery is not implemented in this build. Showing the original journey only.')
    return success(baseline, [], null)
  }
  if (parts.length === 1 && input.mode === 'manual') return success(baseline, [], null)
  const recovery = recover(ctx, parts, baseline, stations)
  warnings.push(...recovery.warnings)
  if (!recovery.next && parts.length > 1) warnings.push('No feasible replacement found in this snapshot.')
  if (input.mode === 'station' && !recovery.options.length) warnings.push('No onward options from the confirmed station.')
  return success(baseline, recovery.options, recovery.next, recovery.truncated)
}
