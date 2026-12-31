export const agents = {
  agy: { name: 'Antigravity', args: ['acp'] },
  opencode: { name: 'OpenCode', args: ['acp'] },
  grok: { name: 'Grok', args: ['agent', 'stdio'] }
}
export type Agent = keyof typeof agents
export type AgentEvent =
  | { kind: 'text' | 'tool' | 'error' | 'ready' | 'done'; text: string }
  | { kind: 'permission'; text: string; key: number; allow: boolean }
