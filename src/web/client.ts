import { createClient } from './api.ts'

export const call = createClient()
export const demo = import.meta.env.VITE_DEMO === '1'

// Storage can be blocked in private windows. The page still works, it just forgets on reload.
export const memory = {
  get(key: string) {
    try { return localStorage.getItem('fog.' + key) } catch { return null }
  },
  set(key: string, value: string | null) {
    try {
      if (value === null) localStorage.removeItem('fog.' + key)
      else localStorage.setItem('fog.' + key, value)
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
