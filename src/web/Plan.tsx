import { useEffect, useRef, useState, type FormEvent } from 'react'
import { Kind, type Journey, type PlanInput, type Result, type Station, type Watch } from '../../contracts/index.ts'
import { explain, Failure } from './api.ts'
import { call, commandIds, demo } from './client.ts'
import { RouteCard } from './RouteCard.tsx'
import { RouteDetail } from './RouteDetail.tsx'
import { RunLookup } from './RunLookup.tsx'
import { Setup } from './Setup.tsx'
import { StationPicker } from './StationPicker.tsx'
import { ReserveStepper, Stepper } from './Verdict.tsx'
import {
  clockFrom, legSignature, mergeResults, optionHighlights, sortJourneys, sortMeta, sourceLabel,
  todayIst, TRAVEL_CLASSES, TRAVEL_QUOTAS, validateSearch, type LocalSort, type MaxChanges,
} from './view.ts'

export type PlanMode = 'search' | 'manual' | 'run'
type SwitchFilter = 'all' | MaxChanges
type SearchRequest = Extract<PlanInput, { mode: 'search' }>

interface Props {
  onFollow: (watch: Watch) => void
  hasActiveWatch: boolean
  notice: string | null
  mode: PlanMode
  onMode: (mode: PlanMode) => void
}

const defaultPrefs: Watch['preferences'] = {
  enabled: [...Kind.options], minimum: 'warning', email: false, quietStart: 0, quietEnd: 0, criticalBypass: false,
}

export function Plan({ onFollow, hasActiveWatch, notice, mode, onMode }: Props) {
  const [from, setFrom] = useState<Station | null>(null)
  const [to, setTo] = useState<Station | null>(null)
  const [day, setDay] = useState(() => demo ? '2026-12-20' : todayIst())
  const [maxChanges, setMaxChanges] = useState<MaxChanges>(1)
  const [classCode, setClassCode] = useState('SL')
  const [quota, setQuota] = useState('GN')
  const [serverSort, setServerSort] = useState<'arrival' | 'cost' | 'reliability'>('arrival')
  const [localSort, setLocalSort] = useState<LocalSort>('arrival')
  const [switchFilter, setSwitchFilter] = useState<SwitchFilter>('all')
  const [extra, setExtra] = useState(0)
  const [reserve, setReserve] = useState(5)
  const [result, setResult] = useState<Result | null>(null)
  const [lastBody, setLastBody] = useState<SearchRequest | null>(null)
  const [selectedKey, setSelectedKey] = useState<string | null>(null)
  const [busy, setBusy] = useState<'search' | 'more' | 'follow' | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [moreError, setMoreError] = useState<string | null>(null)
  const [cursorExpired, setCursorExpired] = useState(false)
  const [fieldErrors, setFieldErrors] = useState<Partial<Record<'from' | 'to' | 'day', string>>>({})
  const [searchedQuery, setSearchedQuery] = useState<{ from: Station, to: Station, day: string } | null>(null)
  const fromRef = useRef<HTMLInputElement | null>(null)
  const toRef = useRef<HTMLInputElement | null>(null)
  const dayRef = useRef<HTMLInputElement | null>(null)
  const resultsRef = useRef<HTMLDivElement | null>(null)
  const detailRef = useRef<HTMLDivElement | null>(null)
  const command = useRef(commandIds())
  const activeRequest = useRef<AbortController | null>(null)
  const generation = useRef(0)

  const profile = { extraMin: extra, reserveMin: reserve }

  async function runSearch(query: { from: Station, to: Station, day: string }, opts?: {
    maxChanges?: MaxChanges
    classCode?: string
    quota?: string
    sort?: 'arrival' | 'cost' | 'reliability'
    extraMin?: number
    reserveMin?: number
    focusResults?: boolean
  }) {
    activeRequest.current?.abort()
    const control = new AbortController()
    activeRequest.current = control
    const gen = ++generation.current
    const body: SearchRequest = {
      mode: 'search',
      from: query.from.code,
      to: query.to.code,
      day: query.day,
      maxChanges: opts?.maxChanges ?? maxChanges,
      classCode: opts?.classCode ?? classCode,
      quota: opts?.quota ?? quota,
      sort: opts?.sort ?? serverSort,
      profile: { extraMin: opts?.extraMin ?? extra, reserveMin: opts?.reserveMin ?? reserve },
    }
    setBusy('search'); setError(null); setMoreError(null); setCursorExpired(false)
    try {
      const reply = await call('plan', body, control.signal)
      if (generation.current !== gen) return
      setResult(reply)
      setLastBody(body)
      setSearchedQuery(query)
      setSwitchFilter('all')
      setLocalSort(body.sort)
      setSelectedKey(reply.options[0] ? legSignature(reply.options[0].legs) : null)
      if (opts?.focusResults) requestAnimationFrame(() => resultsRef.current?.focus())
    } catch (reason) {
      if (!control.signal.aborted && generation.current === gen) {
        setResult(null)
        setLastBody(null)
        setError(explain(reason))
      }
    } finally {
      if (!control.signal.aborted && generation.current === gen) setBusy(null)
    }
  }

  async function loadMore() {
    if (!result?.nextCursor || !lastBody || busy !== null) return
    const control = new AbortController()
    activeRequest.current = control
    const gen = generation.current
    setBusy('more'); setMoreError(null); setCursorExpired(false)
    try {
      const reply = await call('plan', { ...lastBody, cursor: result.nextCursor }, control.signal)
      if (generation.current !== gen) return
      setResult(prev => prev ? mergeResults(prev, reply) : reply)
    } catch (reason) {
      if (!control.signal.aborted && generation.current === gen) {
        setMoreError(explain(reason))
        if (reason instanceof Failure && reason.code === 'INVALID' && reason.field === 'cursor') {
          setCursorExpired(true)
        }
      }
    } finally {
      if (!control.signal.aborted && generation.current === gen) setBusy(null)
    }
  }

  useEffect(() => () => { activeRequest.current?.abort() }, [])

  // Reset pagination and re-run search whenever a search parameter changes after an initial search.
  useEffect(() => {
    if (!searchedQuery || mode !== 'search') return
    const timer = setTimeout(() => { void runSearch(searchedQuery) }, 250)
    return () => clearTimeout(timer)
  }, [maxChanges, classCode, quota, serverSort, extra, reserve])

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
    generation.current++
    activeRequest.current?.abort()
    setFrom(to)
    setTo(from)
    setFieldErrors({})
    setResult(null)
    setLastBody(null)
    setSearchedQuery(null)
    setMoreError(null)
    setCursorExpired(false)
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
    const body = {
      legs: journey.legs,
      classCode: lastBody?.classCode ?? classCode,
      quota: lastBody?.quota ?? quota,
      profile,
      preferences: defaultPrefs,
    }
    try {
      onFollow(await call('follow', { ...body, commandId: command.current(body) }))
    } catch (reason) {
      setError(explain(reason))
    } finally {
      setBusy(null)
    }
  }

  const allOptions = result?.options ?? []
  const counts = {
    all: allOptions.length,
    0: allOptions.filter(o => o.legs.length === 1).length,
    1: allOptions.filter(o => o.legs.length === 2).length,
    2: allOptions.filter(o => o.legs.length === 3).length,
    3: allOptions.filter(o => o.legs.length === 4).length,
  }
  const filtered = allOptions.filter(opt => switchFilter === 'all' ? true : opt.legs.length - 1 === switchFilter)
  const ordered = sortJourneys(filtered, localSort)
  const highlights = optionHighlights(allOptions)
  const meta = sortMeta(allOptions, result?.now ?? new Date().toISOString())
  const fastestKey = highlights.fastest >= 0 ? legSignature(allOptions[highlights.fastest]!.legs) : null
  const fewestKey = highlights.fewestChanges >= 0 ? legSignature(allOptions[highlights.fewestChanges]!.legs) : null
  const shortestKey = highlights.shortest >= 0 ? legSignature(allOptions[highlights.shortest]!.legs) : null
  const cheapestKey = highlights.cheapest >= 0 ? legSignature(allOptions[highlights.cheapest]!.legs) : null
  const activeJourney = ordered.find(o => legSignature(o.legs) === selectedKey) ?? ordered[0] ?? null
  const activeClass = lastBody?.classCode ?? classCode
  const activeQuota = lastBody?.quota ?? quota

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
              <p className="hint mmt-lead">Already booked or on a train? Enter 1 to 4 train numbers and origin dates to check connections and follow live updates.</p>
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
                  <label htmlFor="search-changes">Max switches</label>
                  <select id="search-changes" value={maxChanges} onChange={e => setMaxChanges(Number(e.target.value) as MaxChanges)}>
                    <option value={0}>Direct trains only</option>
                    <option value={1}>Up to 1 switch</option>
                    <option value={2}>Up to 2 switches</option>
                    <option value={3}>Up to 3 switches</option>
                  </select>
                </div>
              </div>

              <div className="mmt-subfields">
                <div className="mmt-field">
                  <label htmlFor="search-class">Travel class</label>
                  <select id="search-class" value={classCode} onChange={e => setClassCode(e.target.value)}>
                    {TRAVEL_CLASSES.map(c => <option key={c.code} value={c.code}>{c.label}</option>)}
                  </select>
                </div>
                <div className="mmt-field">
                  <label htmlFor="search-quota">Quota</label>
                  <select id="search-quota" value={quota} onChange={e => setQuota(e.target.value)}>
                    {TRAVEL_QUOTAS.map(q => <option key={q.code} value={q.code}>{q.label}</option>)}
                  </select>
                </div>
                <div className="mmt-field">
                  <label htmlFor="search-server-sort">Server ranking</label>
                  <select id="search-server-sort" value={serverSort} onChange={e => setServerSort(e.target.value as 'arrival' | 'cost' | 'reliability')}>
                    <option value="arrival">Earliest arrival</option>
                    <option value="cost">Cheapest known</option>
                    <option value="reliability">Most reliable</option>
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
              <b>{allOptions.length}</b> {allOptions.length === 1 ? 'route' : 'routes'} loaded
              {' · '}{activeClass} · {activeQuota} · {sourceLabel(result.source)} · checked {clockFrom(result.now, result.now)}
              {busy === 'search' && ' · updating'}
              {busy === 'more' && ' · loading more'}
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
              <h2>{result.nextCursor ? 'No verified routes in this batch' : 'No routes found in this snapshot'}</h2>
              <p className="hint">
                {result.nextCursor
                  ? 'Additional candidate batches are still available. Search more alternatives or adjust your switches/boarding day.'
                  : 'Try a different boarding day, allow more switches, or check the coverage warnings above.'}
              </p>
              <div className="actions">
                {result.nextCursor && (
                  <button type="button" className="primary" disabled={busy !== null} onClick={() => void loadMore()}>
                    {busy === 'more' ? 'Searching more' : 'Search more alternatives'}
                  </button>
                )}
                <button type="button" className="secondary" onClick={() => onMode('manual')}>Enter my trains instead</button>
              </div>
            </div>
          ) : (
            <>
              <div className="sort-strip" role="group" aria-label="Sort loaded routes">
                {([
                  ['arrival', 'Earliest arrival', meta.earliest],
                  ['cost', 'Cheapest known', meta.cheapest],
                  ['reliability', 'Most reliable', meta.reliable],
                  ['switches', 'Fewest switches', counts[0] > 0 ? 'direct available' : 'min ' + Math.min(...allOptions.map(o => o.legs.length - 1))],
                  ['duration', 'Shortest duration', 'across loaded'],
                ] as const).map(([key, title, sub]) => (
                  <button
                    key={key}
                    type="button"
                    className={'sort-pill' + (localSort === key ? ' active' : '')}
                    aria-pressed={localSort === key}
                    onClick={() => setLocalSort(key)}
                  >
                    <span className="sort-pill-title">{title}</span>
                    <span className="sort-pill-sub">{sub}</span>
                  </button>
                ))}
              </div>

              <div className="filter-row" role="group" aria-label="Filter routes by switches">
                {([
                  ['all', 'All journeys (' + counts.all + ')'],
                  [0, 'Direct trains (' + counts[0] + ')'],
                  [1, '1 switch (' + counts[1] + ')'],
                  [2, '2 switches (' + counts[2] + ')'],
                  [3, '3 switches (' + counts[3] + ')'],
                ] as const).map(([key, label]) => (
                  <button
                    key={String(key)}
                    type="button"
                    className={'filter-chip' + (switchFilter === key ? ' active' : '')}
                    aria-pressed={switchFilter === key}
                    onClick={() => setSwitchFilter(key)}
                  >
                    {label}
                  </button>
                ))}
              </div>

              {ordered.length === 0 ? (
                <div className="empty-card">
                  <p>No loaded routes match this switch filter.</p>
                  <div className="actions">
                    <button type="button" className="secondary" onClick={() => setSwitchFilter('all')}>Show all loaded ({counts.all})</button>
                  </div>
                </div>
              ) : (
                <div className="mmt-results-layout">
                  <ul className="mmt-list" aria-label="Journey options">
                    {ordered.map(opt => {
                      const key = legSignature(opt.legs)
                      const isFastest = key === fastestKey
                      const isFewest = key === fewestKey && key !== fastestKey
                      const isShortest = key === shortestKey && key !== fastestKey
                      const isCheapest = key === cheapestKey
                      return (
                        <RouteCard
                          key={key}
                          journey={opt}
                          view={result}
                          classCode={activeClass}
                          quota={activeQuota}
                          selected={!!activeJourney && legSignature(activeJourney.legs) === key}
                          isFastest={isFastest}
                          isFewest={isFewest}
                          isShortest={isShortest}
                          isCheapest={isCheapest}
                          hasActiveWatch={hasActiveWatch}
                          busy={busy === 'follow'}
                          onSelect={() => {
                            setSelectedKey(key)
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
                        classCode={activeClass}
                        quota={activeQuota}
                        title="Itinerary & transfer details"
                        actionLabel={hasActiveWatch ? 'Replace & follow this trip' : 'Follow this trip'}
                        onAction={() => void followJourney(activeJourney)}
                        busy={busy === 'follow'}
                      />
                    </div>
                  )}
                </div>
              )}

              {moreError && (
                <div className="error more-error" role="alert">
                  <p>{moreError}</p>
                  {cursorExpired && searchedQuery && (
                    <div className="actions">
                      <button type="button" className="secondary" onClick={() => void runSearch(searchedQuery, { focusResults: true })}>
                        Restart search
                      </button>
                    </div>
                  )}
                </div>
              )}

              <div className="pagination-bar">
                {result.nextCursor ? (
                  <button type="button" className="secondary mmt-more-btn" disabled={busy !== null} onClick={() => void loadMore()}>
                    {busy === 'more' ? 'Searching more alternatives' : 'Search more alternatives'}
                  </button>
                ) : (
                  <p className="hint" role="status">No further alternatives for this search.</p>
                )}
              </div>
            </>
          )}
        </div>
      )}
    </main>
  )
}
