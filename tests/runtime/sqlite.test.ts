import test from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { mkdirSync, unlinkSync, existsSync } from 'node:fs'
import { join } from 'node:path'
import { Watch } from '../../contracts/index.ts'
import { SQLiteStore } from '../../src/runtime/sqlite.ts'
import { createBackend } from '../../src/runtime/host.ts'
import { incident, frames, follow } from './scenario.ts'

test('SQLite persists a pending warning, inbox and command across cold starts', async t => {
  const directory = 'src/runtime/.local'
  mkdirSync(directory, { recursive: true })
  const file = join(directory, randomUUID() + '.sqlite')
  let storage = new SQLiteStore(file)
  t.after(() => {
    storage.close()
    for (const suffix of ['', '-wal', '-shm']) if (existsSync(file + suffix)) unlinkSync(file + suffix)
  })
  const deps = () => createBackend({ ...incident, store: storage })
  const first = deps()
  const initial = Watch.parse(await first.runtime.request('POST', '/v1/follow', follow, frames[0]!))
  await first.monitor(frames[1]!)
  storage.close()
  storage = new SQLiteStore(file)
  const second = deps()
  const same = Watch.parse(await second.runtime.request('POST', '/v1/follow', follow, frames[1]!))
  assert.equal(same.id, initial.id)
  assert.equal(same.inbox.length, 0)
  assert.equal((await second.monitor(frames[2]!)).processed, 1)
  storage.close()
  storage = new SQLiteStore(file)
  const third = deps()
  assert.equal((await third.monitor(frames[2]!)).processed, 0)
  const restored = Watch.parse(await third.runtime.request('GET', '/v1/watch', { id: initial.id }, frames[2]!))
  assert.equal(restored.inbox.length, 1)
  assert.equal(restored.inbox[0]?.kind, 'risk')
  assert.equal(restored.lastChecked, frames[2]!.now)
  assert.equal(restored.revision, 3)
})

test('two hosts share one store and publish a claimed notice once', async () => {
  const store = new SQLiteStore(':memory:')
  try {
    let count = 0
    const options = { ...incident, store, publish: async () => { count++; return 'accepted' as const } }
    const one = createBackend(options)
    const two = createBackend(options)
    const data = { ...follow, preferences: { ...follow.preferences, email: true } }
    const [a, b] = await Promise.all([one, two].map(async host =>
      Watch.parse(await host.runtime.request('POST', '/v1/follow', data, frames[0]!))))
    assert.equal(a!.id, b!.id)
    await one.monitor(frames[1]!)
    await Promise.all([one.monitor(frames[2]!), two.monitor(frames[2]!)])
    assert.equal(count, 1)
    const inbox = await store.inbox(a!.id, Date.parse(frames[2]!.now))
    assert.equal(inbox[0]?.notice.delivery, 'accepted')
  } finally {
    store.close()
  }
})
