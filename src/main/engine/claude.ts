// Runs the installed Claude Code CLI, one process per chat, through the Agent SDK.
// The CLI uses its own login; nothing here reads or passes credentials.
import { existsSync } from 'node:fs'
import { spawn } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import {
  query,
  type CanUseTool,
  type EffortLevel,
  type Options,
  type PermissionMode as CliMode,
  type PermissionResult,
  type PermissionUpdate,
  type Query,
  type SDKControlInitializeResponse,
  type SDKMessage,
  type SDKUserMessage
} from '@anthropic-ai/claude-agent-sdk'
import type { ContentBlockParam } from '@anthropic-ai/sdk/resources/messages'
import type {
  AlwaysOption,
  Attachment,
  Capabilities,
  ContextInfo,
  Decision,
  FormRequest,
  ImageRef,
  McpServerInfo,
  PendingRequest,
  PermissionMode,
  Question,
  UsageLimit
} from '../../shared/types.ts'
import { modeName } from '../../shared/defaults.ts'
import { FIVE_HOURS, SEVEN_DAYS } from '../../shared/pace.ts'
import { cleanEnv } from '../env.ts'
import { claudePath } from '../paths.ts'
import type { AppTools } from '../tools/app-tools.ts'
import { ClaudeTimeline, type Raw } from './claude-timeline.ts'
import { previewEdit } from './preview.ts'
import type { Engine, EngineEvents, EngineInput, EngineOptions } from './types.ts'

export interface ClaudeHost {
  /** Keeps an image from a live message and returns its address. */
  keepImage(mediaType: string, base64: string): ImageRef
  /** Reports the CLI process, so MultiCode can tell its own chats from others. */
  process?(pid: number, running: boolean): void
  tools?: AppTools
}

const IMAGE_TYPES = new Set(['image/png', 'image/jpeg', 'image/gif', 'image/webp'])

/** A queue the SDK reads messages from for as long as the process lives. */
class Inbox implements AsyncIterable<SDKUserMessage> {
  private waiting: SDKUserMessage[] = []
  private wake: (() => void) | undefined
  private closed = false

  push(message: SDKUserMessage): void {
    this.waiting.push(message)
    this.wake?.()
  }

  close(): void {
    this.closed = true
    this.wake?.()
  }

  async *[Symbol.asyncIterator](): AsyncGenerator<SDKUserMessage> {
    for (;;) {
      while (this.waiting.length) yield this.waiting.shift()!
      if (this.closed) return
      await new Promise<void>((resolve) => (this.wake = resolve))
    }
  }
}

export class ClaudeEngine implements Engine {
  readonly provider = 'claude' as const
  private readonly options: EngineOptions
  private readonly events: EngineEvents
  private readonly host: ClaudeHost
  private readonly inbox = new Inbox()
  private readonly timeline: ClaudeTimeline
  private process: Query | undefined
  private running = false
  private stopping = false
  private disposed = false
  private over = false
  private stderr = ''
  /** Sent while a turn was running and not yet read by the model. */
  private readonly unread = new Set<string>()
  /** Were already waiting when the current turn began. */
  private carried = new Set<string>()
  private lastDerived = ''
  private streamedTokens = 0

  constructor(options: EngineOptions, events: EngineEvents, host: ClaudeHost) {
    this.options = options
    this.events = events
    this.host = host
    this.timeline = new ClaudeTimeline({
      sessionId: options.resume?.id ?? options.newId ?? '',
      image: (block) => {
        const source = (block['source'] ?? {}) as Raw
        return typeof source['data'] === 'string' ? host.keepImage(String(source['media_type'] ?? 'image/png'), source['data']) : undefined
      }
    })
  }

  async start(): Promise<void> {
    const o = this.options
    if (!existsSync(claudePath)) throw new Error(`Claude Code was not found at ${claudePath}. Install it from code.claude.com, then send the message again.`)
    const tools = o.sideChat ? undefined : this.host.tools
    const options: Options = {
      pathToClaudeCodeExecutable: claudePath,
      cwd: o.cwd,
      additionalDirectories: o.extraDirs,
      env: cleanEnv(o.env),
      systemPrompt: { type: 'preset', preset: 'claude_code', ...(tools ? { append: tools.guide } : {}) },
      permissionMode: o.mode as CliMode,
      allowDangerouslySkipPermissions: o.allowBypass || o.mode === 'bypassPermissions',
      includePartialMessages: true,
      forwardSubagentText: true,
      agentProgressSummaries: true,
      promptSuggestions: o.suggestions && !o.sideChat,
      enableFileCheckpointing: !o.sideChat,
      thinking: { type: 'adaptive', display: 'summarized' },
      canUseTool: this.canUseTool,
      onElicitation: this.onElicitation,
      toolConfig: { askUserQuestion: { previewFormat: 'markdown' } },
      spawnClaudeCodeProcess: ({ command, args, cwd, env, signal }) => {
        const child = spawn(command, args, { env, signal, stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true, ...(cwd ? { cwd } : {}) })
        child.stderr.on('data', (data: Buffer) => {
          this.stderr = (this.stderr + data.toString()).slice(-4000)
        })
        // The SDK reports a failed start itself; without a listener it would end the app.
        child.on('error', () => {})
        if (child.pid) {
          const pid = child.pid
          this.host.process?.(pid, true)
          child.once('exit', () => this.host.process?.(pid, false))
        }
        return child
      },
      ...(o.model ? { model: o.model } : {}),
      ...(o.effort ? { effort: o.effort as EffortLevel } : {}),
      ...(o.agent ? { agent: o.agent } : {}),
      ...(o.configRoot ? { projectConfigRoot: o.configRoot } : {}),
      ...(tools
        ? {
            mcpServers: { switchboard: tools.server },
            allowedTools: tools.allowed,
            hooks: {
              PreToolUse: [
                {
                  matcher: 'mcp__switchboard__browser_.*',
                  hooks: [async (input) => (input.hook_event_name === 'PreToolUse' && tools.settled(input.tool_name) ? { hookSpecificOutput: { hookEventName: 'PreToolUse' as const, permissionDecision: 'allow' as const } } : {})]
                }
              ]
            }
          }
        : {}),
      ...(o.sideChat ? { persistSession: false, disallowedTools: ['Edit', 'Write', 'NotebookEdit', 'Bash', 'PowerShell', 'Agent', 'ExitPlanMode'] } : {})
    }
    if (o.resume) {
      options.resume = o.resume.id
      if (o.resume.fork) {
        options.forkSession = true
        if (o.newId) options.sessionId = o.newId
      }
      if (o.resume.at) options.resumeSessionAt = o.resume.at
      // The chat may have been started on another account.
      options.extraArgs = { 'allow-account-switch': null }
    } else if (o.newId) options.sessionId = o.newId
    if (o.title && !o.resume) options.title = o.title

    this.process = query({ prompt: this.inbox, options })
    void this.pump(this.process)
    const init = await this.process.initializationResult()
    this.events.capabilities(capabilitiesFrom(init))
    if (o.ultracode) await this.process.applyFlagSettings({ ultracode: true })
    this.events.state({ live: true, status: this.running ? 'running' : 'idle' })
  }

  private async pump(process: Query): Promise<void> {
    let error: string | undefined
    try {
      for await (const message of process) this.receive(message)
    } catch (e) {
      error = (e as Error).message
    }
    this.over = true
    if (this.disposed) {
      this.events.closed()
      return
    }
    this.events.ops(this.timeline.finish('error'))
    const detail = this.stderr.trim().split('\n').slice(-3).join('\n')
    this.events.closed([error ?? 'The Claude process ended on its own.', detail].filter(Boolean).join('\n'))
  }

  // ------------------------------------------------------------ messages from the CLI

  private receive(message: SDKMessage): void {
    const raw = message as unknown as Raw
    const taken = raw['user_message_uuids'] ?? (raw['user_message_uuid'] ? [raw['user_message_uuid']] : undefined)
    if (Array.isArray(taken)) this.read(taken as string[])

    switch (message.type) {
      case 'system':
        this.system(raw)
        break
      case 'stream_event': {
        this.begin()
        const event = raw['event'] as Raw
        const lane = raw['parent_tool_use_id']
        if (!lane && event['type'] === 'message_delta' && event['usage']?.['output_tokens']) this.streamedTokens += Number(event['usage']['output_tokens'])
        if (!lane && event['type'] === 'content_block_start') this.label(event['content_block'] as Raw)
        break
      }
      case 'assistant':
        this.begin()
        if (raw['message']?.['model'] && raw['message']['model'] !== '<synthetic>' && !raw['parent_tool_use_id']) this.events.state({ error: undefined })
        break
      case 'result':
        this.result(raw)
        break
      case 'prompt_suggestion':
        this.events.state({ suggestion: String(raw['suggestion'] ?? '') || undefined })
        break
      case 'rate_limit_event':
        this.events.limits(limitsFrom(raw['rate_limit_info'] as Raw))
        break
    }
    const ops = this.timeline.push(raw)
    if (ops.length) this.events.ops(ops)
    this.publishDerived()
  }

  private publishDerived(): void {
    const { todos, background, plan, hasThinking } = this.timeline.derived
    const key = JSON.stringify([todos, background, plan, hasThinking])
    if (key === this.lastDerived) return
    this.lastDerived = key
    this.events.state({
      ...(todos ? { todos } : {}),
      ...(background ? { background } : {}),
      ...(plan ? { plan } : {}),
      ...(hasThinking ? { hasThinking } : {})
    })
  }

  private system(raw: Raw): void {
    switch (raw['subtype']) {
      case 'init':
        this.events.nativeId(String(raw['session_id']))
        this.events.state({
          ...(raw['permissionMode'] ? { mode: raw['permissionMode'] as PermissionMode } : {}),
          ...(Array.isArray(raw['mcp_servers']) ? { mcp: (raw['mcp_servers'] as Raw[]).map((s) => ({ name: String(s['name']), status: s['status'] })) } : {})
        })
        break
      case 'status':
        if (raw['permissionMode']) this.events.state({ mode: raw['permissionMode'] as PermissionMode })
        if (raw['status'] === 'compacting') {
          this.begin()
          this.events.state({ activity: { label: 'Compacting the conversation', since: Date.now() } })
        } else if (raw['compact_result'] === 'failed') {
          this.notice('warning', `Compacting failed: ${raw['compact_error'] ?? 'no reason given'}`)
        }
        break
      case 'session_state_changed':
        if (raw['state'] === 'running') this.begin()
        break
      case 'api_retry': {
        const limit = raw['usage_limit'] as Raw | undefined
        const seconds = Math.max(1, Math.round(Number(raw['retry_delay_ms']) / 1000))
        const label = limit
          ? 'Waiting for the usage limit to reset'
          : `${raw['error'] === 'overloaded' ? 'Claude is overloaded' : 'Connection problem'}, trying again in ${seconds} s (${raw['attempt']} of ${raw['max_retries']})`
        this.events.state({ activity: { label, since: Date.now() } })
        break
      }
    }
  }

  private label(block: Raw): void {
    const label = block['type'] === 'thinking' ? 'Thinking' : block['type'] === 'text' ? 'Writing' : 'Working'
    if (this.running) this.events.state({ activity: { label, since: this.turnSince, tokens: this.streamedTokens } })
  }

  private turnSince = 0

  private begin(): void {
    if (this.running || this.over) return
    this.running = true
    this.turnSince = Date.now()
    this.streamedTokens = 0
    this.events.turnStarted()
    this.events.state({ status: 'running', suggestion: undefined, activity: { label: 'Working', since: this.turnSince } })
  }

  private read(uuids: string[]): void {
    const now = uuids.filter((u) => this.unread.delete(u))
    if (now.length) this.events.consumed(now)
  }

  private result(raw: Raw): void {
    const stopped = this.stopping || /abort|interrupt/i.test(String(raw['terminal_reason'] ?? ''))
    this.stopping = false
    const failed = raw['is_error'] === true && !stopped
    // A message sent during the last seconds of a turn starts the next one.
    const left = [...this.unread]
    const more = typeof raw['queued_turn_count'] === 'number' ? raw['queued_turn_count'] > 0 : left.some((u) => !this.carried.has(u))
    // Commands such as /context are answered without naming the message they belong to.
    this.read(more ? left.filter((u) => this.carried.has(u)) : left)
    this.carried = new Set(this.unread)
    this.running = false
    if (stopped) this.events.ops(this.timeline.finish())
    const errors = Array.isArray(raw['errors']) ? (raw['errors'] as string[]).join('\n') : ''
    this.events.turnEnded({
      ok: !failed,
      ...(stopped ? { stopped } : {}),
      ...(failed ? { error: errors || String(raw['result'] ?? 'The turn failed.') } : {}),
      ...(typeof raw['total_cost_usd'] === 'number' ? { costUsd: raw['total_cost_usd'] } : {}),
      ...(raw['modelUsage'] && typeof raw['modelUsage'] === 'object' ? { models: raw['modelUsage'] as Record<string, Record<string, unknown>> } : {})
    })
    if (more) this.begin()
    else this.events.state({ status: 'idle', activity: undefined })
  }

  private notice(tone: 'info' | 'warning' | 'error', text: string): void {
    this.events.ops([{ op: 'add', item: { type: 'notice', id: randomUUID(), at: Date.now(), tone, text } }])
  }

  // ------------------------------------------------------------ requests to me

  private readonly canUseTool: CanUseTool = async (toolName, input, extra) => {
    const id = extra.requestId ?? extra.toolUseID
    if (toolName === 'AskUserQuestion') {
      const questions = (Array.isArray(input['questions']) ? input['questions'] : []) as Question[]
      const answer = await this.events.ask({ kind: 'question', id, toolUseId: extra.toolUseID, questions }, extra.signal)
      if (answer.kind !== 'answers') return deny(answer)
      const annotations = Object.fromEntries(Object.entries(answer.notes ?? {}).map(([q, notes]) => [q, { notes }]))
      return { behavior: 'allow', updatedInput: { ...input, answers: answer.answers, ...(answer.notes ? { annotations } : {}) } }
    }
    if (toolName === 'ExitPlanMode') {
      const plan = typeof input['plan'] === 'string' ? input['plan'] : (this.timeline.derived.plan?.text ?? '')
      const answer = await this.events.ask({ kind: 'plan', id, toolUseId: extra.toolUseID, plan }, extra.signal)
      if (answer.kind === 'approve-plan') {
        return {
          behavior: 'allow',
          updatedInput: input,
          updatedPermissions: [{ type: 'setMode', mode: answer.mode as CliMode, destination: 'session' }]
        }
      }
      return deny(answer, 'I want to change the plan first.')
    }

    const choices = extra.suppressAlwaysAllowRule ? [] : alwaysChoices(extra.suggestions ?? [])
    const patch = await previewEdit(toolName, input)
    const request: PendingRequest = {
      kind: 'permission',
      id,
      toolUseId: extra.toolUseID,
      toolName,
      title: ownTitle(toolName, input) ?? extra.title ?? titleFor(toolName, extra.displayName),
      input,
      ...(patch ? { patch } : {}),
      always: choices.map((c) => c.option),
      ...(extra.description ? { description: extra.description } : {}),
      ...(extra.decisionReason || extra.blockedPath ? { reason: extra.decisionReason ?? `Outside the allowed folders: ${extra.blockedPath}` } : {}),
      ...(extra.defaultToNo ? { defaultToNo: true } : {}),
      ...(extra.agentID ? { agentId: extra.agentID } : {})
    }
    const answer = await this.events.ask(request, extra.signal)
    if (answer.kind !== 'allow') return deny(answer)
    const chosen = answer.always === undefined ? undefined : choices[answer.always]
    return {
      behavior: 'allow',
      updatedInput: input,
      decisionClassification: chosen ? 'user_permanent' : 'user_temporary',
      ...(chosen ? { updatedPermissions: chosen.updates } : {})
    }
  }

  private readonly onElicitation: NonNullable<Options['onElicitation']> = async (request, { signal, requestId }) => {
    const form: FormRequest = {
      kind: 'form',
      id: requestId,
      toolUseId: '',
      server: request.displayName ?? request.serverName,
      message: request.message,
      fields: fieldsFrom(request.requestedSchema),
      ...(request.url ? { url: request.url } : {})
    }
    const answer = await this.events.ask(form, signal)
    if (answer.kind !== 'form') return { action: 'cancel' }
    return answer.action === 'accept' ? { action: 'accept', content: (answer.content ?? {}) as Record<string, string | number | boolean> } : { action: answer.action }
  }

  // ------------------------------------------------------------ what I do

  async send(input: EngineInput): Promise<void> {
    const content = await contentFrom(input.text, input.attachments)
    if (this.running) this.unread.add(input.uuid)
    this.inbox.push({ type: 'user', uuid: input.uuid as `${string}-${string}-${string}-${string}-${string}`, parent_tool_use_id: null, message: { role: 'user', content } })
    this.begin()
  }

  async stop(): Promise<void> {
    if (!this.process || this.over) return
    this.stopping = this.running
    // The message is still on its way to the process; a stop must not overtake it.
    const early = this.running ? 250 - (Date.now() - this.turnSince) : 0
    if (early > 0) await new Promise((r) => setTimeout(r, early))
    if (this.over) return
    await this.process.interrupt()
  }

  async set(change: Parameters<Engine['set']>[0]): Promise<void> {
    const process = this.process
    if (!process || this.over) return
    if (change.model !== undefined) await process.setModel(change.model || undefined)
    if (change.mode) await process.setPermissionMode(change.mode as CliMode)
    if (change.effort !== undefined) await process.applyFlagSettings({ effortLevel: (change.effort || null) as EffortLevel | null })
    if (change.ultracode !== undefined) await process.applyFlagSettings({ ultracode: change.ultracode })
  }

  async stopTask(taskId: string): Promise<void> {
    await this.process?.stopTask(taskId)
  }

  async background(toolUseId?: string): Promise<void> {
    await this.process?.backgroundTasks(toolUseId)
  }

  async context(): Promise<ContextInfo | null> {
    if (!this.process || this.over) return null
    return contextFrom((await this.process.getContextUsage({ detail: 'full' })) as unknown as Raw)
  }

  async mcp(action: 'status' | 'reconnect' | 'enable' | 'disable', server?: string): Promise<McpServerInfo[]> {
    const process = this.process
    if (!process || this.over) return []
    if (server && action === 'reconnect') await process.reconnectMcpServer(server)
    if (server && (action === 'enable' || action === 'disable')) await process.toggleMcpServer(server, action === 'enable')
    const list = await process.mcpServerStatus()
    return list
      .filter((s) => s.name !== 'switchboard')
      .map((s) => ({
        name: s.name,
        status: s.status,
        ...(s.scope ? { scope: s.scope } : {}),
        ...(s.source ? { source: s.source } : {}),
        ...(s.error ? { error: s.error } : {}),
        ...(s.tools ? { tools: s.tools.map((t) => ({ name: t.name, ...(t.description ? { description: t.description } : {}) })) } : {})
      }))
  }

  async rewindFiles(uuid: string, dryRun: boolean): ReturnType<Engine['rewindFiles']> {
    if (!this.process) return { possible: false, files: [], error: 'The chat is not running.' }
    const result = await this.process.rewindFiles(uuid, { dryRun })
    return {
      possible: result.canRewind,
      files: result.filesChanged ?? [],
      ...(result.insertions !== undefined ? { insertions: result.insertions } : {}),
      ...(result.deletions !== undefined ? { deletions: result.deletions } : {}),
      ...(result.error ? { error: result.error } : {})
    }
  }

  async dispose(): Promise<void> {
    this.disposed = true
    this.inbox.close()
    this.process?.close()
  }
}

// ---------------------------------------------------------------- helpers

function deny(answer: Decision, fallback = 'I do not want this.'): PermissionResult {
  const message = answer.kind === 'deny' || answer.kind === 'revise-plan' ? answer.message : undefined
  return {
    behavior: 'deny',
    message: message ? `The user declined this and says: ${message}` : `The user declined this. ${fallback}`,
    decisionClassification: 'user_reject',
    // Without an instruction there is nothing to go on with, so the turn ends as it does in the CLI.
    ...(message || fallback !== 'I do not want this.' ? {} : { interrupt: true })
  }
}

/** Clearer words for the tools of the app itself. */
function ownTitle(tool: string, input: Record<string, unknown>): string | undefined {
  if (!tool.startsWith('mcp__switchboard__')) return undefined
  const name = tool.slice('mcp__switchboard__'.length)
  if (name === 'preview_start') return `Claude wants to start the server “${String(input['name'])}”`
  if (name === 'send_message') return 'Claude wants to send a message to another chat'
  if (name === 'archive_chat') return input['archived'] === false ? 'Claude wants to bring back an archived chat' : 'Claude wants to archive a chat'
  if (name.startsWith('browser_')) return 'Claude wants to act on the page in the browser'
  return undefined
}

const titleFor = (tool: string, display?: string): string => {
  if (display) return `Claude wants to use ${display}`
  if (tool === 'Bash' || tool === 'PowerShell') return 'Claude wants to run a command'
  if (tool === 'Edit' || tool === 'MultiEdit' || tool === 'NotebookEdit') return 'Claude wants to edit a file'
  if (tool === 'Write') return 'Claude wants to write a file'
  if (tool === 'WebFetch') return 'Claude wants to open a web page'
  if (tool === 'WebSearch') return 'Claude wants to search the web'
  const mcp = /^mcp__(.+?)__(.+)$/.exec(tool)
  return mcp ? `Claude wants to use ${mcp[2]!.replaceAll('_', ' ')} (${mcp[1]!.replaceAll('_', ' ')})` : `Claude wants to use ${tool}`
}

interface Choice {
  option: AlwaysOption
  updates: PermissionUpdate[]
}

const PLACES: { to: 'session' | 'localSettings' | 'userSettings'; label: string }[] = [
  { to: 'localSettings', label: 'in this project' },
  { to: 'session', label: 'in this chat' },
  { to: 'userSettings', label: 'in all projects' }
]

/** Turns the CLI's rule suggestions into the choices behind "Always allow". */
export function alwaysChoices(suggestions: PermissionUpdate[]): Choice[] {
  if (suggestions.length === 0) return []
  const rules = suggestions.filter((s) => s.type === 'addRules')
  const others = suggestions.filter((s) => s.type !== 'addRules')
  const describe = (updates: PermissionUpdate[]): string =>
    updates
      .flatMap((u) => {
        if (u.type === 'addRules') return u.rules.map((r) => (r.ruleContent ? `${r.toolName}(${r.ruleContent})` : r.toolName))
        if (u.type === 'addDirectories') return u.directories.map((d) => `files in ${d}`)
        if (u.type === 'setMode') return [`changes to ${modeName(u.mode as PermissionMode)} mode`]
        return []
      })
      .join(', ')
  const choices: Choice[] = []
  if (rules.length) {
    for (const place of PLACES) {
      const updates = rules.map((r) => ({ ...r, destination: place.to }) as PermissionUpdate)
      choices.push({ option: { label: `Always allow ${place.label}`, detail: describe(updates) }, updates: [...updates, ...others] })
    }
  } else if (others.length) {
    const folders = others.some((o) => o.type === 'addDirectories')
    choices.push({ option: { label: folders ? 'Allow for this chat' : 'Allow all edits in this chat', detail: describe(others) }, updates: others })
  }
  return choices
}

async function contentFrom(text: string, attachments: Attachment[]): Promise<SDKUserMessage['message']['content']> {
  const inline = attachments.filter((a) => a.path && ((a.kind === 'image' && IMAGE_TYPES.has(a.mediaType ?? '')) || (a.kind === 'document' && a.mediaType === 'application/pdf')))
  const byPath = attachments.filter((a) => !inline.includes(a))
  const notes = attachments.filter((a) => a.note).map((a) => a.note)
  // Other files are named by path, so Claude opens them itself when it needs to.
  const mentions = byPath.filter((a) => a.path).map((a) => (/\s/.test(a.path!) ? `@"${a.path}"` : `@${a.path}`))
  const whole = [text, ...notes, mentions.join(' ')].filter(Boolean).join('\n\n')
  if (inline.length === 0) return whole
  const blocks: ContentBlockParam[] = []
  for (const file of inline) {
    const data = (await readFile(file.path!)).toString('base64')
    if (file.kind === 'image') blocks.push({ type: 'image', source: { type: 'base64', media_type: file.mediaType as 'image/png', data } })
    else blocks.push({ type: 'document', title: file.name, source: { type: 'base64', media_type: 'application/pdf', data } })
  }
  if (whole) blocks.push({ type: 'text', text: whole })
  return blocks
}

export function capabilitiesFrom(init: SDKControlInitializeResponse): Capabilities {
  const raw = init as unknown as Raw
  return {
    provider: 'claude',
    at: Date.now(),
    version: String(raw['claude_code_version'] ?? ''),
    models: init.models.map((m) => {
      const more = (m as unknown as Raw)['overflow'] === true
      return {
        id: m.value,
        name: m.value === 'default' ? 'Default' : m.displayName,
        description: m.description,
        efforts: (m.supportsEffort ? (m.supportedEffortLevels ?? []) : []).map((id) => ({ id })),
        ...((m as unknown as Raw)['resolvedModel'] ? { resolved: String((m as unknown as Raw)['resolvedModel']) } : {}),
        ...(more ? { more } : {}),
        ...(m.value === 'default' ? { isDefault: true } : {}),
        auto: m.supportsAutoMode === true,
        fast: m.supportsFastMode === true
      }
    }),
    commands: init.commands
      .filter((c) => !c.name.startsWith('__'))
      .map((c) => {
        const extra = c as unknown as Raw
        return {
          name: c.name,
          description: String(extra['menuDescription'] ?? c.description ?? '').replace(/\s+/g, ' ').trim(),
          source: extra['builtin'] ? 'builtin' : String(extra['source'] ?? 'skill'),
          ...(c.argumentHint ? { hint: c.argumentHint } : {}),
          ...(c.aliases?.length ? { aliases: c.aliases } : {})
        }
      }),
    agents: init.agents.map((a) => ({ name: a.name, description: a.description ?? '', ...(a.model ? { model: a.model } : {}) })),
    outputStyles: init.available_output_styles ?? [],
    ...(init.output_style ? { outputStyle: init.output_style } : {})
  }
}

/** Percentages the server sends along with replies, for the account in use. */
export function limitsFrom(info: Raw): UsageLimit[] {
  const at = Date.now()
  const limits: UsageLimit[] = []
  const windows = (info['unifiedWindows'] ?? {}) as Record<string, Raw>
  const known: Record<string, { label: string; windowMs: number }> = {
    five_hour: { label: '5-hour limit', windowMs: FIVE_HOURS },
    seven_day: { label: 'Weekly · all models', windowMs: SEVEN_DAYS }
  }
  for (const [key, window] of Object.entries(windows)) {
    const spec = known[key]
    if (!spec || typeof window['utilization'] !== 'number') continue
    limits.push({
      key, ...spec, pct: window['utilization'] * 100, measuredAt: at,
      ...(typeof window['resetsAt'] === 'number' ? { resetsAt: window['resetsAt'] * 1000 } : {})
    })
  }
  return limits
}

export function contextFrom(raw: Raw): ContextInfo {
  const usage = (raw['usage'] ?? raw['context_usage'] ?? raw) as Raw
  const pick = (...keys: string[]): any => {
    for (const k of keys) if (usage[k] !== undefined) return usage[k]
    return undefined
  }
  const listOf = (value: unknown, name: (r: Raw) => string, detail: (r: Raw) => string | undefined): { name: string; detail?: string; tokens: number }[] =>
    (Array.isArray(value) ? (value as Raw[]) : []).map((r) => {
      const more = detail(r)
      return { name: name(r), tokens: Number(r['tokens'] ?? 0), ...(more ? { detail: more } : {}) }
    })
  const memory = pick('memoryFiles', 'memory_files')
  const tools = pick('mcpTools', 'mcp_tools')
  const agents = pick('agents')
  const skills = pick('skills')
  const skillList = Array.isArray(skills) ? skills : (skills as Raw | undefined)?.['skillFrontmatter']
  const lists: Record<string, { name: string; detail?: string; tokens: number }[]> = {
    memory_files: listOf(memory, (r) => String(r['path']), (r) => r['type'] as string),
    mcp_tools: listOf(tools, (r) => String(r['name']), (r) => (r['serverName'] ?? r['server_name']) as string),
    custom_agents: listOf(agents, (r) => String(r['agentType'] ?? r['agent_type']), (r) => r['source'] as string),
    skills: listOf(skillList, (r) => String(r['name']), (r) => (r['pluginName'] ?? r['source']) as string)
  }
  const used = Number(pick('totalTokens', 'total_tokens') ?? 0)
  const max = Number(pick('rawMaxTokens', 'raw_max_tokens', 'maxTokens') ?? 0)
  const compactAt = Number(pick('autoCompactThreshold') ?? 0)
  return {
    at: Date.now(),
    used,
    max,
    percent: max ? Math.round((used / max) * 100) : 0,
    ...(compactAt ? { compactAt } : {}),
    ...(pick('isAutoCompactEnabled') !== undefined ? { autoCompact: pick('isAutoCompactEnabled') === true } : {}),
    ...(pick('model') ? { model: String(pick('model')) } : {}),
    parts: ((pick('categories') ?? []) as Raw[]).map((c) => {
      const id = String(c['id'] ?? String(c['name']).toLowerCase().replace(/\W+/g, '_'))
      const items = lists[id]
      return {
        id, name: String(c['name']), tokens: Number(c['tokens'] ?? 0),
        kind: (c['kind'] ?? (/free/i.test(String(c['name'])) ? 'free' : /buffer/i.test(String(c['name'])) ? 'buffer' : c['isDeferred'] ? 'deferred' : 'used')) as 'used',
        ...(items?.length ? { items } : {})
      }
    }),
    memoryFiles: (Array.isArray(memory) ? (memory as Raw[]) : []).map((m) => ({ path: String(m['path']), type: String(m['type']), tokens: Number(m['tokens'] ?? 0) }))
  }
}

export function fieldsFrom(schema: Record<string, unknown> | undefined): FormRequest['fields'] {
  const properties = (schema?.['properties'] ?? {}) as Record<string, Raw>
  const required = new Set((schema?.['required'] ?? []) as string[])
  return Object.entries(properties).map(([name, p]) => ({
    name,
    type: Array.isArray(p['enum']) ? 'enum' : p['type'] === 'boolean' ? 'boolean' : p['type'] === 'number' || p['type'] === 'integer' ? 'number' : 'string',
    ...(p['title'] ? { title: String(p['title']) } : {}),
    ...(p['description'] ? { description: String(p['description']) } : {}),
    ...(Array.isArray(p['enum']) ? { options: (p['enum'] as unknown[]).map(String) } : {}),
    ...(p['default'] !== undefined ? { default: p['default'] } : {}),
    required: required.has(name)
  }))
}
