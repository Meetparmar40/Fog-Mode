import { z } from 'zod'

const object = z.strictObject
const text = z.string().min(1)
const instant = z.iso.datetime({ offset: true })
const code = z.string().regex(/^[A-Z0-9]{1,6}$/)
const runId = z.string().regex(/^\d{4,6}@\d{4}-\d{2}-\d{2}$/)
const seq = z.int().positive()
const count = z.int().nonnegative()
const source = z.enum(['synthetic', 'railcore', 'railradar'])
const warnings = z.array(text)

export const Station = object({
  code, name: text, aliases: z.array(text),
})
export const Timing = object({
  scheduled: instant,
  expected: instant.nullable(),
  actual: instant.nullable(),
  effective: instant,
  earliest: instant.nullable(),
  latest: instant.nullable(),
  basis: z.enum(['scheduled', 'reported', 'predicted', 'estimated', 'carried', 'scenario']),
})
export const Call = object({
  seq, station: code,
  kind: z.enum(['halt', 'pass', 'skipped']),
  board: z.boolean(), alight: z.boolean(),
  arrival: Timing.nullable(), departure: Timing.nullable(),
  platform: text.nullable(),
  platformBasis: z.enum(['unknown', 'expected', 'announced']),
  platformChanged: z.boolean(),
})
export const Run = object({
  id: runId, name: text, source,
  status: z.enum(['scheduled', 'running', 'cancelled', 'diverted', 'complete', 'unknown']),
  reportedAt: instant.nullable(), fetchedAt: instant,
  calls: z.array(Call).min(2),
  lastPassedSeq: seq.nullable(),
  movement: z.enum(['unknown', 'moving', 'atHalt', 'possibleHold']),
  warnings,
})
export const Leg = object({ runId, boardSeq: seq, exitSeq: seq })
export const Quote = object({
  leg: Leg, classCode: text, quota: text, paise: count.nullable(),
  availability: z.enum(['unknown', 'listed', 'unavailable']),
  checkedAt: instant, expiresAt: instant,
})
export const World = object({
  now: instant, source, version: text,
  stations: z.array(Station), runs: z.array(Run), quotes: z.array(Quote), warnings,
})
export const Profile = object({
  extraMin: count.max(45), reserveMin: z.int().min(2).max(20),
})
export const Band = z.enum(['safe', 'watch', 'high', 'unknown', 'missed'])
const fraction = z.number().min(0).max(1)
export const Probability = object({
  estimate: fraction, lower: fraction, upper: fraction,
  samples: count.min(100), model: text, simulated: z.boolean(),
})
export const Assessment = object({
  station: code, band: Band, reliability: z.enum(['low', 'medium', 'high']),
  gapMin: z.number(), requiredMin: count, slackMin: z.number(), deadline: instant,
  conservativeMin: z.number().nullable(), optimisticMin: z.number().nullable(),
  probability: Probability.nullable(), probabilityNote: text,
  reasons: z.array(text), scenarios: z.array(object({ arrival: instant, slackMin: z.number() })),
})
export const AssessInput = object({
  now: instant, inbound: Run, exitSeq: seq, outbound: Run, boardSeq: seq, profile: Profile,
})
const legs = z.array(Leg).min(1).max(4)
const sort = z.enum(['arrival', 'cost', 'reliability'])
const base = { profile: Profile, sort, classCode: text, quota: text }
const recovery = { ...base, legs, retained: z.array(Leg).max(4) }
export const PlanInput = z.discriminatedUnion('mode', [
  object({
    ...base, mode: z.literal('search'), from: code, to: code,
    day: z.iso.date(), maxChanges: count.max(3).default(1), cursor: z.uuid().optional(),
  }),
  object({ ...base, mode: z.literal('manual'), legs }),
  object({
    ...recovery, mode: z.literal('aboard'),
    currentLeg: count.max(3), lastPassedSeq: seq,
  }),
  object({ ...recovery, mode: z.literal('station'), at: code, readyAt: instant }),
])
export const Journey = object({
  legs, changes: z.array(Assessment).max(3),
  depart: instant, arrive: instant, elapsedMin: count, remainingMin: count,
  deltaMin: z.number().nullable(), worst: Band.nullable(),
  totalPaise: count.nullable(), additionalPaise: count.nullable(),
  quotes: z.array(Quote), eligibility: z.literal('unverified'), warnings,
})
export const Result = object({
  now: instant, source, version: text, stations: z.array(Station), runs: z.array(Run),
  baseline: Journey.nullable(), options: z.array(Journey).max(10),
  nextCursor: z.uuid().optional(), next: Journey.nullable(), truncated: z.boolean(), warnings,
})
export const Severity = z.enum(['info', 'warning', 'critical'])
export const Kind = z.enum([
  'reminder', 'delay', 'risk', 'missed', 'cancelled', 'diverted',
  'platform', 'stale', 'recovered', 'alternative', 'ended',
])
const minute = count.max(1439)
export const Preferences = object({
  enabled: z.array(Kind), minimum: Severity, email: z.boolean(),
  quietStart: minute, quietEnd: minute, criticalBypass: z.boolean(),
})
export const Notice = object({
  id: text, subject: text, kind: Kind, severity: Severity,
  generatedAt: instant, ageMin: count.nullable(), interrupt: z.boolean(),
  title: text, action: text, reasons: z.array(text), next: Journey.nullable(),
  delivery: z.enum(['disabled', 'pending', 'accepted', 'failed', 'suppressed']),
})
const id = z.uuid()
const settings = { preferences: Preferences, profile: Profile }
export const Watch = object({
  id, revision: count, ...settings, legs, classCode: text, quota: text,
  state: z.enum(['active', 'stopped', 'complete', 'expired']),
  createdAt: instant, lastChecked: instant.nullable(), view: Result,
  inbox: z.array(Notice).max(30),
})
const edit = { id, revision: count, commandId: id }
export const Problem = object({
  code: z.enum([
    'INVALID', 'INFEASIBLE', 'MISSING', 'CONFLICT', 'LIMIT',
    'UNAVAILABLE', 'INTERNAL', 'UNAUTHORIZED',
  ]),
  message: text, requestId: text, field: text.nullable(), retryAfterSec: count.nullable(),
})

export const api = {
  stations: {
    method: 'GET', path: '/v1/stations', input: object({ q: text.max(80) }),
    output: object({ source, stations: z.array(Station).max(10) }),
  },
  run: {
    method: 'GET', path: '/v1/run', input: object({ runId }),
    output: object({ now: instant, run: Run, stations: z.array(Station) }),
  },
  plan: { method: 'POST', path: '/v1/plan', input: PlanInput, output: Result },
  follow: {
    method: 'POST', path: '/v1/follow',
    input: object({ commandId: id, ...settings, legs, classCode: text, quota: text }),
    output: Watch,
  },
  watch: { method: 'GET', path: '/v1/watch', input: object({ id }), output: Watch },
  edit: {
    method: 'POST', path: '/v1/edit',
    input: z.discriminatedUnion('action', [
      object({ ...edit, action: z.literal('stop') }),
      object({ ...edit, action: z.literal('update'), ...settings }),
    ]),
    output: Watch,
  },
} as const

export type Operation = keyof typeof api
export type RequestFor<K extends Operation> = z.infer<(typeof api)[K]['input']>
export type ReplyFor<K extends Operation> = z.infer<(typeof api)[K]['output']>
export type Station = z.infer<typeof Station>
export type Run = z.infer<typeof Run>
export type Call = z.infer<typeof Call>
export type Leg = z.infer<typeof Leg>
export type World = z.infer<typeof World>
export type Assessment = z.infer<typeof Assessment>
export type PlanInput = z.infer<typeof PlanInput>
export type Journey = z.infer<typeof Journey>
export type Result = z.infer<typeof Result>
export type Preferences = z.infer<typeof Preferences>
export type Watch = z.infer<typeof Watch>
export type Notice = z.infer<typeof Notice>
export type Problem = z.infer<typeof Problem>
export type Assess = (input: z.infer<typeof AssessInput>) => Assessment
export type PlanOutcome = { ok: true, result: Result, overflow?: Journey[] } | {
  ok: false, code: 'MISSING' | 'INFEASIBLE', message: string, field: string | null
}
export type Planner = (world: World, input: PlanInput, assess: Assess) => PlanOutcome

export const Tick = object({ now: instant, frame: count.nullable() })
export type Tick = z.infer<typeof Tick>
// Internal bounded continuation, owned by the runtime. Never accepted from HTTP.
export type SearchWindow = { paths?: string[][], directOffset: number, more: boolean }
export interface RailSource {
  load(tick: Tick, refreshRunIds: readonly string[], coverage?: PlanInput, window?: SearchWindow): Promise<World>
  stations?(query: string): Promise<Station[]>
}
export type RailTransport = (url: URL, init: RequestInit) => Promise<Response>
export type StopPermissions = (runId: string, seq: number) => Pick<Call, 'board' | 'alight'> | undefined
export interface SourceOptions {
  source: World['source']
  reserve: (now: string, source: World['source']) => Promise<boolean>
  transport?: RailTransport
  permissions?: StopPermissions
}
export type CreateSource = (options: SourceOptions) => RailSource
