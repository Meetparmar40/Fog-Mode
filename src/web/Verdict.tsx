import type { Result, Watch } from '../../contracts/index.ts'
import { clue, focus, strip, type Tone, type Verdict } from './view.ts'

const icons: Record<Tone, string> = {
  safe: 'M5 12.5l4.5 4.5L19 7.5', watch: 'M12 6v7M12 17.5v.5',
  high: 'M7 7l10 10M17 7L7 17', unknown: 'M9 9.5a3 3 0 1 1 4.2 2.7c-.8.4-1.2 1-1.2 1.8M12 17.8v.2',
}
const words: Record<Tone, string> = { safe: 'On track', watch: 'Keep an eye on it', high: 'At risk', unknown: 'Unclear' }

export function Icon({ tone }: { tone: Tone }) {
  return (
    <svg className="icon" viewBox="0 0 24 24" aria-hidden="true">
      <circle cx="12" cy="12" r="10.5" />
      <path d={icons[tone]} />
    </svg>
  )
}

interface Props { view: Result, shown: Verdict, profile: Watch['profile'] | null, asOf?: string | null, preview?: string | null }
export function VerdictPanel({ view, shown, profile, asOf, preview }: Props) {
  const change = focus(view)
  const hint = shown.foggy ? clue(view) : null
  const s = change && change.assessment.band !== 'missed' ? strip(view, change, shown, profile) : null
  return (
    <section className={'verdict ' + shown.tone} aria-label="Your change">
      <div className="verdict-text">
        {change && <p className="where">Change at <span className="nameboard">{change.place}</span></p>}
        <h1 id="headline">{shown.headline}</h1>
        <p className="status"><Icon tone={shown.tone} />{words[shown.tone]}{preview && <span className="preview">{preview}</span>}</p>
        <p className="detail">{shown.detail}</p>
        {hint && <p className="clue">{hint} <span>That's a clue, not a forecast.</span></p>}
        {asOf && <p className="as-of">{asOf}</p>}
      </div>
      {s && (
        <div className="strip-wrap">
          <div className="ends" aria-hidden="true">
            <span><b>{s.start}</b>{s.startLabel}</span>
            <span className="leaves" style={{ marginRight: Math.min(50, 100 - s.departure) + '%' }}><b>{s.end}</b>Next train leaves</span>
          </div>
          <div className="strip" role="img" aria-label={s.summary}>
            {s.segments.map(x => (
              <span key={x.kind} className={'seg ' + x.kind} style={{ left: x.from + '%', width: Math.max(0, x.to - x.from) + '%' }} />
            ))}
            <span className="departure" style={{ left: s.departure + '%' }} />
          </div>
          <ul className="key" aria-hidden="true">
            {s.key.map(k => <li key={k.kind}><span className={'swatch ' + k.kind} />{k.text}</li>)}
          </ul>
        </div>
      )}
    </section>
  )
}

interface StepperProps { value: number, onChange: (value: number) => void, disabled?: boolean }
export function Stepper({ value, onChange, disabled = false }: StepperProps) {
  return (
    <div className="stepper" role="group" aria-labelledby="walk-label">
      <div>
        <p id="walk-label" className="label">Extra time to walk</p>
        <p className="hint">For luggage, stairs, or someone who needs to go slower.</p>
      </div>
      <div className="steps">
        <button type="button" aria-label="5 minutes less" disabled={disabled || value <= 0} onClick={() => onChange(Math.max(0, value - 5))}>−</button>
        <output aria-live="polite">{value} min</output>
        <button type="button" aria-label="5 minutes more" disabled={disabled || value >= 45} onClick={() => onChange(Math.min(45, value + 5))}>+</button>
      </div>
    </div>
  )
}

export function ReserveStepper({ value, onChange, disabled = false }: StepperProps) {
  return (
    <div className="stepper" role="group" aria-labelledby="reserve-label">
      <div>
        <p id="reserve-label" className="label">Boarding reserve</p>
        <p className="hint">Minimum buffer kept before departure (2–20 min).</p>
      </div>
      <div className="steps">
        <button type="button" aria-label="1 minute less boarding reserve" disabled={disabled || value <= 2} onClick={() => onChange(Math.max(2, value - 1))}>−</button>
        <output aria-live="polite">{value} min</output>
        <button type="button" aria-label="1 minute more boarding reserve" disabled={disabled || value >= 20} onClick={() => onChange(Math.min(20, value + 1))}>+</button>
      </div>
    </div>
  )
}
