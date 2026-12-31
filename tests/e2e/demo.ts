// Made-up projects and chats that fill the sidebar like a real one.
import { join } from 'node:path'
import type { World } from './world.ts'

const HOUR = 3_600_000

export function demo(w: World): Record<string, string> {
  const now = Date.now()
  const garden = w.project('garden-planner', { 'README.md': '# Garden planner\n\nPlans beds and watering.\n', 'CLAUDE.md': '# Garden planner\n\nUse metric units.\n', 'src/beds.ts': 'export interface Bed {\n  name: string\n  depth: number\n}\n\nexport const volume = (bed: Bed, area: number): number => bed.depth * area\n', 'src/water.ts': 'export const litres = (area: number): number => area * 4.5\n' }, true)
  const weather = w.project('weather-station', { 'README.md': '# Weather station\n', 'src/main.cpp': '#include "display.h"\n\nvoid setup() {\n  display.begin();\n}\n' }, true)
  const photos = w.project('photo-sorter')
  const ids: Record<string, string> = {}
  const add = (cwd: string, title: string, hours: number, lines: Parameters<World['chat']>[2] = [{ role: 'user', text: `${title}?` }, { role: 'assistant', text: 'Here is a short answer.' }]): void => {
    ids[title] = w.chat(cwd, title, lines, { at: now - hours * HOUR })
  }
  const talk: Parameters<World['chat']>[2] = [
    { role: 'user', text: 'The display flickers when the sensor is read. Why?' },
    { role: 'assistant', text: 'I will trace the redraw from the sensor read to the display.' },
    { role: 'assistant', tool: { name: 'Read', input: { file_path: join(weather, 'src/main.cpp') }, result: '1\t#include "display.h"', structured: { type: 'text', file: { filePath: join(weather, 'src/main.cpp'), content: '#include "display.h"', numLines: 5, startLine: 1, totalLines: 5 } } } },
    { role: 'assistant', tool: { name: 'Grep', input: { pattern: 'fillScreen', output_mode: 'content' }, result: 'src/main.cpp:3: display.fillScreen(0)', structured: { mode: 'content', numFiles: 1, numLines: 1, content: 'src/main.cpp:3: display.fillScreen(0)' } } },
    { role: 'assistant', tool: { name: 'Edit', input: { file_path: join(weather, 'src/main.cpp'), old_string: 'display.begin();', new_string: 'display.begin();\n  display.setBuffered(true);' }, result: 'ok', structured: { filePath: join(weather, 'src/main.cpp'), structuredPatch: [{ oldStart: 2, oldLines: 4, newStart: 2, newLines: 5, lines: [' ', ' void setup() {', '   display.begin();', '+  display.setBuffered(true);', ' }'] }] } } },
    { role: 'assistant', text: 'The screen was cleared before every value was drawn, so you saw an **empty screen for about 30 ms**.\n\n### Display update\n\n- **Buffered drawing:** the picture is built in memory first and then sent in one go. It is in [src/main.cpp](src/main.cpp:4).\n- **Partial redraw:** only the part behind a number is drawn again, with `display.fillRect()` in place of `display.fillScreen()`.\n- **Same speed:** reading the sensor still takes 12 ms.\n\n**Simulator results**\n\n| Measurement | Before | After |\n| --- | ---: | ---: |\n| Blank frame | 30 ms | 0 ms |\n| Sensor read | 12 ms | 12 ms |' },
    { role: 'assistant', tool: { name: 'mcp__switchboard__suggest_next', input: { recap: 'The display no longer flickers in the simulator. It has not run on the real board yet.', question: 'Upload it to the board now?', actions: [{ label: 'Upload it' }, { label: 'Not now' }] }, result: [{ type: 'text', text: 'Shown.' }] } }
  ]
  add(weather, 'Weather station display', 1, talk)
  add(weather, 'Battery life of the outdoor sensor', 5)
  add(weather, 'Calibrate the rain gauge', 7)
  add(garden, 'Plan the raised beds', 3)
  add(garden, 'Watering times for July', 26)
  add(garden, 'Which tomatoes grow in shade', 50)
  add(photos, 'Sort photos by place', 30)
  add(photos, 'Detect duplicate RAW files', 75)
  add(photos, 'Read the date from old scans', 200)
  add(photos, 'Export an album as a web page', 400)
  const groups = [{ id: 'g1', name: 'Outdoors' }, { id: 'g2', name: 'Old things', collapsed: true }]
  const place: Record<string, string> = { 'Weather station display': 'g1', 'Battery life of the outdoor sensor': 'g1', 'Calibrate the rain gauge': 'g1', 'Plan the raised beds': 'g1', 'Read the date from old scans': 'g2' }
  w.notes({ groups, entries: Object.fromEntries(Object.entries(place).map(([title, group]) => [ids[title]!, { group }])) })
  return ids
}
