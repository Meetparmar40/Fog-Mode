import assert from 'node:assert/strict'
import test from 'node:test'
import { apiHandler, reserveAttempt } from '../../src/runtime/personal.ts'

test('F6 shared rolling budget accounts for prior attempts and pauses without charging blocked calls', () => {
  const now = Date.UTC(2026, 11, 20)
  const minute = 60_000
  const day = 1440 * minute
  for (const [width, limit] of [[minute, 48], [day, 80], [31 * day, 100]] as const) {
    const state = { attempts: Array<number>(limit).fill(now - width + 500), until: 0 }
    assert.equal(reserveAttempt(state, now), now + 500)
    assert.equal(state.attempts.length, limit)
    assert.equal(reserveAttempt(state, now + 500), null)
  }
  const state = { attempts: [now - 32 * day], until: now + minute }
  assert.equal(reserveAttempt(state, now), now + minute)
  assert.deepEqual(state.attempts, [])
})

test('F6 no provider or storage access for missing claims, other users or identity tokens', async () => {
  const base = { rawPath: '/v1/watch', rawQueryString: '', headers: {}, isBase64Encoded: false }
  assert.equal((await apiHandler(base)).statusCode, 403)
  for (const token_use of ['id', 'access']) {
    const claims = { sub: 'another-user', token_use }
    const requestContext = { http: { method: 'GET' }, authorizer: { jwt: { claims } } }
    assert.equal((await apiHandler({ ...base, requestContext })).statusCode, 403)
  }
})
