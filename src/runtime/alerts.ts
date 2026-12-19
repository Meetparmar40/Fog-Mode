import { Notice, type Assessment, type Journey, type Preferences, type Result, type Run } from '../../contracts/index.ts'
import { day, minute, type Event, type History, type Meta } from './store.ts'

type Kind = Notice['kind']
type Severity = Notice['severity']
const rank = { info: 0, warning: 1, critical: 2 }
const priority: Kind[] = [
  'cancelled', 'diverted', 'missed', 'platform', 'risk', 'stale', 'delay',
  'recovered', 'alternative', 'reminder', 'ended',
]

export function allowed(p: Preferences, kind: Kind, severity: Severity, now: number) {
  const m = (Math.floor(now / minute) + 330) % 1440
  const quiet = p.quietStart < p.quietEnd
    ? m >= p.quietStart && m < p.quietEnd
    : p.quietStart > p.quietEnd && (m >= p.quietStart || m < p.quietEnd)
  return kind !== 'ended' && p.enabled.includes(kind) && rank[severity] >= rank[p.minimum] &&
    (!quiet || (severity === 'critical' && p.criticalBypass))
}

const age = (run: Run, now: number) => run.reportedAt
  ? Math.max(0, (now - Date.parse(run.reportedAt)) / minute) : Infinity

type Emit = (kind: Kind, severity: Severity, title: string, bypass?: boolean) => void

function connection(h: History, a: Assessment, pair: Run[], departure: number,
  departed: boolean, now: number, emit: Emit) {
  if (h.resolved) return
  const times = pair.map(r => r.reportedAt ? Date.parse(r.reportedAt) : 0)
  const prior = h.reports
  if (prior && times.some((t, i) => t && t < prior[i]!)) return
  const newer = !prior || times.some((t, i) => t > prior[i]!)
  const fresh = pair.every(r => age(r, now) <= 5)
  const left = (departure - now) / minute
  const margin = a.slackMin + ' min transfer margin at ' + a.station
  if (a.band === 'missed' || departed) {
    h.resolved = true
    if (a.band === 'missed') emit('missed', 'critical', 'Connection no longer feasible at ' + a.station, true)
    else emit('risk', 'warning', 'Train departed at ' + a.station + '. Confirm boarding.', true)
    return
  }

  if (newer && fresh) h.reports = times
  if (!fresh || a.band === 'unknown' || pair.some(r => r.movement === 'possibleHold')) {
    delete h.pending
    if (!h.urgent && Date.parse(a.deadline) - now <= 15 * minute) {
      emit('risk', 'warning', 'Change may be tight at ' + a.station + '. Verify now.')
      h.urgent = true
    }
    return
  }

  const high = a.band === 'high'
  const urgent = left <= 20 && a.slackMin < 0
  const target = urgent ? 'high' : a.band
  const previous = h.band ?? (h.urgent ? 'watch' : 'safe')
  if (target === previous || (previous === 'high' && !high && a.slackMin < 5) ||
    (target === 'safe' && (a.slackMin < 20 || (a.conservativeMin ?? -Infinity) < 10))) {
    delete h.pending
    return
  }
  if (newer) {
    if (h.pending?.band !== target) h.pending = { band: target, count: 1, first: now, last: now }
    else if (now - h.pending.last >= minute) {
      h.pending.count++
      h.pending.last = now
    }
  }
  const pending = h.pending
  const improving = previous === 'high' || target === 'safe'
  if (!urgent && (!pending || pending.count < 2 ||
    (improving && pending.last - pending.first < 3 * minute) ||
    (!improving && left > (high ? 120 : 90)))) return
  if (target === 'safe') {
    emit('recovered', 'info', 'Connection improved. ' + margin)
    h.urgent = false
  } else if (!improving) emit('risk', target === 'high' ? 'critical' : 'warning', margin, target === 'high')
  h.band = target
  delete h.pending
}

// Mutate only a private copy. Persistence publishes the complete transition atomically.
export function evaluate(meta: Meta, view: Result, alternatives: (Journey | null)[], email: boolean) {
  const now = Date.parse(view.now)
  const baseline = view.baseline!
  const events: Event[] = []
  const runs = meta.legs.map(l => view.runs.find(r => r.id === l.runId)!)
  const calls = meta.legs.map((l, i) => {
    const run = runs[i]!
    return {
      board: run.calls.find(c => c.seq === l.boardSeq)!,
      exit: run.calls.find(c => c.seq === l.exitSeq)!,
    }
  })
  const first = calls[0]!.board.departure!
  const end = calls.at(-1)!.exit.arrival!
  const expiry = Math.min(Date.parse(meta.createdAt) + 7 * day, Date.parse(end.scheduled) + 360 * minute)
  const until = Date.parse(first.effective) - now
  const upcoming = calls.flatMap(c => [c.board.departure!, c.exit.arrival!])
    .filter(t => !t.actual).map(t => Date.parse(t.effective) - now)
  const nearest = Math.min(...upcoming)
  const cadence = nearest <= 20 * minute ? 1 : nearest <= 60 * minute ? 5 : 15
  meta.due = Math.min(expiry, !first.actual && until > 120 * minute
    ? now + until - 120 * minute : now + cadence * minute)
  if (until > 60 * minute) meta.due = Math.min(meta.due, now + until - 60 * minute)

  function subject(key: string, evidence: Run[], next: Journey | null, collect: (h: History, emit: Emit) => void) {
    const h: History = meta.history[key] ??= { occurrence: 0, sent: {} }
    const causes: { kind: Kind, severity: Severity, title: string }[] = []
    const emit: Emit = (kind, severity, title, bypass = false) => {
      if (!bypass && now - (h.sent[kind] ?? -Infinity) < 20 * minute) return
      causes.push({ kind, severity, title })
    }
    collect(h, emit)
    if (!h.resolved && (h.band === 'high' || h.band === 'watch' || h.pending || h.urgent || h.outage)) {
      meta.due = Math.min(meta.due, now + minute)
    }
    if (!causes.length) return
    causes.sort((a, b) => rank[b.severity] - rank[a.severity] ||
      priority.indexOf(a.kind) - priority.indexOf(b.kind))
    const { kind, severity, title } = causes[0]!
    for (const cause of causes) h.sent[cause.kind] = now
    const interrupt = allowed(meta.preferences, kind, severity, now)
    const pending = email && interrupt && meta.preferences.email
    const oldest = Math.max(...evidence.map(r => age(r, now)))
    const action = kind === 'ended' ? 'Monitoring ended.'
      : next ? 'Check ' + next.legs[0]!.runId.split('@')[0] + ' and verify ticket eligibility.'
        : ['missed', 'cancelled', 'risk', 'diverted'].includes(kind)
          ? 'No verified backup. Check station displays and replan from your confirmed station.'
          : 'Check current journey and station displays.'
    const notice = Notice.parse({
      id: [meta.id, key, kind, ++h.occurrence].join('/'), subject: key,
      generatedAt: view.now, ageMin: Number.isFinite(oldest) ? Math.floor(oldest) : null,
      title, severity, kind, interrupt, next, action,
      reasons: causes.map(c => c.title),
      delivery: pending ? 'pending' : email && meta.preferences.email ? 'suppressed' : 'disabled',
    })
    events.push({ watchId: meta.id, notice, attempts: 0, retry: pending ? now : null, version: 1, expires: now + day })
  }

  if (end.actual || now >= expiry) {
    meta.state = end.actual ? 'complete' : 'expired'
    meta.expires = now + day
    subject('trip', runs, null, (_, emit) => emit('ended', 'info',
      end.actual ? 'Destination arrival reported' : 'Monitoring expired. Arrival unconfirmed.'))
  } else {
    runs.forEach((run, i) => {
      const { board, exit } = calls[i]!
      const next = i === 0 && (run.status === 'cancelled' || exit.kind === 'skipped')
        ? null : alternatives[Math.max(0, i - 1)] ?? null
      const fresh = age(run, now) <= 5
      if (!exit.arrival!.actual) subject(run.id, [run], next, (h, emit) => {
        const skipped = board.kind === 'skipped' || exit.kind === 'skipped'
        const status = skipped ? 'skipped' : run.status
        if (status !== h.status) {
          if (status === 'cancelled') emit('cancelled', 'critical', run.id + ' cancelled', true)
          else if (skipped || status === 'diverted') emit('diverted', skipped ? 'critical' : 'warning',
            skipped ? 'Required stop removed on ' + run.id : 'Diversion reported on ' + run.id, true)
          h.status = status
        }
        if (status === 'cancelled' || skipped) return
        if (!i && !first.actual && until > 0 && until <= 60 * minute && h.sent.reminder === undefined)
          emit('reminder', 'info', 'Check departure ' + first.effective)
        const relevant = run.status === 'running' || Date.parse(board.departure!.effective) - now <= 30 * minute
        if (relevant && !run.reportedAt) h.missingSince ??= now
        else delete h.missingSince
        if (relevant && !h.outage && (run.reportedAt ? age(run, now) > 15 : now - h.missingSince! >= 15 * minute)) {
          emit('stale', 'warning', 'No recent update for ' + run.id, true)
          h.outage = true
        }
        if (h.outage && fresh && baseline.changes.every(a => a.band === 'safe')) {
          const report = Date.parse(run.reportedAt!)
          h.freshSince ??= report
          if (report - h.freshSince >= minute) {
            emit('recovered', 'info', 'Updates resumed for ' + run.id)
            h.outage = false
            delete h.freshSince
          }
        } else delete h.freshSince
      })
      for (const [call, timing] of [[board, board.departure!], [exit, exit.arrival!]] as const) {
        if (timing.actual || run.status === 'cancelled' || call.kind === 'skipped') continue
        subject(run.id + ':' + call.seq, [run], null, (h, emit) => {
          const left = (Date.parse(timing.effective) - now) / minute
          if (call.platform && call.platformBasis !== 'unknown') {
            if (h.platform && h.platform !== call.platform && call.platformBasis === 'announced' && left <= 60)
              emit('platform', left <= 10 ? 'critical' : 'warning', call.station + ' platform changed to ' + call.platform, true)
            if (!h.platform || call.platformBasis === 'announced') h.platform = call.platform
          }
          const delay = Math.floor((Date.parse(timing.effective) - Date.parse(timing.scheduled)) / minute)
          if (fresh && delay >= 15 && delay >= (h.delay ?? 0) + 10 && now - (h.sent.delay ?? -Infinity) >= 20 * minute) {
            emit('delay', 'warning', run.id + ' delayed ' + delay + ' min at ' + call.station)
            h.delay = delay
          }
        })
      }
    })
    baseline.changes.forEach((a, i) => {
      const pair = runs.slice(i, i + 2)
      // The run-level disruption notice already explains a removed connection.
      if (pair.some(r => r.status === 'cancelled') ||
        calls[i]!.exit.kind === 'skipped' || calls[i + 1]!.board.kind === 'skipped') return
      const next = alternatives[i] ?? null
      const departure = calls[i + 1]!.board.departure!
      subject(pair.map(r => r.id).join('~'), pair, next, (h, emit) => {
        connection(h, a, pair, Date.parse(departure.effective), !!departure.actual, now, emit)
        if (!next || h.resolved || !['high', 'watch'].includes(h.band ?? '') ||
          a.band === 'unknown' || pair.some(r => age(r, now) > 5)) return
        const signature = JSON.stringify(next.legs)
        const arrival = Date.parse(next.arrive)
        if (signature !== h.option || arrival <= (h.optionArrival ?? 0) - 10 * minute) {
          emit('alternative', 'info', 'Another service may work. Check tickets.')
          h.option = signature
          h.optionArrival = arrival
        }
      })
    })
  }
  meta.lastChecked = view.now
  return events
}

// Degraded monitoring when live updates or pair listings fail.
// Never advances lastChecked, refreshes saved timestamps, or clears risk/outage state.
export function staleTransition(meta: Meta, nowIso: string, email: boolean, reason = 'Railway updates unavailable.') {
  const view = meta.lastView
  if (!view || meta.state !== 'active') return []
  const now = Date.parse(nowIso)
  const events: Event[] = []
  const runs = meta.legs.map(l => view.runs.find(r => r.id === l.runId))
  const calls = meta.legs.map((l, i) => {
    const run = runs[i]
    return {
      run,
      board: run?.calls.find(c => c.seq === l.boardSeq),
      exit: run?.calls.find(c => c.seq === l.exitSeq),
    }
  })
  const end = calls.at(-1)?.exit?.arrival
  if (!end) return []
  const expiry = Math.min(Date.parse(meta.createdAt) + 7 * day, Date.parse(end.scheduled) + 360 * minute)
  const push = (subject: string, kind: Kind, severity: Severity, title: string,
    reasons: string[], ageMin: number | null, action: string) => {
    const h: History = meta.history[subject] ??= { occurrence: 0, sent: {} }
    h.sent[kind] = now
    const interrupt = allowed(meta.preferences, kind, severity, now)
    const pending = email && interrupt && meta.preferences.email
    const notice = Notice.parse({
      id: [meta.id, subject, kind, ++h.occurrence].join('/'), subject,
      generatedAt: nowIso, ageMin, title, severity, kind, interrupt, next: null, action,
      reasons, delivery: pending ? 'pending' : email && meta.preferences.email ? 'suppressed' : 'disabled',
    })
    events.push({ watchId: meta.id, notice, attempts: 0, retry: pending ? now : null, version: 1, expires: now + day })
  }
  if (now >= expiry) {
    meta.state = 'expired'
    meta.expires = now + day
    const title = 'Monitoring expired. Arrival unconfirmed.'
    push('trip', 'ended', 'info', title, [title, reason], null, 'Monitoring ended.')
    return events
  }
  for (const { run, board, exit } of calls) {
    if (!run || !board?.departure || !exit?.arrival || exit.arrival.actual ||
      run.status === 'cancelled' || board.kind === 'skipped' || exit.kind === 'skipped') continue
    const relevant = run.status === 'running' || Date.parse(board.departure.effective) - now <= 30 * minute
    if (!relevant) continue
    const h: History = meta.history[run.id] ??= { occurrence: 0, sent: {} }
    if (!run.reportedAt) h.missingSince ??= Date.parse(meta.lastChecked ?? meta.createdAt)
    const stale = run.reportedAt ? age(run, now) > 15 : now - h.missingSince! >= 15 * minute
    if (!stale || h.outage) continue
    delete h.freshSince
    delete h.pending
    h.outage = true
    const ageMin = run.reportedAt ? Math.floor(age(run, now)) : null
    const title = 'No recent update for ' + run.id
    push(run.id, 'stale', 'warning', title, [title, reason], ageMin,
      'Check current journey and station displays.')
  }
  return events
}
