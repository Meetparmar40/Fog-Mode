import { createClient } from './api.ts'
import { session } from './session.ts'

const origin = import.meta.env.VITE_PERSONAL_API
export const call = origin ? createClient(async (path, init) => {
  const headers = new Headers(init.headers)
  headers.set('Authorization', 'Bearer ' + session.token)
  const reply = await fetch(origin + path, { ...init, headers, redirect: 'error', cache: 'no-store' })
  if (reply.status === 401) location.reload()
  return reply
}) : createClient()
export const demo = import.meta.env.VITE_DEMO === '1'

// Storage can be blocked in private windows. The page still works, it just forgets on reload.
export const memory = {
  get(key: string) {
    try { return localStorage.getItem(session.storagePrefix + key) } catch { return null }
  },
  set(key: string, value: string | null) {
    try {
      if (value === null) localStorage.removeItem(session.storagePrefix + key)
      else localStorage.setItem(session.storagePrefix + key, value)
    } catch { /* nothing to keep */ }
  },
}

// One id per distinct command, kept across retries so a lost reply cannot act twice.
export function commandIds() {
  let last = { body: '', id: '' }
  return (body: unknown) => {
    const text = JSON.stringify(body)
    if (last.body !== text) last = { body: text, id: crypto.randomUUID() }
    return last.id
  }
}
