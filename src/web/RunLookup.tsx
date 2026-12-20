import { useRef, useState, type FormEvent } from 'react'
import type { Call, ReplyFor } from '../../contracts/index.ts'
import { explain } from './api.ts'
import { call, demo } from './client.ts'
import {
  clock, dayOffsetText, duration, lateness, number, platformBasisText, reportAgeText, runElapsedMin,
  signedMinutes, station, todayIst,
} from './view.ts'

function TimeCell({ side, call: c, origin }: { side: 'arrival' | 'departure', call: Call, origin: string }) {
  const t = c[side]
  if (!t) return <td>{side === 'arrival' ? 'Origin' : 'Terminus'}</td>
  const late = lateness(t)
  const offset = dayOffsetText(t.scheduled, origin)
  const basis = t.actual ? (side === 'arrival' ? 'arrived' : 'left') : t.basis === 'scheduled' ? null : 'expected'
  return (
    <td>
      <span className="booked">{clock(t.scheduled)}{offset && <sup className="day-off">{offset}</sup>}</span>
      {basis && (
        <span className={late > 0 ? 'late' : 'punctual'}>
          {basis} {clock(t.effective)} ({signedMinutes(late)})
        </span>
      )}
    </td>
  )
}

export function RunLookup() {
  const [trainNo, setTrainNo] = useState('')
  const [date, setDate] = useState(() => demo ? '2026-12-20' : todayIst())
  const [reply, setReply] = useState<ReplyFor<'run'> | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [fieldErr, setFieldErr] = useState<string | null>(null)
  const inputRef = useRef<HTMLInputElement>(null)

  async function submit(event: FormEvent) {
    event.preventDefault()
    if (busy) return
    if (!/^\d{4,6}$/.test(trainNo)) {
      setFieldErr('Enter a 4 to 6 digit train number.')
      setError(null)
      inputRef.current?.focus()
      return
    }
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) {
      setError('Choose a valid origin date.')
      return
    }
    setFieldErr(null); setError(null); setBusy(true)
    try {
      setReply(await call('run', { runId: trainNo + '@' + date }))
    } catch (reason) {
      setReply(null)
      setError(explain(reason))
    } finally {
      setBusy(false)
    }
  }

  const origin = reply?.run.calls[0]?.departure?.scheduled ?? ''
  const elapsed = reply ? runElapsedMin(reply.run) : null

  return (
    <section className="lookup-panel" aria-label="Look up a train run">
      <form onSubmit={submit} noValidate aria-busy={busy} className="search-card">
        <div className="pair">
          <div>
            <label htmlFor="lookup-train">Train number</label>
            <input
              id="lookup-train"
              ref={inputRef}
              inputMode="numeric"
              autoComplete="off"
              placeholder="e.g. 90001"
              aria-invalid={!!fieldErr}
              aria-describedby={fieldErr ? 'lookup-train-err' : undefined}
              value={trainNo}
              onChange={e => { setTrainNo(e.target.value.replace(/\D/g, '').slice(0, 6)); setFieldErr(null) }}
            />
            {fieldErr && <p className="field-error" id="lookup-train-err">{fieldErr}</p>}
          </div>
          <div>
            <label htmlFor="lookup-date">Origin date (IST)</label>
            <input id="lookup-date" type="date" value={date} onChange={e => setDate(e.target.value)} />
          </div>
        </div>
        <p className="hint">Use the date the train left its originating station. For overnight runs boarding after midnight, use yesterday's date.</p>
        <div className="actions">
          <button className="primary" disabled={busy}>{busy ? 'Looking up' : 'Look up train'}</button>
          {demo && (
            <button type="button" className="link" onClick={() => { setTrainNo('90001'); setDate('2026-12-20'); setFieldErr(null) }}>
              Try simulated 90001
            </button>
          )}
        </div>
      </form>
      {error && <p className="error" role="alert">{error}</p>}
      {reply && (
        <div className="lookup-result">
          <div className="detail-head">
            <div>
              <h2>{number(reply.run.id)} {reply.run.name}</h2>
              <p className="hint">
                Status: {reply.run.status} · {reportAgeText(reply.run, reply.now)}
                {elapsed !== null && ' · Total run ' + duration(elapsed)}
                {' · '}Checked {clock(reply.now)}
              </p>
            </div>
          </div>
          {reply.run.warnings.length > 0 && (
            <ul className="warning-list">{reply.run.warnings.map((w, i) => <li key={i}>{w}</li>)}</ul>
          )}
          <div className="table-scroll">
            <table>
              <thead>
                <tr><th scope="col">Station</th><th scope="col">Arrives</th><th scope="col">Leaves</th><th scope="col">Platform</th></tr>
              </thead>
              <tbody>
                {reply.run.calls.map(c => (
                  <tr key={c.seq} className={c.kind === 'skipped' ? 'skipped' : c.kind === 'pass' ? 'pass-row' : ''}>
                    <th scope="row">
                      <span className="code-pill">{c.station}</span> {station({ stations: reply.stations }, c.station)}
                      {c.kind === 'pass' && <span className="pass-note">Pass (cannot board)</span>}
                      {c.kind === 'skipped' && <span className="skip-note">Skipped</span>}
                    </th>
                    <TimeCell side="arrival" call={c} origin={origin} />
                    <TimeCell side="departure" call={c} origin={origin} />
                    <td>{platformBasisText(c)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </section>
  )
}
