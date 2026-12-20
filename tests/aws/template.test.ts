import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { api } from '../../contracts/index.ts'
import { handlers } from '../../src/runtime/aws.ts'
import { connect } from '../../src/runtime/dynamo.ts'

const text = readFileSync('infra/template.yaml', 'utf8')

test('the template routes exactly the v1 operations and nothing open-ended', () => {
  const routes = [...text.matchAll(/Method: (\w+), Path: (\S+)/g)].map(m => m[1] + ' ' + m[2]).sort()
  assert.deepEqual(routes, Object.values(api).map(o => o.method + ' ' + o.path).sort())
  assert.doesNotMatch(text, /\$default|\{proxy\+\}|AuthType: NONE|Action: '?\*|Resource: '?\*|dynamodb:Scan/)
  assert.match(text, /DefaultAuthorizer: AWS_IAM/)
  assert.match(text, /TimerState:[\s\S]*?Default: DISABLED/)
})

test('local runs refuse a missing or cloud table endpoint', () => {
  for (const endpoint of [undefined, '', 'https://dynamodb.us-east-1.amazonaws.com', 'https://dynamodb.us-east-1.api.aws'])
    assert.throws(() => connect({ AWS_SAM_LOCAL: 'true', FOG_DYNAMODB_ENDPOINT: endpoint }), /local DynamoDB endpoint/)
  assert.ok(connect({ AWS_SAM_LOCAL: 'true', FOG_DYNAMODB_ENDPOINT: 'http://fog-dynamodb:8000' }))
})

test('a table failure reaches the caller as an error, never as demo data', async () => {
  const db = { send: async () => { throw Error('table down') } }
  const lambda = handlers(db as never, 't')
  await assert.rejects(lambda.http({ rawPath: '/v1/stations', rawQueryString: 'q=x', requestContext: { http: { method: 'GET' } } }), /table down/)
  await assert.rejects(lambda.watch({}), /table down/)
})

test('header names work in any case and encoded bodies are decoded', async () => {
  const db = { send: async () => ({}) }
  const lambda = handlers(db as never, 't', ['http://127.0.0.1:5173'])
  const body = Buffer.from(JSON.stringify({ oops: 1 })).toString('base64')
  for (const name of ['content-type', 'Content-Type']) {
    const reply = await lambda.http({
      rawPath: '/v1/plan', headers: { [name]: 'application/json', Origin: 'http://127.0.0.1:5173' }, body, isBase64Encoded: true,
      requestContext: { http: { method: 'POST' } },
    })
    assert.equal(reply.statusCode, 400)
    assert.doesNotMatch(reply.body, /Expected JSON/)
    assert.equal(reply.headers['access-control-allow-origin'], 'http://127.0.0.1:5173')
  }
})
