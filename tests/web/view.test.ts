import assert from 'node:assert/strict'
import test from 'node:test'
import { randomUUID } from 'node:crypto'
import { Watch, type Notice } from '../../contracts/index.ts'
import {
  arrivalChange, availabilityText, bestInterchange, boardable, changeCountText, changes, clock, clockFrom, clue, dayOffsetText,
  degraded, deliveryText, duration, facts, focus, formatEstimatedFare, formatPaise, formatProbability, groupNotices, interchanges,
  istDateTimeParts, itineraryCard, journeyChain, kindLabel, leavable, legField, legSignature, matchLegQuote, mergeResults, message,
  minuteOf, optionHighlights, parseIstDateTime, pendingReview, platformBasisText, reportAgeText, runElapsedMin, settingsText,
  signedMinutes, sortJourneys, sortMeta, sourceLabel, standing, stationLabel, strip, timeOf, timetableOnly, unreadCount, unseen,
  validateSearch, verdict, worstFirst,
} from '../../src/web/view.ts'
import { createRuntime, MemoryStore } from '../../src/runtime/index.ts'
import { follow, frames, incident } from '../runtime/scenario.ts'
import { dress } from '../../src/runtime/replay.ts'
import { startReplay } from './replay.ts'

// Payloads come from the real source, assessor, planner and alert engine, not hand-written JSON.
const legs = follow.legs
async function replayed(): Promise<Watch[]> {
  const runtime = createRuntime({
    ...incident, store: new MemoryStore(),
    source: { load: async tick => dress(await incident.source.load(tick, [])) },
  })
  const first = Watch.parse(await runtime.request('POST', '/v1/follow', { ...follow, commandId: randomUUID() }, frames[0]!))
  const all = [first]
  for (const frame of frames.slice(1)) {
    await runtime.tick(frame)
    all.push(Watch.parse(await runtime.request('GET', '/v1/watch', { id: first.id }, frame)))
  }
  return all
}
const story = await replayed()
const at = (i: number) => structuredClone(story[i]!)
const say = (w: Watch, silentMin = 0) => verdict(w.view, { inbox: w.inbox, state: w.state, silentMin })

test('F4 F6 each replay frame reads as intended', () => {
  const expected = [
    ['safe', '18 min to spare'],
    ['watch', 'Only 9 min to spare'],
    ['watch', 'Only 9 min to spare'],
    ['unknown', 'We can\'t tell right now'],
    ['high', 'You\'re 4 min short'],
    ['watch', '6 min to spare, not settled'],
    ['watch', '23 min to spare, checking again'],
    ['safe', 'You\'re OK again, 23 min to spare'],
  ]
  assert.deepEqual(story.map(w => [say(w).tone, say(w).headline]), expected)
  assert.match(say(at(1)).detail, /running 9 min late and is due at 10:29\. Train 90002 leaves at 10:55/)
  assert.match(say(at(5)).detail, /10:36 warning stands/)
  assert.match(say(at(7)).detail, /arrived at 10:40\. Train 90002 leaves at 11:20/)
})

test('F6 a silent train never looks better than its last report', () => {
  const w = at(3)
  // The engine falls back to the timetable here, so the raw margin rises from 9 to 14.
  assert.equal(w.view.baseline!.changes[0]!.slackMin, 14)
  const shown = say(w)
  const drawn = strip(w.view, focus(w.view)!, shown, w.profile)
  const text = JSON.stringify([shown, drawn])
  assert.doesNotMatch(text, /\b14\b|spare/)
  assert.match(shown.detail, /90001 last reported 16 min ago\. To make the change, be at Kohrapur Jn by 10:38/)
  assert.deepEqual(drawn.segments.map(s => s.kind), ['fog', 'need'])
  assert.equal(facts(w.view)[0]!.quiet, true)
  assert.ok(!facts(w.view)[0]!.notes.some(n => n.startsWith('Past ')))
})

test('F6 old or disconnected facts cannot keep a reassuring headline', () => {
  const safe = at(0)
  assert.equal(say(safe, 14.9).tone, 'safe')
  assert.equal(say(safe, 15).tone, 'unknown')
  for (const warning of ['Stale saved journey. Last checked x', 'Updates unavailable. Showing the last monitored snapshot from x']) {
    const w = at(7)
    w.view.warnings.push(warning)
    assert.equal(say(w).tone, 'unknown', warning)
    assert.match(say(w).detail, /Nothing new since 10:44/)
  }
  // Degraded monitoring adds a stale notice but leaves the saved view untouched.
  const outage = at(0)
  const stale = at(3).inbox.find(n => n.kind === 'stale')!
  outage.inbox = [stale]
  assert.ok(degraded(outage.view, outage.inbox))
  assert.equal(say(outage).tone, 'unknown')
  outage.inbox.unshift({ ...stale, kind: 'recovered', id: 'later' })
  assert.equal(degraded(outage.view, outage.inbox), false)
})

test('F6 only the server all-clear settles a warning', () => {
  const subject = changes(at(0).view)[0]!.subject
  assert.equal(standing(at(1).inbox, subject), null)
  assert.equal(standing(at(6).inbox, subject)?.severity, 'critical')
  assert.equal(standing(at(7).inbox, subject)?.kind, 'recovered')
  const later = at(7)
  later.inbox.unshift({ ...at(4).inbox.find(n => n.severity === 'critical')!, id: 'again' })
  assert.equal(say(later).tone, 'watch')
})

test('F2 F7 disrupted, departed, direct and ended trips have their own words', () => {
  const edit = (change: (w: Watch) => void, i = 4) => { const w = at(i); change(w); return say(w) }
  const missed = (w: Watch) => { w.view.baseline!.changes[0]!.band = 'missed' }
  assert.match(edit(w => { missed(w); w.view.runs[1]!.status = 'cancelled' }).detail, /90002 is cancelled/)
  assert.match(edit(w => { missed(w); w.view.runs[0]!.calls[2]!.kind = 'skipped' }).detail, /90001 no longer stops at Kohrapur Jn/)
  assert.match(edit(missed).detail, /left Kohrapur Jn before your train got in/)
  const left = edit(w => {
    w.view.baseline!.changes[0]!.band = 'unknown'
    w.view.runs[1]!.calls[0]!.departure!.actual = w.view.now
  })
  assert.equal(left.headline, 'Did you catch it?')
  assert.match(edit(w => { w.view.baseline!.changes[0]!.band = 'unknown'; w.view.runs[0]!.movement = 'possibleHold' }).detail, /stopped between stations/)
  assert.match(edit(w => { w.view.baseline!.changes[0]!.band = 'unknown'; w.view.runs[0]!.status = 'diverted' }).detail, /diverted/)
  assert.equal(edit(w => { w.view.baseline!.changes[0]!.slackMin = 2 }).headline, 'Too tight to count on')
  assert.equal(edit(w => { w.view.baseline!.changes[0]!.slackMin = 0 }, 1).headline, 'Just enough time, nothing extra')
  assert.equal(edit(w => { w.view.baseline!.changes[0]!.slackMin = 16 }, 1).headline, '16 min to spare if nothing slips')
  assert.equal(edit(w => { w.view.baseline!.changes = []; w.view.baseline!.legs.pop() }).headline, 'No changes on this trip')
  assert.match(edit(w => { w.state = 'stopped' }).headline, /stopped following/)
  assert.match(edit(w => { w.state = 'expired' }).detail, /never saw a confirmed arrival/)
  assert.match(edit(w => { w.state = 'complete' }).headline, /arrived/)
})

test('timetable-only trips say so instead of borrowing live confidence', async () => {
  const tick = { now: '2026-12-20T08:00:00+05:30', frame: null }
  const runtime = createRuntime({ ...incident, store: new MemoryStore() })
  const w = Watch.parse(await runtime.request('POST', '/v1/follow', { ...follow, commandId: randomUUID() }, tick))
  const shown = say(w)
  assert.equal(shown.headline, 'No live reports yet')
  assert.match(shown.detail, /On the timetable you have 18 min to spare/)
  assert.ok(facts(w.view).every(f => f.report === 'No live report' && f.quiet))
  assert.ok(timetableOnly(focus(w.view)!))
  assert.ok(!timetableOnly(focus(at(3).view)!))
  // Seen on real trains the day before departure: nothing was out of date, there was no report at all.
  w.view.runs[0]!.warnings.push('Missing or older report ignored')
  assert.ok(!facts(w.view)[0]!.notes.some(n => /out-of-date/.test(n)))
})

test('the strip is to scale, in bounds and continuous in every frame', () => {
  for (const [i, w] of story.entries()) {
    const c = focus(w.view)!
    const s = strip(w.view, c, say(w), w.profile)
    for (const x of s.segments) assert.ok(x.from >= 0 && x.to <= 100 && x.to >= x.from, 'frame ' + i)
    assert.equal(s.segments[0]!.from, 0)
    assert.ok(s.departure > 0 && s.departure <= 100)
  }
  const frame = (i: number) => strip(story[i]!.view, focus(story[i]!.view)!, say(story[i]!), story[i]!.profile)
  // 35 minutes: 12 walking, 5 reserve, 18 spare.
  assert.deepEqual(frame(0).segments.map(s => Math.round((s.to - s.from) * .35)), [12, 5, 18])
  // 13 minutes against 17 needed, so the need runs past the departure line.
  assert.equal(Math.round(frame(4).departure), Math.round(13 / 17 * 100))
  assert.match(frame(4).summary, /4 min short/)
  const pending = strip(at(0).view, focus(at(0).view)!, say(at(0)), null)
  assert.deepEqual(pending.segments.map(s => s.kind), ['need', 'spare'])
})

test('alerts never leak run ids, station codes, timestamps or raw margins', () => {
  const titles = new Map(story.at(-1)!.inbox.map(n => [n.kind + clock(n.generatedAt), message(n, story.at(-1)!.view)]))
  assert.equal(titles.get('risk10:08')!.title, 'Only 9 min to spare for your change at Kohrapur Jn')
  assert.equal(titles.get('risk10:36')!.title, '4 min short for your change at Kohrapur Jn')
  assert.equal(titles.get('stale10:24')!.title, 'No update from train 90001 for 16 min')
  assert.equal(titles.get('delay10:36')!.title, '90001 delayed 22 min at Kohrapur Jn')
  assert.equal(titles.get('recovered10:44')!.title, 'Your change at Kohrapur Jn is OK again')
  for (const { title, advice } of titles.values()) assert.doesNotMatch(title + advice, /@|T\d\d:|KPJ|-\d/)
  // The runtime still attaches the backup to its all-clear. Sending people there would be wrong.
  const clear = story.at(-1)!.inbox.find(n => n.kind === 'recovered')!
  assert.ok(clear.next)
  assert.equal(message(clear, story.at(-1)!.view).backup, null)
  assert.equal(titles.get('risk10:36')!.backup?.legs[0]?.runId, '90003@2026-12-20')
})

test('F6 banners show each interrupting alert once, worst first', () => {
  const inbox = at(4).inbox
  assert.equal(unseen(inbox, null)[0]!.severity, 'critical')
  assert.deepEqual(unseen(inbox, inbox[0]!.id), [])
  const older = inbox.at(-1)!
  assert.ok(!unseen(inbox, older.id).some(n => n.id === older.id))
  const muted: Notice[] = inbox.map(n => ({ ...n, interrupt: false }))
  assert.deepEqual(unseen(muted, null), [])
  // If the remembered alert has aged out of the inbox, show the news again rather than hide it.
  assert.equal(unseen(inbox, 'gone').length, unseen(inbox, null).length)
})

test('F7 backup compares with the current plan, including after the plan changes', () => {
  const line = (i: number) => arrivalChange(story[i]!.view.next!, story[i]!.view.baseline)
  assert.equal(line(4), '53 min later than your plan')
  assert.equal(line(7), '28 min later than your plan')
  assert.equal(arrivalChange({ ...at(4).view.next!, deltaMin: 0 }, null), 'Same arrival time')
  assert.equal(arrivalChange({ ...at(4).view.next!, deltaMin: null }, null), '')
})

test('F2 stop choices honour verified permissions and survive unverified live runs', async () => {
  const world = dress(await incident.source.load(frames[0]!, []))
  const [a, b] = [world.runs[0]!, world.runs[1]!]
  assert.deepEqual(interchanges(a, b), [{ station: 'KPJ', exitSeq: 3, boardSeq: 1, waitMin: 35 }])
  assert.deepEqual(interchanges(b, a), [])
  // Live /v1/run marks every stop false until a pair is checked.
  for (const run of [a, b]) for (const c of run.calls) c.board = c.alight = false
  assert.equal(interchanges(a, b).length, 1)
  a.calls[1]!.kind = 'pass'
  assert.ok(![...boardable(a), ...leavable(a)].some(c => c.seq === 2))
  a.calls[0]!.board = true
  assert.deepEqual(boardable(a).map(c => c.seq), [1])
  assert.equal(bestInterchange([]), null)
  const options = [{ station: 'A', exitSeq: 2, boardSeq: 1, waitMin: -5 }, { station: 'B', exitSeq: 3, boardSeq: 2, waitMin: 40 }, { station: 'C', exitSeq: 4, boardSeq: 3, waitMin: 20 }]
  assert.equal(bestInterchange(options)!.station, 'C')
})

test('live saved trips keep endpoints only and still read correctly', async t => {
  const replay = await startReplay({ live: true })
  t.after(() => replay.close())
  const { id } = Watch.parse(await replay.request('POST', '/v1/follow', { ...follow, commandId: randomUUID() }))
  const read = async () => Watch.parse(await replay.request('GET', '/v1/watch', { id }))
  for (let i = 0; i < 4; i++) await replay.advance()
  const w = await read()
  assert.equal(w.view.source, 'railcore')
  assert.equal(w.view.runs[0]!.calls.length, 2)
  assert.equal(say(w).headline, 'You\'re 4 min short')
  const edited = Watch.parse(await replay.request('POST', '/v1/edit', {
    id, revision: w.revision, commandId: randomUUID(), action: 'update', preferences: w.preferences,
    profile: { ...w.profile, extraMin: 10 },
  }))
  assert.ok(pendingReview(edited.view))
  await replay.advance()
  const reviewed = await read()
  assert.equal(pendingReview(reviewed.view), false)
  assert.equal(say(reviewed).headline, 'You\'re 4 min short')
})

test('times are IST, dates appear across midnight and minutes never round up', () => {
  assert.equal(clock('2026-12-20T18:29:59Z'), '23:59')
  assert.equal(clock('2026-12-20T18:30:00Z'), '00:00')
  assert.equal(clockFrom('2026-12-21T00:10:00+05:30', '2026-12-20T23:50:00+05:30'), '00:10, 21 Dec')
  assert.equal(clockFrom('2026-12-20T23:55:00+05:30', '2026-12-20T23:50:00+05:30'), '23:55')
  assert.deepEqual([0, 9.99, -4, 60, 95, 120].map(duration), ['0 min', '9 min', '4 min', '1 h', '1 h 35 min', '2 h'])
})

test('server fields from either layer point at the right train', () => {
  assert.deepEqual(legField('legs[1].runId'), { leg: 1, part: 'runId' })
  assert.deepEqual(legField('legs.0.runId'), { leg: 0, part: 'runId' })
  assert.deepEqual(legField('legs[1]'), { leg: 1, part: null })
  assert.equal(legField('legs'), null)
  assert.equal(legField(null), null)
})

test('a missing run degrades the page instead of breaking it', () => {
  const w = at(4)
  w.view.runs = w.view.runs.filter(r => r.id !== legs[1]!.runId)
  assert.deepEqual(changes(w.view), [])
  assert.equal(facts(w.view).length, 1)
  assert.doesNotThrow(() => say(w))
  // With a change we cannot describe, a reassuring answer would be a guess.
  assert.equal(say(w).tone, 'unknown')
})

test('once the passenger has arrived, nothing on the page still doubts it', () => {
  const w = at(7)
  const [first, second] = facts(w.view)
  assert.ok(w.view.runs[0]!.warnings.includes('Overdue observation'))
  assert.deepEqual(first!.notes, ['Arrived at Kohrapur Jn at 10:40', 'Platform 2, announced'])
  assert.ok(second!.notes.includes('Rescheduled'))
  assert.ok(facts(at(3).view)[0]!.notes.includes('Due by now, but nothing confirms it'))
})

test('overtaken alerts leave the banner but stay in the history', () => {
  const w = at(7)
  const shown = unseen(w.inbox, null, w.view.runs)
  assert.ok(!shown.some(n => n.severity === 'critical' || n.kind === 'stale'))
  assert.ok(w.inbox.some(n => n.severity === 'critical'))
  assert.equal(unseen(at(4).inbox, null, at(4).view.runs)[0]!.severity, 'critical')
  assert.equal(unseen(at(3).inbox, null, at(3).view.runs).filter(n => n.kind === 'stale').length, 1)
  assert.deepEqual(worstFirst(at(4).inbox).slice(0, 2).map(n => n.severity), ['critical', 'warning'])
})

test('a late second train is named as late', () => {
  assert.match(say(at(5)).headline, /6 min/)
  const w = at(5)
  w.inbox = []
  assert.match(say(w).detail, /Train 90002 leaves 10 min late, at 11:05/)
})

test('the trains-ahead clue appears once, and only with the unknown answer', () => {
  assert.deepEqual(story.map(w => !!clue(w.view)), story.map((_, i) => i === 3))
  assert.equal(clue(at(3).view), 'The two trains ahead lost 20 and 22 min on this stretch.')
  assert.ok(!facts(at(3).view).some(f => f.notes.some(n => /ahead/.test(n))))
  assert.doesNotMatch(say(at(3)).detail, /ahead/)
})

test('F9 settings describe themselves and times survive the round trip', () => {
  for (const min of [0, 59, 360, 1320, 1439]) assert.equal(minuteOf(timeOf(min)), min)
  for (const bad of ['', '24:00', '9:00', '10:60']) assert.equal(minuteOf(bad), null)
  const p = follow.preferences
  assert.equal(settingsText(p), 'You\'re interrupted for warnings and critical alerts.')
  const quiet = { ...p, minimum: 'critical' as const, quietStart: 1320, quietEnd: 360 }
  assert.match(settingsText(quiet), /critical alerts only\. Quiet from 22:00 until 06:00, with no exceptions/)
  assert.match(settingsText({ ...quiet, criticalBypass: true }), /except for critical alerts/)
})

test('F1 F3 route search validation, fare coverage and option highlights', () => {
  const snw = { code: 'SNW', name: 'Sonwara', aliases: [] }
  const mdv = { code: 'MDV', name: 'Madhavnagar', aliases: [] }
  assert.equal(stationLabel(snw), 'SNW · Sonwara')
  assert.deepEqual(validateSearch({ from: null, to: null, day: 'bad' }), {
    from: 'Choose a starting station.',
    to: 'Choose a destination station.',
    day: 'Choose a valid boarding day.',
  })
  assert.equal(validateSearch({ from: snw, to: snw, day: '2026-12-20' }).to, 'Choose a different destination from the starting station.')
  assert.deepEqual(validateSearch({ from: snw, to: mdv, day: '2026-12-20' }), {})
  assert.equal(formatPaise(null), 'Fare unknown')
  assert.equal(formatPaise(0), '₹0')
  assert.equal(formatPaise(12550), '₹125.50')
  assert.equal(formatPaise(45000), '₹450')
  assert.equal(changeCountText(1), 'No changes')
  assert.equal(changeCountText(2), '1 change')
  assert.equal(changeCountText(3), '2 changes')
  assert.equal(dayOffsetText('2026-12-21T01:00:00+05:30', '2026-12-20T23:00:00+05:30'), '+1d')
  assert.equal(dayOffsetText('2026-12-20T23:30:00+05:30', '2026-12-20T09:00:00+05:30'), '')
  assert.equal(signedMinutes(0), 'On time')
  assert.equal(signedMinutes(12), '+12 min')
  assert.equal(signedMinutes(-4), '−4 min')
  assert.equal(sourceLabel('synthetic'), 'DEMO · Simulated')
  assert.equal(sourceLabel('railcore'), 'RailCore')
  const base = at(0).view.baseline!
  const faster = { ...base, arrive: '2026-12-20T12:10:00+05:30', legs: [...base.legs, base.legs[0]!] }
  const highlights = optionHighlights([base, faster])
  assert.deepEqual(highlights, { fastest: 1, fewestChanges: 0, shortest: 1, cheapest: -1 })
  assert.match(journeyChain(base, at(0).view), /SNW ─── KPJ · 35 min ─── MDV/)
})

test('F5 probability formatting rounds to 5% and keeps unavailable reasons visible', () => {
  const assessment = at(0).view.baseline!.changes[0]!
  assert.deepEqual(formatProbability(assessment), {
    text: null, detail: assessment.probabilityNote, simulated: false,
  })
  const simulated = formatProbability({
    ...assessment,
    probability: { estimate: 0.72, lower: 0.61, upper: 0.81, samples: 120, model: 'sim-v1', simulated: true },
  })
  assert.equal(simulated.text, '70% (60–80%)')
  assert.equal(simulated.simulated, true)
  assert.match(simulated.detail, /n=120.*sim-v1.*Simulated estimate/)
})

test('F1 F8 F9 run helpers, IST ready time, delivery labels and inbox grouping', () => {
  const run = at(0).view.runs[0]!
  assert.equal(runElapsedMin(run), 110)
  assert.equal(platformBasisText(run.calls[0]!), 'P1 (announced)')
  assert.equal(platformBasisText({ ...run.calls[0]!, platform: null, platformBasis: 'unknown' }), 'Platform unknown')
  assert.equal(reportAgeText(run, at(0).view.now), 'Reported just now')
  assert.equal(reportAgeText({ ...run, reportedAt: null }, at(0).view.now), 'No live report')
  const parts = istDateTimeParts('2026-12-20T18:35:00Z')
  assert.deepEqual(parts, { date: '2026-12-21', time: '00:05' })
  assert.equal(parseIstDateTime(parts.date, parts.time), '2026-12-21T00:05:00+05:30')
  assert.equal(parseIstDateTime('2026-12-21', '25:00'), null)
  assert.equal(deliveryText('disabled'), 'In-app only')
  assert.equal(deliveryText('failed'), 'Email failed')
  assert.equal(kindLabel('platform'), 'Platform changes')
  const groups = groupNotices(at(4).inbox)
  assert.equal(groups.length, 1)
  assert.equal(groups[0]!.date, '2026-12-20')
  assert.equal(unreadCount(at(4).inbox, null, at(4).view.runs), unseen(at(4).inbox, null, at(4).view.runs).length)
})

test('MakeMyTrip-style itineraryCard and sortMeta summarize routes accurately', () => {
  const view = at(0).view
  const base = view.baseline!
  const card = itineraryCard(base, view)
  assert.equal(card.departCode, 'SNW')
  assert.equal(card.arriveCode, 'MDV')
  assert.equal(card.direct, false)
  assert.equal(card.trains.length, 2)
  assert.equal(card.layovers.length, 1)
  assert.equal(card.layovers[0]!.code, 'KPJ')
  assert.equal(card.layovers[0]!.waitMin, 35)
  assert.deepEqual(sortMeta([base], view.now), {
    earliest: 'arrives 12:40', cheapest: 'no fares yet', reliable: '1 direct/safe',
  })
  const priced = { ...base, totalPaise: 45000 }
  assert.equal(sortMeta([base, priced], view.now).cheapest, 'from ₹450')
})

test('pagination merge, deduplication, 5-way sorting, quotes and 3-switch journeys', () => {
  const view = at(0).view
  const base = view.baseline!
  const leg0 = base.legs[0]!
  const leg1 = base.legs[1]!
  const pricedSlow = {
    ...base,
    legs: [leg0, { ...leg1, runId: '90005@2026-12-20' }],
    arrive: '2026-12-20T14:00:00+05:30',
    elapsedMin: 300,
    totalPaise: 32000,
    quotes: [{
      leg: leg0, classCode: '3A', quota: 'TQ', paise: 18000,
      availability: 'listed' as const, checkedAt: view.now, expiresAt: '2026-12-20T12:00:00+05:30',
    }],
  }
  const directShort = {
    ...base,
    legs: [leg0],
    changes: [],
    worst: null,
    arrive: '2026-12-20T13:00:00+05:30',
    elapsedMin: 120,
    totalPaise: 50000,
  }
  const threeSwitches = {
    ...base,
    legs: [leg0, leg1, { ...leg0, runId: '90003@2026-12-20' }, { ...leg1, runId: '90004@2026-12-20' }],
    changes: [base.changes[0]!, base.changes[0]!, base.changes[0]!],
    arrive: '2026-12-20T18:00:00+05:30',
    elapsedMin: 540,
    totalPaise: null,
  }
  const merged = mergeResults(
    { ...view, options: [base, pricedSlow], nextCursor: '00000000-0000-4000-8000-000000000001' },
    { ...view, options: [base, directShort, threeSwitches], warnings: ['Extra warning'] },
  )
  // Duplicate leg signature is removed; new options append cleanly; cursor clears when absent.
  assert.equal(merged.options.length, 4)
  assert.equal(merged.nextCursor, undefined)
  assert.ok(merged.warnings.includes('Extra warning'))
  assert.equal(legSignature(merged.options[3]!.legs).split('|').length, 4)
  assert.equal(formatEstimatedFare(null), 'Est. fare unknown')
  assert.equal(formatEstimatedFare(32000), 'Est. ₹320')
  assert.equal(availabilityText('listed'), 'Listed (not confirmed)')
  assert.equal(matchLegQuote(pricedSlow, leg0, '3A', 'TQ')?.paise, 18000)
  assert.equal(matchLegQuote(pricedSlow, leg1, '3A', 'TQ'), null)
  // 5-way local sorting across loaded results.
  const list = [pricedSlow, threeSwitches, directShort]
  assert.equal(sortJourneys(list, 'arrival')[0]!.elapsedMin, 120)
  assert.equal(sortJourneys(list, 'cost')[0]!.totalPaise, 32000)
  assert.equal(sortJourneys(list, 'cost')[2]!.totalPaise, null)
  assert.equal(sortJourneys(list, 'reliability')[0]!.worst, null)
  assert.equal(sortJourneys(list, 'switches')[0]!.legs.length, 1)
  assert.equal(sortJourneys(list, 'duration')[0]!.elapsedMin, 120)
})
