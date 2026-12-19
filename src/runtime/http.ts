import { randomUUID } from 'node:crypto'
import { createServer } from 'node:http'
import type { Tick } from '../../contracts/index.ts'
import { Fault, failure, type Runtime } from './index.ts'

export interface HttpInput {
  method: string
  path: string
  query: string
  body: string
  contentType?: string | undefined
  origin?: string | undefined
}
const localOrigins = ['http://localhost:5173', 'http://127.0.0.1:5173']
const limit = 16384
export async function respond(runtime: Runtime, tick: Tick, input: HttpInput, origins: readonly string[] = localOrigins) {
  const requestId = randomUUID()
  const headers: Record<string, string> = {
    'content-type': 'application/json', 'cache-control': 'no-store', 'x-request-id': requestId,
  }
  try {
    const { method, path, query, origin, body, contentType } = input
    if (origin) {
      if (!origins.includes(origin)) throw new Fault('UNAUTHORIZED', 'Origin not allowed')
      headers['access-control-allow-origin'] = origin
      headers.vary = 'Origin'
    }
    if (method === 'OPTIONS') return {
      statusCode: 204, body: '', headers: {
        ...headers, 'access-control-allow-methods': 'GET, POST', 'access-control-allow-headers': 'Content-Type',
      },
    }
    let data: unknown
    if (method === 'POST') {
      if (query || contentType?.split(';')[0]?.trim().toLowerCase() !== 'application/json' ||
        Buffer.byteLength(body) > limit) throw new Fault('INVALID', 'Expected JSON up to 16 KiB')
      try { data = JSON.parse(body) } catch { throw new Fault('INVALID', 'Invalid JSON') }
    } else {
      const p = new URLSearchParams(query)
      if (body || new Set(p.keys()).size !== p.size) throw new Fault('INVALID', 'Invalid query')
      data = Object.fromEntries(p)
    }
    const result = await runtime.request(method, path, data, tick)
    return { statusCode: 200, body: JSON.stringify(result), headers }
  } catch (error) {
    const result = failure(error, requestId)
    if (result.body.retryAfterSec !== null) headers['retry-after'] = String(result.body.retryAfterSec)
    return { statusCode: result.status, headers, body: JSON.stringify(result.body) }
  }
}

export function localServer(runtime: Runtime, clock: () => Tick, origins = localOrigins) {
  return createServer(async (req, res) => {
    try {
      if (!/^(localhost|127\.0\.0\.1)(:\d+)?$/.test(req.headers.host ?? ''))
        throw new Fault('UNAUTHORIZED', 'Invalid host')
      const chunks: Buffer[] = []
      let size = 0
      for await (const chunk of req) {
        size += chunk.length
        if (size > limit) throw new Fault('INVALID', 'Request too large')
        chunks.push(chunk)
      }
      const url = new URL(req.url ?? '/', 'http://localhost')
      const reply = await respond(runtime, clock(), {
        method: req.method ?? '', path: url.pathname, query: url.search,
        origin: req.headers.origin, contentType: req.headers['content-type'],
        body: Buffer.concat(chunks).toString(),
      }, origins)
      res.writeHead(reply.statusCode, reply.headers).end(reply.body)
    } catch (error) {
      const result = failure(error, randomUUID())
      res.writeHead(result.status, { 'content-type': 'application/json' }).end(JSON.stringify(result.body))
    }
  })
}
