import type { Call, Run } from '../../contracts/index.ts'

export type EventTime = NonNullable<Call['arrival']>
export const minute = 60_000

export function ist(ms: number) {
  return new Date(ms + 330 * minute).toISOString().replace(/(\.000)?Z$/, '+05:30')
}

export function freshness(run: Run, now: number) {
  if (!run.reportedAt) return 'missing'
  const age = now - Date.parse(run.reportedAt)
  if (age < -minute) return 'invalid'
  return age <= 5 * minute ? 'fresh' : age <= 15 * minute ? 'aging' : 'stale'
}

// Source construction supplies the signed delay. At assessment, a carried
// estimate is already in effective and an explicit open bound must stay open.
export function resolveEvent(run: Run, call: Call, side: 'arrival' | 'departure', now: number,
  delay?: number | null): EventTime | null {
  const time = call[side]
  if (!time) return null
  const { actual, expected } = time
  if (actual && Date.parse(actual) <= now + minute) {
    return { ...time, effective: actual, earliest: actual, latest: actual, basis: 'reported' }
  }

  const age = freshness(run, now)
  const usable = (age === 'fresh' || age === 'aging') && !actual &&
    run.status !== 'cancelled' && run.status !== 'diverted' && run.status !== 'unknown'
  const arrival = side === 'arrival'
  const active = run.status === 'running' && call.kind === 'halt' && call.seq > (run.lastPassedSeq ?? 0)
  const booked = Date.parse(time.scheduled)
  const held = run.movement === 'possibleHold'
  let effective = booked
  let basis: EventTime['basis'] = 'scheduled'
  if (held && usable && age === 'fresh' && active && (time.basis === 'scenario' || (arrival && expected))) {
    effective = Math.max(now, Date.parse(time.basis === 'scenario' ? time.effective : expected!))
    basis = 'scenario'
  } else if (usable && !held) {
    if (expected && Date.parse(expected) > now) {
      effective = Date.parse(expected)
      basis = time.basis === 'reported' || time.basis === 'estimated' ? time.basis : 'predicted'
    } else if (expected && active && arrival) {
      effective = now
    } else if (!expected && ((delay != null && run.status === 'running') ||
      (delay === undefined && time.basis === 'carried'))) {
      effective = delay != null ? booked + delay * minute : Date.parse(time.effective)
      basis = 'carried'
    }
  }

  const overdue = active && effective <= now
  const radius = ((age === 'fresh' ? 4 : 10) + (basis === 'carried' ? 5 : 0) +
    (effective - now > 60 * minute ? 5 : 0)) * minute
  const lower = arrival ? Math.max(active ? now : -Infinity, effective - radius) : Math.min(booked, effective - radius)
  const bounded = !held && !overdue && basis !== 'scheduled'
  const provisional = active && arrival ? Math.max(now, effective) : effective
  return {
    ...time, actual: null, effective: ist(provisional), basis,
    earliest: basis === 'scenario' ? ist(provisional) :
      bounded && (delay !== undefined || time.earliest !== null) ? ist(lower) : null,
    latest: bounded && (delay !== undefined || time.latest !== null) ? ist(effective + radius) : null,
  }
}
