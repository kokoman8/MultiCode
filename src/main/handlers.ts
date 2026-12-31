// What happens for each call from the interface.
import { preferences, restorePreferences } from './shell/schemas.ts'
import { latest, download } from './services/updates.ts'
import { cleanEnv } from './env.ts'
import { shell } from 'electron'
import { readFile, unlink } from 'node:fs/promises'
import { Dictation } from './services/dictation.ts'
import { connectionCommand } from './services/connections.ts'
import { existsSync } from 'node:fs'
import { stat, writeFile } from 'node:fs/promises'
import { userInfo } from 'node:os'
import { basename, join } from 'node:path'
import { app, BrowserWindow, dialog, type WebContents } from 'electron'
import type { AppInfo, Calls, WorktreeState } from '../shared/ipc.ts'
import type { Provider } from '../shared/types.ts'
import { claudePath, codexCommand, cswapPath, home, testMode } from './paths.ts'
import type { Importer } from './importer/importer.ts'
import type { Accounts } from './services/accounts.ts'
import type { CapabilityCache } from './services/capabilities.ts'
import { editRule, listHooks, listRules, listSkills } from './services/claude-files.ts'
import type { Codex } from './services/codex.ts'
import type { Environments } from './services/environments.ts'
import { folderName, type Files } from './services/files.ts'
import { BASES, changesIn, diffOf, gitInfo, isRepo, removeWorktree, samePath, worktreeState } from './services/git.ts'
import type { DevServers } from './services/launch.ts'
import type { MediaStore } from './services/media.ts'
import type { Memory } from './services/memory.ts'
import type { Plugins } from './services/plugins.ts'
import type { PullRequests } from './services/pull-requests.ts'
import { run } from './services/run.ts'
import type { Search } from './services/search.ts'
import type { Stats } from './services/stats.ts'
import { changesFromEdits, diffFromEdits } from './services/session-changes.ts'
import type { Sites } from './services/sites.ts'
import type { Terminals } from './services/terminals.ts'
import type { Manager } from './sessions/manager.ts'
import { exportName, handoffText, providerName, toMarkdown } from './sessions/writing.ts'
import type { SettingsStore } from './settings.ts'
import type { BrowserPanes } from './shell/browser.ts'
import type { Handlers } from './shell/ipc.ts'
import { openLink, type Windows } from './shell/windows.ts'

export interface Services {
  dataFolder: string
  settings: SettingsStore
  manager: Manager
  windows: Windows
  media: MediaStore
  files: Files
  environments: Environments
  capabilities: CapabilityCache
  search: Search
  stats: Stats
  terminals: Terminals
  servers: DevServers
  browser: BrowserPanes
  sites: Sites
  prs: PullRequests
  accounts: Accounts
  codex: Codex
  memory: Memory
  importer: Importer
  plugins: Plugins
  quit(): void
}

/** The chat this call is about, as the list shows it. */
export const folderOf = (s: Pick<Services, 'manager'>, id: string): string => s.manager.catalog.meta(id)?.cwd ?? home

/** Name for the greeting, taken from the Windows user. */
const displayName = (): string => {
  const [first = ''] = userInfo().username.split(/[\s._\d]+/)
  return first && first[0]!.toUpperCase() + first.slice(1)
}

export function handlers(s: Services): Handlers {
  const firstLaunch = !existsSync(join(s.dataFolder, 'settings.json'))
  let updating = false
  const { manager, windows } = s
  const { catalog } = manager
  const meta = (id: string): NonNullable<ReturnType<typeof catalog.meta>> => {
    const found = catalog.meta(id)
    if (!found) throw new Error('This chat no longer exists.')
    return found
  }
  const dictation = new Dictation()
  const parent = (from: WebContents): BrowserWindow => windows.windowOf(from) ?? windows.showMain()

  let version: Promise<string | undefined> | undefined
  const claudeVersion = (): Promise<string | undefined> =>
    (version ??= (async () => {
      if (!existsSync(claudePath)) return undefined
      const r = await run(claudePath, ['--version'])
      return /\d+\.\d+\.\d+/.exec(r.out)?.[0]
    })())

  /** When the other side was last at work in this chat; it remembers everything up to then. */
  const lastSeenBy = async (id: string, to: Provider): Promise<number | undefined> => {
    const entry = catalog.get(id)
    if (to === 'codex' ? !entry?.codexId : !(await catalog.findFile(entry?.claudeId ?? id))) return undefined
    const mine = (await manager.recent(id)).filter((i) => (i.type === 'text' || i.type === 'tool') && (i.provider ?? 'claude') === to)
    return mine.at(-1)?.at
  }

  const worktrees = async (): Promise<WorktreeState[]> => {
    const found = await Promise.all(
      catalog.entries().filter((e) => e.worktree).map(async (e) => ({ ...(await worktreeState(e.worktree!)), sessionId: e.id, title: catalog.meta(e.id)?.title ?? '' }))
    )
    return found.filter((w) => w.exists)
  }

  const voice = async <T>(from: WebContents, start: (id: number) => Promise<T>): Promise<T> => {
    const id = from.id
    const cancel = (): void => dictation.cancel(id)
    from.once('destroyed', cancel)
    from.once('did-start-navigation', cancel)
    try {
      return await start(id)
    } finally {
      from.removeListener('destroyed', cancel)
      from.removeListener('did-start-navigation', cancel)
    }
  }

  return {
    'voice.speak': ({ text }, from) => voice(from, id => dictation.speak(id, text)),
    'voice.listen': (_, from) => voice(from, id => dictation.start(id)),
    'voice.cancel': (_, from) => dictation.cancel(from.id),
    'app.info': async (): Promise<AppInfo> => {
      const [claude, codex] = [await claudeVersion(), s.codex.get().version]
      return {
        version: app.getVersion(), electron: process.versions.electron ?? '', claudePath, claudeFound: existsSync(claudePath), cswapPath, dataFolder: s.dataFolder, home,
        user: displayName(), firstLaunch, testMode, ...(claude ? { claudeVersion: claude } : {}), ...(codex && codexCommand() ? { codexVersion: codex } : {})
      }
    },
    'app.openExternal': ({ url }) => openLink(url),
    'app.theme': ({ bar, symbol }, from) => windows.bar(from, bar, symbol),
    'app.quit': () => s.quit(),

    'window.open': ({ sessionId, pane }) => windows.openChat(sessionId, pane),
    'window.viewing': ({ ids }, from) => windows.view(from, ids),
    'window.dockPane': ({ sessionId, pane }, from) => {
      windows.showMain()
      windows.main?.webContents.send('event:show', { sessionId, pane })
      const own = windows.windowOf(from)
      if (own && own !== windows.main) own.close()
    },

    'setup.check': async () => {
      const found = existsSync(claudePath)
      const [auth, codex] = await Promise.all([
        found ? run(claudePath, ['auth', 'status'], { env: cleanEnv(), timeout: 12000 }) : undefined,
        s.codex.read(true)
      ])
      return {
        claude: !auth ? 'missing' : auth.code === 0 ? 'ok' : auth.code === 1 ? 'signed-out' : 'error',
        codex: codex.status, cswap: existsSync(cswapPath)
      }
    },
    'settings.transfer': async ({ action }) => {
      const filters = [{ name: 'MultiCode preferences', extensions: ['json'] }]
      if (action === 'backup') {
        const { filePath } = await dialog.showSaveDialog({ title: 'Back up preferences', defaultPath: 'MultiCode-preferences.json', filters })
        if (!filePath) return 'Cancelled'
        const data = preferences.parse({ format: 'MultiCode/preferences/1', settings: s.settings.get() })
        await writeFile(filePath, JSON.stringify(data, null, 2))
        return 'Preferences saved'
      }
      const { filePaths } = await dialog.showOpenDialog({ title: 'Restore preferences', filters, properties: ['openFile'] })
      const file = filePaths[0]
      if (!file) return 'Cancelled'
      if ((await stat(file)).size > 65536) throw new Error('Preference file too large')
      const data = restorePreferences.safeParse(JSON.parse(await readFile(file, 'utf8')))
      if (!data.success || !Object.keys(data.data.settings).length) throw new Error('Invalid MultiCode preference backup')
      const choice = await dialog.showMessageBox({ type: 'question', message: 'Replace these preferences?', detail: Object.keys(data.data.settings).join(', '), buttons: ['Restore','Cancel'], defaultId: 1, cancelId: 1 })
      if (choice.response !== 0) return 'Cancelled'
      s.settings.set(data.data.settings)
      return 'Preferences restored'
    },
    'updates.check': async () => (await latest(app.getVersion()))?.next ?? null,
    'updates.install': async () => {
      if (testMode || !app.isPackaged || process.platform !== 'win32') throw new Error('Updates require an installed Windows build.')
      if (updating) throw new Error('An update is already in progress.')
      updating = true
      try {
        const asset = await latest(app.getVersion())
        if (!asset) return 'Already up to date'
        const file = await download(join(s.dataFolder, 'updates'), asset)
        let launched = false
        try {
          const choice = await dialog.showMessageBox({ type: 'question', message: 'Quit and install MultiCode ' + asset.next + '?',
            detail: 'GitHub SHA-256 verified. The installer may be unsigned. Close any running terminals before continuing. Reopen MultiCode from Start after installation.',
            buttons: ['Quit and install', 'Cancel'], defaultId: 1, cancelId: 1 })
          if (choice.response !== 0) return 'Cancelled'
          if (manager.rows().rows.some(row => ['starting','running','waiting'].includes(row.status))) return 'Finish active chats before installing.'
          const error = await shell.openPath(file)
          if (error) throw new Error(error)
          launched = true
          s.quit()
          return 'Installer started'
        } finally { if (!launched) await unlink(file).catch(() => {}) }
      } finally { updating = false }
    },
    'settings.get': () => s.settings.get(),
    'settings.set': (change) => s.settings.set(change),

    'env.list': () => s.environments.list(),
    'env.values': ({ id }) => s.environments.values(id),
    'env.save': ({ env, values }) => s.environments.save(env, values),
    'env.delete': ({ id }) => s.environments.remove(id),

    'sessions.list': () => manager.rows(),
    'sessions.create': async (input) => ({ id: await manager.create(input) }),
    'sessions.open': async ({ id }, from) => {
      windows.addView(from, id)
      return manager.open(id)
    },
    'sessions.older': ({ id }) => manager.older(id),
    'sessions.send': ({ id, text, attachments, from, now }) => manager.send(id, text, attachments, from ? { kind: from } : undefined, now),
    'sessions.stop': ({ id }) => manager.stop(id),
    'sessions.sendNow': ({ id, uuid }) => manager.sendNow(id, uuid),
    'stats.chat': async ({ id }) => {
      const claudeId = catalog.get(id)?.claudeId ?? id
      const path = await catalog.findFile(claudeId)
      return s.stats.chat(id, path ? { id: claudeId, path } : undefined)
    },
    'stats.all': () => s.stats.all(catalog.allFiles()),
    'sessions.decide': ({ id, requestId, decision }) => manager.decide(id, requestId, decision),
    'sessions.set': (input) => manager.set(input),
    'sessions.rename': ({ id, title }) => manager.rename(id, title),
    'sessions.pin': ({ id, pinned }) => manager.flag(id, (e) => (e.pinned = pinned)),
    'sessions.unread': ({ id, unread }) => manager.flag(id, (e) => (e.unread = unread)),
    'sessions.archive': ({ id, archived, worktree }) => manager.archive(id, archived, worktree),
    'sessions.delete': async ({ id, transcript, worktree }) => {
      const claudeId = catalog.get(id)?.claudeId ?? id
      const answer = await manager.delete(id, transcript, worktree)
      if (!answer.needsAnswer && !catalog.meta(id)) for (const gone of new Set([id, claudeId])) s.search.remove(gone)
      return answer
    },
    'sessions.deleteInfo': ({ id }) => manager.deleteInfo(id),
    'sessions.fork': async ({ id, at, cwd }) => ({ id: await manager.fork(id, at, cwd) }),
    'sessions.group': ({ id, group }) =>
      manager.flag(id, (e) => {
        if (group) e.group = group
        else delete e.group
      }),
    'sessions.rewind': (input) => manager.rewind(input),
    'sessions.stopTask': ({ id, taskId }) => manager.stopTask(id, taskId),
    'sessions.background': ({ id, toolUseId }) => manager.background(id, toolUseId),
    'sessions.output': (input) => manager.output(input),
    'sessions.subagent': ({ id, toolUseId }) => manager.subagent(id, toolUseId),
    'sessions.context': ({ id }) => manager.context(id),
    'sessions.addDir': ({ id, dir }) => manager.addDir(id, dir, true),
    'sessions.removeDir': ({ id, dir }) => manager.addDir(id, dir, false),
    'sessions.export': async ({ id, format }, from) => {
      const about = meta(id)
      const text = toMarkdown(about, await manager.whole(id), format === 'text')
      const extension = format === 'text' ? 'txt' : 'md'
      const { filePath } = await dialog.showSaveDialog(parent(from), { title: 'Export chat', defaultPath: join(app.getPath('documents'), `${exportName(about.title)}.${extension}`), filters: [{ name: format === 'text' ? 'Text' : 'Markdown', extensions: [extension] }] })
      if (!filePath) return null
      await writeFile(filePath, text)
      return filePath
    },
    'sessions.search': ({ query, limit }) => s.search.find(query, catalog.list(), (id) => catalog.owner(id), limit),
    'sessions.checkLock': ({ id }) => manager.checkLock(id),
    'sessions.side': async ({ id }) => ({ id: await manager.side(id) }),
    'sessions.restart': ({ id }) => manager.restart(id),
    'sessions.mcp': (input) => manager.mcp(input),
    'sessions.prompts': ({ id }) => manager.prompts(id),

    'groups.create': ({ name }) => {
      const group = catalog.addGroup(name)
      manager.changed()
      return group
    },
    'groups.rename': ({ id, name }) => {
      catalog.changeGroup(id, { name })
      manager.changed()
    },
    'groups.delete': ({ id }) => {
      catalog.removeGroup(id)
      manager.changed()
    },
    'groups.collapse': ({ id, collapsed }) => {
      catalog.changeGroup(id, { collapsed })
      manager.changed()
    },

    'handoff.preview': async ({ id, to }) => {
      const about = meta(id)
      const { state, items } = await manager.open(id)
      const [changes, edits, since] = await Promise.all([changesIn(about.cwd).catch(() => undefined), manager.edits(id), lastSeenBy(id, to)])
      return handoffText({ from: state.provider, to, meta: about, items, todos: state.todos, changes: changes?.files ?? [], edited: [...new Set(edits.map((e) => e.path))], ...(state.plan ? { plan: state.plan } : {}), ...(since ? { since } : {}) })
    },
    'handoff.send': async ({ id, to, text, model, effort }) => {
      const list = to === 'codex' ? s.codex.get().models : (await s.capabilities.get(meta(id).cwd).catch(() => undefined))?.models
      const name = list?.find((m) => m.id === model)?.name
      await manager.switchProvider(id, to, { ...(model ? { model } : {}), ...(effort ? { effort } : {}) }, text, `Continues with ${providerName(to)}${name ? ` · ${name}` : ''}`)
    },

    'capabilities.get': ({ provider, cwd, refresh }) => (provider === 'codex' ? s.codex.capabilities(refresh) : s.capabilities.get(cwd && existsSync(cwd) ? cwd : undefined, refresh)),

    'files.pickFolder': async ({ title }, from) => {
      const { filePaths } = await dialog.showOpenDialog(parent(from), { title: title ?? 'Choose a folder', properties: ['openDirectory', 'createDirectory', 'dontAddToRecent'] })
      return filePaths[0] ?? null
    },
    'files.pickFiles': async ({ from: start }, from) => {
      const { filePaths } = await dialog.showOpenDialog(parent(from), { title: 'Attach files', ...(start ? { defaultPath: start } : {}), properties: ['openFile', 'multiSelections', 'dontAddToRecent'] })
      return manager.describe(filePaths, (p) => s.media.share(p))
    },
    'files.recent': () => catalog.folders().filter((f) => existsSync(f.path)).slice(0, 30).map((f) => ({ ...f, name: folderName(f.path) })),
    'files.list': ({ sessionId, dir }) => s.files.list(sessionId, dir),
    'files.search': ({ cwd, query, limit }) => s.files.search(cwd, query, limit),
    'files.read': ({ sessionId, path }) => s.files.read(sessionId, path),
    'files.write': ({ sessionId, path, text, mtime, force }) => s.files.write(sessionId, path, text, mtime, force),
    'files.open': ({ path, in: target, line, sessionId }) => s.files.open(path, target, line, sessionId),
    'files.resolve': ({ sessionId, path }) => s.files.resolve(sessionId, path),
    'files.editors': () => s.files.editors(),
    'files.attachShown': async ({ src }) => {
      const picture = await s.media.respond(new Request(src))
      const type = picture.headers.get('content-type') ?? ''
      if (!picture.ok || !type.startsWith('image/')) throw new Error('This picture is not there any more.')
      const given = decodeURIComponent(new URL(src).pathname.split('/').at(-1) ?? '')
      const name = /\.\w{2,5}$/.test(given) && !/^[\da-f]{24}\./.test(given) ? given : `Image.${type.slice(6).replace('jpeg', 'jpg').replace(/\W.*/, '')}`
      const [made] = await manager.describe([s.media.save(Buffer.from(await picture.arrayBuffer()), type)], (p) => s.media.share(p))
      return { ...made!, name }
    },
    'files.attach': async ({ name, type, bytes }) => (await manager.describe([s.media.save(Buffer.from(bytes), type || 'application/octet-stream', name)], (p) => s.media.share(p))).map((a) => ({ ...a, name }))[0]!,
    'files.describe': ({ paths }) => manager.describe(paths, (p) => s.media.share(p)),

    'git.info': ({ cwd }) => gitInfo(cwd),
    'changes.list': async ({ id, base }) => {
      const { cwd } = meta(id)
      const git = base === 'session' ? undefined : await changesIn(cwd, base)
      if (git) return git
      // The other things to compare with stay in the menu.
      return { ...changesFromEdits(cwd, await manager.edits(id)), ...(await isRepo(cwd) ? { base: 'session', bases: BASES } : {}) }
    },
    'changes.diff': async ({ id, path, base }) => {
      const { cwd } = meta(id)
      return base === 'session' ? diffFromEdits(cwd, await manager.edits(id), path) : diffOf(cwd, path, base)
    },
    'pr.status': ({ id, refresh }) => (refresh || s.prs.get(id).length === 0 ? s.prs.read(id) : s.prs.get(id)),
    'pr.set': async ({ id, url, autoFix, merge }) => {
      if (autoFix !== undefined) {
        manager.flag(id, (e) => {
          const rest = (e.autoFix ?? []).filter((u) => u !== url)
          e.autoFix = autoFix ? [...rest, url] : rest
        })
        if (autoFix) await s.prs.startFixing(id, url)
        else await s.prs.read(id)
      }
      return merge === undefined ? {} : s.prs.merge(id, url, merge)
    },
    'worktrees.list': worktrees,
    'worktrees.remove': async ({ path, force }) => {
      for (const entry of catalog.entries()) {
        if (!entry.worktree || !(await samePath(entry.worktree.path, path))) continue
        const state = await worktreeState(entry.worktree)
        if (!force && (state.changes.length || state.commits)) return { needsAnswer: { ...state, sessionId: entry.id } }
        if (manager.live().includes(entry.id)) throw new Error('The chat of this worktree is still running.')
        await removeWorktree(entry.worktree, force)
      }
      return {}
    },

    'term.list': ({ sessionId }) => s.terminals.list(sessionId),
    'term.open': async ({ sessionId, cols, rows, connection }) => {
      if (connection) {
        const command = connectionCommand(connection, process.env['SystemRoot'] ?? 'C:\\Windows', claudePath)
        const cwd = connection.kind === 'remote' ? connection.folder : home
        if (connection.kind === 'remote') {
          if (!(await stat(cwd).catch(() => undefined))?.isDirectory()) throw new Error('Choose an existing folder.')
          const { response } = await dialog.showMessageBox({
            type: 'question', message: 'Allow Claude Remote Control in this folder?',
            detail: cwd + '\n\nYou can work here from another device signed in to Claude. Only continue if you trust this folder.',
            buttons: ['Cancel', 'Start Remote Control'], defaultId: 0, cancelId: 0
          })
          if (response !== 1) throw new Error('Remote Control cancelled.')
        }
        if (!existsSync(command[0]!)) throw new Error('The required program is missing: ' + command[0])
        // Without WSL, wsl.exe offers to install it at the next key press. That must not happen by accident.
        if (connection.kind === 'wsl' && (await run(command[0]!, ['--list', '--quiet'], { timeout: 10_000, input: '' })).code !== 0) throw new Error('WSL has no Linux distribution on this PC. Run "wsl --install" in a terminal to add one.')
        return s.terminals.open({ sessionId: 'connection', cwd, cols, rows, env: {}, command })
      }
      const about = catalog.meta(sessionId)
      const cwd = about?.cwd && (await stat(about.cwd).catch(() => undefined)) ? about.cwd : home
      return s.terminals.open({ sessionId, cwd, cols, rows, env: s.environments.values(about?.environment) })
    },
    'term.read': ({ id }) => s.terminals.raw(id),
    'term.write': ({ id, data }) => s.terminals.write(id, data),
    'term.resize': ({ id, cols, rows }) => s.terminals.resize(id, cols, rows),
    'term.close': ({ id }) => s.terminals.close(id),

    'browser.state': ({ sessionId }) => s.browser.state(sessionId),
    'browser.open': async ({ sessionId, url, newTab }) => void (await s.browser.open(sessionId, url, newTab)),
    'browser.tab': ({ sessionId, tabId, action }) => s.browser.act(sessionId, tabId, action),
    'browser.bounds': ({ sessionId, rect }, from) => s.browser.bounds(sessionId, rect, from.getZoomFactor(), from),
    'browser.still': ({ sessionId }) => s.browser.still(sessionId),
    'browser.server': async ({ sessionId, name, action }) => {
      if (action === 'stop-all') await s.servers.stopAll(sessionId)
      else if (action === 'stop') await s.servers.stop(sessionId, name)
      else {
        try {
          const { url, port, moved } = await s.servers.start(sessionId, name)
          await s.browser.open(sessionId, url)
          return moved ? { message: `The usual port was taken, so it runs on ${port}.` } : {}
        } catch (error) {
          return { message: (error as Error).message }
        }
      }
      return {}
    },
    'browser.logs': ({ sessionId, name }) => s.servers.logs(sessionId, name),
    'browser.pick': ({ sessionId, on }) => void s.browser.pick(sessionId, on),
    'browser.options': async ({ sessionId, autoVerify }) => {
      if (autoVerify !== undefined) await s.servers.setAutoVerify(sessionId, autoVerify)
    },
    'browser.clear': () => s.browser.clear(),
    'browser.sites': () => s.sites.list(),
    'browser.revoke': ({ site }) => s.sites.revoke(site),

    'accounts.get': () => s.accounts.get(),
    'accounts.refresh': () => s.accounts.refresh(),
    'accounts.switch': ({ number }) => s.accounts.switch(number),
    'accounts.auto': ({ on, threshold }) => s.accounts.setAuto(on, threshold),
    'codex.get': ({ refresh }) => s.codex.read(refresh),

    'memory.overview': ({ cwd }) => s.memory.overview(cwd),
    'memory.projects': () => s.memory.projects(),
    'memory.files': ({ slug }) => s.memory.files(slug),
    'memory.read': ({ path }) => s.memory.read(path),
    'memory.write': ({ path, text, mtime }) => s.memory.write(path, text, mtime),
    'memory.delete': ({ path }) => s.memory.remove(path),
    'memory.auto': ({ enabled }) => s.memory.setAuto(enabled),

    'import.preview': () => s.importer.preview(),
    'import.run': async (input) => {
      const result = await s.importer.run(input)
      manager.changed()
      return result
    },
    'import.saveReport': async ({ text }, from) => {
      const { filePath } = await dialog.showSaveDialog(parent(from), { title: 'Save the import report', defaultPath: join(app.getPath('documents'), 'MultiCode import.txt'), filters: [{ name: 'Text', extensions: ['txt'] }] })
      if (filePath) await writeFile(filePath, text)
      return filePath ? basename(filePath) : null
    },

    'plugins.list': ({ cwd }) => s.plugins.list(cwd),
    'plugins.act': async (input) => {
      const result = await s.plugins.act(input)
      if (result.ok) void s.capabilities.get(input.cwd, true).catch(() => {})
      return result
    },
    'plugins.market': (input) => s.plugins.market(input),
    'skills.list': ({ cwd }) => listSkills(cwd),
    'mcp.list': ({ cwd }) => s.plugins.servers(cwd),
    'mcp.act': (input) => s.plugins.changeServer(input),
    'rules.list': ({ cwd }) => listRules(cwd),
    'rules.edit': ({ action, scope, behavior, rule, cwd }: Calls['rules.edit']['in']) => editRule({ action, scope, behavior, rule, ...(cwd ? { cwd } : {}) }),
    'hooks.list': ({ cwd }) => listHooks(cwd)
  }
}
