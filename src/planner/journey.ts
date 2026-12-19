import {
  Assessment, type Assess, type Call, type Journey, type Leg, type PlanInput, type Run, type World,
} from '../../contracts/index.ts'

export type Request = Exclude<PlanInput, { mode: 'search' }>
type Quote = World['quotes'][number]
export type Context<T extends PlanInput = PlanInput> = {
  world: World
  input: T
  assess: Assess
  now: number
  quotes: Map<string, Quote>
  retained: Set<string>
}

export const minute = 60_000
export const epoch = (time: NonNullable<Call['arrival']>) => Date.parse(time.actual ?? time.effective)
export const ist = (ms: number) => new Date(ms + 330 * minute).toISOString().replace(/(\.000)?Z$/, '+05:30')
export const key = (leg: Leg) => [leg.runId, leg.boardSeq, leg.exitSeq].join('/')
export const signature = (journey: Journey) => journey.legs.map(key).join('|')
export const lexical = (a: string, b: string) => a < b ? -1 : a > b ? 1 : 0

export function datedRun(run: Run) {
  const origin = run.calls[0]!.departure
  return !!origin && ist(Date.parse(origin.scheduled)).slice(0, 10) === run.id.split('@')[1] &&
    run.calls.every((c, i) => !i || run.calls[i - 1]!.seq < c.seq)
}

export function tickets(world: World, input: PlanInput, now: number) {
  const quotes = new Map<string, Quote>()
  const retained = new Set('retained' in input ? input.retained.map(key) : [])
  for (const quote of world.quotes) {
    if (quote.classCode !== input.classCode || quote.quota !== input.quota ||
      Date.parse(quote.checkedAt) > now || Date.parse(quote.expiresAt) <= now) continue
    const id = key(quote.leg)
    const prior = quotes.get(id)
    if (!prior || Date.parse(prior.checkedAt) < Date.parse(quote.checkedAt)) quotes.set(id, quote)
    else if (Date.parse(prior.checkedAt) === Date.parse(quote.checkedAt)) {
      // Conflicting simultaneous quotes cannot establish a price or a new purchase.
      const unavailable = [quote.availability, prior.availability].includes('unavailable')
      quotes.set(id, {
        ...prior, paise: prior.paise === quote.paise ? prior.paise : null,
        availability: unavailable ? 'unavailable' : prior.availability === quote.availability ? prior.availability : 'unknown',
        expiresAt: ist(Math.min(Date.parse(prior.expiresAt), Date.parse(quote.expiresAt))),
      })
    }
  }
  return { quotes, retained }
}

export function segment(run: Run, board: Call, exit: Call) {
  const leg = { runId: run.id, boardSeq: board.seq, exitSeq: exit.seq }
  return { run, leg, board, exit, departure: board.departure!, arrival: exit.arrival! }
}
export type Segment = ReturnType<typeof segment>

export function transfer(ctx: Context, from: Segment, to: Segment) {
  return Assessment.parse(ctx.assess({
    now: ctx.world.now, inbound: from.run, exitSeq: from.exit.seq,
    outbound: to.run, boardSeq: to.board.seq, profile: ctx.input.profile,
  }))
}

const bands = ['safe', 'watch', 'unknown', 'high', 'missed']
export function risk(journey: Journey) {
  return bands.indexOf(journey.worst ?? 'safe')
}

export function journey(ctx: Context, parts: Segment[], changes: Assessment[], baseline?: Journey,
  notices: string[] = []): Journey {
  const depart = epoch(parts[0]!.departure)
  const arrive = epoch(parts.at(-1)!.arrival)
  const warnings = new Set(notices)
  const quotes: Quote[] = []
  let total: number | null = 0
  let additional: number | null = 0
  for (const { run, leg, board, exit } of parts) {
    for (const warning of run.warnings) warnings.add(warning)
    if (['unknown', 'cancelled', 'diverted'].includes(run.status)) warnings.add(run.id + ' status ' + run.status)
    if (board.kind === 'skipped' || exit.kind === 'skipped') warnings.add('A selected stop is skipped on ' + run.id)
    const id = key(leg)
    const quote = ctx.quotes.get(id)
    if (quote) quotes.push(quote)
    if (quote?.availability !== 'listed') warnings.add(quote?.availability === 'unavailable' ?
      'No new ticket listed for ' + run.id : 'Availability unconfirmed for ' + run.id)
    total = quote?.paise == null || total === null ? null : total + quote.paise
    if (!ctx.retained.has(id))
      additional = quote?.paise == null || additional === null ? null : additional + quote.paise
  }
  if (total === null) warnings.add('Fare unknown for one or more legs.')
  if (ctx.input.mode === 'search') warnings.add('Verify the ticket and boarding point before travel.')
  if (baseline) warnings.add('Verify ticket status, class, quota, boarding point and onward rights before changing trains.')
  if (arrive < depart) warnings.add('Disruption reverses the estimated journey times.')
  let worst: Journey['worst'] = null
  for (const [i, change] of changes.entries()) {
    if (!worst || bands.indexOf(change.band) > bands.indexOf(worst)) worst = change.band
    if (change.band !== 'safe') warnings.add('Change at ' + change.station + ' rated ' + change.band)
    if (change.slackMin < 0 || Date.parse(parts[i + 1]!.departure.scheduled) -
      Date.parse(parts[i]!.arrival.scheduled) < change.requiredMin * minute)
      warnings.add('Insufficient transfer time at ' + change.station)
  }
  return {
    legs: parts.map(part => part.leg), changes, worst, depart: ist(depart), arrive: ist(arrive),
    elapsedMin: Math.max(0, Math.floor((arrive - depart) / minute)),
    remainingMin: Math.max(0, Math.floor((arrive - ctx.now) / minute)),
    deltaMin: baseline ? (arrive - Date.parse(baseline.arrive)) / minute : null,
    totalPaise: total, additionalPaise: baseline ? additional : null,
    quotes, eligibility: 'unverified', warnings: [...warnings],
  }
}
