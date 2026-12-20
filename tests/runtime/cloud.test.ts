import test from 'node:test'
import assert from 'node:assert/strict'
import { DynamoDBClient, GetItemCommand, QueryCommand, TransactWriteItemsCommand } from '@aws-sdk/client-dynamodb'
import { incidentTick, apiHandler } from '../../src/runtime/cloud.ts'
import { dynamoStore } from '../../src/runtime/cloud-dynamo.ts'
import { createRuntime } from '../../src/runtime/index.ts'
import { frames, follow, incident } from './scenario.ts'

test('F6 invited accounts partition reads, command retries, inboxes, writes and scheduled work', async () => {
  const client = new DynamoDBClient({ region: 'ap-south-1' })
  const tick = frames[0]!
  const now = Date.parse(tick.now)
  const keys: string[] = []
  Object.defineProperty(client, 'send', {
    value: async (cmd: GetItemCommand | QueryCommand | TransactWriteItemsCommand) => {
      if (cmd instanceof TransactWriteItemsCommand) {
        for (const entry of cmd.input.TransactItems!) {
          const item = entry.Put!.Item!
          keys.push(item.pk!.S!)
          if (item.dueKind) keys.push(item.dueKind.S!)
        }
      } else if (cmd instanceof QueryCommand) {
        const values = cmd.input.ExpressionAttributeValues!
        keys.push((values[':pk'] ?? values[':k'])!.S!)
      } else keys.push(cmd.input.Key!.pk!.S!)
      return {}
    },
  })
  for (const sub of [undefined, 'guest-a', 'guest-b']) {
    keys.length = 0
    const store = dynamoStore('evaluation', client, () => now, null, sub)
    const app = createRuntime({ ...incident, store })
    await app.request('POST', '/v1/follow', follow, tick)
    await store.find('same', now)
    await store.inbox('same', now)
    await store.due(now, false)
    await store.sends(now)
    const prefix = sub ? 'U#' + sub + '#' : ''
    for (const k of ['W#same', 'CMD#' + follow.commandId, 'WATCH', 'SEND'])
      assert.ok(keys.includes(prefix + k))
    assert.ok(keys.every(k => sub ? k.startsWith(prefix) : !k.startsWith('U#')))
  }
  client.destroy()
})

test('F6 the sandbox clock clamps to the authored incident and rejects malformed dates', () => {
  const start = '2026-12-20T00:00:00Z'
  const now = Date.parse(start)
  assert.deepEqual(incidentTick(now), frames[0])
  assert.deepEqual(incidentTick(now - 1, start), frames[0])
  assert.deepEqual(incidentTick(now + 120000, start), frames[2])
  assert.deepEqual(incidentTick(now + 900000, start), frames[7])
  assert.throws(() => incidentTick(now, 'oops'))
})

test('F1 rejects events without API Gateway IAM context before touching storage', async () => {
  const response = await apiHandler({ rawPath: '/v1/stations', rawQueryString: 'q=X' })
  assert.equal(response.statusCode, 403)
})

test('F6 DynamoDB command and watch share one transaction with wall TTL and second-based due keys', async () => {
  const client = new DynamoDBClient({ region: 'us-east-1' })
  const writes: TransactWriteItemsCommand[] = []
  Object.defineProperty(client, 'send', {
    value: async (cmd: GetItemCommand | QueryCommand | TransactWriteItemsCommand) => {
      if (cmd instanceof TransactWriteItemsCommand) writes.push(cmd)
      else if (cmd instanceof QueryCommand) assert.equal(cmd.input.ConsistentRead, true)
      else assert.ok(cmd instanceof GetItemCommand)
      return {}
    },
  })
  const wall = 1800000000000
  const tick = frames[0]!
  const store = dynamoStore('sandbox', client, () => wall, Date.parse(tick.now))
  const app = createRuntime({ ...incident, store })
  await app.request('POST', '/v1/follow', follow, tick)
  assert.equal(writes.length, 1)
  const items = writes[0]!.input.TransactItems!
  assert.equal(items.length, 2)
  const meta = items[0]!.Put!.Item!
  assert.equal(meta.dueKind?.S, 'WATCH')
  assert.equal(Number(meta.dueAt?.N), Math.floor(JSON.parse(meta.payload!.S!).due / 1000))
  assert.equal(items[1]!.Put!.Item!.expiresAt?.N, String(wall / 1000 + 86400))
  for (const item of items) assert.match(item.Put!.ConditionExpression!, /attribute_not_exists/)
  client.destroy()
})
