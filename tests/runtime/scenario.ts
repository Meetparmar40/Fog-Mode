// Scripted port responses for the fictional incident in docs/09.
// No timetable search, ETA prediction or provider access.
import {
  Kind, type Assess, type Planner, type RailSource, type RequestFor,
  type Journey, type Run, type Tick, type World,
} from '../../contracts/index.ts'

const at = (time: string) => '2026-12-20T' + time + ':00+05:30'
export const frames: Tick[] = ['10:00', '10:06', '10:08', '10:24', '10:36', '10:38', '10:40', '10:44']
  .map((time, frame) => ({ now: at(time), frame }))
const runId = (i: number) => '9000' + i + '@2026-12-20'
export const follow: RequestFor<'follow'> = {
  commandId: '00000000-0000-4000-8000-000000000001',
  legs: [{ runId: runId(1), boardSeq: 1, exitSeq: 3 }, { runId: runId(2), boardSeq: 1, exitSeq: 2 }],
  classCode: 'SL', quota: 'GN', profile: { extraMin: 0, reserveMin: 5 },
  preferences: {
    minimum: 'warning', enabled: Kind.options, email: false,
    quietStart: 0, quietEnd: 0, criticalBypass: false,
  },
}

export function snapshot(tick: Tick): World {
  const f = tick.frame ?? 0
  const eta = ['10:20', '10:29', '10:29', '10:29', '10:42', '10:42', '10:40', '10:40'][f]!
  const etd = f >= 6 ? '11:20' : f === 5 ? '11:05' : '10:55'
  function timing(time: string, forecast = time, actual = false) {
    return {
      scheduled: at(time), effective: at(forecast), expected: at(forecast),
      actual: actual ? at(forecast) : null, earliest: null, latest: null,
      basis: actual ? 'reported' as const : 'predicted' as const,
    }
  }
  function run(i: number, from: string, to: string, depart: string, arrive: string): Run {
    return {
      id: runId(i), name: 'Fiction ' + i, source: 'synthetic', status: 'running',
      fetchedAt: tick.now, reportedAt: f === 3 ? frames[2]!.now : tick.now,
      lastPassedSeq: null, movement: 'unknown', warnings: [],
      calls: [
        {
          seq: 1, station: from, board: true, alight: false, kind: 'halt', arrival: null,
          departure: timing(depart, i === 2 ? etd : depart, i === 1),
          platform: '4', platformBasis: 'announced', platformChanged: false,
        },
        {
          seq: i === 1 ? 3 : 2, station: to, board: false, alight: true, kind: 'halt',
          arrival: timing(arrive, i === 1 ? eta : arrive, i === 1 && f >= 6), departure: null,
          platform: '2', platformBasis: 'announced', platformChanged: false,
        },
      ],
    }
  }
  return {
    now: tick.now, source: 'synthetic', version: String(f), quotes: [], warnings: [],
    stations: ['ORG', 'X', 'END'].map(code => ({ code, name: 'Fiction ' + code, aliases: [] })),
    runs: [run(1, 'ORG', 'X', '09:00', '10:20'), run(2, 'X', 'END', f >= 6 ? '11:20' : '10:55', '12:40'),
    run(3, 'X', 'END', '11:12', '13:05')],
  }
}
const source: RailSource = { async load(tick) { return snapshot(tick) } }
const assess: Assess = () => { throw Error('Fixture responses are precomputed') }
const plan: Planner = (world, input) => {
  if (input.mode !== 'manual' || JSON.stringify(input.legs) !== JSON.stringify(follow.legs))
    return { ok: false, code: 'INFEASIBLE', field: 'legs', message: 'Replay supports only the example pair' }
  const f = Number(world.version)
  const band = (['safe', 'watch', 'watch', 'unknown', 'high', 'watch', 'safe', 'safe'] as const)[f]!
  const slackMin = [18, 9, 9, 9, -4, 6, 23, 23][f]!
  const baseline: Journey = {
    legs: follow.legs, depart: at('09:00'), arrive: at('12:40'), elapsedMin: 220,
    remainingMin: Math.max(0, (Date.parse(at('12:40')) - Date.parse(world.now)) / 60000),
    totalPaise: null, additionalPaise: null, deltaMin: null, worst: band,
    eligibility: 'unverified', warnings: [], quotes: [],
    changes: [{
      band, slackMin, requiredMin: 17, station: 'X', reliability: f === 3 ? 'low' : 'medium',
      gapMin: slackMin + 17, deadline: at(f >= 6 ? '11:03' : f === 5 ? '10:48' : '10:38'),
      conservativeMin: f === 3 ? null : slackMin - 8, optimisticMin: null,
      probability: null, probabilityNote: 'Fictional scenario', reasons: [], scenarios: [],
    }],
  }
  const next: Journey = {
    ...baseline, legs: [{ runId: runId(3), boardSeq: 1, exitSeq: 2 }],
    depart: at('11:12'), arrive: at('13:05'), elapsedMin: 113, changes: [], worst: null,
    remainingMin: baseline.remainingMin + 25, deltaMin: 25,
  }
  return {
    ok: true, result: {
      now: world.now, version: world.version, source: 'synthetic',
      runs: world.runs, stations: world.stations, baseline, options: [], next, truncated: false, warnings: [],
    },
  }
}
export const doubles = { source, plan, assess }
