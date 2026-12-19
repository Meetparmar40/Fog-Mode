import { DatabaseSync } from 'node:sqlite'
import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { day, MemoryStore, type Command, type Event, type Meta, type Store } from './store.ts'

function decode<T>(row: { [key: string]: unknown } | undefined): T | undefined {
  return row ? JSON.parse(String(row.payload)) as T : undefined
}

// One file per local data source. The SQL transaction never spans an await.
export class SQLiteStore implements Store {
  private db: DatabaseSync

  constructor(filename: string) {
    this.db = new DatabaseSync(filename)
    this.db.exec(`
      PRAGMA busy_timeout = 3000;
      PRAGMA journal_mode = WAL;
      CREATE TABLE IF NOT EXISTS watches (
        id TEXT PRIMARY KEY, version INTEGER NOT NULL, due INTEGER,
        expires INTEGER NOT NULL, payload TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS watches_due ON watches(due);
      CREATE TABLE IF NOT EXISTS commands (
        id TEXT PRIMARY KEY, expires INTEGER NOT NULL, payload TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS events (
        id TEXT PRIMARY KEY, watch TEXT NOT NULL, version INTEGER NOT NULL,
        generated INTEGER NOT NULL, retry INTEGER, expires INTEGER NOT NULL, payload TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS events_inbox ON events(watch,generated DESC);
      CREATE INDEX IF NOT EXISTS events_retry ON events(retry);
    `)
  }

  close() {
    this.db.close()
  }

  private transaction(change: () => boolean) {
    this.db.exec('BEGIN IMMEDIATE')
    try {
      const ok = change()
      this.db.exec(ok ? 'COMMIT' : 'ROLLBACK')
      return ok
    } catch (error) {
      this.db.exec('ROLLBACK')
      throw error
    }
  }

  async find(id: string, now: number) {
    return decode<Meta>(this.db.prepare('SELECT payload FROM watches WHERE id=? AND expires>?').get(id, now))
  }

  async command(id: string, now: number) {
    return decode<Command>(this.db.prepare('SELECT payload FROM commands WHERE id=? AND expires>?').get(id, now))
  }

  async inbox(id: string, now: number) {
    return this.db.prepare(`SELECT payload FROM events WHERE watch=? AND expires>?
      ORDER BY generated DESC, id LIMIT 30`).all(id, now).map(row => decode<Event>(row)!)
  }

  async due(now: number, replay: boolean) {
    this.transaction(() => {
      for (const table of ['watches', 'events', 'commands'])
        this.db.prepare(`DELETE FROM ${table} WHERE expires<=?`).run(now)
      return true
    })
    return this.db.prepare('SELECT payload FROM watches WHERE due<=? ORDER BY due,id LIMIT 10')
      .all(replay ? Number.MAX_SAFE_INTEGER : now).map(row => decode<Meta>(row)!)
  }

  async sends(now: number) {
    return this.db.prepare('SELECT payload FROM events WHERE retry<=? AND expires>? ORDER BY retry,id LIMIT 10')
      .all(now, now).map(row => decode<Event>(row)!)
  }

  async commit(w: Meta, events: Event[], command?: Command) {
    return this.transaction(() => {
      const due = w.state === 'active' ? w.due : null
      const saved = w.version === 1
        ? this.db.prepare('INSERT OR IGNORE INTO watches(id,version,due,expires,payload) VALUES(?,?,?,?,?)')
          .run(w.id, w.version, due, w.expires, JSON.stringify(w))
        : this.db.prepare('UPDATE watches SET version=?,due=?,expires=?,payload=? WHERE id=? AND version=?')
          .run(w.version, due, w.expires, JSON.stringify(w), w.id, w.version - 1)
      if (!saved.changes) return false
      if (command) {
        const result = this.db.prepare(`INSERT INTO commands(id,expires,payload) VALUES(?,?,?)
          ON CONFLICT(id) DO UPDATE SET expires=excluded.expires,payload=excluded.payload
          WHERE commands.expires<=?`).run(command.id, command.expires, JSON.stringify(command), command.expires - day)
        if (!result.changes) return false
      }
      for (const event of events) {
        const result = this.db.prepare(`INSERT OR IGNORE INTO events(id,watch,version,generated,retry,expires,payload)
          VALUES(?,?,?,?,?,?,?)`).run(event.notice.id, w.id, event.version, Date.parse(event.notice.generatedAt),
          event.retry, event.expires, JSON.stringify(event))
        if (!result.changes) return false
      }
      return true
    })
  }

  async saveEvent(e: Event, watchVersion?: number) {
    return this.transaction(() => {
      if (watchVersion !== undefined && !this.db.prepare('SELECT id FROM watches WHERE id=? AND version=?')
        .get(e.watchId, watchVersion)) return false
      return !!this.db.prepare('UPDATE events SET version=?,retry=?,payload=? WHERE id=? AND version=?')
        .run(e.version, e.retry, JSON.stringify(e), e.notice.id, e.version - 1).changes
    })
  }
}

export function localStorage(name: 'replay' | 'synthetic') {
  const mode = process.env.FOG_STORE ?? 'sqlite'
  if (mode === 'memory') return { store: new MemoryStore(), close() { } }
  if (mode !== 'sqlite') throw Error('FOG_STORE must be sqlite or memory')
  const directory = join(process.cwd(), 'src', 'runtime', '.local')
  mkdirSync(directory, { recursive: true })
  const store = new SQLiteStore(join(directory, name + '.sqlite'))
  return { store, close: () => store.close() }
}
