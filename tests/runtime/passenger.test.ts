import test from 'node:test'
import assert from 'node:assert/strict'
import { once } from 'node:events'
import { passengerServer, type OperationRequest } from '../../src/runtime/passenger.ts'

test('private launcher only forwards typed same-origin v1 requests', async t => {
  const requests: OperationRequest[] = []
  const server = passengerServer(Buffer.from('private app'), async request => {
    requests.push(request)
    return Response.json({ source: 'synthetic', stations: [] })
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  t.after(() => { server.close() })
  const address = server.address()
  assert.ok(address && typeof address !== 'string')
  const base = 'http://127.0.0.1:' + address.port
  const headers = { 'sec-fetch-site': 'same-origin' }
  const lookup = base + '/v1/stations?q=KPJ'
  assert.equal(await (await fetch(base)).text(), 'private app')
  assert.equal((await fetch(lookup)).status, 403)
  assert.equal((await fetch(lookup, { headers: { ...headers, origin: 'https://example.org' } })).status, 403)
  assert.equal((await fetch(base + '/other', { headers })).status, 404)
  assert.equal((await fetch(lookup + '&q=MDV', { headers })).status, 400)
  const post = { method: 'POST', headers: { ...headers, origin: base, 'content-type': 'application/json' } }
  assert.equal((await fetch(base + '/v1/edit', { ...post, body: '{}' })).status, 400)
  assert.equal((await fetch(base + '/v1/edit', { ...post, body: 'x'.repeat(16385) })).status, 413)
  assert.equal(requests.length, 0)
  assert.equal((await fetch(lookup, { headers })).status, 200)
  assert.deepEqual(requests, [{ path: '/v1/stations', method: 'GET', query: { q: 'KPJ' } }])
})
