import { Assessment, AssessInput, type Assess, type Run } from '../../contracts/index.ts'
import { freshness, ist, minute, resolveEvent, type EventTime } from './timing.ts'

function evidence(run: Run, time: EventTime, now: number) {
  const state = freshness(run, now)
  const age = run.reportedAt && state !== 'invalid'
    ? ' (' + Math.max(0, (now - Date.parse(run.reportedAt)) / 1000) + ' s old)' : ''
  const actual = time.actual !== null
  const usable = actual || (time.basis !== 'scheduled' && time.basis !== 'scenario' &&
    time.earliest !== null && time.latest !== null && Date.parse(time.effective) > now)
  return {
    usable, strong: actual || (state === 'fresh' && time.basis === 'reported'),
    note: state + age + ', scheduled ' + time.scheduled + ', ' + time.basis + ' ' + time.effective,
  }
}

function confirmedBehind(run: Run, exitSeq: number, departed: number, now: number) {
  // An outstanding forecast is not proof. Require an observed earlier call
  // or a current observation locating the train on the preceding segment.
  for (const c of run.calls) {
    if (c.seq >= exitSeq) continue
    for (const event of [c.arrival, c.departure]) {
      if (event?.actual && Date.parse(event.actual) >= departed && Date.parse(event.actual) <= now + minute)
        return true
    }
  }
  return run.status === 'running' && run.lastPassedSeq !== null && run.lastPassedSeq < exitSeq &&
    (run.movement === 'moving' || run.movement === 'possibleHold') &&
    freshness(run, now) === 'fresh' && !!run.reportedAt && Date.parse(run.reportedAt) >= departed
}

function margin(departure: string | null, arrival: string | null, required: number) {
  if (!departure || !arrival) return null
  return Math.floor((Date.parse(departure) - Date.parse(arrival) - required * minute) / minute)
}

export const assess: Assess = input => {
  const { inbound, outbound, exitSeq, boardSeq, profile, now: instant } = AssessInput.parse(input)
  const now = Date.parse(instant)
  const exit = inbound.calls.find(c => c.seq === exitSeq)
  const board = outbound.calls.find(c => c.seq === boardSeq)
  if (!exit?.arrival || !board?.departure || exit.station !== board.station ||
    exit.kind === 'pass' || board.kind === 'pass' || inbound.source !== outbound.source)
    throw RangeError('Assessment requires timed interchange calls at the same station and source')

  const arrival = resolveEvent(inbound, exit, 'arrival', now)!
  const departure = resolveEvent(outbound, board, 'departure', now)!
  const a = Date.parse(arrival.effective)
  const d = Date.parse(departure.effective)
  const known = !!exit.platform && !!board.platform &&
    exit.platformBasis === 'announced' && board.platformBasis === 'announced'
  const walk = !known ? 18 : exit.platform === board.platform ? 5 : 12
  const stress = !known || exit.platformChanged || board.platformChanged ? 5 : 0
  const requiredMin = walk + profile.extraMin + profile.reserveMin
  const gapMin = (d - a) / minute
  const slackMin = margin(departure.effective, arrival.effective, requiredMin)!
  const conservativeMin = margin(departure.earliest, arrival.latest, requiredMin + stress)
  const optimisticMin = margin(departure.latest, arrival.earliest, requiredMin)
  const left = evidence(inbound, arrival, now)
  const right = evidence(outbound, departure, now)
  const diverted = inbound.status === 'diverted' || outbound.status === 'diverted'
  const cancelled = inbound.status === 'cancelled' || outbound.status === 'cancelled'
  const skipped = exit.kind === 'skipped' || board.kind === 'skipped'
  const held = (!arrival.actual && inbound.movement === 'possibleHold') ||
    (!departure.actual && outbound.movement === 'possibleHold')
  const reliability = !left.usable || !right.usable ? 'low' :
    left.strong && right.strong && known ? 'high' : 'medium'
  const reasons = [
    'Inbound ' + left.note, 'Outbound ' + right.note,
    (known ? (walk === 5 ? 'Same announced platform' : 'Different announced platforms') : 'Unconfirmed platform') +
      '. Allow ' + walk + ' min walking, ' + profile.extraMin + ' extra and ' + profile.reserveMin + ' reserve.',
  ]
  if (stress) reasons.push('Changed or unconfirmed platform adds 5 min to the conservative allowance.')
  if (diverted) reasons.push('Diversion unresolved. Verify both calls.')
  if (held) reasons.push('Possible hold. The time to resume is unknown.')
  if ((exit.arrival.actual && !arrival.actual) || (board.departure.actual && !departure.actual))
    reasons.push('An actual time beyond the clock tolerance was ignored.')
  if (!arrival.actual && inbound.status === 'running' && a <= now && exitSeq > (inbound.lastPassedSeq ?? 0))
    reasons.push('Inbound arrival overdue and unconfirmed.')
  if (!departure.actual && d <= now) reasons.push('Departure time has passed without confirmation.')
  if (departure.actual) reasons.push('Departure observed. Confirm whether you boarded.')
  if (conservativeMin === null || optimisticMin === null)
    reasons.push('Timing range open. Scheduled margin ' + margin(departure.scheduled, arrival.scheduled, requiredMin) + ' min.')

  let band: Assessment['band']
  if (cancelled || skipped) {
    band = 'missed'
    reasons.push(cancelled ? 'Connecting service cancelled.' : 'Interchange stop skipped.')
  } else if (departure.actual && (arrival.actual ? d < a : confirmedBehind(inbound, exitSeq, d, now))) {
    band = 'missed'
    reasons.push('The outbound train departed before the inbound train arrived.')
  } else if (departure.actual && !arrival.actual) {
    band = 'unknown'
    reasons.push('Arrival at departure time is unconfirmed.')
  } else if ((slackMin < 0 && reliability !== 'low') || (optimisticMin !== null && optimisticMin < 0)) {
    band = 'high'
    reasons.push('The transfer needs more time than the available gap.')
  } else if (reliability === 'low' || conservativeMin === null || optimisticMin === null || diverted) {
    band = 'unknown'
    reasons.push('Insufficient evidence to confirm the transfer window.')
  } else if (slackMin < 15 || conservativeMin < 5) {
    band = 'watch'
    reasons.push(slackMin < 15 ? 'Less than 15 min spare.' : 'Conservative margin below 5 min.')
  } else {
    band = 'safe'
    reasons.push('At least 15 min spare and 5 min under stress.')
  }

  const scenarios = arrival.basis === 'scenario' && !departure.actual && !cancelled && !skipped
    ? [10, 30].map(extra => ({ arrival: ist(a + extra * minute), slackMin: slackMin - extra })) : []
  const probabilityNote = cancelled || skipped ? 'The connection is unavailable.' :
    held ? 'Hold duration is unknown.' : !known ? 'Platform unconfirmed.' :
      reliability === 'low' || diverted ? 'Evidence is stale, incomplete or uncertain.' :
        'No validated calibration samples for this connection.'
  return Assessment.parse({
    station: exit.station, band, reliability, gapMin, requiredMin, slackMin,
    deadline: ist(d - requiredMin * minute), conservativeMin, optimisticMin,
    probability: null, probabilityNote, reasons, scenarios,
  })
}
