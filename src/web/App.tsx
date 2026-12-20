import { useCallback, useEffect, useRef, useState } from 'react'
import { Kind, type Journey, type Watch } from '../../contracts/index.ts'
import { explain, Failure } from './api.ts'
import { call, commandIds, demo, memory } from './client.ts'
import { Following } from './Following.tsx'
import { Inbox } from './Inbox.tsx'
import { Plan, type PlanMode } from './Plan.tsx'
import { clock, message, unreadCount, unseen } from './view.ts'

type Tab = 'plan' | 'following' | 'inbox'
interface PendingStop { oldId: string, oldRevision: number, newId: string, error: string }
const every = demo ? 1500 : 30_000

export function App() {
  const [id, setId] = useState(() => memory.get('watch'))
  const [watch, setWatch] = useState<Watch | null>(null)
  const [tab, setTab] = useState<Tab>(() => memory.get('watch') ? 'following' : 'plan')
  const [planMode, setPlanMode] = useState<PlanMode>('search')
  const [offline, setOffline] = useState(false)
  const [problem, setProblem] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  const [seen, setSeen] = useState(() => memory.get('seen'))
  const [historicalId, setHistoricalId] = useState<string | null>(null)
  const [silentMin, setSilentMin] = useState(0)
  const [replaceBusy, setReplaceBusy] = useState(false)
  const [pendingStop, setPendingStop] = useState<PendingStop | null>(null)
  const heard = useRef(Date.now())
  const current = useRef<string | null>(id)
  const stopCommand = useRef(commandIds())
  const followCommand = useRef(commandIds())

  // Ignore a late reply that would turn the page back to older facts.
  const accept = useCallback((next: Watch) => {
    if (current.current !== next.id) return
    heard.current = Date.now()
    setOffline(false); setProblem(null); setSilentMin(0)
    setWatch(old => old && old.id === next.id && old.revision > next.revision ? old : next)
  }, [])

  const leave = useCallback((message: string | null) => {
    current.current = null
    memory.set('watch', null); memory.set('seen', null)
    setId(null); setWatch(null); setSeen(null); setProblem(null); setOffline(false)
    setNotice(message); setTab('plan'); setHistoricalId(null)
    scrollTo(0, 0)
  }, [])

  const load = useCallback(async (signal?: AbortSignal) => {
    const target = current.current
    if (!target) return
    try { accept(await call('watch', { id: target }, signal)) } catch (reason) {
      if (signal?.aborted || current.current !== target) return
      if (reason instanceof Failure && ['MISSING', 'INVALID'].includes(reason.code))
        return leave('That trip is no longer saved. Enter it again to follow it.')
      setOffline(true)
      setProblem(explain(reason))
      setSilentMin((Date.now() - heard.current) / 60_000)
    }
  }, [accept, leave])

  const ended = watch !== null && watch.state !== 'active'
  useEffect(() => {
    if (!id || ended) return
    const control = new AbortController()
    let timer: ReturnType<typeof setTimeout>
    const loop = async () => {
      await load(control.signal)
      if (!control.signal.aborted) timer = setTimeout(loop, every)
    }
    void loop()
    const wake = () => { if (!document.hidden) void load(control.signal) }
    document.addEventListener('visibilitychange', wake)
    addEventListener('online', wake)
    return () => {
      control.abort()
      clearTimeout(timer)
      document.removeEventListener('visibilitychange', wake)
      removeEventListener('online', wake)
    }
  }, [id, ended, load])

  // Sync browser back button lightly with active tab.
  useEffect(() => {
    const onPop = (event: PopStateEvent) => {
      const nextTab = (event.state as { tab?: Tab } | null)?.tab
      if (nextTab === 'plan' || nextTab === 'following' || nextTab === 'inbox') setTab(nextTab)
    }
    addEventListener('popstate', onPop)
    return () => removeEventListener('popstate', onPop)
  }, [])

  function navigate(next: Tab) {
    setTab(next)
    try { history.pushState({ tab: next }, '') } catch { /* ignore history restrictions */ }
    scrollTo(0, 0)
  }

  async function stopOldWatch(oldId: string, oldRevision: number, newId: string) {
    const body = { id: oldId, revision: oldRevision, action: 'stop' as const }
    try {
      await call('edit', { ...body, commandId: stopCommand.current(body) })
      setPendingStop(null)
    } catch (reason) {
      setPendingStop({ oldId, oldRevision, newId, error: explain(reason) })
    }
  }

  function follow(next: Watch) {
    const prev = watch && watch.state === 'active' && watch.id !== next.id ? watch : null
    current.current = next.id
    memory.set('watch', next.id)
    setNotice(null); setHistoricalId(null); setId(next.id); accept(next); setTab('following')
    try { history.pushState({ tab: 'following' }, '') } catch { /* ignore */ }
    if (prev) void stopOldWatch(prev.id, prev.revision, next.id)
    scrollTo(0, 0)
  }

  async function replaceFromRecovery(journey: Journey) {
    if (!watch || replaceBusy) return
    setReplaceBusy(true)
    const body = {
      legs: journey.legs,
      classCode: watch.classCode,
      quota: watch.quota,
      profile: watch.profile,
      preferences: watch.preferences ?? {
        enabled: [...Kind.options], minimum: 'warning' as const, email: false, quietStart: 0, quietEnd: 0, criticalBypass: false,
      },
    }
    try {
      const created = await call('follow', { ...body, commandId: followCommand.current(body) })
      follow(created)
    } finally {
      setReplaceBusy(false)
    }
  }

  const simulated = watch ? watch.view.source === 'synthetic' : demo
  const unread = watch && watch.state === 'active' ? unreadCount(watch.inbox, seen, watch.view.runs) : 0
  const hasActiveWatch = !!watch && watch.state === 'active'

  const alerts = watch?.state === 'active' ? unseen(watch.inbox, seen, watch.view.runs) : []
  const top = alerts[0]
  function acknowledge() {
    const latest = watch?.inbox[0]
    if (!latest) return
    memory.set('seen', latest.id)
    setSeen(latest.id)
  }

  return (
    <div className="app-shell">
      <header className="top-strip">
        <div className="top-brand">
          <p className="wordmark">Fog Mode</p>
          <span className="source-badge">{simulated ? 'Simulated trip. Trains and places are invented.' : watch ? 'Times from RailCore' : 'Indian Railways'}</span>
        </div>
        <div className="top-meta">
          {watch && <span className="top-checked">Checked {clock(watch.view.now)}</span>}
          <span className={'conn-pill' + (offline ? ' offline' : '')}>
            {offline ? 'Offline' : 'Connected'}
          </span>
        </div>
      </header>

      <div className="workspace">
        <nav className="app-nav" aria-label="Primary">
          <button
            type="button"
            className={'nav-item' + (tab === 'plan' ? ' active' : '')}
            aria-current={tab === 'plan' ? 'page' : undefined}
            onClick={() => navigate('plan')}
          >
            Plan
          </button>
          <button
            type="button"
            className={'nav-item' + (tab === 'following' ? ' active' : '')}
            aria-current={tab === 'following' ? 'page' : undefined}
            onClick={() => navigate('following')}
          >
            Following
          </button>
          <button
            type="button"
            className={'nav-item' + (tab === 'inbox' ? ' active' : '')}
            aria-current={tab === 'inbox' ? 'page' : undefined}
            onClick={() => navigate('inbox')}
          >
            Inbox
            {unread > 0 && <span className="nav-badge" aria-label={unread + ' unread alerts'}>{unread}</span>}
          </button>
        </nav>

        <div className="content-area">
          {watch && top && tab !== 'inbox' && (
            <div className={'banner ' + top.severity} role={top.severity === 'critical' ? 'alert' : 'status'}>
              <p><b>{clock(top.generatedAt)}</b> {message(top, watch.view).title}</p>
              <button type="button" onClick={() => navigate('inbox')}>Open inbox</button>
              <button type="button" onClick={acknowledge}>Got it</button>
            </div>
          )}
          {pendingStop && (
            <div className="banner critical" role="alert">
              <p>
                New trip <b>{pendingStop.newId.slice(0, 8)}</b> is active, but stopping old trip{' '}
                <b>{pendingStop.oldId.slice(0, 8)}</b> failed: {pendingStop.error}
              </p>
              <button type="button" onClick={() => void stopOldWatch(pendingStop.oldId, pendingStop.oldRevision, pendingStop.newId)}>
                Retry stop
              </button>
            </div>
          )}

          {tab === 'plan' && (
            <Plan
              onFollow={follow}
              hasActiveWatch={hasActiveWatch}
              notice={notice}
              mode={planMode}
              onMode={setPlanMode}
            />
          )}

          {tab === 'inbox' && (
            <Inbox
              watch={watch}
              seen={seen}
              onMarkAllRead={acknowledge}
              onOpenAlert={alertId => {
                setHistoricalId(alertId)
                navigate('following')
              }}
              onGoPlan={() => navigate('plan')}
            />
          )}

          {tab === 'following' && (
            !id ? (
              <main className="waiting">
                <h1>Not following a trip yet</h1>
                <p className="hint">Search between two stations or enter your booked trains to start live transfer alerts.</p>
                <div className="actions">
                  <button type="button" className="primary" onClick={() => navigate('plan')}>Plan a journey</button>
                </div>
              </main>
            ) : watch ? (
              <Following
                key={watch.id}
                watch={watch}
                offline={offline}
                silentMin={silentMin}
                historicalNoticeId={historicalId}
                onClearHistorical={() => setHistoricalId(null)}
                onWatch={accept}
                onReplace={replaceFromRecovery}
                replaceBusy={replaceBusy}
                reload={() => load()}
                onLeave={() => leave(null)}
              />
            ) : (
              <main className="waiting">
                <p role="status">{problem ?? 'Opening your trip'}</p>
                {problem && <div className="actions">
                  <button type="button" className="primary" onClick={() => void load()}>Try again</button>
                  <button type="button" className="secondary" onClick={() => leave(null)}>Enter another trip</button>
                </div>}
              </main>
            )
          )}
        </div>
      </div>

      <footer>Fog Mode gives advice, not permission to board. Platforms and times can change, so always check the station boards.</footer>
    </div>
  )
}
