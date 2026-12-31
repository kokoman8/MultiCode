// The Browser pane, dev servers, and what Claude can do with pages. All sites here are served by the test itself.
import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { join } from 'node:path'
import type { Locator } from 'playwright-core'
import { afterAll, afterEach, beforeAll, describe, expect, test } from 'vitest'
import { World } from './world.ts'
import { desktop, fence } from './fence.ts'

const PAGE = `<!doctype html><meta name="viewport" content="width=device-width"><title>Seed shop</title><link rel="icon" href="data:,"><body style="margin:0;font:16px sans-serif">
<h1>Seed shop</h1><button id="buy" style="width:120px;height:40px" onclick="document.title='Bought '+(++n);document.querySelector('#out').textContent='Thank you'">Buy seeds</button>
<p id="out"></p><form onsubmit="event.preventDefault();document.querySelector('#out').textContent='Hello '+who.value+' '+kind.value+' '+news.checked">
<label>Your name <input id="who"></label><label>Kind <select id="kind"><option>Basil</option><option>Mint</option></select></label><label><input type="checkbox" id="news"> News</label></form>
<a href="/second">Second page</a><script>let n=0;console.error('The scale is broken');console.log('hello log');fetch('/data.json').catch(()=>{});fetch('/missing').catch(()=>{})</script><div style="height:3000px"></div><p>The very end</p>`
const w = new World()
let server: Server
let port = 0
let garden = ''
const pane = (): Locator => w.page.locator('[data-pane-body="browser"]')
const address = (): Locator => pane().getByLabel('Address')
const go = async (text: string): Promise<void> => {
  await address().click()
  await address().fill(text)
  await w.page.keyboard.press('Enter')
}
const button = (name: string): Locator => pane().getByRole('button', { name, exact: true })
const answers = (): Locator => w.page.locator('.chat .answer', { hasText: /^It (answered|failed)/ })
const card = (): Locator => w.page.locator('.request')
const start = (name: string, input: object = {}): Promise<void> => w.send(`tool ${name} ${JSON.stringify(input)}`)
/** Allows the tool itself; a question about a site is left to the test. */
async function allow(done: () => Promise<boolean>): Promise<void> {
  await expect.poll(async () => {
    const tool = card().filter({ hasNotText: '.example' }).getByRole('button', { name: /^Allow once/ })
    if (await tool.count()) await tool.click().catch(() => {})
    return done()
  }, { timeout: 20_000, interval: 100 }).toBe(true)
}
async function use(name: string, input: object = {}): Promise<string> {
  const before = await answers().count()
  await start(name, input)
  await allow(() => answers().count().then((n) => n > before))
  await w.idle()
  return answers().last().innerText()
}
/** Runs something in the page itself. */
const inPage = <T>(code: string): Promise<T> => w.app.evaluate(({ webContents }, c) => {
  const page = webContents.getAllWebContents().filter((x) => /^(http|file)/.test(x.getURL()) && !/index\.html/.test(x.getURL())).at(-1)
  return page?.executeJavaScript(c)
}, code) as Promise<T>
const ref = async (query: string): Promise<string> => /\[(e\d+)\]/.exec(await use('browser_find', { query }))![1]!

beforeAll(async () => {
  server = createServer((request, answer) => {
    if (request.url === '/missing') return void answer.writeHead(404).end()
    if (request.url === '/data.json') return void answer.setHeader('content-type', 'application/json').end('{"beds":4}')
    answer.setHeader('content-type', 'text/html')
    if (request.url === '/') answer.setHeader('set-cookie', 'seen=yes; Max-Age=9999')
    answer.end(request.url === '/second' ? '<title>Second</title><h1>Second</h1>' : request.url === '/cookie' ? `<title>Cookie</title>${request.headers.cookie ?? 'none'}` : PAGE)
  })
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done))
  port = (server.address() as AddressInfo).port
  garden = w.project('garden-planner', {
    'README.md': '# Garden planner\n',
    'server.mjs': "import { createServer } from 'node:http'\nconsole.log('starting on ' + process.env.PORT + ' ' + process.env.GREETING)\ncreateServer((q, a) => a.setHeader('content-type', 'text/html').end('<title>Dev</title><h1>Dev server</h1>')).listen(Number(process.env.PORT), '127.0.0.1')\n",
    'preview.html': '<title>Preview</title><h1>My preview</h1>',
    '.claude/launch.json': `{
  // Comments are fine here.
  "version": "0.0.1",
  "configurations": [
    { "name": "web", "program": "server.mjs", "port": ${port}, "autoPort": true, "env": { "GREETING": "hi there" } },
    { "name": "broken", "program": "missing.mjs", "port": ${port > 60_000 ? port - 311 : port + 311} },
  ]
}\n`
  })
  await w.start({ args: [`--host-resolver-rules=MAP *.example 127.0.0.1:${port}`] })
  await fence(w)
  await w.newChat(garden, 'say Ready.')
  await w.page.keyboard.press('Control+Shift+B')
  await pane().waitFor()
})
afterAll(async () => {
  await w.stop()
  server.close()
})
afterEach((context) => w.failed(context))

describe('used by hand', () => {
  test('P7 address, back, forward, reload and tabs', async () => {
    await go(String(port))
    await expect.poll(() => address().inputValue()).toBe(`http://localhost:${port}/`)
    await expect.poll(() => inPage('document.title')).toBe('Seed shop')
    await go(`localhost:${port}/second`)
    await expect.poll(() => address().inputValue()).toMatch(/second$/)
    await button('Back').click()
    await expect.poll(() => address().inputValue()).toMatch(/\d\/$/)
    await button('Forward').click()
    await expect.poll(() => address().inputValue()).toMatch(/second$/)
    await button('New tab').click()
    await expect.poll(() => pane().locator('.browser-tabs [role="tab"]').count()).toBe(2)
    await pane().locator('.browser-tabs [role="tab"]').last().getByRole('button', { name: 'Close tab' }).click()
    await expect.poll(() => pane().locator('.browser-tabs').count()).toBe(0)
    await go(String(port))
    await expect.poll(() => address().inputValue()).toMatch(/\d\/$/)
    await w.shot('pane-browser')
  })

  test('P7 the page has its own profile and no way into the app', async () => {
    expect(await inPage('typeof require + typeof process + Object.keys(window).filter((k) => /switchboard|electron|api/i.test(k)).join()')).toBe('undefinedundefined')
    const same = await w.app.evaluate(({ webContents, session }) => webContents.getAllWebContents().filter((c) => c.session === session.defaultSession && /^http/.test(c.getURL())).length)
    expect(same).toBe(0)
  })

  test('P7 a page that does not answer says so', async () => {
    await go('localhost:1/x')
    await pane().getByText('The page did not load').waitFor()
    await go(String(port))
    await expect.poll(() => pane().getByText('The page did not load').count()).toBe(0)
  })

  test('P11 an element is picked and attached', async () => {
    await button('Pick an element').click()
    await pane().getByText('Click an element in the page').waitFor()
    await w.page.waitForTimeout(300)
    await w.app.evaluate(({ webContents }) => {
      const page = webContents.getAllWebContents().filter((x) => /^http/.test(x.getURL())).at(-1)!
      const at = { x: 60, y: 90 }
      page.sendInputEvent({ type: 'mouseMove', ...at })
      page.sendInputEvent({ type: 'mouseDown', button: 'left', clickCount: 1, ...at })
      page.sendInputEvent({ type: 'mouseUp', button: 'left', clickCount: 1, ...at })
    })
    await w.page.locator('.composer .attachment', { hasText: 'Buy seeds' }).waitFor()
    // The page itself did not get the click.
    expect(await inPage('document.title')).toBe('Seed shop')
    await w.page.locator('.composer .attachment-remove').first().click()
  })

  test('P12 the menu keeps its choices', async () => {
    await button('Browser menu').click()
    await w.pick('Keep cookies')
    await expect.poll(() => w.json(join(w.data, 'settings.json')).keepCookies).toBe(false)
    await button('Browser menu').click()
    await w.pick('Open links in built-in browser')
    await expect.poll(() => w.json(join(w.data, 'settings.json')).linksIn).toBe('pane')
    await go(`localhost:${port}/cookie`)
    await expect.poll(() => inPage('document.body.innerText')).toContain('seen=yes')
    await button('Browser menu').click()
    await w.pick('Clear browsing data')
    await w.page.locator('.dialog-layer').getByRole('button', { name: 'Clear', exact: true }).click()
    await w.page.waitForTimeout(400)
    await button('Reload').click()
    await expect.poll(() => inPage('document.body.innerText')).toBe('none')
    await button('Browser menu').click()
    await w.pick('Open in default browser')
    await expect.poll(() => desktop(w)).toContainEqual({ what: 'web', target: `http://localhost:${port}/cookie` })
  })
})

describe('dev servers', () => {
  const menu = (): Promise<void> => pane().locator('[data-tip="Dev servers"]').click()

  test('P8 it starts on a free port when its own is taken, with its variables', async () => {
    await menu()
    await w.pick('web')
    await expect.poll(async () => pane().locator('[data-tip="Dev servers"]').innerText(), { timeout: 15_000 }).toContain('1')
    await expect.poll(async () => {
      if (await w.page.locator('.menu').count()) await w.page.keyboard.press('Escape')
      await menu()
      return w.page.locator('.menu').innerText()
    }, { timeout: 15_000, interval: 300 }).toMatch(/Running · port \d+/)
    const text = await w.page.locator('.menu').innerText()
    expect(text).not.toContain(`Running · port ${port}\n`)
    await w.pick('Open web')
    await expect.poll(() => inPage('document.title')).toBe('Dev')
    expect(await use('preview_logs', { name: 'web' })).toMatch(/starting on \d+ hi there/)
  })

  test('P8 one that fails says why', async () => {
    await menu()
    await w.pick('broken')
    await w.page.getByText(/did not start/).first().waitFor({ timeout: 15_000 })
    await menu()
    expect(await w.page.locator('.menu').innerText()).toContain('Failed')
    await w.page.keyboard.press('Escape')
  })

  test('P8 Claude starts, lists and stops them', async () => {
    expect(await use('preview_start', { name: 'web' })).toContain('was already running')
    expect(await use('preview_stop', { name: 'web' })).toContain('is stopped')
    expect(await use('preview_list')).toMatch(/"status": "stopped"/)
    expect(await use('preview_start', { name: 'web' })).toMatch(/runs at http:\/\/localhost:\d+/)
    expect(await use('preview_start', { name: 'nothing' })).toContain('It has: web, broken')
    await menu()
    await w.pick('Stop all')
    await expect.poll(() => pane().locator('[data-tip="Dev servers"]').innerText()).not.toContain('1')
  })

  test('P12 auto-verify is kept in launch.json, comments stay', async () => {
    await button('Browser menu').click()
    await w.pick('Check changes in the browser by itself')
    const { readFileSync } = await import('node:fs')
    await expect.poll(() => readFileSync(join(garden, '.claude/launch.json'), 'utf8')).toMatch(/"autoVerify": false/)
    expect(readFileSync(join(garden, '.claude/launch.json'), 'utf8')).toContain('Comments are fine here')
    expect(await use('preview_list')).toContain('Auto-verify is off')
  })
})

describe('used by Claude', () => {
  test('P10 it reads, finds, clicks, types and fills', async () => {
    await use('browser_navigate', { url: `http://localhost:${port}/` })
    expect(await use('browser_read')).toMatch(/button "Buy seeds"/)
    expect(await use('browser_click', { ref: await ref('Buy seeds') })).toContain('Bought 1')
    expect(await use('browser_read', { what: 'text' })).toContain('Thank you')
    const name = await ref('Your name')
    const filled = await use('browser_fill', { fields: [{ ref: await ref('Kind'), value: 'Mint' }, { ref: await ref('News'), value: true }] })
    expect(filled).toMatch(/Chose "Mint"[\s\S]*Checked/)
    await use('browser_type', { ref: name, text: 'Ann+Žofie', submit: true })
    expect(await inPage('document.querySelector("#out").textContent')).toBe('Hello Ann+Žofie Mint true')
  })

  test('P10 console, requests, scripts, scrolling, waiting and size', async () => {
    expect(await use('browser_console', { level: 'error' })).toContain('The scale is broken')
    await use('browser_navigate', { url: 'reload' })
    expect(await use('browser_network', { failed: true })).toMatch(/404 .*missing/)
    expect(await use('browser_network', { body_of: `http://localhost:${port}/data.json` })).toContain('{"beds":4}')
    expect(await use('browser_eval', { code: '1 + 2' })).toMatch(/3/)
    expect(await use('browser_scroll', { direction: 'down', amount: 10 })).toMatch(/starts at [1-9]\d+ of/)
    expect(await use('browser_wait', { text: 'the very end' })).toContain('It is so now')
    expect(await use('browser_resize', { preset: 'mobile' })).toContain('375 × 812')
    await use('browser_resize', { preset: 'desktop' })
  })

  test('P10 a picture of the page, whose places can be clicked', async () => {
    await use('browser_navigate', { url: `http://localhost:${port}/` })
    expect(await use('browser_screenshot')).toMatch(/\[image\][\s\S]*\d+ × \d+ pixels/)
    expect(await use('browser_click', { x: 60, y: 90 })).toContain('Bought 1')
  })

  test('P9 a new site needs my yes; no means no', async () => {
    await start('browser_navigate', { url: 'http://garden.example/' })
    await card().getByText('Claude wants to use garden.example').waitFor()
    await w.shot('card-site')
    await card().getByRole('button', { name: /^Deny/ }).click()
    if (await card().count()) await card().getByRole('button', { name: /^Deny/ }).click()
    await answers().filter({ hasText: 'did not allow garden.example' }).waitFor()
    await w.idle()
  })

  test('P9 always is kept, and can be taken back in the settings', async () => {
    const before = await answers().count()
    await start('browser_navigate', { url: 'http://garden.example/' })
    await card().getByRole('button', { name: /Always allow garden\.example/ }).click()
    await expect.poll(() => answers().count()).toBe(before + 1)
    await w.idle()
    expect(await use('browser_read', { what: 'text' })).toContain('Seed shop')
    await w.page.keyboard.press('Control+Comma')
    const settings = w.page.locator('.dialog-layer')
    await settings.getByRole('button', { name: 'Browser', exact: true }).click()
    const line = settings.locator('.field-line', { hasText: 'garden.example' })
    await line.getByRole('button').click()
    await expect.poll(() => line.count()).toBe(0)
    await w.page.keyboard.press('Escape')
    await start('browser_read')
    await card().getByText('Claude wants to use garden.example').waitFor()
    await card().getByRole('button', { name: /^Allow once/ }).click()
    await w.idle()
  })

  test('P9 a bank is asked about every time', async () => {
    await start('browser_navigate', { url: 'http://bank.example/' })
    await card().getByText('Claude wants to use bank.example').waitFor()
    expect(await card().getByRole('button', { name: /Always/ }).count()).toBe(0)
    await card().getByRole('button', { name: /^Allow once/ }).click()
    await w.idle()
    await start('browser_navigate', { url: 'http://bank.example/second' })
    await card().getByText('Claude wants to use bank.example').waitFor()
    await card().getByRole('button', { name: /^Allow once/ }).click()
    await w.idle()
  })

  test('P20 a file of the project opens, others do not', async () => {
    expect(await use('browser_navigate', { url: join(garden, 'preview.html') })).toContain('Preview')
    expect(await use('browser_navigate', { url: join(w.data, 'settings.json') })).toContain('Only files in the folders of a chat')
  })
})
