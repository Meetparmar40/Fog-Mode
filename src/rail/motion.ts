import type { Run } from '../../contracts/index.ts'
import { freshness, ist, minute, type EventTime } from './timing.ts'

// Private to the source. Distance is along the segment from the last actual
// departure to the next halt, never distance to an approaching pass.
export type MotionReport = {
  at: string
  observedAt: string
  fromSeq: number
  toSeq: number
  km: number | null
  speedKmh: number | null
  basis: 'measured' | 'estimated' | 'unknown'
  holdNotice?: boolean
}

export type Motion = {
  reports: readonly MotionReport[]
  segmentKm?: number
  speedLimitKmh?: number
}

function slow(report: MotionReport) {
  return report.basis === 'measured' && report.speedKmh !== null &&
    report.speedKmh >= 0 && report.speedKmh <= 3
}

function position(report: MotionReport, length?: number) {
  const km = report.km
  return km !== null && Number.isFinite(km) && km >= 0 && (length === undefined || km < length) ? km : null
}

function heldPosition(motion: Motion, start: number, end: number, departed: number, now: number) {
  let previous: MotionReport | undefined
  let latest = -Infinity
  let held = false
  let anchor: number | null = null
  for (const report of motion.reports) {
    const at = Date.parse(report.at)
    const observed = Date.parse(report.observedAt)
    if (!Number.isFinite(at) || at <= latest || at < departed || at > now + minute) continue
    latest = at
    if (report.fromSeq !== start || report.toSeq !== end || !Number.isFinite(observed) ||
      observed > now || observed - at > 5 * minute || at - observed > minute) {
      previous = undefined
      continue
    }
    const km = position(report, motion.segmentKm)
    const prior = previous && position(previous, motion.segmentKm)
    if (held && km !== null && anchor !== null && km - anchor >= 1) held = false
    if (!held && (report.holdNotice || (previous && slow(previous) && slow(report) &&
      at - Date.parse(previous.at) >= 5 * minute && prior != null && km !== null &&
      km >= prior && km - prior < 0.5))) {
      held = true
      anchor = km
    }
    previous = report
  }
  return held && previous && now - latest <= 5 * minute ? previous : null
}

export function withMotion(run: Run, motion: Motion, now: number): Run {
  const previous = run.calls.findLast(c => c.departure?.actual && c.kind === 'halt')
  const next = previous && run.calls.find(c => c.seq > previous.seq && c.kind === 'halt')
  const clear = run.movement === 'possibleHold' ? { ...run, movement: 'unknown' as const } : run
  if (!previous?.departure?.actual || !next?.arrival || next.arrival.actual || (run.lastPassedSeq ?? 0) >= next.seq ||
    run.status !== 'running' || run.movement === 'atHalt' || freshness(run, now) !== 'fresh') return clear
  const report = heldPosition(motion, previous.seq, next.seq, Date.parse(previous.departure.actual), now)
  if (!report) return clear
  const { segmentKm, speedLimitKmh } = motion
  const km = position(report, segmentKm)
  const booked = Date.parse(next.arrival.scheduled)
  let floor: number | null = null
  if (km !== null && segmentKm && Number.isFinite(segmentKm) && segmentKm > 0) {
    const remaining = segmentKm - km
    const physical = speedLimitKmh && Number.isFinite(speedLimitKmh) && speedLimitKmh > 0
      ? remaining / speedLimitKmh * 60 * minute : 0
    const running = booked - Date.parse(previous.departure.scheduled)
    floor = now + Math.ceil(Math.max(physical, running * remaining / segmentKm))
  } else if (next.arrival.expected) {
    floor = Math.max(now, Date.parse(next.arrival.expected))
  }

  const held: Run = { ...run, movement: 'possibleHold' }
  if (floor === null) return held
  const excess = Math.max(0, floor - booked)
  function shift(event: EventTime | null, first = false): EventTime | null {
    if (!event || event.actual) return event
    const effective = ist(first ? floor! : Date.parse(event.scheduled) + excess)
    return { ...event, basis: 'scenario', effective, earliest: effective, latest: null }
  }
  held.calls = run.calls.map(c => c.seq < next.seq ? c : {
    ...c, arrival: shift(c.arrival, c.seq === next.seq), departure: shift(c.departure),
  })
  return held
}
