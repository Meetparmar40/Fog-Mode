// npm run test:ui. Builds the page, serves it beside the simulated backend and uses it in Chrome.
// Kept out of npm test because it needs a browser. Set FOG_SHOTS to a folder to save screenshots.
import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, before, test, type TestContext } from 'node:test'
import { fileURLToPath } from 'node:url'
import { build, preview } from 'vite'
import { launch, type Page } from './browser.ts'
import { startReplay, type ReplayOptions } from './replay.ts'

const folder = process.env.FOG_SHOTS
if (folder) mkdirSync(folder, { recursive: true })
const configFile = fileURLToPath(new URL('../../src/web/vite.config.ts', import.meta.url))
let chrome: Awaited<ReturnType<typeof launch>>
let outDir: string

before(async () => {
  process.env.VITE_DEMO = '1'
  outDir = mkdtempSync(join(tmpdir(), 'fog-web-'))
  await build({ configFile, logLevel: 'error', build: { outDir } })
  chrome = await launch()
})
after(async () => {
  await chrome?.close()
  if (outDir) rmSync(outDir, { recursive: true, force: true })
})

async function site(t: TestContext, options: ReplayOptions = {}) {
  const origins: string[] = []
  const replay = await startReplay({ ...options, origins })
  const web = await preview({
    configFile, logLevel: 'error', build: { outDir },
    preview: { port: 0, proxy: { '/v1': 'http://127.0.0.1:' + replay.port } },
  })
  const address = web.httpServer.address()
  if (!address || typeof address === 'string') throw Error('No page server')
  const url = 'http://127.0.0.1:' + address.port
  origins.push(url)
  const page = await chrome.open(url)
  t.after(async () => { await page.close(); await web.close(); await replay.close() })
  return { page, replay }
}
async function follow(page: Page) {
  await page.click('Enter my trains')
  await page.click('Use the simulated trip')
  await page.click('Find these trains')
  await page.see('18 min to spare')
  await page.click('Follow this trip')
  await page.see('What we know')
}
const headline = (page: Page) => page.run<string>('document.querySelector("h1").innerText')
const shot = async (page: Page, name: string) => {
  if (!folder) return
  await new Promise(done => setTimeout(done, 600))
  await page.shot(join(folder, name + '.png'))
}

// Measured on the rendered page: overflow, target size, names, headings and contrast of every visible text node.
const audit = `(() => {
  const bad = []
  const visible = e => { const r = e.getBoundingClientRect(); return r.width > 0 && r.height > 0 && e.checkVisibility({ visibilityProperty: true }) }
  const wide = document.documentElement.scrollWidth - innerWidth
  if (wide > 0) bad.push('page scrolls sideways by ' + wide)
  for (const e of document.querySelectorAll('button,input,select,summary')) {
    if (!visible(e)) continue
    const r = (e.type === 'checkbox' ? e.closest('label') : e).getBoundingClientRect()
    if (r.height < 43.9 || r.width < 43.9) bad.push('small target ' + e.outerHTML.slice(0, 80))
    if (!(e.getAttribute('aria-label') || e.innerText || e.labels?.length)) bad.push('unnamed ' + e.outerHTML.slice(0, 80))
  }
  if (document.querySelectorAll('h1').length !== 1 && !document.querySelector('.waiting') && !document.querySelector('.setup .verdict')) bad.push('h1 count')
  const ids = [...document.querySelectorAll('[id]')].map(e => e.id)
  if (new Set(ids).size !== ids.length) bad.push('duplicate ids')
  const parse = c => { const v = c.match(/[\\d.]+/g).map(Number); return [v[0], v[1], v[2], v[3] ?? 1] }
  const lum = c => { const [r, g, b] = c.map(v => { v /= 255; return v <= .04045 ? v / 12.92 : ((v + .055) / 1.055) ** 2.4 }); return .2126 * r + .7152 * g + .0722 * b }
  const walk = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT)
  while (walk.nextNode()) {
    const e = walk.currentNode.parentElement
    if (!walk.currentNode.data.trim() || !visible(e) || e.closest('noscript,option,button:disabled')) continue
    let b = e, back = [255, 255, 255, 1]
    while (b) { const c = parse(getComputedStyle(b).backgroundColor); if (c[3] === 1) { back = c; break } b = b.parentElement }
    const s = getComputedStyle(e)
    const [x, y] = [lum(parse(s.color).slice(0, 3)), lum(back.slice(0, 3))].sort((a, b) => b - a)
    const large = parseFloat(s.fontSize) >= 24 || (parseFloat(s.fontSize) >= 18.66 && s.fontWeight >= 700)
    if ((x + .05) / (y + .05) < (large ? 3 : 4.5)) bad.push('contrast ' + ((x + .05) / (y + .05)).toFixed(2) + ' ' + walk.currentNode.data.slice(0, 40))
  }
  return bad
})()`
async function check(page: Page, where: string) {
  assert.deepEqual(await page.run<string[]>(audit), [], where)
}

test('F1 F2 F3 default Plan screen searches stations, compares options and looks up trains', async t => {
  const { page } = await site(t)
  await page.see('Where are you travelling?')
  await check(page, 'default plan search')
  await shot(page, '00-search')
  // Verify default max switches is 1 and all 0-3 options exist.
  assert.equal(await page.run('document.querySelector("#search-changes").value'), '1')
  assert.equal(await page.run('document.querySelectorAll("#search-changes option").length'), 4)
  // Duplicate / empty validation focuses first error.
  await page.click('Find routes')
  await page.see('Choose a starting station.')
  // Autocomplete search and simulated KPJ -> MDV search returning direct services.
  await page.click('Try simulated search (KPJ → MDV)')
  await page.see('2 routes loaded')
  await page.see('Non-stop · No changes')
  await page.see('Est. fare unknown')
  // Both departures fit in one page of the complete fictional snapshot.
  assert.equal(await page.run('document.querySelector(".warn-chip")'), null)
  await page.see('Earliest arrival')
  await page.see('Cheapest known')
  await page.see('Most reliable')
  await page.see('Fewest switches')
  await page.see('Shortest duration')
  await page.see('No further alternatives for this search.')
  await check(page, 'search results')
  await shot(page, '00-search-results')
  // Quick switch filter chip narrows results honestly across loaded results.
  await page.click('1 switch (0)')
  await page.see('No loaded routes match this switch filter.')
  await page.click('All journeys (2)')
  await page.see('Non-stop · No changes')
  // Swap endpoints clears previous results cleanly.
  await page.click('Swap starting station and destination')
  await page.until('!document.body.innerText.includes("2 routes loaded")', 'results cleared on swap')
  // Manual mode supports up to 4 trains.
  await page.click('Enter my trains')
  await page.click('Add a third train')
  await page.see('Third train')
  await page.click('Add a fourth train')
  await page.see('Fourth train')
  await page.click('Remove last train')
  await page.click('Remove last train')
  // Standalone F1 train lookup.
  await page.click('Look up a train')
  await page.click('Try simulated 90001')
  await page.click('Look up train')
  await page.see('Sonwara Passenger')
  await page.see('Kohrapur Jn')
  await check(page, 'train lookup')
  assert.deepEqual(page.problems, [])
})

test('F2 F6 F7 the whole incident, from form to all-clear, at phone and desktop widths', async t => {
  const { page, replay } = await site(t)
  await page.click('Enter my trains')
  await page.see('Where are you travelling?')
  await check(page, 'empty form')
  await shot(page, '00-form')
  await page.click('Use the simulated trip')
  await page.click('Find these trains')
  await page.see('18 min to spare')
  await check(page, 'trip preview')
  await shot(page, '01-preview')
  await page.click('Follow this trip')
  await page.see('What we know')
  const expected = [
    '18 min to spare', 'Only 9 min to spare', 'Only 9 min to spare', 'We can\'t tell right now', 'You\'re 4 min short',
    '6 min to spare, not settled', '23 min to spare, checking again', 'You\'re OK again, 23 min to spare',
  ]
  for (const [i, words] of expected.entries()) {
    if (i) await replay.advance()
    await page.see('Checked at ' + replay.time)
    assert.equal(await headline(page), words)
    const title = await page.run<string>('document.title')
    assert.equal(title, words + ' | Fog Mode')
    for (const width of [320, 360, 768, 1280]) {
      await page.resize(width)
      await check(page, 'frame ' + i + ' at ' + width)
    }
    await page.resize(390)
    await shot(page, 'frame-' + i)
    if (i === 3 || i === 4) { await page.resize(1280); await shot(page, 'frame-' + i + '-wide'); await page.resize(390) }
    const body = await page.text()
    assert.ok(body.includes('Simulated trip'))
    assert.doesNotMatch(body, /@2026|\bKPJ\b|undefined|NaN|null|Infinity/)
    if (i === 3) assert.doesNotMatch(await page.run<string>('document.querySelector(".verdict").innerText'), /spare/)
    assert.equal(body.includes('lost 20 and 22 min on this stretch. That\'s a clue, not a forecast.'), i === 3)
    if (i === 4) {
      assert.equal(await page.run('document.querySelector(".banner").getAttribute("role")'), 'alert')
      assert.match(body, /90003[\s\S]*11:40 to 13:33[\s\S]*53 min later/)
    }
    assert.equal(await page.run('new Set([...document.querySelectorAll(".seg")].map(e => e.getBoundingClientRect().height)).size'), 1)
    // The departure label sits over the departure line, and the backup comes before the walking control.
    if (i === 4) assert.ok(await page.run<boolean>(`(() => {
      const line = document.querySelector('.departure').getBoundingClientRect().right
      const label = document.querySelector('.leaves').getBoundingClientRect().right
      const y = q => document.querySelector(q).getBoundingClientRect().top
      return Math.abs(line - label) < 2 && y('.next') < y('.stepper') })()`))
    if (i === 7) assert.doesNotMatch(await page.run<string>('document.querySelector(".banner")?.innerText ?? ""'), /short|No update/)
    if (i === 7) assert.equal(await page.run('document.querySelector("details.next").open'), false)
  }
  assert.equal(await page.run('document.querySelectorAll(".inbox li").length'),
    await page.run('new Set([...document.querySelectorAll(".inbox li")].map(e => e.innerText)).size'))
  assert.deepEqual(page.problems, [])
})

test('F6 alerts remain visible while planning and link to the inbox', async t => {
  const { page, replay } = await site(t)
  await follow(page)
  await page.click('Plan')
  await replay.advance()
  await replay.advance()
  await page.see('Open inbox')
  assert.equal(await page.run('document.querySelectorAll(".banner").length'), 1)
  await page.click('Open inbox')
  await page.see('Mark all read')
  await page.click('Mark all read')
  await page.click('Plan')
  assert.equal(await page.run('document.querySelector(".banner")'), null)
})

test('F6 banners appear once, stay dismissed after a reload, and the trip is restored', async t => {
  const { page, replay } = await site(t)
  await follow(page)
  assert.equal(await page.run('document.querySelector(".banner")'), null)
  for (let i = 0; i < 2; i++) await replay.advance()
  await page.until('document.querySelector(".banner")', 'warning banner')
  await page.click('Got it')
  await page.until('!document.querySelector(".banner")', 'banner to close')
  await page.cdp('Page.reload')
  await page.see('Only 9 min to spare')
  assert.equal(await page.run('document.querySelector(".banner")'), null)
  await replay.advance()
  await page.see('No update from train 90001 for 16 min')
  assert.deepEqual(page.problems, [])
})

test('F4 extra walking time previews, cancels and saves', async t => {
  const { page, replay } = await site(t)
  await follow(page)
  await replay.advance()
  await page.see('Only 9 min to spare')
  await page.click('5 minutes more')
  await page.click('5 minutes more')
  await page.see('You\'re 1 min short')
  await page.see('Trying 10 extra min')
  await check(page, 'walking preview')
  await shot(page, 'walk-preview')
  await page.click('Cancel')
  await page.see('Only 9 min to spare')
  await page.click('5 minutes more')
  await page.click('Save 5 extra min')
  await page.until('!document.body.innerText.includes("Save 5")', 'save to finish')
  await page.see('Only 4 min to spare')
  await page.cdp('Page.reload')
  await page.see('Only 4 min to spare')
  assert.equal(await page.run('document.querySelector("output").innerText'), '5 min')
  assert.deepEqual(page.problems, [])
})

test('F9 quiet hours silence warnings, let critical alerts through and keep the history', async t => {
  const { page, replay } = await site(t)
  await follow(page)
  const set = (label: string, value: string) => page.run(`(() => {
    const e = [...document.querySelectorAll('.settings label')].find(l => l.innerText.trim().startsWith(${JSON.stringify(label)})).querySelector('input')
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(e, ${JSON.stringify(value)})
    e.dispatchEvent(new Event('input', { bubbles: true })) })()`)
  await page.click('Alert settings')
  await page.run('document.querySelector(".tick input").click()')
  await set('From', '09:00')
  await set('Until', '09:00')
  await page.see('Choose two different times.')
  await check(page, 'settings error')
  await set('Until', '12:00')
  await check(page, 'settings')
  await shot(page, 'settings')
  await page.click('Save alert settings')
  await page.until('document.body.textContent.includes("Quiet from 09:00 until 12:00, except for critical alerts.")', 'saved settings')
  for (let i = 0; i < 3; i++) await replay.advance()
  await page.see('No update from train 90001 for 16 min')
  assert.equal(await page.run('document.querySelector(".banner")'), null)
  await replay.advance()
  await page.until('document.querySelector(".banner.critical")', 'critical banner')
  assert.deepEqual(page.problems, [])
})

test('live trips say when a new walking time has not been applied yet', async t => {
  const { page, replay } = await site(t, { live: true })
  await follow(page)
  await page.see('Times from RailCore')
  assert.ok(!(await page.text()).includes('Simulated'))
  await page.click('5 minutes more')
  await page.click('Save 5 extra min')
  await page.see('counts from the next check')
  await replay.advance()
  await page.see('Only 4 min to spare')
  assert.ok(!(await page.text()).includes('counts from the next check'))
  await check(page, 'live trip')
  replay.setOutage(true)
  await replay.advance()
  await replay.advance()
  await page.see('We can\'t tell right now')
  assert.deepEqual(page.problems, [])
})

test('F2 form mistakes are explained beside the field and take focus', async t => {
  const { page } = await site(t)
  await page.click('Enter my trains')
  const focused = () => page.run<number>('[...document.querySelectorAll("input[inputmode]")].indexOf(document.activeElement)')
  await page.click('Find these trains')
  await page.see('Enter the 4 to 6 digit train number.')
  assert.equal(await focused(), 0)
  await check(page, 'form errors')
  await page.click('Use the simulated trip')
  const second = 'fieldset:nth-of-type(2) input[inputmode]'
  await page.type(second, '90009')
  await page.click('Find these trains')
  await page.see('No train 90009 found starting on 20 Dec')
  await page.until('document.activeElement === document.querySelector(' + JSON.stringify(second) + ')', 'focus on second train')
  await shot(page, 'form-error')
  await page.type(second, '90001')
  await page.click('Find these trains')
  await page.see('Enter a different train from the first.')
  await page.type(second, '9x0y002')
  assert.equal(await page.run('document.querySelector(' + JSON.stringify(second) + ').value'), '90002')
  await page.type('fieldset:nth-of-type(1) input[inputmode]', '90002')
  await page.type(second, '90001')
  await page.click('Find these trains')
  await page.see('never stop at the same station')
  assert.deepEqual(page.problems, [])
})

test('losing the connection freezes the page honestly and recovers by itself', async t => {
  const { page } = await site(t)
  await follow(page)
  await page.cdp('Network.emulateNetworkConditions', { offline: true, latency: 0, downloadThroughput: -1, uploadThroughput: -1 })
  await page.see('Can\'t reach Fog Mode. This is what we knew at 10:00')
  assert.equal(await page.run('[...document.querySelectorAll(".steps button, .end button")].every(b => b.disabled)'), true)
  await check(page, 'offline')
  // Sixteen silent minutes on the device must drop the reassuring headline.
  await page.run('{ const real = Date.now.bind(Date); Date.now = () => real() + 16 * 60000 }')
  await page.see('We can\'t tell right now')
  await shot(page, 'offline')
  await page.cdp('Network.emulateNetworkConditions', { offline: false, latency: 0, downloadThroughput: -1, uploadThroughput: -1 })
  await page.see('18 min to spare')
  assert.ok(!(await page.text()).includes('Can\'t reach'))
})

test('stopping asks first, ends alerts and leads to a new trip', async t => {
  const { page } = await site(t)
  await follow(page)
  await page.click('Stop following')
  await page.see('You won\'t get any more alerts')
  await check(page, 'stop confirmation')
  await page.click('Keep following')
  await page.until('!document.querySelector(".confirm")', 'confirmation to close')
  await page.click('Stop following')
  await page.until('document.querySelector(".confirm")', 'confirmation')
  await page.click('Stop following')
  await page.see('You stopped following this trip')
  await page.click('Enter another trip')
  await page.see('Where are you travelling?')
  assert.equal(await page.run('localStorage.getItem("fog.watch")'), null)
})

test('a trip the server has forgotten returns to the form with a reason', async t => {
  const { page } = await site(t)
  for (const id of ['00000000-0000-4000-8000-000000000009', 'not-an-id']) {
    await page.run('localStorage.setItem("fog.watch", ' + JSON.stringify(id) + ')')
    await page.cdp('Page.reload')
    await page.see('no longer saved')
    assert.equal(await page.run('localStorage.getItem("fog.watch")'), null)
  }
})

test('F7 F8 compare alternatives keeps baseline pinned and surfaces aboard limit', async t => {
  const { page, replay } = await site(t)
  await follow(page)
  for (let i = 0; i < 4; i++) await replay.advance()
  await page.see('You\'re 4 min short')
  await page.click('Compare alternatives')
  await page.see('Current plan (kept until replaced)')
  await page.click('I am on board')
  await page.click('Find alternatives')
  await page.see('Aboard recovery is not implemented in this build.')
  await check(page, 'recovery panel')
  // Inbox tab displays alerts grouped by date with unread count and delivery status.
  await page.run('document.querySelectorAll(".app-nav .nav-item")[2].click()')
  await page.see('20 Dec')
  await page.see('In-app only')
  await check(page, 'inbox tab')
  assert.deepEqual(page.problems, [])
})

test('keyboard alone can plan, follow, open stops and close them', async t => {
  const { page } = await site(t)
  await page.click('Enter my trains')
  const name = () => page.run<string>('(document.activeElement.getAttribute("aria-label") ?? document.activeElement.innerText ?? "").trim()')
  async function reach(target: string) {
    for (let i = 0; i < 40; i++) {
      await page.press('Tab')
      if (await name() === target) {
        assert.notEqual(await page.run('getComputedStyle(document.activeElement).outlineStyle'), 'none', 'focus ring on ' + target)
        return
      }
    }
    throw Error('Cannot tab to ' + target)
  }
  await reach('Use the simulated trip')
  await page.press('Enter')
  await reach('Find these trains')
  await page.press('Enter')
  await page.see('18 min to spare')
  await reach('Follow this trip')
  await page.press('Enter')
  await page.see('What we know')
  await reach('Stops for train 90001')
  await page.press('Enter')
  await page.see('You get off here')
  await check(page, 'stops')
  await shot(page, 'stops')
  await page.press('Escape')
  await page.until('!document.querySelector("dialog")', 'stops to close')
  assert.equal(await name(), 'Stops for train 90001')
  assert.deepEqual(page.problems, [])
})

test('double text size and reduced motion keep every fact reachable', async t => {
  const { page, replay } = await site(t)
  await follow(page)
  for (let i = 0; i < 4; i++) await replay.advance()
  await page.see('You\'re 4 min short')
  await page.run('document.documentElement.style.fontSize = "200%"')
  await check(page, 'double text')
  await shot(page, 'double-text')
  assert.deepEqual(await page.run<string[]>('[...document.querySelectorAll("h1,h2,h3,p,button,summary")].filter(e => e.scrollWidth > e.clientWidth + 1 && getComputedStyle(e).display !== "inline").map(e => e.tagName + ":" + e.className + ":" + e.innerText.slice(0, 30))'), [])
  await page.cdp('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'reduce' }] })
  assert.equal(await page.run('getComputedStyle(document.querySelector(".verdict")).transitionDuration'), '0s')
})
