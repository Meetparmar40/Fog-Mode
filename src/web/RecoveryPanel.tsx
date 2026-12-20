import { useState, type FormEvent } from 'react'
import type { Journey, Result, Watch } from '../../contracts/index.ts'
import { explain } from './api.ts'
import { call } from './client.ts'
import { RouteDetail } from './RouteDetail.tsx'
import { Icon } from './Verdict.tsx'
import {
  bandLabels, changeCountText, clockFrom, duration, formatPaise, istDateTimeParts, journeyChain,
  number, parseIstDateTime, station, uniqueStations,
} from './view.ts'

interface Props {
  watch: Watch
  offline: boolean
  onReplace: (journey: Journey) => Promise<void>
  replaceBusy: boolean
  onClose: () => void
}

export function RecoveryPanel({ watch, offline, onReplace, replaceBusy, onClose }: Props) {
  const [mode, setMode] = useState<'station' | 'aboard'>('station')
  const stations = uniqueStations(watch.view)
  const firstChange = watch.view.baseline?.changes[0]?.station
  const [at, setAt] = useState(() => firstChange ?? stations[0]?.code ?? '')
  const initialReady = istDateTimeParts(watch.view.now)
  const [readyDate, setReadyDate] = useState(initialReady.date)
  const [readyTime, setReadyTime] = useState(initialReady.time)
  const [currentLeg, setCurrentLeg] = useState(0)
  const [lastPassedSeq, setLastPassedSeq] = useState(() => watch.legs[0]?.boardSeq ?? 1)
  const [sort, setSort] = useState<'arrival' | 'cost' | 'reliability'>('arrival')
  const [result, setResult] = useState<Result | null>(null)
  const [selected, setSelected] = useState(0)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const activeLeg = watch.legs[currentLeg] ?? watch.legs[0]!
  const activeRun = watch.view.runs.find(r => r.id === activeLeg.runId)
  const selectableCalls = activeRun?.calls.filter(c => c.kind !== 'pass') ?? []

  async function search(event: FormEvent) {
    event.preventDefault()
    if (busy || offline) return
    setError(null); setResult(null); setBusy(true)
    try {
      const common = {
        legs: watch.legs, retained: [], profile: watch.profile,
        classCode: watch.classCode, quota: watch.quota, sort,
      }
      if (mode === 'station') {
        const readyAt = parseIstDateTime(readyDate, readyTime)
        if (!at) { setError('Choose the station where you are.'); setBusy(false); return }
        if (!readyAt) { setError('Enter a valid date and time in IST.'); setBusy(false); return }
        if (Date.parse(readyAt) < Date.parse(watch.view.now)) {
          setError('Ready time must be at or after ' + clockFrom(watch.view.now, watch.view.now) + ' IST.')
          setBusy(false)
          return
        }
        setResult(await call('plan', { ...common, mode: 'station', at, readyAt }))
      } else {
        setResult(await call('plan', { ...common, mode: 'aboard', currentLeg, lastPassedSeq }))
      }
      setSelected(0)
    } catch (reason) {
      setError(explain(reason))
    } finally {
      setBusy(false)
    }
  }

  const baseline = watch.view.baseline
  const options = result?.options ?? []
  const chosen = options[selected] ?? options[0] ?? null

  return (
    <section className="recovery-panel" aria-label="Compare alternatives">
      <div className="detail-head">
        <div>
          <h2>Compare alternatives</h2>
          <p className="hint">Your current trip stays pinned until you choose and confirm a replacement.</p>
        </div>
        <button type="button" className="secondary" onClick={onClose}>Close</button>
      </div>

      {baseline && (
        <div className="pinned-baseline">
          <p className="label">Current plan (kept until replaced)</p>
          <p>
            {clockFrom(baseline.depart, watch.view.now)} → {clockFrom(baseline.arrive, baseline.depart)}
            {' · '}{changeCountText(baseline.legs.length)}
            {' · '}{watch.legs.map(l => number(l.runId)).join(' → ')}
          </p>
        </div>
      )}

      <div className="mode-switch" role="group" aria-label="Recovery position">
        <button type="button" className={mode === 'station' ? 'mode-btn active' : 'mode-btn'}
          aria-pressed={mode === 'station'} onClick={() => { setMode('station'); setResult(null); setError(null) }}>
          I am at a station
        </button>
        <button type="button" className={mode === 'aboard' ? 'mode-btn active' : 'mode-btn'}
          aria-pressed={mode === 'aboard'} onClick={() => { setMode('aboard'); setResult(null); setError(null) }}>
          I am on board
        </button>
      </div>

      <form onSubmit={search} noValidate className="search-card">
        {mode === 'station' ? (
          <div className="search-filters">
            <div>
              <label htmlFor="rec-at">Station</label>
              <select id="rec-at" value={at} onChange={e => setAt(e.target.value)}>
                {stations.map(s => <option key={s.code} value={s.code}>{s.code} · {s.name}</option>)}
              </select>
            </div>
            <div>
              <label htmlFor="rec-date">Ready date (IST)</label>
              <input id="rec-date" type="date" value={readyDate} onChange={e => setReadyDate(e.target.value)} />
            </div>
            <div>
              <label htmlFor="rec-time">Ready time (IST)</label>
              <input id="rec-time" type="time" value={readyTime} onChange={e => setReadyTime(e.target.value)} />
            </div>
          </div>
        ) : (
          <div className="search-filters">
            <div>
              <label htmlFor="rec-leg">Current train</label>
              <select id="rec-leg" value={currentLeg} onChange={e => {
                const idx = Number(e.target.value)
                setCurrentLeg(idx)
                setLastPassedSeq(watch.legs[idx]?.boardSeq ?? 1)
              }}>
                {watch.legs.map((l, i) => <option key={l.runId} value={i}>Leg {i + 1}: train {number(l.runId)}</option>)}
              </select>
            </div>
            <div>
              <label htmlFor="rec-seq">Last passed stop</label>
              <select id="rec-seq" value={lastPassedSeq} onChange={e => setLastPassedSeq(Number(e.target.value))}>
                {selectableCalls.map(c => <option key={c.seq} value={c.seq}>{c.station} · {station(watch.view, c.station)}</option>)}
              </select>
            </div>
          </div>
        )}
        <div className="search-filters">
          <div>
            <label htmlFor="rec-sort">Sort alternatives</label>
            <select id="rec-sort" value={sort} onChange={e => setSort(e.target.value as 'arrival' | 'cost' | 'reliability')}>
              <option value="arrival">Earliest arrival</option>
              <option value="cost">Lowest additional fare</option>
              <option value="reliability">Most reliable</option>
            </select>
          </div>
        </div>
        <div className="actions">
          <button className="primary" disabled={busy || offline}>{busy ? 'Checking options' : 'Find alternatives'}</button>
        </div>
      </form>

      {error && <p className="error" role="alert">{error}</p>}

      {result && (
        <div className="recovery-results">
          {result.warnings.length > 0 && (
            <ul className="warning-list">{result.warnings.map((w, i) => <li key={i}>{w}</li>)}</ul>
          )}
          {options.length === 0 ? (
            <p className="hint">No replacement options returned for this position. Check the warnings above and ask station staff.</p>
          ) : (
            <div className="split-view">
              <ul className="option-list" aria-label="Alternative options">
                {options.map((opt, i) => {
                  const band = opt.worst ? bandLabels[opt.worst] : null
                  return (
                    <li key={i} className={'option-card' + (i === selected ? ' selected' : '')}>
                      <div className="option-top">
                        <p className="option-times">{clockFrom(opt.depart, result.now)} → {clockFrom(opt.arrive, opt.depart)}</p>
                        <span className="option-dur">{duration(opt.remainingMin)} left</span>
                      </div>
                      <p className="option-chain">{journeyChain(opt, result)}</p>
                      <div className="option-badges">
                        {opt.deltaMin !== null && (
                          <span className="meta-chip">
                            {Math.abs(opt.deltaMin) < 1 ? 'Same arrival' : duration(opt.deltaMin) + (opt.deltaMin > 0 ? ' later' : ' sooner')}
                          </span>
                        )}
                        <span className="meta-chip">{formatPaise(opt.additionalPaise)}</span>
                        {band ? <span className={'badge ' + band.tone}><Icon tone={band.tone} />{band.label}</span>
                          : <span className="meta-chip">Direct</span>}
                        <span className="meta-chip">Check new ticket</span>
                      </div>
                      <div className="actions option-actions">
                        <button type="button" className="secondary" onClick={() => setSelected(i)}>Details</button>
                        <button type="button" className="primary" disabled={replaceBusy || offline} onClick={() => void onReplace(opt)}>
                          Replace &amp; follow
                        </button>
                      </div>
                    </li>
                  )
                })}
              </ul>
              {chosen && (
                <RouteDetail
                  journey={chosen}
                  view={result}
                  profile={watch.profile}
                  classCode={watch.classCode}
                  quota={watch.quota}
                  title="Selected alternative"
                  isAdditionalFare
                  actionLabel="Replace & follow this option"
                  onAction={() => void onReplace(chosen)}
                  actionDisabled={offline}
                  busy={replaceBusy}
                />
              )}
            </div>
          )}
        </div>
      )}
    </section>
  )
}
