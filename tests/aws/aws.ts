// npm run test:aws. Needs Docker and the SAM CLI. Runs the real handlers in Lambda containers
// against DynamoDB Local. Uses fake credentials and never contacts an AWS account.
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { after, before, test } from 'node:test'
import { GetCommand } from '@aws-sdk/lib-dynamodb'
import { api, Watch, type Operation, type ReplyFor } from '../../contracts/index.ts'
import { createRuntime } from '../../src/runtime/index.ts'
import { DynamoStore } from '../../src/runtime/dynamo.ts'
import { frames } from '../../src/runtime/replay.ts'
import { follow, incident } from '../runtime/scenario.ts'
import { bundle, createTable, invokeWatch, startApi, startTable, stopTable, table } from './stack.ts'

let db: Awaited<ReturnType<typeof startTable>>
before(async () => {
  await bundle()
  db = await startTable()
})
after(stopTable)
const fresh = () => ({ ...follow, commandId: randomUUID() })

test('DynamoDB store settles races, retries and expiry the way the local stores do', async () => {
  await createTable(db)
  const store = new DynamoStore(db, table)
  const sent: string[] = []
  const deps = { ...incident, store, publish: async (text: string) => { sent.push(text); return 'accepted' as const } }
  const [one, two] = [createRuntime(deps), createRuntime(deps)]
  const body = { ...fresh(), preferences: { ...follow.preferences, email: true } }
  const [a, b] = (await Promise.all([one, two].map(r => r.request('POST', '/v1/follow', body, frames[0]!)))).map(r => Watch.parse(r))
  assert.equal(a!.id, b!.id)
  await assert.rejects(one.request('POST', '/v1/follow', { ...body, quota: 'TQ' }, frames[0]!), { code: 'CONFLICT' })
  await one.tick(frames[1]!)
  const ticks = await Promise.all([one.tick(frames[2]!), two.tick(frames[2]!)])
  assert.equal(ticks[0].processed + ticks[1].processed, 1)
  assert.equal(sent.length, 1)
  const read = async (i: number) => Watch.parse(await two.request('GET', '/v1/watch', { id: a!.id }, frames[i]!))
  assert.equal((await read(2)).inbox[0]?.delivery, 'accepted')
  const edit = { id: a!.id, revision: (await read(2)).revision, commandId: randomUUID(), action: 'stop' }
  const stops = await Promise.allSettled([one.request('POST', '/v1/edit', edit, frames[2]!),
    two.request('POST', '/v1/edit', { ...edit, commandId: randomUUID() }, frames[2]!)])
  assert.equal(stops.filter(s => s.status === 'fulfilled').length, 1)
  assert.equal((await one.tick(frames[4]!)).processed, 0)
  // A stopped watch leaves the due index, and expiry hides it before TTL deletes it.
  const { Item } = await db.send(new GetCommand({ TableName: table, Key: { pk: 'W#' + a!.id, sk: 'META' } }))
  assert.equal(Item!.dueKind, undefined)
  assert.ok(await store.find(a!.id, Date.parse(frames[2]!.now)))
  assert.equal(await store.find(a!.id, Date.parse(frames[2]!.now) + 2 * 86_400_000), undefined)
})

test('the whole incident runs through API and Watch Lambda containers', async t => {
  await createTable(db)
  const server = await startApi(3055)
  t.after(server.stop)
  async function call<K extends Operation>(key: K, input: object, status = 200): Promise<ReplyFor<K>> {
    const { method, path, output } = api[key]
    const url = 'http://127.0.0.1:3055' + path + (method === 'GET' ? '?' + new URLSearchParams(input as Record<string, string>) : '')
    const reply = await fetch(url, method === 'GET' ? {} :
      { method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(input) })
    const data = await reply.json()
    assert.equal(reply.status, status, JSON.stringify(data).slice(0, 300))
    return (status === 200 ? output.parse(data) : data) as ReplyFor<K>
  }
  const body = fresh()
  const watch = await call('follow', body)
  assert.equal((await call('follow', body)).id, watch.id)
  await call('run', { runId: '99999@2026-12-20' }, 404)
  await call('edit', { id: watch.id }, 400)
  const bands: string[] = []
  const read = () => call('watch', { id: watch.id })
  for (let i = 0; i < frames.length; i++) {
    if (i) {
      const tick = await invokeWatch({ advance: true })
      assert.deepEqual([tick.clock, tick.moved, tick.processed, tick.failed], [frames[i]!.now, true, 1, 0])
    }
    bands.push((await read()).view.baseline!.changes[0]!.band)
  }
  assert.deepEqual(bands, ['safe', 'watch', 'watch', 'unknown', 'high', 'watch', 'safe', 'safe'])
  const before = (await read()).inbox
  const repeat = await invokeWatch({})
  assert.deepEqual([repeat.moved, repeat.processed], [false, 0])
  const inbox = (await read()).inbox
  assert.deepEqual(inbox, before)
  assert.equal(new Set(inbox.map(n => n.id)).size, inbox.length)
  for (const kind of ['risk', 'stale', 'recovered']) assert.ok(inbox.some(n => n.kind === kind), kind)
  assert.equal(inbox.filter(n => n.kind === 'risk').length, 2)
})
