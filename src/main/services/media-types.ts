import { extname } from 'node:path'

const TYPES: Record<string, string> = {
  png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp', svg: 'image/svg+xml',
  bmp: 'image/bmp', ico: 'image/x-icon', avif: 'image/avif', pdf: 'application/pdf',
  mp4: 'video/mp4', webm: 'video/webm', mov: 'video/quicktime', m4v: 'video/mp4', mkv: 'video/x-matroska',
  mp3: 'audio/mpeg', wav: 'audio/wav', ogg: 'audio/ogg', m4a: 'audio/mp4', flac: 'audio/flac',
  html: 'text/html', htm: 'text/html', css: 'text/css', js: 'text/javascript', mjs: 'text/javascript', json: 'application/json',
  md: 'text/markdown', txt: 'text/plain', csv: 'text/csv', xml: 'application/xml', zip: 'application/zip',
  doc: 'application/msword', docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  xls: 'application/vnd.ms-excel', xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  ppt: 'application/vnd.ms-powerpoint', pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation'
}

export const mediaTypeOf = (path: string): string => TYPES[extname(path).slice(1).toLowerCase()] ?? 'application/octet-stream'
export const isImagePath = (path: string): boolean => mediaTypeOf(path).startsWith('image/')
export const extensionFor = (mediaType: string): string => Object.entries(TYPES).find(([, t]) => t === mediaType)?.[0] ?? 'bin'

const TEXT = /^(text\/|application\/(json|xml))/
const TEXT_NAMES =
  /\.(ts|tsx|jsx|cjs|cts|mts|py|rb|go|rs|java|kt|kts|swift|c|h|cc|cpp|hpp|cs|php|sh|bash|ps1|psm1|bat|cmd|yml|yaml|toml|ini|cfg|conf|env|sql|graphql|proto|lua|pl|r|dart|scala|vue|svelte|astro|scss|sass|less|tex|rst|log|gitignore|gitattributes|editorconfig|dockerignore|lock|gradle|properties|ino|scad|glsl|wgsl|hlsl|cmake|mk|patch|diff|tsv|jsonl|jsonc|json5|srt|vtt)$|(^|[\\/])(dockerfile|makefile|license|readme|changelog|\.[a-z]+rc)$/i
export const looksLikeText = (path: string): boolean => TEXT.test(mediaTypeOf(path)) || TEXT_NAMES.test(path)
