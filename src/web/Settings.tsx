import { useState, type FormEvent } from 'react'
import { Kind, type Watch } from '../../contracts/index.ts'
import { kindLabel, minuteOf, settingsText, timeOf } from './view.ts'

type Preferences = Watch['preferences']
type AlertKind = Preferences['enabled'][number]
interface Props { preferences: Preferences, busy: boolean, onSave: (next: Preferences) => void }

export function Settings({ preferences: saved, busy, onSave }: Props) {
  const [minimum, setMinimum] = useState(saved.minimum)
  const [quiet, setQuiet] = useState(saved.quietStart !== saved.quietEnd)
  const [from, setFrom] = useState(timeOf(quiet ? saved.quietStart : 22 * 60))
  const [to, setTo] = useState(timeOf(quiet ? saved.quietEnd : 6 * 60))
  const [bypass, setBypass] = useState(quiet ? saved.criticalBypass : true)
  const [enabled, setEnabled] = useState<AlertKind[]>(saved.enabled)
  const [email, setEmail] = useState(saved.email)
  const [start, end] = [minuteOf(from), minuteOf(to)]
  const wrong = quiet && (start === null || end === null ? 'Enter both times.' : start === end ? 'Choose two different times.' : null)
  const next: Preferences = {
    ...saved, minimum, enabled, email,
    quietStart: quiet ? start ?? 0 : 0, quietEnd: quiet ? end ?? 0 : 0, criticalBypass: quiet && bypass,
  }
  const same = JSON.stringify(next) === JSON.stringify(saved)

  function toggleKind(kind: AlertKind) {
    setEnabled(old => old.includes(kind) ? old.filter(k => k !== kind) : [...old, kind])
  }

  function save(event: FormEvent) {
    event.preventDefault()
    if (!wrong && !same && !busy) onSave(next)
  }
  return (
    <details className="settings">
      <summary>Alert settings</summary>
      <p className="hint">{settingsText(saved)}</p>
      <form onSubmit={save} noValidate>
        <label>Interrupt me for
          <select value={minimum} onChange={e => setMinimum(e.target.value as Preferences['minimum'])}>
            <option value="info">Every update</option>
            <option value="warning">Warnings and critical alerts</option>
            <option value="critical">Critical alerts only</option>
          </select>
        </label>
        <label className="tick"><input type="checkbox" checked={quiet} onChange={e => setQuiet(e.target.checked)} />Quiet hours</label>
        {quiet && <>
          <div className="pair">
            <label>From<input type="time" value={from} aria-invalid={!!wrong} onChange={e => setFrom(e.target.value)} /></label>
            <label>Until<input type="time" value={to} aria-invalid={!!wrong} onChange={e => setTo(e.target.value)} /></label>
          </div>
          <label className="tick"><input type="checkbox" checked={bypass} onChange={e => setBypass(e.target.checked)} />Still interrupt me for critical alerts</label>
        </>}
        {!import.meta.env.VITE_PERSONAL_CLIENT && <label className="tick">
          <input type="checkbox" checked={email} onChange={e => setEmail(e.target.checked)} />
          Opt-in email summary (simulated unless test inbox is configured)
        </label>}
        <details className="kinds-disclosure">
          <summary>Choose alert types ({enabled.length} of {Kind.options.length} enabled)</summary>
          <div className="kinds-grid">
            {Kind.options.map(k => (
              <label key={k} className="tick">
                <input type="checkbox" checked={enabled.includes(k)} onChange={() => toggleKind(k)} />
                {kindLabel(k)}
              </label>
            ))}
          </div>
        </details>
        {wrong && <p className="field-error" role="alert">{wrong}</p>}
        <p className="hint">Every alert is still listed in Inbox even during quiet hours or email failure.</p>
        <button className="secondary" disabled={busy || same || !!wrong}>Save alert settings</button>
      </form>
    </details>
  )
}
