// A change as coloured lines, with room for comments beside them.
import { Plus } from 'lucide-react'
import { diffWordsWithSpace } from 'diff'
import { memo, useMemo, useState, type ReactNode } from 'react'
import type { PatchHunk } from '../../shared/types.ts'
import { highlight, languageOf } from '../lib/highlight.ts'
import { cx } from '../lib/util.ts'

export interface DiffLine {
  kind: ' ' | '+' | '-' | '\\'
  text: string
  old?: number
  now?: number
  /** Parts that differ from the line it replaced. */
  parts?: { text: string; hot: boolean }[]
}

export function linesOf(hunk: PatchHunk): DiffLine[] {
  let old = hunk.oldStart
  let now = hunk.newStart
  const lines = hunk.lines.map((raw): DiffLine => {
    const kind = raw[0] as DiffLine['kind']
    const text = raw.slice(1)
    if (kind === '+') return { kind, text, now: now++ }
    if (kind === '-') return { kind, text, old: old++ }
    if (kind === '\\') return { kind, text: raw.slice(2) }
    return { kind: ' ', text: kind === ' ' ? text : raw, old: old++, now: now++ }
  })
  // Pairs of removed and added lines show which words changed.
  for (let i = 0; i < lines.length; i++) {
    if (lines[i]!.kind !== '-') continue
    let removed = i
    while (lines[removed]?.kind === '-') removed++
    let added = removed
    while (lines[added]?.kind === '+') added++
    if (removed - i === added - removed) {
      for (let n = i; n < removed; n++) {
        const [a, b] = [lines[n]!, lines[n + removed - i]!]
        if (a.text.length > 400 || b.text.length > 400) continue
        const words = diffWordsWithSpace(a.text, b.text)
        const same = words.filter((w) => !w.added && !w.removed).reduce((sum, w) => sum + w.value.trim().length, 0)
        if (same * 3 < Math.max(a.text.trim().length, b.text.trim().length)) continue
        a.parts = words.filter((w) => !w.added).map((w) => ({ text: w.value, hot: w.removed === true }))
        b.parts = words.filter((w) => !w.removed).map((w) => ({ text: w.value, hot: w.added === true }))
      }
    }
    i = Math.max(i, added - 1)
  }
  return lines
}

export interface DiffProps {
  hunks: PatchHunk[]
  path: string
  /** Shown under a line, by its number in the new file (or the old one for removed lines). */
  under?(line: DiffLine): ReactNode
  onComment?(line: DiffLine): void
  limit?: number
}

export const Diff = memo(function Diff({ hunks, path, under, onComment, limit = 600 }: DiffProps): ReactNode {
  const language = languageOf(path)
  const [all, setAll] = useState(false)
  const parts = useMemo(() => hunks.map((h) => ({ hunk: h, lines: linesOf(h) })), [hunks])
  let left = all ? Infinity : limit
  const total = parts.reduce((sum, p) => sum + p.lines.length, 0)
  return (
    <div className="diff" role="table" aria-label={`Changes in ${path}`}>
      <div className="diff-lines">
        {parts.map(({ hunk, lines }, n) => {
          if (left <= 0) return null
          const shown = lines.slice(0, left)
          left -= lines.length
          return (
            <div key={n}>
              {(n > 0 || hunk.oldStart > 1) && <div className="diff-gap">⋯</div>}
              {shown.map((line, m) => (
                <div key={m} className="diff-row-wrap">
                  <div className={cx('diff-row', line.kind === '+' && 'added', line.kind === '-' && 'removed', line.kind === '\\' && 'meta')} role="row">
                    <span className="diff-number">{line.old ?? ''}</span>
                    <span className="diff-number">{line.now ?? ''}</span>
                    {onComment && line.kind !== '\\' && <button type="button" className="diff-comment" aria-label={`Comment on line ${line.now ?? line.old}`} onClick={() => onComment(line)}><Plus size={12} /></button>}
                    <span className="diff-sign">{line.kind === '+' || line.kind === '-' ? (line.kind === '-' ? '−' : '+') : ''}</span>
                    <Code line={line} language={language} />
                  </div>
                  {under?.(line)}
                </div>
              ))}
            </div>
          )
        })}
      </div>
      {total > limit && !all && <button type="button" className="text-button" onClick={() => setAll(true)}>Show all {total.toLocaleString('en')} lines</button>}
    </div>
  )
})

function Code({ line, language }: { line: DiffLine; language: string | undefined }): ReactNode {
  if (line.parts) return <code>{line.parts.map((p, n) => (p.hot ? <mark key={n}>{p.text}</mark> : p.text))}</code>
  const html = highlight(line.text, language)
  return html === undefined ? <code>{line.text || ' '}</code> : <code dangerouslySetInnerHTML={{ __html: html || ' ' }} />
}

export const countsOf = (hunks: PatchHunk[] | undefined): { added: number; removed: number } => {
  let added = 0
  let removed = 0
  for (const hunk of hunks ?? []) for (const line of hunk.lines) if (line[0] === '+') added++
  else if (line[0] === '-') removed++
  return { added, removed }
}
export const Counts = ({ added, removed }: { added: number; removed: number }): ReactNode => (
  <span className="counts">
    {added > 0 && <b className="plus">+{added.toLocaleString('en')}</b>}
    {removed > 0 && <b className="minus">−{removed.toLocaleString('en')}</b>}
  </span>
)
