// npm run demo:aws. The same simulated trip, served by Lambda containers and DynamoDB Local.
import { createInterface } from 'node:readline'
import { fileURLToPath } from 'node:url'
import { QueryCommand } from '@aws-sdk/lib-dynamodb'
import { createServer } from 'vite'
import { bundle, invokeWatch, startApi, startTable, stopTable, table } from './stack.ts'

process.env.VITE_DEMO = '1'
console.log('SIMULATION ONLY. Local Lambda containers, local DynamoDB, fake credentials.')
console.log('Building the functions and starting DynamoDB Local')
await bundle()
const db = await startTable()
console.log('Starting the API with sam local start-api')
const api = await startApi(3000)
const vite = await createServer({
  configFile: fileURLToPath(new URL('../../src/web/vite.config.ts', import.meta.url)), logLevel: 'warn',
  server: { proxy: { '/v1': 'http://127.0.0.1:3000' } },
})
await vite.listen()
console.log('Open http://127.0.0.1:5173 and choose "Use the simulated trip".')
console.log('Enter runs sam local invoke WatchFunction and moves the clock. r repeats a tick without moving it. q quits.')

let busy = false
async function step(advance: boolean) {
  if (busy) return console.log('The last tick is still running')
  busy = true
  try {
    console.log('sam local invoke WatchFunction --event \'' + JSON.stringify(advance ? { advance } : {}) + '\'')
    const { log: _, ...tick } = await invokeWatch(advance ? { advance } : {})
    console.log(tick)
    const { Items = [] } = await db.send(new QueryCommand({
      TableName: table, IndexName: 'Due', KeyConditionExpression: 'dueKind = :k', ExpressionAttributeValues: { ':k': 'WATCH' },
    }))
    for (const { pk } of Items) {
      const { Items: rows = [] } = await db.send(new QueryCommand({
        TableName: table, KeyConditionExpression: 'pk = :pk', ExpressionAttributeValues: { ':pk': pk },
      }))
      const meta = rows.find(r => r.sk === 'META')
      console.log('DynamoDB', String(pk).slice(0, 10), 'version', meta?.version, 'alerts saved', rows.length - 1)
    }
  } catch (error) { console.error(error instanceof Error ? error.message : error) } finally { busy = false }
}
const terminal = createInterface({ input: process.stdin })
terminal.on('line', line => {
  if (line.trim() === 'q') terminal.close()
  else void step(line.trim() !== 'r')
})
terminal.on('SIGINT', () => terminal.close())
terminal.on('close', async () => {
  console.log('Stopping')
  await vite.close()
  await api.stop()
  stopTable()
  process.exit()
})
