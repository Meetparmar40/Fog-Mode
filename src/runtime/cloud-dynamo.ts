import {
  DynamoDBClient, GetItemCommand, QueryCommand, TransactWriteItemsCommand,
  TransactionCanceledException, type AttributeValue, type TransactWriteItem,
} from '@aws-sdk/client-dynamodb'
import type { Store, Command, Meta, Event } from './store.ts'

type Item = Record<string, AttributeValue>
const key = (pk: string, sk: string): Item => ({ pk: { S: pk }, sk: { S: sk } })
const seconds = (ms: number) => ({ N: String(Math.floor(ms / 1000)) })
const version = (n: number) => ({ ':version': { N: String(n) } })

// Store opaque runtime records separately from query keys. TTL runs on real
// time, even when the fictional incident runs on a different calendar.
export function dynamoStore(table: string, client: DynamoDBClient, wall: () => number, virtualNow: number | null,
  guest?: string): Store {
  // Keep the original owner's rows and the fictional sandbox in their existing partitions.
  const prefix = guest === undefined ? '' : 'U#' + guest + '#'
  const watch = (id: string) => key(prefix + 'W#' + id, 'META')
  const commandKey = (id: string) => key(prefix + 'CMD#' + id, 'RESULT')
  const row = (keys: Item, data: Meta | Command | Event, due?: number, kind?: string): Item => ({
    ...keys, payload: { S: JSON.stringify(data) },
    expiresAt: seconds(virtualNow === null ? data.expires : wall() + data.expires - virtualNow),
    ...('version' in data ? { rev: { N: String(data.version) } } : {}),
    ...(due !== undefined && kind ? { dueAt: seconds(due), dueKind: { S: prefix + kind } } : {}),
  })
  const eventRow = (e: Event) => row(key(prefix + 'W#' + e.watchId,
    'E#' + String(Date.parse(e.notice.generatedAt)).padStart(13, '0') + '#' + e.notice.id),
  e, e.retry ?? undefined, 'SEND')
  function decode<T extends Meta | Command | Event>(item: Item | undefined, now: number) {
    if (!item?.payload?.S || Number(item.expiresAt?.N) * 1000 <= wall()) return
    const value = JSON.parse(item.payload.S) as T
    if (value.expires > now) return value
  }
  async function get<T extends Meta | Command | Event>(Key: Item, now: number) {
    const result = await client.send(new GetItemCommand({ TableName: table, Key, ConsistentRead: true }))
    return decode<T>(result.Item, now)
  }
  async function due(kind: 'WATCH' | 'SEND', now: number, replay = false) {
    const rows: (Meta | Event)[] = []
    let cursor: Item | undefined
    do {
      const page = await client.send(new QueryCommand({
        TableName: table, IndexName: 'Due', Limit: 10,
        ...(cursor && { ExclusiveStartKey: cursor }),
        KeyConditionExpression: replay ? 'dueKind = :k' : 'dueKind = :k AND dueAt <= :now',
        ExpressionAttributeValues: { ':k': { S: prefix + kind }, ...(!replay && { ':now': seconds(now) }) },
      }))
      for (const item of page.Items ?? []) {
        if (!item.pk || !item.sk) throw Error('Missing index keys')
        if (!item.pk.S?.startsWith(prefix + 'W#')) continue
        const record = await get<Meta | Event>({ pk: item.pk, sk: item.sk }, now)
        if (!record) continue
        if ('due' in record ? kind === 'WATCH' && record.state === 'active' && (replay || record.due <= now)
          : kind === 'SEND' && record.retry !== null && record.retry <= now) rows.push(record)
        if (rows.length === 10) return rows
      }
      cursor = page.LastEvaluatedKey
    } while (cursor)
    return rows
  }
  function put(Item: Item, prior = 0): TransactWriteItem {
    return { Put: {
      TableName: table, Item,
      ...(prior ? { ConditionExpression: 'rev = :version', ExpressionAttributeValues: version(prior) }
        : { ConditionExpression: 'attribute_not_exists(pk) OR expiresAt <= :wall',
          ExpressionAttributeValues: { ':wall': seconds(wall()) } }),
    } }
  }
  async function transact(TransactItems: TransactWriteItem[]) {
    try {
      await client.send(new TransactWriteItemsCommand({ TransactItems }))
      return true
    } catch (error) {
      if (error instanceof TransactionCanceledException && error.CancellationReasons?.some(r =>
        r.Code === 'ConditionalCheckFailed' || r.Code === 'TransactionConflict')) return false
      throw error
    }
  }
  return {
    find: (id, now) => get<Meta>(watch(id), now),
    command: (id, now) => get<Command>(commandKey(id), now),
    async inbox(id, now) {
      const page = await client.send(new QueryCommand({
        TableName: table, ConsistentRead: true, ScanIndexForward: false, Limit: 30,
        KeyConditionExpression: 'pk = :pk AND begins_with(sk, :prefix)',
        ExpressionAttributeValues: { ':pk': { S: prefix + 'W#' + id }, ':prefix': { S: 'E#' } },
      }))
      return (page.Items ?? []).flatMap(item => decode<Event>(item, now) ?? [])
    },
    due: (now, replay) => due('WATCH', now, replay) as Promise<Meta[]>,
    sends: now => due('SEND', now) as Promise<Event[]>,
    commit(next, events, command) {
      const meta = row(watch(next.id), next, next.state === 'active' ? next.due : undefined, 'WATCH')
      return transact([
        put(meta, next.version - 1), ...events.map(e => put(eventRow(e))),
        ...(command ? [put(row(commandKey(command.id), command))] : []),
      ])
    },
    saveEvent(next, watchVersion) {
      const changes = [put(eventRow(next), next.version - 1)]
      if (watchVersion !== undefined) changes.push({ ConditionCheck: {
        TableName: table, Key: watch(next.watchId), ConditionExpression: 'rev = :version',
        ExpressionAttributeValues: version(watchVersion),
      } })
      return transact(changes)
    },
  }
}
