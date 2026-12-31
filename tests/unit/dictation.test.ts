import { expect, test } from 'vitest'
import { Dictation } from '../../src/main/services/dictation.ts'

test('dictation is exclusive and only its owner can cancel the microphone', async () => {
  const d = new Dictation(signal => new Promise((_, reject) => signal.addEventListener('abort', () => reject(new Error('cancelled')))))
  const pending = d.start(1)
  d.cancel(2)
  await expect(d.start(2)).rejects.toThrow('already running')
  d.cancel(1)
  await expect(pending).rejects.toThrow('cancelled')
})
test('recognition releases the microphone on errors and successful retries', async () => {
  let n = 0
  const d = new Dictation(async () => {
    if (!n++) throw new Error('No speech')
    return 'Hello'
  })
  await expect(d.start(1)).rejects.toThrow('No speech')
  expect(await d.start(2)).toBe('Hello')
  expect(await d.start(1)).toBe('Hello')
})
