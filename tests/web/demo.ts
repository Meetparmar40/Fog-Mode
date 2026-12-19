// npm run demo. The simulated trip in a browser, with the clock moved from this terminal.
import { createInterface } from 'node:readline'
import { fileURLToPath } from 'node:url'
import { createServer } from 'vite'
import { startReplay } from './replay.ts'

const auto = process.argv.indexOf('--auto')
const seconds = auto < 0 ? null : Number(process.argv[auto + 1] ?? 12)
if (seconds !== null && !(seconds >= 1)) throw Error('Use --auto followed by seconds per step')

process.env.VITE_DEMO = '1'
const replay = await startReplay()
const vite = await createServer({
  configFile: fileURLToPath(new URL('../../src/web/vite.config.ts', import.meta.url)), logLevel: 'warn',
  server: { proxy: { '/v1': 'http://127.0.0.1:' + replay.port } },
})
await vite.listen()
console.log('SIMULATION ONLY. Open http://127.0.0.1:5173 and choose "Use the simulated trip".')
console.log(seconds ? 'The clock moves every ' + seconds + ' s.' : 'Enter moves the clock. q then Enter quits.')
console.log('Clock', replay.time)

async function step() {
  if (await replay.advance()) console.log('Clock', replay.time)
  else console.log('The replay is over. Restart to run it again.')
}
const timer = seconds ? setInterval(() => void step(), seconds * 1000) : null
const terminal = createInterface({ input: process.stdin })
terminal.on('line', line => {
  if (line.trim() === 'q') terminal.close()
  else if (!timer) void step()
})
terminal.on('SIGINT', () => terminal.close())
terminal.on('close', async () => {
  if (timer) clearInterval(timer)
  await vite.close()
  await replay.close()
  process.exit()
})
