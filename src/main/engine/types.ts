// What a provider has to do. Sessions, panes and the interface only know this.
import type {
  Attachment,
  Capabilities,
  ContextInfo,
  Decision,
  McpServerInfo,
  PendingRequest,
  PermissionMode,
  Provider,
  SessionState,
  TimelineOp,
  TokenCount,
  UsageLimit
} from '../../shared/types.ts'

export interface EngineInput {
  uuid: string
  text: string
  attachments: Attachment[]
}

export interface EngineOptions {
  cwd: string
  extraDirs: string[]
  /** Main checkout of a worktree: project settings, hooks and skills come from there. */
  configRoot?: string
  model?: string
  effort?: string
  ultracode?: boolean
  mode: PermissionMode
  env: Record<string, string>
  title?: string
  agent?: string
  /** ID a new conversation gets. */
  newId?: string
  /** Conversation to continue, in the provider's own numbering. */
  resume?: { id: string; at?: string; fork?: boolean }
  allowBypass: boolean
  suggestions: boolean
  /** Side chats may look but not touch, and leave no transcript. */
  sideChat?: boolean
}

export interface EngineEvents {
  ops(ops: TimelineOp[]): void
  state(patch: Partial<SessionState>): void
  /** Shows a request to me and waits for the answer. */
  ask(request: PendingRequest, signal: AbortSignal): Promise<Decision>
  nativeId(id: string): void
  /** The model has read these messages. */
  consumed(uuids: string[]): void
  turnStarted(): void
  turnEnded(result: { ok: boolean; stopped?: boolean; error?: string; costUsd?: number; models?: Record<string, Record<string, unknown>> }): void
  /** Tokens of the whole conversation so far, for providers that only report a running total. */
  tokens(total: TokenCount): void
  limits(limits: UsageLimit[]): void
  capabilities(caps: Capabilities): void
  /** The process is gone. `error` is set when nobody asked for that. */
  closed(error?: string): void
}

export interface Engine {
  readonly provider: Provider
  start(): Promise<void>
  send(input: EngineInput): Promise<void>
  stop(): Promise<void>
  set(change: { model?: string; effort?: string; ultracode?: boolean; mode?: PermissionMode; extraDirs?: string[] }): Promise<void>
  stopTask(taskId: string): Promise<void>
  background(toolUseId?: string): Promise<void>
  context(): Promise<ContextInfo | null>
  mcp(action: 'status' | 'reconnect' | 'enable' | 'disable', server?: string): Promise<McpServerInfo[]>
  rewindFiles(uuid: string, dryRun: boolean): Promise<{ possible: boolean; files: string[]; insertions?: number; deletions?: number; error?: string }>
  dispose(): Promise<void>
}

/** Allowed values change over time, so unknown ones pass through. */
export const EFFORT_ORDER = ['minimal', 'low', 'medium', 'high', 'xhigh', 'max', 'ultra', 'persistent']
