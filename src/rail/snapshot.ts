import { World, type Run, type Station } from '../../contracts/index.ts'
import { withMotion, type Motion } from './motion.ts'
import { trainsAhead, type Passage } from './ahead.ts'
import { freshness, ist, minute, resolveEvent, type EventTime } from './timing.ts'

export { ist, minute, type EventTime }
export type Evidence = { run: Run, stations: Station[], delay: number | null, motion?: Motion, ahead?: Passage[] }

export function scheduled(time: string): EventTime {
  return {
    scheduled: time, effective: time, expected: null, actual: null,
    earliest: null, latest: null, basis: 'scheduled',
  }
}

// Recompute from the original evidence on every read, including cache hits.
function project(row: Evidence, now: number): Run {
  const run = row.motion ? withMotion(row.run, row.motion, now) : row.run
  const age = freshness(run, now)
  const warnings = new Set(run.warnings)
  if (age === 'missing') warnings.add('No live report')
  if (age === 'invalid') warnings.add('Invalid future report')
  if (age === 'stale') warnings.add('Stale report')
  if (age === 'aging') warnings.add('Aging report')
  const clue = trainsAhead(run, row.ahead ?? [], now)
  if (clue) warnings.add(clue)
  const calls = run.calls.map(c => {
    const arrival = resolveEvent(run, c, 'arrival', now, row.delay)
    const departure = resolveEvent(run, c, 'departure', now, row.delay)
    if (run.status === 'running' && c.kind === 'halt' && c.seq > (run.lastPassedSeq ?? 0) &&
      [arrival, departure].some(t => t && !t.actual && Date.parse(t.effective) <= now))
      warnings.add('Overdue observation')
    return { ...c, arrival, departure }
  })
  return { ...run, calls, warnings: [...warnings] }
}

export function snapshot(now: string, source: Run['source'], version: string, rows: Evidence[], warnings: string[]) {
  const stations = new Map<string, Station>()
  const ids = new Set<string>()
  for (const { run, stations: names } of rows) {
    for (const station of names) stations.set(station.code, station)
    if (run.source !== source || ids.has(run.id)) throw Error('Inconsistent rail coverage')
    ids.add(run.id)
    let seq = 0
    let last = -Infinity
    for (const [i, c] of run.calls.entries()) {
      if (c.seq <= seq || !stations.has(c.station) ||
        (i === 0) !== (c.arrival === null) || (i === run.calls.length - 1) !== (c.departure === null) ||
        (c.board && (!c.departure || c.kind !== 'halt')) || (c.alight && (!c.arrival || c.kind !== 'halt')))
        throw Error('Invalid rail call')
      seq = c.seq
      for (const event of [c.arrival, c.departure]) {
        if (!event) continue
        const ms = Date.parse(event.scheduled)
        if (ms < last || (last === -Infinity && ist(ms).slice(0, 10) !== run.id.split('@')[1]))
          throw Error('Invalid timetable chronology')
        last = ms
      }
    }
  }
  return World.parse({
    now: ist(Date.parse(now)), source, version, warnings, quotes: [],
    stations: [...stations.values()], runs: rows.map(row => project(row, Date.parse(now))),
  })
}
