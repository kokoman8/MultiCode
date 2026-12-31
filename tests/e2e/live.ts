// A few real, tiny turns with the installed Claude Code and Codex. Run by hand: node tests/e2e/live.ts
// Uses a little of the real limits. Takes no pictures, prints nothing about other chats, and removes its own.
import { existsSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { basename, dirname, join } from 'node:path'
import { World } from './world.ts'
import { fence } from './fence.ts'

const w = new World()
const real = join(homedir(), '.claude')
const project = w.project('live-check', { 'notes.txt': 'one\ntwo\n' }, true)
const own = dirname(w.transcript(project, 'x')).split(/[\\/]/).at(-1)!
const store = join(real, 'projects', own)
let failed = 0
const check = (name: string, ok: boolean, detail = ''): void => {
  if (!ok) failed++
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${detail ? `  ${detail.replace(/\s+/g, ' ').slice(0, 260)}` : ''}`)
}
const step = async (name: string, run: () => Promise<string | void>): Promise<void> => {
  const from = Date.now()
  try {
    check(name, true, `${(await run()) ?? ''} ${((Date.now() - from) / 1000).toFixed(0)}s`)
  } catch (e) {
    const notice = await w.page.locator('.chat .notice-row, .notice').allInnerTexts().catch(() => [])
    check(name, false, `${(e as Error).message.split('\n').slice(0, 2).join(' ')} ${notice.join(' | ')}`)
  }
}
const last = (): Promise<string> => w.page.locator('.chat .answer').last().innerText()
/** Allows what is asked until the turn is over. */
const allowAll = async (): Promise<void> => {
  await w.page.locator('.chat .icon-button.stop').waitFor()
  for (const until = Date.now() + 60_000; Date.now() < until && (await w.page.locator('.chat .icon-button.stop, .request').count()); await w.page.waitForTimeout(300)) {
    const allow = w.page.locator('.request').getByRole('button', { name: /Allow once/ })
    if (await allow.count()) asked++, await allow.first().click().catch(() => {})
  }
}
let asked = 0
const fresh = async (text: string): Promise<void> => {
  await w.page.keyboard.press('Control+n')
  await w.page.locator('.greeting').waitFor()
  await w.newChat(project, text)
}
const expectIn = (text: string, part: RegExp): string => {
  if (!part.test(text)) throw new Error(`answer: ${text}`)
  return text.split('\n')[0]!
}

w.settings({ defaultModel: 'haiku', codexModel: 'gpt-6-luna', codexEffort: 'low', suggestions: false })
await w.start({ env: { SWITCHBOARD_HOME: homedir(), SWITCHBOARD_CLAUDE_HOME: real, SWITCHBOARD_CLAUDE: join(homedir(), '.local', 'bin', 'claude.exe'), SWITCHBOARD_CODEX: '', SWITCHBOARD_INDEX_ONLY: own } })
await fence(w)
w.page.setDefaultTimeout(60_000)

await step('a real answer streams in', async () => {
  await fresh('Reply with just the word: ready')
  return expectIn(await last(), /ready/i)
})
await step('a real edit asks first and shows the change', async () => {
  await w.send('Use the Edit tool to change "two" to "three" in notes.txt. Then reply: done')
  await allowAll()
  await w.idle()
  if (!asked) throw new Error('nothing was asked')
  return expectIn(readFileSync(join(project, 'notes.txt'), 'utf8'), /three/)
})
await step('Send now interrupts the real CLI and the message is read', async () => {
  await w.send('Count from 1 to 900 in words, one per line. Use no tools.')
  await w.page.locator('.working-line .status-icon.is-working').waitFor()
  await w.page.waitForTimeout(4000)
  await w.send('Stop counting. Reply with just the word: lantern')
  await w.page.locator('.user.queued').getByRole('button', { name: 'Send now' }).click()
  const from = Date.now()
  await w.page.locator('.answer', { hasText: /lantern/i }).last().waitFor()
  await w.idle()
  if (await w.page.locator('.user.queued').count()) throw new Error('still queued')
  return `answered after ${((Date.now() - from) / 1000).toFixed(1)} s`
})
await step('tokens and cost of a real chat', async () => {
  await w.send('/cost')
  const dialog = w.page.getByRole('dialog', { name: 'Tokens and cost' })
  await dialog.locator('tfoot').waitFor()
  const text = await dialog.locator('table').innerText()
  await w.page.keyboard.press('Escape')
  return expectIn(text.replace(/\s+/g, ' '), /Haiku.*\$/)
})
await step('something remembered in one chat', async () => {
  await w.send('/effort low')
  await w.send('/model haiku')
  await w.page.keyboard.press('Control+Shift+M')
  await w.pick('Accept edits')
  await w.send('Save this to your auto memory now: the test plant of this project is called Borage-77. Then reply: saved')
  await allowAll()
  const folder = join(store, 'memory')
  const text = existsSync(folder) ? readdirSync(folder).map((f) => readFileSync(join(folder, f), 'utf8')).join('\n') : ''
  return expectIn(text, /Borage-77/) && 'written to the memory folder'
})
await step('and known in a new chat', async () => {
  await fresh('What is the test plant of this project called? Answer from memory with the name only, use no tools.')
  return expectIn(await last(), /Borage-77/)
})
await step('project instructions, a project hook and a project skill are in use', async () => {
  writeFileSync(join(project, 'CLAUDE.md'), 'The code word of this project is Marjoram-12.\n')
  w.write(join(project, '.claude', 'settings.json'), JSON.stringify({ hooks: { UserPromptSubmit: [{ hooks: [{ type: 'command', command: 'echo The hook word is Tansy-3.' }] }] } }))
  w.write(join(project, '.claude', 'skills', 'seed-words', 'SKILL.md'), '---\nname: seed-words\ndescription: Lists seed words.\n---\nSay the seed words.\n')
  await fresh('What are the code word of this project and the hook word? Reply with the two words only, use no tools.')
  expectIn(await last(), /Marjoram-12[^]*Tansy-3/)
  const caps = await w.page.evaluate((cwd) => (window as any).switchboard.call('capabilities.get', { provider: 'claude', cwd, refresh: true }), project) as { commands: { name: string }[]; agents: unknown[] }
  if (!caps.commands.some((c) => c.name.replace(/^\//, '') === 'seed-words')) throw new Error('the skill is not listed')
  return `${caps.commands.length} commands, ${caps.agents.length} agents`
})
await step('the limits of the active account come from the running chat', () => w.app.evaluate(() => {
  const { state } = (globalThis as any).switchboardTest.accounts
  const active = state.accounts.find((a: any) => a.active)
  const age = Date.now() - Math.max(0, ...active.limits.map((l: any) => l.measuredAt ?? 0))
  if (!active.limits.length || age > 120_000) throw new Error(`values are ${Math.round(age / 1000)} s old: ${JSON.stringify(Object.keys(active))} ${JSON.stringify(Object.keys(active.limits[0] ?? {}))}`)
  return `${active.limits.map((l: any) => `${l.key ?? l.label} ${Math.round(l.pct)}%`).join(', ')}`
}))
await step('Codex reports models and limits', async () => {
  const codex = await w.page.evaluate(() => (window as any).switchboard.call('codex.get', { refresh: true })) as { status: string; plan?: string; models: { id: string; efforts: unknown[] }[]; limits: { key: string; pct?: number; resetsAt?: number }[] }
  if (codex.status !== 'ok' || !codex.models.length || !codex.limits.length) throw new Error(JSON.stringify(codex).slice(0, 300))
  return `${codex.plan} ${codex.models.map((m) => m.id).join(',')} ${codex.limits.map((l) => `${l.key} ${l.pct}%`).join(', ')}`
})
await step('hand-over to ChatGPT, shown before it goes', async () => {
  await w.page.locator('.chat [data-picker="provider"]').click()
  await w.pick('ChatGPT')
  const dialog = w.page.locator('.dialog')
  await dialog.locator('.handoff-text').waitFor()
  expectIn(await dialog.innerText(), /It goes to OpenAI[\s\S]*Marjoram-12/)
  await dialog.locator('.button.primary').click()
  await dialog.waitFor({ state: 'detached' })
  await w.page.waitForTimeout(1500)
  await w.page.waitForFunction(() => !document.querySelector('.chat .icon-button.stop'), undefined, { timeout: 90_000 })
  await w.send('What is the code word we talked about? Reply with the word only.')
  await w.page.waitForTimeout(1500)
  await w.page.waitForFunction(() => !document.querySelector('.chat .icon-button.stop'), undefined, { timeout: 90_000 })
  return expectIn(await last(), /Marjoram-12/)
})
check('nothing went wrong unseen', w.problems.length === 0, w.problems.join(' | '))
await w.app.close().catch(() => {})
// Only the folder that this check made, by the name of its temporary project.
if (basename(store) === own && /switchboard-e2e-/.test(own)) rmSync(store, { recursive: true, force: true })
w.remove()
console.log(failed ? `${failed} failed` : 'all passed')
process.exit(failed ? 1 : 0)
