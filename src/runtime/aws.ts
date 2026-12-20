// Lambda entry points. Simulation only: live RailCore needs an approved key store and a shared quota first.
import { GetCommand, PutCommand, type DynamoDBDocumentClient } from '@aws-sdk/lib-dynamodb'
import { Tick } from '../../contracts/index.ts'
import { assess } from '../rail/index.ts'
import { plan } from '../planner/index.ts'
import { createBackend } from './host.ts'
import { connect, DynamoStore } from './dynamo.ts'
import { frames, storySource } from './replay.ts'

export interface HttpEvent {
  rawPath: string
  rawQueryString?: string
  headers?: Record<string, string | undefined>
  body?: string
  isBase64Encoded?: boolean
  requestContext: { http: { method: string } }
}
export interface WatchEvent { advance?: boolean }

// The replay clock lives in the table because separate containers must agree on the time.
const clockKey = { pk: 'CLOCK', sk: 'STATE' }
export async function readClock(db: DynamoDBDocumentClient, table: string) {
  const { Item } = await db.send(new GetCommand({ TableName: table, Key: clockKey, ConsistentRead: true }))
  return Item ? Tick.parse({ now: Item.now, frame: Item.frame }) : frames[0]!
}
export async function advanceClock(db: DynamoDBDocumentClient, table: string) {
  const current = await readClock(db, table)
  const next = frames[current.frame! + 1]
  if (!next) return { tick: current, moved: false }
  await db.send(new PutCommand({
    TableName: table, Item: { ...clockKey, ...next },
    ConditionExpression: 'attribute_not_exists(pk) OR #f = :before',
    ExpressionAttributeNames: { '#f': 'frame' }, ExpressionAttributeValues: { ':before': current.frame },
  }))
  return { tick: next, moved: true }
}

export function handlers(db: DynamoDBDocumentClient, table: string, origins: string[] = []) {
  const backend = (tick: Tick) => createBackend(
    { source: storySource(), assess, plan, store: new DynamoStore(db, table) }, { clock: () => tick, origins })
  return {
    async http(event: HttpEvent) {
      const { body = '' } = event
      // The cloud lowercases header names and the local emulator does not.
      const headers = Object.fromEntries(Object.entries(event.headers ?? {}).map(([k, v]) => [k.toLowerCase(), v]))
      return backend(await readClock(db, table)).http({
        method: event.requestContext.http.method, path: event.rawPath, query: event.rawQueryString ?? '',
        body: event.isBase64Encoded ? Buffer.from(body, 'base64').toString() : body,
        contentType: headers['content-type'], origin: headers.origin,
      })
    },
    // The schedule sends no advance flag, so a timer alone can never move the story.
    async watch(event: WatchEvent) {
      const { tick, moved } = event.advance === true ? await advanceClock(db, table)
        : { tick: await readClock(db, table), moved: false }
      const counts = await backend(tick).monitor(tick)
      console.log(JSON.stringify({ event: 'tick', clock: tick.now.slice(11, 16), moved, ...counts }))
      return { clock: tick.now, moved, ...counts }
    },
  }
}

let shared: ReturnType<typeof handlers> | undefined
function ready() {
  if (process.env.FOG_SOURCE !== 'synthetic') throw Error('Only the simulated trip runs on Lambda')
  if (!process.env.FOG_TABLE) throw Error('FOG_TABLE is required')
  return shared ??= handlers(connect(), process.env.FOG_TABLE,
    (process.env.FOG_ORIGINS ?? '').split(',').filter(Boolean))
}
export const api = (event: HttpEvent) => ready().http(event)
export const watch = (event: WatchEvent) => ready().watch(event)
