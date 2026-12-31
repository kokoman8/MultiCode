// Opens links, files and terminals that a chat mentions.
import { AppWindow, Copy, ExternalLink, FileCode, FolderOpen, Globe, Paperclip } from 'lucide-react'
import { create } from 'zustand'
import type { EditorInfo } from '../../shared/ipc.ts'
import { attempt, choose, notify, openChat, saveSettings, useApp } from '../state/app.ts'
import { attach, focusBox, metaOf } from '../state/chats.ts'
import { showPane } from '../state/layouts.ts'
import type { MenuItem } from '../ui/menu.tsx'
import { call } from './api.ts'
import { baseName, keep, recall, relative } from './util.ts'

/** The file each chat shows in its Files pane; also known to a pane in its own window. */
export const useShownFile = create<Record<string, { path: string; line?: number; turn: number }>>()(() => Object.fromEntries(Object.entries(recall<Record<string, string>>('shown-files', {})).map(([id, path]) => [id, { path, turn: 0 }])))

export async function openWeb(chatId: string | undefined, url: string, outside = false): Promise<void> {
  let where = useApp.getState().settings.linksIn
  if (!outside && chatId && where === 'ask') {
    const answer = await choose('Where should links open?', [{ id: 'external', label: 'Default browser' }, { id: 'pane', label: 'Browser pane', tone: 'primary' }], 'Ctrl+click always uses your default browser. You can change this in Settings, Browser.')
    if (!answer) return
    where = answer as 'pane' | 'external'
    void saveSettings({ linksIn: where })
  }
  if (outside || !chatId || where === 'external') return void (await attempt(call('app.openExternal', { url }), 'The link could not be opened'))
  showPane(chatId, 'browser')
  await attempt(call('browser.open', { sessionId: chatId, url, newTab: true }), 'The page could not be opened')
}

/** Splits "src/app.ts:12:3" and "file:///C:/x%20y.txt" into path and line. */
export function parseFileLink(href: string): { path: string; line?: number } {
  let path = href.replace(/^file:\/\/\/?/, '')
  try {
    path = decodeURIComponent(path)
  } catch {
    // Not encoded; the text itself is the path.
  }
  const hash = /#L(\d+)(?:-L?\d+)?$/.exec(path)
  if (hash) return { path: path.slice(0, hash.index), line: Number(hash[1]) }
  const match = /^(.+?):(\d+)(?:[:-]\d+)?$/.exec(path)
  return match && !/^[a-zA-Z]$/.test(match[1]!) ? { path: match[1]!, line: Number(match[2]) } : { path }
}

const PAGES = /\.(html?|pdf|mp4|webm|mov|m4v|ogv)$/i
export const isPage = (path: string): boolean => PAGES.test(path)
export const fileUrl = (path: string): string => `file:///${path.replaceAll('\\', '/').split('/').map(encodeURIComponent).join('/').replace(/^([a-zA-Z])%3A/, '$1:')}`

export async function openFile(chatId: string, link: string, how: 'auto' | 'files' = 'auto'): Promise<void> {
  const { path, line } = parseFileLink(link)
  const found = await attempt(call('files.resolve', { sessionId: chatId, path }))
  if (!found) return
  if (!found.exists) return notify({ tone: 'warning', text: `${baseName(path)} is not there`, detail: found.path })
  if (how === 'auto' && !found.dir && isPage(found.path)) return openWeb2(chatId, found.path)
  showFile(chatId, found.path, line)
}
async function openWeb2(chatId: string, path: string): Promise<void> {
  showPane(chatId, 'browser')
  await attempt(call('browser.open', { sessionId: chatId, url: fileUrl(path), newTab: true }), 'The file could not be shown')
}
export function showFile(chatId: string, path: string, line?: number): void {
  useShownFile.setState((s) => ({ [chatId]: { path, turn: (s[chatId]?.turn ?? 0) + 1, ...(line ? { line } : {}) } }))
  keep('shown-files', Object.fromEntries([...Object.entries(recall<Record<string, string>>('shown-files', {})).filter(([id]) => id !== chatId), [chatId, path]].slice(-100)))
  showPane(chatId, 'files')
}

let editors: Promise<EditorInfo[]> | undefined
let known: EditorInfo[] = []
export const loadEditors = (): Promise<EditorInfo[]> => (editors ??= call('files.editors').then((list) => (known = list)))

export async function openIn(chatId: string | undefined, path: string, where: string, line?: number): Promise<void> {
  const done = await attempt(call('files.open', { path, in: where, ...(line ? { line } : {}), ...(chatId ? { sessionId: chatId } : {}) }))
  if (done && !done.ok) notify({ tone: 'error', text: 'It could not be opened', detail: done.message ?? '' })
}

export const copy = (text: string, what = 'Copied'): void => {
  void navigator.clipboard.writeText(text).then(() => notify({ tone: 'success', text: what }), () => notify({ tone: 'error', text: 'Copying did not work' }))
}

/** Right-click menu of a file, in chats, diffs and the Files pane. */
export function fileMenu(chatId: string, link: string, more: MenuItem[] = []): MenuItem[] {
  void loadEditors()
  const { path: raw, line } = parseFileLink(link)
  const cwd = metaOf(chatId)?.cwd ?? ''
  const whole = /^([a-zA-Z]:|[\\/])/.test(raw) ? raw.replaceAll('/', '\\') : `${cwd}\\${raw}`.replaceAll('/', '\\')
  const editor = useApp.getState().settings.editor
  const list = [...known].sort((a, b) => Number(b.id === editor) - Number(a.id === editor))
  return [
    { label: 'Attach as context', icon: Paperclip, onPick: () => void attempt(call('files.describe', { paths: [whole], sessionId: chatId })).then((a) => a && (attach(chatId, a), focusBox(chatId))) },
    ...(isPage(raw) ? [{ label: 'Preview in Browser', icon: Globe, onPick: () => void openFile(chatId, raw) }] : []),
    { label: 'Open in Files', icon: FileCode, onPick: () => void openFile(chatId, link, 'files') },
    { label: 'Open in', icon: AppWindow, items: [...list.map((e) => ({ label: e.name, onPick: () => void openIn(chatId, whole, e.id, line) })), ...(list.length ? ['line' as const] : []), { label: 'Default app', onPick: () => void openIn(chatId, whole, 'default') }] },
    { label: 'Show in Explorer', icon: FolderOpen, onPick: () => void openIn(chatId, whole, 'explorer') },
    'line',
    { label: 'Copy', icon: Copy, items: [{ label: 'Absolute path', onPick: () => copy(whole, 'Path copied') }, { label: 'Relative path', onPick: () => copy(relative(whole, cwd), 'Path copied') }, { label: 'Filename', onPick: () => copy(baseName(raw), 'Name copied') }] },
    ...more
  ]
}

export function linkMenu(chatId: string | undefined, url: string): MenuItem[] {
  return [
    ...(chatId ? [{ label: 'Open in Browser pane', icon: Globe, onPick: () => (showPane(chatId, 'browser'), void attempt(call('browser.open', { sessionId: chatId, url, newTab: true }))) }] : []),
    { label: 'Open in default browser', icon: ExternalLink, onPick: () => void openWeb(chatId, url, true) },
    { label: 'Copy link', icon: Copy, onPick: () => copy(url, 'Link copied') }
  ]
}

/** Text waiting to be typed into the terminal of a chat. */
export const useTerminalText = create<Record<string, string>>()(() => ({}))
export function runInTerminal(chatId: string, command: string): void {
  useTerminalText.setState({ [chatId]: command })
  showPane(chatId, 'terminal')
}

/** Links to other chats: "#local_…" from the Claude app, "#chat_…" from here. */
export function openSessionLink(href: string): boolean {
  const [, id] = /^#(?:local_|chat_|session_)([\w-]+)$/.exec(href) ?? []
  if (!id) return false
  if (useApp.getState().byId[id]) openChat(id)
  else notify({ tone: 'info', text: 'This chat is not in MultiCode', detail: 'Import it with Import from Claude, if it still exists.' })
  return true
}
