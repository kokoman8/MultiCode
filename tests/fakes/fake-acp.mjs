import { createInterface } from 'node:readline'
import assert from 'node:assert/strict'
assert.ok(['agy acp','opencode acp','grok agent stdio'].includes(process.argv.slice(2).join(' ')))
const send = data => console.log(JSON.stringify({ jsonrpc: '2.0', ...data }))
const sessionId = 'mock'
let prompt
for await (const line of createInterface({ input: process.stdin })) {
  const { id, method, params, result } = JSON.parse(line)
  if (method === 'initialize') {
    assert.equal(params.protocolVersion, 1)
    send({ id, result: { protocolVersion: 1, agentCapabilities: {} } })
  } else if (method === 'session/new') {
    assert.equal(params.cwd, process.cwd())
    send({ id, result: { sessionId } })
  } else if (method === 'session/prompt') {
    assert.equal(params.sessionId, sessionId)
    if (params.prompt[0].text === 'fail') process.exit(2)
    prompt = id
    send({ method:'session/update', params:{ sessionId, update:{sessionUpdate:'tool_call', title:'Inspect README'} } })
    send({ id:'read', method:'session/request_permission', params:{ sessionId, toolCall:{ title:'Read README.md' }, options:[{kind:'allow_always',optionId:'always'},{kind:'allow_once',optionId:'once'}] } })
  } else if (id === 'read') {
    assert.ok(result.outcome.outcome === 'cancelled' || result.outcome.optionId === 'once')
    for (const text of ['Decision ', result.outcome.outcome])
      send({ method:'session/update', params:{ sessionId, update:{sessionUpdate:'agent_message_chunk',content:{ type:'text', text }} } })
    send({ id:prompt, result:{ stopReason:'end_turn' } })
  }
}
