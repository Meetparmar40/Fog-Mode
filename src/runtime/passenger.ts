import { createServer } from 'node:http'
import { api, Problem } from '../../contracts/index.ts'

export interface OperationRequest {
  path: string
  method: 'GET' | 'POST'
  query: Record<string, string>
  body?: string
}

export function passengerServer(html: Buffer, send: (request: OperationRequest) => Promise<Response>) {
  const server = createServer(async (req, res) => {
    const host = '127.0.0.1:' + req.socket.localPort
    const origin = 'http://' + host
    const reject = (status: number) => { res.writeHead(status).end() }
    res.setHeader('Cache-Control', 'no-store')
    res.setHeader('X-Content-Type-Options', 'nosniff')
    res.setHeader('Referrer-Policy', 'no-referrer')
    res.setHeader('Content-Security-Policy', "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; connect-src 'self'; img-src data:; frame-ancestors 'none'; base-uri 'none'; form-action 'none'")
    if (req.headers.host !== host || (req.headers.origin && req.headers.origin !== origin))
      return reject(403)
    if (req.method === 'GET' && req.url === '/') {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' }).end(html)
      return
    }
    if (req.headers['sec-fetch-site'] !== 'same-origin') return reject(403)
    const [path, rawQuery = ''] = (req.url ?? '').split(/\?(.*)/s)
    const op = Object.values(api).find(o => o.path === path && o.method === req.method)
    if (!op) return reject(404)
    try {
      let data: unknown
      let query: Record<string, string> = {}
      if (op.method === 'POST') {
        if (rawQuery || req.headers.origin !== origin ||
          req.headers['content-type']?.split(';')[0]?.trim().toLowerCase() !== 'application/json') return reject(400)
        let size = 0
        const chunks: Buffer[] = []
        for await (const chunk of req) {
          size += chunk.length
          if (size > 16384) return reject(413)
          chunks.push(chunk)
        }
        try { data = JSON.parse(Buffer.concat(chunks).toString()) } catch { return reject(400) }
      } else {
        const params = new URLSearchParams(rawQuery)
        if (params.size !== new Set(params.keys()).size) return reject(400)
        query = Object.fromEntries(params)
        data = query
      }
      const input = op.input.safeParse(data)
      if (!input.success) return reject(400)
      const upstream = await send({
        method: op.method, path: op.path, query,
        ...(op.method === 'POST' && { body: JSON.stringify(input.data) }),
      })
      const payload = (upstream.ok ? op.output : Problem).safeParse(await upstream.json())
      if (!payload.success) return reject(502)
      res.writeHead(upstream.status, { 'Content-Type': 'application/json' }).end(JSON.stringify(payload.data))
    } catch {
      reject(502)
    }
  })
  return server
}
