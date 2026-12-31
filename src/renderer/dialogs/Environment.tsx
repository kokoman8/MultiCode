// A saved place to work: folder, variables and defaults.
import { Folder, Plus, Trash2, X } from 'lucide-react'
import { useEffect, useState, type ReactNode } from 'react'
import type { Environment, PermissionMode } from '../../shared/types.ts'
import { effortName, MODES } from '../../shared/defaults.ts'
import { useCapabilities } from '../chat/pickers.tsx'
import { call, messageOf } from '../lib/api.ts'
import { attempt, closeDialog, confirm, notify, setEnvironments, useApp, type Dialog } from '../state/app.ts'
import { Button, IconButton, Row, Select, TextInput, Toggle } from '../ui/basics.tsx'
import { DialogFrame } from '../ui/dialog.tsx'
import { baseName } from '../lib/util.ts'

interface Variable {
  key: number
  name: string
  value: string
}
let nextKey = 1

/** Reads "NAME=value" lines, as they stand in .env files. */
export function parseEnv(text: string): { name: string; value: string }[] {
  return text.split(/\r?\n/).flatMap((line) => {
    const m = /^\s*(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*?)\s*$/.exec(line)
    if (!m || /^\s*#/.test(line)) return []
    const quoted = /^(['"])(.*?)\1\s*(?:#.*)?$/.exec(m[2]!)
    return [{ name: m[1]!, value: quoted ? quoted[2]! : m[2]!.replace(/\s+#.*$/, '') }]
  })
}

export function EnvironmentDialog({ dialog: d }: { dialog: Extract<Dialog, { kind: 'environment' }> }): ReactNode {
  const allowBypass = useApp((s) => s.settings.allowBypass)
  const [env, setEnv] = useState<Omit<Environment, 'variables'>>(() => d.env ? { ...d.env } : { id: '', name: d.folder ? baseName(d.folder) : '', folder: d.folder ?? '', extraDirs: [] })
  const [variables, setVariables] = useState<Variable[]>([])
  const [ready, setReady] = useState(!d.env)
  const [error, setError] = useState<string>()
  const caps = useCapabilities('claude', env.folder || undefined)
  useEffect(() => {
    if (!d.env) return
    call('env.values', { id: d.env.id }).then((values) => (setVariables(Object.entries(values).map(([name, value]) => ({ key: nextKey++, name, value }))), setReady(true)), (e) => setError(messageOf(e)))
  }, [])
  const change = (patch: Partial<typeof env>): void => setEnv((e) => ({ ...e, ...patch }))
  /** Leaves a default out when it is not chosen. */
  const pick = (key: 'model' | 'effort' | 'mode', value: string): void => setEnv(({ [key]: _, ...rest }) => (value ? { ...rest, [key]: value } : rest) as typeof env)
  const setVariable = (key: number, patch: Partial<Variable>): void => setVariables((list) => list.map((v) => (v.key === key ? { ...v, ...patch } : v)))
  const pasteInto = (key: number, text: string): boolean => {
    const found = parseEnv(text)
    if (!/=/.test(text) || found.length === 0) return false
    setVariables((list) => [...list.filter((v) => v.key !== key && v.name && !found.some((f) => f.name === v.name)), ...found.map((f) => ({ key: nextKey++, ...f }))])
    return true
  }
  const addFolder = async (extra: boolean): Promise<void> => {
    const dir = await attempt(call('files.pickFolder', { title: extra ? 'Another folder' : 'Folder of this environment' }))
    if (dir) change(extra ? { extraDirs: [...new Set([...env.extraDirs, dir])] } : { folder: dir, ...(env.name ? {} : { name: baseName(dir) }) })
  }
  const save = async (): Promise<void> => {
    const values = Object.fromEntries(variables.filter((v) => v.name.trim()).map((v) => [v.name.trim(), v.value]))
    try {
      setEnvironments(await call('env.save', { env: { ...env, name: env.name.trim() }, values }))
      closeDialog(d)
      notify({ tone: 'success', text: `“${env.name.trim()}” is saved`, detail: 'Pick it next to the folder when you start a chat.' })
    } catch (e) {
      setError(messageOf(e))
    }
  }
  const remove = async (): Promise<void> => {
    if (!(await confirm(`Remove the environment “${env.name}”?`, 'Remove', 'Its variables are removed too. The folder and your chats stay.'))) return
    const list = await attempt(call('env.delete', { id: env.id }))
    if (list) (setEnvironments(list), closeDialog(d))
  }
  const models = (caps?.models ?? []).filter((m) => m.id !== 'default')
  const efforts = [...new Set(models.flatMap((m) => m.efforts.map((e) => e.id)))]
  return (
    <DialogFrame title={d.env ? 'Edit environment' : 'New environment'} className="medium" onClose={() => closeDialog(d)} footer={<>{d.env && <Button tone="ghost" icon={Trash2} onClick={() => void remove()}>Remove</Button>}<span className="grow" /><Button onClick={() => closeDialog(d)}>Cancel</Button><Button tone="primary" disabled={!env.name.trim() || !ready} onClick={() => void save()}>Save</Button></>}>
      <label className="field"><span>Name</span><TextInput data-first value={env.name} maxLength={80} placeholder="Web app, staging" onChange={(e) => change({ name: e.target.value })} /></label>
      <div className="field"><span>Folder</span><div className="field-line"><button type="button" className="folder-field" title={env.folder} onClick={() => void addFolder(false)}><Folder size={15} /><span className="cut">{env.folder || 'Any folder, chosen for each chat'}</span></button>{env.folder && <IconButton icon={X} size={14} label="No fixed folder" onClick={() => change({ folder: '' })} />}</div></div>
      <div className="field"><span>More folders Claude may use</span>
        {env.extraDirs.map((dir) => <div key={dir} className="field-line"><span className="cut mono">{dir}</span><span className="grow" /><IconButton icon={X} size={14} label={`Remove ${baseName(dir)}`} onClick={() => change({ extraDirs: env.extraDirs.filter((x) => x !== dir) })} /></div>)}
        <Button size="small" icon={Plus} onClick={() => void addFolder(true)}>Add folder</Button>
      </div>
      <div className="field"><span>Environment variables</span>
        {variables.map((v) => (
          <div key={v.key} className="field-line variable">
            <TextInput value={v.name} placeholder="NAME" aria-label="Name" className="mono" onChange={(e) => setVariable(v.key, { name: e.target.value })} onPaste={(e) => pasteInto(v.key, e.clipboardData.getData('text')) && e.preventDefault()} />
            <TextInput value={v.value} placeholder="Value" aria-label={`Value of ${v.name || 'the variable'}`} className="mono" onChange={(e) => setVariable(v.key, { value: e.target.value })} />
            <IconButton icon={X} size={14} label="Remove variable" onClick={() => setVariables((list) => list.filter((x) => x.key !== v.key))} />
          </div>
        ))}
        <Button size="small" icon={Plus} disabled={!ready} onClick={() => setVariables((list) => [...list, { key: nextKey++, name: '', value: '' }])}>Add variable</Button>
        <small className="muted">You can paste a whole .env file into a name field. Values are stored encrypted for your Windows user. They reach Claude, its commands and the terminal of the chat.</small>
      </div>
      <Row label="Model"><Select label="Model" value={env.model ?? ''} options={[{ id: '', label: 'As in settings' }, ...models.map((m) => ({ id: m.id, label: m.name }))]} onChange={(v) => pick('model', v)} /></Row>
      <Row label="Effort"><Select label="Effort" value={env.effort ?? ''} options={[{ id: '', label: 'As in settings' }, ...efforts.map((e) => ({ id: e, label: effortName(e) }))]} onChange={(v) => pick('effort', v)} /></Row>
      <Row label="Permission mode"><Select label="Permission mode" value={env.mode ?? ''} options={[{ id: '' as PermissionMode | '', label: 'Last used in the folder' }, ...MODES.filter((m) => m.id !== 'bypassPermissions' || allowBypass).map((m) => ({ id: m.id as PermissionMode | '', label: m.name }))]} onChange={(v) => pick('mode', v)} /></Row>
      <Row label="Start in a git worktree" help="Each chat gets its own copy on its own branch."><Toggle label="Start in a git worktree" on={env.worktree === true} onChange={(worktree) => change({ worktree })} /></Row>
      {error && <div className="notice-row error" role="alert">{error}</div>}
    </DialogFrame>
  )
}
