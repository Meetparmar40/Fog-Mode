import { DatabaseSync } from 'node:sqlite'
import type { RailTransport as Transport } from '../../contracts/index.ts'
import { Fault } from './index.ts'
import { minute, day } from './store.ts'

const origin = 'https://ir.railcore.tech'
const paths = /^\/v1\/(stations\/search|stations\/[A-Z0-9]{1,6}\/live|fares\/estimate|routes\/trains|trains\/\d{4,6}\/(schedule|live))$/

// Reserve attempts before I/O, including failures and retries. One ledger per account.
// Rolling windows avoid guessing the provider's billing anniversary.
export interface SharedBudget {
  charge(now: number): Promise<number | null>
  pause(until: number): Promise<void>
}

export function providerAccess(key: string, cap: number, file: string, send: Transport = fetch, clock = Date.now,
  shared?: SharedBudget) {
  if (!key.trim() || /[\r\n]/.test(key)) throw Error('Set FOG_RAILCORE_KEY in the server environment')
  if (!Number.isSafeInteger(cap) || cap < 1 || cap > 400)
    throw Error('Set FOG_MAX_PROVIDER_CALLS to an integer from 1 to 400')
  const db = new DatabaseSync(file)
  db.exec(`
    PRAGMA busy_timeout=3000;
    CREATE TABLE IF NOT EXISTS attempts (at INTEGER NOT NULL);
    CREATE INDEX IF NOT EXISTS attempts_at ON attempts(at);
    CREATE TABLE IF NOT EXISTS pause (id INTEGER PRIMARY KEY, until_ms INTEGER NOT NULL);
  `)
  const pause = (until: number) => db.prepare(`INSERT INTO pause VALUES(1,?)
    ON CONFLICT(id) DO UPDATE SET until_ms=max(until_ms,excluded.until_ms)`).run(until)
  const windows = [[minute,48],[day,80],[31*day,Math.min(cap,400)]] as const
  function blocked(now: number) {
    const until = Number(db.prepare('SELECT until_ms FROM pause WHERE id=1').get()?.until_ms ?? 0)
    return until > now
  }
  function exhausted(now: number) {
    return blocked(now) || windows.some(([width,limit]) =>
      Number(db.prepare('SELECT COUNT(*) AS n FROM attempts WHERE at>?').get(now-width)?.n) >= limit)
  }

  let unauthorized = false
  // Preflight for the rail adapter. Charge atomically only on a real cache miss.
  async function reserve(_now: string, source: string) {
    return source === 'railcore' && !unauthorized && !exhausted(clock())
  }
  function charge() {
    if (unauthorized) return false
    const now = clock()
    db.exec('BEGIN IMMEDIATE')
    try {
      db.prepare('DELETE FROM attempts WHERE at<=?').run(now-31*day)
      const allowed = !exhausted(now)
      if (allowed) db.prepare('INSERT INTO attempts VALUES(?)').run(now)
      db.exec('COMMIT')
      return allowed
    } catch (error) {
      db.exec('ROLLBACK')
      throw error
    }
  }
  function retryAfter(now: number): number | null {
    let until = Number(db.prepare('SELECT until_ms FROM pause WHERE id=1').get()?.until_ms ?? 0)
    for (const [width, limit] of windows) {
      const row = db.prepare('SELECT at FROM attempts WHERE at>? ORDER BY at DESC LIMIT 1 OFFSET ?')
        .get(now - width, limit - 1)
      if (row?.at !== undefined) until = Math.max(until, Number(row.at) + width)
    }
    return until > now ? Math.max(1, Math.ceil((until - now) / 1000)) : null
  }
  function unavailable() {
    const now = clock()
    if (!unauthorized && exhausted(now))
      return new Fault('LIMIT','RailCore request budget reached',null,retryAfter(now))
    return new Fault('UNAVAILABLE',unauthorized ? 'RailCore rejected server credentials' : 'RailCore unavailable')
  }
  const transport: Transport = async (url,init) => {
    if (url.origin !== origin || !paths.test(url.pathname) || url.username || url.password ||
      (init.method && init.method !== 'GET')) throw new Fault('INVALID','Invalid railway request')
    if (!charge()) throw unavailable()
    if (shared) {
      const until = await shared.charge(clock())
      if (until !== null) {
        pause(until)
        throw unavailable()
      }
    }
    const response = await send(url,{
      method: 'GET', signal: init.signal ?? AbortSignal.timeout(8000), redirect: 'error',
      headers: { 'X-RailCore-Key': key.trim(), Accept: 'application/json' },
    })
    const now = clock()
    const header = (name: string) => response.headers.get(name)
    const optional = url.pathname === '/v1/fares/estimate' || /^\/v1\/stations\/[^/]+\/live$/.test(url.pathname)
    if (response.status === 401 || (response.status === 403 && !optional)) unauthorized = true
    if (response.status === 429 || (response.status === 503 && header('Retry-After'))) {
      const after = header('Retry-After') ?? ''
      const reset = /^\d+$/.test(after) ? now + Number(after)*1000 : Date.parse(after)
      pause(Number.isFinite(reset) && reset > now ? reset : now + minute)
    }
    for (const [prefix,width] of [['RateLimit',minute],['RateLimit-Day',day],['Credits',31*day]] as const) {
      const remaining = header('X-RailCore-'+prefix+'-Remaining')
      const limit = header('X-RailCore-'+prefix+'-Limit')
      const rem = remaining !== null && remaining.trim() !== '' ? Number(remaining) : NaN
      if (!Number.isFinite(rem) || rem > Math.floor(Number(limit ?? 0)*0.2)) continue
      const reset = Number(header('X-RailCore-'+prefix+'-Reset'))*1000
      pause(reset > now ? reset : now + width)
    }
    if (shared) {
      const until = Number(db.prepare('SELECT until_ms FROM pause WHERE id=1').get()?.until_ms ?? 0)
      if (unauthorized || until > now) await shared.pause(unauthorized ? now + day : until)
    }
    return response
  }

  async function query(path: 'stations/search' | 'routes/trains' | 'fares/estimate' | `stations/${string}/live`, params: Record<string,string>) {
    const url = new URL('/v1/'+path,origin)
    url.search = new URLSearchParams(params).toString()
    try {
      const res = await transport(url,{})
      if (!res.ok) {
        await res.body?.cancel()
        if (res.status === 404) throw new Fault('MISSING','Railway record not found')
        if (res.status === 422) throw new Fault('INFEASIBLE','Unsupported train or journey date')
        throw unavailable()
      }
      return await res.json() as unknown
    } catch (e) {
      if (e instanceof Fault) throw e
      throw new Fault('UNAVAILABLE','RailCore request failed')
    }
  }
  return { transport, reserve, query, unavailable, clock, close: () => db.close() }
}
export type Access = ReturnType<typeof providerAccess>
