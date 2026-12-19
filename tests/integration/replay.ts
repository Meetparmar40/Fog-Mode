import { createInterface } from 'node:readline/promises'
import { localStorage } from '../../src/runtime/sqlite.ts'
import { createBackend, listen } from '../../src/runtime/host.ts'
import { doubles, follow, frames } from '../runtime/scenario.ts'
import { Watch } from '../../contracts/index.ts'

let frame = frames[0]!
const storage = localStorage('replay')
const backend = createBackend({ ...doubles, store: storage.store }, { clock: () => frame })
const service = backend.runtime
const watch = Watch.parse(await service.request('POST', '/v1/follow', follow, frame))
frame = frames.find(t => t.now === watch.lastChecked) ?? frame
const server = await listen(backend, Number(process.env.FOG_PORT ?? 3000))
const address = server.address()
if (!address || typeof address === 'string') throw Error('No listener')
console.log('SIMULATION ONLY http://127.0.0.1:' + address.port + '/v1/watch?id=' + watch.id)
console.log('Current frame', frame.frame, watch.state, 'Inbox size', watch.inbox.length)
const terminal = createInterface({ input: process.stdin, output: process.stdout })
console.log('Enter advances a frame. Type q then Enter to quit.')
for await (const line of terminal) {
  if (line.trim() === 'q') break
  const next = frames[(frame.frame ?? 0) + 1]
  if (!next) {
    console.log('Replay complete')
    continue
  }
  frame = next
  const counts = await backend.monitor()
  const updated = Watch.parse(await service.request('GET', '/v1/watch', { id: watch.id }, frame))
  console.log(frame.now, counts, updated.inbox.filter(n => n.generatedAt === frame.now).map(n => n.title))
}
server.close(storage.close)
