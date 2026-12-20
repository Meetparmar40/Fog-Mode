import type { Watch } from '../../contracts/index.ts'
import { clock, deliveryText, groupNotices, message, number, unreadCount } from './view.ts'

const severityLabel = { critical: 'Critical', warning: 'Warning', info: 'Update' }

interface Props {
  watch: Watch | null
  seen: string | null
  onMarkAllRead: () => void
  onOpenAlert: (alertId: string) => void
  onGoPlan: () => void
}

export function Inbox({ watch, seen, onMarkAllRead, onOpenAlert, onGoPlan }: Props) {
  if (!watch) {
    return (
      <main className="inbox-page">
        <div className="intro">
          <h1>Inbox</h1>
          <p>Follow a trip to collect transfer warnings, delay updates and backup suggestions here.</p>
        </div>
        <div className="empty-card">
          <p>No active trip is being followed on this device.</p>
          <div className="actions">
            <button type="button" className="primary" onClick={onGoPlan}>Plan a journey</button>
          </div>
        </div>
      </main>
    )
  }

  const groups = groupNotices(watch.inbox)
  const unread = unreadCount(watch.inbox, seen, watch.view.runs)

  return (
    <main className="inbox-page">
      <div className="inbox-head">
        <div>
          <h1>Inbox</h1>
          <p className="hint">
            Trip: {watch.legs.map(l => number(l.runId)).join(' → ')} · {watch.inbox.length} {watch.inbox.length === 1 ? 'alert' : 'alerts'}
            {unread > 0 && ' · ' + unread + ' unread'}
          </p>
        </div>
        {unread > 0 && (
          <button type="button" className="secondary" onClick={onMarkAllRead}>Mark all read</button>
        )}
      </div>

      {watch.inbox.length === 0 ? (
        <div className="empty-card">
          <p>Nothing yet. We'll record every alert here even during quiet hours or email failures.</p>
        </div>
      ) : (
        groups.map(group => (
          <section key={group.date} className="inbox-group" aria-label={'Alerts from ' + group.label}>
            <h2>{group.label}</h2>
            <ol className="inbox inbox-full">
              {group.items.map(n => {
                const m = message(n, watch.view)
                return (
                  <li key={n.id} className={'inbox-card ' + n.severity}>
                    <div className="inbox-card-head">
                      <time dateTime={n.generatedAt}>{clock(n.generatedAt)}</time>
                      <span className="sev">{severityLabel[n.severity]}</span>
                      <span className="meta-chip">{deliveryText(n.delivery)}</span>
                      {n.ageMin !== null && <span className="hint">Evidence age {n.ageMin} min</span>}
                    </div>
                    <p className="alert-title">{m.title}</p>
                    {m.backup && (
                      <p className="hint">
                        Backup then: train {number(m.backup.legs[0]!.runId)} at {clock(m.backup.depart)}. Verify ticket before boarding.
                      </p>
                    )}
                    {m.advice && <p className="hint">{m.advice}</p>}
                    {n.reasons.length > 0 && (
                      <ul className="reasons-inline">
                        {n.reasons.slice(0, 2).map((r, i) => <li key={i}>{r}</li>)}
                      </ul>
                    )}
                    <div className="actions">
                      <button type="button" className="link" onClick={() => onOpenAlert(n.id)}>
                        Open current trip view
                      </button>
                    </div>
                  </li>
                )
              })}
            </ol>
          </section>
        ))
      )}
    </main>
  )
}
