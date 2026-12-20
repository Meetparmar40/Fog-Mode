import { api, Problem, type Operation, type ReplyFor, type RequestFor } from '../../contracts/index.ts'

export type Code = Problem['code'] | 'OFFLINE'
export class Failure extends Error {
  code: Code
  field: string | null
  retryAfterSec: number | null
  constructor(code: Code, message = '', field: string | null = null, retryAfterSec: number | null = null) {
    super(message)
    this.code = code
    this.field = field
    this.retryAfterSec = retryAfterSec
  }
}

type Fetcher = (url: string, init: RequestInit) => Promise<Response>
const jitter = () => new Promise<void>(done => setTimeout(done, 200 + Math.random() * 300))

export function createClient(send: Fetcher = (url, init) => fetch(url, init), pause = jitter) {
  return async function call<K extends Operation>(key: K, input: RequestFor<K>, signal?: AbortSignal): Promise<ReplyFor<K>> {
    const { method, path, output } = api[key]
    const query = method === 'GET' ? '?' + new URLSearchParams(input as Record<string, string>) : ''
    const init: RequestInit = {
      method, ...(signal ? { signal } : {}),
      ...(method === 'POST' ? { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(input) } : {}),
    }
    let response: Response | undefined
    // Reads get one more try when the network drops. Writes are retried by the passenger with the same command id.
    for (let tries = method === 'GET' ? 2 : 1; !response; tries--) {
      try {
        response = await send(path + query, init)
      } catch (error) {
        if (signal?.aborted) throw error
        if (tries <= 1) throw new Failure('OFFLINE')
        await pause()
      }
    }
    let body: unknown
    try {
      body = await response.json()
    } catch (error) {
      if (signal?.aborted) throw error
      throw new Failure('OFFLINE')
    }
    if (!response.ok) {
      const problem = Problem.safeParse(body)
      if (!problem.success) throw new Failure('OFFLINE')
      const { code, message, field, retryAfterSec } = problem.data
      throw new Failure(code, message, field, retryAfterSec)
    }
    const parsed = output.safeParse(body)
    if (!parsed.success) throw new Failure('INTERNAL', 'Unexpected reply')
    return parsed.data as ReplyFor<K>
  }
}
export type Client = ReturnType<typeof createClient>

export function explain(error: unknown) {
  if (!(error instanceof Failure)) return 'Something went wrong on this page. Reload and try again.'
  switch (error.code) {
    case 'OFFLINE': return 'Can\'t reach Fog Mode. Check your connection and try again.'
    case 'LIMIT': {
      const sec = error.retryAfterSec
      const wait = sec === null ? 'later.'
        : sec <= 60 ? 'in a minute.'
          : sec < 3600 ? 'in ' + Math.ceil(sec / 60) + ' minutes.'
            : sec < 86_400 ? (() => { const h = Math.ceil(sec / 3600); return 'in ' + h + (h === 1 ? ' hour.' : ' hours.') })()
              : (() => { const d = Math.ceil(sec / 86_400); return 'in ' + d + (d === 1 ? ' day.' : ' days.') })()
      return 'Railway lookups are used up for now. Try again ' + wait
    }
    case 'UNAVAILABLE': return 'The railway feed isn\'t answering. Try again in a minute.'
    case 'CONFLICT': return 'This trip changed somewhere else. We\'ve loaded the latest. Try again.'
    case 'MISSING': return 'We couldn\'t find that. Check the train numbers and dates.'
    case 'INVALID': return error.field === 'cursor'
      ? 'This search expired or the filters changed. Restart the search to load fresh results.'
      : 'Something in the form isn\'t right. Check the numbers and dates.'
    case 'INFEASIBLE': return error.message || 'These trains don\'t connect.'
    default: return 'Fog Mode hit a problem. Try again.'
  }
}
