// Not a test: opens the app with made-up chats and saves pictures of its screens.
// npx vite-node is not needed; run with: node --import ./tests/e2e/ts.mjs tests/e2e/look.ts
import { World } from './world.ts'
import { demo } from './demo.ts'

const w = new World()
demo(w)
const theme = process.argv[2] ?? 'dark'
w.settings({ theme })
const page = await w.start({ size: { width: 1919, height: 1079 } })
await page.waitForSelector('.session')
await page.waitForTimeout(600)
await w.shot(`${theme}-new`)
await w.open('Weather station display')
await page.waitForTimeout(500)
await w.shot(`${theme}-chat`)
await w.stop().catch((e) => console.log(String(e.message).slice(0, 1500)))
