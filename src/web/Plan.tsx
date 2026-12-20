import { useEffect, useRef, useState, type FormEvent } from 'react'
import { Kind, type Journey, type Result, type Station, type Watch } from '../../contracts/index.ts'
import { explain } from './api.ts'
import { call, commandIds, demo } from './client.ts'
import { RouteCard } from './RouteCard.tsx'
import { RouteDetail } from './RouteDetail.tsx'
import { RunLookup } from './RunLookup.tsx'
import { Setup } from './Setup.tsx'
import { StationPicker } from './StationPicker.tsx'
import { ReserveStepper, Stepper } from './Verdict.tsx'
import {
  clockFrom, optionHighlights, sortMeta, sourceLabel, todayIst, validateSearch,
} from './view.ts'

export type PlanMode = 'search' | 'manual' | 'run'
type StopFilter = 'all' | 'direct' | 'connecting'

interface Props {
  onFollow: (watch: Watch) => void
  hasActiveWatch: boolean
  notice: string | null
  mode: PlanMode
  onMode: (mode: PlanMode) => void
}

const base = { classCode: 'SL', quota: 'GN' }
const defaultPrefs: Watch['preferences'] = {
  enabled: [...Kind.options], minimum: 'warning', email: false, quietStart: 0, quietEnd: 0, criticalBypass: false,
}

export function Plan({ onFollow, hasActiveWatch, notice, mode, onMode }: Props) {
  const [from, setFrom] = useState<Station | null>(null)
  const [to, setTo] = useState<Station | null>(null)
  const [day, setDay] = useState(() => demo ? '2026-12-20' : todayIst())
  const [maxChanges, setMaxChanges] = useState<0 | 1 | 2>(2)
  const [sort, setSort] = useState<'arrival' | 'cost' | 'reliability'>('arrival')
  const [stopFilter, setStopFilter] = useState<StopFilter>('all')
  const [extra, setExtra] = useState(0)
  const [reserve, setReserve] = useState(5)
  const [result, setResult] = useState<Result | null>(null)
  const [selected, setSelected] = useState<number>(0)
  const [busy, setBusy] = useState<'search' | 'follow' | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [fieldErrors, setFieldErrors] = useState<Partial<Record<'from' | 'to' | 'day', string>>>({})
  const [searchedQuery, setSearchedQuery] = useState<{ from: Station, to: Station, day: string } | null>(null)
  const fromRef = useRef<HTMLInputElement | null>(null)
  const toRef = useRef<HTMLInputElement | null>(null)
  const dayRef = useRef<HTMLInputElement | null>(null)
  const resultsRef = useRef<HTMLDivElement | null>(null)
  const detailRef = useRef<HTMLDivElement | null>(null)
  const command = useRef(commandIds())
  const activeRequest = useRef<AbortController | null>(null)

  const profile = { extraMin: extra, reserveMin: reserve }

  async function runSearch(query: { from: Station, to: Station, day: string }, opts?: {
    maxChanges?: 0 | 1 | 2
    sort?: 'arrival' | 'cost' | 'reliability'
    extraMin?: number
    reserveMin?: number
    focusResults?: boolean
  }) {
    activeRequest.current?.abort()
    const control = new AbortController()
    activeRequest.current = control
    setBusy('search'); setError(null)
    try {
      const reply = await call('plan', {
        ...base, mode: 'search', from: query.from.code, to: query.to.code, day: query.day,
        maxChanges: opts?.maxChanges ?? maxChanges,
        sort: opts?.sort ?? sort,
        profile: { extraMin: opts?.extraMin ?? extra, reserveMin: opts?.reserveMin ?? reserve },
      }, control.signal)
      setResult(reply)
      setSearchedQuery(query)
      setSelected(0)
      setStopFilter('all')
      if (opts?.focusResults) requestAnimationFrame(() => resultsRef.current?.focus())
    } catch (reason) {
      if (!control.signal.aborted) {
        setResult(null)
        setError(explain(reason))
      }
    } finally {
      if (!control.signal.aborted) setBusy(null)
    }
  }

  useEffect(() => () => { activeRequest.current?.abort() }, [])

  // Re-run server search when sort, max changes, or walking/reserve buffers change after a search.
  useEffect(() => {
    if (!searchedQuery || mode !== 'search') return
    const timer = setTimeout(() => { void runSearch(searchedQuery) }, 250)
    return () => clearTimeout(timer)
  }, [maxChanges, sort, extra, reserve])

  function clearField(key: 'from' | 'to' | 'day') {
    setFieldErrors(old => {
      const next = { ...old }
      delete next[key]
      return next
    })
  }

  function submit(event: FormEvent) {
    event.preventDefault()
    const errs = validateSearch({ from, to, day })
    setFieldErrors(errs)
    if (errs.from) return fromRef.current?.focus()
    if (errs.to) return toRef.current?.focus()
    if (errs.day) return dayRef.current?.focus()
    void runSearch({ from: from!, to: to!, day }, { focusResults: true })
  }

  function swap() {
    setFrom(to)
    setTo(from)
    setFieldErrors({})
    setResult(null)
    setSearchedQuery(null)
  }

  async function tryDemoSearch() {
    const start: Station = { code: 'KPJ', name: 'Kohrapur Jn', aliases: [] }
    const end: Station = { code: 'MDV', name: 'Madhavnagar', aliases: [] }
    setFrom(start); setTo(end); setDay('2026-12-20'); setFieldErrors({})
    await runSearch({ from: start, to: end, day: '2026-12-20' }, { focusResults: true })
  }

  async function followJourney(journey: Journey) {
    if (busy === 'follow') return
    setBusy('follow'); setError(null)
    const body = { ...base, legs: journey.legs, profile, preferences: defaultPrefs }
    try {
      onFollow(await call('follow', { ...body, commandId: command.current(body) }))
    } catch (reason) {
      setError(explain(reason))
    } finally {
      setBusy(null)
    }
  }

  const allOptions = result?.options ?? []
  const filtered = allOptions.filter(opt => stopFilter === 'all' ? true
    : stopFilter === 'direct' ? opt.legs.length === 1 : opt.legs.length > 1)
  const highlights = optionHighlights(allOptions)
  const meta = sortMeta(allOptions, result?.now ?? new Date().toISOString())
  const directCount = allOptions.filter(o => o.legs.length === 1).length
  const connectingCount = allOptions.length - directCount
  const activeJourney = filtered[selected] ?? filtered[0] ?? null

  return (
    <main className="plan-page">
      <section className="mmt-hero" aria-label="Journey planner">
        <div className="mmt-hero-text">
          <h1>Where are you travelling?</h1>
          <p>Compare direct and connecting trains, check transfer margins, and monitor delays live.</p>
        </div>

        <div className="mmt-search-shell">
          <div className="mmt-tabs" role="group" aria-label="Planning method">
            <button type="button" className={'mmt-tab' + (mode === 'search' ? ' active' : '')}
              aria-pressed={mode === 'search'} onClick={() => onMode('search')}>
              Search by station
            </button>
            <button type="button" className={'mmt-tab' + (mode === 'manual' ? ' active' : '')}
              aria-pressed={mode === 'manual'} onClick={() => onMode('manual')}>
              Enter my trains
            </button>
            <button type="button" className={'mmt-tab' + (mode === 'run' ? ' active' : '')}
              aria-pressed={mode === 'run'} onClick={() => onMode('run')}>
              Look up a train
            </button>
          </div>

          {notice && <p className="note" role="status">{notice}</p>}

          {mode === 'manual' && (
            <div className="mmt-panel">
              <p className="hint mmt-lead">Already booked or on a train? Enter 1 to 3 train numbers and origin dates to check connections and follow live updates.</p>
              <Setup embedded onFollow={onFollow} hasActiveWatch={hasActiveWatch} notice={null} />
            </div>
          )}

          {mode === 'run' && (
            <div className="mmt-panel">
              <RunLookup />
            </div>
          )}

          {mode === 'search' && (
            <form onSubmit={submit} noValidate aria-busy={busy === 'search'} className="mmt-panel">
              <div className="mmt-fields">
                <div className="mmt-field mmt-station-field">
                  <StationPicker
                    id="search-from"
                    label="From"
                    value={from}
                    onChange={s => { setFrom(s); clearField('from') }}
                    error={fieldErrors.from}
                    inputRef={node => { fromRef.current = node }}
                  />
                </div>
                <button type="button" className="secondary mmt-swap" aria-label="Swap starting station and destination" onClick={swap}>
                  ⇄
                </button>
                <div className="mmt-field mmt-station-field">
                  <StationPicker
                    id="search-to"
                    label="To"
                    value={to}
                    onChange={s => { setTo(s); clearField('to') }}
                    error={fieldErrors.to}
                    inputRef={node => { toRef.current = node }}
                  />
                </div>
                <div className="mmt-field">
                  <label htmlFor="search-day">Boarding day (IST)</label>
                  <input
                    id="search-day"
                    ref={dayRef}
                    type="date"
                    value={day}
                    aria-invalid={!!fieldErrors.day}
                    aria-describedby={fieldErrors.day ? 'search-day-err' : undefined}
                    onChange={e => { setDay(e.target.value); clearField('day') }}
                  />
                  {fieldErrors.day && <p className="field-error" id="search-day-err">{fieldErrors.day}</p>}
                </div>
                <div className="mmt-field">
                  <label htmlFor="search-changes">Max changes</label>
                  <select id="search-changes" value={maxChanges} onChange={e => setMaxChanges(Number(e.target.value) as 0 | 1 | 2)}>
                    <option value={0}>Direct only (0 changes)</option>
                    <option value={1}>Up to 1 change</option>
                    <option value={2}>Up to 2 changes</option>
                  </select>
                </div>
              </div>

              <details className="mmt-buffer-toggle">
                <summary>Walking &amp; reserve buffer (extra {extra} min · reserve {reserve} min)</summary>
                <div className="buffer-inline">
                  <Stepper value={extra} onChange={setExtra} disabled={busy === 'follow'} />
                  <ReserveStepper value={reserve} onChange={setReserve} disabled={busy === 'follow'} />
                </div>
              </details>

              <div className="mmt-cta-row">
                <button className="primary mmt-cta" disabled={busy === 'search'}>
                  {busy === 'search' ? 'Finding routes' : 'Find routes'}
                </button>
                {demo && (
                  <button type="button" className="link" onClick={() => void tryDemoSearch()}>
                    Try simulated search (KPJ → MDV)
                  </button>
                )}
              </div>
              {demo && (
                <p className="hint">
                  Simulated stations: SNW (Sonwara), BKR (Belkhera Road), KPJ (Kohrapur Jn), TLN (Tilauni), MDV (Madhavnagar) on 20 Dec 2026.
                  At 10:00 train 90001 has already left SNW, so search KPJ → MDV for departing trains or switch to Enter my trains to follow the 90001 → 90002 incident.
                </p>
              )}
            </form>
          )}
        </div>
      </section>

      {mode === 'search' && error && <p className="error" role="alert">{error}</p>}

      {mode === 'search' && result && (
        <div className="search-results" ref={resultsRef} tabIndex={-1} aria-label="Route results">
          <div className="results-bar">
            <p role="status">
              <b>{allOptions.length}</b> {allOptions.length === 1 ? 'route' : 'routes'} found
              {' · '}{sourceLabel(result.source)} · checked {clockFrom(result.now, result.now)}
              {busy === 'search' && ' · updating'}
            </p>
            {result.truncated && <span className="warn-chip">Partial coverage</span>}
          </div>

          {result.warnings.length > 0 && (
            <ul className="warning-list" aria-label="Search warnings">
              {result.warnings.map((w, i) => <li key={i}>{w}</li>)}
            </ul>
          )}

          {allOptions.length === 0 ? (
            <div className="empty-card">
              <h2>No routes found in this snapshot</h2>
              <p className="hint">Try a different boarding day, allow more changes, or check the coverage warnings above.</p>
              <div className="actions">
                <button type="button" className="secondary" onClick={() => onMode('manual')}>Enter my trains instead</button>
              </div>
            </div>
          ) : (
            <>
              <div className="sort-strip" role="group" aria-label="Sort routes">
                {([
                  ['arrival', 'Earliest arrival', meta.earliest],
                  ['cost', 'Cheapest known', meta.cheapest],
                  ['reliability', 'Most reliable', meta.reliable],
                ] as const).map(([key, title, sub]) => (
                  <button
                    key={key}
                    type="button"
                    className={'sort-pill' + (sort === key ? ' active' : '')}
                    aria-pressed={sort === key}
                    onClick={() => setSort(key)}
                  >
                    <span className="sort-pill-title">{title}</span>
                    <span className="sort-pill-sub">{sub}</span>
                  </button>
                ))}
              </div>

              <div className="filter-row" role="group" aria-label="Filter routes">
                <button type="button" className={'filter-chip' + (stopFilter === 'all' ? ' active' : '')}
                  aria-pressed={stopFilter === 'all'} onClick={() => { setStopFilter('all'); setSelected(0) }}>
                  All ({allOptions.length})
                </button>
                <button type="button" className={'filter-chip' + (stopFilter === 'direct' ? ' active' : '')}
                  aria-pressed={stopFilter === 'direct'} onClick={() => { setStopFilter('direct'); setSelected(0) }}>
                  Direct only ({directCount})
                </button>
                <button type="button" className={'filter-chip' + (stopFilter === 'connecting' ? ' active' : '')}
                  aria-pressed={stopFilter === 'connecting'} onClick={() => { setStopFilter('connecting'); setSelected(0) }}>
                  With changes ({connectingCount})
                </button>
              </div>

              {filtered.length === 0 ? (
                <div className="empty-card">
                  <p>No routes match this filter. Switch back to <b>All</b> to view every returned option.</p>
                </div>
              ) : (
                <div className="mmt-results-layout">
                  <ul className="mmt-list" aria-label="Journey options">
                    {filtered.map((opt, i) => {
                      const originalIndex = allOptions.indexOf(opt)
                      const isFastest = originalIndex === highlights.fastest
                      const isFewest = originalIndex === highlights.fewestChanges &&
                        opt.legs.length < allOptions[highlights.fastest]!.legs.length
                      return (
                        <RouteCard
                          key={originalIndex}
                          journey={opt}
                          view={result}
                          selected={i === selected}
                          isFastest={isFastest}
                          isFewest={isFewest}
                          hasActiveWatch={hasActiveWatch}
                          busy={busy === 'follow'}
                          onSelect={() => {
                            setSelected(i)
                            if (innerWidth < 1024) requestAnimationFrame(() => detailRef.current?.focus())
                          }}
                          onFollow={() => void followJourney(opt)}
                        />
                      )
                    })}
                  </ul>

                  {activeJourney && (
                    <div className="detail-pane" ref={detailRef} tabIndex={-1}>
                      <RouteDetail
                        journey={activeJourney}
                        view={result}
                        profile={profile}
                        title="Itinerary & transfer details"
                        actionLabel={hasActiveWatch ? 'Replace & follow this trip' : 'Follow this trip'}
                        onAction={() => void followJourney(activeJourney)}
                        busy={busy === 'follow'}
                      />
                    </div>
                  )}
                </div>
              )}
            </>
          )}
        </div>
      )}
    </main>
  )
}
