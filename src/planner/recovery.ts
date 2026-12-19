import type { Journey } from '../../contracts/index.ts'
import { enumerate } from './discovery.ts'
import type { Context, Request, Segment } from './journey.ts'

// Check the original interchange before admitting an onward journey.
// That transfer is outside the returned replacement's own changes.
export function recover(ctx: Context<Request>, parts: Segment[], baseline: Journey, stations: Set<string>) {
  const { input, now } = ctx
  const confirmed = input.mode === 'station'
  const start = confirmed ? input.at : parts[0]!.exit.station
  const ready = confirmed ? Date.parse(input.readyAt) : now
  const destination = parts.at(-1)!.exit.station
  const index = parts.slice(0, -1).findIndex(p => p.exit.station === start)
  const inbound = parts[index]
  const excluded = new Set(parts.slice(0, index < 0 ? 2 : index + 2).map(p => p.run.id))
  const unavailable = inbound && (inbound.run.status === 'cancelled' || inbound.exit.kind === 'skipped')
  if (start === destination || (!confirmed && unavailable))
    return { options: [], next: null, truncated: false, warnings: [] }
  return enumerate(ctx, {
    start, destination, ready, baseline, excluded,
    ...(inbound && !unavailable ? { prior: inbound } : {}),
  }, stations)
}
