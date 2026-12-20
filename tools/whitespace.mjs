import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

const roots = ['contracts', 'docs', 'infra', 'src', 'tests', 'tools']
const files = roots.flatMap(root => readdirSync(root, { recursive: true })
  .map(path => join(root, path)))
files.push('AGENTS.md', 'README.md', 'package.json', 'tsconfig.json', 'eslint.config.js')
for (const path of files.filter(path => !path.includes('.build') && /\.(?:md|tsx?|m?js|json|ya?ml|css|html)$/.test(path))) {
  const body = readFileSync(path, 'utf8')
  if (!body.endsWith('\n') || /[ \t]+$/m.test(body) || body.includes('\r')) {
    console.error('Check LF, trailing spaces and final newline in', path)
    process.exitCode = 1
  }
}
