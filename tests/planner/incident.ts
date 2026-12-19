import type { Assess, Call, Leg, PlanInput, Run, World } from '../../contracts/index.ts'

export const at = (clock: string, day = 20) => '2026-12-' + day + 'T' + clock +
  (clock.length === 5 ? ':00' : '') + '+05:30'
export const id = (number: string) => number + '@2026-12-20'
export const leg = (number: string, boardSeq = 1, exitSeq = 2): Leg => ({ runId: id(number), boardSeq, exitSeq })
export function manual(): Extract<PlanInput, { mode: 'manual' }> {
  return {
    mode: 'manual', classCode: 'SL', quota: 'GN', sort: 'arrival', profile: { extraMin: 0, reserveMin: 5 },
    legs: [leg('90001', 1, 3), leg('90002')],
  }
}
export function time(scheduled: string, effective = scheduled, actual = false): NonNullable<Call['arrival']> {
  return {
    scheduled, effective, actual: actual ? effective : null, expected: actual ? null : effective,
    earliest: null, latest: null, basis: actual ? 'reported' : 'predicted',
  }
}

export function call(seq: number, station: string, arrival: Call['arrival'], departure: Call['departure']): Call {
  return {
    seq, station, kind: 'halt', board: !!departure, alight: !!arrival, arrival, departure,
    platform: '4', platformBasis: 'announced', platformChanged: false,
  }
}

export function train(number: string, depart: string, arrive: string, from = 'X', to = 'END'): Run {
  return {
    id: id(number), name: 'Fiction ' + number, source: 'synthetic', status: 'scheduled',
    reportedAt: at('10:00'), fetchedAt: at('10:00'), lastPassedSeq: null, movement: 'unknown', warnings: [],
    calls: [call(1, from, null, time(depart)), call(2, to, time(arrive), null)],
  }
}

export function incident(frame = 0): World {
  const now = at(['10:00', '10:06', '10:08', '10:24', '10:36', '10:38', '10:40', '10:44'][frame]!)
  const arrival = at(['10:20', '10:29', '10:29', '10:24', '10:42', '10:42', '10:40', '10:40'][frame]!)
  const incoming = train('90001', at('09:00'), at('10:50'), 'ORG', 'Y')
  incoming.status = 'running'
  incoming.lastPassedSeq = 2
  const x = call(3, 'X', time(at('10:20'), arrival, frame >= 6), time(at('10:22')))
  x.platform = '2'
  incoming.calls = [
    call(1, 'ORG', null, time(at('09:00'), at('09:00'), true)),
    call(2, 'W', time(at('09:48')), time(at('09:50'))), x,
    call(4, 'Y', time(at('10:50')), null),
  ]
  const connection = train('90002', at(frame >= 6 ? '11:20' : '10:55'), at('12:40'))
  if (frame === 5) connection.calls[0]!.departure = time(at('10:55'), at('11:05'))
  connection.calls[1]!.arrival = time(at('12:40'), at(frame >= 6 ? '13:05' : frame === 5 ? '12:50' : '12:40'))
  const backup = train('90003', at('11:12'), at('13:05'))
  const runs = [incoming, connection, backup]
  for (const r of runs) r.reportedAt = r.fetchedAt = frame === 3 ? at('10:08') : now
  return {
    now, version: 'incident-' + frame, source: 'synthetic', runs, quotes: [], warnings: ['Fictional corridor only'],
    stations: ['ORG', 'W', 'X', 'Y', 'END', 'Z'].map(code => ({ code, name: 'Fictional ' + code, aliases: [] })),
  }
}

// Test port only. The assessment engine and watch state have their own suites.
export const assess: Assess = ({ inbound, outbound, exitSeq, boardSeq, profile, now }) => {
  const exit = inbound.calls.find(c => c.seq === exitSeq)!
  const board = outbound.calls.find(c => c.seq === boardSeq)!
  const arrival = Date.parse(exit.arrival!.actual ?? exit.arrival!.effective)
  const departure = Date.parse(board.departure!.actual ?? board.departure!.effective)
  const gapMin = (departure - arrival) / 60000
  const requiredMin = (!board.platform ? 18 : exit.platform === board.platform ? 5 : 12) +
    profile.extraMin + profile.reserveMin
  const slackMin = Math.floor(gapMin - requiredMin)
  const missed = [inbound, outbound].some(r => r.status === 'cancelled') ||
    exit.kind === 'skipped' || board.kind === 'skipped'
  const stale = !inbound.reportedAt || Date.parse(now) - Date.parse(inbound.reportedAt) > 900000
  return {
    station: exit.station, gapMin, requiredMin, slackMin,
    band: missed ? 'missed' : stale ? 'unknown' : slackMin < 0 ? 'high' : slackMin < 15 ? 'watch' : 'safe',
    deadline: new Date(departure - requiredMin * 60000).toISOString(), reliability: stale ? 'low' : 'medium',
    conservativeMin: stale ? null : slackMin - (exit.arrival!.actual ? 4 : 8), optimisticMin: null,
    probability: null, probabilityNote: 'No calibration', reasons: ['Typed test assessment'], scenarios: [],
  }
}
