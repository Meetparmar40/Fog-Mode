// Regression tests use the real source, assessor and planner on the shared incident.
import { Kind, type RequestFor, type Tick } from '../../contracts/index.ts'
import { createSource, assess } from '../../src/rail/index.ts'
import { plan } from '../../src/planner/index.ts'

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

export const incident = {
  source: createSource({ source: 'synthetic', reserve: async () => { throw Error('Unexpected live request') } }),
  plan,
  assess,
}
export const snapshot = (tick: Tick) => incident.source.load(tick, [])
