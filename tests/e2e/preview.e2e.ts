// PDF and video from a reply, the tray menu, and movement switched off.
import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterAll, afterEach, beforeAll, expect, test } from 'vitest'
import { World } from './world.ts'
import { fence } from './fence.ts'

// One second of plain green, made for this test.
const VIDEO = 'GkXfo59ChoEBQveBAULygQRC84EIQoKEd2VibUKHgQJChYECGFOAZwEAAAAAAAJzEU2bdLpNu4tTq4QVSalmU6yBoU27i1OrhBZUrmtTrIHWTbuMU6uEElTDZ1OsggEyTbuMU6uEHFO7a1OsggJd7AEAAAAAAABZAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAVSalmsCrXsYMPQkBNgIxMYXZmNjMuMS4xMDFXQYxMYXZmNjMuMS4xMDFEiYhAj0AAAAAAABZUrmvXrgEAAAAAAABO14EBc8WI1IKyaGILNeKcgQAitZyDdW5kiIEAhoVWX1ZQOIOBASPjg4QL68IA4JCwgUC6gSSagQJVsIRVuYEBVe6BAOwBAAAAAAAAAgAAElTDZ/pzc59jwIBnyJlFo4dFTkNPREVSRIeMTGF2ZjYzLjEuMTAxc3PVY8CLY8WI1IKyaGILNeJnyKBFo4dFTkNPREVSRIeTTGF2YzYzLjEuMTAxIGxpYnZweGfIoUWjiERVUkFUSU9ORIeTMDA6MDA6MDEuMDAwMDAwMDAwAB9DtnVApueBAKPBgQAAgJADAJ0BKkAAJAAARwiFhYiFhIgCAgJ1qgP4A/oCBzt54s8zHl4A/v1u8//itYdZxf+K3//TZPFXjP/piwCjloEAyADRAQABEBAAGAAYWC/0AAiMAACjloEBkADRAQABEBAAGAAYWC/0AAiMAACjloECWADRAQABEBAAGAAYWC/0AAiMAACjloEDIADRAQABEBAAGAAYWC/0AAiMAAAcU7trkbuPs4EAt4r3gQHxggGx8IED'
const PDF = '%PDF-1.4\n1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj\n2 0 obj<</Type/Pages/Kids[3 0 R]/Count 1>>endobj\n3 0 obj<</Type/Page/Parent 2 0 R/MediaBox[0 0 300 200]/Contents 4 0 R/Resources<</Font<</F 5 0 R>>>>>>endobj\n4 0 obj<</Length 42>>stream\nBT /F 24 Tf 40 100 Td (Seed list) Tj ET   \nendstream endobj\n5 0 obj<</Type/Font/Subtype/Type1/BaseFont/Helvetica>>endobj\ntrailer<</Root 1 0 R>>\n'

const w = new World()
let garden: string
/** The page shown in the pane, with what the code returns there. */
const shown = <T>(end: string, code: string): Promise<T | undefined> => w.app.evaluate(({ webContents }, [e, c]) => {
  const page = webContents.getAllWebContents().find((x) => x.getURL().startsWith('file:') && x.getURL().endsWith(e!))
  return page?.executeJavaScript(c!)
}, [end, code]) as Promise<T | undefined>

beforeAll(async () => {
  garden = w.project('garden-planner', { 'README.md': '# Garden planner\n', 'seeds.pdf': PDF })
  writeFileSync(join(garden, 'beds.webm'), Buffer.from(VIDEO, 'base64'))
  w.chat(garden, 'Look at these', [{ role: 'user', text: 'Show me both.' }, { role: 'assistant', text: 'Here is [the list](seeds.pdf) and [the film](beds.webm).' }])
  await w.start()
  await fence(w)
  await w.open('Look at these')
})
afterAll(() => w.stop())
afterEach((context) => w.failed(context))

test('P20 a PDF from a reply opens in the Browser pane', async () => {
  await w.page.getByRole('link', { name: 'the list' }).click()
  // Chromium's PDF viewer sits in frames of its own; the last one draws the file.
  await expect.poll(() => w.app.evaluate(({ webContents }) => webContents.getAllWebContents().find((x) => x.getURL().endsWith('seeds.pdf'))?.mainFrame.framesInSubtree.filter((f) => f.url.endsWith('seeds.pdf')).length)).toBe(2)
})

test('P20 a video from a reply opens and can be played', async () => {
  await w.page.getByRole('link', { name: 'the film' }).click()
  await expect.poll(() => shown('beds.webm', 'document.querySelector("video")?.videoWidth')).toBe(64)
  await expect.poll(() => shown('beds.webm', '(async () => { const v = document.querySelector("video"); v.muted = true; v.currentTime = 0; await v.play(); await new Promise((r) => setTimeout(r, 300)); return v.currentTime > 0 })()')).toBe(true)
})

test('W5 the tray menu opens the window, starts a chat and switches the account', async () => {
  await w.app.evaluate(({ Tray }) => {
    Tray.prototype.setContextMenu = (menu) => void ((globalThis as any).trayMenu = menu)
  })
  await w.main(({ accounts }) => accounts.refresh())
  const labels = (): Promise<string[]> => w.app.evaluate(() => ((globalThis as any).trayMenu?.items ?? []).map((i: any) => i.label))
  const pick = (part: string): Promise<void> => w.app.evaluate((_, p) => (globalThis as any).trayMenu.items.find((i: any) => i.label.includes(p)).click(), part)
  await expect.poll(labels).toEqual(expect.arrayContaining(['Open MultiCode', 'New chat', 'Quit']))
  await pick('New chat')
  await w.page.getByPlaceholder('Describe a task or ask a question').waitFor()
  await pick('work')
  await expect.poll(() => w.app.evaluate(() => (globalThis as any).trayMenu.items.find((i: any) => i.label.includes('work')).checked)).toBe(true)
  // Windows stay hidden during tests, so this only sees that the window was asked for.
  await w.main(({ windows }) => {
    const show = windows.showMain.bind(windows)
    windows.showMain = () => ((globalThis as any).shown = true, show())
  })
  await pick('Open MultiCode')
  expect(await w.app.evaluate(() => (globalThis as any).shown)).toBe(true)
})

test('W7 menus move in, and stand still when Windows asks for less movement', async () => {
  const longest = (): Promise<number> => w.page.evaluate(() => {
    const seconds = [...document.querySelectorAll('button, [role="menu"], .menu, .composer')].flatMap((e) => { const s = getComputedStyle(e); return `${s.transitionDuration},${s.animationDuration}`.split(',').map(parseFloat) })
    return Math.max(...seconds)
  })
  await w.page.emulateMedia({ reducedMotion: 'no-preference' })
  expect(await longest()).toBeGreaterThan(0.05)
  await w.page.emulateMedia({ reducedMotion: 'reduce' })
  expect(await longest()).toBeLessThanOrEqual(0.001)
  await w.page.emulateMedia({ reducedMotion: null })
})
