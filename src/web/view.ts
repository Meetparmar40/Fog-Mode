// Every word and state rule on screen. Pure, so the replay can test it without a browser.
// Numbers come from the server. Nothing here computes risk.
import type { Assessment, Call, Journey, Notice, Result, Run, Station, Watch } from '../../contracts/index.ts'

const minute = 60_000
const ist = (iso: string) => new Date(Date.parse(iso) + 330 * minute).toISOString()
const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']

export const clock = (iso: string) => ist(iso).slice(11, 16)
export const day = (iso: string) => ist(iso).slice(0, 10)
export function dayText(date: string) {
  return Number(date.slice(8, 10)) + ' ' + (months[Number(date.slice(5, 7)) - 1] ?? '')
}
// Adds the date only when it differs from the reference, so midnight is never hidden.
export const clockFrom = (iso: string, reference: string) =>
  clock(iso) + (day(iso) === day(reference) ? '' : ', ' + dayText(day(iso)))
export function duration(min: number) {
  const n = Math.floor(Math.abs(min))
  if (n < 60) return n + ' min'
  return Math.floor(n / 60) + ' h' + (n % 60 ? ' ' + n % 60 + ' min' : '')
}
export const number = (runId: string) => runId.split('@')[0]!
export const station = (view: Pick<Result, 'stations'>, code: string) =>
  view.stations.find(s => s.code === code)?.name ?? code

export type Tone = 'safe' | 'watch' | 'high' | 'unknown'
export interface Change {
  index: number
  subject: string
  place: string
  assessment: Assessment
  inbound: Run
  outbound: Run
  exit: Call
  board: Call
}
export function changes(view: Result): Change[] {
  const journey = view.baseline
  if (!journey) return []
  return journey.changes.flatMap((assessment, index) => {
    const from = journey.legs[index]!
    const to = journey.legs[index + 1]!
    const inbound = view.runs.find(r => r.id === from.runId)
    const outbound = view.runs.find(r => r.id === to.runId)
    const exit = inbound?.calls.find(c => c.seq === from.exitSeq)
    const board = outbound?.calls.find(c => c.seq === to.boardSeq)
    if (!inbound || !outbound || !exit?.arrival || !board?.departure) return []
    return [{
      index, assessment, inbound, outbound, exit, board,
      subject: inbound.id + '~' + outbound.id, place: station(view, assessment.station),
    }]
  })
}
// The change that still matters is the first whose next train has not left.
export function focus(view: Result) {
  const all = changes(view)
  return all.find(c => !c.board.departure!.actual) ?? all.at(-1) ?? null
}

// The last word on a change. A warning stands until the server sends its own all-clear.
export function standing(inbox: readonly Notice[], subject: string) {
  return inbox.find(n => n.subject === subject && ['risk', 'missed', 'recovered'].includes(n.kind)) ?? null
}

const outdated = /^(Stale saved journey|Updates unavailable)/
// Old facts must not keep a reassuring headline, whichever side went quiet.
export function degraded(view: Result, inbox: readonly Notice[] = [], silentMin = 0) {
  if (silentMin >= 15 || view.warnings.some(w => outdated.test(w))) return true
  return (view.baseline?.legs ?? []).some(leg => {
    const last = inbox.find(n => n.subject === leg.runId && ['stale', 'recovered'].includes(n.kind))
    return last?.kind === 'stale' && Date.parse(last.generatedAt) > Date.parse(view.now)
  })
}
export const pendingReview = (view: Result) => view.warnings.some(w => /Reassessment pending/.test(w))

export interface Verdict { tone: Tone, headline: string, detail: string, foggy: boolean }
export interface Context { inbox?: readonly Notice[], state?: Watch['state'], silentMin?: number }

const unreported = (run: Run) => run.reportedAt === null
export const timetableOnly = (c: Change) => unreported(c.inbound) && unreported(c.outbound) &&
  c.exit.arrival!.basis === 'scheduled' && c.board.departure!.basis === 'scheduled'
const minutesSince = (from: string, to: string) =>
  Math.max(0, Math.floor((Date.parse(to) - Date.parse(from)) / minute))
export const lateness = (t: NonNullable<Call['arrival']>) =>
  Math.floor((Date.parse(t.effective) - Date.parse(t.scheduled)) / minute)

function inboundNews(c: Change) {
  const arrival = c.exit.arrival!
  const late = lateness(arrival)
  if (arrival.actual) return 'Your train is in. It arrived at ' + clock(arrival.actual) + '.'
  if (arrival.basis === 'scheduled') return 'Your train is due at ' + clock(arrival.effective) + '.'
  return late > 0
    ? 'Your train is running ' + duration(late) + ' late and is due at ' + clock(arrival.effective) + '.'
    : 'Your train is due at ' + clock(arrival.effective) + ', on time.'
}

function missed(c: Change): Verdict {
  const base = { tone: 'high' as const, foggy: false, headline: 'This change won\'t work' }
  for (const run of [c.inbound, c.outbound])
    if (run.status === 'cancelled') return { ...base, detail: 'Train ' + number(run.id) + ' is cancelled.' }
  for (const [run, call] of [[c.inbound, c.exit], [c.outbound, c.board]] as const)
    if (call.kind === 'skipped')
      return { ...base, detail: 'Train ' + number(run.id) + ' no longer stops at ' + c.place + '.' }
  return { ...base, detail: 'Train ' + number(c.outbound.id) + ' left ' + c.place + ' before your train got in.' }
}

function cannotTell(c: Change, view: Result, old: boolean): Verdict {
  const { board, inbound, outbound, assessment } = c
  const base = { tone: 'unknown' as const, foggy: true, headline: 'We can\'t tell right now' }
  const reach = Date.parse(assessment.deadline) > Date.parse(view.now)
    ? ' To make the change, be at ' + c.place + ' by ' + clock(assessment.deadline) + '.'
    : ' Check the boards at ' + c.place + ' now.'
  if (old) return { ...base, detail: 'Nothing new since ' + clock(view.now) + '.' + reach }
  if (board.departure!.actual) return {
    ...base, headline: 'Did you catch it?', foggy: false,
    detail: 'Train ' + number(outbound.id) + ' left ' + c.place + ' at ' + clock(board.departure!.actual) +
      '. We can\'t see whether you were on board.',
  }
  if (timetableOnly(c)) return {
    ...base, headline: 'No live reports yet', foggy: false,
    detail: assessment.slackMin < 0
      ? 'On the timetable this change is ' + duration(assessment.slackMin) + ' short.'
      : 'On the timetable you have ' + duration(assessment.slackMin) + ' to spare. That can change once the trains run.',
  }
  if ([inbound, outbound].some(r => r.status === 'diverted'))
    return { ...base, detail: 'A train on this trip is being diverted.' + reach }
  if ([inbound, outbound].some(r => r.movement === 'possibleHold'))
    return { ...base, detail: 'A train may be stopped between stations.' + reach }
  const quiet = !c.exit.arrival!.actual && inbound.reportedAt ? inbound : outbound
  return {
    ...base, detail: (quiet.reportedAt
      ? 'Train ' + number(quiet.id) + ' last reported ' + duration(minutesSince(quiet.reportedAt, view.now)) + ' ago.'
      : 'Train ' + number(quiet.id) + ' is not reporting.') + reach,
  }
}

export function verdict(view: Result, context: Context = {}): Verdict {
  const { inbox = [], state = 'active', silentMin = 0 } = context
  const plain = (tone: Tone, headline: string, detail: string): Verdict => ({ tone, headline, detail, foggy: false })
  if (state === 'stopped') return plain('unknown', 'You stopped following this trip', 'No more alerts will arrive for it.')
  if (state === 'complete') return plain('safe', 'Your last train has arrived', 'Its arrival was reported. Alerts have ended.')
  if (state === 'expired') return plain('unknown', 'Alerts for this trip have ended', 'We never saw a confirmed arrival.')
  const c = focus(view)
  // A change we cannot describe is not the same as having no change.
  if (!c && view.baseline?.changes.length !== 0) return {
    ...plain('unknown', 'We can\'t tell right now', 'Details for one of your trains are missing. Check the station boards.'), foggy: true,
  }
  if (!c) return plain(degraded(view, inbox, silentMin) ? 'unknown' : 'safe', 'No changes on this trip',
    'You stay on one train, so there is no connection to miss.')
  const { assessment } = c
  const { band, slackMin } = assessment
  if (band === 'missed') return missed(c)
  if (degraded(view, inbox, silentMin)) return cannotTell(c, view, true)
  if (band === 'unknown') return cannotTell(c, view, false)

  const last = standing(inbox, c.subject)
  const wait = lateness(c.board.departure!)
  const leaves = 'Train ' + number(c.outbound.id) + ' leaves ' + (wait > 0 ? duration(wait) + ' late, ' : '') +
    'at ' + clock(c.board.departure!.effective) + '.'
  if (band === 'high') return slackMin < 0
    ? plain('high', 'You\'re ' + duration(slackMin) + ' short', inboundNews(c) + ' ' + leaves)
    : plain('high', 'Too tight to count on', inboundNews(c) + ' ' + leaves)
  const spare = slackMin === 0 ? 'Just enough time' : duration(slackMin) + ' to spare'
  if (band === 'watch') {
    if (last?.kind === 'risk' && last.severity === 'critical') return plain('watch', spare + ', not settled',
      'Better than before, but the ' + clock(last.generatedAt) + ' warning stands until reports stay good.')
    return plain('watch', slackMin === 0 ? spare + ', nothing extra' : slackMin < 15 ? 'Only ' + spare : spare + ' if nothing slips',
      inboundNews(c) + ' ' + leaves)
  }
  if (last?.kind === 'risk') return plain('watch', spare + ', checking again',
    'This looks good. We\'re waiting for one more report before calling it safe.')
  if (last?.kind === 'recovered') return plain('safe', 'You\'re OK again, ' + spare, inboundNews(c) + ' ' + leaves)
  return plain('safe', spare, inboundNews(c) + ' ' + leaves)
}

export interface Segment { kind: 'walk' | 'reserve' | 'need' | 'spare' | 'short' | 'fog', from: number, to: number }
export interface Strip {
  segments: Segment[]
  departure: number
  start: string
  startLabel: string
  end: string
  key: { kind: Segment['kind'], text: string }[]
  summary: string
}
type Profile = Watch['profile']
// A drawing to scale, in percent. profile is null while the server has not yet applied an edit.
export function strip(view: Result, c: Change, shown: Verdict, profile: Profile | null): Strip {
  const { assessment: a } = c
  const leave = Date.parse(c.board.departure!.effective)
  const need = a.requiredMin * minute
  const end = clockFrom(c.board.departure!.effective, view.now)
  const platforms = c.exit.platform && c.board.platform
    ? c.exit.platform === c.board.platform ? ', same platform' : ', platform ' + c.exit.platform + ' to ' + c.board.platform
    : ', platform not known'
  if (shown.foggy) {
    const ready = leave - need
    const start = Math.min(Date.parse(view.now), ready - 5 * minute)
    const at = (ms: number) => Math.min(100, Math.max(0, (ms - start) / Math.max(minute, leave - start) * 100))
    return {
      segments: [{ kind: 'fog', from: 0, to: at(ready) }, { kind: 'need', from: at(ready), to: 100 }],
      departure: 100, start: 'Not known', startLabel: 'Your train arrives', end,
      key: [
        { kind: 'fog', text: 'No reliable arrival time' },
        { kind: 'need', text: a.requiredMin + ' min needed to change' + platforms },
      ],
      summary: 'Arrival time not known. You need ' + a.requiredMin + ' minutes to change before ' + end + '.',
    }
  }
  const arrive = Date.parse(c.exit.arrival!.effective)
  const finish = Math.max(leave, arrive + need, arrive + minute)
  const at = (ms: number) => Math.min(100, Math.max(0, (ms - arrive) / (finish - arrive) * 100))
  const reserve = profile ? profile.reserveMin : 0
  const ready = arrive + need
  const segments: Segment[] = profile
    ? [{ kind: 'walk', from: 0, to: at(ready - reserve * minute) }, { kind: 'reserve', from: at(ready - reserve * minute), to: at(ready) }]
    : [{ kind: 'need', from: 0, to: at(ready) }]
  const key: Strip['key'] = profile
    ? [
      { kind: 'walk', text: a.requiredMin - reserve + ' min to walk' + platforms },
      { kind: 'reserve', text: reserve + ' min in reserve' },
    ]
    : [{ kind: 'need', text: a.requiredMin + ' min needed to change' + platforms }]
  if (a.slackMin < 0) {
    segments.push({ kind: 'short', from: at(leave), to: 100 })
    key.push({ kind: 'short', text: duration(a.slackMin) + ' short' })
  } else if (a.slackMin > 0) {
    segments.push({ kind: 'spare', from: at(ready), to: at(leave) })
    key.push({ kind: 'spare', text: duration(a.slackMin) + ' spare' })
  }
  const start = clockFrom(c.exit.arrival!.effective, view.now)
  return {
    segments, key, departure: at(leave), start, end,
    startLabel: c.exit.arrival!.actual ? 'Your train arrived' : 'Your train arrives',
    summary: 'Arrive ' + start + ', next train leaves ' + end + '. ' + key.map(k => k.text).join(', ') + '.',
  }
}

// Earlier trains on the same stretch. Shown as a clue while we cannot tell, never as a forecast.
const aheadClue = /^The two trains ahead /
export const clue = (view: Result) =>
  focus(view)?.inbound.warnings.find(w => aheadClue.test(w)) ?? null

export interface Fact { id: string, title: string, report: string, quiet: boolean, notes: string[] }
const translated: Record<string, string | null> = {
  'No live report': null, 'Stale report': null, 'Aging report': null, 'Evidence conflict': null,
  'Overdue observation': 'Due by now, but nothing confirms it',
  'Confirmed fictional rescheduling': 'Rescheduled',
  'Live refresh unavailable': 'Live updates are not getting through',
  'Missing or older report ignored': 'An out-of-date report was ignored',
  'Contradictory report quarantined': 'Reports disagree, so we are not using them',
  'Boarding permissions unverified. Check an exact station pair.': null,
}
export function facts(view: Result): Fact[] {
  return (view.baseline?.legs ?? []).flatMap((leg, i) => {
    const run = view.runs.find(r => r.id === leg.runId)
    if (!run) return []
    const age = run.reportedAt ? minutesSince(run.reportedAt, view.now) : null
    const notes: string[] = []
    if (run.status === 'cancelled') notes.push('Cancelled')
    if (run.status === 'diverted') notes.push('Diversion reported')
    if (run.movement === 'possibleHold') notes.push('May be stopped between stations')
    const passed = run.calls.find(c => c.seq === run.lastPassedSeq)
    const exit = run.calls.find(c => c.seq === leg.exitSeq)
    const arrived = !!exit?.arrival?.actual
    if (exit && arrived) notes.push('Arrived at ' + station(view, exit.station) + ' at ' + clock(exit.arrival!.actual!))
    else if (run.status === 'running' && passed) notes.push((age !== null && age > 15 ? 'Was last seen past ' : 'Past ') + station(view, passed.station))
    for (const [seq, verb] of [[leg.boardSeq, 'leaves from'], [leg.exitSeq, 'arrives at']] as const) {
      // Only the platforms at a change affect the decision.
      if ((seq === leg.boardSeq && i === 0) || (seq === leg.exitSeq && i === view.baseline!.legs.length - 1)) continue
      const call = run.calls.find(c => c.seq === seq)
      if (!call) continue
      if (call.platform && call.platformBasis !== 'unknown') notes.push((verb === 'leaves from' ? 'Leaves from platform ' : arrived ? 'Platform ' : 'Arrives at platform ') + call.platform + (call.platformBasis === 'announced' ? ', announced' : ', expected but not announced') +
        (call.platformChanged ? '. This changed' : ''))
      else notes.push('Platform not known, so we allow longer to walk')
    }
    for (const warning of run.warnings) {
      // Once the passenger is off, what the train does next is not their problem.
      if (aheadClue.test(warning) || warning.startsWith('Live response rejected') || (arrived && warning === 'Overdue observation')) continue
      // Before a train sets off there is no report to be out of date.
      if (age === null && warning === 'Missing or older report ignored') continue
      const text = warning in translated ? translated[warning] : warning
      if (text && !notes.includes(text)) notes.push(text)
    }
    return [{
      id: run.id, title: number(run.id) + ' ' + run.name, notes, quiet: age === null || age > 15,
      report: age === null ? 'No live report' : age < 1 ? 'Reported just now' : 'Last report ' + duration(age) + ' ago',
    }]
  })
}

function readable(text: string, view: Pick<Result, 'stations'>) {
  let out = text.replace(/\b(\d{4,6})@\d{4}-\d{2}-\d{2}\b/g, '$1')
    .replace(/\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:\d{2})/g, iso => clock(iso))
  for (const { code, name } of view.stations)
    out = out.replace(new RegExp('(\\bat |\\bstation |^)' + code + '\\b', 'g'), (_, lead: string) => lead + name)
  return out
}
export interface Message { title: string, backup: Journey | null, advice: string | null }
export function message(n: Notice, view: Pick<Result, 'stations'>): Message {
  const place = / at ([A-Z0-9]{1,6})\b/.exec(n.title)?.[1]
  const where = place ? ' at ' + station(view, place) : ''
  const margin = /(-?\d+) min transfer margin/.exec(n.title)?.[1]
  let title = readable(n.title, view)
  if (n.kind === 'risk' && margin !== undefined) title = Number(margin) < 0
    ? duration(Number(margin)) + ' short for your change' + where
    : 'Only ' + duration(Number(margin)) + ' to spare for your change' + where
  else if (n.kind === 'risk' && /Verify now/.test(n.title)) title = 'Your change' + where + ' may be tight. Check now'
  else if (n.kind === 'stale') title = 'No update from train ' + number(n.subject) + (n.ageMin === null ? '' : ' for ' + duration(n.ageMin))
  else if (n.kind === 'recovered') title = n.subject.includes('~')
    ? 'Your change' + where + ' is OK again' : 'Train ' + number(n.subject) + ' is reporting again'
  // An all-clear must not send anyone to another train.
  const useful = ['risk', 'missed', 'cancelled', 'diverted', 'alternative', 'stale'].includes(n.kind)
  return {
    title, backup: useful ? n.next : null,
    advice: useful && !n.next ? readable(n.action, view) : null,
  }
}

// Later facts can overtake an alert. A banner must not argue with the answer below it.
function overtaken(n: Notice, inbox: readonly Notice[], runs: readonly Run[]) {
  const at = Date.parse(n.generatedAt)
  if (inbox.some(x => x.kind === 'recovered' && x.subject === n.subject && Date.parse(x.generatedAt) > at)) return true
  const run = runs.find(r => r.id === n.subject)
  return n.kind === 'stale' && !!run?.reportedAt && Date.parse(run.reportedAt) > at
}
const rank = { critical: 0, warning: 1, info: 2 }
export const worstFirst = (inbox: readonly Notice[]) => [...inbox].sort((a, b) =>
  Date.parse(b.generatedAt) - Date.parse(a.generatedAt) || rank[a.severity] - rank[b.severity])
export function unseen(inbox: readonly Notice[], seen: string | null, runs: readonly Run[] = []) {
  const i = seen === null ? -1 : inbox.findIndex(n => n.id === seen)
  const fresh = (i < 0 ? inbox : inbox.slice(0, i)).filter(n => n.interrupt && !overtaken(n, inbox, runs))
  return fresh.sort((a, b) => rank[a.severity] - rank[b.severity])
}

export function arrivalChange(next: Journey, baseline: Journey | null) {
  const delta = next.deltaMin ?? (baseline ? (Date.parse(next.arrive) - Date.parse(baseline.arrive)) / minute : null)
  if (delta === null) return ''
  return Math.abs(delta) < 1 ? 'Same arrival time' : duration(delta) + (delta > 0 ? ' later' : ' earlier') + ' than your plan'
}

// Live runs carry no verified stop permissions until a pair is planned, so fall back to real halts.
const verified = (run: Run) => run.calls.some(c => c.board || c.alight)
export const boardable = (run: Run) => run.calls.filter(c => c.kind === 'halt' && c.departure && (!verified(run) || c.board))
export const leavable = (run: Run) => run.calls.filter(c => c.kind === 'halt' && c.arrival && (!verified(run) || c.alight))
export interface Interchange { station: string, exitSeq: number, boardSeq: number, waitMin: number }
export function interchanges(first: Run, second: Run): Interchange[] {
  const starts = boardable(first)
  const ends = leavable(second)
  return leavable(first).filter(x => starts.some(s => s.seq < x.seq)).flatMap(x => {
    const on = boardable(second).find(b => b.station === x.station && ends.some(e => e.seq > b.seq))
    return on ? [{
      station: x.station, exitSeq: x.seq, boardSeq: on.seq,
      waitMin: (Date.parse(on.departure!.scheduled) - Date.parse(x.arrival!.scheduled)) / minute,
    }] : []
  })
}
export const bestInterchange = (all: Interchange[]) =>
  [...all].filter(x => x.waitMin >= 0).sort((a, b) => a.waitMin - b.waitMin)[0] ?? all[0] ?? null

// The planner writes legs[1].runId and schema failures write legs.1.runId.
export function legField(field: string | null) {
  const m = /^legs(?:\[(\d)\]|\.(\d))(?:\.(\w+))?/.exec(field ?? '')
  return m ? { leg: Number(m[1] ?? m[2]), part: m[3] ?? null } : null
}

export const timeOf = (min: number) => String(Math.floor(min / 60)).padStart(2, '0') + ':' + String(min % 60).padStart(2, '0')
export function minuteOf(time: string) {
  const m = /^([01]\d|2[0-3]):([0-5]\d)/.exec(time)
  return m ? Number(m[1]) * 60 + Number(m[2]) : null
}
export function settingsText(p: Watch['preferences']) {
  const what = { info: 'every update', warning: 'warnings and critical alerts', critical: 'critical alerts only' }[p.minimum]
  if (p.quietStart === p.quietEnd) return 'You\'re interrupted for ' + what + '.'
  return 'You\'re interrupted for ' + what + '. Quiet from ' + timeOf(p.quietStart) + ' until ' + timeOf(p.quietEnd) +
    (p.criticalBypass ? ', except for critical alerts.' : ', with no exceptions.')
}

// Route search, multi-leg detail, fare, probability, recovery and inbox presentation helpers.
export const todayIst = () => ist(new Date().toISOString()).slice(0, 10)

export function dayOffsetText(iso: string, refIso: string) {
  const a = Date.parse(day(iso) + 'T00:00:00+05:30')
  const b = Date.parse(day(refIso) + 'T00:00:00+05:30')
  const days = Math.round((a - b) / (24 * 60 * minute))
  if (days === 0) return ''
  return (days > 0 ? '+' : '') + days + 'd'
}

export function signedMinutes(min: number) {
  const rounded = Math.trunc(min)
  if (rounded === 0) return 'On time'
  return (rounded > 0 ? '+' : '−') + duration(rounded)
}

export function formatPaise(paise: number | null) {
  if (paise === null) return 'Fare unknown'
  const rupees = paise / 100
  return '₹' + (Number.isInteger(rupees) ? String(rupees) : rupees.toFixed(2))
}

export function formatProbability(a: Assessment): { text: string | null, detail: string, simulated: boolean } {
  const p = a.probability
  if (!p) return { text: null, detail: a.probabilityNote, simulated: false }
  const round5 = (v: number) => Math.round(v * 20) * 5
  return {
    text: round5(p.estimate) + '% (' + round5(p.lower) + '–' + round5(p.upper) + '%)',
    detail: 'n=' + p.samples + ' • ' + p.model + (p.simulated ? ' • Simulated estimate' : ''),
    simulated: p.simulated,
  }
}

export type Band = Assessment['band']
export const bandLabels: Record<Band, { label: string, tone: Tone }> = {
  safe: { label: 'Safe', tone: 'safe' },
  watch: { label: 'Watch', tone: 'watch' },
  high: { label: 'High risk', tone: 'high' },
  unknown: { label: 'Unknown', tone: 'unknown' },
  missed: { label: 'Missed', tone: 'high' },
}

export function changeCountText(legs: number) {
  const count = Math.max(0, legs - 1)
  if (count === 0) return 'No changes'
  return count === 1 ? '1 change' : count + ' changes'
}

export function journeyChain(j: Journey, view: Pick<Result, 'runs'>) {
  const parts: string[] = []
  for (const [i, leg] of j.legs.entries()) {
    const run = view.runs.find(r => r.id === leg.runId)
    const from = run?.calls.find(c => c.seq === leg.boardSeq)?.station ?? '?'
    const to = run?.calls.find(c => c.seq === leg.exitSeq)?.station ?? '?'
    if (i === 0) parts.push(from)
    const change = j.changes[i]
    if (change) parts.push(to + ' · ' + duration(change.gapMin))
    else parts.push(to)
  }
  return parts.join(' ─── ')
}

export const TRAVEL_CLASSES = [
  { code: 'SL', label: 'Sleeper (SL)' },
  { code: '3A', label: 'AC 3 Tier (3A)' },
  { code: '2A', label: 'AC 2 Tier (2A)' },
  { code: '1A', label: 'AC First Class (1A)' },
  { code: 'CC', label: 'AC Chair Car (CC)' },
  { code: '2S', label: 'Second Sitting (2S)' },
  { code: '3E', label: 'AC 3 Economy (3E)' },
  { code: 'EC', label: 'Executive Chair Car (EC)' },
] as const

export const TRAVEL_QUOTAS = [
  { code: 'GN', label: 'General (GN)' },
  { code: 'TQ', label: 'Tatkal (TQ)' },
] as const

export type MaxChanges = 0 | 1 | 2 | 3
export type LocalSort = 'arrival' | 'cost' | 'reliability' | 'switches' | 'duration'

export const legSignature = (legs: readonly Journey['legs'][number][]) =>
  legs.map(l => l.runId + ':' + l.boardSeq + '-' + l.exitSeq).join('|')

export function mergeResults(prev: Result, next: Result): Result {
  const seenJourneys = new Set(prev.options.map(j => legSignature(j.legs)))
  const added = next.options.filter(j => {
    const key = legSignature(j.legs)
    if (seenJourneys.has(key)) return false
    seenJourneys.add(key)
    return true
  })
  const runMap = new Map(prev.runs.map(r => [r.id, r]))
  for (const r of next.runs) runMap.set(r.id, r)
  const stationMap = new Map(prev.stations.map(s => [s.code, s]))
  for (const s of next.stations) stationMap.set(s.code, s)
  const warnings = [...new Set([...prev.warnings, ...next.warnings])]
  const merged: Result = {
    now: next.now,
    source: next.source,
    version: next.version,
    stations: [...stationMap.values()],
    runs: [...runMap.values()],
    baseline: next.baseline ?? prev.baseline,
    options: [...prev.options, ...added],
    next: next.next,
    truncated: prev.truncated || next.truncated,
    warnings,
    ...(next.nextCursor ? { nextCursor: next.nextCursor } : {}),
  }
  return merged
}

const bandOrder: Record<Band, number> = { safe: 0, watch: 1, unknown: 2, high: 3, missed: 4 }
const journeyRisk = (j: Journey) => j.worst === null ? -1 : bandOrder[j.worst]
const minConservative = (j: Journey) =>
  j.changes.length === 0 ? Infinity : Math.min(...j.changes.map(c => c.conservativeMin ?? -Infinity))

export function sortJourneys(options: readonly Journey[], mode: LocalSort): Journey[] {
  return [...options].sort((a, b) => {
    const arrivalDiff = Date.parse(a.arrive) - Date.parse(b.arrive)
    const switchDiff = a.legs.length - b.legs.length
    const sigDiff = legSignature(a.legs).localeCompare(legSignature(b.legs))
    if (mode === 'cost') {
      const diff = (a.totalPaise ?? Infinity) - (b.totalPaise ?? Infinity)
      if (diff !== 0) return diff
    } else if (mode === 'reliability') {
      const diff = journeyRisk(a) - journeyRisk(b)
      if (diff !== 0) return diff
      const marginDiff = minConservative(b) - minConservative(a)
      if (marginDiff !== 0) return marginDiff
    } else if (mode === 'switches') {
      if (switchDiff !== 0) return switchDiff
    } else if (mode === 'duration') {
      if (a.elapsedMin !== b.elapsedMin) return a.elapsedMin - b.elapsedMin
    }
    return arrivalDiff || switchDiff || sigDiff
  })
}

export function optionHighlights(options: readonly Journey[]) {
  if (!options.length) return { fastest: -1, fewestChanges: -1, shortest: -1, cheapest: -1 }
  let fastest = 0
  let fewestChanges = 0
  let shortest = 0
  let cheapest = -1
  for (let i = 0; i < options.length; i++) {
    const curr = options[i]!
    if (Date.parse(curr.arrive) < Date.parse(options[fastest]!.arrive)) fastest = i
    if (curr.legs.length < options[fewestChanges]!.legs.length ||
      (curr.legs.length === options[fewestChanges]!.legs.length &&
        Date.parse(curr.arrive) < Date.parse(options[fewestChanges]!.arrive))) fewestChanges = i
    if (curr.elapsedMin < options[shortest]!.elapsedMin ||
      (curr.elapsedMin === options[shortest]!.elapsedMin &&
        Date.parse(curr.arrive) < Date.parse(options[shortest]!.arrive))) shortest = i
    if (curr.totalPaise !== null && (cheapest < 0 || curr.totalPaise < options[cheapest]!.totalPaise!)) cheapest = i
  }
  return { fastest, fewestChanges, shortest, cheapest }
}

export function matchLegQuote(journey: Journey, leg: Journey['legs'][number], classCode?: string, quota?: string) {
  return journey.quotes.find(q =>
    q.leg.runId === leg.runId &&
    q.leg.boardSeq === leg.boardSeq &&
    q.leg.exitSeq === leg.exitSeq &&
    (!classCode || q.classCode === classCode) &&
    (!quota || q.quota === quota)) ??
    journey.quotes.find(q =>
      q.leg.runId === leg.runId &&
      q.leg.boardSeq === leg.boardSeq &&
      q.leg.exitSeq === leg.exitSeq) ?? null
}

const availabilityLabels: Record<Journey['quotes'][number]['availability'], string> = {
  unknown: 'Availability not confirmed',
  listed: 'Listed (not confirmed)',
  unavailable: 'Marked unavailable',
}
export const availabilityText = (a: Journey['quotes'][number]['availability']) => availabilityLabels[a]

export function formatEstimatedFare(paise: number | null) {
  if (paise === null) return 'Est. fare unknown'
  return 'Est. ' + formatPaise(paise)
}

export function dateTimeIst(iso: string, refIso?: string) {
  if (!refIso || day(iso) === day(refIso)) return clock(iso) + ', ' + dayText(day(iso))
  return clock(iso) + ', ' + dayText(day(iso))
}

export interface SearchDraft { from: Station | null, to: Station | null, day: string }
export function validateSearch(draft: SearchDraft): Partial<Record<'from' | 'to' | 'day', string>> {
  const errors: Partial<Record<'from' | 'to' | 'day', string>> = {}
  if (!draft.from) errors.from = 'Choose a starting station.'
  if (!draft.to) errors.to = 'Choose a destination station.'
  if (draft.from && draft.to && draft.from.code === draft.to.code)
    errors.to = 'Choose a different destination from the starting station.'
  if (!/^\d{4}-\d{2}-\d{2}$/.test(draft.day)) errors.day = 'Choose a valid boarding day.'
  return errors
}

export function stationLabel(s: Station) {
  return s.code + ' · ' + s.name
}

export function reportAgeText(run: Run, now: string) {
  if (!run.reportedAt) return 'No live report'
  const age = minutesSince(run.reportedAt, now)
  return age < 1 ? 'Reported just now' : 'Last report ' + duration(age) + ' ago'
}

export function platformBasisText(call: Call) {
  if (!call.platform || call.platformBasis === 'unknown') return 'Platform unknown'
  const basis = call.platformBasis === 'announced' ? 'announced' : 'expected'
  return 'P' + call.platform + ' (' + basis + (call.platformChanged ? ', changed' : '') + ')'
}

export function runElapsedMin(run: Run, boardSeq = run.calls[0]?.seq, exitSeq = run.calls.at(-1)?.seq) {
  const start = run.calls.find(c => c.seq === boardSeq)?.departure?.scheduled
  const end = run.calls.find(c => c.seq === exitSeq)?.arrival?.scheduled
  if (!start || !end) return null
  const diff = (Date.parse(end) - Date.parse(start)) / minute
  return Number.isFinite(diff) && diff >= 0 ? Math.floor(diff) : null
}

export const unreadCount = (inbox: readonly Notice[], seen: string | null, runs: readonly Run[] = []) =>
  unseen(inbox, seen, runs).length

const deliveryLabels: Record<Notice['delivery'], string> = {
  disabled: 'In-app only',
  pending: 'Email pending',
  accepted: 'Email accepted',
  failed: 'Email failed',
  suppressed: 'Email skipped',
}
export const deliveryText = (delivery: Notice['delivery']) => deliveryLabels[delivery]

const kindLabels: Record<Notice['kind'], string> = {
  reminder: 'Boarding reminder',
  delay: 'Delays',
  risk: 'Tight connection risk',
  missed: 'Missed connection',
  cancelled: 'Cancelled train or stop',
  diverted: 'Diversions',
  platform: 'Platform changes',
  stale: 'Missing or stale reports',
  recovered: 'All-clear / recovery',
  alternative: 'Better backup service',
  ended: 'Monitoring ended',
}
export const kindLabel = (kind: Notice['kind']) => kindLabels[kind]

export function groupNotices(inbox: readonly Notice[]) {
  const groups = new Map<string, Notice[]>()
  for (const n of worstFirst(inbox)) {
    const key = day(n.generatedAt)
    const list = groups.get(key) ?? []
    list.push(n)
    groups.set(key, list)
  }
  return [...groups.entries()].map(([date, items]) => ({ date, label: dayText(date), items }))
}

export function istDateTimeParts(iso: string) {
  const shifted = ist(iso)
  return { date: shifted.slice(0, 10), time: shifted.slice(11, 16) }
}

export function parseIstDateTime(date: string, time: string): string | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || minuteOf(time) === null) return null
  const iso = date + 'T' + time + ':00+05:30'
  return Number.isFinite(Date.parse(iso)) ? iso : null
}

export function sourceLabel(source: Result['source']) {
  return source === 'synthetic' ? 'DEMO · Simulated' : source === 'railcore' ? 'RailCore' : 'RailRadar'
}

export function uniqueStations(view: Pick<Result, 'stations' | 'runs'>): Station[] {
  const codes = new Set(view.runs.flatMap(r => r.calls.filter(c => c.kind === 'halt').map(c => c.station)))
  return view.stations.filter(s => codes.has(s.code)).sort((a, b) => a.code.localeCompare(b.code))
}

export interface ItineraryCardData {
  trains: { number: string, name: string }[]
  departTime: string
  departCode: string
  departName: string
  departOffset: string
  arriveTime: string
  arriveCode: string
  arriveName: string
  arriveOffset: string
  direct: boolean
  layovers: { code: string, name: string, waitMin: number, label: string, tone: Tone }[]
}

export function itineraryCard(j: Journey, view: Pick<Result, 'now' | 'runs' | 'stations'>): ItineraryCardData {
  const firstLeg = j.legs[0]!
  const lastLeg = j.legs.at(-1)!
  const firstRun = view.runs.find(r => r.id === firstLeg.runId)
  const lastRun = view.runs.find(r => r.id === lastLeg.runId)
  const boardCall = firstRun?.calls.find(c => c.seq === firstLeg.boardSeq)
  const exitCall = lastRun?.calls.find(c => c.seq === lastLeg.exitSeq)
  const departCode = boardCall?.station ?? '?'
  const arriveCode = exitCall?.station ?? '?'
  return {
    trains: j.legs.map(leg => {
      const run = view.runs.find(r => r.id === leg.runId)
      return { number: number(leg.runId), name: run?.name ?? 'Train ' + number(leg.runId) }
    }),
    departTime: clock(j.depart),
    departCode,
    departName: station(view, departCode),
    departOffset: dayOffsetText(j.depart, view.now),
    arriveTime: clock(j.arrive),
    arriveCode,
    arriveName: station(view, arriveCode),
    arriveOffset: dayOffsetText(j.arrive, j.depart),
    direct: j.legs.length === 1,
    layovers: j.changes.map(c => {
      const meta = bandLabels[c.band]
      return { code: c.station, name: station(view, c.station), waitMin: c.gapMin, label: meta.label, tone: meta.tone }
    }),
  }
}

export function sortMeta(options: readonly Journey[], now: string) {
  if (!options.length) return { earliest: '—', cheapest: '—', reliable: '—' }
  const earliestOpt = [...options].sort((a, b) => Date.parse(a.arrive) - Date.parse(b.arrive))[0]!
  const priced = options.filter(o => o.totalPaise !== null).sort((a, b) => a.totalPaise! - b.totalPaise!)
  const steady = options.filter(o => o.worst === null || o.worst === 'safe').length
  return {
    earliest: 'arrives ' + clockFrom(earliestOpt.arrive, now),
    cheapest: priced.length ? 'from ' + formatPaise(priced[0]!.totalPaise) : 'no fares yet',
    reliable: steady + ' direct/safe',
  }
}
