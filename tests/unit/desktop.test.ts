import { expect, test } from 'vitest'
import { DesktopSession, type DesktopRequest } from '../../src/main/tools/desktop-tools.ts'
import { DEFAULT_SETTINGS } from '../../src/shared/defaults.ts'

function fixture() {
  const calls: DesktopRequest[] = []
  const prompts: string[] = []
  const state = { enabled: true, permit: true, revoke: false }
  const session = new DesktopSession({
    enabled: () => state.enabled,
    approve: async (message, detail) => {
      prompts.push(message + detail)
      if (state.revoke) state.enabled = false
      return state.permit
    },
    execute: async req => {
      calls.push(req)
      if (req.kind === 'find') return { pid: 3, handle: '1', title: 'Untitled', process: 'Notepad' }
      if (req.kind === 'read') return [
        { ref: '1', role: 'Button', name: 'OK', invoke: true, edit: false },
        { ref: '2', role: 'Edit', name: 'Title', invoke: false, edit: true }
      ]
      return true
    }
  })
  return { calls, prompts, state, session }
}

test('desktop starts disabled and blocks self-targeting and process patterns', async () => {
  expect(DEFAULT_SETTINGS.desktopTools).toBe(false)
  const { calls, state, session } = fixture()
  for (const name of ['*', 'MultiCode.exe', 'Switchboard', 'Electron', 'bad;name', 'a b']) await expect(session.read(name)).rejects.toThrow()
  state.enabled = false
  await expect(session.read('Notepad')).rejects.toThrow()
  expect(calls).toEqual([])
})

test('approval is required before reading and cannot be reused for a click', async () => {
  const { calls, state, session } = fixture()
  state.permit = false
  await expect(session.read('Notepad')).rejects.toThrow('declined')
  state.permit = true
  await session.read('Notepad')
  state.permit = false
  await expect(session.act('1')).rejects.toThrow('declined')
  await expect(session.act('1')).rejects.toThrow('again')
  expect(calls.map(r => r.kind)).toEqual(['find', 'find', 'read'])
})

test('never proceeds after revocation, even with an approval dialog open', async () => {
  const { calls, state, session } = fixture()
  await session.read('Notepad')
  state.revoke = true
  await expect(session.act('1')).rejects.toThrow('disabled')
  expect(calls.map(r => r.kind)).toEqual(['find', 'read'])
})

test('checks the action and shows exact replacement text including line breaks', async () => {
  const { calls, prompts, session } = fixture()
  await session.read('Notepad')
  await expect(session.act('1', 'text')).rejects.toThrow()
  await session.read('Notepad')
  const text = 'quoted "title"\nline two'
  await session.act('2', text)
  expect(prompts.at(-1)).toContain(JSON.stringify(text))
  expect(calls.at(-1)).toMatchObject({ kind: 'edit', text, control: { ref: '2' } })
  await expect(session.act('2', text)).rejects.toThrow()
  await session.read('Notepad')
  await session.act('1')
  expect(calls.at(-1)?.kind).toBe('invoke')
})
