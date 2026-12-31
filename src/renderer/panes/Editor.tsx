// Code editor of the Files pane.
import { indentWithTab } from '@codemirror/commands'
import { HighlightStyle, LanguageDescription, syntaxHighlighting } from '@codemirror/language'
import { languages } from '@codemirror/language-data'
import { Compartment, EditorState } from '@codemirror/state'
import { EditorView, keymap } from '@codemirror/view'
import { tags as t } from '@lezer/highlight'
import { basicSetup } from 'codemirror'
import { useEffect, useRef, type ReactNode } from 'react'
import { baseName, useLatest } from '../lib/util.ts'

const colours = HighlightStyle.define([
  { tag: [t.keyword, t.modifier, t.operatorKeyword, t.controlKeyword], color: 'var(--hl-keyword)' },
  { tag: [t.string, t.special(t.string), t.regexp], color: 'var(--hl-string)' },
  { tag: [t.number, t.bool, t.null, t.atom], color: 'var(--hl-number)' },
  { tag: [t.comment, t.quote], color: 'var(--hl-comment)', fontStyle: 'italic' },
  { tag: [t.function(t.variableName), t.function(t.propertyName), t.labelName], color: 'var(--hl-title)' },
  { tag: [t.typeName, t.className, t.namespace, t.tagName], color: 'var(--hl-type)' },
  { tag: [t.propertyName, t.attributeName], color: 'var(--hl-attr)' },
  { tag: [t.heading, t.strong], fontWeight: '600' },
  { tag: t.link, color: 'var(--link)' }
])
const look = EditorView.theme({
  '&': { height: '100%', backgroundColor: 'transparent', color: 'var(--text)', fontSize: '12.5px' },
  '.cm-scroller': { fontFamily: 'var(--code-font)', lineHeight: '1.55' },
  '.cm-gutters': { backgroundColor: 'transparent', color: 'var(--faint)', border: 'none' },
  '.cm-activeLine, .cm-activeLineGutter': { backgroundColor: 'var(--hover-soft)' },
  '.cm-cursor': { borderLeftColor: 'var(--text)' },
  '&.cm-focused .cm-selectionBackground, .cm-selectionBackground, ::selection': { backgroundColor: 'var(--selection) !important' },
  '.cm-panels': { backgroundColor: 'var(--menu)', color: 'var(--text)', borderColor: 'var(--line)' },
  '.cm-searchMatch': { backgroundColor: 'var(--mark)' },
  '.cm-tooltip': { backgroundColor: 'var(--menu)', border: '1px solid var(--menu-line)' }
})

export default function Editor({ text, path, readOnly, line, turn, onChange, onSave }: { text: string; path: string; readOnly: boolean; line: number | undefined; turn: number; onChange(text: string): void; onSave(): void }): ReactNode {
  const holder = useRef<HTMLDivElement>(null)
  const view = useRef<EditorView>(undefined)
  const latest = useLatest({ onChange, onSave })
  useEffect(() => {
    if (!holder.current) return
    const language = new Compartment()
    const editor = new EditorView({
      parent: holder.current,
      state: EditorState.create({
        doc: text,
        extensions: [
          keymap.of([{ key: 'Mod-s', run: () => (latest.current.onSave(), true) }, indentWithTab]),
          basicSetup, look, syntaxHighlighting(colours), language.of([]), EditorState.readOnly.of(readOnly), EditorView.contentAttributes.of({ 'aria-label': `Text of ${baseName(path)}` }),
          EditorView.updateListener.of((u) => u.docChanged && latest.current.onChange(u.state.doc.toString()))
        ]
      })
    })
    view.current = editor
    const found = LanguageDescription.matchFilename(languages, baseName(path))
    void found?.load().then((support) => view.current === editor && editor.dispatch({ effects: language.reconfigure(support) }), () => {})
    return () => {
      view.current = undefined
      editor.destroy()
    }
  }, [path, readOnly])
  // A new version from disk replaces the text and leaves the place alone.
  useEffect(() => {
    const editor = view.current
    if (!editor || editor.state.doc.toString() === text) return
    const at = Math.min(editor.state.selection.main.head, text.length)
    editor.dispatch({ changes: { from: 0, to: editor.state.doc.length, insert: text }, selection: { anchor: at } })
  }, [text])
  useEffect(() => {
    const editor = view.current
    if (!editor || line === undefined) return
    const row = editor.state.doc.line(Math.min(Math.max(1, line), editor.state.doc.lines))
    editor.dispatch({ selection: { anchor: row.from, head: row.to }, effects: EditorView.scrollIntoView(row.from, { y: 'center' }) })
  }, [line, turn])
  return <div className="editor" ref={holder} />
}
