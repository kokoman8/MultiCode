// Prints what the installed CLI offers at start-up. Sends no prompt, so it uses no quota.
//   node tools/probe-init.mjs <folder>
import { homedir } from 'node:os'
import { join, resolve } from 'node:path'
import { query } from '@anthropic-ai/claude-agent-sdk'

const STRIP = /^(ANTHROPIC_|CLAUDE_CODE_|CLAUDE_AGENT_SDK_|CLAUDECODE$|CLAUDE_PID$|CLAUDE_EFFORT$|AI_AGENT$|MCP_(CONNECTION|SERVER)_)/i
const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => !STRIP.test(k)))
let release
const q = query({
  prompt: (async function* () {
    await new Promise((r) => (release = r))
  })(),
  options: {
    pathToClaudeCodeExecutable: join(homedir(), '.local', 'bin', 'claude.exe'),
    cwd: resolve(process.argv[2] ?? '.'),
    env,
    systemPrompt: { type: 'preset', preset: 'claude_code' },
    strictMcpConfig: true
  }
})
const started = Date.now()
const init = await q.initializationResult()
console.log(`ready in ${Date.now() - started} ms, CLI ${init.claude_code_version}`)
console.log('keys:', Object.keys(init).join(', '))
console.log('account keys:', Object.keys(init.account ?? {}).join(', '))
console.log('\nMODELS')
for (const m of init.models) console.log(' ', JSON.stringify(m))
console.log('\nAGENTS', init.agents.map((a) => a.name).join(', '))
console.log('\nSTYLES', init.output_style, '|', init.available_output_styles.join(', '))
console.log('\nCOMMANDS', init.commands.length)
for (const c of init.commands) console.log('  /' + c.name, c.argumentHint ? `[${c.argumentHint}]`.slice(0, 60) : '', '-', (c.description ?? '').replace(/\s+/g, ' ').slice(0, 110), Object.keys(c).filter((k) => !['name', 'description', 'argumentHint'].includes(k)).join(','))
release?.()
q.close()
process.exit(0)
