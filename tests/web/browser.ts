// Drives an installed Chrome through its debugging protocol, so browser checks need no package.
import { spawn } from 'node:child_process'
import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const known = [
  process.env.FOG_CHROME,
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  '/usr/bin/google-chrome', '/usr/bin/chromium', '/usr/bin/chromium-browser',
  'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
  'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
]
type Json = Record<string, unknown>

export async function launch() {
  const path = known.find(p => p && existsSync(p))
  if (!path) throw Error('Chrome not found. Set FOG_CHROME to its path.')
  const profile = mkdtempSync(join(tmpdir(), 'fog-ui-'))
  const chrome = spawn(path, [
    '--headless=new', '--remote-debugging-port=0', '--user-data-dir=' + profile, '--no-first-run',
    '--disable-extensions', '--disable-background-networking', '--disable-component-update', '--disable-sync',
    '--disable-background-timer-throttling', '--disable-backgrounding-occluded-windows', '--disable-renderer-backgrounding', 'about:blank',
  ], { stdio: ['ignore', 'ignore', 'pipe'] })
  const address = await new Promise<string>((resolve, reject) => {
    let text = ''
    const timer = setTimeout(() => { chrome.kill(); reject(Error('Chrome did not start')) }, 30_000)
    chrome.stderr.on('data', chunk => {
      text += chunk
      const found = /DevTools listening on (ws:\S+)/.exec(text)
      if (found) { clearTimeout(timer); resolve(found[1]!) }
    })
    chrome.once('error', reject)
  })
  const socket = new WebSocket(address)
  await new Promise((resolve, reject) => { socket.onopen = resolve; socket.onerror = reject })
  let id = 0
  const waiting = new Map<number, { resolve: (value: Json) => void, reject: (error: Error) => void }>()
  const listeners = new Set<(method: string, params: Json, session: string) => void>()
  socket.onmessage = event => {
    const data = JSON.parse(String(event.data))
    if (data.id) {
      const job = waiting.get(data.id)
      waiting.delete(data.id)
      if (data.error) job?.reject(Error(data.error.message))
      else job?.resolve(data.result)
    } else for (const listen of listeners) listen(data.method, data.params, data.sessionId)
  }
  function send(method: string, params: Json = {}, sessionId?: string) {
    return new Promise<Json>((resolve, reject) => {
      waiting.set(++id, { resolve, reject })
      socket.send(JSON.stringify({ id, method, params, ...(sessionId ? { sessionId } : {}) }))
    })
  }

  // Each page gets its own storage, like a private window.
  async function open(url: string, width = 390, height = 844) {
    const { browserContextId } = await send('Target.createBrowserContext')
    const { targetId } = await send('Target.createTarget', { url: 'about:blank', browserContextId })
    const { sessionId } = await send('Target.attachToTarget', { targetId, flatten: true })
    const session = String(sessionId)
    const cdp = (method: string, params: Json = {}) => send(method, params, session)
    const problems: string[] = []
    listeners.add((method, params, from) => {
      if (from !== session) return
      if (method === 'Runtime.exceptionThrown') problems.push(JSON.stringify(params.exceptionDetails).slice(0, 400))
      if (method === 'Runtime.consoleAPICalled' && ['error', 'warning'].includes(String(params.type)))
        problems.push(JSON.stringify(params.args).slice(0, 400))
    })
    for (const domain of ['Page', 'Runtime', 'Network']) await cdp(domain + '.enable')
    async function resize(w: number, h = 844) {
      await cdp('Emulation.setDeviceMetricsOverride', { width: w, height: h, deviceScaleFactor: 2, mobile: w < 768 })
    }
    async function run<T>(expression: string): Promise<T> {
      const reply = await cdp('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true })
      if (reply.exceptionDetails) throw Error('Page script failed: ' + JSON.stringify(reply.exceptionDetails).slice(0, 400))
      return (reply.result as { value: T }).value
    }
    const text = () => run<string>('document.body.innerText')
    async function until(expression: string, what = expression) {
      const end = Date.now() + 10_000
      while (Date.now() < end) {
        if (await run<boolean>('!!(' + expression + ')').catch(() => false)) return
        await new Promise(done => setTimeout(done, 40))
      }
      throw Error('Timed out waiting for ' + what + '. Page says:\n' + (await text()).slice(0, 1500))
    }
    const see = (words: string) => until('document.body.innerText.includes(' + JSON.stringify(words) + ')', JSON.stringify(words))
    const button = (name: string) => `[...document.querySelectorAll('button,summary')].find(b => (b.getAttribute('aria-label') ?? b.innerText).trim() === ${JSON.stringify(name)} && !b.disabled)`
    async function click(name: string) {
      await until(button(name), 'button ' + name)
      // A real pointer event, so anything covering the button fails the check.
      const spot = await run<{ x: number, y: number }>(`(() => {
        const b = ${button(name)}; b.scrollIntoView({ block: 'center', behavior: 'instant' })
        const r = b.getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 } })()`)
      for (const type of ['mousePressed', 'mouseReleased'])
        await cdp('Input.dispatchMouseEvent', { type, ...spot, button: 'left', clickCount: 1 })
    }
    async function press(key: string, modifiers = 0) {
      const code: Record<string, number> = { Tab: 9, Enter: 13, Escape: 27, Space: 32 }
      const value = key === 'Enter' ? '\r' : key === 'Space' ? ' ' : undefined
      const shared = { key: key === 'Space' ? ' ' : key, code: key, windowsVirtualKeyCode: code[key], modifiers }
      await cdp('Input.dispatchKeyEvent', { type: 'keyDown', ...shared, ...(value ? { text: value } : {}) })
      await cdp('Input.dispatchKeyEvent', { type: 'keyUp', ...shared })
    }
    async function type(selector: string, value: string) {
      await run(`(() => { const e = document.querySelector(${JSON.stringify(selector)}); e.focus(); e.select() })()`)
      await cdp('Input.insertText', { text: value })
    }
    async function shot(file: string, full = true) {
      const size = full ? await run<{ w: number, h: number }>('({ w: innerWidth, h: document.documentElement.scrollHeight })') : null
      const { data } = await cdp('Page.captureScreenshot', {
        format: 'png', ...(size ? { captureBeyondViewport: true, clip: { x: 0, y: 0, width: size.w, height: size.h, scale: 1 } } : {}),
      })
      writeFileSync(file, Buffer.from(String(data), 'base64'))
    }
    await cdp('Emulation.setFocusEmulationEnabled', { enabled: true })
    await cdp('Page.bringToFront')
    await resize(width, height)
    await cdp('Page.navigate', { url })
    await until('document.querySelector("#root")?.childElementCount')
    const close = () => send('Target.disposeBrowserContext', { browserContextId })
    return { close, cdp, run, text, until, see, click, press, type, shot, resize, problems }
  }
  return {
    open,
    async close() {
      const gone = new Promise(done => chrome.once('exit', done))
      await send('Browser.close').catch(() => undefined)
      await gone
      rmSync(profile, { recursive: true, force: true, maxRetries: 5 })
    },
  }
}
export type Page = Awaited<ReturnType<Awaited<ReturnType<typeof launch>>['open']>>
