import { useEffect, useRef, useState } from 'react'
import type { Call, Leg, ReplyFor } from '../../contracts/index.ts'
import { explain } from './api.ts'
import { call } from './client.ts'
import { clock, clockFrom, duration, lateness, number, station } from './view.ts'

function Time({ side, call: c, from }: { side: 'arrival' | 'departure', call: Call, from: string }) {
  const t = c[side]
  if (!t) return <td>{side === 'arrival' ? 'Starts here' : 'Ends here'}</td>
  const late = lateness(t)
  const basis = t.actual ? (side === 'arrival' ? 'arrived' : 'left') : t.basis === 'scheduled' ? null : 'expected'
  return (
    <td>
      <span className="booked">{clockFrom(t.scheduled, from)}</span>
      {basis && <span className={late > 0 ? 'late' : 'punctual'}>
        {late === 0 ? basis + ' on time' : basis + ' ' + clock(t.effective) + ', ' + duration(late) + (late > 0 ? ' late' : ' early')}
      </span>}
    </td>
  )
}

export function Stops({ leg, onClose }: { leg: Leg, onClose: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null)
  const [reply, setReply] = useState<ReplyFor<'run'> | null>(null)
  const [error, setError] = useState<string | null>(null)
  useEffect(() => {
    const control = new AbortController()
    if (!dialog.current!.open) dialog.current!.showModal()
    call('run', { runId: leg.runId }, control.signal).then(setReply)
      .catch((reason: unknown) => { if (!control.signal.aborted) setError(explain(reason)) })
    return () => control.abort()
  }, [leg.runId])
  const from = reply?.run.calls[0]?.departure?.scheduled ?? ''
  return (
    <dialog ref={dialog} onClose={onClose} aria-labelledby="stops-title" onClick={e => { if (e.target === dialog.current) dialog.current.close() }}>
      <div className="sheet">
        <div className="sheet-head">
          <h2 id="stops-title">{number(leg.runId)} {reply?.run.name}</h2>
          <button type="button" className="secondary" onClick={() => dialog.current!.close()}>Close</button>
        </div>
        {error && <p className="error" role="alert">{error}</p>}
        {!reply && !error && <p role="status">Loading stops</p>}
        {reply && (
          <table>
            <thead><tr><th scope="col">Station</th><th scope="col">Arrives</th><th scope="col">Leaves</th></tr></thead>
            <tbody>
              {reply.run.calls.filter(c => c.kind !== 'pass').map(c => {
                const mine = c.seq === leg.boardSeq ? 'You get on here' : c.seq === leg.exitSeq ? 'You get off here' : null
                return (
                  <tr key={c.seq} className={(mine ? 'mine ' : '') + (c.kind === 'skipped' ? 'skipped' : '')}>
                    <th scope="row">{station(reply, c.station)} <span className="code">{c.station}</span>
                      {mine && <span className="mine-note">{mine}</span>}
                      {c.kind === 'skipped' && <span className="mine-note">No longer stops here</span>}
                    </th>
                    <Time side="arrival" call={c} from={from} />
                    <Time side="departure" call={c} from={from} />
                  </tr>
                )
              })}
            </tbody>
          </table>
        )}
      </div>
    </dialog>
  )
}
