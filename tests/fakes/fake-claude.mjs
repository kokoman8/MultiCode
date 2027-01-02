// A stand-in for the Claude Code CLI: same command line, same messages, no
// network and no quota. The first word of a message says what it should do, for
// example "edit notes.txt" or "slow 5".
import { randomUUID } from 'node:crypto'
import { appendFileSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { createInterface } from 'node:readline'
import { spawnSync } from 'node:child_process'

const argv = process.argv.slice(2)
const configDir = process.env.CLAUDE_CONFIG_DIR ?? join(homedir(), '.claude')
const flag = (name) => {
  const at = argv.findIndex((a) => a === name || a.startsWith(`${name}=`))
  return at < 0 ? undefined : argv[at].includes('=') ? argv[at].slice(argv[at].indexOf('=') + 1) : argv[at + 1]
}
const VERSION = '9.9.9'

if (argv.includes('--version')) {
  console.log(`${VERSION} (Claude Code)`)
  process.exit(0)
}
if (argv[0] === 'plugin' || argv[0] === 'mcp') {
  const { manage } = await import('./fake-plugins.mjs')
  process.exit(manage(argv, configDir))
}

// ------------------------------------------------------------------ state

const cwd = process.cwd()
const slug = cwd.replace(/[^a-zA-Z0-9]/g, '-')
const projects = join(configDir, 'projects')
const resume = flag('--resume')
const fork = argv.includes('--fork-session')
const sessionId = fork || !resume ? (flag('--session-id') ?? randomUUID()) : resume
const persist = !argv.includes('--no-session-persistence')
let mode = flag('--permission-mode') ?? 'default'
let model = flag('--model') ?? 'claude-sonnet-5-6'
let effort = flag('--effort')
let allowed = (flag('--allowedTools') ?? flag('--allowed-tools') ?? '').split(',').filter(Boolean)
const rules = []
let hooks = {}
let hostServers = []
let parent = null
const history = []

const fileOf = (id) => {
  for (const dir of existsSync(projects) ? readdirSync(projects) : []) {
    const path = join(projects, dir, `${id}.jsonl`)
    if (existsSync(path)) return path
  }
  return undefined
}
const own = resume && !fork ? (fileOf(sessionId) ?? join(projects, slug, `${sessionId}.jsonl`)) : join(projects, slug, `${sessionId}.jsonl`)

const record = (line) => {
  if (!persist) return
  mkdirSync(dirname(own), { recursive: true })
  appendFileSync(own, `${JSON.stringify(line)}\n`)
}
const keep = (type, message, extra = {}) => {
  const uuid = extra.uuid ?? randomUUID()
  const line = { parentUuid: parent, isSidechain: false, type, message, uuid, timestamp: new Date().toISOString(), userType: 'external', entrypoint: 'sdk-ts', cwd, sessionId, version: VERSION, gitBranch: branch(), ...extra }
  if (!line.isSidechain) parent = uuid
  history.push(line)
  record(line)
  return uuid
}
let branchName
const branch = () => (branchName ??= (spawnSync('git', ['branch', '--show-current'], { cwd, encoding: 'utf8', windowsHide: true }).stdout ?? '').trim())

if (resume) {
  const from = fileOf(resume)
  if (!from) {
    console.error(`No conversation found with session ID: ${resume}`)
    process.exit(1)
  }
  const until = flag('--resume-session-at')
  const lines = readFileSync(from, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l))
  const cut = until ? lines.findIndex((l) => l.uuid === until) + 1 : lines.length
  for (const line of lines.slice(0, cut)) {
    if (fork) record({ ...line, sessionId, forkedFrom: { sessionId: resume, messageUuid: line.uuid } })
    if (line.type === 'user' || line.type === 'assistant') history.push(line)
    if (line.uuid && !line.isSidechain) parent = line.uuid
  }
}

const lockFile = join(configDir, 'sessions', `${process.pid}.json`)
if (persist) {
  mkdirSync(dirname(lockFile), { recursive: true })
  writeFileSync(lockFile, JSON.stringify({ pid: process.pid, sessionId, cwd, startedAt: Date.now(), entrypoint: 'sdk-ts' }))
  process.on('exit', () => rmSync(lockFile, { force: true }))
}

// ------------------------------------------------------------------ talking to the host

const send = (message) => process.stdout.write(`${JSON.stringify(message)}\n`)
const emit = (message) => send({ session_id: sessionId, uuid: randomUUID(), ...message })
const waiting = new Map()
const ask = (request) => {
  const request_id = randomUUID()
  send({ type: 'control_request', request_id, request })
  return new Promise((done, fail) => waiting.set(request_id, { done, fail }))
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

// The real CLI answers with bare names until its list of models is loaded.
const bareModels = () => existsSync(join(configDir, 'bare-models'))
const MODELS = [
  { value: 'default', resolvedModel: 'claude-sonnet-5-6', displayName: 'Default (recommended)', description: 'Sonnet 5.6 · Good for everyday work', supportsEffort: true, supportedEffortLevels: ['low', 'medium', 'high', 'xhigh', 'max'], supportsAutoMode: true },
  { value: 'opus', resolvedModel: 'claude-opus-5-6', displayName: 'Opus 5.6', description: 'Most capable for hard problems', supportsEffort: true, supportedEffortLevels: ['low', 'medium', 'high', 'xhigh', 'max'], supportsAutoMode: true, supportsFastMode: true },
  { value: 'claude-sonnet-5-6', resolvedModel: 'claude-sonnet-5-6', displayName: 'Sonnet 5.6', description: 'Good for everyday work', supportsEffort: true, supportedEffortLevels: ['low', 'medium', 'high', 'max'], supportsAutoMode: true },
  { value: 'haiku', resolvedModel: 'claude-haiku-5-5', displayName: 'Haiku 5.5', description: 'Fastest for quick answers', supportsEffort: false },
  { value: 'claude-opus-5-5', resolvedModel: 'claude-opus-5-5', displayName: 'Opus 5.5', description: 'Earlier model', supportsEffort: true, supportedEffortLevels: ['low', 'medium', 'high'], overflow: true }
]
const COMMANDS = [
  ['compact', 'Clear the conversation but keep a summary', '[instructions]'], ['context', 'Show what fills the context window', ''], ['usage', 'Show plan usage', ''], ['code-review', 'Review the current changes', '[effort] [target]'],
  ['init', 'Write a CLAUDE.md for this project', ''], ['review', 'Review a pull request', ''], ['security-review', 'Look for security problems in the changes', '']
].map(([name, description, argumentHint]) => ({ name, description, argumentHint, builtin: true }))
const SKILLS = [{ name: 'release-notes', description: 'Writes release notes from the commits (project)', argumentHint: '[since]' }, { name: 'tidy:format', description: 'Formats changed files (tidy)', argumentHint: '' }]

const init = () => ({
  commands: [...COMMANDS, ...SKILLS], agents: [{ name: 'Explore', description: 'Fast read-only search', model: 'haiku' }, { name: 'reviewer', description: 'Reviews changes in this project' }],
  output_style: 'default', available_output_styles: ['default', 'Explanatory', 'Learning'], models: bareModels() ? MODELS.filter((m) => !m.overflow).map((m) => ({ ...m, displayName: m.displayName.replace(/ [\d.]+$/, '') })) : MODELS, account: { email: login(), subscriptionType: 'pro' }, claude_code_version: VERSION, pid: process.pid
})
const login = () => {
  try {
    return JSON.parse(readFileSync(join(configDir, 'fake-login.json'), 'utf8')).email
  } catch {
    return 'first@example.com'
  }
}
const mcpServers = [
  { name: 'docs', status: 'connected', scope: 'project', tools: [{ name: 'search', description: 'Searches the docs' }, { name: 'read', description: 'Reads a page' }] },
  { name: 'tracker', status: 'needs-auth', scope: 'user' },
  { name: 'broken', status: 'failed', scope: 'local', error: 'Connection refused' }
]

async function control(id, request) {
  const reply = (response = {}) => send({ type: 'control_response', response: { subtype: 'success', request_id: id, response } })
  switch (request.subtype) {
    case 'initialize':
      if (existsSync(join(configDir, 'slow-list'))) await sleep(2500)
      hooks = request.hooks ?? {}
      hostServers = request.sdkMcpServers ?? []
      reply(init())
      for (const name of hostServers) void connect(name)
      break
    case 'interrupt':
      reply()
      interrupt?.()
      break
    case 'set_permission_mode':
      mode = request.mode
      reply({ mode })
      emit({ type: 'system', subtype: 'status', status: null, permissionMode: mode })
      break
    case 'set_model':
      model = request.model ?? 'claude-sonnet-5-6'
      reply()
      break
    case 'apply_flag_settings':
      if ('effortLevel' in (request.settings ?? {})) effort = request.settings.effortLevel
      reply()
      break
    case 'mcp_status':
      reply({ mcpServers: [...mcpServers, ...hostServers.map((name) => ({ name, status: 'connected' }))] })
      break
    case 'mcp_reconnect':
      mcpServers.find((s) => s.name === request.serverName).status = 'connected'
      reply()
      break
    case 'mcp_toggle':
      mcpServers.find((s) => s.name === request.serverName).status = request.enabled ? 'connected' : 'disabled'
      reply()
      break
    case 'get_context_usage': {
      const messages = 2_000 + history.length * 700
      const used = 21_300 + messages
      reply({
        categories: [
          { id: 'system_prompt', name: 'System prompt', tokens: 4_100, color: 'x', kind: 'used' }, { id: 'system_tools', name: 'System tools', tokens: 12_400, color: 'x', kind: 'used' }, { id: 'mcp_tools', name: 'MCP tools', tokens: 3_300, color: 'x', kind: 'used' },
          { id: 'memory_files', name: 'Memory files', tokens: 1_500, color: 'x', kind: 'used' }, { id: 'messages', name: 'Messages', tokens: messages, color: 'x', kind: 'used' }, { id: 'autocompact_buffer', name: 'Autocompact buffer', tokens: 33_000, color: 'x', kind: 'buffer' },
          { id: 'free_space', name: 'Free space', tokens: 200_000 - used - 33_000, color: 'x', kind: 'free' }
        ],
        totalTokens: used, maxTokens: 200_000, rawMaxTokens: 200_000, percentage: Math.round(used / 2000), gridRows: [], model, isAutoCompactEnabled: true, autoCompactThreshold: 167_000,
        memoryFiles: [{ path: join(cwd, 'CLAUDE.md'), type: 'Project', tokens: 900 }, { path: join(configDir, 'CLAUDE.md'), type: 'User', tokens: 600 }],
        mcpTools: [{ name: 'search', serverName: 'docs', tokens: 1_800, isLoaded: true }, { name: 'read', serverName: 'docs', tokens: 1_500, isLoaded: true }], agents: [], skills: { totalSkills: 2, includedSkills: 2, tokens: 200, skillFrontmatter: [] }
      })
      break
    }
    case 'rewind_files':
      reply({ canRewind: true, filesChanged: checkpoints.map((c) => c.path), insertions: 1, deletions: checkpoints.length })
      if (!request.dry_run) for (const c of checkpoints.splice(0).reverse()) c.before === null ? rmSync(c.path, { force: true }) : writeFileSync(c.path, c.before)
      break
    case 'stop_task':
      reply()
      tasks.get(request.task_id)?.('stopped')
      break
    default:
      reply()
  }
}

// ------------------------------------------------------------------ tools the host offers

let rpc = 0
const hostRpc = async (server, method, params) => {
  const id = ++rpc
  const answer = await ask({ subtype: 'mcp_message', server_name: server, message: { jsonrpc: '2.0', id, method, params } })
  const message = answer?.mcp_response ?? answer
  if (message?.error) throw new Error(message.error.message)
  return message?.result
}
const hostTools = new Map()
const connected = new Map()
const connect = (name) => {
  if (!connected.has(name)) {
    connected.set(name, (async () => {
      await hostRpc(name, 'initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'claude-code', version: VERSION } })
      await ask({ subtype: 'mcp_message', server_name: name, message: { jsonrpc: '2.0', method: 'notifications/initialized' } }).catch(() => {})
      const { tools } = await hostRpc(name, 'tools/list', {})
      for (const tool of tools) hostTools.set(`mcp__${name}__${tool.name}`, { server: name, ...tool })
    })())
  }
  return connected.get(name)
}

// ------------------------------------------------------------------ one turn

let interrupt
class Stopped extends Error {}
const messageId = () => `msg_${randomUUID().replaceAll('-', '').slice(0, 20)}`
const usage = { input_tokens: 10, output_tokens: 40, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 }

class Turn {
  stopped = false
  lane = null

  check() {
    if (this.stopped) throw new Stopped()
  }

  async pause(ms) {
    const until = Date.now() + ms
    while (Date.now() < until) {
      this.check()
      await sleep(Math.min(20, until - Date.now()))
    }
    this.check()
  }

  event(event) {
    send({ type: 'stream_event', event, parent_tool_use_id: this.lane, session_id: sessionId, uuid: randomUUID() })
  }

  async block(block, deltas) {
    const id = messageId()
    this.event({ type: 'message_start', message: { id, role: 'assistant', model: this.lane ? 'claude-haiku-4-5' : model, content: [], usage } })
    const empty = block.type === 'text' ? { type: 'text', text: '' } : block.type === 'thinking' ? { type: 'thinking', thinking: '' } : { ...block, input: {} }
    this.event({ type: 'content_block_start', index: 0, content_block: empty })
    for (const delta of deltas) {
      this.event({ type: 'content_block_delta', index: 0, delta })
      await this.pause(Number(process.env.FAKE_DELAY ?? 4))
    }
    const message = { id, type: 'message', role: 'assistant', model: this.lane ? 'claude-haiku-4-5' : model, content: [block], stop_reason: null, usage }
    const uuid = keep('assistant', message, this.lane ? { isSidechain: true, parentUuid: null } : {})
    emit({ type: 'assistant', message, parent_tool_use_id: this.lane, uuid })
    this.event({ type: 'content_block_stop', index: 0 })
    this.event({ type: 'message_delta', delta: { stop_reason: block.type === 'tool_use' ? 'tool_use' : 'end_turn' }, usage: { output_tokens: 20 } })
    this.event({ type: 'message_stop' })
    return uuid
  }

  async say(text) {
    const pieces = text.match(/[\s\S]{1,18}/g) ?? []
    await this.block({ type: 'text', text }, pieces.map((p) => ({ type: 'text_delta', text: p })))
  }

  async think(text) {
    await this.block({ type: 'thinking', thinking: text, signature: 'x' }, (text.match(/[\s\S]{1,24}/g) ?? []).map((p) => ({ type: 'thinking_delta', thinking: p })))
  }

  /** Calls a tool the way the CLI does: hooks, rules, then a question to the host. */
  async tool(name, input, run, options = {}) {
    const id = `toolu_${randomUUID().replaceAll('-', '').slice(0, 20)}`
    const json = JSON.stringify(input)
    await this.block({ type: 'tool_use', id, name, input }, (json.match(/[\s\S]{1,40}/g) ?? []).map((p) => ({ type: 'input_json_delta', partial_json: p })))
    let use = input
    let content
    let structured
    let error = false
    const verdict = await this.permission(name, input, id, options)
    if (verdict.behavior === 'deny') {
      error = true
      content = verdict.message
      if (verdict.interrupt) {
        this.result(id, content, true)
        throw new Stopped()
      }
    } else {
      if (verdict.updatedInput && Object.keys(verdict.updatedInput).length) use = verdict.updatedInput
      try {
        const out = await run(use, id)
        this.check()
        content = out.content
        structured = out.structured
        error = out.error === true
      } catch (e) {
        if (e instanceof Stopped) {
          this.result(id, 'The user stopped this.', true)
          throw e
        }
        content = e.message
        error = true
      }
    }
    this.result(id, content, error, structured)
    return { id, input: use, denied: verdict.behavior === 'deny', message: verdict.message, content, error }
  }

  result(id, content, error, structured) {
    const message = { role: 'user', content: [{ type: 'tool_result', tool_use_id: id, content, ...(error ? { is_error: true } : {}) }] }
    const uuid = keep('user', message, { ...(structured !== undefined ? { toolUseResult: structured } : {}), ...(this.lane ? { isSidechain: true, parentUuid: null } : {}) })
    emit({ type: 'user', message, parent_tool_use_id: this.lane, uuid, ...(structured !== undefined ? { tool_use_result: structured } : {}) })
  }

  async permission(name, input, id, { suggestions, always, reason } = {}) {
    for (const matcher of hooks.PreToolUse ?? []) {
      if (matcher.matcher && !new RegExp(`^(?:${matcher.matcher})$`).test(name)) continue
      for (const callback_id of matcher.hookCallbackIds ?? []) {
        const answer = await ask({ subtype: 'hook_callback', callback_id, input: { hook_event_name: 'PreToolUse', tool_name: name, tool_input: input, session_id: sessionId, cwd, transcript_path: own, permission_mode: mode }, tool_use_id: id })
        if (answer?.hookSpecificOutput?.permissionDecision === 'allow') return { behavior: 'allow' }
      }
    }
    if (!always) {
      if (allowed.includes(name) || rules.some((r) => r.toolName === name && (!r.ruleContent || String(input.command ?? '').startsWith(r.ruleContent.replace(/:?\*$/, ''))))) return { behavior: 'allow' }
      if (mode === 'bypassPermissions' || mode === 'auto' || (mode === 'acceptEdits' && /^(Edit|Write)$/.test(name))) return { behavior: 'allow' }
      if (mode === 'dontAsk') return { behavior: 'deny', message: 'This chat never asks for permission, so this was denied.' }
    }
    const answer = await ask({ subtype: 'can_use_tool', tool_name: name, input, tool_use_id: id, ...(suggestions ? { permission_suggestions: suggestions } : {}), ...(reason ? { decision_reason: reason } : {}) })
    for (const update of answer?.updatedPermissions ?? []) {
      if (update.type === 'addRules') rules.push(...update.rules)
      if (update.type === 'setMode') {
        mode = update.mode
        emit({ type: 'system', subtype: 'status', status: null, permissionMode: mode })
      }
    }
    return answer
  }

  async host(name, input) {
    await connect('switchboard')
    const full = `mcp__switchboard__${name}`
    if (!hostTools.has(full)) throw new Error(`No tool ${full}`)
    return this.tool(full, input, async (use, id) => {
      const out = await hostRpc('switchboard', 'tools/call', { name, arguments: use, _meta: { 'claudecode/toolUseId': id } })
      return { content: out.content.map((c) => (c.type === 'image' ? { type: 'image', source: { type: 'base64', media_type: c.mimeType, data: c.data } } : c)), error: out.isError }
    }, { suggestions: [{ type: 'addRules', rules: [{ toolName: full }], behavior: 'allow', destination: 'localSettings' }] })
  }
}

const patchOf = (before, after) => {
  const a = before.split('\n')
  const b = after.split('\n')
  let start = 0
  while (start < a.length && start < b.length && a[start] === b[start]) start++
  let end = 0
  while (end < a.length - start && end < b.length - start && a[a.length - 1 - end] === b[b.length - 1 - end]) end++
  const from = Math.max(0, start - 3)
  const lead = a.slice(from, start)
  const tail = a.slice(a.length - end, a.length - end + 3)
  const gone = a.slice(start, a.length - end)
  const fresh = b.slice(start, b.length - end)
  return [{ oldStart: from + 1, oldLines: lead.length + gone.length + tail.length, newStart: from + 1, newLines: lead.length + fresh.length + tail.length, lines: [...lead.map((l) => ` ${l}`), ...gone.map((l) => `-${l}`), ...fresh.map((l) => `+${l}`), ...tail.map((l) => ` ${l}`)] }]
}

const checkpoints = []
const tasks = new Map()
const PNG = 'iVBORw0KGgoAAAANSUhEUgAAAKAAAABkCAIAAACO1KzYAAABf0lEQVR42u3dwW3CQBRFUTNyMRTBioIoh3Kog3KyyNosEJh5z+dukyDFR3+cEPnndLnfFvU2XALAAizAAizAAizAgAVYgAVYgAVYgAELsAALsAALsAALcH/rEb7Jx/m59aHr8wy4DXXr0yqx12O6vv7aJukV7dZLdTAPunu+pgmei6FglAfd7lEedLuNB91u40G323jQ7Tb2XvTijw3GN3iIB91uY0e0I9rQJA+xCTbBAnzM8zDilDbBJliABbjzVjf/bdgEm2ABFmABFmABFmDAUzXzgwXzP/Rggk2wAAtw4a0u4qlDE2yCBfiA52HKU+Em2AQbmuTtWmETPMOVzVrZ4Yh2RBvi5NWHkRP8q6ucuE8p9Yje/1qHbssKvgfvecVzd6Fl/5C1z3WP3nQXv8rw/+p/6QmDgn2kJb8mfUOiY9tszzrhD46yfdEBo/yGtI3vqYe2/9lQXr2i96IXwAIswAIswAIswAIMWIAFWIAFWIAFGLAAC7AAC7AA63V/NbVsXhNnXDIAAAAASUVORK5CYII='

const edit = (turn, file, change) => {
  const path = resolve(cwd, file)
  const before = existsSync(path) ? readFileSync(path, 'utf8') : null
  const suggestions = [{ type: 'setMode', mode: 'acceptEdits', destination: 'session' }]
  if (before === null) {
    const content = change ?? `# ${file}\n\nWritten by the stand-in.\n`
    return turn.tool('Write', { file_path: path, content }, async () => {
      checkpoints.push({ path, before })
      mkdirSync(dirname(path), { recursive: true })
      writeFileSync(path, content)
      return { content: `File created successfully at: ${path}`, structured: { type: 'create', filePath: path, content, structuredPatch: [{ oldStart: 0, oldLines: 0, newStart: 1, newLines: content.split('\n').length - 1, lines: content.trimEnd().split('\n').map((l) => `+${l}`) }], originalFile: null } }
    }, { suggestions })
  }
  const lines = before.split('\n')
  const at = Math.max(0, lines.findIndex((l) => l.trim()))
  const after = [...lines.slice(0, at), `${lines[at]} (changed)`, ...(change ? [change] : []), ...lines.slice(at + 1)].join('\n')
  return turn.tool('Edit', { file_path: path, old_string: lines[at], new_string: [`${lines[at]} (changed)`, ...(change ? [change] : [])].join('\n') }, async () => {
    checkpoints.push({ path, before })
    writeFileSync(path, after)
    return { content: `The file ${path} has been updated.`, structured: { filePath: path, structuredPatch: patchOf(before, after), userModified: false, replaceAll: false } }
  }, { suggestions })
}

const shell = (turn, command, description, out) =>
  turn.tool('Bash', { command, description }, async () => {
    if (out !== undefined) return { content: out, structured: { stdout: out, stderr: '', interrupted: false } }
    const r = spawnSync(command, { cwd, shell: true, encoding: 'utf8', windowsHide: true })
    const text = `${r.stdout ?? ''}${r.stderr ?? ''}`.trimEnd()
    return { content: r.status ? `Exit code ${r.status}\n${text}` : text, structured: { stdout: r.stdout, stderr: r.stderr, interrupted: false }, error: r.status !== 0 }
  }, { suggestions: [{ type: 'addRules', rules: [{ toolName: 'Bash', ruleContent: `${command.split(' ')[0]}:*` }], behavior: 'allow', destination: 'localSettings' }] })

const words = (text) => text.replace(/\[Image[^\]]*\]/g, '').trim()

/** What each first word does. */
const ACTS = {
  async say(turn, rest) {
    await turn.say(rest)
  },
  async think(turn, rest) {
    await turn.think(`I consider the request first. ${rest}. Then I check what is there and choose the simplest way.`)
    await turn.say('Thought about it.')
  },
  async markdown(turn) {
    await turn.say(readFileSync(join(import.meta.dirname, 'sample.md'), 'utf8'))
  },
  async edit(turn, rest) {
    const [file, ...more] = rest.split(' ')
    const done = await edit(turn, file, more.join(' ') || undefined)
    await turn.say(done.denied ? `Understood, I left ${file} alone. ${done.message}` : `I changed [${file}](${file}).`)
  },
  async run(turn, rest) {
    const done = await shell(turn, rest, 'Runs a command')
    await turn.say(done.denied ? `I did not run it. ${done.message}` : `Done. The output was:\n\n\`\`\`\n${String(done.content).slice(0, 500)}\n\`\`\``)
  },
  async work(turn) {
    const file = existsSync(join(cwd, 'README.md')) ? 'README.md' : 'CLAUDE.md'
    await turn.think('First I look around.')
    await turn.say('I look at the project first.')
    allowed = [...allowed, 'Read', 'Grep', 'Glob', 'WebSearch', 'TodoWrite']
    await turn.tool('Glob', { pattern: '**/*.md' }, async () => ({ content: file, structured: { filenames: [file], numFiles: 1, durationMs: 12 } }))
    await turn.tool('Read', { file_path: join(cwd, file) }, async () => ({ content: '1\t# Example', structured: { type: 'text', file: { filePath: join(cwd, file), content: '# Example', numLines: 1, startLine: 1, totalLines: 1 } } }))
    await turn.tool('Grep', { pattern: 'TODO', output_mode: 'content' }, async () => ({ content: 'src/app.ts:3: // TODO', structured: { mode: 'content', numFiles: 1, numLines: 1, content: 'src/app.ts:3: // TODO' } }))
    await turn.tool('WebSearch', { query: 'example documentation' }, async () => ({ content: 'Results', structured: { query: 'example documentation', results: [{ content: [{ title: 'Example Domain', url: 'https://example.com/' }, { title: 'MDN', url: 'https://developer.mozilla.org/' }] }] } }))
    await turn.say(`This project has one text file, [${file}](${file}:1), and one open TODO.`)
  },
  async todo(turn) {
    allowed = [...allowed, 'TodoWrite']
    const list = ['Read the code', 'Change the function', 'Run the tests']
    for (let done = 0; done <= list.length; done++) {
      await turn.tool('TodoWrite', { todos: list.map((content, n) => ({ content, activeForm: content.replace(/^\w+/, (w) => `${w.replace(/e$/, '')}ing`), status: n < done ? 'completed' : n === done ? 'in_progress' : 'pending' })) }, async () => ({ content: 'Todos have been modified successfully.', structured: { oldTodos: [], newTodos: [] } }))
      await turn.pause(Number(process.env.FAKE_STEP ?? 250))
    }
    await turn.say('All three steps are done.')
  },
  async question(turn) {
    const questions = [
      { question: 'Which colour should the button have?', header: 'Colour', multiSelect: false, options: [{ label: 'Blue (Recommended)', description: 'Fits the other buttons' }, { label: 'Green', description: 'Stands out more' }] },
      { question: 'Which pages need it?', header: 'Pages', multiSelect: true, options: [{ label: 'Home', description: 'The start page' }, { label: 'Settings', description: 'The settings page' }, { label: 'About', description: 'The about page' }] }
    ]
    const done = await turn.tool('AskUserQuestion', { questions }, async (use) => ({ content: `Your questions have been answered: ${Object.entries(use.answers ?? {}).map(([q, a]) => `"${q}"="${a}"`).join(', ')}`, structured: { questions, answers: use.answers, annotations: use.annotations } }), { always: true })
    await turn.say(done.denied ? 'Then I decide by myself.' : `You chose: ${Object.values(done.input.answers ?? {}).join(' and ')}.`)
  },
  async plan(turn, rest) {
    const plan = `# Add a greeting\n\n1. Create \`greeting.txt\` with one line\n2. Mention it in the README\n3. Check that both files are there\n\n${rest}`
    const done = await turn.tool('ExitPlanMode', { plan }, async () => ({ content: 'User has approved your plan. You can now start coding.', structured: { plan, isAgent: false } }), { always: true })
    if (done.denied) return turn.say(`I will change the plan. ${done.message}`)
    await edit(turn, 'greeting.txt', 'Hello!\n')
    await turn.say(`The plan is approved and mode is ${mode}. I created greeting.txt.`)
  },
  async agent(turn) {
    allowed = [...allowed, 'Agent', 'Grep', 'Read']
    await turn.tool('Agent', { description: 'Find the config files', prompt: 'List all config files.', subagent_type: 'Explore' }, async (_use, id) => {
      const task_id = `a${randomUUID().slice(0, 8)}`
      emit({ type: 'system', subtype: 'task_started', task_id, tool_use_id: id, description: 'Find the config files', subagent_type: 'Explore', task_type: 'local_agent' })
      const sub = new Turn()
      sub.lane = id
      sub.check = () => turn.check()
      await sub.say('I search for config files.')
      await sub.tool('Grep', { pattern: 'config' }, async () => ({ content: 'package.json', structured: { mode: 'files_with_matches', numFiles: 1, filenames: ['package.json'] } }))
      emit({ type: 'system', subtype: 'task_progress', task_id, tool_use_id: id, description: 'Find the config files', usage: { total_tokens: 4200, tool_uses: 1, duration_ms: 900 }, last_tool_name: 'Grep', summary: 'Searching for config files' })
      await sub.pause(Number(process.env.FAKE_STEP ?? 250))
      await sub.say('There is one config file: package.json.')
      emit({ type: 'system', subtype: 'task_notification', task_id, tool_use_id: id, status: 'completed', output_file: '', summary: 'Found one config file', usage: { total_tokens: 5100, tool_uses: 1, duration_ms: 1400 } })
      return { content: [{ type: 'text', text: 'There is one config file: package.json.' }], structured: { status: 'completed', agentId: task_id, agentType: 'Explore', content: [{ type: 'text', text: 'There is one config file: package.json.' }], totalDurationMs: 1400, totalTokens: 5100, totalToolUseCount: 1 } }
    })
    await turn.say('The subagent found `package.json`.')
  },
  async background(turn, rest) {
    allowed = [...allowed, 'Bash']
    const task_id = `b${randomUUID().slice(0, 8)}`
    let used
    await turn.tool('Bash', { command: 'npm run watch', description: 'Watch the build', run_in_background: true }, async (_use, id) => {
      used = id
      emit({ type: 'system', subtype: 'task_started', task_id, tool_use_id: id, description: 'Watch the build', task_type: 'local_bash' })
      return { content: `Command running in background with ID: ${task_id}`, structured: { stdout: '', stderr: '', interrupted: false, backgroundTaskId: task_id } }
    })
    const end = (status) => {
      clearTimeout(timer)
      if (!tasks.delete(task_id)) return
      emit({ type: 'system', subtype: 'task_notification', task_id, tool_use_id: used, status, output_file: '', summary: `Watch the build ${status}`, task_type: 'local_bash' })
    }
    const timer = setTimeout(async () => {
      end('completed')
      if (rest === 'resume') {
        await new Promise(resolve => setTimeout(resolve, 300))
        await new Turn().say('Checked the final output.')
        emit({ type: 'result', subtype: 'success', is_error: false, result: 'Checked the final output.', duration_ms: 400, duration_api_ms: 1, num_turns: 1, total_cost_usd: 0, usage, modelUsage: {}, permission_denials: [] })
      }
    }, Number(process.env.FAKE_BACKGROUND ?? 20_000))
    tasks.set(task_id, end)
    await turn.say('The build is being watched in the background.')
  },
  async tool(turn, rest) {
    const at = rest.indexOf(' ')
    const done = await turn.host(at < 0 ? rest : rest.slice(0, at), at < 0 ? {} : JSON.parse(rest.slice(at)))
    const text = Array.isArray(done.content) ? done.content.map((c) => c.text ?? '[image]').join('\n') : String(done.content)
    await turn.say(`${done.error ? 'It failed' : 'It answered'}:\n\n\`\`\`text\n${text.slice(0, 6000)}\n\`\`\``)
  },
  async image(turn) {
    allowed = [...allowed, 'Read']
    await turn.tool('Read', { file_path: join(cwd, 'picture.png') }, async () => ({ content: [{ type: 'image', source: { type: 'base64', media_type: 'image/png', data: PNG } }], structured: { type: 'image' } }))
    await turn.say('This is the picture.')
  },
  async slow(turn, rest) {
    const until = Date.now() + Number(rest || 3) * 1000
    await turn.think('This takes a while.')
    for (let n = 1; Date.now() < until; n++) {
      await shellQuiet(turn, `step ${n}`)
      await turn.pause(300)
      if (queue.length && queue.some((q) => q.now === undefined)) {
        const [next] = queue.splice(0, 1)
        const uuid = keep('user', next.message, { uuid: next.uuid })
        emit({ type: 'user', message: next.message, uuid, isReplay: true, parent_tool_use_id: null })
        read.push(next.uuid)
        await turn.say(`I read your new message: ${textOf(next.message)}`)
        return
      }
    }
    await turn.say('The slow work is done.')
  },
  /** One long step, during which new messages have to wait. */
  async steady(turn, rest) {
    await turn.say('One long step.')
    const until = Date.now() + Number(rest || 5) * 1000
    while (Date.now() < until) await turn.pause(100)
    await turn.say('The long step is done.')
  },
  async limit(turn) {
    const text = "You've hit your limit · resets 3pm"
    const uuid = keep('assistant', { id: messageId(), role: 'assistant', model: '<synthetic>', content: [{ type: 'text', text }] }, { isApiErrorMessage: true })
    emit({ type: 'assistant', message: { id: messageId(), role: 'assistant', model: '<synthetic>', content: [{ type: 'text', text }], usage }, parent_tool_use_id: null, uuid, error: 'rate_limit' })
    turn.failure = text
  },
  async retry(turn) {
    emit({ type: 'system', subtype: 'api_retry', attempt: 2, max_retries: 10, retry_delay_ms: 3000, error_status: 529, error: 'overloaded' })
    await turn.pause(1500)
    await turn.say('It worked in the end.')
  },
  async expired(turn) {
    turn.failure = 'Failed to authenticate. OAuth token has expired. Please run /login'
  },
  async crash() {
    console.error('Something broke in the stand-in')
    process.exit(3)
  },
  async account(turn) {
    await turn.say(`I am working on the account ${login()}.`)
  },
  async env(turn, rest) {
    await turn.say(rest.split(/[ ,]+/).map((n) => `${n}=${process.env[n] ?? '(not set)'}`).join('\n'))
  },
  async recall(turn) {
    const said = history.filter((l) => l.type === 'user' && !l.isSidechain && textOf(l.message)).map((l) => textOf(l.message))
    await turn.say(`You wrote before: ${said.slice(0, -1).join(' | ') || 'nothing'}`)
  },
  async next(turn) {
    await turn.host('suggest_next', { recap: 'The greeting is in place. Nothing is committed yet.', question: 'What should happen next?', actions: [{ label: 'Commit it', prompt: 'say committed' }, { label: 'Show the diff', prompt: 'say diff' }] })
    await turn.say('Everything you asked for is done.')
  },
  async suggest(turn) {
    await turn.say('Ready.')
    turn.suggestion = 'say thank you'
  },
  async settings(turn) {
    await turn.say(`model=${model} effort=${effort ?? 'default'} mode=${mode}`)
  },
  async review(turn) {
    allowed = [...allowed, 'ReportFindings']
    await turn.tool('ReportFindings', {
      level: 'medium',
      findings: [
        { file: 'src/app.ts', line: 3, summary: 'The total is added twice', failure_scenario: 'With two items the sum is too high', severity: 'important', verdict: 'CONFIRMED', category: 'correctness', short_summary: 'Total added twice' },
        { file: 'src/app.ts', line: 7, summary: 'The name is never checked', failure_scenario: 'An empty name is saved', severity: 'nit', verdict: 'PLAUSIBLE', category: 'correctness', short_summary: 'Name not checked' }
      ]
    }, async () => ({ content: 'Findings reported.' }))
    await turn.say('The review found two things.')
  }
}
const shellQuiet = (turn, text) => {
  allowed = [...allowed, 'Bash']
  return shell(turn, `echo ${text}`, `Doing ${text}`, text)
}

const textOf = (message) => (typeof message?.content === 'string' ? message.content : Array.isArray(message?.content) ? message.content.filter((b) => b.type === 'text').map((b) => b.text).join('\n') : '')

// Running totals, as the real CLI reports them after every turn.
const modelUsage = {}
const spend = () => {
  const m = (modelUsage[model] ??= { inputTokens: 0, outputTokens: 0, cacheReadInputTokens: 0, cacheCreationInputTokens: 0, webSearchRequests: 0, costUSD: 0 })
  m.inputTokens += 1000
  m.cacheReadInputTokens += 90_000
  m.cacheCreationInputTokens += 9000
  m.outputTokens += 500
  m.costUSD += 0.25
  return m.costUSD
}

const queue = []
let read = []
let busy = false

async function work() {
  if (busy) return
  busy = true
  while (queue.length) {
    const input = queue.shift()
    const text = words(textOf(input.message))
    const turn = new Turn()
    read = [input.uuid]
    interrupt = () => (turn.stopped = true)
    const started = Date.now()
    emit({ type: 'system', subtype: 'init', cwd, model, permissionMode: mode, tools: ['Bash', 'Edit', 'Read', 'Write'], mcp_servers: mcpServers.map(({ name, status }) => ({ name, status })), slash_commands: COMMANDS.map((c) => c.name), agents: ['Explore'], skills: [], claude_code_version: VERSION, apiKeySource: 'none', output_style: 'default' })
    keep('user', input.message, { uuid: input.uuid })
    try {
      if (/^\/compact/.test(text)) {
        emit({ type: 'system', subtype: 'status', status: 'compacting' })
        await turn.pause(400)
        const summary = `This chat was about: ${history.filter((l) => l.type === 'user' && textOf(l.message)).slice(0, 5).map((l) => textOf(l.message).slice(0, 60)).join('; ')}`
        record({ parentUuid: null, logicalParentUuid: parent, isSidechain: false, type: 'system', subtype: 'compact_boundary', content: 'Conversation compacted', uuid: randomUUID(), timestamp: new Date().toISOString(), sessionId, compactMetadata: { trigger: 'manual', preTokens: 90_000 } })
        emit({ type: 'system', subtype: 'status', status: null, compact_result: 'success' })
        emit({ type: 'system', subtype: 'compact_boundary', compact_metadata: { trigger: 'manual', pre_tokens: 90_000 } })
        keep('user', { role: 'user', content: summary }, { isCompactSummary: true, isVisibleInTranscriptOnly: true })
        emit({ type: 'user', message: { role: 'user', content: summary }, isSynthetic: true, isCompactSummary: true, parent_tool_use_id: null })
      } else {
        const review = /^\/code-review/.test(text)
        const [, act, rest] = /^(\w+)\s*([\s\S]*)$/.exec(text) ?? []
        if (review) await ACTS.review(turn)
        else if (act && ACTS[act.toLowerCase()]) await ACTS[act.toLowerCase()](turn, rest)
        else await turn.say(text ? `You said: ${text}` : 'I got your message.')
      }
    } catch (error) {
      if (!(error instanceof Stopped)) throw error
      keep('user', { role: 'user', content: [{ type: 'text', text: '[Request interrupted by user]' }] })
      emit({ type: 'result', subtype: 'error_during_execution', is_error: true, terminal_reason: 'aborted_streaming', duration_ms: Date.now() - started, duration_api_ms: 1, num_turns: 1, total_cost_usd: 0, usage, modelUsage: {}, permission_denials: [], errors: [], user_message_uuids: read, queued_turn_count: queue.length })
      continue
    }
    emit({ type: 'rate_limit_event', rate_limit_info: { status: 'allowed', unifiedWindows: JSON.parse(process.env.FAKE_WINDOWS ?? '{}') } })
    emit({
      type: 'result', subtype: 'success', is_error: Boolean(turn.failure), result: turn.failure ?? '', duration_ms: Date.now() - started, duration_api_ms: 1, num_turns: 1, stop_reason: 'end_turn', total_cost_usd: spend(), usage, modelUsage, permission_denials: [],
      user_message_uuids: read, queued_turn_count: queue.length
    })
    if (turn.suggestion) emit({ type: 'prompt_suggestion', suggestion: turn.suggestion })
  }
  interrupt = undefined
  busy = false
}

createInterface({ input: process.stdin }).on('line', (line) => {
  if (!line.trim()) return
  const message = JSON.parse(line)
  if (message.type === 'control_request') void control(message.request_id, message.request)
  else if (message.type === 'control_response') {
    const { request_id, subtype, response, error } = message.response
    const open = waiting.get(request_id)
    waiting.delete(request_id)
    if (subtype === 'error') open?.fail(new Error(error))
    else open?.done(response)
  } else if (message.type === 'user') {
    queue.push(message)
    void work()
  }
}).on('close', () => process.exit(0))
