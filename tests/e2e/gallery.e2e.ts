import { test } from 'vitest'
import { World } from './world.ts'
import { demo } from './demo.ts'
import { join } from 'node:path'

test('community gallery', async () => {
 const w = new World()
 demo(w)
 w.write(join(w.projects,'weather-station','src/main.cpp'), '#include "display.h"\n#include "sensor.h"\n\nvoid setup() {\n  display.begin();\n  display.setBuffered(true);\n}\n\nvoid loop() {\n  const auto sample = sensor.read();\n  display.fillRect(0, 24, 128, 40, BLACK);\n  display.drawTemperature(sample.temp);\n  display.drawHumidity(sample.humidity);\n  display.flush();\n  delay(1000);\n}\n')
 w.settings({ theme: 'dark' })
 w.write(join(w.claude,'fake-cswap.json'),JSON.stringify({active:1,accounts:['Field Lab','Personal','Northstar'].map((alias,i)=>({number:i+1,alias,email:'studio'+i+'@example.com',plan:'Pro',fiveHour:{pct:[36,18,62][i],resetsAt:Date.now()+9200000},sevenDay:{pct:[44,26,71][i],resetsAt:Date.now()+288000000}}))}))
 const p = await w.start({size:{width:1440,height:900}})
 try {
 await w.open('Weather station display')
 await p.keyboard.press('Control+Shift+D')
 await p.locator('.diff-row.added').first().waitFor()
 await w.shot('workspace')
 await p.keyboard.press('Control+Shift+D')
 await p.locator('[data-account="menu"]').click()
 await p.locator('.account-popover').waitFor()
 await w.shot('accounts', p.locator('.account-popover'))
 } finally { await w.stop() }
})
