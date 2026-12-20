import { useEffect, useId, useRef, useState, type KeyboardEvent } from 'react'
import type { Station } from '../../contracts/index.ts'
import { explain } from './api.ts'
import { call } from './client.ts'
import { stationLabel } from './view.ts'

interface Props {
  id?: string
  label: string
  value: Station | null
  onChange: (station: Station | null) => void
  error?: string | undefined
  inputRef?: ((node: HTMLInputElement | null) => void) | undefined
  placeholder?: string
  hint?: string
}

export function StationPicker({ id, label, value, onChange, error, inputRef, placeholder = 'Name or station code', hint }: Props) {
  const autoId = useId()
  const inputId = id ?? 'station-' + autoId
  const listId = inputId + '-list'
  const errId = inputId + '-err'
  const hintId = inputId + '-hint'
  const [text, setText] = useState(value ? stationLabel(value) : '')
  const [options, setOptions] = useState<Station[]>([])
  const [open, setOpen] = useState(false)
  const [active, setActive] = useState(-1)
  const [loading, setLoading] = useState(false)
  const [lookupError, setLookupError] = useState<string | null>(null)
  const [sourceNote, setSourceNote] = useState<string | null>(null)
  const [typed, setTyped] = useState(false)
  const box = useRef<HTMLDivElement>(null)

  useEffect(() => {
    setText(value ? stationLabel(value) : '')
    setTyped(false)
  }, [value])

  useEffect(() => {
    if (!typed) return
    const query = text.trim()
    if (!query) {
      setOptions([]); setLookupError(null); setLoading(false); setSourceNote(null)
      return
    }
    const control = new AbortController()
    setLoading(true); setLookupError(null)
    const timer = setTimeout(() => {
      call('stations', { q: query }, control.signal)
        .then(reply => {
          setOptions(reply.stations)
          setActive(reply.stations.length ? 0 : -1)
          setSourceNote(reply.stations.length === 0 ? 'No matching stations. Check the spelling or code.' : null)
          setOpen(true)
        })
        .catch((reason: unknown) => {
          if (!control.signal.aborted) {
            setOptions([])
            setLookupError(explain(reason))
            setOpen(true)
          }
        })
        .finally(() => { if (!control.signal.aborted) setLoading(false) })
    }, 250)
    return () => { clearTimeout(timer); control.abort() }
  }, [text, typed])

  function choose(station: Station) {
    onChange(station)
    setText(stationLabel(station))
    setOpen(false)
    setOptions([])
    setActive(-1)
    setTyped(false)
    setLookupError(null)
    setSourceNote(null)
  }

  function handleKey(event: KeyboardEvent<HTMLInputElement>) {
    if (event.nativeEvent.isComposing) return
    if (event.key === 'Escape') {
      setOpen(false)
      setActive(-1)
      return
    }
    if (event.key === 'ArrowDown') {
      if (!options.length) return
      event.preventDefault()
      setOpen(true)
      setActive(i => (i + 1) % options.length)
      return
    }
    if (event.key === 'ArrowUp') {
      if (!options.length) return
      event.preventDefault()
      setOpen(true)
      setActive(i => (i <= 0 ? options.length - 1 : i - 1))
      return
    }
    if (event.key === 'Enter' && open && active >= 0 && options[active]) {
      event.preventDefault()
      choose(options[active]!)
    }
  }

  const describedBy = [hint ? hintId : null, error ? errId : null].filter(Boolean).join(' ') || undefined

  return (
    <div className="combobox" ref={box} onBlur={e => {
      if (!box.current?.contains(e.relatedTarget as Node | null)) setOpen(false)
    }}>
      <label htmlFor={inputId}>{label}</label>
      <div className="combo-wrap">
        <input
          id={inputId}
          ref={inputRef}
          type="text"
          role="combobox"
          autoComplete="off"
          aria-autocomplete="list"
          aria-expanded={open}
          aria-controls={listId}
          aria-activedescendant={open && active >= 0 && options[active] ? listId + '-' + active : undefined}
          aria-invalid={!!error}
          aria-describedby={describedBy}
          placeholder={placeholder}
          value={text}
          onFocus={() => { if (options.length || sourceNote || lookupError) setOpen(true) }}
          onKeyDown={handleKey}
          onChange={e => {
            const next = e.target.value
            setText(next)
            setTyped(true)
            if (value) onChange(null)
            setOpen(!!next.trim())
          }}
        />
        {text && (
          <button
            type="button"
            className="combo-clear"
            aria-label={'Clear ' + label}
            onClick={() => {
              setText(''); setTyped(false); setOptions([]); setOpen(false); setLookupError(null); setSourceNote(null)
              onChange(null)
            }}
          >×</button>
        )}
      </div>
      {hint && <p id={hintId} className="hint">{hint}</p>}
      {loading && <p className="combo-status" role="status">Searching stations</p>}
      {open && (options.length > 0 || lookupError || sourceNote) && (
        <ul id={listId} className="combo-list" role="listbox" aria-label={label + ' suggestions'}>
          {lookupError && <li className="combo-empty" role="option" aria-selected={false}>{lookupError}</li>}
          {!lookupError && sourceNote && <li className="combo-empty" role="option" aria-selected={false}>{sourceNote}</li>}
          {!lookupError && options.map((s, i) => (
            <li
              key={s.code}
              id={listId + '-' + i}
              role="option"
              aria-selected={i === active}
              className={'combo-option' + (i === active ? ' active' : '')}
              onMouseDown={e => { e.preventDefault(); choose(s) }}
            >
              <span className="code-pill">{s.code}</span>
              <span className="combo-name">
                <b>{s.name}</b>
                {s.aliases.length > 0 && <span className="hint"> ({s.aliases.slice(0, 2).join(', ')})</span>}
              </span>
            </li>
          ))}
        </ul>
      )}
      {error && <p className="field-error" id={errId}>{error}</p>}
    </div>
  )
}
