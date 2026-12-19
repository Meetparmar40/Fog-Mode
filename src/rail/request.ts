import type { SourceOptions } from '../../contracts/index.ts'
import { minute } from './snapshot.ts'

// Runtime supplies a server-authenticated fetch and handles shared account limits.
export type Transport = (url: URL, init: RequestInit) => Promise<Response>
export type ProviderErrorCode = 'paused' | 'budget' | 'timeout' | 'http' | 'transport'
export class ProviderError extends Error {
  code: ProviderErrorCode
  status: number | undefined
  constructor(code: ProviderErrorCode, message: string, status?: number) {
    super(message)
    this.code = code
    this.status = status
  }
}

export function requests(reserve: SourceOptions['reserve'], send: Transport, jitter = Math.random, timeoutMs = 2000) {
  let blockedUntil = 0
  let timeouts = 0
  let probing = false
  const pause = (ms: number) => new Promise(resolve => setTimeout(resolve, ms))

  async function attempt(url: URL, now: string) {
    const ms = Date.parse(now)
    if (ms < blockedUntil || probing) throw new ProviderError('paused', 'Provider paused')
    const probe = timeouts >= 3
    if (probe) probing = true
    try {
      if (!await reserve(now, 'railcore') || ms < blockedUntil)
        throw new ProviderError('budget', 'Provider budget unavailable')
      const controller = new AbortController()
      let timer: ReturnType<typeof setTimeout> | undefined
      async function read() {
        const response = await send(url, { signal: controller.signal, redirect: 'error' })
        controller.signal.throwIfAborted()
        const status = response.status
        if (status === 401 || status === 403) blockedUntil = Infinity
        const retry = response.headers.get('Retry-After')
        if (status === 429 || (status >= 500 && retry)) {
          const reset = retry && /^\d+$/.test(retry) ? ms + Number(retry) * 1000 : Date.parse(retry ?? '')
          blockedUntil = Math.max(blockedUntil, Number.isFinite(reset) ? reset : Infinity)
        }
        if (!response.ok) {
          void response.body?.cancel().catch(() => undefined)
          return { status, retry, body: null }
        }
        const body: unknown = await response.json()
        return { status, retry, body }
      }
      try {
        const timeout = new Promise<never>((_, reject) => {
          timer = setTimeout(() => {
            controller.abort()
            reject(new ProviderError('timeout', 'Provider timed out'))
          }, timeoutMs)
        })
        const result = await Promise.race([read(), timeout])
        timeouts = 0
        return { ...result, probe }
      } catch {
        if (controller.signal.aborted) {
          if (++timeouts >= 3) blockedUntil = Math.max(blockedUntil, ms + 5 * minute)
          throw new ProviderError('timeout', 'Provider read failed')
        }
        timeouts = 0
        throw new ProviderError('transport', 'Provider read failed')
      } finally {
        clearTimeout(timer)
      }
    } finally {
      if (probe) probing = false
    }
  }

  return async (number: string, day: string, kind: 'schedule' | 'live', now: string) => {
    const url = new URL('https://ir.railcore.tech/v1/trains/' + number + '/' + kind)
    if (kind === 'schedule') url.searchParams.set('include_intermediate', 'true')
    else url.searchParams.set('date', day)
    let response = await attempt(url, now)
    if (!response.probe && !response.retry && [500, 502, 503, 504].includes(response.status)) {
      await pause(50 + Math.floor(jitter() * 150))
      response = await attempt(url, now)
    }
    if (response.status !== 200)
      throw new ProviderError('http', 'Provider HTTP ' + response.status, response.status)
    return response.body
  }
}
