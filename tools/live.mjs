// npm run live. Starts the RailCore backend and the page together, using the ignored .env file.
// Every lookup spends provider quota, capped by FOG_MAX_PROVIDER_CALLS.
import { spawn } from 'node:child_process'
import { existsSync } from 'node:fs'

if (!existsSync('.env')) {
  console.error('Copy .env.example to .env, then set FOG_SOURCE=railcore, FOG_RAILCORE_KEY and FOG_MAX_PROVIDER_CALLS.')
  process.exit(1)
}
const start = args => spawn(process.execPath, args, { stdio: 'inherit' })
// Only the backend receives the key.
const children = [
  start(['--env-file=.env', 'src/runtime/local.ts']),
  start(['node_modules/vite/bin/vite.js', '--config', 'src/web/vite.config.ts']),
]
let stopping = false
function stop(code = 0) {
  if (stopping) return
  stopping = true
  for (const child of children) child.kill('SIGTERM')
  process.exitCode = code
}
for (const child of children) child.once('exit', code => stop(code ?? 0))
for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, () => stop())
