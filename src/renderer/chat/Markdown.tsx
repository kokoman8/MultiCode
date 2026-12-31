// Draws markdown as React elements. HTML inside a reply is shown as text.
import { Check, Copy, ImageOff, Play, SquareCheck, Square as SquareIcon } from 'lucide-react'
import { marked, type Token, type Tokens } from 'marked'
import { createContext, memo, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import type { ImageRef } from '../../shared/types.ts'
import { call } from '../lib/api.ts'
import { highlight } from '../lib/highlight.ts'
import { fileMenu, linkMenu, openFile, openSessionLink, openWeb, parseFileLink, runInTerminal } from '../lib/open.ts'
import { openDialog, useApp } from '../state/app.ts'
import { menuAt } from '../ui/menu.tsx'
import { cx, isAbsolute } from '../lib/util.ts'
import { Mermaid } from './Mermaid.tsx'

/** The chat a text belongs to, for its links. */
export const ChatContext = createContext<string | undefined>(undefined)

const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: '\u00a0', copy: '©', reg: '®', hellip: '…', mdash: '—', ndash: '–', rarr: '→', larr: '←', times: '×', deg: '°', euro: '€' }
const decode = (text: string): string =>
  text.includes('&') ? text.replace(/&(#x?[0-9a-f]+|[a-z]+);/gi, (whole, name: string) => (name[0] === '#' ? String.fromCodePoint(Math.min(0x10ffff, Number(name[1]?.toLowerCase() === 'x' ? `0x${name.slice(2)}` : name.slice(1)) || 0xfffd)) : (ENTITIES[name] ?? whole))) : text

export const Markdown = memo(function Markdown({ text, streaming, className }: { text: string; streaming?: boolean; className?: string }) {
  const blocks = useMemo(() => marked.lexer(text, { gfm: true }).filter((t) => t.type !== 'space' && t.type !== 'def'), [text])
  return (
    <div className={cx('markdown', className)}>
      {blocks.map((token, n) => (
        <Block key={`${n}${token.type}`} token={token} raw={token.raw} open={Boolean(streaming) && n === blocks.length - 1} />
      ))}
    </div>
  )
})

const Block = memo(function Block({ token, open }: { token: Token; raw: string; open?: boolean }): ReactNode {
  return block(token, 0, open)
}, (a, b) => a.raw === b.raw && a.open === b.open)

function block(token: Token, key: number, open = false): ReactNode {
  switch (token.type) {
    case 'heading': {
      const { depth, tokens } = token as Tokens.Heading
      const Tag = `h${Math.min(6, depth)}` as 'h1'
      return <Tag key={key}>{inline(tokens)}</Tag>
    }
    case 'paragraph': {
      const { tokens } = token as Tokens.Paragraph
      const pictures = tokens.length > 0 && tokens.every((t) => t.type === 'image' || (t.type === 'text' && !t.raw.trim()))
      return pictures ? <div key={key} className="md-pictures">{inline(tokens)}</div> : <p key={key}>{inline(tokens)}</p>
    }
    case 'text': {
      const { tokens, text } = token as Tokens.Text
      return <span key={key}>{tokens ? inline(tokens) : decode(text)}</span>
    }
    case 'code': {
      const { text, lang } = token as Tokens.Code
      const language = lang?.split(/[\s{:]/)[0]?.toLowerCase()
      return language === 'mermaid' && !open ? <Mermaid key={key} code={text} /> : <CodeBlock key={key} code={text} language={language} open={open} />
    }
    case 'blockquote':
      return <blockquote key={key}>{(token as Tokens.Blockquote).tokens.map((t, n) => block(t, n))}</blockquote>
    case 'list': {
      const { ordered, start, items, loose } = token as Tokens.List
      const Tag = ordered ? 'ol' : 'ul'
      return (
        <Tag key={key} {...(ordered && start !== 1 && start !== '' ? { start: Number(start) } : {})} className={cx(loose && 'loose', items.some((i) => i.task) && 'checks')}>
          {items.map((item, n) => (
            <li key={n} className={cx(item.task && 'task')}>
              {item.task && (item.checked ? <SquareCheck size={15} aria-label="Done" /> : <SquareIcon size={15} aria-label="Open" />)}
              {item.tokens.filter((t) => t.type !== 'checkbox' && t.type !== 'space').map((t, m) => block(t, m))}
            </li>
          ))}
        </Tag>
      )
    }
    case 'table': {
      const { header, rows, align } = token as Tokens.Table
      const style = (n: number): { textAlign?: 'left' | 'right' | 'center' } => (align[n] ? { textAlign: align[n] } : {})
      return (
        <div key={key} className="md-table">
          <table>
            <thead><tr>{header.map((cell, n) => <th key={n} style={style(n)}>{inline(cell.tokens)}</th>)}</tr></thead>
            <tbody>{rows.map((row, r) => <tr key={r}>{row.map((cell, n) => <td key={n} style={style(n)}>{inline(cell.tokens)}</td>)}</tr>)}</tbody>
          </table>
        </div>
      )
    }
    case 'hr':
      return <hr key={key} />
    case 'html': {
      const text = token.raw.replace(/<!--[\s\S]*?-->/g, '').trim()
      return text ? <p key={key} className="md-raw">{text}</p> : null
    }
    case 'space':
    case 'def':
      return null
    default:
      return <p key={key}>{decode(token.raw)}</p>
  }
}

function inline(tokens: Token[] | undefined): ReactNode[] {
  return (tokens ?? []).map((token, n) => {
    switch (token.type) {
      case 'strong': return <strong key={n}>{inline((token as Tokens.Strong).tokens)}</strong>
      case 'em': return <em key={n}>{inline((token as Tokens.Em).tokens)}</em>
      case 'del': return <del key={n}>{inline((token as Tokens.Del).tokens)}</del>
      case 'br': return <br key={n} />
      case 'codespan': return <InlineCode key={n} text={(token as Tokens.Codespan).text} />
      case 'link': return <Link key={n} href={(token as Tokens.Link).href}>{inline((token as Tokens.Link).tokens)}</Link>
      case 'image': return <Picture key={n} href={(token as Tokens.Image).href} alt={(token as Tokens.Image).text} />
      case 'escape': return (token as Tokens.Escape).text
      case 'html': return /^<br\s*\/?>$/i.test(token.raw) ? <br key={n} /> : token.raw.startsWith('<!--') ? null : token.raw
      case 'text': {
        const { tokens: inner, text } = token as Tokens.Text
        return inner ? <span key={n}>{inline(inner)}</span> : decode(text)
      }
      default: return decode(token.raw)
    }
  })
}

const isWeb = (href: string): boolean => /^(https?:|mailto:)/i.test(href)

export function Link({ href, children }: { href: string; children: ReactNode }): ReactNode {
  const chatId = useContext(ChatContext)
  if (isWeb(href)) {
    return (
      <a href={href} title={href} className="link" onClick={(e) => (e.preventDefault(), void openWeb(chatId, href, e.ctrlKey || href.startsWith('mailto:')))} onAuxClick={(e) => e.button === 1 && void openWeb(chatId, href, true)} onContextMenu={(e) => menuAt(e, linkMenu(chatId, href))}>
        {children}
      </a>
    )
  }
  if (href.startsWith('#')) return <a href={href} className="link" onClick={(e) => (e.preventDefault(), openSessionLink(href))}>{children}</a>
  // "notes.md:12" is a line in a file, not an address.
  if (/^[a-z][a-z0-9+.-]+:(?!\d+(?::\d+|-\d+)?$)/i.test(href) && !/^file:/i.test(href)) return <span title={href}>{children}</span>
  if (!chatId) return <span className="file-link">{children}</span>
  const { path, line } = parseFileLink(href)
  return (
    <a href={href} className="file-link" title={`${path}${line ? `, line ${line}` : ''}`} onClick={(e) => (e.preventDefault(), void openFile(chatId, href))} onContextMenu={(e) => menuAt(e, fileMenu(chatId, href))}>
      {children}
    </a>
  )
}

const LOOKS_LIKE_PATH = /^(?:[a-zA-Z]:[\\/]|\.{0,2}[\\/]|~[\\/])?(?:[\w@.()[\]+ -]+[\\/])*[\w@.()[\]+-]+(?:\.[a-zA-Z][\w]{0,9}|[\\/])(?::\d+(?::\d+)?)?$/
const found = new Map<string, Promise<boolean>>()

/** Code that names an existing file can be clicked. */
function InlineCode({ text }: { text: string }): ReactNode {
  const chatId = useContext(ChatContext)
  const candidate = chatId !== undefined && text.length < 260 && (LOOKS_LIKE_PATH.test(text) || (isAbsolute(text) && /^[a-zA-Z]:[\\/][^<>|?*"]+$/.test(text)))
  const [exists, setExists] = useState(false)
  useEffect(() => {
    if (!candidate) return
    let alive = true
    const key = `${chatId}\n${text}`
    if (!found.has(key)) found.set(key, call('files.resolve', { sessionId: chatId, path: parseFileLink(text).path }).then((r) => r.exists, () => false))
    void found.get(key)!.then((yes) => alive && setExists(yes))
    return () => {
      alive = false
    }
  }, [candidate, chatId, text])
  if (!exists || !chatId) return <code>{text}</code>
  return <code className="code-link" role="link" tabIndex={0} onClick={() => void openFile(chatId, text)} onKeyDown={(e) => e.key === 'Enter' && void openFile(chatId, text)} onContextMenu={(e) => menuAt(e, fileMenu(chatId, text))}>{text}</code>
}

function Picture({ href, alt }: { href: string; alt: string }): ReactNode {
  const chatId = useContext(ChatContext)
  const [image, setImage] = useState<ImageRef | null>()
  const own = href.startsWith('sb-media:') || href.startsWith('data:image/')
  useEffect(() => {
    if (own || isWeb(href) || !chatId) return setImage(own ? { src: href, mediaType: 'image/png' } : null)
    let alive = true
    void (async () => {
      const file = await call('files.resolve', { sessionId: chatId, path: parseFileLink(href).path })
      const [shown] = file.exists ? await call('files.describe', { paths: [file.path], sessionId: chatId }) : []
      if (alive) setImage(shown?.src ? { src: shown.src, mediaType: shown.mediaType ?? 'image/png', name: alt || shown.name } : null)
    })().catch(() => alive && setImage(null))
    return () => {
      alive = false
    }
  }, [href, chatId])
  // Pictures from the web are not loaded, because that would tell a server that I read this.
  if (image === null) return isWeb(href) ? <Link href={href}><ImageOff size={13} className="inline-icon" /> {alt || 'Picture on the web'}</Link> : <span className="muted">{alt || href}</span>
  if (!image) return <span className="md-picture waiting" />
  return <button type="button" className="md-picture" onClick={() => openDialog({ kind: 'image', images: [image], at: 0 })}><img src={image.src} alt={alt} loading="lazy" /></button>
}

const SHELLS = new Set(['powershell', 'pwsh', 'ps1', 'bash', 'sh', 'shell', 'cmd', 'bat', 'console'])

export function CopyButton({ text, label = 'Copy' }: { text: string | (() => string); label?: string }): ReactNode {
  const [done, setDone] = useState(false)
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined)
  useEffect(() => () => clearTimeout(timer.current), [])
  return (
    <button
      type="button" className="icon-button small" aria-label={label} data-tip={done ? 'Copied' : label}
      onClick={(e) => {
        e.stopPropagation()
        void navigator.clipboard.writeText(typeof text === 'function' ? text() : text).then(() => {
          setDone(true)
          clearTimeout(timer.current)
          timer.current = setTimeout(() => setDone(false), 1600)
        })
      }}
    >
      {done ? <Check size={14} /> : <Copy size={14} />}
    </button>
  )
}

export function CodeBlock({ code, language, open }: { code: string; language?: string | undefined; open?: boolean }): ReactNode {
  const chatId = useContext(ChatContext)
  const provider = useApp((s) => (chatId ? s.byId[chatId] !== undefined : false))
  // Colours wait until the block is complete, so long answers stay quick.
  const html = useMemo(() => (open && code.length > 4000 ? undefined : highlight(code, language)), [code, language, open])
  const runnable = provider && !open && language !== undefined && SHELLS.has(language) && !code.trim().includes('\n') && code.trim().length > 0
  return (
    <div className="code-block">
      <div className="code-head">
        <span>{language ?? ''}</span>
        {runnable && <button type="button" className="icon-button small" aria-label="Run in terminal" data-tip="Run in terminal" onClick={() => runInTerminal(chatId!, code.trim())}><Play size={14} /></button>}
        <CopyButton text={code} label="Copy code" />
      </div>
      <pre>{html === undefined ? <code>{code}</code> : <code dangerouslySetInnerHTML={{ __html: html }} />}</pre>
    </div>
  )
}
