import type { Assessment, Call, Journey, Result, Run, Watch } from '../../contracts/index.ts'
import { Icon } from './Verdict.tsx'
import {
  bandLabels, changeCountText, clock, clockFrom, dayOffsetText, duration, formatPaise, formatProbability,
  lateness, number, platformBasisText, reportAgeText, runElapsedMin, signedMinutes, sourceLabel, station,
} from './view.ts'

function StopRow({ call: c, from, role }: { call: Call, from: string, role: 'board' | 'exit' | null }) {
  const arr = c.arrival
  const dep = c.departure
  const showSide = (t: Call['arrival']) => {
    if (!t) return '—'
    const late = lateness(t)
    const offset = dayOffsetText(t.scheduled, from)
    const basis = t.actual ? 'actual' : t.basis === 'scheduled' ? null : 'exp.'
    return (
      <>
        <span className="booked">{clock(t.scheduled)}{offset && <sup className="day-off">{offset}</sup>}</span>
        {basis && (
          <span className={late > 0 ? 'late' : 'punctual'}>
            {basis} {clock(t.effective)} ({signedMinutes(late)})
          </span>
        )}
      </>
    )
  }
  const classes = [
    role ? 'mine' : '',
    c.kind === 'skipped' ? 'skipped' : '',
    c.kind === 'pass' ? 'pass-row' : '',
  ].filter(Boolean).join(' ')
  return (
    <tr className={classes}>
      <th scope="row">
        <span className="stop-code">{c.station}</span>
        {role === 'board' && <span className="mine-note">Board</span>}
        {role === 'exit' && <span className="mine-note">Alight</span>}
        {c.kind === 'pass' && <span className="pass-note">Passes through</span>}
        {c.kind === 'skipped' && <span className="skip-note">Skipped</span>}
        <span className="platform-mini">{platformBasisText(c)}</span>
      </th>
      <td>{showSide(arr)}</td>
      <td>{showSide(dep)}</td>
    </tr>
  )
}

function ChangeCard({
  assessment: a, inbound, outbound, exitSeq, boardSeq, view, profile,
}: {
  assessment: Assessment
  inbound: Run | undefined
  outbound: Run | undefined
  exitSeq: number
  boardSeq: number
  view: Result
  profile: Watch['profile']
}) {
  const meta = bandLabels[a.band]
  const prob = formatProbability(a)
  const exitCall = inbound?.calls.find(c => c.seq === exitSeq)
  const boardCall = outbound?.calls.find(c => c.seq === boardSeq)
  const knownWalk = a.requiredMin - profile.extraMin - profile.reserveMin
  const baseWalk = Math.max(0, knownWalk)
  return (
    <div className={'change-card ' + meta.tone}>
      <div className="change-head">
        <p className="change-place">Change at <b>{station(view, a.station)}</b> <span className="code">{a.station}</span></p>
        <span className={'badge ' + meta.tone}><Icon tone={meta.tone} />{meta.label}</span>
      </div>
      <dl className="change-grid">
        <div><dt>Wait</dt><dd>{duration(a.gapMin)}</dd></div>
        <div><dt>Required</dt><dd>{a.requiredMin} min</dd></div>
        <div><dt>Margin</dt><dd>{a.band === 'unknown' ? 'Unconfirmed' : signedMinutes(a.slackMin)}</dd></div>
        <div><dt>Deadline</dt><dd>{clockFrom(a.deadline, view.now)}</dd></div>
      </dl>
      <p className="hint">
        Walk {baseWalk} min + extra {profile.extraMin} min + reserve {profile.reserveMin} min.
        {' '}Stress range: {a.conservativeMin === null || a.optimisticMin === null
          ? 'open bounds (timing unconfirmed)'
          : signedMinutes(a.conservativeMin) + ' to ' + signedMinutes(a.optimisticMin)}.
      </p>
      <p className="hint">
        Platforms: {exitCall ? platformBasisText(exitCall) : 'Unknown'} → {boardCall ? platformBasisText(boardCall) : 'Unknown'}.
      </p>
      <p className="hint">
        Evidence: {inbound ? number(inbound.id) + ' ' + reportAgeText(inbound, view.now).toLowerCase() : 'inbound missing'};
        {' '}{outbound ? number(outbound.id) + ' ' + reportAgeText(outbound, view.now).toLowerCase() : 'outbound missing'}.
        {' '}Source: {sourceLabel(view.source)}.
      </p>
      <p className="prob-line">
        <b>Catch probability:</b>{' '}
        {prob.text ? (
          <>
            {prob.text}
            {prob.simulated && <span className="sim-pill">Simulated</span>}
            <span className="hint"> {prob.detail}</span>
          </>
        ) : (
          <span>Unavailable — {prob.detail}</span>
        )}
      </p>
      {a.reasons.length > 0 && (
        <details className="reasons-toggle">
          <summary>Why this assessment ({a.reasons.length})</summary>
          <ul className="reasons-list">
            {a.reasons.map((r, i) => <li key={i}>{r}</li>)}
          </ul>
        </details>
      )}
    </div>
  )
}

interface Props {
  journey: Journey
  view: Result
  profile: Watch['profile']
  title?: string
  isAdditionalFare?: boolean
  actionLabel?: string
  onAction?: (() => void) | undefined
  actionDisabled?: boolean
  busy?: boolean
  onClose?: (() => void) | undefined
}

export function RouteDetail({
  journey, view, profile, title = 'Journey details', isAdditionalFare = false,
  actionLabel, onAction, actionDisabled = false, busy = false, onClose,
}: Props) {
  const fare = isAdditionalFare ? formatPaise(journey.additionalPaise) : formatPaise(journey.totalPaise)
  const impossible = journey.changes.some(c => c.band === 'missed')
  const direct = journey.legs.length === 1
  return (
    <article className="detail-card" aria-label={title}>
      <div className="detail-head">
        <div>
          <h2>{title}</h2>
          <p className="detail-times">
            {clockFrom(journey.depart, view.now)} → {clockFrom(journey.arrive, journey.depart)}
            {' '}· {duration(journey.elapsedMin)} · {changeCountText(journey.legs.length)}
          </p>
        </div>
        {onClose && <button type="button" className="secondary" onClick={onClose}>Close</button>}
      </div>
      <div className="detail-meta">
        <span className="meta-chip">{sourceLabel(view.source)}</span>
        <span className="meta-chip">{isAdditionalFare ? 'Additional fare: ' : ''}{fare}</span>
        {direct && <span className="meta-chip">Direct · no catch score</span>}
        <span className="meta-chip">Ticket eligibility unverified</span>
        {journey.deltaMin !== null && (
          <span className="meta-chip">
            {Math.abs(journey.deltaMin) < 1 ? 'Same arrival' : duration(journey.deltaMin) + (journey.deltaMin > 0 ? ' later' : ' earlier')}
          </span>
        )}
      </div>
      {journey.warnings.length > 0 && (
        <ul className="warning-list" aria-label="Journey warnings">
          {journey.warnings.map((w, i) => <li key={i}>{w}</li>)}
        </ul>
      )}
      <ol className="timeline">
        {journey.legs.map((leg, i) => {
          const run = view.runs.find(r => r.id === leg.runId)
          const board = run?.calls.find(c => c.seq === leg.boardSeq)
          const exit = run?.calls.find(c => c.seq === leg.exitSeq)
          const elapsed = run ? runElapsedMin(run, leg.boardSeq, leg.exitSeq) : null
          const originDay = run?.calls[0]?.departure?.scheduled ?? journey.depart
          const segmentCalls = run?.calls.filter(c => c.seq >= leg.boardSeq && c.seq <= leg.exitSeq) ?? []
          const change = journey.changes[i]
          const nextLeg = journey.legs[i + 1]
          return (
            <li key={leg.runId + '-' + leg.boardSeq} className="timeline-item">
              <div className="leg-card">
                <div className="leg-head">
                  <h3>{number(leg.runId)} {run?.name ?? ''}</h3>
                  <span className="hint">{run ? reportAgeText(run, view.now) : 'Missing run data'}</span>
                </div>
                <p className="leg-span">
                  <b>{board ? station(view, board.station) : '?'}</b> ({board?.station ?? '?'})
                  {' '}{board?.departure ? clockFrom(board.departure.effective, view.now) : '—'}
                  {' '}→ <b>{exit ? station(view, exit.station) : '?'}</b> ({exit?.station ?? '?'})
                  {' '}{exit?.arrival ? clockFrom(exit.arrival.effective, journey.depart) : '—'}
                  {elapsed !== null && ' · ' + duration(elapsed)}
                </p>
                {run && (
                  <details className="calls-disclosure">
                    <summary>Show {segmentCalls.length} calls on train {number(leg.runId)}</summary>
                    <div className="table-scroll">
                      <table>
                        <thead><tr><th scope="col">Station</th><th scope="col">Arrives</th><th scope="col">Leaves</th></tr></thead>
                        <tbody>
                          {segmentCalls.map(c => (
                            <StopRow
                              key={c.seq}
                              call={c}
                              from={originDay}
                              role={c.seq === leg.boardSeq ? 'board' : c.seq === leg.exitSeq ? 'exit' : null}
                            />
                          ))}
                        </tbody>
                      </table>
                    </div>
                  </details>
                )}
              </div>
              {change && nextLeg && (
                <ChangeCard
                  assessment={change}
                  inbound={run}
                  outbound={view.runs.find(r => r.id === nextLeg.runId)}
                  exitSeq={leg.exitSeq}
                  boardSeq={nextLeg.boardSeq}
                  view={view}
                  profile={profile}
                />
              )}
            </li>
          )
        })}
      </ol>
      <p className="hint">Verify class, quota, ticket status and boarding point with IRCTC or station staff before travelling or changing trains.</p>
      {onAction && actionLabel && (
        <div className="actions">
          <button type="button" className="primary" disabled={busy || actionDisabled || impossible} onClick={onAction}>
            {busy ? 'Saving' : actionLabel}
          </button>
          {impossible && <p className="hint">This change can't be made, so it cannot be followed.</p>}
        </div>
      )}
    </article>
  )
}
