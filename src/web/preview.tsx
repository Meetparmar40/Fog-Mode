import { useState } from 'react'
import { createRoot } from 'react-dom/client'
import { Watch } from '../../contracts/index.ts'

const scenarios = Watch.array().length(8).array().length(3).parse(
  JSON.parse(document.getElementById('data')!.textContent!))
const time = (iso: string) => new Date(iso).toLocaleTimeString('en-GB', {
  timeZone: 'Asia/Kolkata', hour: '2-digit', minute: '2-digit',
})
const labels = {
  safe: 'Time to change', watch: 'Tight connection', high: 'High risk',
  unknown: 'Updates overdue', missed: 'Connection missed',
}

function Railway() {
  return <svg viewBox="0 0 360 148" aria-hidden="true" className="scene">
    <circle fill="#ffc96a" cx="252" cy="55" r="37"/>
    <path fill="#93bbc2" d="M0 102L80 48 123 76 173 31 265 98 318 64 360 90V148H0Z"/>
    <path fill="#569595" d="M0 118L70 77 114 90 145 71 209 109 300 81 360 104V148H0Z"/>
    <path stroke="#16435a" fill="none" strokeWidth="3" d="M54 117V26h25M47 36h31M303 117V33h-25M309 44h-28M0 32Q160 66 360 37M0 122H360M0 128H360"/>
    <path fill="#fcf9eb" stroke="#163e52" strokeWidth="3" d="M1 82H218Q240 82 260 106Q268 118 249 118H1Z"/>
    <path fill="#12334b" d="M216 87H231L250 102H217Z"/>
    {Array.from({ length: 9 }, (_, i) => <rect key={i} x={6 + i * 23} y="90" width="16" height="12" rx="2" fill="#1b465d"/>)}
    <path stroke="#de7038" strokeWidth="5" d="M0 110H258"/>
    <path stroke="#153b4e" strokeWidth="3" d="M92 82V118M184 82V118"/>
  </svg>
}

function Preview() {
  const [frame, setFrame] = useState(0)
  const [profile, setProfile] = useState(0)
  const list = scenarios[profile]!
  const { view, inbox } = list[frame]!
  const a = view.baseline!.changes[0]!
  const inbound = view.runs.find(r => r.id.startsWith('90001@'))!
  const outbound = view.runs.find(r => r.id.startsWith('90002@'))!
  const arrival = inbound.calls[2]!.arrival!
  const departure = outbound.calls[0]!.departure!
  const next = view.next
  const age = inbound.reportedAt && Math.floor((Date.parse(view.now) - Date.parse(inbound.reportedAt)) / 60000)
  return <>
    <header><strong><span aria-hidden="true">≋</span> Fog Mode</strong><b>Fictional replay</b></header>
    <section className="hero">
      <div><small>20 DEC 2026 · {time(view.now)} IST</small>
        <h1>Change at X</h1><p>ORG → X → END · Trains 90001 and 90002</p></div>
      <Railway/>
    </section>
    <section className="controls" aria-label="Replay controls">
      <label htmlFor="clock">Journey replay · {frame + 1} of 8</label>
      <input id="clock" type="range" value={frame} min="0" max="7"
        aria-valuetext={time(view.now) + ' IST'} onChange={e => setFrame(Number(e.target.value))}/>
      <button onClick={() => setFrame((frame + 1) % 8)}>{frame === 7 ? 'Restart ↻' : 'Next update →'}</button>
    </section>
    <div className="columns">
      <article aria-live="polite">
        <div className={'decision ' + a.band}><b>{labels[a.band]}</b>
          <h2>{a.slackMin < 0 ? Math.abs(a.slackMin) + ' min short' : a.slackMin + ' min spare'}</h2>
          <div>{a.gapMin} min between trains · {a.requiredMin} min needed</div>
        </div>
        <p>{a.band === 'unknown' ? 'Last report ' + age + ' min ago. Check station displays.' : a.reasons.at(-1)}</p>
        <div className="route">
          <div><small>90001 · {arrival.actual ? 'Arrived' : 'Expected'}</small>
            <strong>{time(arrival.effective)}</strong>Platform 2</div>
          <span aria-hidden="true">→</span>
          <div><small>90002 · Expected</small><strong>{time(departure.effective)}</strong>Platform 4</div>
        </div>
        <p>Arrive by {time(a.deadline)} IST to allow for the change. Confirm platforms at the station.</p>
        <label>Extra walking time <select value={profile} onChange={e => setProfile(Number(e.target.value))}>
          <option value="0">None</option><option value="1">5 min</option><option value="2">10 min</option>
        </select></label>
        <details><summary>How we assessed this</summary>
          <p>Conservative margin {a.conservativeMin ?? 'unknown'} · Optimistic margin {a.optimisticMin ?? 'unknown'} (minutes)</p>
          <p>{a.probabilityNote}</p>{a.reasons.map(r => <p key={r}>{r}</p>)}</details>
      </article>
      <aside>
        <article><small>ALTERNATIVE AT X</small>
          {next ? <><h3>Train {next.legs[0]!.runId.split('@')[0]} · {time(next.depart)}</h3>
            <p>Arrives at END at {time(next.arrive)} IST. Fare unknown. Check ticket eligibility before boarding.</p></>
            : <p>No alternative in this snapshot.</p>}
        </article>
        <article><small>INBOX · {inbox.length}</small>
          {inbox.length === 0 && <p>No alerts yet. Advance the replay to see how the connection changes.</p>}
          {inbox.map(n => <div className="notice" key={n.id}>
            <small>{time(n.generatedAt)} · {n.severity}</small><h3>{n.title}</h3><p>{n.action}</p>
          </div>)}
        </article>
      </aside>
    </div>
    <footer>Simulated journey · Saved snapshots only · No live train information or messages</footer>
  </>
}

createRoot(document.getElementById('root')!).render(<Preview/>)
