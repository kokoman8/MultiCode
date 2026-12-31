import { expect, test } from 'vitest'
import { connectionCommand } from '../../src/main/services/connections.ts'
import type { Connection } from '../../src/shared/types.ts'
const command = (c: Connection) => connectionCommand(c, 'C:/Windows', 'D:/Apps/claude.exe')

test('SSH launches a fixed CLI and passes the host separately', () => {
  expect(command({ kind: 'ssh', destination: 'me@build-box', provider: 'claude' }).slice(1)).toEqual(['-t', 'me@build-box', 'claude'])
})
test.each(['-oProxyCommand=test', 'user@host code', 'host;cmd', '', 'user@-host', 'host\nls'])('rejects invalid SSH destination %s', destination => {
  expect(() => command({ kind: 'ssh', destination, provider: 'codex' })).toThrow()
})
test('WSL uses the default or a named distribution and starts at home', () => {
  expect(command({ kind: 'wsl', destination: '', provider: 'codex' }).slice(1)).toEqual(['--cd', '~', '--exec', 'codex'])
  expect(command({ kind: 'wsl', destination: 'Ubuntu-24.04', provider: 'claude' }).slice(1)).toEqual(['--distribution', 'Ubuntu-24.04', '--cd', '~', '--exec', 'claude'])
  expect(() => command({ kind: 'wsl', destination: '--exec', provider: 'claude' })).toThrow()
})
test('Remote Control starts the installed Claude CLI with a separate working directory', () => {
  expect(command({ kind: 'remote', folder: 'D:/Project folder' })).toEqual(['D:/Apps/claude.exe', 'remote-control'])
  expect(() => command({ kind: 'remote', folder: 'relative' })).toThrow()
})
