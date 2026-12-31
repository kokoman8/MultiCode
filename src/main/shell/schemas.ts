// Every argument from the interface is checked here before anything uses it.
import { z } from 'zod'
import type { CallName, In } from '../../shared/ipc.ts'

const id = z.string().min(1).max(200).regex(/^[\w:.-]+$/)
const path = z.string().min(1).max(4000)
const text = z.string().max(5_000_000)
const short = z.string().max(500)
const url = z.string().max(8000)
const provider = z.enum(['claude', 'codex'])
const mode = z.enum(['default', 'acceptEdits', 'plan', 'auto', 'bypassPermissions', 'dontAsk'])
const viewMode = z.enum(['normal', 'focus', 'thinking', 'verbose'])
const worktree = z.enum(['keep', 'discard']).optional()
const scope = z.enum(['user', 'project', 'local'])
const none = z.undefined().or(z.null()) as unknown as z.ZodType<void>
const attachment = z.object({
  kind: z.enum(['image', 'document', 'file', 'folder', 'element']),
  name: z.string().max(1000),
  path: path.optional(),
  mediaType: short.optional(),
  size: z.number().optional(),
  src: z.string().max(8000).optional(),
  note: z.string().max(200_000).optional()
})
const attachments = z.array(attachment).max(50).optional()
const decision = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('allow'), always: z.number().int().min(0).optional(), session: z.boolean().optional() }),
  z.object({ kind: z.literal('deny'), message: z.string().max(20_000).optional() }),
  z.object({ kind: z.literal('answers'), answers: z.record(z.string(), z.string()), notes: z.record(z.string(), z.string()).optional() }),
  z.object({ kind: z.literal('approve-plan'), mode, feedback: z.string().max(20_000).optional() }),
  z.object({ kind: z.literal('revise-plan'), message: z.string().max(20_000) }),
  z.object({ kind: z.literal('form'), action: z.enum(['accept', 'decline', 'cancel']), content: z.record(z.string(), z.unknown()).optional() })
])
const environment = z.object({
  id: z.string().max(100), name: z.string().min(1).max(100), folder: z.string().max(4000), extraDirs: z.array(path).max(20),
  model: short.optional(), effort: short.optional(), mode: mode.optional(), worktree: z.boolean().optional()
})
const settings = z
  .object({
    checkUpdates: z.boolean(), setupSeen: z.boolean(),
    theme: z.enum(['system', 'light', 'dark']), uiFont: z.enum(['system', 'dyslexic', 'mono']), replyFont: z.enum(['sans', 'serif', 'mono']),
    codeFont: short, codeTheme: z.enum(['auto', 'github', 'contrast']), transcriptWidth: z.enum(['narrow', 'wide', 'full']),
    zoom: z.number().min(0.5).max(3), motion: z.enum(['system', 'on', 'off']), contrast: z.enum(['normal', 'high']),
    scrollOnSend: z.boolean(), singleKeys: z.boolean(), viewMode, suggestions: z.boolean(), allowBypass: z.boolean(),
    defaultModel: short.optional(), defaultEffort: short.optional(), branchPrefix: z.string().max(60).regex(/^[\w./-]*$/), worktreeLocation: z.string().max(4000),
    worktreeByDefault: z.boolean(), scratchLocation: z.string().max(4000), linksIn: z.enum(['ask', 'pane', 'external']), editor: short.optional(),
    desktopTools: z.boolean(), browserTools: z.boolean(), keepCookies: z.boolean(),
    notifications: z.object({ finished: z.boolean(), needsMe: z.boolean(), sound: z.boolean() }),
    quietHours: z.object({ on: z.boolean(), from: z.string().regex(/^\d\d:\d\d$/), to: z.string().regex(/^\d\d:\d\d$/), days: z.array(z.number().int().min(0).max(6)) }),
    breakReminder: z.object({ on: z.boolean(), minutes: z.number().int().min(5).max(600) }),
    closeToTray: z.boolean(), startWithWindows: z.boolean(), idleMinutes: z.number().int().min(0).max(1440), autoArchive: z.boolean(), autoSave: z.boolean(),
    autoSwitch: z.object({ on: z.boolean(), threshold: z.number().min(40).max(99.9) }), codexModel: short.optional(), codexEffort: short.optional()
  })
  .partial()

// Only portable preferences. Never restore executable paths or enable tools, account changes or permissions.
const portable = settings.omit({
  checkUpdates: true, setupSeen: true, allowBypass: true, editor: true, worktreeLocation: true,
  scratchLocation: true, desktopTools: true, browserTools: true, autoSwitch: true,
  startWithWindows: true, autoArchive: true, autoSave: true, keepCookies: true
})
export const preferences = z.object({ format: z.literal('MultiCode/preferences/1'), settings: portable })
export const restorePreferences = z.object({ format: z.literal('MultiCode/preferences/1'), settings: portable.strict() }).strict()

type Schemas = { [K in CallName]: z.ZodType<In<K>, unknown> }

/** zod reads `key?: T` as `T | undefined`, which the strict types tell apart; at run time it is the same. */
const as = (schema: z.ZodType): any => schema

export const SCHEMAS: Schemas = {
  'voice.speak': as(z.object({ text: z.string().min(1).max(100000) })), 'voice.listen': none, 'voice.cancel': none,
  'app.info': none, 'app.openExternal': as(z.object({ url })), 'app.theme': as(z.object({ bar: z.string().regex(/^#[0-9a-f]{6}$/i), symbol: z.string().regex(/^#[0-9a-f]{6}$/i) })), 'app.quit': none,
  'window.open': as(z.object({ sessionId: id, pane: short.optional() })),
  'window.viewing': as(z.object({ ids: z.array(id).max(20), focused: id.optional() })),
  'window.dockPane': as(z.object({ sessionId: id, pane: short })),
  'setup.check': none, 'updates.check': none, 'updates.install': none, 'settings.transfer': as(z.object({ action: z.enum(['backup','restore']) })),
  'settings.get': none, 'settings.set': as(settings),
  'env.list': none, 'env.values': as(z.object({ id })), 'env.save': as(z.object({ env: environment, values: z.record(z.string().max(200), z.string().max(20_000)) })), 'env.delete': as(z.object({ id })),
  'sessions.list': none,
  'sessions.create': as(z.object({
    provider, cwd: path.optional(), extraDirs: z.array(path).max(20).optional(), model: short.optional(), effort: short.optional(), ultracode: z.boolean().optional(), mode: mode.optional(),
    worktree: z.object({ base: short.optional() }).optional(), environment: id.optional(), agent: short.optional(), text, attachments, parentId: id.optional(), title: short.optional()
  })),
  'sessions.open': as(z.object({ id })), 'sessions.older': as(z.object({ id })),
  'sessions.send': as(z.object({ id, text, attachments, from: z.enum(['button', 'comments']).optional(), now: z.boolean().optional() })),
  'sessions.stop': as(z.object({ id })), 'sessions.sendNow': as(z.object({ id, uuid: z.string().min(1).max(100) })), 'stats.chat': as(z.object({ id })), 'stats.all': none, 'sessions.decide': as(z.object({ id, requestId: z.string().min(1).max(300), decision })),
  'sessions.set': as(z.object({ id, model: short.optional(), effort: short.optional(), ultracode: z.boolean().optional(), mode: mode.optional(), viewMode: viewMode.optional() })),
  'sessions.rename': as(z.object({ id, title: short })), 'sessions.pin': as(z.object({ id, pinned: z.boolean() })), 'sessions.unread': as(z.object({ id, unread: z.boolean() })),
  'sessions.archive': as(z.object({ id, archived: z.boolean(), worktree })), 'sessions.delete': as(z.object({ id, transcript: z.boolean(), worktree })), 'sessions.deleteInfo': as(z.object({ id })),
  'sessions.fork': as(z.object({ id, at: id.optional(), cwd: path.optional() })), 'sessions.group': as(z.object({ id, group: id.nullable() })),
  'sessions.rewind': as(z.object({ id, uuid: id, files: z.boolean(), chat: z.boolean(), dryRun: z.boolean().optional() })),
  'sessions.stopTask': as(z.object({ id, taskId: id })), 'sessions.background': as(z.object({ id, toolUseId: id.optional() })),
  'sessions.output': as(z.object({ id, itemId: id, parent: id.optional() })), 'sessions.subagent': as(z.object({ id, toolUseId: id })), 'sessions.context': as(z.object({ id })),
  'sessions.addDir': as(z.object({ id, dir: path })), 'sessions.removeDir': as(z.object({ id, dir: path })),
  'sessions.export': as(z.object({ id, format: z.enum(['markdown', 'text']) })),
  'sessions.search': as(z.object({ query: short, limit: z.number().int().min(1).max(200).optional() })),
  'sessions.checkLock': as(z.object({ id })), 'sessions.side': as(z.object({ id })), 'sessions.restart': as(z.object({ id })),
  'sessions.mcp': as(z.object({ id, server: short.optional(), action: z.enum(['status', 'reconnect', 'enable', 'disable']) })), 'sessions.prompts': as(z.object({ id })),
  'groups.create': as(z.object({ name: z.string().min(1).max(100) })), 'groups.rename': as(z.object({ id, name: z.string().min(1).max(100) })), 'groups.delete': as(z.object({ id })),
  'groups.collapse': as(z.object({ id, collapsed: z.boolean() })),
  'handoff.preview': as(z.object({ id, to: provider })), 'handoff.send': as(z.object({ id, to: provider, text, model: short.optional(), effort: short.optional() })),
  'capabilities.get': as(z.object({ provider, cwd: path.optional(), refresh: z.boolean().optional() })),
  'files.pickFolder': as(z.object({ title: short.optional() })), 'files.pickFiles': as(z.object({ from: path.optional() })), 'files.recent': none,
  'files.list': as(z.object({ sessionId: id, dir: path.optional() })), 'files.search': as(z.object({ cwd: path, query: short, limit: z.number().int().min(1).max(500).optional() })),
  'files.read': as(z.object({ sessionId: id, path })), 'files.write': as(z.object({ sessionId: id, path, text, mtime: z.number(), force: z.boolean().optional() })),
  'files.open': as(z.object({ path, in: short, line: z.number().int().min(1).optional(), sessionId: id.optional() })), 'files.resolve': as(z.object({ sessionId: id, path })), 'files.editors': none,
  'files.attachShown': as(z.object({ src: z.string().max(3000).startsWith('sb-media://') })),
  'files.attach': as(z.object({ name: z.string().max(1000), type: short, bytes: z.instanceof(Uint8Array).refine((b) => b.length <= 60 * 1024 * 1024, 'Files up to 60 MB can be attached.') })),
  'files.describe': as(z.object({ paths: z.array(path).max(50), sessionId: id.optional() })),
  'git.info': as(z.object({ cwd: path })), 'changes.list': as(z.object({ id, base: short.optional() })), 'changes.diff': as(z.object({ id, path, base: short.optional() })),
  'pr.status': as(z.object({ id, refresh: z.boolean().optional() })), 'pr.set': as(z.object({ id, url, autoFix: z.boolean().optional(), merge: z.boolean().optional() })),
  'worktrees.list': none, 'worktrees.remove': as(z.object({ path, force: z.boolean() })),
  'term.list': as(z.object({ sessionId: id })), 'term.open': as(z.object({ sessionId: id, cols: z.number().int().min(1).max(1000), rows: z.number().int().min(1).max(1000), connection: z.union([
    z.object({ kind: z.enum(['ssh', 'wsl']), destination: short, provider }),
    z.object({ kind: z.literal('remote'), folder: path })
  ]).optional() })),
  'term.read': as(z.object({ id })), 'term.write': as(z.object({ id, data: z.string().max(5_000_000) })), 'term.resize': as(z.object({ id, cols: z.number().int().min(1).max(1000), rows: z.number().int().min(1).max(1000) })), 'term.close': as(z.object({ id })),
  'browser.state': as(z.object({ sessionId: id })), 'browser.open': as(z.object({ sessionId: id, url: url.optional(), newTab: z.boolean().optional() })),
  'browser.tab': as(z.object({ sessionId: id, tabId: id, action: z.enum(['select', 'close', 'back', 'forward', 'reload', 'stop']) })),
  'browser.bounds': as(z.object({ sessionId: id, rect: z.object({ x: z.number(), y: z.number(), width: z.number(), height: z.number() }).nullable(), scale: z.number().optional() })),
  'browser.still': as(z.object({ sessionId: id })), 'browser.server': as(z.object({ sessionId: id, name: short, action: z.enum(['start', 'stop', 'stop-all']) })), 'browser.logs': as(z.object({ sessionId: id, name: short })),
  'browser.pick': as(z.object({ sessionId: id, on: z.boolean() })), 'browser.options': as(z.object({ sessionId: id, autoVerify: z.boolean().optional() })), 'browser.clear': none, 'browser.sites': none, 'browser.revoke': as(z.object({ site: short })),
  'accounts.get': none, 'accounts.refresh': none, 'accounts.switch': as(z.object({ number: z.number().int().min(0).max(1000) })), 'accounts.auto': as(z.object({ on: z.boolean(), threshold: z.number().min(40).max(99.9).optional() })),
  'codex.get': as(z.object({ refresh: z.boolean().optional() })),
  'memory.overview': as(z.object({ cwd: path.optional() })), 'memory.projects': none, 'memory.files': as(z.object({ slug: z.string().min(1).max(500).regex(/^[\w.-]+$/) })), 'memory.read': as(z.object({ path })),
  'memory.write': as(z.object({ path, text, mtime: z.number().optional() })), 'memory.delete': as(z.object({ path })), 'memory.auto': as(z.object({ enabled: z.boolean() })),
  'import.preview': none, 'import.run': as(z.object({ ids: z.array(id).max(10_000), groups: z.boolean(), scratchTo: path.optional() })), 'import.saveReport': as(z.object({ text })),
  'plugins.list': as(z.object({ cwd: path.optional() })), 'plugins.act': as(z.object({ action: z.enum(['install', 'uninstall', 'enable', 'disable', 'update']), id: z.string().min(1).max(300).regex(/^[\w.@/-]+$/), scope: scope.optional(), cwd: path.optional() })),
  'plugins.market': as(z.object({ action: z.enum(['add', 'remove', 'update']), source: z.string().min(1).max(1000).regex(/^[^-]/) })), 'skills.list': as(z.object({ cwd: path.optional() })), 'mcp.list': as(z.object({ cwd: path.optional() })),
  'mcp.act': as(z.object({
    action: z.enum(['add', 'remove']), name: z.string().min(1).max(100).regex(/^[\w.-]+$/), scope, cwd: path.optional(), url: url.optional(), transport: z.enum(['http', 'sse']).optional(),
    command: path.optional(), args: z.array(z.string().max(4000)).max(100).optional(), env: z.record(z.string(), z.string()).optional()
  })),
  'rules.list': as(z.object({ cwd: path.optional() })), 'rules.edit': as(z.object({ action: z.enum(['add', 'remove']), scope, behavior: z.enum(['allow', 'ask', 'deny']), rule: z.string().min(1).max(2000), cwd: path.optional() })),
  'hooks.list': as(z.object({ cwd: path.optional() }))
}
