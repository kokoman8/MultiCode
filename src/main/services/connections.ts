import { win32 } from 'node:path'
import type { Connection } from '../../shared/types.ts'

export function connectionCommand(input: Connection, windows: string, claude: string): string[] {
  if (input.kind === 'remote') {
    if (!win32.isAbsolute(input.folder)) throw new Error('Choose a project folder first.')
    return [claude, 'remote-control']
  }
  const program = input.provider === 'claude' ? 'claude' : 'codex'
  const destination = input.destination.trim()
  const system = win32.join(windows, 'System32')
  if (input.kind === 'ssh') {
    if (!/^(?:[\w][\w.-]*@)?[\w][\w.-]*$/.test(destination)) throw new Error('Enter an SSH alias, hostname or user@host.')
    return [win32.join(system, 'OpenSSH', 'ssh.exe'), '-t', destination, program]
  }
  if (destination && !/^[\w][\w.-]*$/.test(destination)) throw new Error('Enter a WSL distribution name, such as Ubuntu-24.04.')
  return [win32.join(system, 'wsl.exe'), ...(destination ? ['--distribution', destination] : []), '--cd', '~', '--exec', program]
}
