// Permission rules: what Claude may do without asking, must ask for, or may not do.
import { Plus, ShieldCheck, X } from 'lucide-react'
import { useState, type ReactNode } from 'react'
import type { RuleEntry } from '../../shared/types.ts'
import { call } from '../lib/api.ts'
import { openIn } from '../lib/open.ts'
import { attempt, go, openDialog } from '../state/app.ts'
import { Button, Empty, IconButton, Loading, Select, TextInput } from '../ui/basics.tsx'
import { fuzzy, plural, useLoad } from '../lib/util.ts'
import { PageFrame, ProjectSelect } from './Page.tsx'

type Scope = 'user' | 'project' | 'local'
const SCOPES: Record<RuleEntry['scope'], string> = { user: 'All projects', project: 'This project, shared', local: 'This project, only you', managed: 'This PC' }
const BEHAVIORS = [
  { id: 'deny', name: 'Never', help: 'Claude may not do this. These win over the others.' },
  { id: 'ask', name: 'Always ask', help: 'A card asks you every time, in every mode.' },
  { id: 'allow', name: 'Allowed', help: 'Runs without asking.' }
] as const

export function Rules({ folder }: { folder?: string }): ReactNode {
  const list = useLoad(() => call('rules.list', folder ? { cwd: folder } : {}), folder)
  const [query, setQuery] = useState('')
  const [rule, setRule] = useState('')
  const [behavior, setBehavior] = useState<RuleEntry['behavior']>('allow')
  const [scope, setScope] = useState<Scope>('user')
  const edit = async (action: 'add' | 'remove', r: { scope: Scope; behavior: RuleEntry['behavior']; rule: string }): Promise<void> => {
    const next = await attempt(call('rules.edit', { action, ...r, ...(folder ? { cwd: folder } : {}) }), action === 'add' ? 'The rule was not added' : 'The rule was not removed')
    if (next) (list.set(next), action === 'add' && setRule(''))
  }
  const place = folder ? scope : 'user'
  const add = (): void => void (rule.trim() && edit('add', { scope: place, behavior, rule: rule.trim() }))
  return (
    <PageFrame title="Permission rules" help="They are part of your Claude Code settings, so they also count in the terminal. “Always allow” on a card adds one here." tools={<><Button onClick={() => openDialog({ kind: 'hooks', ...(folder ? { folder } : {}) })}>Hooks</Button><ProjectSelect folder={folder} onChange={(f) => go({ page: 'rules', ...(f ? { folder: f } : {}) }, true)} /></>}>
      <form className="panel rule-form" onSubmit={(e) => (e.preventDefault(), add())}>
        <TextInput className="mono" value={rule} aria-label="Rule" placeholder="Bash(npm test:*), Read(./secrets/**), WebFetch(domain:example.com)" onChange={(e) => setRule(e.target.value)} />
        <Select label="What happens" value={behavior} options={BEHAVIORS.map((b) => ({ id: b.id, label: b.name, detail: b.help }))} onChange={setBehavior} />
        {folder && <Select label="Where it counts" value={scope} options={(['user', 'project', 'local'] as const).map((s) => ({ id: s, label: SCOPES[s] }))} onChange={setScope} />}
        <Button tone="primary" icon={Plus} disabled={!rule.trim()} onClick={add}>Add</Button>
      </form>
      {(list.value?.length ?? 0) > 12 && <input className="text-input page-search" value={query} placeholder="Find a rule" aria-label="Find a rule" onChange={(e) => setQuery(e.target.value)} />}
      {!list.value ? list.error ? <Empty title="The rules could not be read">{list.error}</Empty> : <Loading /> : list.value.length === 0 ? <Empty icon={ShieldCheck} title="No rules yet">Claude asks for everything that its permission mode does not allow.</Empty> : BEHAVIORS.map((b) => {
        const rules = list.value!.filter((r) => r.behavior === b.id && (!query.trim() || (fuzzy(r.rule, query) ?? 0) > 6))
        return rules.length > 0 && (
          <section key={b.id}>
            <h3>{b.name} <span className="muted">{plural(rules.length, 'rule')}</span></h3><p className="muted">{b.help}</p>
            {rules.map((r) => <div key={`${r.scope}${r.rule}`} className="rule"><code className="wrap">{r.rule}</code><span className="grow" /><button type="button" className="text-button" title={r.file} onClick={() => void openIn(undefined, r.file, 'default')}>{SCOPES[r.scope]}</button>{r.scope !== 'managed' && <IconButton icon={X} size={14} label="Remove rule" onClick={() => void edit('remove', { scope: r.scope as Scope, behavior: r.behavior, rule: r.rule })} />}</div>)}
          </section>
        )
      })}
    </PageFrame>
  )
}
