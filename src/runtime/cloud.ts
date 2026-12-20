import { DynamoDBClient } from '@aws-sdk/client-dynamodb'
import { z } from 'zod'
import { assess } from '../rail/index.ts'
import { plan } from '../planner/index.ts'
import { createRuntime } from './index.ts'
import { respond } from './http.ts'
import { dynamoStore } from './cloud-dynamo.ts'
import { frames, storySource } from './replay.ts'

const client = new DynamoDBClient({ maxAttempts: 2 })
const source = storySource()

// An optional bounded rehearsal advances one fictional frame per minute.
// Only the deployment operator can change its start time.
export function incidentTick(now: number, start?: string) {
  const elapsed = start ? now - Date.parse(start) : 0
  if (!Number.isFinite(elapsed)) throw Error('Invalid rehearsal start')
  const frame = Math.min(frames.length - 1, Math.max(0, Math.floor(elapsed / 60000)))
  return { ...frames[frame]! }
}

function sandbox(now: number) {
  const table = z.string().min(1).parse(process.env.WATCH_TABLE)
  const tick = incidentTick(now, process.env.REHEARSAL_START)
  const store = dynamoStore(table, client, Date.now, Date.parse(tick.now))
  return { tick, runtime: createRuntime({ source, assess, plan, store }) }
}

const gateway = z.object({
  requestContext: z.object({
    http: z.object({ method: z.string() }),
    authorizer: z.object({ iam: z.object({ accountId: z.string() }) }),
  }),
  rawPath: z.string(), rawQueryString: z.string(),
  headers: z.record(z.string(), z.string()),
  body: z.string().optional(), isBase64Encoded: z.boolean(),
})

export async function apiHandler(event: unknown) {
  const request = gateway.safeParse(event)
  if (!request.success || request.data.requestContext.authorizer.iam.accountId !== process.env.OWNER_ACCOUNT)
    return { statusCode: 403, body: '' }
  const { headers, requestContext, rawPath, rawQueryString, body = '', isBase64Encoded } = request.data
  const { tick, runtime } = sandbox(Date.now())
  return respond(runtime, tick, {
    method: requestContext.http.method, path: rawPath, query: rawQueryString,
    body: isBase64Encoded ? Buffer.from(body, 'base64').toString('utf8') : body,
    contentType: headers['content-type'], origin: headers.origin,
  })
}

export async function watchHandler(event: unknown) {
  const { time } = z.strictObject({ time: z.iso.datetime({ offset: true }) }).parse(event)
  const { runtime, tick } = sandbox(Date.parse(time))
  const result = await runtime.tick(tick)
  console.info(JSON.stringify({ action: 'watch', ...result }))
  if (result.failed) throw Error('Watch evaluation failed')
  return result
}
