// Picks out of a tool result what the interface draws, and keeps it small.
import { basename } from 'node:path'
import type { FileCard, ImageRef, PatchHunk, ToolResult } from '../../shared/types.ts'

type Raw = Record<string, any>

export const MAX_TEXT = 30_000

// eslint-disable-next-line no-control-regex
const ANSI = /\u001b\[[0-9;?]*[ -/]*[@-~]|\u001b\][^\u0007\u001b]*(?:\u0007|\u001b\\)|\u001b[@-Z\\-_]/g
export const stripAnsi = (value: string): string => value.replace(ANSI, '')

const str = (value: unknown): string => (typeof value === 'string' ? value : '')
const isObject = (value: unknown): value is Raw => typeof value === 'object' && value !== null && !Array.isArray(value)

/** Keeps the start and the end, which is where commands say what happened. */
export function cut(value: string, max = MAX_TEXT): { text: string; fullLength?: number } {
  if (value.length <= max) return { text: value }
  const head = Math.floor(max * 0.6)
  return { text: `${value.slice(0, head)}\n\n… ${(value.length - max).toLocaleString('en')} characters hidden …\n\n${value.slice(value.length - (max - head))}`, fullLength: value.length }
}

const hunksOf = (value: unknown): PatchHunk[] | undefined => {
  if (!Array.isArray(value) || value.length === 0) return undefined
  const hunks = value.filter((h) => isObject(h) && Array.isArray(h['lines']))
  return hunks.length ? hunks.map((h) => ({ oldStart: h['oldStart'], oldLines: h['oldLines'], newStart: h['newStart'], newLines: h['newLines'], lines: h['lines'] })) : undefined
}

const linksOf = (structured: unknown): { title: string; url: string }[] => {
  const found: { title: string; url: string }[] = []
  const visit = (value: unknown, depth: number): void => {
    if (depth > 4 || found.length >= 30) return
    if (Array.isArray(value)) value.forEach((v) => visit(v, depth + 1))
    else if (isObject(value)) {
      if (str(value['url']).startsWith('http') && str(value['title'])) found.push({ title: value['title'], url: value['url'] })
      else Object.values(value).forEach((v) => visit(v, depth + 1))
    }
  }
  visit(structured, 0)
  return found
}

const fileCards = (input: Raw, structured: unknown): FileCard[] => {
  const listed = isObject(structured) && Array.isArray(structured['attachments']) ? (structured['attachments'] as Raw[]) : []
  if (listed.length) {
    return listed
      .filter((f) => str(f['path']))
      .map((f) => ({ path: f['path'], name: basename(f['path']), ...(typeof f['size'] === 'number' ? { size: f['size'] } : {}), render: input['display'] !== 'attach' }))
  }
  const files = Array.isArray(input['files']) ? (input['files'] as unknown[]) : []
  return files.filter((f): f is string => typeof f === 'string').map((path) => ({ path, name: basename(path), render: input['display'] !== 'attach' }))
}

export function shapeResult(
  name: string,
  input: Raw,
  block: Raw,
  structured: unknown,
  image: (block: Raw) => ImageRef | undefined,
  max = MAX_TEXT
): ToolResult {
  const content = block['content']
  const parts: Raw[] = typeof content === 'string' ? [{ type: 'text', text: content }] : Array.isArray(content) ? content : []
  const images: ImageRef[] = []
  const texts: string[] = []
  parts.forEach((part) => {
    if (part['type'] === 'text') texts.push(str(part['text']))
    else if (part['type'] === 'image') {
      const ref = image(part)
      if (ref) images.push(ref)
    } else if (part['type'] === 'resource_link') texts.push(str(part['uri']))
  })
  const joined = stripAnsi(texts.join('\n').replace(/<system-reminder>[\s\S]*?<\/system-reminder>/g, '')).trimEnd()
  const result: ToolResult = { ...cut(joined, max) }
  if (images.length) result.images = images
  const facts = isObject(structured) ? structured : {}

  switch (name) {
    case 'Edit':
    case 'MultiEdit':
    case 'Write':
    case 'NotebookEdit': {
      const hunks = hunksOf(facts['structuredPatch'])
      if (hunks) result.patch = hunks
      if (facts['type'] === 'create') result.created = true
      // The model sees a long confirmation; the diff already says it.
      if (hunks || result.created) result.text = ''
      break
    }
    case 'Bash':
    case 'PowerShell': {
      const code = /^Exit code (\d+)/m.exec(joined)
      if (code) result.exitCode = Number(code[1])
      else if (block['is_error'] !== true) result.exitCode = 0
      if (facts['backgroundTaskId']) result.data = { task: str(facts['backgroundTaskId']) }
      break
    }
    case 'WebSearch':
      result.links = linksOf(structured)
      break
    case 'WebFetch':
      if (str(input['url'])) result.links = [{ title: str(input['url']), url: str(input['url']) }]
      break
    case 'AskUserQuestion':
      if (isObject(facts['answers'])) result.answers = Object.fromEntries(Object.entries(facts['answers']).map(([k, v]) => [k, Array.isArray(v) ? v.join(', ') : String(v)]))
      break
    case 'mcp__switchboard__send_file':
    case 'SendUserFile':
      result.files = fileCards(input, structured)
      break
    case 'Artifact':
      if (str(facts['url'])) result.links = [{ title: str(facts['title']) || 'Artifact', url: str(facts['url']) }]
      break
    case 'Read':
      if (isObject(facts['file'])) {
        const { numLines, totalLines, startLine } = facts['file']
        result.data = { numLines, totalLines, startLine }
      }
      break
    case 'Grep':
    case 'Glob':
      if (typeof facts['numFiles'] === 'number') result.data = { files: facts['numFiles'], matches: facts['numMatches'], lines: facts['numLines'] }
      break
    case 'ReportFindings':
      break
  }
  if (typeof facts['durationMs'] === 'number') result.durationMs = facts['durationMs']
  return result
}
