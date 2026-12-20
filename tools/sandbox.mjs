import { build } from 'esbuild'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { createRuntime, MemoryStore } from '../src/runtime/index.ts'
import { Watch } from '../contracts/index.ts'
import { incident, follow, frames } from '../tests/runtime/scenario.ts'

await build({
  entryPoints: ['src/runtime/cloud.ts'], bundle: true, platform: 'node', target: 'node24',
  outfile: 'dist/cloud/cloud.js',
})

// Capture validated responses at build time. No backend, AWS credentials or
// provider configuration are included in the browser bundle.
async function snapshots(extraMin) {
  const app = createRuntime({ ...incident, store: new MemoryStore() })
  const input = { ...follow, profile: { ...follow.profile, extraMin } }
  const first = Watch.parse(await app.request('POST', '/v1/follow', input, frames[0]))
  const history = [first]
  for (const tick of frames.slice(1)) {
    await app.tick(tick)
    history.push(Watch.parse(await app.request('GET', '/v1/watch', { id: first.id }, tick)))
  }
  return history
}
const data = await Promise.all([0, 5, 10].map(snapshots))
const bundle = await build({
  entryPoints: ['src/web/preview.tsx'], bundle: true, minify: true, write: false, jsx: 'automatic',
  define: { 'process.env.NODE_ENV': JSON.stringify('production') },
})
const css = await readFile('src/web/preview.css', 'utf8')
const json = JSON.stringify(data).replaceAll('<', '\\u003c')
await mkdir('dist/preview', { recursive: true })
await writeFile('dist/preview/index.html', `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="referrer" content="no-referrer"><title>Fog Mode · Connection replay</title>
<style>${css}</style></head><body><main id="root"></main>
<script type="application/json" id="data">${json}</script>
<script>${bundle.outputFiles[0].text}</script></body></html>
`)
