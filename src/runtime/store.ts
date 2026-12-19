import type { Assessment, Notice, Watch } from '../../contracts/index.ts'

export const minute = 60_000
export const day = minute * 1440

export interface History {
  band?: Assessment['band']
  pending?: { band: Assessment['band'], first: number, last: number, count: number }
  reports?: number[]
  outage?: boolean
  missingSince?: number
  freshSince?: number
  resolved?: boolean
  option?: string
  optionArrival?: number
  platform?: string
  delay?: number
  status?: string
  urgent?: boolean
  occurrence: number
  sent: Partial<Record<Notice['kind'], number>>
}
export interface Meta extends Omit<Watch, 'view' | 'inbox'> {
  // A saved journey record keeps stop and inbox usable during a source outage.
  lastView: Watch['view'] | null
  reassess?: boolean
  history: Record<string, History>
  due: number
  expires: number
  lease: number
  version: number
}

export interface Event {
  watchId: string
  notice: Notice
  attempts: number
  retry: number | null
  version: number
  expires: number
}

export interface Command {
  id: string
  digest: string
  watchId: string
  expires: number
}

// All persistence clocks are epoch milliseconds inside the runtime.
// version is internal CAS state, revision is the client's optimistic lock.
export interface Store {
  find(id: string, now: number): Promise<Meta | undefined>
  command(id: string, now: number): Promise<Command | undefined>
  inbox(id: string, now: number): Promise<Event[]>
  due(now: number, replay: boolean): Promise<Meta[]>
  sends(now: number): Promise<Event[]>
  commit(next: Meta, events: Event[], command?: Command): Promise<boolean>
  saveEvent(next: Event, watchVersion?: number): Promise<boolean>
}

export class MemoryStore implements Store {
  private watches = new Map<string, Meta>()
  private commands = new Map<string, Command>()
  private events = new Map<string, Event>()

  async find(id: string, now: number) {
    const value = this.watches.get(id)
    return value && value.expires > now ? structuredClone(value) : undefined
  }

  async command(id: string, now: number) {
    const value = this.commands.get(id)
    if (value && value.expires <= now) this.commands.delete(id)
    else return structuredClone(value)
    return undefined
  }

  async inbox(id: string, now: number) {
    return structuredClone([...this.events.values()]
      .filter(e => e.watchId === id && e.expires > now)
      .sort((a, b) => Date.parse(b.notice.generatedAt) - Date.parse(a.notice.generatedAt))
      .slice(0, 30))
  }

  async due(now: number, replay: boolean) {
    for (const [id, w] of this.watches) if (w.expires <= now) this.watches.delete(id)
    for (const [id, e] of this.events) if (e.expires <= now) this.events.delete(id)
    for (const [id, c] of this.commands) if (c.expires <= now) this.commands.delete(id)
    return structuredClone([...this.watches.values()]
      .filter(w => w.state === 'active' && w.expires > now && (replay || w.due <= now))
      .sort((a, b) => a.due - b.due).slice(0, 10))
  }

  async sends(now: number) {
    return structuredClone([...this.events.values()]
      .filter(e => e.retry !== null && e.retry <= now && e.expires > now)
      .sort((a, b) => Number(a.retry) - Number(b.retry)).slice(0, 10))
  }

  async commit(next: Meta, events: Event[], command?: Command) {
    if ((this.watches.get(next.id)?.version ?? 0) + 1 !== next.version ||
      (command && this.commands.has(command.id)) ||
      events.some(e => this.events.has(e.notice.id))) return false
    this.watches.set(next.id, structuredClone(next))
    if (command) this.commands.set(command.id, structuredClone(command))
    for (const event of events) this.events.set(event.notice.id, structuredClone(event))
    return true
  }

  async saveEvent(next: Event, watchVersion?: number) {
    if (watchVersion !== undefined && this.watches.get(next.watchId)?.version !== watchVersion) return false
    if (this.events.get(next.notice.id)?.version !== next.version - 1) return false
    this.events.set(next.notice.id, structuredClone(next))
    return true
  }
}
