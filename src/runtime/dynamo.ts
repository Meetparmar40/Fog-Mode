import { ConditionalCheckFailedException, DynamoDBClient, TransactionCanceledException } from '@aws-sdk/client-dynamodb'
import { DynamoDBDocumentClient, GetCommand, QueryCommand, TransactWriteCommand, type TransactWriteCommandInput } from '@aws-sdk/lib-dynamodb'
import { day, type Command, type Event, type Meta, type Store } from './store.ts'

// One table, as laid out in docs/03. Records travel as JSON, keys and conditions as attributes.
type Item = Record<string, unknown>
type Writes = NonNullable<TransactWriteCommandInput['TransactItems']>
const limit = 10
const seconds = (ms: number) => Math.floor(ms / 1000)
const watchKey = (id: string) => ({ pk: 'W#' + id, sk: 'META' })
const commandKey = (id: string) => ({ pk: 'CMD#' + id, sk: 'RESULT' })
const eventKey = (e: Event) => ({
  pk: 'W#' + e.watchId, sk: 'E#' + String(Date.parse(e.notice.generatedAt)).padStart(15, '0') + '#' + e.notice.id,
})
function decode<T extends { expires: number }>(item: Item | undefined, now: number): T | undefined {
  if (!item) return undefined
  const value = JSON.parse(String(item.payload)) as T
  // TTL can delete days late, so expiry is always checked on read.
  return value.expires > now ? value : undefined
}

// Inside local containers the endpoint is the table on a private network. A missing or cloud
// endpoint there would mean touching a real account, so it stops instead.
export function connect(env: NodeJS.ProcessEnv = process.env) {
  const endpoint = env.FOG_DYNAMODB_ENDPOINT || undefined
  const local = env.AWS_SAM_LOCAL === 'true' || env.FOG_LOCAL === 'true'
  if (local && (!endpoint || /amazonaws|\.aws\b/i.test(endpoint))) throw Error('Local runs need a local DynamoDB endpoint')
  return DynamoDBDocumentClient.from(new DynamoDBClient({
    maxAttempts: 3,
    ...(endpoint ? { endpoint, region: 'us-east-1', credentials: { accessKeyId: 'local', secretAccessKey: 'local' } } : {}),
  }), { marshallOptions: { removeUndefinedValues: true } })
}

export class DynamoStore implements Store {
  private db: DynamoDBDocumentClient
  private table: string

  constructor(db: DynamoDBDocumentClient, table: string) {
    this.db = db
    this.table = table
  }

  private async read<T extends { expires: number }>(Key: Item, now: number) {
    const { Item } = await this.db.send(new GetCommand({ TableName: this.table, Key, ConsistentRead: true }))
    return decode<T>(Item, now)
  }

  // False means somebody else got there first. Anything else is a real failure.
  private async write(TransactItems: Writes) {
    try {
      await this.db.send(new TransactWriteCommand({ TransactItems }))
      return true
    } catch (error) {
      if (error instanceof ConditionalCheckFailedException) return false
      if (error instanceof TransactionCanceledException) {
        const codes = (error.CancellationReasons ?? []).map(r => r.Code).filter(c => c && c !== 'None')
        if (codes.length && codes.every(c => c === 'ConditionalCheckFailed' || c === 'TransactionConflict')) return false
      }
      throw error
    }
  }

  find(id: string, now: number) {
    return this.read<Meta>(watchKey(id), now)
  }

  command(id: string, now: number) {
    return this.read<Command>(commandKey(id), now)
  }

  async inbox(id: string, now: number) {
    const events: Event[] = []
    let start: Item | undefined
    do {
      const page = await this.db.send(new QueryCommand({
        TableName: this.table, ConsistentRead: true, ScanIndexForward: false, Limit: 30,
        KeyConditionExpression: 'pk = :pk AND begins_with(sk, :e)',
        ExpressionAttributeValues: { ':pk': 'W#' + id, ':e': 'E#' },
        ...(start ? { ExclusiveStartKey: start } : {}),
      }))
      for (const item of page.Items ?? []) {
        const event = decode<Event>(item, now)
        if (event) events.push(event)
      }
      start = page.LastEvaluatedKey
    } while (start && events.length < 30)
    return events.slice(0, 30)
  }

  // The index is a hint that can lag. The base record decides.
  private async overdue<T extends { expires: number }>(kind: 'WATCH' | 'SEND', now: number, all: boolean, ready: (value: T) => boolean) {
    const found: T[] = []
    let start: Item | undefined
    do {
      const page = await this.db.send(new QueryCommand({
        TableName: this.table, IndexName: 'Due', Limit: limit,
        KeyConditionExpression: 'dueKind = :kind' + (all ? '' : ' AND dueAt <= :now'),
        ExpressionAttributeValues: { ':kind': kind, ...(all ? {} : { ':now': seconds(now) }) },
        ...(start ? { ExclusiveStartKey: start } : {}),
      }))
      const rows = await Promise.all((page.Items ?? []).map(i => this.read<T>({ pk: i.pk, sk: i.sk }, now)))
      for (const value of rows) if (value && ready(value)) found.push(value)
      start = page.LastEvaluatedKey
    } while (start && found.length < limit)
    return found.slice(0, limit)
  }

  due(now: number, replay: boolean) {
    return this.overdue<Meta>('WATCH', now, replay, w => w.state === 'active' && (replay || w.due <= now))
  }

  sends(now: number) {
    return this.overdue<Event>('SEND', now, false, e => e.retry !== null && e.retry <= now)
  }

  private event(e: Event) {
    return {
      ...eventKey(e), version: e.version, expiresAt: seconds(e.expires), payload: JSON.stringify(e),
      ...(e.retry === null ? {} : { dueKind: 'SEND', dueAt: seconds(e.retry) }),
    }
  }

  async commit(w: Meta, events: Event[], command?: Command) {
    const TableName = this.table
    const items: Writes = [{
      Put: {
        TableName,
        Item: {
          ...watchKey(w.id), version: w.version, expiresAt: seconds(w.expires), payload: JSON.stringify(w),
          ...(w.state === 'active' ? { dueKind: 'WATCH', dueAt: seconds(w.due) } : {}),
        },
        ...(w.version === 1 ? { ConditionExpression: 'attribute_not_exists(pk)' } : {
          ConditionExpression: 'version = :before', ExpressionAttributeValues: { ':before': w.version - 1 },
        }),
      },
    }]
    if (command) items.push({
      Put: {
        TableName,
        Item: { ...commandKey(command.id), expiresAt: seconds(command.expires), payload: JSON.stringify(command) },
        ConditionExpression: 'attribute_not_exists(pk) OR expiresAt <= :now',
        ExpressionAttributeValues: { ':now': seconds(command.expires - day) },
      },
    })
    for (const e of events) items.push({
      Put: { TableName, Item: this.event(e), ConditionExpression: 'attribute_not_exists(pk)' },
    })
    return this.write(items)
  }

  async saveEvent(e: Event, watchVersion?: number) {
    const TableName = this.table
    const items: Writes = [{
      Put: {
        TableName, Item: this.event(e), ConditionExpression: 'version = :before',
        ExpressionAttributeValues: { ':before': e.version - 1 },
      },
    }]
    if (watchVersion !== undefined) items.push({
      ConditionCheck: {
        TableName, Key: watchKey(e.watchId), ConditionExpression: 'version = :watch',
        ExpressionAttributeValues: { ':watch': watchVersion },
      },
    })
    return this.write(items)
  }
}
