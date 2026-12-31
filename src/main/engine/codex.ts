// ChatGPT through the installed Codex CLI, with the login Codex already has.
// MultiCode never sees that login: it only starts `codex app-server`.
import type { AlwaysOption, Attachment, CodexState, ContextInfo, Decision, FormRequest, ImageRef, McpServerInfo, ModelInfo, PendingRequest, PermissionMode, TodoItem, UsageLimit } from '../../shared/types.ts'
import { duration, FIVE_HOURS, SEVEN_DAYS } from '../../shared/pace.ts'
import { fieldsFrom } from './claude.ts'
import { CodexRpc, type Raw } from './codex-rpc.ts'
import { CodexTimeline, plainCommand } from './codex-timeline.ts'
import type { Engine, EngineEvents, EngineInput, EngineOptions } from './types.ts'

export interface CodexHost {
  keepImage(mediaType: string, base64: string): ImageRef
  shareFile(path: string): ImageRef
}

interface Policy {
  approvalPolicy: 'untrusted' | 'on-request' | 'never'
  approvalsReviewer: 'user' | 'auto_review'
  sandbox: 'read-only' | 'workspace-write' | 'danger-full-access'
}

/** What a permission mode means for Codex. */
export function policyFor(mode: PermissionMode): Policy {
  switch (mode) {
    case 'plan': return { approvalPolicy: 'on-request', approvalsReviewer: 'user', sandbox: 'read-only' }
    case 'auto': return { approvalPolicy: 'on-request', approvalsReviewer: 'auto_review', sandbox: 'workspace-write' }
    case 'bypassPermissions': return { approvalPolicy: 'never', approvalsReviewer: 'user', sandbox: 'danger-full-access' }
    case 'dontAsk': return { approvalPolicy: 'never', approvalsReviewer: 'user', sandbox: 'workspace-write' }
    default: return { approvalPolicy: 'untrusted', approvalsReviewer: 'user', sandbox: 'workspace-write' }
  }
}

const PLAN_NOTE = '[Plan mode is on in the app: look around and answer with a plan. Do not change files or run commands that change anything.]'
const GUIDE = [
  'You are running inside MultiCode, a Windows desktop app that shows this chat next to panes for changes, files and a terminal.',
  'Write file references as markdown links with a path relative to the working folder and an optional line, such as [app.ts](src/app.ts:12). They open in the Files pane.'
].join('\n')

export class CodexEngine implements Engine {
  readonly provider = 'codex' as const
  private readonly options: EngineOptions
  private readonly events: EngineEvents
  private readonly rpc: CodexRpc
  private readonly timeline: CodexTimeline
  private thread = ''
  private turn: string | undefined
  private stopping = false
  private running = false
  private choice: { model?: string; effort?: string; mode: PermissionMode }
  private context_: ContextInfo | null = null
  private plan = ''
  /** The turn failed with this before it ended. */
  private failure: string | undefined
  private retrying = false

  constructor(options: EngineOptions, events: EngineEvents, host: CodexHost) {
    this.options = options
    this.events = events
    this.choice = { mode: options.mode, ...(options.model ? { model: options.model } : {}), ...(options.effort ? { effort: options.effort } : {}) }
    this.timeline = new CodexTimeline({ ops: (ops) => events.ops(ops), image: (type, data) => host.keepImage(type, data), file: (path) => host.shareFile(path) })
    this.rpc = new CodexRpc({
      cwd: options.cwd, env: options.env,
      notify: (method, params) => this.notified(method, params),
      request: (method, params, signal) => this.requested(method, params, signal),
      closed: (error) => {
        if (this.running) this.events.turnEnded({ ok: false, error: error ?? 'Codex was closed.' })
        this.running = false
        this.events.closed(error)
      }
    })
  }

  async start(): Promise<void> {
    await this.rpc.start()
    const { sandbox, approvalPolicy, approvalsReviewer } = policyFor(this.choice.mode)
    const settings = { cwd: this.options.cwd, approvalPolicy, approvalsReviewer, sandbox, developerInstructions: GUIDE, ...(this.choice.model ? { model: this.choice.model } : {}) }
    const { resume } = this.options
    let opened: Raw
    if (resume?.fork) opened = await this.rpc.call('thread/fork', { threadId: resume.id, ...settings, excludeTurns: true })
    else if (resume) opened = await this.rpc.call('thread/resume', { threadId: resume.id, ...settings, excludeTurns: true })
    else opened = await this.rpc.call('thread/start', settings)
    this.thread = String(opened['thread']?.['id'])
    this.events.nativeId(this.thread)
    this.events.state({ live: true, status: 'idle', ...(this.choice.model ? {} : { model: String(opened['model']) }), ...(this.choice.effort || !opened['reasoningEffort'] ? {} : { effort: String(opened['reasoningEffort']) }) })
  }

  // ------------------------------------------------------------ what I do

  private overrides(): Raw {
    const { approvalPolicy, approvalsReviewer, sandbox } = policyFor(this.choice.mode)
    const sandboxPolicy =
      sandbox === 'danger-full-access' ? { type: 'dangerFullAccess' }
      : sandbox === 'read-only' ? { type: 'readOnly', networkAccess: false }
      : { type: 'workspaceWrite', writableRoots: [this.options.cwd, ...this.options.extraDirs], networkAccess: false, excludeTmpdirEnvVar: false, excludeSlashTmp: false }
    return { approvalPolicy, approvalsReviewer, sandboxPolicy, ...(this.choice.model ? { model: this.choice.model } : {}), ...(this.choice.effort ? { effort: this.choice.effort } : {}) }
  }

  async send(input: EngineInput): Promise<void> {
    const command = /^\/(compact|review)\b\s*([\s\S]*)$/.exec(input.text.trim())
    if (command && !this.running) {
      this.begin()
      if (command[1] === 'compact') await this.rpc.call('thread/compact/start', { threadId: this.thread })
      else {
        const wish = command[2]!.trim()
        const reply = await this.rpc.call('review/start', { threadId: this.thread, delivery: 'inline', target: wish ? { type: 'custom', instructions: wish } : { type: 'uncommittedChanges' } })
        this.turn = String(reply['turn']?.['id'] ?? '') || this.turn
      }
      return
    }
    const content = inputFrom(input.text, input.attachments)
    if (this.choice.mode === 'plan') content.push({ type: 'text', text: PLAN_NOTE, text_elements: [] })
    if (this.running && this.turn) {
      try {
        await this.rpc.call('turn/steer', { threadId: this.thread, expectedTurnId: this.turn, clientUserMessageId: input.uuid, input: content })
        this.events.consumed([input.uuid])
        return
      } catch {
        // The turn ended in this very moment, so the message starts the next one.
      }
    }
    this.begin()
    try {
      const reply = await this.rpc.call('turn/start', { threadId: this.thread, clientUserMessageId: input.uuid, input: content, summary: 'auto', ...this.overrides() })
      this.turn = String(reply['turn']?.['id'] ?? '') || this.turn
      this.events.consumed([input.uuid])
    } catch (error) {
      this.finish({ ok: false, error: (error as Error).message })
      throw error
    }
  }

  private begin(): void {
    if (this.running) return
    this.running = true
    this.failure = undefined
    this.events.state({ status: 'running', activity: { label: 'Thinking', since: Date.now() }, error: undefined })
    this.events.turnStarted()
  }

  private finish(result: { ok: boolean; stopped?: boolean; error?: string }): void {
    if (!this.running) return
    this.running = false
    this.stopping = false
    this.turn = undefined
    this.timeline.end(result.stopped === true)
    this.events.state({ status: result.error ? 'error' : 'idle', activity: undefined })
    this.events.turnEnded(result)
  }

  async stop(): Promise<void> {
    if (!this.running || !this.turn) return
    this.stopping = true
    await this.rpc.call('turn/interrupt', { threadId: this.thread, turnId: this.turn })
  }

  /** Codex takes these with the next message, so a running turn keeps what it started with. */
  async set(change: Parameters<Engine['set']>[0]): Promise<void> {
    if (change.model !== undefined) this.choice = { ...this.choice, model: change.model }
    if (change.effort !== undefined) this.choice = { ...this.choice, effort: change.effort }
    if (change.mode) this.choice = { ...this.choice, mode: change.mode }
  }

  stopTask(): Promise<void> {
    return Promise.reject(new Error('Codex does not report tasks that can be stopped one by one. Stop the whole turn instead.'))
  }

  background(): Promise<void> {
    return Promise.reject(new Error('Codex cannot move a running command to the background.'))
  }

  async context(): Promise<ContextInfo | null> {
    return this.context_
  }

  async mcp(action: 'status' | 'reconnect' | 'enable' | 'disable'): Promise<McpServerInfo[]> {
    if (action === 'reconnect') await this.rpc.call('config/mcpServer/reload', {})
    else if (action !== 'status') throw new Error('MCP servers of Codex are switched on and off in its own config.toml.')
    const reply = await this.rpc.call('mcpServerStatus/list', { threadId: this.thread })
    const states: Record<string, McpServerInfo['status']> = { connected: 'connected', authenticationRequired: 'needs-auth', failed: 'failed', disabled: 'disabled' }
    return ((reply['data'] ?? []) as Raw[]).map((s) => ({
      name: String(s['name']), scope: 'codex',
      status: states[String(s['runtimeStatus'])] ?? (s['authStatus'] === 'notLoggedIn' ? 'needs-auth' : s['toolsError'] ? 'failed' : 'pending'),
      ...(s['toolsError'] ? { error: String(s['toolsError']) } : {}),
      tools: Object.entries((s['tools'] ?? {}) as Record<string, Raw>).map(([name, t]) => ({ name, ...(t['description'] ? { description: String(t['description']).slice(0, 300) } : {}) }))
    }))
  }

  async rewindFiles(): Promise<{ possible: boolean; files: string[]; error?: string }> {
    return { possible: false, files: [], error: 'Codex keeps no checkpoints of files, so files cannot be taken back. Use Git for that.' }
  }

  async dispose(): Promise<void> {
    this.running = false
    await this.rpc.dispose()
  }

  // ------------------------------------------------------------ what Codex reports

  private label(text: string): void {
    this.events.state({ activity: { label: text, since: Date.now() } })
  }

  private notified(method: string, params: Raw): void {
    if (params['threadId'] && this.thread && params['threadId'] !== this.thread) return
    if (this.retrying && method.startsWith('item/')) {
      this.retrying = false
      this.label('Working')
    }
    switch (method) {
      case 'turn/started':
        this.turn = String(params['turn']?.['id'] ?? '') || this.turn
        this.begin()
        break
      case 'turn/completed': {
        const turn = (params['turn'] ?? {}) as Raw
        const error = turn['error'] as Raw | null
        const stopped = turn['status'] === 'interrupted' || (this.stopping && turn['status'] !== 'completed')
        this.finish(turn['status'] === 'failed' || (error && !stopped) ? { ok: false, error: errorText(error) ?? this.failure ?? 'Codex stopped with an error.' } : { ok: !stopped, ...(stopped ? { stopped } : {}) })
        break
      }
      case 'item/started':
      case 'item/completed': {
        const item = (params['item'] ?? {}) as Raw
        const done = method === 'item/completed'
        if (item['type'] === 'userMessage') {
          if (item['clientId']) this.events.consumed([String(item['clientId'])])
          break
        }
        if (item['type'] === 'plan' && item['text']) this.events.state({ plan: { text: String(item['text']), status: 'proposed', at: Date.now() } })
        if (item['type'] === 'plan' && done) this.timeline.item({ ...item, type: 'agentMessage' }, true)
        this.timeline.item(item, done)
        if (!done) this.activity(item)
        break
      }
      case 'item/agentMessage/delta':
        this.timeline.delta(String(params['itemId']), 'text', String(params['delta'] ?? ''))
        break
      case 'item/plan/delta':
        this.plan += String(params['delta'] ?? '')
        this.timeline.delta(String(params['itemId']), 'text', String(params['delta'] ?? ''))
        break
      case 'item/reasoning/summaryTextDelta':
      case 'item/reasoning/textDelta':
        this.timeline.delta(String(params['itemId']), 'thinking', String(params['delta'] ?? ''), Number(params['summaryIndex'] ?? params['contentIndex'] ?? 0))
        this.events.state({ hasThinking: true })
        break
      case 'item/commandExecution/outputDelta':
        this.timeline.output(String(params['itemId']), String(params['delta'] ?? ''))
        break
      case 'item/fileChange/patchUpdated':
        this.timeline.item({ type: 'fileChange', id: params['itemId'], changes: params['changes'], status: 'inProgress' }, false)
        break
      case 'turn/plan/updated': {
        const steps = (params['plan'] ?? []) as Raw[]
        const states: Record<string, TodoItem['status']> = { pending: 'pending', inProgress: 'in_progress', completed: 'completed' }
        this.events.state({ todos: steps.map((s, n) => ({ id: String(n), text: String(s['step']), status: states[String(s['status'])] ?? 'pending' })) })
        break
      }
      case 'thread/tokenUsage/updated': {
        const usage = (params['tokenUsage'] ?? {}) as Raw
        const total = usage['total'] as Raw | undefined
        if (typeof total?.['inputTokens'] === 'number') this.events.tokens({ input: total['inputTokens'], cached: Number(total['cachedInputTokens'] ?? 0), output: Number(total['outputTokens'] ?? 0) })
        const used = Number(usage['last']?.['totalTokens'] ?? 0)
        const max = Number(usage['modelContextWindow'] ?? 0)
        if (!max) break
        this.context_ = {
          at: Date.now(), used, max, percent: Math.round((used / max) * 100), ...(this.choice.model ? { model: this.choice.model } : {}),
          parts: [{ id: 'conversation', name: 'Conversation', tokens: used, kind: 'used' }, { id: 'free', name: 'Free space', tokens: Math.max(0, max - used), kind: 'free' }]
        }
        this.events.state({ context: this.context_ })
        break
      }
      case 'account/rateLimits/updated':
        this.events.limits(limitsFromCodex({ rateLimits: params['rateLimits'] }))
        break
      case 'model/rerouted':
        this.events.ops([{ op: 'add', item: { type: 'notice', id: `reroute-${Date.now()}`, at: Date.now(), tone: 'info', text: `OpenAI answered with ${params['toModel']} instead of ${params['fromModel']}` } }])
        break
      case 'warning':
      case 'guardianWarning':
        if (params['message']) this.events.ops([{ op: 'add', item: { type: 'notice', id: `warning-${Date.now()}`, at: Date.now(), tone: 'warning', text: String(params['message']) } }])
        break
      case 'error': {
        const message = errorText(params['error'] as Raw) ?? 'Codex reported an error.'
        if (params['willRetry']) {
          this.retrying = true
          this.label('Connection lost, trying again')
        } else this.failure = message
        break
      }
    }
  }

  private activity(item: Raw): void {
    const labels: Record<string, string> = { commandExecution: 'Running a command', fileChange: 'Editing files', mcpToolCall: `Using ${item['server'] ?? 'a tool'}`, webSearch: 'Searching the web', reasoning: 'Thinking', agentMessage: 'Writing', contextCompaction: 'Compacting the conversation', collabAgentToolCall: 'Working with subagents' }
    const label = labels[String(item['type'])]
    if (label) this.label(label)
  }

  // ------------------------------------------------------------ what Codex asks

  private async requested(method: string, params: Raw, signal: AbortSignal): Promise<unknown> {
    const id = `${method}-${params['approvalId'] ?? params['itemId'] ?? Date.now()}`
    const toolUseId = String(params['itemId'] ?? '')
    const { mode } = this.choice
    switch (method) {
      case 'item/commandExecution/requestApproval': {
        const network = params['networkApprovalContext'] as Raw | null
        const command = plainCommand(String(params['command'] ?? ''))
        const amendment = params['proposedExecpolicyAmendment'] as string[] | null
        const hosts = (params['proposedNetworkPolicyAmendments'] ?? []) as Raw[]
        const choices: { option: AlwaysOption; decision: unknown }[] = [
          ...(amendment?.length ? [{ option: { label: 'Always allow', detail: plainCommand(amendment) }, decision: { acceptWithExecpolicyAmendment: { execpolicy_amendment: amendment } } }] : []),
          ...hosts.filter((h) => h['action'] !== 'deny').map((h) => ({ option: { label: `Always allow ${h['host']}` }, decision: { applyNetworkPolicyAmendment: { network_policy_amendment: h } } }))
        ]
        const answer = await this.ask({
          kind: 'permission', id, toolUseId, toolName: 'Shell', session: true, always: choices.map((c) => c.option),
          title: network ? `Allow a connection to ${network['host']}?` : 'Run this command?',
          input: { ...(command ? { command } : {}), ...(params['cwd'] ? { cwd: params['cwd'] } : {}) },
          ...(params['reason'] ? { reason: String(params['reason']) } : {})
        }, signal)
        if (answer.kind !== 'allow') return { decision: await this.refuse(answer) }
        const chosen = answer.always === undefined ? undefined : choices[answer.always]
        return { decision: chosen ? chosen.decision : answer.session ? 'acceptForSession' : 'accept' }
      }
      case 'item/fileChange/requestApproval': {
        // "Accept edits" means exactly this; a wider folder grant still asks.
        if (mode === 'acceptEdits' && !params['grantRoot']) return { decision: 'accept' }
        const files = this.timeline.files.get(toolUseId) ?? []
        const answer = await this.ask({
          kind: 'permission', id, toolUseId, toolName: 'Edit', session: true, always: [], input: params['grantRoot'] ? { folder: params['grantRoot'] } : {},
          ...(files.length ? { files } : {}),
          title: params['grantRoot'] ? `Allow changes in ${params['grantRoot']}?` : files.length > 1 ? `Change ${files.length} files?` : 'Make this edit?',
          ...(params['reason'] ? { reason: String(params['reason']) } : {})
        }, signal)
        if (answer.kind !== 'allow') return { decision: await this.refuse(answer) }
        return { decision: answer.session ? 'acceptForSession' : 'accept' }
      }
      case 'item/permissions/requestApproval': {
        const wanted = (params['permissions'] ?? {}) as Raw
        const lines = [...(wanted['network']?.['enabled'] ? ['Use the network'] : []), ...((wanted['fileSystem']?.['read'] ?? []) as string[]).map((p) => `Read ${p}`), ...((wanted['fileSystem']?.['write'] ?? []) as string[]).map((p) => `Change ${p}`)]
        const answer = await this.ask({
          kind: 'permission', id, toolUseId, toolName: 'Permissions', session: true, always: [], title: 'Give more access?', input: {}, description: lines.join('\n') || 'More access than this mode gives',
          ...(params['reason'] ? { reason: String(params['reason']) } : {})
        }, signal)
        if (answer.kind !== 'allow') {
          if (answer.kind === 'deny' && !answer.message) void this.stop().catch(() => {})
          return { permissions: {}, scope: 'turn' }
        }
        return { permissions: { ...(wanted['network'] ? { network: wanted['network'] } : {}), ...(wanted['fileSystem'] ? { fileSystem: wanted['fileSystem'] } : {}) }, scope: answer.session ? 'session' : 'turn' }
      }
      case 'item/tool/requestUserInput': {
        const questions = (params['questions'] ?? []) as Raw[]
        const answer = await this.ask({
          kind: 'question', id, toolUseId, questions: questions.map((q) => ({ question: String(q['question']), ...(q['header'] ? { header: String(q['header']) } : {}), options: ((q['options'] ?? []) as Raw[]).map((o) => ({ label: String(o['label']), ...(o['description'] ? { description: String(o['description']) } : {}) })) }))
        }, signal)
        if (answer.kind !== 'answers') return { answers: {} }
        return { answers: Object.fromEntries(questions.map((q) => [String(q['id']), { answers: [answer.answers[String(q['question'])]].filter((a): a is string => Boolean(a)) }])) }
      }
      case 'mcpServer/elicitation/request': {
        const form: FormRequest = {
          kind: 'form', id: `${method}-${params['elicitationId'] ?? Date.now()}`, toolUseId: '', server: String(params['serverName']), message: String(params['message'] ?? ''),
          fields: fieldsFrom(params['requestedSchema'] as Raw | undefined), ...(params['url'] ? { url: String(params['url']) } : {})
        }
        const answer = await this.ask(form, signal)
        if (answer.kind !== 'form') return { action: 'cancel', content: null, _meta: null }
        return { action: answer.action, content: answer.action === 'accept' ? (answer.content ?? {}) : null, _meta: null }
      }
      default:
        throw new Error(`MultiCode does not support ${method}.`)
    }
  }

  private async ask(request: PendingRequest, signal: AbortSignal): Promise<Decision> {
    const answer = await this.events.ask(request, signal)
    if (this.running) this.label('Working')
    return answer
  }

  /** A plain "no" stops the turn; a "no" with words goes on and tells Codex what I want instead. */
  private async refuse(answer: Decision): Promise<'decline' | 'cancel'> {
    const message = answer.kind === 'deny' ? answer.message : undefined
    if (!message) {
      this.stopping = true
      return 'cancel'
    }
    const { turn } = this
    if (turn) setTimeout(() => void this.rpc.call('turn/steer', { threadId: this.thread, expectedTurnId: turn, input: [{ type: 'text', text: message, text_elements: [] }] }).catch(() => {}), 50)
    return 'decline'
  }
}

function inputFrom(text: string, attachments: Attachment[]): Raw[] {
  const images = attachments.filter((a) => a.kind === 'image' && a.path)
  const others = attachments.filter((a) => !images.includes(a) && a.path)
  const notes = attachments.filter((a) => a.note).map((a) => a.note!)
  const files = others.length ? [`Attached:\n${others.map((a) => `- ${a.path}`).join('\n')}`] : []
  const whole = [text, ...notes, ...files].filter(Boolean).join('\n\n')
  return [...images.map((a) => ({ type: 'localImage', path: a.path })), ...(whole ? [{ type: 'text', text: whole, text_elements: [] }] : [])]
}

export function errorText(error: Raw | null | undefined): string | undefined {
  if (!error?.['message']) return undefined
  const info = error['codexErrorInfo']
  if (info === 'usageLimitExceeded') return `The ChatGPT usage limit is reached. ${error['message']}`
  if (info === 'unauthorized') return `Codex is not signed in any more. Run "codex login" in a terminal. ${error['message']}`
  return String(error['message'])
}

// ---------------------------------------------------------------- facts about the account

const windowOf = (key: string, label: string, raw: Raw | null | undefined, at: number): UsageLimit[] => {
  if (!raw || typeof raw['usedPercent'] !== 'number' || typeof raw['windowDurationMins'] !== 'number') return []
  const windowMs = raw['windowDurationMins'] * 60_000
  const name = windowMs === FIVE_HOURS ? '5-hour limit' : windowMs === SEVEN_DAYS ? 'Weekly limit' : `${duration(windowMs)} limit`
  return [{ key, label: label ? `${name} · ${label}` : name, windowMs, pct: raw['usedPercent'], measuredAt: at, ...(typeof raw['resetsAt'] === 'number' ? { resetsAt: raw['resetsAt'] * 1000 } : {}) }]
}

/** Only what Codex reports. A window it does not mention is left out. */
export function limitsFromCodex(reply: Raw, at = Date.now()): UsageLimit[] {
  const main = reply['rateLimits'] as Raw | undefined
  const all = Object.entries((reply['rateLimitsByLimitId'] ?? {}) as Record<string, Raw>)
  const more = all.filter(([id]) => id !== main?.['limitId'])
  return [main, ...more.map(([, raw]) => raw)].flatMap((raw, n) => {
    const name = n === 0 ? '' : String(raw?.['limitName'] ?? raw?.['limitId'] ?? '')
    return [...windowOf(`codex:${name}:primary`, name, raw?.['primary'], at), ...windowOf(`codex:${name}:secondary`, name, raw?.['secondary'], at)]
  })
}

export const modelsFromCodex = (reply: Raw): ModelInfo[] =>
  ((reply['data'] ?? []) as Raw[]).filter((m) => !m['hidden']).map((m, n) => ({
    id: String(m['model']), name: String(m['displayName'] ?? m['model']), description: String(m['description'] ?? ''), ...(m['isDefault'] ? { isDefault: true } : {}), ...(n > 3 ? { more: true } : {}),
    efforts: ((m['supportedReasoningEfforts'] ?? []) as Raw[]).map((e) => ({ id: String(e['reasoningEffort']), ...(e['description'] ? { note: String(e['description']) } : {}) })),
    ...(m['defaultReasoningEffort'] ? { defaultEffort: String(m['defaultReasoningEffort']) } : {})
  }))

const PLANS: Record<string, string> = { free: 'Free', go: 'Go', plus: 'Plus', pro: 'Pro', team: 'Team', business: 'Business', enterprise: 'Enterprise', edu: 'Edu' }

/** Asks Codex about the login, limits and models. Starts no turn, so it costs nothing. */
export async function readCodex(): Promise<{ state: CodexState; skills: { name: string; description: string }[] }> {
  const rpc = new CodexRpc()
  try {
    const info = await rpc.start()
    const [account, limits, models, skills] = await Promise.all([
      rpc.call('account/read', { refreshToken: false }),
      rpc.call('account/rateLimits/read').catch(() => undefined),
      rpc.call('model/list', { limit: 100 }).catch(() => ({ data: [] })),
      rpc.call('skills/list', {}).catch(() => ({ data: [] }))
    ])
    const at = Date.now()
    const version = /\/(\d+\.\d+\.\d+)/.exec(String(info['userAgent'] ?? ''))?.[1]
    const signedIn = account['account'] as Raw | null
    const base: CodexState = { status: 'ok', limits: [], models: modelsFromCodex(models), ...(version ? { version } : {}) }
    const found = ((skills['data'] ?? []) as Raw[]).flatMap((d) => (d['skills'] ?? []) as Raw[]).filter((s) => s['enabled'] !== false).map((s) => ({ name: String(s['name']), description: String(s['shortDescription'] ?? s['description'] ?? '') }))
    if (!signedIn && account['requiresOpenaiAuth']) return { state: { ...base, status: 'signed-out', message: 'Codex is not signed in. Run "codex login" in a terminal and choose ChatGPT.' }, skills: found }
    const plan = signedIn?.['type'] === 'apiKey' ? 'API key, billed by use' : signedIn?.['planType'] ? (PLANS[String(signedIn['planType'])] ?? String(signedIn['planType'])) : undefined
    return { state: { ...base, ...(plan ? { plan } : {}), limits: limits ? limitsFromCodex(limits, at) : [], measuredAt: at, ...(limits ? {} : { message: 'Codex did not report how much usage is left.' }) }, skills: found }
  } finally {
    await rpc.dispose()
  }
}
