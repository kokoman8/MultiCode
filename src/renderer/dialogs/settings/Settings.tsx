// The settings window: navigation, search and the pages.
import { Bell, BookText, Bot, ChartNoAxesColumn, Code, Download, Globe, HeartPulse, Info, Laptop, Palette, Plug, Puzzle, Search, UsersRound, type LucideIcon } from 'lucide-react'
import { useMemo, useState, type ReactNode } from 'react'
import { closeDialog, go, type Dialog } from '../../state/app.ts'
import { Empty } from '../../ui/basics.tsx'
import { DialogFrame } from '../../ui/dialog.tsx'
import { cx, fuzzy } from '../../lib/util.ts'
import { AppearancePage, AppPage, BrowserPage, ChatGptPage, CodePage, EnvironmentsPage, InstructionsPage, NotificationsPage, UsagePage, WellbeingPage } from './pages.tsx'
import { Setup } from './Setup.tsx'
import { Accounts } from '../../shell/AccountMenu.tsx'

interface Page {
  id: string
  name: string
  icon: LucideIcon
  words: string
  draw?(): ReactNode
  /** Leads to a page of the main window. */
  leave?(): void
}

const PAGES: Page[] = [
  { id: 'accounts', name: 'Accounts', icon: UsersRound, words: 'switch cswap login automatic threshold plan', draw: () => <Accounts full /> },
  { id: 'usage', name: 'Usage', icon: ChartNoAxesColumn, words: 'limits session week pace reset percent codex chatgpt', draw: () => <UsagePage /> },
  { id: 'appearance', name: 'Appearance', icon: Palette, words: 'theme dark light font size zoom width contrast motion animation code', draw: () => <AppearancePage /> },
  { id: 'instructions', name: 'Instructions', icon: BookText, words: 'claude.md memory remember auto', draw: () => <InstructionsPage /> },
  { id: 'notifications', name: 'Notifications', icon: Bell, words: 'windows sound finished needs me quiet hours', draw: () => <NotificationsPage /> },
  { id: 'wellbeing', name: 'Wellbeing', icon: HeartPulse, words: 'quiet hours break reminder', draw: () => <WellbeingPage /> },
  { id: 'code', name: 'Code', icon: Code, words: 'model effort bypass permissions worktree branch prefix scratch folder editor autosave archive suggestions view transcript', draw: () => <CodePage /> },
  { id: 'environments', name: 'Environments', icon: Laptop, words: 'folder variables env', draw: () => <EnvironmentsPage /> },
  { id: 'browser', name: 'Browser', icon: Globe, words: 'links cookies sites approval tools desktop computer use windows apps', draw: () => <BrowserPage /> },
  { id: 'chatgpt', name: 'ChatGPT', icon: Bot, words: 'codex openai model effort', draw: () => <ChatGptPage /> },
  { id: 'setup', name: 'Setup', icon: Laptop, words: 'install login sign in verify cli', draw: () => <Setup /> },
  { id: 'app', name: 'App', icon: Info, words: 'tray start windows version idle data folder about updates backup restore', draw: () => <AppPage /> },
  { id: 'plugins', name: 'Plugins and skills', icon: Puzzle, words: 'marketplace install skills agents', leave: () => go({ page: 'plugins' }) },
  { id: 'mcp', name: 'MCP servers', icon: Plug, words: 'servers tools connect', leave: () => go({ page: 'mcp' }) },
  { id: 'import', name: 'Import from Claude', icon: Download, words: 'transfer chats groups', leave: () => go({ page: 'import' }) }
]

export function SettingsDialog({ dialog: d }: { dialog: Extract<Dialog, { kind: 'settings' }> }): ReactNode {
  const [query, setQuery] = useState('')
  const [id, setId] = useState(() => PAGES.find((p) => p.draw && (p.id === d.page || p.name.toLowerCase() === d.page?.toLowerCase()))?.id ?? 'accounts')
  const shown = useMemo(() => (query.trim() ? PAGES.map((p) => ({ p, score: Math.max(fuzzy(p.name, query) ?? 0, ...p.words.split(' ').map((w) => (w.startsWith(query.trim().toLowerCase()) ? 60 : 0))) })).filter((x) => x.score > 6).sort((a, b) => b.score - a.score).map((x) => x.p) : PAGES), [query])
  const page = PAGES.find((p) => p.id === id)!
  const pick = (p: Page): void => {
    if (p.draw) return setId(p.id)
    closeDialog(d)
    p.leave?.()
  }
  return (
    <DialogFrame title="Settings" className="settings" onClose={() => closeDialog(d)}>
      <nav className="settings-nav" aria-label="Settings">
        <label className="search-field"><Search size={14} /><input data-first value={query} placeholder="Search" aria-label="Search settings" spellCheck={false} onChange={(e) => setQuery(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && shown[0] && pick(shown[0])} /></label>
        {shown.map((p) => <button key={p.id} type="button" className={cx('settings-link', p.id === id && 'on')} aria-current={p.id === id ? 'page' : undefined} onClick={() => pick(p)}><p.icon size={16} strokeWidth={1.8} /><span>{p.name}</span>{p.leave && <span className="muted">↗</span>}</button>)}
        {shown.length === 0 && <Empty title="Nothing found" />}
      </nav>
      <div className="settings-page" key={id} tabIndex={-1}>{page.draw?.()}</div>
    </DialogFrame>
  )
}
