import type { TimelineItem } from '../../shared/types.ts'

// Read a completed reply only after a new user turn. Loading older history
// prepends items and should never start playback.
export function voiceReply(items: TimelineItem[], previousUser: string | undefined) {
  const index = items.findLastIndex(i => i.type === 'user')
  const user = items[index]
  if (!user || user.type !== 'user' || user.id === previousUser || user.failed || user.queued) return
  const answer = items.slice(index + 1).findLast(i => i.type === 'text')
  if (answer?.type === 'text' && !answer.streaming && answer.text.trim()) return { user: user.id, text: answer.text }
}

/** An answer the way a person would read it out: without signs, code and addresses. */
export const spokenText = (markdown: string): string =>
  markdown
    .replace(/```[^]*?(```|$)/g, ' (code) ')
    .replace(/!?\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/https?:\/\/\S+/g, '(link)')
    .replace(/^[ \t:|-]*-{3}[ \t:|-]*$/gm, '')
    .replace(/^\s{0,3}(#{1,6}|>|[-*+])\s+/gm, '')
    .replace(/\*\*|__|~~|`/g, '')
    .replace(/(^|\W)[*_](\S[^*_\n]*?)[*_](?=\W|$)/g, '$1$2')
    .replace(/[ \t]*\|[ \t]*/g, ', ')
    .replace(/^[ ,]+|[ ,]+$/gm, '')
    .replace(/\n{2,}/g, '\n')
    .trim()
