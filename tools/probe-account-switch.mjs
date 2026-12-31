// Build step 1 of the brief: prove that one chat survives a `cswap switch`.
//
//   node tools/probe-account-switch.mjs <scratch-folder>
//
// It starts a chat on the active account, switches, sends another message in the same chat, and
// works out which account served each reply. The account that was active at the start is always
// restored, even when a step fails. Tiny prompts on the smallest model keep the cost negligible.
//
// How a reply is attributed: every reply carries the server's own rate-limit reset time. Each
// account has its own five-hour window, so that time names the account that paid for the reply.
// Nothing here reads a credential file, and no e-mail address is printed.
import { execFile } from 'node:child_process'
import { mkdirSync } from 'node:fs'
import { homedir } from 'node:os'
import { join, resolve } from 'node:path'
import { promisify } from 'node:util'
import { query } from '@anthropic-ai/claude-agent-sdk'

const run = promisify(execFile)
const CLAUDE = join(homedir(), '.local', 'bin', 'claude.exe')
const CSWAP = join(homedir(), '.local', 'bin', 'cswap.exe')
const cwd = resolve(process.argv[2] ?? '.')
mkdirSync(cwd, { recursive: true })

const STRIP = /^(ANTHROPIC_|CLAUDE_CODE_|CLAUDE_AGENT_SDK_|CLAUDECODE$|CLAUDE_PID$|CLAUDE_EFFORT$|AI_AGENT$|MCP_(CONNECTION|SERVER)_)/i
const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => !STRIP.test(k)))

const cswap = async (...args) => JSON.parse((await run(CSWAP, [...args, '--json'], { env, windowsHide: true })).stdout)
const log = (...parts) => console.log(...parts)

/** A chat whose input stays open, so several messages share one CLI process. */
function openChat(label, extra = {}) {
  const pending = []
  let wake
  let closed = false
  async function* input() {
    while (!closed) {
      while (pending.length) yield pending.shift()
      await new Promise((r) => (wake = r))
    }
  }
  const stderr = []
  const q = query({
    prompt: input(),
    options: {
      pathToClaudeCodeExecutable: CLAUDE,
      cwd,
      env,
      model: 'claude-haiku-5-5',
      systemPrompt: 'Answer with one word only.',
      settingSources: [],
      strictMcpConfig: true,
      tools: [],
      stderr: (d) => stderr.push(d),
      ...extra
    }
  })
  const iterator = q[Symbol.asyncIterator]()
  let sessionId
  return {
    get sessionId() {
      return sessionId
    },
    async ask(text) {
      pending.push({ type: 'user', message: { role: 'user', content: text }, parent_tool_use_id: null })
      wake?.()
      const out = { text: '', limits: [], other: [] }
      try {
        for (;;) {
          const { value: m, done } = await iterator.next()
          if (done) {
            out.ended = true
            break
          }
          sessionId = m.session_id ?? sessionId
          if (m.type === 'assistant') {
            out.text += m.message.content.filter((b) => b.type === 'text').map((b) => b.text).join('')
            if (m.error) out.other.push(`assistant.error=${m.error}`)
          } else if (m.type === 'rate_limit_event') out.limits.push(m.rate_limit_info)
          else if (m.type === 'result') {
            out.subtype = m.subtype
            out.isError = m.is_error
            if (m.is_error) out.other.push(JSON.stringify(m.errors ?? m.result).slice(0, 400))
            break
          } else if (!(m.type === 'system' && m.subtype === 'init')) out.other.push(`${m.type}/${m.subtype ?? ''}`)
        }
      } catch (error) {
        out.threw = String(error?.message ?? error).slice(0, 500)
      }
      if (stderr.length) out.stderr = stderr.splice(0).join('').slice(0, 500)
      log(`  [${label}] "${text}" ->`, JSON.stringify(out))
      return out
    },
    close() {
      closed = true
      wake?.()
      q.close()
    }
  }
}

const windows = async () => {
  const list = await cswap('list')
  return Object.fromEntries(list.accounts.map((a) => [a.number, a.usage?.fiveHour?.resetsAt ?? null]))
}

const before = await cswap('list')
const home = before.activeAccountNumber
const other = before.accounts.find((a) => a.number !== home && a.usageStatus === 'ok')?.number
if (!other) throw new Error('A second usable account is needed for this test.')
log(`active account: ${home}; switching to: ${other}`)
log('five-hour reset per account before:', JSON.stringify(await windows()))

const chats = []
try {
  const same = openChat('same process')
  chats.push(same)
  await same.ask('Remember the word "kingfisher". Reply OK.')

  const sw = await cswap('switch', String(other))
  log('cswap switch ->', JSON.stringify({ switched: sw.switched, from: sw.from?.number ?? sw.from, to: sw.to?.number ?? sw.to, reason: sw.reason }))

  log('\nA. Same process, next message after the switch')
  await same.ask('Which word did I ask you to remember?')

  log('\nB. New process, --resume without --allow-account-switch')
  const plain = openChat('resume, no flag', { resume: same.sessionId, forkSession: true })
  chats.push(plain)
  await plain.ask('Which word did I ask you to remember?')

  log('\nC. New process, --resume with --allow-account-switch')
  const flagged = openChat('resume, with flag', { resume: same.sessionId, extraArgs: { 'allow-account-switch': null } })
  chats.push(flagged)
  await flagged.ask('Which word did I ask you to remember?')
  log('  same session id kept:', flagged.sessionId === same.sessionId)
} finally {
  const back = await cswap('switch', String(home))
  log('\nrestored account', home, '->', back.switched ?? back.reason)
  for (const c of chats) c.close()
}
log('five-hour reset per account after: ', JSON.stringify(await windows()))
log('active account now:', (await cswap('list')).activeAccountNumber)
process.exit(0)
