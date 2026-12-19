import { isDeepStrictEqual } from 'node:util'
import { z } from 'zod'
import { Tick, type RailSource, type SourceOptions } from '../../contracts/index.ts'
import { readLive, readSchedule, origin, type Permissions } from './railcore.ts'
import { requests, type Transport } from './request.ts'
import { ist, minute, snapshot, type Evidence } from './snapshot.ts'

type Entry = {
  schedule: Evidence
  current: Evidence
  conflictAt: number | null
  warning: string | null
  detail: string | null
}

const knownLiveErrors = new Set([
  'Inconsistent run evidence',
  'Live stop does not match timetable',
  'Unexpected endpoint timing',
  'Unverified actual',
])

function liveReason(error: unknown) {
  if (error instanceof z.ZodError) {
    const items = error.issues.map(i => i.path.map(p => typeof p === 'number' ? '[]' : String(p)).join('.') + ' ' + i.code)
    return [...new Set(items)].slice(0, 6).join(', ')
  }
  if (error instanceof Error && knownLiveErrors.has(error.message)) return error.message
  return 'invalid live payload'
}

function reconcile(entry: Entry, next: Evidence) {
  const prior = entry.current
  const old = prior.run.reportedAt
  const report = next.run.reportedAt
  if (!old && !report && prior.run.status === 'scheduled' && next.run.status === 'cancelled') {
    entry.current = next
    entry.warning = 'Cancellation without report time'
    return
  }
  if (!report || (old && Date.parse(report) < Date.parse(old))) {
    entry.warning = 'Missing or older report ignored'
    return
  }
  const ms = Date.parse(report)
  if (entry.conflictAt !== null && ms <= entry.conflictAt) return
  const run = next.run
  let last = -Infinity
  let lastForecast = -Infinity
  let conflict = false
  for (const [i, call] of run.calls.entries()) {
    const before = prior.run.calls[i]!
    for (const key of ['arrival', 'departure'] as const) {
      const confirmed = before[key]?.actual
      const event = call[key]
      if (confirmed && event) {
        if (event.actual && event.actual !== confirmed) conflict = true
        call[key] = { ...event, actual: confirmed, expected: null, basis: 'reported' }
      }
      const actual = call[key]?.actual
      const prediction = actual ?? call[key]?.expected
      if (prediction) {
        if (Date.parse(prediction) < lastForecast) conflict = true
        lastForecast = Date.parse(prediction)
      }
      if (actual) {
        if (Date.parse(actual) < last) conflict = true
        last = Date.parse(actual)
        if (key === 'departure') run.lastPassedSeq = call.seq
      }
    }
    call.platformChanged = old === report ? before.platformChanged :
      !!before.platform && !!call.platform && before.platform !== call.platform
  }
  if (old === report && (!isDeepStrictEqual({ ...run, fetchedAt: prior.run.fetchedAt }, prior.run) ||
    prior.delay !== next.delay)) conflict = true
  if (conflict) {
    entry.conflictAt = ms
    entry.warning = 'Contradictory report quarantined'
    return
  }
  entry.conflictAt = null
  entry.warning = null
  entry.detail = null
  if (old !== report) entry.current = next
}

function visible(entry: Entry): Evidence {
  const { current, warning, detail, conflictAt } = entry
  if (!warning && !detail && conflictAt === null) return current
  const extra = [warning ?? 'Evidence conflict', ...(detail ? ['Live response rejected: ' + detail] : [])]
  const run = { ...current.run, warnings: [...current.run.warnings, ...extra] }
  if (conflictAt !== null) {
    // Keep confirmed actuals but withdraw the contested forecast until a newer report.
    run.reportedAt = null
    run.calls = run.calls.map(c => ({
      ...c, platform: null, platformBasis: 'unknown', platformChanged: false,
      arrival: c.arrival && { ...c.arrival, expected: null },
      departure: c.departure && { ...c.departure, expected: null },
    }))
  }
  return { ...current, run }
}

// Internal until the public factory has approved transport and stop-permission inputs.
export function railCoreSource(
  reserve: SourceOptions['reserve'], send: Transport, permissions: Permissions, timeoutMs = 2000,
): RailSource {
  const get = requests(reserve, send, Math.random, timeoutMs)
  const cache = new Map<string, Entry>()
  const lifetime = 59 * minute
  const attempts = new Map<string, number>()
  const pending = new Map<string, Promise<void>>()

  async function refresh(id: string, now: string) {
    const day = origin(id)
    const number = id.split('@')[0]!
    let entry = cache.get(id)
    if (!entry) {
      const schedule = readSchedule(await get(number, day, 'schedule', now), id, now, permissions)
      entry = { schedule, current: schedule, warning: null, detail: null, conflictAt: null }
      cache.set(id, entry)
      // Drop idle entries as well. Injected time still enforces expiry on a thawed worker.
      const expiry = setTimeout(() => {
        if (cache.get(id)?.schedule === schedule) cache.delete(id)
      }, lifetime)
      expiry.unref()
    }
    let body: unknown
    try {
      body = await get(number, day, 'live', now)
    } catch {
      entry.warning = 'Live refresh unavailable'
      entry.detail = null
      return
    }
    try {
      reconcile(entry, readLive(body, entry.schedule, now))
    } catch (error) {
      entry.warning = 'Live refresh unavailable'
      entry.detail = liveReason(error)
    }
  }

  async function ensure(id: string, now: string) {
    const active = pending.get(id)
    if (active) return active
    const ms = Date.parse(now)
    if (ms - (attempts.get(id) ?? -Infinity) < minute) return
    attempts.set(id, ms)
    const task = refresh(id, now).finally(() => pending.delete(id))
    pending.set(id, task)
    return task
  }

  return {
    async load(input, refreshRunIds) {
      const tick = Tick.parse(input)
      if (tick.frame !== null) throw Error('Replay is synthetic only')
      const ms = Date.parse(tick.now)
      const now = ist(ms)
      const ids = [...new Set(refreshRunIds)]
      for (const id of ids) origin(id)
      for (const [id, entry] of cache) {
        if (ms - Date.parse(entry.schedule.run.fetchedAt) >= lifetime) cache.delete(id)
      }
      for (const [id, at] of attempts) if (ms - at >= minute) attempts.delete(id)
      // Keep concurrency and quota use bounded even when a provider fails.
      for (const id of ids) await ensure(id, now).catch(() => undefined)
      const rows = [...cache.values()].filter(e => Date.parse(e.current.run.fetchedAt) <= ms)
        .map(visible).sort((a, b) => a.run.id.localeCompare(b.run.id))
      if (!rows.length) throw Error('No usable RailCore snapshot')
      const warnings = ['Partial timetable coverage. Only individually loaded runs are included.']
      for (const id of ids) {
        if (!rows.some(e => e.run.id === id)) warnings.push('Run unavailable: ' + id)
      }
      const version = rows.map(({ run }) => run.id + '/' + (run.reportedAt ?? run.fetchedAt)).join(',')
      return snapshot(now, 'railcore', version, rows, warnings)
    },
  }
}
