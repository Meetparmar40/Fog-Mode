import type { Run } from '../../contracts/index.ts'
import { freshness, minute } from './timing.ts'

// An earlier train that finished the stretch this run is on. Observed facts only.
export interface Passage { runId: string, afterSeq: number, bookedMin: number, tookMin: number, clearedAt: string }

// What the last two trains lost on the same stretch, offered only while this train is silent.
// It is context for the passenger. It never changes a time, a margin or a band.
export function trainsAhead(run: Run, passages: readonly Passage[], now: number) {
  if (run.status !== 'running' || freshness(run, now) !== 'stale') return null
  const recent = passages
    .filter(p => p.runId !== run.id && p.afterSeq === run.lastPassedSeq)
    .filter(p => Date.parse(p.clearedAt) <= now && now - Date.parse(p.clearedAt) <= 120 * minute)
    .sort((a, b) => Date.parse(b.clearedAt) - Date.parse(a.clearedAt)).slice(0, 2)
  if (recent.length < 2) return null
  const lost = recent.map(p => Math.max(0, Math.round(p.tookMin - p.bookedMin))).sort((a, b) => a - b) as [number, number]
  if (lost[1] < 5) return 'The two trains ahead crossed this stretch close to time.'
  return 'The two trains ahead lost ' + (lost[0] === lost[1] ? lost[0] + ' min each' : lost[0] + ' and ' + lost[1] + ' min') + ' on this stretch.'
}
