// Runs the tests of the running app and prints one short line per problem.
//   node tests/e2e/run.mjs            everything
//   node tests/e2e/run.mjs chat pane  only files whose name contains one of these
import { spawn } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, relative, resolve } from 'node:path'

const root = resolve(import.meta.dirname, '../..')
const folder = mkdtempSync(join(tmpdir(), 'switchboard-report-'))
const file = join(folder, 'report.json')
const args = [join(root, 'node_modules/vitest/vitest.mjs'), 'run', '--config', 'vitest.e2e.config.ts', '--reporter=json', `--outputFile=${file}`, ...process.argv.slice(2)]
const child = spawn(process.execPath, args, { cwd: root, stdio: ['ignore', 'pipe', 'pipe'] })
let output = ''
child.stdout.on('data', (d) => (output += d))
child.stderr.on('data', (d) => (output += d))
child.on('close', (code) => {
  try {
    const report = JSON.parse(readFileSync(file, 'utf8'))
    for (const suite of report.testResults) {
      const name = relative(root, suite.name).replaceAll('\\', '/')
      const bad = suite.assertionResults.filter((t) => t.status === 'failed')
      console.log(`${bad.length || suite.status === 'failed' ? 'FAIL' : 'ok  '} ${name}  ${suite.assertionResults.filter((t) => t.status === 'passed').length}/${suite.assertionResults.length}  ${((suite.endTime - suite.startTime) / 1000).toFixed(0)}s`)
      if (suite.message) console.log(`     ${suite.message.replaceAll('\n', '\n     ').slice(0, 1500)}`)
      for (const test of bad) {
        const lines = test.failureMessages.join('\n').replace(/\x1b\[[0-9;]*m/g, '').split('\n').filter((l) => l.trim())
        const where = lines.filter((l) => /tests[\\/]e2e/.test(l)).map((l) => /([\w.-]+\.ts:\d+)/.exec(l)?.[1]).filter(Boolean)
        console.log(`   × ${test.title}\n       ${lines.filter((l) => !/^\s+at /.test(l)).slice(0, 9).map((l) => l.trim().slice(0, 260)).join('\n       ')}\n       at ${[...new Set(where)].slice(0, 3).join(', ')}`)
      }
    }
    console.log(`${report.numPassedTests} passed, ${report.numFailedTests} failed${report.numPendingTests ? `, ${report.numPendingTests} skipped (a setup step failed; run vitest directly to see it)` : ''}`)
  } catch {
    console.log(output.slice(-4000))
  }
  rmSync(folder, { recursive: true, force: true })
  process.exit(code ?? 1)
})
