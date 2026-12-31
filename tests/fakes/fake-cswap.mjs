// A stand-in for cswap: two or three accounts in a JSON file, with usage that a
// test can change. Switching also changes the "login" the stand-in CLI reports.
import { existsSync, readFileSync, watchFile, writeFileSync } from 'node:fs'
import { join } from 'node:path'

const home = process.env.CLAUDE_CONFIG_DIR
const file = join(home, 'fake-cswap.json')
const read = () => JSON.parse(readFileSync(file, 'utf8'))
const print = (value) => console.log(JSON.stringify({ schemaVersion: 1, ...value }))
const argv = process.argv.slice(2)
const HOUR = 3_600_000

if (!existsSync(file)) {
  const now = Date.now()
  writeFileSync(file, JSON.stringify({
    active: 1,
    accounts: [
      { number: 1, email: 'first@example.com', plan: 'Pro', fiveHour: { pct: 38, resetsAt: now + 2.4 * HOUR }, sevenDay: { pct: 71, resetsAt: now + 60 * HOUR } },
      { number: 2, email: 'second@example.com', alias: 'work', plan: 'Max 5x', fiveHour: { pct: 4, resetsAt: now + 4.7 * HOUR }, sevenDay: { pct: 22, resetsAt: now + 100 * HOUR }, scoped: [{ name: 'Opus', pct: 31, resetsAt: now + 100 * HOUR }] },
      { number: 3, email: 'third@example.com', plan: 'Pro', expired: true }
    ]
  }, null, 1))
}
const save = (state) => {
  writeFileSync(file, JSON.stringify(state, null, 1))
  writeFileSync(join(home, 'fake-login.json'), JSON.stringify({ email: state.accounts.find((a) => a.number === state.active)?.email }))
}

const WEEK = 168 * HOUR
const weekly = (w) => {
  if (!w) return undefined
  const gone = 1 - (w.resetsAt - Date.now()) / WEEK
  const expected = Math.round(gone * 100)
  const at = w.pct > 0 && gone > 0 ? Date.now() - gone * WEEK + (gone * WEEK * 100) / w.pct : undefined
  return { ...w, resetsAt: new Date(w.resetsAt).toISOString(), ...(gone > 1 / 7 ? { expectedPct: expected, aheadOfPace: w.pct > expected + 5, willLastToReset: !at || at >= w.resetsAt, ...(at ? { projectedExhaustionAt: new Date(at).toISOString() } : {}) } : {}) }
}
const row = (state) => (a) => ({
  number: a.number, email: a.email, ...(a.alias ? { alias: a.alias } : {}), organizationName: 'Personal', active: a.number === state.active, usageStatus: a.expired ? 'relogin_required' : 'ok',
  usage: a.expired ? null : { ...(a.fiveHour ? { fiveHour: { ...a.fiveHour, resetsAt: new Date(a.fiveHour.resetsAt).toISOString() } } : {}), ...(a.sevenDay ? { sevenDay: weekly(a.sevenDay) } : {}), ...(a.scoped ? { scoped: a.scoped.map(weekly) } : {}) },
  usageFetchedAt: new Date(a.fetchedAt ?? Date.now()).toISOString(), usageAgeSeconds: Math.round((Date.now() - (a.fetchedAt ?? Date.now())) / 1000), plan: { label: a.plan }
})
const full = (a, threshold) => a.expired || (a.fiveHour?.pct ?? 0) >= threshold || (a.sevenDay?.pct ?? 0) >= threshold

if (argv[0] === 'list') {
  const state = read()
  if (state.broken) {
    print({ error: { type: 'broken', message: state.broken } })
    process.exit(1)
  }
  print({ activeAccountNumber: state.active, accounts: state.accounts.map(row(state)) })
} else if (argv[0] === 'switch') {
  const state = read()
  const to = Number(argv[1])
  const target = state.accounts.find((a) => a.number === to)
  if (!target || target.expired) {
    print({ error: { type: 'relogin_required', message: `Account ${to} needs a new login (refresh token expired)` } })
    process.exit(1)
  }
  const from = state.active
  state.active = to
  save(state)
  print({ switched: from !== to, from: { number: from }, to: { number: to }, ...(from === to ? { reason: 'already-active' } : {}) })
} else if (argv[0] === 'auto') {
  const threshold = Number(argv[argv.indexOf('--threshold') + 1] ?? 90)
  const say = (event, more = {}) => print({ event, ts: new Date().toISOString(), ...more })
  let exhausted = false
  const look = () => {
    const state = read()
    const now = state.accounts.find((a) => a.number === state.active)
    say('poll', { account: { number: now.number } })
    if (!full(now, threshold)) return
    const free = state.accounts.find((a) => a.number !== now.number && !full(a, threshold))
    if (!free) {
      if (!exhausted) say('all-exhausted')
      exhausted = true
      return
    }
    exhausted = false
    state.active = free.number
    save(state)
    say('switch', { from: { number: now.number }, to: { number: free.number }, reason: 'threshold' })
  }
  look()
  watchFile(file, { interval: 150 }, look)
}
