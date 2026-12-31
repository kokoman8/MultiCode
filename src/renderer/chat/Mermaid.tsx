// Draws a mermaid diagram. The library is only loaded when a chat has one.
import DOMPurify from 'dompurify'
import { useEffect, useState, type ReactNode } from 'react'
import { useApp } from '../state/app.ts'
import { CodeBlock } from './Markdown.tsx'

let count = 0
export function Mermaid({ code }: { code: string }): ReactNode {
  const dark = useApp((s) => s.dark)
  const [svg, setSvg] = useState<string>()
  const [failed, setFailed] = useState(false)
  const [source, setSource] = useState(false)
  useEffect(() => {
    let alive = true
    void (async () => {
      const { default: mermaid } = await import('mermaid')
      mermaid.initialize({ startOnLoad: false, securityLevel: 'strict', theme: dark ? 'dark' : 'neutral', fontFamily: 'inherit' })
      const { svg } = await mermaid.render(`mermaid-${count++}`, code)
      if (alive) setSvg(DOMPurify.sanitize(svg, { USE_PROFILES: { svg: true, svgFilters: true }, ADD_TAGS: ['style'] }))
    })().catch(() => alive && setFailed(true))
    return () => {
      alive = false
    }
  }, [code, dark])
  if (failed || source) return <><CodeBlock code={code} language="mermaid" />{!failed && <button type="button" className="text-button" onClick={() => setSource(false)}>Show diagram</button>}</>
  return (
    <figure className="diagram">
      {svg ? <div dangerouslySetInnerHTML={{ __html: svg }} /> : <div className="diagram-wait" />}
      <button type="button" className="text-button" onClick={() => setSource(true)}>Show source</button>
    </figure>
  )
}
