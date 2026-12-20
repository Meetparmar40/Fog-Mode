import { DynamoDBClient, GetItemCommand, PutItemCommand } from '@aws-sdk/client-dynamodb'
import { GetParameterCommand, SSMClient } from '@aws-sdk/client-ssm'
import { z } from 'zod'
import { assess, createSource } from '../rail/index.ts'
import { plan } from '../planner/index.ts'
import { createRuntime } from './index.ts'
import { respond } from './http.ts'
import { currentTick } from './host.ts'
import { coverage } from './coverage.ts'
import { providerAccess, type SharedBudget } from './provider.ts'
import { day, minute } from './store.ts'
import { dynamoStore } from './cloud-dynamo.ts'

const client = new DynamoDBClient({ maxAttempts: 2 })
const ledger = z.strictObject({
  attempts: z.array(z.int().nonnegative()).max(400), until: z.int().nonnegative(),
})
type Ledger = z.infer<typeof ledger>

// A single conditional write reserves all rolling windows before any provider I/O.
export function reserveAttempt(data: Ledger, now: number) {
  data.attempts = data.attempts.filter(t => t > now - 31 * day).sort((a, b) => b - a)
  for (const [width, limit] of [[minute, 48], [day, 80], [31 * day, 100]] as const) {
    const oldest = data.attempts[limit - 1]
    if (oldest !== undefined) data.until = Math.max(data.until, oldest + width)
  }
  if (data.until > now) return data.until
  data.attempts.push(now)
  return null
}

function sharedBudget(TableName: string): SharedBudget {
  const Key = { pk: { S: 'BUDGET#railcore' }, sk: { S: 'STATE' } }
  async function change(update: (data: Ledger) => number | null) {
    for (let i = 0; i < 6; i++) {
      const { Item } = await client.send(new GetItemCommand({ TableName, Key, ConsistentRead: true }))
      const rev = z.coerce.number().int().positive().parse(Item?.rev?.N)
      const data = ledger.parse(JSON.parse(Item?.payload?.S ?? 'null'))
      const blocked = update(data)
      if (blocked !== null) return blocked
      try {
        await client.send(new PutItemCommand({
          TableName, Item: { ...Key, rev: { N: String(rev + 1) }, payload: { S: JSON.stringify(data) } },
          ConditionExpression: 'rev = :rev', ExpressionAttributeValues: { ':rev': { N: String(rev) } },
        }))
        return null
      } catch (e) {
        if (!(e instanceof Error && e.name === 'ConditionalCheckFailedException')) throw e
      }
    }
    throw Error('Budget unavailable')
  }
  return {
    charge: now => change(data => reserveAttempt(data, now)),
    async pause(until) {
      await change(data => {
        data.until = Math.max(data.until, until)
        return null
      })
    },
  }
}

async function initialize(table: string, guest?: string) {
  const result = await new SSMClient({ maxAttempts: 2 }).send(new GetParameterCommand({
    Name: '/fog-mode/live/railcore', WithDecryption: true,
  }))
  const key = z.string().min(1).parse(result.Parameter?.Value)
  const access = providerAccess(key, 100, ':memory:', fetch, Date.now, sharedBudget(table))
  const source = coverage(access, (transport, permissions, reserve = access.reserve) =>
    createSource({ source: 'railcore', transport, permissions, reserve }))
  const store = dynamoStore(table, client, Date.now, null, guest)
  return { runtime: createRuntime({ source, assess, plan, store }), close: access.close, started: Date.now() }
}

function guests() {
  return z.array(z.guid()).max(2).parse(process.env.GUEST_SUBS?.split(',').filter(Boolean) ?? [])
}

const runtimes = new Map<string, Awaited<ReturnType<typeof initialize>>>()
async function live(sub: string) {
  let cached = runtimes.get(sub)
  if (cached && Date.now() - cached.started >= 50 * minute) {
    cached.close()
    runtimes.delete(sub)
    cached = undefined
  }
  if (!cached) {
    cached = await initialize(z.string().min(1).parse(process.env.WATCH_TABLE),
      sub === process.env.OWNER_SUB ? undefined : sub)
    runtimes.set(sub, cached)
  }
  return cached.runtime
}

const gateway = z.object({
  requestContext: z.object({
    http: z.object({ method: z.string() }),
    authorizer: z.object({ jwt: z.object({ claims: z.object({
      sub: z.string().min(1), token_use: z.literal('access'),
    }) }) }),
  }),
  rawPath: z.string(), rawQueryString: z.string(), headers: z.record(z.string(), z.string()),
  body: z.string().optional(), isBase64Encoded: z.boolean(),
})

export async function apiHandler(event: unknown) {
  const parsed = gateway.safeParse(event)
  if (!parsed.success) return { statusCode: 403, body: '' }
  const sub = parsed.data.requestContext.authorizer.jwt.claims.sub
  if (sub !== process.env.OWNER_SUB && !guests().includes(sub)) return { statusCode: 403, body: '' }
  const { requestContext, rawPath, rawQueryString, headers, body = '', isBase64Encoded } = parsed.data
  try {
    return await respond(await live(sub), currentTick(), {
      method: requestContext.http.method, path: rawPath, query: rawQueryString,
      origin: headers.origin, contentType: headers['content-type'],
      body: isBase64Encoded ? Buffer.from(body, 'base64').toString() : body,
    }, [z.string().min(1).parse(process.env.SITE)])
  } catch {
    return { statusCode: 503, body: '' }
  }
}

export async function watchHandler() {
  const users = new Set([z.string().min(1).parse(process.env.OWNER_SUB), ...guests()])
  const tick = currentTick()
  const results = await Promise.allSettled([...users].map(async sub => (await live(sub)).tick(tick)))
  let processed = 0
  for (const result of results) {
    if (result.status === 'rejected' || result.value.failed) throw Error('Watch evaluation failed')
    processed += result.value.processed
  }
  return { processed, failed: 0 }
}
