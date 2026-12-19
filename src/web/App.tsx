import { useCallback, useEffect, useRef, useState } from 'react'
import type { Watch } from '../../contracts/index.ts'
import { explain, Failure } from './api.ts'
import { call, demo, memory } from './client.ts'
import { Following } from './Following.tsx'
import { Setup } from './Setup.tsx'

const every = demo ? 1500 : 30_000

export function App() {
  const [id, setId] = useState(() => memory.get('watch'))
  const [watch, setWatch] = useState<Watch | null>(null)
  const [offline, setOffline] = useState(false)
  const [problem, setProblem] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  const [seen, setSeen] = useState(() => memory.get('seen'))
  const [silentMin, setSilentMin] = useState(0)
  const heard = useRef(Date.now())
  const current = useRef<string | null>(id)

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
    setId(null); setWatch(null); setSeen(null); setProblem(null); setOffline(false); setNotice(message)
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

  function follow(next: Watch) {
    current.current = next.id
    memory.set('watch', next.id)
    setNotice(null); setId(next.id); accept(next)
    scrollTo(0, 0)
  }

  const simulated = watch ? watch.view.source === 'synthetic' : demo
  return (
    <>
      <header>
        <p className="wordmark">Fog Mode</p>
        <p className="source">{simulated ? 'Simulated trip. Trains and places are invented.' : watch ? 'Times from RailCore' : 'For connections on Indian Railways'}</p>
      </header>
      {!id ? <Setup onFollow={follow} notice={notice} />
        : watch ? (
          <Following key={watch.id} watch={watch} offline={offline} silentMin={silentMin} seen={seen} onWatch={accept}
            onSeen={value => { memory.set('seen', value); setSeen(value) }} reload={() => load()} onLeave={() => leave(null)} />
        ) : (
          <main className="waiting">
            <p role="status">{problem ?? 'Opening your trip'}</p>
            {problem && <div className="actions">
              <button type="button" className="primary" onClick={() => void load()}>Try again</button>
              <button type="button" className="secondary" onClick={() => leave(null)}>Enter another trip</button>
            </div>}
          </main>
        )}
      <footer>Fog Mode gives advice, not permission to board. Platforms and times can change, so always check the station boards.</footer>
    </>
  )
}
