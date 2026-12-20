import type { Journey, Result } from '../../contracts/index.ts'
import { Icon } from './Verdict.tsx'
import {
  bandLabels, changeCountText, dayText, day, duration, formatEstimatedFare, itineraryCard,
} from './view.ts'

interface Props {
  journey: Journey
  view: Result
  classCode: string
  quota: string
  selected: boolean
  isFastest: boolean
  isFewest: boolean
  isShortest: boolean
  isCheapest: boolean
  hasActiveWatch: boolean
  busy: boolean
  onSelect: () => void
  onFollow: () => void
}

export function RouteCard({
  journey, view, classCode, quota, selected, isFastest, isFewest, isShortest, isCheapest,
  hasActiveWatch, busy, onSelect, onFollow,
}: Props) {
  const card = itineraryCard(journey, view)
  const band = journey.worst ? bandLabels[journey.worst] : null
  const impossible = journey.changes.some(c => c.band === 'missed')
  const fare = formatEstimatedFare(journey.totalPaise)
  const stopLabel = card.direct
    ? 'Non-stop · No changes'
    : changeCountText(journey.legs.length) + ' · ' + card.layovers.map(l => l.code + ' ' + duration(l.waitMin)).join(', ')
  const departDate = day(journey.depart)
  const arriveDate = day(journey.arrive)
  const overnight = arriveDate !== departDate

  return (
    <li className={'mmt-card' + (selected ? ' selected' : '')}>
      <div className="mmt-card-top">
        <div className="mmt-trains">
          {card.trains.map((t, idx) => (
            <span key={t.number + '-' + idx} className="mmt-train-pill">
              <b>{t.number}</b> {t.name}
            </span>
          ))}
        </div>
        <div className="mmt-tags">
          {isFastest && <span className="highlight-chip">Earliest arrival</span>}
          {isFewest && <span className="highlight-chip">Fewest switches</span>}
          {isShortest && <span className="highlight-chip">Shortest duration</span>}
          {isCheapest && <span className="highlight-chip">Cheapest known</span>}
          {band ? (
            <span className={'badge ' + band.tone}><Icon tone={band.tone} />{band.label}</span>
          ) : (
            <span className="meta-chip">Direct · no catch score</span>
          )}
        </div>
      </div>

      <div className="mmt-row">
        <div className="mmt-endpoint">
          <p className="mmt-time">
            {card.departTime}
            {card.departOffset && <sup className="day-off">{card.departOffset}</sup>}
          </p>
          <p className="mmt-station"><b>{card.departCode}</b> {card.departName}</p>
          <p className="mmt-date">{dayText(departDate)}</p>
        </div>

        <div className="mmt-track" aria-label={duration(journey.elapsedMin) + ', ' + stopLabel}>
          <span className="mmt-duration">{duration(journey.elapsedMin)}</span>
          <div className="mmt-line" aria-hidden="true">
            <span className="mmt-dot mmt-dot-start" />
            {card.layovers.map((l, idx) => (
              <span
                key={l.code + '-' + idx}
                className={'mmt-dot mmt-dot-stop ' + l.tone}
                style={{ left: ((idx + 1) / (card.layovers.length + 1)) * 100 + '%' }}
              />
            ))}
            <span className="mmt-dot mmt-dot-end" />
          </div>
          <span className="mmt-stops-text">{stopLabel}</span>
        </div>

        <div className="mmt-endpoint arrive">
          <p className="mmt-time">
            {card.arriveTime}
            {card.arriveOffset && <sup className="day-off">{card.arriveOffset}</sup>}
          </p>
          <p className="mmt-station"><b>{card.arriveCode}</b> {card.arriveName}</p>
          <p className={'mmt-date' + (overnight ? ' overnight' : '')}>{dayText(arriveDate)}</p>
        </div>

        <div className="mmt-fare-col">
          <p className={'mmt-fare' + (journey.totalPaise === null ? ' unknown' : '')}>{fare}</p>
          <p className="hint">{classCode} · {quota} · unverified</p>
        </div>
      </div>

      {journey.warnings.length > 0 && (
        <p className="mmt-warn">{journey.warnings[0]}</p>
      )}

      <div className="mmt-card-foot">
        <span className="hint">
          {card.direct ? 'No transfer risk' : card.layovers.map(l => 'Switch at ' + l.code + ' (' + l.label + ')').join(' · ')}
        </span>
        <div className="mmt-card-actions">
          <button type="button" className="secondary" aria-pressed={selected} onClick={onSelect}>
            {selected ? 'Viewing details' : 'View details'}
          </button>
          <button type="button" className="primary" disabled={busy || impossible} onClick={onFollow}>
            {hasActiveWatch ? 'Replace & follow' : 'Follow'}
          </button>
        </div>
      </div>
    </li>
  )
}
