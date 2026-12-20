import { useEffect, useRef, useState, type FormEvent } from 'react'
import { Kind, type Leg, type ReplyFor, type Result, type Watch } from '../../contracts/index.ts'
import { explain, Failure } from './api.ts'
import { call, commandIds, demo } from './client.ts'
import { RouteDetail } from './RouteDetail.tsx'
import {
  bestInterchange, boardable, changes, clock, clockFrom, day, dayText, interchanges, leavable, legField,
  station, todayIst, TRAVEL_CLASSES, TRAVEL_QUOTAS, verdict,
} from './view.ts'
import { ReserveStepper, Stepper, VerdictPanel } from './Verdict.tsx'

type Found = ReplyFor<'run'>
interface Train { number: string, date: string }
interface Selection {
  boardSeq: number
  changes: string[]
  exitSeq: number
}
const idOf = (t: Train) => t.number + '@' + t.date
const names = ['First train', 'Second train', 'Third train', 'Fourth train']

function buildDefaultSelection(runs: Found[]): Selection | null {
  if (runs.length === 1) {
    const first = boardable(runs[0]!.run)[0]
    const last = leavable(runs[0]!.run).filter(c => first && c.seq > first.seq).at(-1)
    return first && last ? { boardSeq: first.seq, changes: [], exitSeq: last.seq } : null
  }
  const picked: string[] = []
  let firstBoard: number | null = null
  let lastExit: number | null = null
  for (let i = 0; i < runs.length - 1; i++) {
    const all = interchanges(runs[i]!.run, runs[i + 1]!.run)
    const best = bestInterchange(all)
    if (!best) return null
    if (i === 0) {
      const from = boardable(runs[0]!.run).find(c => c.seq < best.exitSeq)
      if (!from) return null
      firstBoard = from.seq
    }
    picked.push(best.station)
    if (i === runs.length - 2) {
      const to = leavable(runs[i + 1]!.run).filter(c => c.seq > best.boardSeq).at(-1)
      if (!to) return null
      lastExit = to.seq
    }
  }
  return firstBoard !== null && lastExit !== null ? { boardSeq: firstBoard, changes: picked, exitSeq: lastExit } : null
}

function resolveLegs(runs: Found[], sel: Selection): Leg[] | null {
  if (runs.length === 1) return [{ runId: runs[0]!.run.id, boardSeq: sel.boardSeq, exitSeq: sel.exitSeq }]
  const legs: Leg[] = []
  let prevBoard = sel.boardSeq
  for (let i = 0; i < runs.length - 1; i++) {
    const all = interchanges(runs[i]!.run, runs[i + 1]!.run)
    const at = all.find(x => x.station === sel.changes[i])
    if (!at || at.exitSeq <= prevBoard) return null
    legs.push({ runId: runs[i]!.run.id, boardSeq: prevBoard, exitSeq: at.exitSeq })
    prevBoard = at.boardSeq
  }
  if (sel.exitSeq <= prevBoard) return null
  legs.push({ runId: runs.at(-1)!.run.id, boardSeq: prevBoard, exitSeq: sel.exitSeq })
  return legs
}

export function Setup({ onFollow, notice, embedded = false, hasActiveWatch = false }: {
  onFollow: (watch: Watch) => void
  notice: string | null
  embedded?: boolean
  hasActiveWatch?: boolean
}) {
  const [trains, setTrains] = useState<Train[]>(() => {
    const date = demo ? '2026-12-20' : todayIst()
    return [{ number: '', date }, { number: '', date }]
  })
  const [classCode, setClassCode] = useState('SL')
  const [quota, setQuota] = useState('GN')
  const [found, setFound] = useState<Found[] | null>(null)
  const [selection, setSelection] = useState<Selection | null>(null)
  const [extra, setExtra] = useState(0)
  const [reserve, setReserve] = useState(5)
  const [plan, setPlan] = useState<Result | null>(null)
  const [busy, setBusy] = useState<'find' | 'plan' | 'follow' | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [fields, setFields] = useState<(string | null)[]>([null, null])
  const inputs = useRef<(HTMLInputElement | null)[]>([])
  const command = useRef(commandIds())
  const result = useRef<HTMLDivElement>(null)

  const legs = found && selection ? resolveLegs(found, selection) : null
  const profile = { extraMin: extra, reserveMin: reserve }
  const request = legs ? JSON.stringify({ classCode, quota, legs, profile }) : null

  const missing = (t: Train) => 'No train ' + t.number + ' found starting on ' + dayText(t.date) + '. Check the number and date.'
  function fail(reason: unknown) {
    const where = reason instanceof Failure ? legField(reason.field) : null
    if (where && where.leg < trains.length && reason instanceof Failure) {
      const t = trains[where.leg]!
      setFields(trains.map((_, idx) => idx === where.leg ? missing(t) : null))
      if (reason.code !== 'MISSING') setError(explain(reason))
    } else setError(explain(reason))
  }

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

  function resetComputed() {
    setFound(null); setSelection(null); setPlan(null); setError(null)
  }

  function edit(i: number, change: Partial<Train>) {
    setTrains(old => old.map((t, idx) => idx === i ? { ...t, ...change } : t))
    resetComputed()
    setFields(trains.map(() => null))
  }

  function addTrain() {
    if (trains.length >= 4) return
    const prevRun = found?.at(-1)?.run
    const lastArrival = prevRun?.calls.at(-1)?.arrival?.scheduled
    const date = lastArrival ? day(lastArrival) : trains.at(-1)?.date ?? todayIst()
    setTrains(old => [...old, { number: '', date }])
    setFields(old => [...old, null])
    resetComputed()
  }

  function removeTrain() {
    if (trains.length <= 1) return
    setTrains(old => old.slice(0, -1))
    setFields(old => old.slice(0, -1))
    resetComputed()
  }

  async function find(event: FormEvent) {
    event.preventDefault()
    if (busy === 'find') return
    const seenIds = new Set<string>()
    const bad = trains.map((t, idx): string | null => {
      if (!/^\d{4,6}$/.test(t.number)) return 'Enter the 4 to 6 digit train number.'
      if (!t.date) return 'Choose a date.'
      const id = idOf(t)
      if (seenIds.has(id)) return idx === 1 ? 'Enter a different train from the first.' : 'Enter a different train from the earlier legs.'
      seenIds.add(id)
      return null
    })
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
    const runs = replies.map(r => (r as PromiseFulfilledResult<Found>).value)
    const start = buildDefaultSelection(runs)
    if (!start) return setError('These trains never stop at the same station in the right order. Check which one you board first.')
    setFound(runs); setSelection(start)
    requestAnimationFrame(() => result.current?.focus())
  }

  async function follow() {
    if (!legs || busy) return
    setBusy('follow'); setError(null)
    const body = {
      classCode, quota, legs, profile, preferences: {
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
    resetComputed(); setFields([null, null])
    inputs.current[0]?.focus()
  }

  const stop = (reply: Found, seq: number) => reply.run.calls.find(c => c.seq === seq)!
  const label = (reply: Found, seq: number, side: 'arrival' | 'departure') => {
    const c = stop(reply, seq)
    const time = c[side]!.scheduled
    return station(reply, c.station) + ' (' + c.station + '), ' + clockFrom(time, reply.run.calls[0]!.departure!.scheduled)
  }
  const hasBaseline = !!plan?.baseline
  const hasChanges = !!plan && changes(plan).length > 0
  const impossible = plan?.baseline?.changes.some(c => c.band === 'missed') ?? false

  const body = (
    <>
      {!embedded && (
        <div className="intro">
          <h1>Will you make your change?</h1>
          <p>Enter one to four trains on your trip. We'll check every connection and watch for delays and backup options.</p>
        </div>
      )}
      {notice && <p className="note" role="status">{notice}</p>}
      <form onSubmit={find} noValidate aria-busy={busy === 'find'}>
        <div className="trains">
          {trains.map((t, i) => (
            <fieldset key={i} className={fields[i] ? 'bad' : ''}>
              <legend>{names[i] ?? 'Train ' + (i + 1)}</legend>
              <div className="pair">
                <label>Train number
                  <input ref={node => { inputs.current[i] = node }} inputMode="numeric" autoComplete="off"
                    placeholder="5 digits" value={t.number} aria-invalid={!!fields[i]} aria-describedby={fields[i] ? 'field-' + i : undefined}
                    onChange={e => edit(i, { number: e.target.value.replace(/\D/g, '').slice(0, 6) })} />
                </label>
                <label>Date it sets off
                  <input type="date" value={t.date} onChange={e => edit(i, { date: e.target.value })} />
                </label>
              </div>
              {fields[i] && <p className="field-error" id={'field-' + i}>{fields[i]}</p>}
            </fieldset>
          ))}
        </div>
        <div className="manual-prefs">
          <label>Travel class
            <select value={classCode} onChange={e => { setClassCode(e.target.value); setPlan(null) }}>
              {TRAVEL_CLASSES.map(c => <option key={c.code} value={c.code}>{c.label}</option>)}
            </select>
          </label>
          <label>Quota
            <select value={quota} onChange={e => { setQuota(e.target.value); setPlan(null) }}>
              {TRAVEL_QUOTAS.map(q => <option key={q.code} value={q.code}>{q.label}</option>)}
            </select>
          </label>
        </div>
        <p className="hint">For a train already running overnight, use the date it left its originating station (often yesterday for a post-midnight boarding).</p>
        <div className="actions">
          <button className={found ? 'secondary' : 'primary'} disabled={busy === 'find'}>{busy === 'find' ? 'Finding trains' : 'Find these trains'}</button>
          {trains.length < 4 && (
            <button type="button" className="secondary" onClick={addTrain}>
              {trains.length === 2 ? 'Add a third train' : trains.length === 3 ? 'Add a fourth train' : 'Add another train'}
            </button>
          )}
          {trains.length > 1 && <button type="button" className="secondary" onClick={removeTrain}>Remove last train</button>}
          {demo && <button type="button" className="link" onClick={example}>Use the simulated trip</button>}
        </div>
      </form>
      {error && <p className="error" role="alert">{error}</p>}
      {found && selection && (
        <div className="result" ref={result} tabIndex={-1} aria-label="Your trip">
          <div className="stops-form">
            <label>You get on at
              <select value={selection.boardSeq} onChange={e => setSelection({ ...selection, boardSeq: Number(e.target.value) })}>
                {boardable(found[0]!.run)
                  .filter(c => {
                    if (found.length === 1) return c.seq < selection.exitSeq
                    const at = interchanges(found[0]!.run, found[1]!.run).find(x => x.station === selection.changes[0])
                    return !at || c.seq < at.exitSeq
                  })
                  .map(c => <option key={c.seq} value={c.seq}>{label(found[0]!, c.seq, 'departure')}</option>)}
              </select>
            </label>
            {selection.changes.map((chg, i) => {
              const all = interchanges(found[i]!.run, found[i + 1]!.run)
              return (
                <label key={i}>{selection.changes.length === 1 ? 'You change at' : 'Change ' + (i + 1) + ' at'}
                  <select value={chg} onChange={e => {
                    const nextCode = e.target.value
                    const nextChange = all.find(x => x.station === nextCode)!
                    const updated = [...selection.changes]
                    updated[i] = nextCode
                    let nextBoard = selection.boardSeq
                    let nextExit = selection.exitSeq
                    if (i === 0) {
                      const from = boardable(found[0]!.run).filter(c => c.seq < nextChange.exitSeq)
                      if (!from.some(c => c.seq === nextBoard)) nextBoard = from[0]!.seq
                    }
                    if (i === selection.changes.length - 1) {
                      const to = leavable(found.at(-1)!.run).filter(c => c.seq > nextChange.boardSeq)
                      if (!to.some(c => c.seq === nextExit)) nextExit = to.at(-1)!.seq
                    }
                    setSelection({ boardSeq: nextBoard, changes: updated, exitSeq: nextExit })
                  }}>
                    {all.map(x => <option key={x.station} value={x.station}>{label(found[i]!, x.exitSeq, 'arrival')}</option>)}
                  </select>
                </label>
              )
            })}
            <label>You get off at
              <select value={selection.exitSeq} onChange={e => setSelection({ ...selection, exitSeq: Number(e.target.value) })}>
                {leavable(found.at(-1)!.run)
                  .filter(c => {
                    if (found.length === 1) return c.seq > selection.boardSeq
                    const at = interchanges(found.at(-2)!.run, found.at(-1)!.run).find(x => x.station === selection.changes.at(-1))
                    return !at || c.seq > at.boardSeq
                  })
                  .map(c => <option key={c.seq} value={c.seq}>{label(found.at(-1)!, c.seq, 'arrival')}</option>)}
              </select>
            </label>
          </div>
          {hasBaseline && plan?.baseline ? (
            <div className={busy === 'plan' ? 'updating' : ''}>
              {hasChanges ? (
                <VerdictPanel view={plan} shown={verdict(plan)} profile={profile} asOf={'Checked at ' + clock(plan.now)} />
              ) : (
                <section className="verdict safe" aria-label="Direct journey">
                  <div className="verdict-text">
                    <h1>No changes on this trip</h1>
                    <p className="detail">Direct train {found[0]!.run.name}. No transfer catch score applies.</p>
                  </div>
                </section>
              )}
              {hasChanges && (
                <div className="buffer-box">
                  <Stepper value={extra} onChange={setExtra} disabled={busy === 'follow'} />
                  <ReserveStepper value={reserve} onChange={setReserve} disabled={busy === 'follow'} />
                </div>
              )}
              <RouteDetail journey={plan.baseline} view={plan} profile={profile} classCode={classCode} quota={quota} title="Journey breakdown" />
              <div className="actions">
                <button type="button" className="primary" disabled={busy !== null || impossible} onClick={follow}>
                  {busy === 'follow' ? 'Starting' : hasActiveWatch ? 'Replace & follow this trip' : 'Follow this trip'}
                </button>
                <p className="hint">{impossible ? 'This change can\'t be made, so there is nothing to follow.' : 'We\'ll warn you on this page while it stays open.'}</p>
              </div>
            </div>
          ) : busy === 'plan' && <p className="note" role="status">Checking your change</p>}
        </div>
      )}
    </>
  )

  return embedded ? <div className="setup">{body}</div> : <main className="setup">{body}</main>
}
