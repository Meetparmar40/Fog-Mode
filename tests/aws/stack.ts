// Local pieces shared by the AWS demo and its checks. Fake credentials only, loopback only.
import { execFileSync, spawn, spawnSync } from 'node:child_process'
import { mkdirSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { CreateTableCommand, DeleteTableCommand, ListTablesCommand } from '@aws-sdk/client-dynamodb'
import { build } from 'esbuild'
import { connect } from '../../src/runtime/dynamo.ts'

const root = (path: string) => fileURLToPath(new URL('../../' + path, import.meta.url))
export const template = root('infra/template.yaml')
export const table = 'fog-local'
const network = 'fog-local'
const container = 'fog-dynamodb'
export const tablePort = 8000
const architecture = process.arch === 'arm64' ? 'arm64' : 'x86_64'

// Never let a child process see the developer's real AWS account.
export const safeEnv = {
  ...Object.fromEntries(Object.entries(process.env).filter(([k]) => !k.startsWith('AWS_'))),
  AWS_ACCESS_KEY_ID: 'local', AWS_SECRET_ACCESS_KEY: 'local', AWS_DEFAULT_REGION: 'us-east-1',
  AWS_SHARED_CREDENTIALS_FILE: join(tmpdir(), 'fog-none'), AWS_CONFIG_FILE: join(tmpdir(), 'fog-none'),
  AWS_EC2_METADATA_DISABLED: 'true', SAM_CLI_TELEMETRY: '0',
}
export function localTable(port = tablePort) {
  return connect({ FOG_LOCAL: 'true', FOG_DYNAMODB_ENDPOINT: 'http://127.0.0.1:' + port })
}

export async function bundle() {
  await build({
    entryPoints: [root('src/runtime/aws.ts')], outfile: root('infra/.build/aws.mjs'), bundle: true,
    platform: 'node', target: 'node24', format: 'esm', sourcemap: 'inline', logLevel: 'warning',
    banner: { js: 'import { createRequire } from \'node:module\'; const require = createRequire(import.meta.url);' },
  })
}

export async function createTable(db = localTable(), name = table) {
  const { TableNames = [] } = await db.send(new ListTablesCommand({}))
  if (TableNames.includes(name)) await db.send(new DeleteTableCommand({ TableName: name }))
  // Same keys as infra/template.yaml. template.test.ts fails if they drift.
  await db.send(new CreateTableCommand({
    TableName: name, BillingMode: 'PAY_PER_REQUEST',
    AttributeDefinitions: [['pk', 'S'], ['sk', 'S'], ['dueKind', 'S'], ['dueAt', 'N']]
      .map(([AttributeName, t]) => ({ AttributeName, AttributeType: t as 'S' | 'N' })),
    KeySchema: [{ AttributeName: 'pk', KeyType: 'HASH' }, { AttributeName: 'sk', KeyType: 'RANGE' }],
    GlobalSecondaryIndexes: [{
      IndexName: 'Due', Projection: { ProjectionType: 'KEYS_ONLY' },
      KeySchema: [{ AttributeName: 'dueKind', KeyType: 'HASH' }, { AttributeName: 'dueAt', KeyType: 'RANGE' }],
    }],
  }))
}

const docker = (...args: string[]) => execFileSync('docker', args, { stdio: ['ignore', 'pipe', 'pipe'] }).toString()
export async function startTable() {
  try { docker('info') } catch { throw Error('Docker is not running. Start Docker Desktop or Colima first.') }
  if (spawnSync('docker', ['network', 'inspect', network]).status !== 0) docker('network', 'create', network)
  spawnSync('docker', ['rm', '-f', container])
  docker('run', '-d', '--name', container, '--network', network, '-p', '127.0.0.1:' + tablePort + ':8000',
    'amazon/dynamodb-local:latest', '-jar', 'DynamoDBLocal.jar', '-inMemory', '-sharedDb')
  const db = localTable()
  for (let i = 0; ; i++) {
    try { await createTable(db); break } catch (error) {
      if (i > 30) throw error
      await new Promise(done => setTimeout(done, 500))
    }
  }
  return db
}
export const stopTable = () => { spawnSync('docker', ['rm', '-f', container]) }

const flags = [
  '--template', template, '--docker-network', network, '--skip-pull-image',
  '--parameter-overrides', 'ParameterKey=DynamoEndpoint,ParameterValue=http://' + container + ':8000',
  'ParameterKey=Architecture,ParameterValue=' + architecture,
]
// FunctionName refs do not resolve locally, so the table name is passed explicitly.
function variables() {
  const file = join(tmpdir(), 'fog-sam-env.json')
  mkdirSync(tmpdir(), { recursive: true })
  writeFileSync(file, JSON.stringify({ Parameters: { FOG_TABLE: table } }))
  return ['--env-vars', file]
}

export async function startApi(port = 3000) {
  const child = spawn('sam', ['local', 'start-api', ...flags, ...variables(), '--host', '127.0.0.1', '--port', String(port),
    '--warm-containers', 'EAGER'], { env: safeEnv, stdio: ['ignore', 'pipe', 'pipe'] })
  let log = ''
  for (const stream of [child.stdout, child.stderr]) stream.on('data', chunk => { log += chunk })
  for (let i = 0; i < 240; i++) {
    if (child.exitCode !== null) throw Error('sam local start-api stopped:\n' + log.slice(-2000))
    try {
      const reply = await fetch('http://127.0.0.1:' + port + '/v1/stations?q=kohrapur')
      if (reply.ok) break
      if (i === 239) throw Error()
    } catch { if (i === 239) throw Error('The API did not start:\n' + log.slice(-2000)) }
    await new Promise(done => setTimeout(done, 500))
  }
  return {
    log: () => log,
    stop: async () => {
      if (child.exitCode !== null) return
      const gone = new Promise(done => child.once('exit', done))
      child.kill('SIGINT')
      await gone
    },
  }
}

export function invokeWatch(event: object) {
  return new Promise<{ clock: string, moved: boolean, processed: number, failed: number, log: string }>((resolve, reject) => {
    const child = spawn('sam', ['local', 'invoke', 'WatchFunction', ...flags, ...variables(), '--event', '-'], { env: safeEnv })
    let out = ''
    let log = ''
    child.stdout.on('data', chunk => { out += chunk })
    child.stderr.on('data', chunk => { log += chunk })
    child.once('error', reject)
    child.once('close', () => {
      const line = out.trim().split('\n').findLast(l => l.startsWith('{') && l.includes('"clock"'))
      if (line) resolve({ ...JSON.parse(line), log })
      else reject(Error('sam local invoke failed:\n' + (out + log).slice(-2000)))
    })
    child.stdin.end(JSON.stringify(event))
  })
}
