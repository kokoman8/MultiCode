import { test, expect } from 'vitest'
import type { TimelineItem } from '../../src/shared/types.ts'
import { spokenText, voiceReply } from '../../src/renderer/chat/voiceReply.ts'

const user = { type: 'user', id: 'one', at: 1, text: 'Question' } as const
const reply = { type: 'text', id: 'answer', at: 2, text: 'First answer' } as const
const past: TimelineItem[] = [user, reply]
test('voice mode ignores prior replies, incomplete answers and queued messages', () => {
  expect(voiceReply(past, 'one')).toBeUndefined()
  expect(voiceReply([...past, { ...user, id: 'two' }], 'one')).toBeUndefined()
  expect(voiceReply([...past, { ...reply, streaming: true }], undefined)).toBeUndefined()
  expect(voiceReply([{ ...user, queued: true }, reply], undefined)).toBeUndefined()
})
test('voice mode speaks only the final answer once per user turn', () => {
  const items = [...past, { ...user, id: 'two' }, reply, { ...reply, text: 'Final answer' }]
  expect(voiceReply(items, 'one')).toEqual({ user: 'two', text: 'Final answer' })
  expect(voiceReply(items, 'two')).toBeUndefined()
})

test('an answer is read without signs, code and addresses', () => {
  expect(spokenText('## Result\n\n- **Two** files in `src`, see [the plan](https://example.com/a)\n- *done*\n\n```ts\nconst a = 1\n```')).toBe('Result\nTwo files in src, see the plan\ndone\n(code)')
  expect(spokenText('| Name | Age |\n|---|---|\n| Ann | 4 |')).toBe('Name, Age\nAnn, 4')
  expect(spokenText('2 * 3 is 6, and snake_case_name stays. https://example.com')).toBe('2 * 3 is 6, and snake_case_name stays. (link)')
})
