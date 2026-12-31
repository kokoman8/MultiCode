// All examples here are invented.
import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { applyOps, emptyTimeline, prepend, type Timeline } from '../../src/shared/timeline.ts'
import type { ToolItem } from '../../src/shared/types.ts'
import { ClaudeTimeline, type Raw } from '../../src/main/engine/claude-timeline.ts'
import { HistoryReader } from '../../src/main/sessions/transcript.ts'

const make = () => new ClaudeTimeline({ sessionId: 's', image: () => ({ src: 'sb-media://x', mediaType: 'image/png' }) })
const run = (messages: Raw[], timeline = make()): Timeline & { timeline: ClaudeTimeline } => {
  let state = emptyTimeline()
  for (const m of messages) state = applyOps(state, timeline.push(m))
  return { ...state, timeline }
}

describe('live messages', () => {
  it('streams text once and settles it with the final message', () => {
    const { items } = run([
      { type: 'stream_event', event: { type: 'message_start', message: { id: 'm1' } } },
      { type: 'stream_event', event: { type: 'content_block_start', index: 0, content_block: { type: 'text', text: '' } } },
      { type: 'stream_event', event: { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: 'Hel' } } },
      { type: 'stream_event', event: { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: 'lo' } } },
      { type: 'assistant', uuid: 'u1', message: { id: 'm1', model: 'x', content: [{ type: 'text', text: 'Hello.' }] } }
    ])
    expect(items).toHaveLength(1)
    expect(items[0]).toMatchObject({ type: 'text', text: 'Hello.', streaming: false, uuid: 'u1' })
  })

  it('keeps two text blocks of one reply apart', () => {
    const start = (index: number) => ({ type: 'stream_event', event: { type: 'content_block_start', index, content_block: { type: 'text' } } })
    const delta = (index: number, text: string) => ({ type: 'stream_event', event: { type: 'content_block_delta', index, delta: { type: 'text_delta', text } } })
    const { items } = run([
      { type: 'stream_event', event: { type: 'message_start', message: { id: 'm1' } } },
      start(0), delta(0, 'one'),
      { type: 'assistant', uuid: 'a', message: { id: 'm1', content: [{ type: 'text', text: 'one' }] } },
      start(1), delta(1, 'two'),
      { type: 'assistant', uuid: 'b', message: { id: 'm1', content: [{ type: 'text', text: 'two' }] } }
    ])
    expect(items.map((i) => 'text' in i && i.text)).toEqual(['one', 'two'])
  })

  it('joins a tool call, its streamed input and its result', () => {
    const { items } = run([
      { type: 'stream_event', event: { type: 'message_start', message: { id: 'm1' } } },
      { type: 'stream_event', event: { type: 'content_block_start', index: 0, content_block: { type: 'tool_use', id: 't1', name: 'Bash' } } },
      { type: 'stream_event', event: { type: 'content_block_delta', index: 0, delta: { type: 'input_json_delta', partial_json: '{"command":' } } },
      { type: 'assistant', uuid: 'a', message: { id: 'm1', content: [{ type: 'tool_use', id: 't1', name: 'Bash', input: { command: 'ls' } }] } },
      { type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: 't1', content: 'a.txt\n\u001b[31mred\u001b[0m' }] } }
    ])
    expect(items).toHaveLength(1)
    expect(items[0]).toMatchObject({ type: 'tool', status: 'done', input: { command: 'ls' }, result: { text: 'a.txt\nred', exitCode: 0 } })
  })

  it('marks a failed command and a refused one', () => {
    const { items } = run([
      { type: 'assistant', uuid: 'a', message: { id: 'm', content: [{ type: 'tool_use', id: 't1', name: 'Bash', input: {} }, { type: 'tool_use', id: 't2', name: 'Bash', input: {} }] } },
      { type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: 't1', is_error: true, content: 'Exit code 2\nno such file' }] } },
      { type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: 't2', is_error: true, content: "The user doesn't want to proceed with this tool use." }] } }
    ])
    expect(items[0]).toMatchObject({ status: 'error', result: { exitCode: 2 } })
    expect(items[1]).toMatchObject({ status: 'denied' })
  })

  it('files subagent messages under the call that started them', () => {
    const { items, children } = run([
      { type: 'assistant', uuid: 'a', message: { id: 'm', content: [{ type: 'tool_use', id: 't1', name: 'Agent', input: { subagent_type: 'Explore', description: 'Look around' } }] } },
      { type: 'system', subtype: 'task_started', task_id: 'k1', tool_use_id: 't1', task_type: 'local_agent', description: 'Look around' },
      { type: 'assistant', uuid: 'b', parent_tool_use_id: 't1', message: { id: 'n', content: [{ type: 'text', text: 'Reading.' }] } },
      { type: 'system', subtype: 'task_notification', task_id: 'k1', tool_use_id: 't1', status: 'completed', summary: 'Done', output_file: '' }
    ])
    expect(items).toHaveLength(1)
    expect((items[0] as ToolItem).subagent).toMatchObject({ status: 'completed', agentType: 'Explore', summary: 'Done' })
    expect(children['t1']).toHaveLength(1)
  })

  it('follows task lists through create, update and delete', () => {
    const { timeline } = run([
      { type: 'assistant', uuid: 'a', message: { id: 'm', content: [{ type: 'tool_use', id: 't1', name: 'TaskCreate', input: { subject: 'Paint door' } }] } },
      { type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: 't1', content: 'Task #1 created' }] }, tool_use_result: { task: { id: '1' } } },
      { type: 'assistant', uuid: 'b', message: { id: 'n', content: [{ type: 'tool_use', id: 't2', name: 'TaskUpdate', input: { taskId: '1', status: 'in_progress' } }] } }
    ])
    expect(timeline.derived.todos).toEqual([{ id: '1', text: 'Paint door', activeText: undefined, status: 'in_progress' }])
  })

  it('shows commands, their output and an interruption, and hides internal notes', () => {
    const { items } = run([
      { type: 'user', uuid: '1', message: { content: '<command-name>/context</command-name><command-message>context</command-message><command-args>all</command-args>' } },
      { type: 'user', uuid: '2', message: { content: '<local-command-stdout>42 tokens</local-command-stdout>' } },
      { type: 'user', uuid: '3', isMeta: true, message: { content: 'internal' } },
      { type: 'user', uuid: '4', message: { content: '<system-reminder>secret</system-reminder>visible' } },
      { type: 'user', uuid: '5', message: { content: [{ type: 'text', text: '[Request interrupted by user]' }] } }
    ])
    expect(items).toMatchObject([
      { type: 'user', text: '/context all' },
      { type: 'command', output: '42 tokens' },
      { type: 'user', text: 'visible' },
      { type: 'notice', text: 'Stopped' }
    ])
  })

  it('stops open work when a turn is cut off', () => {
    const { timeline, ...state } = run([{ type: 'assistant', uuid: 'a', message: { id: 'm', content: [{ type: 'tool_use', id: 't1', name: 'Bash', input: {} }] } }])
    expect(applyOps(state, timeline.finish()).items[0]).toMatchObject({ status: 'stopped' })
  })
})

describe('transcripts', () => {
  const folder = mkdtempSync(join(tmpdir(), 'sb-transcript-'))
  let n = 0
  const write = (lines: (Raw | string)[]): string => {
    const path = join(folder, `t${++n}.jsonl`)
    writeFileSync(path, lines.map((l) => (typeof l === 'string' ? l : JSON.stringify(l))).join('\n') + '\n')
    return path
  }
  const reader = (path: string, older?: string) => new HistoryReader([{ path, id: 's' }, ...(older ? [{ path: older, id: 'older' }] : [])], { imageUrl: (id, o, i) => `sb-media://t/${id}/${o}/${i}` })
  const user = (uuid: string, parentUuid: string | null, content: unknown) => ({ parentUuid, isSidechain: false, type: 'user', uuid, message: { role: 'user', content } })
  const reply = (uuid: string, parentUuid: string | null, content: Raw[], id = uuid) => ({ parentUuid, isSidechain: false, message: { id, model: 'claude-test', role: 'assistant', type: 'message', content }, type: 'assistant', uuid })
  const say = (text: string) => [{ type: 'text', text }]
  const texts = (items: { type: string }[]) => items.map((i) => ('text' in i ? (i as { text: string }).text : i.type))

  it('reads a chat in order and drops heavy records unread', async () => {
    const path = write([
      '{"type":"api-request","junk":"' + 'x'.repeat(900_000) + '"}',
      user('u1', null, 'Hi'), reply('a1', 'u1', say('Hello')), user('u2', 'a1', 'More'), reply('a2', 'u2', say('Sure')),
      '{"type":"last-prompt","lastPrompt":"More"}'
    ])
    const page = await reader(path).previous()
    expect(texts(page.items)).toEqual(['Hi', 'Hello', 'More', 'Sure'])
    expect(page).toMatchObject({ more: false, model: 'claude-test' })
  })

  it('leaves out a branch that was rewound', async () => {
    const path = write([
      user('u1', null, 'Start'), reply('a1', 'u1', say('Ready')),
      user('u2', 'a1', 'Wrong way'), reply('a2', 'u2', say('Going wrong')),
      user('u3', 'a1', 'Right way'), reply('a3', 'u3', say('Going right'))
    ])
    expect(texts((await reader(path).previous()).items)).toEqual(['Start', 'Ready', 'Right way', 'Going right'])
  })

  it('keeps tool calls made side by side, wherever the chain goes on', async () => {
    const path = write([
      user('u1', null, 'Go'),
      reply('a1', 'u1', [{ type: 'tool_use', id: 't1', name: 'Read', input: {} }], 'm'),
      reply('a2', 'a1', [{ type: 'tool_use', id: 't2', name: 'Read', input: {} }], 'm'),
      user('r1', 'a1', [{ type: 'tool_result', tool_use_id: 't1', content: 'one' }]),
      user('r2', 'a2', [{ type: 'tool_result', tool_use_id: 't2', content: 'two' }]),
      reply('a3', 'r1', say('Done'))
    ])
    const { items } = await reader(path).previous()
    expect(items.map((i) => i.type)).toEqual(['user', 'tool', 'tool', 'text'])
    expect(items.filter((i) => i.type === 'tool').map((i) => (i as ToolItem).result?.text)).toEqual(['one', 'two'])
  })

  it('continues past a compaction and files the summary with it', async () => {
    const path = write([
      user('u1', null, 'Old question'), reply('a1', 'u1', say('Old answer')),
      { type: 'system', subtype: 'compact_boundary', uuid: 'c1', parentUuid: null, logicalParentUuid: 'a1', compactMetadata: { trigger: 'auto', preTokens: 150000, postTokens: 9000 } },
      { ...user('s1', 'c1', 'Summary text'), isCompactSummary: true },
      user('u2', 's1', 'New question'), reply('a2', 'u2', say('New answer'))
    ])
    const { items } = await reader(path).previous()
    expect(texts(items)).toEqual(['Old question', 'Old answer', 'Conversation compacted · 150K → 9.0K tokens', 'New question', 'New answer'])
    expect(items[2]).toMatchObject({ detail: 'Summary text' })
  })

  it('pages backwards and gives every line once', async () => {
    const lines: Raw[] = []
    for (let i = 0; i < 300; i++) lines.push(user(`u${i}`, i ? `a${i - 1}` : null, `Q${i}`), reply(`a${i}`, `u${i}`, say(`A${i}`)))
    const history = reader(write(lines))
    let state = emptyTimeline()
    let pages = 0
    do {
      const page = await history.previous()
      state = prepend(state, page)
      pages++
    } while (!history.done && pages < 50)
    expect(pages).toBeGreaterThan(3)
    expect(texts(state.items)).toEqual(lines.map((l) => (l['type'] === 'user' ? l['message'].content : l['message'].content[0].text)))
  })

  it('attaches a result whose call sits on an earlier page', async () => {
    const path = write([
      user('u1', null, 'Go'),
      reply('a1', 'u1', [{ type: 'tool_use', id: 't1', name: 'Bash', input: {} }]),
      user('r1', 'a1', [{ type: 'tool_result', tool_use_id: 't1', content: 'late' }]),
      reply('a2', 'r1', say('ok'))
    ])
    const history = reader(path)
    const last = await history.previous({ lines: 2 })
    expect(last.items.map((i) => i.type)).toEqual(['text'])
    const first = await history.previous()
    expect(first.items[1]).toMatchObject({ type: 'tool', status: 'done', result: { text: 'late' } })
  })

  it('shows everything when parent links lead nowhere', async () => {
    const lines: Raw[] = [user('u0', null, 'First')]
    for (let i = 1; i <= 3100; i++) lines.push(reply(`a${i}`, `gone${i}`, say(`A${i}`)))
    const page = await reader(write(lines)).previous({ lines: 5000, prompts: 1 })
    expect(page.items.length).toBeGreaterThan(3000)
  })

  it('goes on in the original transcript of a copied, compacted chat', async () => {
    const at = (minute: number) => new Date(Date.UTC(2026, 0, 1, 10, minute)).toISOString()
    const original = write([
      { ...user('u1', null, 'First question'), timestamp: at(0) }, { ...reply('a1', 'u1', say('First answer')), timestamp: at(1) },
      { ...user('u2', 'a1', 'Second question'), timestamp: at(2) }, { ...reply('a2', 'u2', say('Second answer')), timestamp: at(3) },
      { ...user('u9', 'a2', 'Written later in the original'), timestamp: at(9) }
    ])
    const copy = write([
      { type: 'system', subtype: 'compact_boundary', uuid: 'c1', parentUuid: null, logicalParentUuid: 'a2', timestamp: at(4) },
      { ...user('s1', 'c1', 'Summary'), isCompactSummary: true, timestamp: at(4) },
      { ...reply('a2', 's1', say('Second answer')), timestamp: at(3) },
      { ...user('u3', 'a2', 'Third question'), timestamp: at(5) }, { ...reply('a3', 'u3', say('Third answer')), timestamp: at(6) }
    ])
    const page = await reader(copy, original).previous()
    expect(texts(page.items)).toEqual(['First question', 'First answer', 'Second question', 'Second answer', 'Conversation compacted', 'Third question', 'Third answer'])
    expect(page.more).toBe(false)
  })

  it('does not read the original again when the copy is complete', async () => {
    const lines = [user('u1', null, 'Hi'), reply('a1', 'u1', say('Hello'))]
    const page = await reader(write([...lines, user('u2', 'a1', 'More')]), write(lines)).previous()
    expect(texts(page.items)).toEqual(['Hi', 'Hello', 'More'])
  })

  it('starts a rewound chat at the message it was rewound to', async () => {
    const path = write([user('u1', null, 'Start'), reply('a1', 'u1', say('Ready')), user('u2', 'a1', 'Undone'), reply('a2', 'u2', say('Gone'))])
    const page = await new HistoryReader([{ path, id: 's' }], { from: 'a1', imageUrl: () => '' }).previous()
    expect(texts(page.items)).toEqual(['Start', 'Ready'])
  })

  it('copes with a half-written last line and gives images an address', async () => {
    const path = write([
      user('u1', null, [{ type: 'image', source: { type: 'base64', media_type: 'image/png', data: 'AAAA' } }, { type: 'text', text: 'Look' }]),
      reply('a1', 'u1', [{ type: 'tool_use', id: 't1', name: 'Read', input: {} }]),
      user('r1', 'a1', [{ type: 'tool_result', tool_use_id: 't1', content: [{ type: 'image', source: { type: 'base64', media_type: 'image/jpeg', data: 'BBBB' } }] }]),
      '{"parentUuid":"r1","type":"assist'
    ])
    const { items } = await reader(path).previous()
    expect(items[0]).toMatchObject({ type: 'user', attachments: [{ kind: 'image', src: 'sb-media://t/s/0/0' }] })
    expect((items[1] as ToolItem).result?.images?.[0]?.src).toMatch(/^sb-media:\/\/t\/s\/\d+\/0$/)
  })
})
