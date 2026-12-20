import { createHash, randomUUID } from 'node:crypto'
import { z } from 'zod'
import {
  api, Result, Tick, Watch, World, type Assess, type Leg, type Planner, type PlanInput,
  type Problem, type RailSource, type RequestFor, type SearchWindow,
} from '../../contracts/index.ts'
import { allowed, evaluate, staleTransition } from './alerts.ts'
import { day, minute, type Meta, type Store } from './store.ts'

export { MemoryStore } from './store.ts'
export type { Store, Command, Event, Meta } from './store.ts'
export interface Dependencies {
  source: RailSource
  assess: Assess
  plan: Planner
  store: Store
  publish?: (text: string) => Promise<'accepted' | 'retry' | 'failed'>
  wallClock?: () => number
}
const status = {
  INVALID: 400, MISSING: 404, CONFLICT: 409, INFEASIBLE: 422, LIMIT: 429,
  UNAVAILABLE: 503, INTERNAL: 500, UNAUTHORIZED: 401,
}
export class Fault extends Error {
  constructor(code: Problem['code'], message: string, field: string | null = null, retryAfterSec: number | null = null) {
    super(message)
    this.code = code
    this.field = field
    this.retryAfterSec = retryAfterSec
  }
  code: Problem['code']
  field: string | null
  retryAfterSec: number | null
}
export function failure(error: unknown, requestId: string) {
  const e = error instanceof Fault ? error : new Fault('INTERNAL', 'Request failed')
  const body: Problem = {
    code: e.code, message: e.message, field: e.field, requestId, retryAfterSec: e.retryAfterSec,
  }
  return { status: status[e.code], body }
}
const conflict = () => new Fault('CONFLICT', 'Reload the watch and retry')
const missing = () => new Fault('MISSING', 'Record not found')
const invalid = (field: string) => new Fault('INVALID', 'Check request fields', field)
const ids = (legs: Leg[]) => [...new Set(legs.map(l => l.runId))]
const date = z.iso.date()
// Keep only endpoints of the user's selected trip and its displayed backup.
// The full provider timetable stays in the rail source's bounded memory cache.
function savedView(view: Result): Result {
  if (view.source !== 'railcore') return view
  const legs = [...view.baseline!.legs, ...view.next?.legs ?? []]
  const runs = view.runs.filter(run => legs.some(l => l.runId === run.id)).map(run => ({
    ...run,
    calls: run.calls.filter(c => legs.some(l => l.runId === run.id && [l.boardSeq, l.exitSeq].includes(c.seq))),
  }))
  const stations = new Set(runs.flatMap(r => r.calls.map(c => c.station)))
  return Result.parse({
    ...view, options: [], runs, stations: view.stations.filter(s => stations.has(s.code)),
    version: view.now, warnings: [...view.warnings, 'Saved endpoints only. Open a run for its full timetable.'],
  })
}
function checkId(id: string) {
  if (!date.safeParse(id.split('@')[1]).success) throw invalid('runId')
}

export function createRuntime(deps: Dependencies) {
  const { store } = deps
  const wall = deps.wallClock ?? Date.now
  async function load(tick: Tick, refresh: string[], input?: PlanInput, window?: SearchWindow) {
    refresh.forEach(checkId)
    try {
      const world = World.parse(await deps.source.load(tick, refresh, input, window))
      if (Date.parse(world.now) !== Date.parse(tick.now) || world.runs.some(r => r.source !== world.source))
        throw Error()
      return world
    } catch (error) {
      if (error instanceof Fault) throw error
      throw new Fault('UNAVAILABLE', 'Railway data unavailable')
    }
  }

  function plan(world: World, input: PlanInput, overflow?: Result['options']) {
    const result = deps.plan(world, input, deps.assess)
    if (!result.ok) throw new Fault(result.code, result.message, result.field)
    const view = Result.parse(result.result)
    if (overflow && result.overflow?.length) {
      overflow.push(...result.overflow)
      view.warnings = view.warnings.filter(w => !w.startsWith('Showing the top '))
      view.runs = world.runs
      view.stations = world.stations
    }
    if (world.warnings.some(w => w.startsWith('Partial coverage.'))) view.truncated = true
    if (view.source !== world.source || Date.parse(view.now) !== Date.parse(world.now) ||
      view.runs.some(r => r.source !== world.source)) throw Error('Inconsistent source')
    return view
  }

  function selection(w: Meta, offset = 0) {
    return {
      mode: 'manual' as const, sort: 'arrival' as const, legs: w.legs.slice(offset), profile: w.profile,
      classCode: w.classCode, quota: w.quota,
    }
  }

  function manual(w: Meta, world: World, offset = 0) {
    const input = selection(w, offset)
    const legs = input.legs
    const view = plan(world, input)
    if (!view.baseline || view.baseline.changes.length !== legs.length - 1 ||
      JSON.stringify(view.baseline.legs) !== JSON.stringify(legs)) throw Error('Invalid watch snapshot')
    return view
  }

  function transition(w: Meta, world: World, view: Result) {
    delete w.reassess
    w.lastView = savedView(view)
    const alternatives = [view.next]
    for (let offset = 1; offset < w.legs.length - 1; offset++) {
      try { alternatives.push(manual(w, world, offset).next) } catch { alternatives.push(null) }
    }
    return evaluate(w, view, alternatives, !!deps.publish)
  }

  async function current(id: string, now: number) {
    const w = await store.find(id, now)
    if (!w) throw missing()
    return w
  }

  async function read(w: Meta, tick: Tick, snapshot?: Result) {
    let view = snapshot
    if (!view && w.lastView?.source === 'railcore') {
      // Reads must never bill the provider. Use the saved journey record even on a cold start.
      view = structuredClone(w.lastView)
      if (Date.parse(tick.now) - Date.parse(view.now) > 15 * minute)
        view.warnings.push('Stale saved journey. Last checked ' + view.now)
      else view.warnings.push('Saved journey as of ' + view.now)
      if (w.reassess) view.warnings.push('Profile updated. Reassessment pending on next monitoring check.')
    }
    if (!view) {
      try {
        view = manual(w, await load(tick, []))
      } catch (e) {
        if (!w.lastView || !(e instanceof Fault)) throw e
        view = structuredClone(w.lastView)
        view.warnings.push('Updates unavailable. Showing the last monitored snapshot from ' + view.now)
        if (w.reassess) view.warnings.push('Profile updated. Reassessment pending on next monitoring check.')
      }
    }
    const inbox = (await store.inbox(w.id, Date.parse(tick.now))).map(e => e.notice)
    const { id, revision, preferences, profile, legs, classCode, quota, state, createdAt, lastChecked } = w
    return Watch.parse({
      id, revision, preferences, profile, legs, classCode, quota,
      state, createdAt, lastChecked, view, inbox,
    })
  }

  async function mutate(input: RequestFor<'follow'> | RequestFor<'edit'>, tick: Tick) {
    const now = Date.parse(tick.now)
    const digest = createHash('sha256').update(JSON.stringify(input)).digest('hex')
    const replay = async () => {
      const saved = await store.command(input.commandId, now)
      if (!saved) return
      if (saved.digest !== digest) throw conflict()
      return read(await current(saved.watchId, now), tick)
    }
    const previous = await replay()
    if (previous) return previous
    let w: Meta
    if ('action' in input) {
      w = await current(input.id, now)
      if (w.revision !== input.revision || w.state !== 'active') throw conflict()
      w.version++
      w.revision++
      w.lease = 0
      if (input.action === 'stop') {
        w.state = 'stopped'
        w.expires = now + day
      } else {
        if (JSON.stringify(w.profile) !== JSON.stringify(input.profile)) {
          for (const h of Object.values(w.history)) delete h.pending
          w.reassess = true
        }
        w.profile = input.profile
        w.preferences = input.preferences
        w.due = now
      }
    } else {
      const { legs, classCode, quota, profile, preferences } = input
      w = {
        id: randomUUID(), legs, classCode, quota, profile, preferences, createdAt: tick.now,
        state: 'active', revision: 1, history: {}, lastChecked: null, lease: 0,
        version: 1, due: now, expires: now + 8 * day, lastView: null,
      }
    }
    const command = { id: input.commandId, digest, watchId: w.id, expires: now + day }
    if ('action' in input) {
      if (!await store.commit(w, [], command)) {
        const retry = await replay()
        if (retry) return retry
        throw conflict()
      }
      return read(w, tick)
    }
    const world = await load(tick, ids(w.legs), selection(w))
    const view = manual(w, world)
    if (view.baseline!.changes.some(a => a.band === 'missed') ||
      w.legs.some(l => {
        const run = view.runs.find(r => r.id === l.runId)
        return !run || run.status === 'cancelled' ||
          run.calls.some(c => [l.boardSeq, l.exitSeq].includes(c.seq) && c.kind === 'skipped')
      })) throw new Fault('INFEASIBLE', 'Select a feasible service', 'legs')
    const events = transition(w, world, view)
    if (!await store.commit(w, events, command)) {
      const retry = await replay()
      if (retry) return retry
      throw conflict()
    }
    return read(w, tick, view)
  }

  type Page = {
    query: string, expires: number, window: SearchWindow, seen: Set<string>, rest?: Result
  }
  const pages = new Map<string,Page>()
  async function search(data: Extract<PlanInput,{ mode: 'search' }>, tick: Tick) {
    const query = JSON.stringify({ ...data, cursor: undefined, frame: tick.frame })
    for (const [key,page] of pages) if (page.expires <= wall()) pages.delete(key)
    const page: Page | undefined = data.cursor ? pages.get(data.cursor) : {
      query, expires: wall()+2*minute, window: { directOffset: 0, more: false }, seen: new Set(),
    }
    if (!page || page.query !== query) throw new Fault('INVALID','Restart search. Cursor expired or filters changed.','cursor')
    const window = { ...page.window, more: false }
    const seen = new Set(page.seen)
    const extra: Result['options'] = []
    const view = page.rest ?? plan(await load(tick, [], data, window), data, extra)
    if (page.rest) window.more = page.window.more
    const options = [...view.options,...extra].filter(j => {
      const id = JSON.stringify(j.legs)
      if (seen.has(id)) return false
      seen.add(id)
      return true
    })
    const remaining = options.slice(6)
    const result = { ...view, options: options.slice(0,6) }
    const runs = new Set(result.options.flatMap(j => j.legs.map(leg => leg.runId)))
    result.runs = view.runs.filter(r => runs.has(r.id))
    const stations = new Set(result.runs.flatMap(r => r.calls.map(c => c.station)))
    result.stations = view.stations.filter(s => stations.has(s.code))
    if (remaining.length || window.more) {
      if (pages.size >= 64) pages.delete(pages.keys().next().value!)
      result.nextCursor = randomUUID()
      pages.set(result.nextCursor,{ query, expires: page.expires, window, seen: new Set([...page.seen,
        ...result.options.map(j => JSON.stringify(j.legs))]),
        ...(remaining.length ? { rest: { ...view, options: remaining } } : {}) })
    }
    return Result.parse(result)
  }

  async function request(method: string, path: string, input: unknown, tick: Tick) {
    Tick.parse(tick)
    const op = Object.values(api).find(o => o.path === path && o.method === method)
    if (!op) throw missing()
    const parsed = op.input.safeParse(input)
    if (!parsed.success) throw invalid(parsed.error.issues[0]?.path.join('.') || 'request')
    const data = parsed.data
    if ('q' in data) {
      const q = data.q.trim().toUpperCase()
      if (!q) throw invalid('q')
      if (deps.source.stations) {
        try {
          const stations = await deps.source.stations(q)
          return api.stations.output.parse({ source: 'railcore', stations })
        } catch (error) {
          if (error instanceof Fault) throw error
          throw new Fault('UNAVAILABLE', 'Station lookup failed')
        }
      }
      const { stations, source } = await load(tick, [])
      const ranked = stations.map(s => {
        const names = [s.code, s.name, ...s.aliases].map(n => n.toUpperCase())
        return {
          s, rank: s.code === q ? 0 : names.some(n => n.startsWith(q)) ? 1 :
            names.some(n => n.includes(q)) ? 2 : 3,
        }
      }).filter(x => x.rank < 3).sort((a, b) => a.rank - b.rank || a.s.code.localeCompare(b.s.code))
      return api.stations.output.parse({ source, stations: ranked.slice(0, 10).map(x => x.s) })
    }
    if ('runId' in data) {
      const world = await load(tick, [data.runId])
      const run = world.runs.find(r => r.id === data.runId)
      if (!run) throw missing()
      const stations = world.stations.filter(s => run.calls.some(c => c.station === s.code))
      return api.run.output.parse({ now: tick.now, run, stations })
    }
    if ('mode' in data) return data.mode === 'search' ? search(data,tick) : plan(await load(tick,ids(data.legs),data),data)
    if ('commandId' in data) return mutate(data, tick)
    return read(await current(data.id, Date.parse(tick.now)), tick)
  }

  async function dispatch(now: number) {
    for (const e of await store.sends(now)) {
      const w = await store.find(e.watchId, now)
      const n = e.notice
      const recent = await store.inbox(e.watchId, now)
      const obsolete = recent.some(other => other.notice.subject === n.subject &&
        Date.parse(other.notice.generatedAt) > Date.parse(n.generatedAt))
      e.version++
      if (!deps.publish || !w || w.state !== 'active' || obsolete || !w.preferences.email ||
        !allowed(w.preferences, n.kind, n.severity, now) || now - Date.parse(n.generatedAt) > 15 * minute) {
        n.delivery = 'suppressed'
        e.retry = null
        await store.saveEvent(e)
        continue
      }
      e.retry = now + minute
      if (!await store.saveEvent(e, w.version)) continue
      const outcome = await deps.publish('Fog Mode ' + n.severity + '. Open your journey for details.')
        .catch(() => 'retry' as const)
      const delay = [1, 3, 9][e.attempts++]
      n.delivery = outcome === 'retry' ? delay ? 'pending' : 'failed' : outcome
      e.retry = n.delivery === 'pending' ? now + delay! * minute + Math.floor(Math.random() * 20000) : null
      e.version++
      await store.saveEvent(e)
    }
  }

  async function tick(input: Tick) {
    const tick = Tick.parse(input)
    const now = Date.parse(tick.now)
    let processed = 0
    let failed = 0
    for (const w of await store.due(now, tick.frame !== null)) {
      if (w.lease > wall() || (w.lastChecked && Date.parse(w.lastChecked) >= now)) continue
      w.lease = wall() + 25000
      w.version++
      if (!await store.commit(w, [])) continue
      try {
        const world = await load(tick, ids(w.legs), selection(w))
        const view = manual(w, world)
        const events = transition(w, world, view)
        w.lease = 0
        w.version++
        w.revision++
        if (await store.commit(w, events)) processed++
      } catch (error) {
        failed++
        w.lease = 0
        w.version++
        const retryMs = error instanceof Fault && error.code === 'LIMIT'
          ? Math.min(Math.max((error.retryAfterSec ?? 60) * 1000, minute), 5 * minute)
          : minute
        w.due = Math.max(now + retryMs, w.due)
        const reason = error instanceof Fault ? error.message : 'Railway updates unavailable.'
        const events = tick.frame === null && w.lastView?.source === 'railcore'
          ? staleTransition(w, tick.now, !!deps.publish, reason) : []
        await store.commit(w, events).catch(() => false)
      }
    }
    await dispatch(now)
    return { processed, failed }
  }

  return { request, tick }
}
export type Runtime = ReturnType<typeof createRuntime>
