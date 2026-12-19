import { fileURLToPath } from 'node:url'
import { defineConfig } from 'vite'

const here = (path: string) => fileURLToPath(new URL(path, import.meta.url))
const proxy = { '/v1': 'http://127.0.0.1:' + (process.env.FOG_PORT ?? '3000') }

export default defineConfig({
  root: here('.'),
  build: { outDir: here('../../dist/web'), emptyOutDir: true },
  server: {
    host: '127.0.0.1', port: 5173, strictPort: true, proxy,
    // Serve only what the page imports, never the repository root or its .env.
    fs: { allow: [here('.'), here('../../contracts'), here('../../node_modules')] },
  },
  preview: { host: '127.0.0.1', port: 5173, strictPort: true, proxy },
})
