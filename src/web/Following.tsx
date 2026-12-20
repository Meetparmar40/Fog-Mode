import { useEffect, useRef, useState } from 'react'
import type { Journey, Leg, Result, Watch } from '../../contracts/index.ts'
import { explain, Failure } from './api.ts'
import { call, commandIds } from './client.ts'
import { RecoveryPanel } from './RecoveryPanel.tsx'
import { RouteDetail } from './RouteDetail.tsx'
import {
  arrivalChange, bandLabels, changes as allChanges, clock, clockFrom, facts, focus, formatProbability, message,
  number, pendingReview, signedMinutes, standing, station, timetableOnly, unseen, verdict, worstFirst,
} from './view.ts'
import { Icon, ReserveStepper, Stepper, VerdictPanel } from './Verdict.tsx'
import { Settings } from './Settings.tsx'
import { Stops } from './Stops.tsx'

interface Props {
  watch: Watch
  offline: boolean
  silentMin: number
  seen: string | null
  historicalNoticeId?: string | null
  onClearHistorical?: () => void
  onSeen: (id: string) => void
  onWatch: (watch: Watch) => void
  onReplace: (journey: Journey) => Promise<void>
  replaceBusy: boolean
  reload: () => Promise<void>
  onLeave: () => void
}
const severity = { critical: 'Critical', warning: 'Warning', info: 'Update' }

export function Following({
  watch, offline, silentMin, seen, historicalNoticeId, onClearHistorical,
  onSeen, onWatch, onReplace, replaceBusy, reload, onLeave,
}: Props) {
  const [extra, setExtra] = useState(watch.profile.extraMin)
  const [reserve, setReserve] = useState(watch.profile.reserveMin)
  const [preview, setPreview] = useState<Result | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [stops, setStops] = useState<Leg | null>(null)
  const [stopping, setStopping] = useState(false)
  const [showRecovery, setShowRecovery] = useState(false)
  const command = useRef(commandIds())
  const keep = useRef<HTMLButtonElement>(null)
  const savedExtra = watch.profile.extraMin
  const savedReserve = watch.profile.reserveMin
  const active = watch.state === 'active'
  const changed = extra !== savedExtra || reserve !== savedReserve

  useEffect(() => { setExtra(savedExtra); setReserve(savedReserve) }, [savedExtra, savedReserve])
  useEffect(() => { if (stopping) keep.current?.focus() }, [stopping])
  const draft = changed && active && !offline ? JSON.stringify({
    legs: watch.legs, classCode: watch.classCode, quota: watch.quota,
    profile: { extraMin: extra, reserveMin: reserve }, mode: 'manual', sort: 'arrival',
  }) : null
  useEffect(() => {
    setPreview(null)
    if (!draft) return
    const control = new AbortController()
    // Wait for the last press, because a live preview can cost railway lookups.
    const timer = setTimeout(() => {
      call('plan', JSON.parse(draft), control.signal).then(reply => { setPreview(reply); setError(null) })
        .catch((reason: unknown) => { if (!control.signal.aborted) setError(explain(reason)) })
    }, 400)
    return () => { clearTimeout(timer); control.abort() }
  }, [draft, watch.view.now])

  async function edit(change: { action: 'stop' } | { action: 'update', preferences: Watch['preferences'], profile: Watch['profile'] }) {
    if (busy) return
    setBusy(true); setError(null)
    const body = { id: watch.id, revision: watch.revision, ...change }
    try {
      onWatch(await call('edit', { ...body, commandId: command.current(body) }))
      setStopping(false)
    } catch (reason) {
      setError(explain(reason))
      if (reason instanceof Failure && reason.code === 'CONFLICT') await reload()
    } finally { setBusy(false) }
  }

  const view = preview ?? watch.view
  const pending = !preview && pendingReview(watch.view)
  const shown = verdict(view, { inbox: watch.inbox, state: watch.state, silentMin })
  const alerts = active ? unseen(watch.inbox, seen, watch.view.runs) : []
  const top = alerts[0]
  const next = active ? view.next : null
  const changeList = allChanges(view)
  const change = focus(view)
  const prob = change ? formatProbability(change.assessment) : null
  const roomy = !!change && timetableOnly(change) && !shown.foggy && change.assessment.slackMin >= 15
  const calm = (shown.tone === 'safe' || roomy) && (!change || standing(watch.inbox, change.subject)?.kind !== 'risk')
  const destination = view.baseline?.legs.at(-1)
  const lastStation = destination && view.runs.find(r => r.id === destination.runId)?.calls.find(c => c.seq === destination.exitSeq)?.station
  const historical = historicalNoticeId ? watch.inbox.find(n => n.id === historicalNoticeId) ?? null : null

  useEffect(() => {
    document.title = shown.headline + ' | Fog Mode'
    return () => { document.title = 'Fog Mode' }
  }, [shown.headline])

  const backup = next && (
    <div className="backup">
      <p className="backup-train"><b>{number(next.legs[0]!.runId)}</b> {view.runs.find(r => r.id === next.legs[0]!.runId)?.name}</p>
      <p className="times">{clockFrom(next.depart, view.now)} <span>to</span> {clockFrom(next.arrive, next.depart)}</p>
      <p>{arrivalChange(next, view.baseline)}{next.legs.length > 1 && ', with ' + (next.legs.length - 1) + ' more change'}</p>
      <p className="hint">{next.totalPaise === null ? 'Fare not known.' : 'Fare ₹' + next.totalPaise / 100 + '.'} Ask staff whether your ticket covers this train before you board.</p>
    </div>
  )

  const saveLabel = extra !== savedExtra && reserve === savedReserve
    ? 'Save ' + extra + ' extra min'
    : 'Save walking & reserve'

  return (
    <main className="following">
      {top && (
        <div className={'banner ' + top.severity} role={top.severity === 'critical' ? 'alert' : 'status'}>
          <p><b>{clock(top.generatedAt)}</b> {message(top, watch.view).title}{alerts.length > 1 && <span className="more">{alerts.length - 1 === 1 ? '1 more alert' : alerts.length - 1 + ' more alerts'} below</span>}</p>
          <button type="button" onClick={() => onSeen(watch.inbox[0]!.id)}>Got it</button>
        </div>
      )}
      {historical && (
        <div className="note historical-note" role="status">
          <p>Opened from alert at <b>{clock(historical.generatedAt)}</b>: {message(historical, watch.view).title}. Showing latest trip state below.</p>
          {onClearHistorical && <button type="button" className="secondary" onClick={onClearHistorical}>Dismiss</button>}
        </div>
      )}
      {offline && <p className="note offline" role="status">Can't reach Fog Mode. This is what we knew at {clock(watch.view.now)}. We'll keep trying.</p>}
      <div className="columns">
        <div>
          <VerdictPanel view={view} shown={shown} profile={pending ? null : { extraMin: preview ? extra : savedExtra, reserveMin: preview ? reserve : savedReserve }}
            asOf={'Checked at ' + clock(view.now)} preview={preview ? 'Trying ' + extra + ' extra min, ' + reserve + ' min reserve' : null} />
          {active && change && !calm && (
            <section className="next open">
              <h2>{next ? 'Next train you could take' : 'No backup found'}</h2>
              {backup || <p>We can't see another train{lastStation ? ' to ' + station(view, lastStation) : ''}. Ask at the enquiry counter at {change.place}.</p>}
            </section>
          )}
          {active && change && change.assessment.band !== 'missed' && (
            <div className="pace">
              <Stepper value={extra} onChange={setExtra} disabled={busy || offline} />
              <ReserveStepper value={reserve} onChange={setReserve} disabled={busy || offline} />
              {changed && (
                <div className="actions">
                  <button type="button" className="primary" disabled={busy || offline}
                    onClick={() => edit({ action: 'update', preferences: watch.preferences, profile: { extraMin: extra, reserveMin: reserve } })}>
                    {busy ? 'Saving' : saveLabel}
                  </button>
                  <button type="button" className="secondary" disabled={busy} onClick={() => { setExtra(savedExtra); setReserve(savedReserve) }}>Cancel</button>
                </div>
              )}
              {pending && <p className="note" role="status">Saved. Your {savedExtra} extra min counts from the next check.</p>}
            </div>
          )}
          {prob && (
            <p className="hint prob-inline">
              <b>Catch probability:</b>{' '}
              {prob.text ? prob.text + (prob.simulated ? ' (simulated)' : '') : 'Unavailable — ' + prob.detail}
            </p>
          )}
          {active && (
            <div className="actions">
              <button type="button" className="secondary" disabled={offline} onClick={() => setShowRecovery(s => !s)}>
                {showRecovery ? 'Hide alternatives' : 'Compare alternatives'}
              </button>
            </div>
          )}
          {showRecovery && active && (
            <RecoveryPanel
              watch={watch}
              offline={offline}
              onReplace={onReplace}
              replaceBusy={replaceBusy}
              onClose={() => setShowRecovery(false)}
            />
          )}
          {error && <p className="error" role="alert">{error}</p>}
          {active && change && calm && next && (
            <details className="next"><summary>If things change: train {number(next.legs[0]!.runId)} at {clockFrom(next.depart, view.now)}</summary>{backup}</details>
          )}
          {changeList.length > 1 && (
            <section className="switches-summary" aria-label="All connections on this trip">
              <h2>All connections ({changeList.length})</h2>
              <ul className="switches-list">
                {changeList.map((c, i) => {
                  const meta = bandLabels[c.assessment.band]
                  return (
                    <li key={c.subject} className="switch-summary-row">
                      <span>
                        <b>Switch {i + 1}:</b> {c.place} ({number(c.inbound.id)} → {number(c.outbound.id)})
                      </span>
                      <span className={'badge ' + meta.tone}>
                        <Icon tone={meta.tone} />
                        {meta.label}
                        {c.assessment.band !== 'unknown' && ' · ' + signedMinutes(c.assessment.slackMin)}
                      </span>
                    </li>
                  )
                })}
              </ul>
            </section>
          )}
          {view.baseline && (
            <details className="journey-disclosure">
              <summary>Full journey &amp; change breakdown ({watch.classCode} · {watch.quota})</summary>
              <RouteDetail journey={view.baseline} view={view} profile={watch.profile} classCode={watch.classCode} quota={watch.quota} title="Followed journey" />
            </details>
          )}
        </div>
        <div>
          <section>
            <h2>What we know</h2>
            <ul className="facts">
              {facts(watch.view).map((f, i) => (
                <li key={f.id}>
                  <div>
                    <h3>{f.title}</h3>
                    <p className={f.quiet ? 'report quiet' : 'report'}>{f.report}</p>
                    {f.notes.map(n => <p key={n}>{n}</p>)}
                  </div>
                  <button type="button" className="link" aria-label={'Stops for train ' + number(f.id)} onClick={() => setStops(watch.legs[i]!)}>Stops</button>
                </li>
              ))}
            </ul>
          </section>
          <section>
            <h2>Alerts</h2>
            {!watch.inbox.length && <p className="empty">{active ? 'Nothing yet. We\'ll warn you here if your change gets tight.' : 'No alerts were sent for this trip.'}</p>}
            <ol className="inbox">
              {worstFirst(watch.inbox).map(n => {
                const m = message(n, watch.view)
                return (
                  <li key={n.id} className={n.severity}>
                    <time dateTime={n.generatedAt}>{clock(n.generatedAt)}</time>
                    <div>
                      <p className="alert-title">{m.title}</p>
                      <p><span className="sev">{severity[n.severity]}</span>{m.backup && ' Backup then: ' + number(m.backup.legs[0]!.runId) + ' at ' + clock(m.backup.depart) + '.'}{m.advice && ' ' + m.advice}</p>
                    </div>
                  </li>
                )
              })}
            </ol>
          </section>
          {active && <Settings key={JSON.stringify(watch.preferences)} preferences={watch.preferences} busy={busy || offline}
            onSave={preferences => edit({ action: 'update', preferences, profile: watch.profile })} />}
          <div className="end">
            {active && !stopping && <button type="button" className="secondary" disabled={offline} onClick={() => setStopping(true)}>Stop following</button>}
            {active && stopping && (
              <div className="confirm" role="group" aria-label="Stop following this trip?">
                <p>Stop following this trip? You won't get any more alerts.</p>
                <button type="button" className="danger" disabled={busy || offline} onClick={() => edit({ action: 'stop' })}>Stop following</button>
                <button type="button" className="secondary" ref={keep} onClick={() => setStopping(false)}>Keep following</button>
              </div>
            )}
            {!active && <button type="button" className="primary" onClick={onLeave}>Enter another trip</button>}
          </div>
        </div>
      </div>
      {stops && <Stops leg={stops} onClose={() => setStops(null)} />}
    </main>
  )
}
