// A stand-in for `codex app-server`: one JSON message per line, no network.
// The first word of a message says what it should do, as in fake-claude.mjs.
import { randomUUID } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { createInterface } from 'node:readline'

const home = process.env.CLAUDE_CONFIG_DIR
const stateFile = join(home, 'fake-codex.json')
const state = () => (existsSync(stateFile) ? JSON.parse(readFileSync(stateFile, 'utf8')) : {})
const threadsFile = join(home, 'fake-codex-threads.json')
const threads = existsSync(threadsFile) ? JSON.parse(readFileSync(threadsFile, 'utf8')) : {}
const saveThreads = () => {
  mkdirSync(dirname(threadsFile), { recursive: true })
  writeFileSync(threadsFile, JSON.stringify(threads))
}

if (process.argv[2] === '--version') {
  console.log('codex-cli 9.9.9')
  process.exit(0)
}

const send = (message) => process.stdout.write(`${JSON.stringify(message)}\n`)
const notify = (method, params) => send({ method, params })
const waiting = new Map()
let next = 0
const ask = (method, params) => {
  const id = ++next
  send({ id, method, params })
  return new Promise((done, fail) => waiting.set(id, { done, fail }))
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

let thread
let cwd = process.cwd()
let turns = 0
let turn
let settings = {}
const forSession = new Set()

const models = [
  { id: 'gpt-6.3-astra', model: 'gpt-6.3-astra', displayName: 'GPT-6.3 Astra', description: 'Best for hard coding work', hidden: false, isDefault: true, defaultReasoningEffort: 'medium', supportedReasoningEfforts: ['low', 'medium', 'high', 'xhigh'].map((reasoningEffort) => ({ reasoningEffort, description: '' })) },
  { id: 'gpt-6-luna', model: 'gpt-6-luna', displayName: 'GPT-6 Luna', description: 'Fast and cheap', hidden: false, isDefault: false, defaultReasoningEffort: 'low', supportedReasoningEfforts: ['low', 'medium'].map((reasoningEffort) => ({ reasoningEffort, description: '' })) }
]
const limits = () => {
  const s = state()
  const now = Date.now() / 1000
  return s.limits === null ? undefined : { limitId: 'codex', primary: { usedPercent: 12, windowDurationMins: 300, resetsAt: Math.round(now + 9000), ...s.primary }, secondary: { usedPercent: 40, windowDurationMins: 10080, resetsAt: Math.round(now + 250_000), ...s.secondary }, planType: 'plus' }
}

class Stopped extends Error {}

class Turn {
  id = `turn_${randomUUID().slice(0, 8)}`
  stopped = false
  steered = []

  async pause(ms) {
    const until = Date.now() + ms
    while (Date.now() < until) {
      if (this.stopped) throw new Stopped()
      await sleep(Math.min(20, until - Date.now()))
    }
    if (this.stopped) throw new Stopped()
  }
  item(kind, item) {
    notify(`item/${kind}`, { threadId: thread, turnId: this.id, item, ...(kind === 'started' ? { startedAtMs: Date.now() } : { completedAtMs: Date.now() }) })
  }
  async stream(type, text, method) {
    const id = `item_${randomUUID().slice(0, 8)}`
    const empty = type === 'agentMessage' ? { type, id, text: '' } : { type, id, summary: [], content: [] }
    this.item('started', empty)
    for (const delta of text.match(/[\s\S]{1,20}/g) ?? []) {
      notify(method, { threadId: thread, turnId: this.id, itemId: id, delta, ...(type === 'reasoning' ? { summaryIndex: 0 } : {}) })
      await this.pause(4)
    }
    this.item('completed', type === 'agentMessage' ? { type, id, text } : { type, id, summary: [text], content: [] })
    threads[thread].said.push(text)
  }
  say(text) {
    return this.stream('agentMessage', text, 'item/agentMessage/delta')
  }
  think(text) {
    return this.stream('reasoning', text, 'item/reasoning/summaryTextDelta')
  }
}

const ACTS = {
  async say(t, rest) {
    await t.say(rest)
  },
  async edit(t, rest) {
    const [file] = rest.split(' ')
    const path = resolve(cwd, file)
    const id = `item_${randomUUID().slice(0, 8)}`
    const before = existsSync(path) ? readFileSync(path, 'utf8') : null
    const first = before?.split('\n')[0]
    const change = before === null ? { path, kind: { type: 'add' }, diff: 'written by codex\n' } : { path, kind: { type: 'update', move_path: null }, diff: `@@ -1,1 +1,1 @@\n-${first}\n+${first} (codex)\n` }
    t.item('started', { type: 'fileChange', id, changes: [change], status: 'inProgress' })
    let decision = 'accept'
    if (settings.approvalPolicy === 'untrusted' && !forSession.has('edit')) decision = (await ask('item/fileChange/requestApproval', { threadId: thread, turnId: t.id, itemId: id, reason: null, grantRoot: null })).decision
    if (decision === 'acceptForSession') forSession.add('edit')
    const ok = decision === 'accept' || decision === 'acceptForSession'
    if (ok) writeFileSync(path, before === null ? 'written by codex\n' : before.replace(first, `${first} (codex)`))
    t.item('completed', { type: 'fileChange', id, changes: [change], status: ok ? 'completed' : 'declined' })
    if (decision === 'cancel') throw new Stopped()
    await t.pause(80)
    await t.say(ok ? `I changed [${file}](${file}).` : `Fine, no change. ${t.steered.join(' ')}`)
  },
  async run(t, rest) {
    const id = `item_${randomUUID().slice(0, 8)}`
    const item = { type: 'commandExecution', id, command: `powershell.exe -Command '${rest}'`, cwd, processId: null, status: 'inProgress', commandActions: [], aggregatedOutput: null, exitCode: null, durationMs: null }
    t.item('started', item)
    const answer = settings.approvalPolicy === 'never' ? { decision: 'accept' } : await ask('item/commandExecution/requestApproval', { threadId: thread, turnId: t.id, itemId: id, command: item.command, cwd, reason: 'The command changes files', proposedExecpolicyAmendment: [rest.split(' ')[0]] })
    const ok = answer.decision !== 'decline' && answer.decision !== 'cancel'
    if (ok) notify('item/commandExecution/outputDelta', { threadId: thread, turnId: t.id, itemId: id, delta: 'working…\n' })
    t.item('completed', { ...item, status: ok ? 'completed' : 'declined', ...(ok ? { aggregatedOutput: 'working…\ndone\n', exitCode: 0, durationMs: 120 } : {}) })
    if (answer.decision === 'cancel') throw new Stopped()
    await t.say(ok ? `The command ran (${JSON.stringify(answer.decision)}).` : 'I did not run it.')
  },
  async slow(t, rest) {
    await t.think('This takes a while.')
    await t.pause(Number(rest || 3) * 1000)
    await t.say('The slow work is done.')
  },
  async think(t, rest) {
    await t.think(rest || 'A short thought.')
    await t.say('Thought about it.')
  },
  async todo(t) {
    const steps = ['Read the code', 'Change it']
    for (let n = 0; n <= steps.length; n++) {
      notify('turn/plan/updated', { threadId: thread, turnId: t.id, explanation: null, plan: steps.map((step, i) => ({ step, status: i < n ? 'completed' : i === n ? 'inProgress' : 'pending' })) })
      await t.pause(150)
    }
    await t.say('Both steps are done.')
  },
  async limit(t) {
    t.error = { message: 'You have reached your usage limit.', codexErrorInfo: 'usageLimitExceeded' }
  },
  async recall(t) {
    await t.say(`I know: ${threads[thread].heard.map((h) => h.replace(/\s+/g, ' ').slice(0, 400)).join(' | ')}`)
  },
  async settings(t) {
    await t.say(`model=${settings.model} effort=${settings.effort} policy=${settings.approvalPolicy} sandbox=${settings.sandboxPolicy?.type}`)
  }
}

async function run(input, clientId) {
  const t = (turn = new Turn())
  const text = input.filter((i) => i.type === 'text').map((i) => i.text).join('\n').trim()
  threads[thread].heard.push(text)
  notify('turn/started', { threadId: thread, turn: { id: t.id, status: 'inProgress', items: [], error: null } })
  t.item('started', { type: 'userMessage', id: `item_${randomUUID().slice(0, 8)}`, clientId, content: input })
  let status = 'completed'
  try {
    const last = text.split('\n').filter(Boolean).at(-1) ?? ''
    const [, act, rest] = /^(\w+)\s*([\s\S]*)$/.exec(text.startsWith('<') || text.includes('Handoff') ? last : text) ?? []
    if (act && ACTS[act.toLowerCase()]) await ACTS[act.toLowerCase()](t, rest)
    else await t.say(`ChatGPT read: ${text.slice(0, 160)}`)
  } catch (error) {
    if (!(error instanceof Stopped)) throw error
    status = 'interrupted'
  }
  if (t.error) {
    status = 'failed'
    notify('error', { threadId: thread, turnId: t.id, willRetry: false, error: t.error })
  }
  notify('thread/tokenUsage/updated', { threadId: thread, turnId: t.id, tokenUsage: { last: { totalTokens: 8200 }, total: { totalTokens: 8200 * ++turns, inputTokens: 8000 * turns, cachedInputTokens: 6000 * turns, outputTokens: 200 * turns }, modelContextWindow: 272_000 } })
  if (limits()) notify('account/rateLimits/updated', { rateLimits: limits() })
  turn = undefined
  saveThreads()
  notify('turn/completed', { threadId: thread, turn: { id: t.id, status, items: [], error: t.error ?? null } })
}

async function answer(method, params) {
  switch (method) {
    case 'initialize': return { userAgent: 'switchboard/9.9.9 (fake)', platformFamily: 'windows', platformOs: 'windows' }
    case 'account/read': return state().signedOut ? { account: null, requiresOpenaiAuth: true } : { account: { type: 'chatgpt', planType: 'plus' }, requiresOpenaiAuth: true }
    case 'account/rateLimits/read': {
      if (!limits()) throw new Error('not reported')
      return { rateLimits: limits(), rateLimitsByLimitId: { codex: limits() } }
    }
    case 'model/list': return { data: models, nextCursor: null }
    case 'skills/list': return { data: [{ cwd, skills: [{ name: 'explain', description: 'Explains code', enabled: true }] }] }
    case 'mcpServerStatus/list': return { data: [{ name: 'notes', runtimeStatus: 'connected', authStatus: 'unsupported', tools: { add: { description: 'Adds a note' } } }] }
    case 'config/mcpServer/reload': return {}
    case 'thread/start':
      thread = randomUUID()
      threads[thread] = { heard: [], said: [] }
      saveThreads()
      break
    case 'thread/resume':
      if (!threads[params.threadId]) throw new Error(`no rollout found for thread id ${params.threadId}`)
      thread = params.threadId
      break
    case 'thread/fork':
      thread = randomUUID()
      threads[thread] = structuredClone(threads[params.threadId] ?? { heard: [], said: [] })
      saveThreads()
      break
    case 'turn/start':
      settings = params
      void run(params.input, params.clientUserMessageId)
      return { turn: { id: turn.id, status: 'inProgress', items: [], error: null } }
    case 'turn/steer': {
      const text = params.input.filter((i) => i.type === 'text').map((i) => i.text).join('\n')
      if (!turn) throw new Error('no active turn')
      turn.steered.push(text)
      return { turnId: turn.id }
    }
    case 'turn/interrupt':
      if (turn) turn.stopped = true
      return {}
    case 'thread/compact/start':
      turn = new Turn()
      setTimeout(() => {
        const { id } = turn
        notify('turn/started', { threadId: thread, turn: { id, status: 'inProgress', items: [], error: null } })
        notify('item/completed', { threadId: thread, turnId: id, item: { type: 'contextCompaction', id: `item_${randomUUID().slice(0, 8)}` } })
        turn = undefined
        notify('turn/completed', { threadId: thread, turn: { id, status: 'completed', items: [], error: null } })
      }, 100)
      return {}
    case 'review/start':
      void run([{ type: 'text', text: 'say The review found nothing.' }])
      return { turn: { id: turn.id, status: 'inProgress', items: [] }, reviewThreadId: thread }
    default: throw new Error(`unknown method ${method}`)
  }
  cwd = params.cwd ?? cwd
  return { thread: { id: thread, turns: [] }, model: params.model ?? 'gpt-6.3-astra', reasoningEffort: 'medium', cwd }
}

createInterface({ input: process.stdin }).on('line', (line) => {
  const message = JSON.parse(line)
  if (message.method === undefined) {
    const open = waiting.get(message.id)
    waiting.delete(message.id)
    if (message.error) open?.fail(new Error(message.error.message))
    else open?.done(message.result)
    return
  }
  if (message.id === undefined) return
  answer(message.method, message.params ?? {}).then(
    (result) => send({ id: message.id, result }),
    (error) => send({ id: message.id, error: { code: -32000, message: error.message } })
  )
}).on('close', () => process.exit(0))
