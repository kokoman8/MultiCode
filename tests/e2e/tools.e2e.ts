// What Claude can do with the app itself: drawings, files, tasks, other chats, reviews.
import { deflateSync } from 'node:zlib'
import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterAll, afterEach, beforeAll, expect, test } from 'vitest'
import { World } from './world.ts'

const w = new World()
let garden = ''
let other = ''
const lastAnswer = (): Promise<string> => w.page.locator('.chat .answer').last().innerText()
const use = (name: string, input: object): Promise<void> => w.send(`tool ${name} ${JSON.stringify(input)}`)
const card = () => w.page.locator('.request')

/** A small green picture. */
function picture(): Buffer {
  const crc = (data: Buffer): number => {
    let c = ~0
    for (const b of data) for (let k = 0, x = ((c ^ b) & 255) >>> 0; k < 8; k++) if (k === 7) c = (x & 1 ? 0xedb88320 ^ (x >>> 1) : x >>> 1) ^ (c >>> 8); else x = x & 1 ? 0xedb88320 ^ (x >>> 1) : x >>> 1
    return ~c >>> 0
  }
  const part = (type: string, data: Buffer): Buffer => {
    const body = Buffer.concat([Buffer.from(type), data])
    const [size, sum] = [Buffer.alloc(4), Buffer.alloc(4)]
    size.writeUInt32BE(data.length)
    sum.writeUInt32BE(crc(body))
    return Buffer.concat([size, body, sum])
  }
  const head = Buffer.from([0, 0, 0, 120, 0, 0, 0, 60, 8, 2, 0, 0, 0])
  const row = Buffer.concat([Buffer.from([0]), Buffer.alloc(360, Buffer.from([50, 160, 110]))])
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), part('IHDR', head), part('IDAT', deflateSync(Buffer.concat(Array.from({ length: 60 }, () => row)))), part('IEND', Buffer.alloc(0))])
}

beforeAll(async () => {
  garden = w.project('garden-planner', { 'README.md': '# Garden planner\n', 'report.md': '# Report\nAll beds are full.\n', 'src/app.ts': 'one\ntwo\nthree\nfour\nfive\nsix\nseven\n' }, true)
  writeFileSync(join(garden, 'bed.png'), picture())
  other = w.chat(garden, 'Water plan', [{ role: 'user', text: 'How much water?' }, { role: 'assistant', text: 'Four litres a day.' }])
  await w.start()
  await w.newChat(garden, 'say Ready.')
})
afterAll(() => w.stop())
afterEach((context) => w.failed(context))

test('a drawing runs in its own frame and can only fill the message box', async () => {
  await use('show_widget', { title: 'Bed picker', code: `<style>button{font:inherit;color:var(--text);background:var(--surface);border:1px solid var(--border)}</style><p id="out">No reach</p><button onclick="sendPrompt('Plan bed 3')">Plan bed 3</button><script>try{parent.document.title;out.textContent='reached the app'}catch{out.textContent='kept apart'}</script>` })
  const frame = w.page.frameLocator('iframe.widget')
  await frame.getByText('kept apart').waitFor()
  await w.idle()
  const before = await w.page.locator('.user').count()
  await frame.getByRole('button', { name: 'Plan bed 3' }).click()
  await expect.poll(() => w.box().inputValue()).toContain('Plan bed 3')
  expect(await w.page.locator('.user').count()).toBe(before)
  await w.shot('card-widget')
  await w.box().fill('')
})

test('files are shown as cards, pictures at once', async () => {
  await use('send_file', { files: ['report.md', 'bed.png'], caption: 'The week in two files' })
  await w.page.locator('.files-card .big-image img').waitFor()
  await w.idle()
  const files = w.page.locator('.files-card').last()
  expect(await files.innerText()).toMatch(/report\.md[\s\S]*The week in two files/)
  expect(await files.locator('img').evaluate((i: HTMLImageElement) => i.naturalWidth)).toBe(120)
  await w.shot('card-files')
  await files.locator('.file-card-main').click()
  await w.page.getByRole('tabpanel').getByText('All beds are full.').waitFor()
  await w.shot('pane-file-from-card')
  await use('send_file', { files: ['nothing.md'] })
  await w.page.getByText('There is no file at').first().waitFor()
  await w.idle()
})

test('a suggested task starts a new chat only after a click', async () => {
  await use('suggest_task', { title: 'Tidy the seed list', summary: 'It has doubles.', prompt: 'say The list is tidy.' })
  const task = w.page.locator('.task-card').last()
  await task.waitFor()
  await w.idle()
  expect(await w.page.locator('.session', { hasText: 'Tidy the seed list' }).count()).toBe(0)
  await w.shot('card-task')
  await task.getByRole('button', { name: 'Start session' }).click()
  await w.row('Tidy the seed list').waitFor()
  await task.getByRole('button', { name: 'Open chat' }).click()
  await w.page.getByText('The list is tidy.').last().waitFor()
  await w.open('say Ready.')
})

test('a suggested task can be done here', async () => {
  await use('suggest_task', { title: 'Count beds', summary: 'Short.', prompt: 'say There are nine beds.' })
  await w.page.locator('.task-card').last().waitFor()
  await w.idle()
  await w.page.locator('.task-card').last().getByRole('button', { name: 'Do it here' }).click()
  await w.page.locator('.answer', { hasText: 'There are nine beds.' }).waitFor()
  await w.idle()
})

test('Claude reads and renames other chats, and asks before it writes to one', async () => {
  await use('list_chats', { query: 'Water' })
  await expect.poll(lastAnswer).toContain(other)
  await w.idle()
  await use('read_chat', { id: other })
  await expect.poll(lastAnswer).toContain('Four litres a day.')
  await w.idle()
  await use('rename_chat', { id: other, title: 'Watering' })
  await w.row('Watering').waitFor()
  await w.idle()
  await use('send_message', { id: other, text: 'say Five litres now.' })
  await card().waitFor()
  await w.shot('card-send-message')
  await card().getByRole('button', { name: /Allow once/ }).click()
  await w.idle()
  await w.open('Watering')
  await w.page.locator('.answer', { hasText: 'Five litres now.' }).waitFor()
  expect(await w.page.locator('.chat').innerText()).toMatch(/say Ready\./)
  await w.shot('chat-from-other')
  await w.open('say Ready.')
})

test('review findings: fix one, apply the rest', async () => {
  await w.send('/code-review')
  const review = w.page.locator('.review-card').last()
  await review.waitFor()
  await w.idle()
  await w.shot('card-review')
  await review.getByRole('button', { name: 'Dismiss' }).last().click()
  await review.getByRole('button', { name: 'Apply 1 fix' }).click()
  await expect.poll(() => w.page.locator('.user').last().innerText()).toMatch(/Please fix these findings[\s\S]*src\/app\.ts:3: The total is added twice/)
  await w.idle()
})

test('the side chat knows this chat and leaves no trace in it', async () => {
  const before = await w.page.locator('.user').count()
  await w.page.keyboard.press('Control+;')
  const side = w.page.getByRole('tabpanel', { name: 'Side chat' })
  await side.waitFor()
  await side.locator('textarea').fill('recall')
  await side.locator('textarea').press('Enter')
  await side.locator('.answer', { hasText: 'say Ready.' }).waitFor()
  await w.shot('pane-side')
  expect(await w.page.locator('.user').count()).toBeLessThanOrEqual(before + 1)
  expect(await w.page.locator('.session').filter({ hasText: 'recall' }).count()).toBe(0)
})
