import { build } from 'esbuild'
import { mkdir, readFile, writeFile } from 'node:fs/promises'

// Only public identifiers go into the signed-in build. Never load a provider .env here.
const personal = process.argv.includes('--personal')
const client = personal ? process.env.FOG_BROWSER_CLIENT : ''
const api = personal ? process.env.FOG_BROWSER_API : ''
if (personal && (!/^[a-z0-9]{10,64}$/.test(client ?? '') ||
  !/^https:\/\/[a-z0-9]+\.execute-api\.ap-south-1\.amazonaws\.com$/.test(api ?? '')))
  throw Error('Missing personal browser configuration')
const result = await build({
  entryPoints: ['src/web/main.tsx'], bundle: true, write: false, jsx: 'automatic',
  minify: true, target: 'es2022', platform: 'browser', metafile: true,
  define: {
    'import.meta.env.VITE_DEMO': JSON.stringify(personal ? '0' : '1'),
    'import.meta.env.VITE_PERSONAL_CLIENT': JSON.stringify(client),
    'import.meta.env.VITE_PERSONAL_API': JSON.stringify(api),
    'process.env.NODE_ENV': JSON.stringify('production'),
  },
})
if (Object.keys(result.metafile.inputs).some(file => /src\/(runtime|rail|planner)\/|@aws-sdk\//.test(file)))
  throw Error('Unexpected server code in browser bundle')
const css = await readFile('src/web/style.css', 'utf8')
const template = await readFile('src/web/index.html', 'utf8')
const page = template
  .replace('<link rel="stylesheet" href="./style.css">', () => '<style>' + css + '</style>')
  .replace('<script type="module" src="./main.tsx"></script>', () => '<script>' + result.outputFiles[0].text + '</script>')
if (!page.includes('<style>') || !page.includes('<script>')) throw Error('Missing passenger entry point')
const folder = personal ? 'dist/signed-in' : 'dist/passenger'
await mkdir(folder, { recursive: true })
await writeFile(folder + '/index.html', page)
