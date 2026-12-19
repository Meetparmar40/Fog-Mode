import { useEffect, useRef, useState, type FormEvent } from 'react'
import { Kind, type ReplyFor, type Result, type Watch } from '../../contracts/index.ts'
import { explain, Failure } from './api.ts'
import { call, commandIds, demo } from './client.ts'
import {
  bestInterchange, boardable, changes, clock, clockFrom, dayText, interchanges, leavable, legField, station, verdict,
} from './view.ts'
import { Stepper, VerdictPanel } from './Verdict.tsx'

type Found = ReplyFor<'run'>
interface Train { number: string, date: string }
interface Choice { boardSeq: number, change: string, exitSeq: number }
const base = { classCode: 'SL', quota: 'GN' }
const today = () => new Date(Date.now() + 330 * 60_000).toISOString().slice(0, 10)
const idOf = (t: Train) => t.number + '@' + t.date
const names = ['First train', 'Second train']

function firstChoice(a: Found, b: Found): Choice | null {
  const all = interchanges(a.run, b.run)
  const best = bestInterchange(all)
  const from = best && boardable(a.run).find(c => c.seq < best.exitSeq)
  const to = best && leavable(b.run).filter(c => c.seq > best.boardSeq).at(-1)
  return best && from && to ? { boardSeq: from.seq, change: best.station, exitSeq: to.seq } : null
}

export function Setup({ onFollow, notice }: { onFollow: (watch: Watch) => void, notice: string | null }) {
  const [trains, setTrains] = useState<[Train, Train]>(() => {
    const date = today()
    return [{ number: '', date }, { number: '', date }]
  })
  const [found, setFound] = useState<[Found, Found] | null>(null)
  const [choice, setChoice] = useState<Choice | null>(null)
  const [extra, setExtra] = useState(0)
  const [plan, setPlan] = useState<Result | null>(null)
  const [busy, setBusy] = useState<'find' | 'plan' | 'follow' | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [fields, setFields] = useState<(string | null)[]>([null, null])
  const inputs = useRef<(HTMLInputElement | null)[]>([])
  const command = useRef(commandIds())
  const result = useRef<HTMLDivElement>(null)

  const all = found ? interchanges(found[0].run, found[1].run) : []
  const at = all.find(x => x.station === choice?.change) ?? null
  const legs = found && choice && at ? [
    { runId: found[0].run.id, boardSeq: choice.boardSeq, exitSeq: at.exitSeq },
    { runId: found[1].run.id, boardSeq: at.boardSeq, exitSeq: choice.exitSeq },
  ] : null
  const profile = { extraMin: extra, reserveMin: 5 }
  const request = legs ? JSON.stringify({ ...base, legs, profile }) : null

  function fail(reason: unknown) {
    const where = reason instanceof Failure ? legField(reason.field) : null
    if (where && where.leg < 2 && reason instanceof Failure) {
      const t = trains[where.leg]!
      setFields(where.leg === 0 ? [missing(t), null] : [null, missing(t)])
      if (reason.code !== 'MISSING') setError(explain(reason))
    } else setError(explain(reason))
  }
  const missing = (t: Train) => 'No train ' + t.number + ' found starting on ' + dayText(t.date) + '. Check the number and date.'

  useEffect(() => {
    if (!request) return
    const control = new AbortController()
    setBusy('plan')
    const timer = setTimeout(() => {
      call('plan', { ...JSON.parse(request), mode: 'manual', sort: 'arrival' }, control.signal)
        .then(reply => { setPlan(reply); setError(null) })
        .catch((reason: unknown) => { if (!control.signal.aborted) { setPlan(null); setError(explain(reason)) } })
        .finally(() => { if (!control.signal.aborted) setBusy(null) })
    }, 250)
    return () => { clearTimeout(timer); control.abort() }
  }, [request])

  function edit(i: 0 | 1, change: Partial<Train>) {
    setTrains(old => {
      const next: [Train, Train] = [{ ...old[0] }, { ...old[1] }]
      next[i] = { ...next[i], ...change }
      return next
    })
    setFound(null); setChoice(null); setPlan(null); setError(null); setFields([null, null])
  }

  async function find(event: FormEvent) {
    event.preventDefault()
    if (busy === 'find') return
    const bad = trains.map((t): string | null => !/^\d{4,6}$/.test(t.number) ? 'Enter the 4 to 6 digit train number.'
      : !t.date ? 'Choose a date.' : null)
    if (!bad[0] && !bad[1] && idOf(trains[0]) === idOf(trains[1])) bad[1] = 'Enter a different train from the first.'
    setFields(bad); setError(null); setPlan(null)
    const first = bad.findIndex(Boolean)
    if (first >= 0) return inputs.current[first]?.focus()
    setBusy('find')
    const replies = await Promise.allSettled(trains.map(t => call('run', { runId: idOf(t) })))
    setBusy(null)
    const problems = replies.map(r => r.status === 'rejected' ? r.reason as unknown : null)
    const lost = problems.map((p, i) => p instanceof Failure && ['MISSING', 'INVALID'].includes(p.code) ? missing(trains[i]!) : null)
    setFields(lost)
    const other = problems.find((p, i) => p && !lost[i])
    if (other) return setError(explain(other))
    const gone = lost.findIndex(Boolean)
    if (gone >= 0) return inputs.current[gone]?.focus()
    const [a, b] = replies.map(r => (r as PromiseFulfilledResult<Found>).value) as [Found, Found]
    const start = firstChoice(a, b)
    if (!start) return setError('These two trains never stop at the same station in the right order. Check which one you board first.')
    setFound([a, b]); setChoice(start)
    requestAnimationFrame(() => result.current?.focus())
  }

  async function follow() {
    if (!legs || busy) return
    setBusy('follow'); setError(null)
    const body = {
      ...base, legs, profile, preferences: {
        enabled: [...Kind.options], minimum: 'warning' as const, email: false, quietStart: 0, quietEnd: 0, criticalBypass: false,
      },
    }
    try { onFollow(await call('follow', { ...body, commandId: command.current(body) })) } catch (reason) {
      fail(reason)
      setBusy(null)
    }
  }

  function example() {
    setTrains([{ number: '90001', date: '2026-12-20' }, { number: '90002', date: '2026-12-20' }])
    setFound(null); setChoice(null); setPlan(null); setError(null); setFields([null, null])
    inputs.current[0]?.focus()
  }

  const stop = (reply: Found, seq: number) => reply.run.calls.find(c => c.seq === seq)!
  const label = (reply: Found, seq: number, side: 'arrival' | 'departure') => {
    const c = stop(reply, seq)
    const time = c[side]!.scheduled
    return station(reply, c.station) + ', ' + clockFrom(time, reply.run.calls[0]!.departure!.scheduled)
  }
  const ready = plan && changes(plan).length > 0
  const impossible = plan?.baseline?.changes.some(c => c.band === 'missed') ?? false

  return (
    <main className="setup">
      <div className="intro">
        <h1>Will you make your change?</h1>
        <p>Enter the two trains on your trip. We'll watch the first one, tell you how much time you have to change, and name the next train if you won't make it.</p>
      </div>
      {notice && <p className="note" role="status">{notice}</p>}
      <form onSubmit={find} noValidate aria-busy={busy === 'find'}>
        <div className="trains">
          {([0, 1] as const).map(i => (
            <fieldset key={i} className={fields[i] ? 'bad' : ''}>
              <legend>{names[i]}</legend>
              <div className="pair">
                <label>Train number
                  <input ref={node => { inputs.current[i] = node }} inputMode="numeric" autoComplete="off"
                    placeholder="5 digits" value={trains[i].number} aria-invalid={!!fields[i]} aria-describedby={fields[i] ? 'field-' + i : undefined}
                    onChange={e => edit(i, { number: e.target.value.replace(/\D/g, '').slice(0, 6) })} />
                </label>
                <label>Date it sets off
                  <input type="date" value={trains[i].date} onChange={e => edit(i, { date: e.target.value })} />
                </label>
              </div>
              {fields[i] && <p className="field-error" id={'field-' + i}>{fields[i]}</p>}
            </fieldset>
          ))}
        </div>
        <p className="hint">For a train already running overnight, use the date it left its first station.</p>
        <div className="actions">
          <button className={found ? 'secondary' : 'primary'} disabled={busy === 'find'}>{busy === 'find' ? 'Finding trains' : 'Find these trains'}</button>
          {demo && <button type="button" className="link" onClick={example}>Use the simulated trip</button>}
        </div>
      </form>
      {error && <p className="error" role="alert">{error}</p>}
      {found && choice && (
        <div className="result" ref={result} tabIndex={-1} aria-label="Your trip">
          <div className="stops-form">
            <label>You get on at
              <select value={choice.boardSeq} onChange={e => setChoice({ ...choice, boardSeq: Number(e.target.value) })}>
                {boardable(found[0].run).filter(c => !at || c.seq < at.exitSeq)
                  .map(c => <option key={c.seq} value={c.seq}>{label(found[0], c.seq, 'departure')}</option>)}
              </select>
            </label>
            <label>You change at
              <select value={choice.change} onChange={e => {
                const next = all.find(x => x.station === e.target.value)!
                const from = boardable(found[0].run).filter(c => c.seq < next.exitSeq)
                const to = leavable(found[1].run).filter(c => c.seq > next.boardSeq)
                setChoice({
                  change: next.station,
                  boardSeq: from.some(c => c.seq === choice.boardSeq) ? choice.boardSeq : from[0]!.seq,
                  exitSeq: to.some(c => c.seq === choice.exitSeq) ? choice.exitSeq : to.at(-1)!.seq,
                })
              }}>
                {all.map(x => <option key={x.station} value={x.station}>{label(found[0], x.exitSeq, 'arrival')}</option>)}
              </select>
            </label>
            <label>You get off at
              <select value={choice.exitSeq} onChange={e => setChoice({ ...choice, exitSeq: Number(e.target.value) })}>
                {leavable(found[1].run).filter(c => !at || c.seq > at.boardSeq)
                  .map(c => <option key={c.seq} value={c.seq}>{label(found[1], c.seq, 'arrival')}</option>)}
              </select>
            </label>
          </div>
          {ready
            ? (
              <div className={busy === 'plan' ? 'updating' : ''}>
                <VerdictPanel view={plan} shown={verdict(plan)} profile={profile} asOf={'Checked at ' + clock(plan.now)} />
                <Stepper value={extra} onChange={setExtra} disabled={busy === 'follow'} />
                <div className="actions">
                  <button type="button" className="primary" disabled={busy !== null || impossible} onClick={follow}>
                    {busy === 'follow' ? 'Starting' : 'Follow this trip'}
                  </button>
                  <p className="hint">{impossible ? 'This change can\'t be made, so there is nothing to follow.' : 'We\'ll warn you on this page while it stays open.'}</p>
                </div>
              </div>
            )
            : busy === 'plan' && <p className="note" role="status">Checking your change</p>}
        </div>
      )}
    </main>
  )
}
