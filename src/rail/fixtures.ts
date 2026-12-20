import type { Call, Run, Tick } from '../../contracts/index.ts'
import { ist, scheduled, snapshot } from './snapshot.ts'

const date = '2026-12-20'
const at = (clock: string) => date + 'T' + clock + ':00+05:30'
const clocks = ['10:00', '10:06', '10:08', '10:24', '10:36', '10:38', '10:40', '10:44']
// Two fictional trains that crossed W to X earlier this morning.
const ahead = [['90011', 50, '09:35'], ['90013', 52, '10:07']]
  .map(([number, tookMin, cleared]) => ({
    runId: number + '@' + date, afterSeq: 2, bookedMin: 30, tookMin: Number(tookMin), clearedAt: at(String(cleared)),
  }))
const stations = ['ORG', 'W', 'X', 'Y', 'END'].map(code => ({ code, name: 'Fictional ' + code, aliases: [] }))

export function replay({ now, frame }: Tick) {
  // A normal tick reads the fictional timetable without replaying a future observation.
  const f = frame ?? -1
  if (f >= clocks.length) throw Error('Unknown replay frame')
  const report = f < 0 ? null : at(clocks[f === 3 ? 2 : f]!)
  if (report && Date.parse(report) > Date.parse(now)) throw Error('Replay clock precedes evidence')
  const revised = f >= 6
  const inbound = f < 1 ? '10:20' : f < 4 ? '10:29' : revised ? '10:40' : '10:42'
  const outbound = revised ? '11:20' : f === 5 ? '11:05' : '10:55'

  function time(booked: string, forecast = booked, actual = false) {
    const base = scheduled(at(booked))
    if (!report) return base
    return actual ? { ...base, actual: at(forecast), basis: 'reported' as const }
      : { ...base, expected: at(forecast), basis: 'predicted' as const }
  }

  function call(seq: number, station: string, arrival: Call['arrival'], departure: Call['departure'], platform: string): Call {
    return {
      seq, station, arrival, departure, platform, platformBasis: 'announced', platformChanged: false,
      kind: 'halt', board: !!departure, alight: !!arrival,
    }
  }

  function train(number: string, calls: Call[]) {
    const running = number === '90001' && !!report
    const run: Run = {
      id: number + '@' + date, name: 'Fictional ' + number, source: 'synthetic', calls,
      status: running ? 'running' : 'scheduled', reportedAt: report, fetchedAt: report ?? ist(Date.parse(now)),
      lastPassedSeq: running ? 2 : null, movement: running ? (revised ? 'atHalt' : 'moving') : 'unknown',
      warnings: revised && number === '90002' ? ['Confirmed fictional rescheduling'] : [],
    }
    return { run, stations, delay: null, ...(number === '90001' ? { ahead } : {}) }
  }

  return snapshot(now, 'synthetic', 'incident-v1-' + (frame ?? 'timetable'), [
    train('90001', [
      call(1, 'ORG', null, time('09:00', '09:00', true), '1'),
      call(2, 'W', time('09:48', '09:48', true), time('09:50', '09:50', true), '1'),
      call(3, 'X', time('10:20', inbound, revised), time('10:22', f < 1 ? '10:22' : f < 4 ? '10:31' : '10:44'), '2'),
      call(4, 'Y', time('10:50', f < 1 ? '10:50' : f < 4 ? '10:59' : '11:12'), null, '1'),
    ]),
    train('90002', [
      call(1, 'X', null, time(revised ? '11:20' : '10:55', outbound), '4'),
      call(2, 'END', time('12:40', revised ? '13:05' : f === 5 ? '12:50' : '12:40'), null, '1'),
    ]),
    train('90003', [
      call(1, 'X', null, time('11:12'), '4'),
      call(2, 'END', time('13:05'), null, '3'),
    ]),
  ], ['Fictional incident only'])
}
