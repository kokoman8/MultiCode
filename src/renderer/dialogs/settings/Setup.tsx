import { useEffect, useState } from 'react'
import { call, messageOf } from '../../lib/api.ts'
import { attempt, closeDialog, openDialog, saveSettings, useApp } from '../../state/app.ts'
import { Button, Row, Toggle } from '../../ui/basics.tsx'
import type { Out } from '../../../shared/ipc.ts'

const providers = [
  { id: 'claude', name: 'Claude Code', url: 'https://code.claude.com/docs/en/setup', command: 'claude auth login', hint: 'Use the native Windows installer in your home folder under .local/bin.' },
  { id: 'codex', name: 'OpenAI Codex', url: 'https://developers.openai.com/codex/cli/', command: 'codex login', hint: 'With Node.js installed, run npm.cmd install -g @openai/codex.' }
] as const

export function Setup() {
  const [state, set] = useState<Out<'setup.check'>>()
  const [busy, checking] = useState(false)
  const check = async () => {
    checking(true)
    set(await attempt(call('setup.check')))
    checking(false)
  }
  useEffect(() => { void check() }, [])
  return <>
    <div className="page-head"><h3>Welcome to MultiCode</h3>
      <p className="muted">Choose one provider to get started. Your CLI handles sign-in. You can close this window and return to Settings → Setup anytime.</p></div>
    <h4>1. Install a CLI and sign in</h4>
    {providers.map(p => {
      const status = state?.[p.id]
      const ready = status === 'ok'
      const label = busy ? 'Checking…' : ready ? 'Signed in' : status === 'missing' ? 'Not found' : status === 'signed-out' ? 'Sign-in required' : 'Could not verify login'
      return <Row key={p.id} label={p.name} help={<>{label}{!ready && !busy && <p>{status === 'missing' ? p.hint : 'Run ' + p.command + ' in a terminal to sign in.'}</p>}</>}>
        {!ready && !busy && (status === 'missing'
          ? <Button onClick={() => void attempt(call('app.openExternal', { url: p.url }))}>Install guide</Button>
          : <Button onClick={() => openDialog({ kind: 'terminal', title: 'Sign in to ' + p.name, command: p.command, text: 'Press Enter, complete sign-in and close this terminal.', done: () => void check() })}>Sign in</Button>)}
      </Row>
    })}
    <Row label="2. Verify setup" help="If you installed a CLI or changed PATH, quit MultiCode from the tray and reopen it.">
      <Button disabled={busy} onClick={() => void check()}>Check again</Button>
    </Row>
    <Row label="Multiple Claude accounts" help={state?.cswap ? 'cswap detected. Manage logins under Accounts.' : 'Optional. A single login works without cswap.'}>
      <Button onClick={() => void attempt(call('app.openExternal', { url: 'https://github.com/kokoman8/MultiCode/blob/main/docs/accounts.md' }))}>Account guide</Button>
    </Row>
    <Row label="3. Start a chat" help="Click New, choose a trusted folder and select a signed-in provider under the message box.">
      <Button onClick={() => closeDialog()}>Done</Button>
    </Row>
  </>
}

export function Maintenance() {
  const enabled = useApp(s => !!s.settings.checkUpdates)
  const [status, show] = useState('')
  const [next, setNext] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const act = async (action: 'check' | 'install' | 'backup' | 'restore') => {
    setBusy(true)
    show(action === 'install' ? 'Downloading and verifying…' : 'Working…')
    try {
      if (action === 'check') {
        const version = await call('updates.check')
        setNext(version)
        show(version ? 'Version ' + version + ' available' : 'Up to date')
      } else if (action === 'install') show(await call('updates.install'))
      else show(await call('settings.transfer', { action }))
    } catch (error) { show(messageOf(error)) }
    finally { setBusy(false) }
  }
  return <>
    <Row label="Automatic update checks" help="Contact GitHub on startup and daily. Installation requires your confirmation.">
      <Toggle label="Automatic update checks" on={enabled} onChange={checkUpdates => void saveSettings({ checkUpdates })} />
    </Row>
    <Row label="Windows updates" help="Check stable releases from kokoman8/MultiCode.">
      <Button disabled={busy} onClick={() => void act('check')}>Check for updates</Button>
      {next && <Button disabled={busy} onClick={() => void act('install')}>Download and install</Button>}
    </Row>
    <Row label="Portable preferences" help="Transfer appearance, model choices, notifications and other preferences. Excludes accounts, chats, paths and tool permissions.">
      <Button disabled={busy} onClick={() => void act('backup')}>Back up</Button>
      <Button disabled={busy} onClick={() => void act('restore')}>Restore</Button>
    </Row>
    {status && <p role="status">{status}</p>}
  </>
}
