// Reads the plan, remaining usage and models that the installed Codex reports.
// Sends no prompt, so it uses no quota. Never prints the account's e-mail.
//   node tools/probe-codex.mjs
import { spawn } from 'node:child_process'
import { createInterface } from 'node:readline'

const child = spawn('codex', ['app-server'], { shell: true, stdio: ['pipe', 'pipe', 'pipe'] })
const pending = new Map()
let nextId = 1
createInterface({ input: child.stdout }).on('line', (line) => {
  let msg
  try {
    msg = JSON.parse(line)
  } catch {
    return
  }
  if (msg.id !== undefined && pending.has(msg.id)) {
    const { resolve, reject } = pending.get(msg.id)
    pending.delete(msg.id)
    msg.error ? reject(new Error(msg.error.message)) : resolve(msg.result)
  }
})
child.stderr.on('data', (d) => process.env.VERBOSE && process.stderr.write(d))
const call = (method, params) =>
  new Promise((resolve, reject) => {
    const id = nextId++
    pending.set(id, { resolve, reject })
    child.stdin.write(JSON.stringify({ id, method, params }) + '\n')
  })
const timer = setTimeout(() => {
  console.error('timed out')
  child.kill()
  process.exit(1)
}, 45_000)

try {
  const init = await call('initialize', { clientInfo: { name: 'switchboard', title: 'Switchboard', version: '0.1.0' }, capabilities: { experimentalApi: false } })
  child.stdin.write(JSON.stringify({ method: 'initialized' }) + '\n')
  console.log('initialize keys:', Object.keys(init).join(', '))
  const { account, requiresOpenaiAuth } = await call('account/read', { refreshToken: false })
  console.log('account:', account ? { type: account.type, planType: account.planType } : null, { requiresOpenaiAuth })
  if (account) {
    const limits = await call('account/rateLimits/read', undefined)
    const { accountId, ...rest } = limits
    console.log('limits:', JSON.stringify(rest, null, 1))
  }
  const models = await call('model/list', {})
  for (const m of models.data) console.log('model:', m.id, '|', m.displayName, '|', m.description, '| default', m.isDefault, '|', m.supportedReasoningEfforts.map((e) => e.reasoningEffort).join('/'), '| default effort', m.defaultReasoningEffort, '|', m.inputModalities.join('+'))
} catch (e) {
  console.error('failed:', e.message)
} finally {
  clearTimeout(timer)
  child.stdin.end()
  setTimeout(() => process.exit(0), 300)
}
