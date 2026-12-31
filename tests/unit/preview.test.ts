// The change shown before I allow an edit.
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { claude, project, read, write } from './place.ts'
import { previewEdit } from '../../src/main/engine/preview.ts'

const garden = project('garden-planner', { 'beds.ts': 'one\ntwo\nthree\nfour\nfive\nsix\nseven\neight\n', 'windows.txt': 'one\r\ntwo\r\nthree\r\n' })
const file = join(garden, 'beds.ts')
const lines = async (tool: string, input: Record<string, unknown>): Promise<string[] | undefined> => (await previewEdit(tool, input))?.flatMap((h) => h.lines)

describe('what an edit would change', () => {
  it('shows the real line numbers', async () => {
    const [hunk] = (await previewEdit('Edit', { file_path: file, old_string: 'six', new_string: 'SIX' }))!
    expect(hunk).toMatchObject({ oldStart: 3, newStart: 3 })
    expect(hunk!.lines).toEqual([' three', ' four', ' five', '-six', '+SIX', ' seven', ' eight'])
  })

  it('changes the first place, or all of them', async () => {
    write(join(garden, 'twice.txt'), 'a\nb\na\n')
    expect((await lines('Edit', { file_path: join(garden, 'twice.txt'), old_string: 'a', new_string: 'x' }))!.filter((l) => l[0] === '+')).toEqual(['+x'])
    expect((await lines('Edit', { file_path: join(garden, 'twice.txt'), old_string: 'a', new_string: 'x', replace_all: true }))!.filter((l) => l[0] === '+')).toEqual(['+x', '+x'])
  })

  it('takes a dollar sign as it is', async () => {
    expect((await lines('Edit', { file_path: file, old_string: 'two', new_string: '$& $1 $$' }))!).toContain('+$& $1 $$')
  })

  it('shows several edits of one file together', async () => {
    const all = await lines('MultiEdit', { file_path: file, edits: [{ old_string: 'one', new_string: 'ONE' }, { old_string: 'ONE\ntwo', new_string: 'ONE\nTWO' }] })
    expect(all!.filter((l) => /^[+-]/.test(l))).toEqual(['-one', '-two', '+ONE', '+TWO'])
  })

  it('shows a new file, a replaced file and one with Windows line endings', async () => {
    expect((await lines('Write', { file_path: join(garden, 'new.txt'), content: 'a\nb\n' }))!).toEqual(['+a', '+b'])
    expect((await lines('Write', { file_path: file, content: 'only\n' }))!.filter((l) => l[0] === '+')).toEqual(['+only'])
    expect((await lines('Edit', { file_path: join(garden, 'windows.txt'), old_string: 'one\ntwo', new_string: 'one\nTWO' }))!.filter((l) => /^[+-]/.test(l))).toEqual(['-two', '+TWO'])
  })

  it('shows nothing when the edit does not fit, changes nothing or is not an edit', async () => {
    expect(await previewEdit('Edit', { file_path: file, old_string: 'missing', new_string: 'x' })).toBeUndefined()
    expect(await previewEdit('Edit', { file_path: file, old_string: 'two', new_string: 'two' })).toBeUndefined()
    expect(await previewEdit('MultiEdit', { file_path: file, edits: 'none' })).toBeUndefined()
    expect(await previewEdit('Bash', { command: 'echo' })).toBeUndefined()
    expect(await previewEdit('Edit', { file_path: 5 })).toBeUndefined()
    expect(await previewEdit('Edit', { file_path: join(garden, 'image.png'), old_string: 'a', new_string: 'b' })).toBeUndefined()
  })

  it('changes nothing by itself', () => expect(read(file)).toBe('one\ntwo\nthree\nfour\nfive\nsix\nseven\neight\n'))

  it('never opens a file with logins', async () => {
    const login = write(join(claude, '.credentials.json'), '{\n"token": "invented"\n}\n')
    expect(await previewEdit('Edit', { file_path: login, old_string: '}', new_string: ']' })).toBeUndefined()
    expect(await previewEdit('Write', { file_path: login, content: '{}' })).toBeUndefined()
  })
})
