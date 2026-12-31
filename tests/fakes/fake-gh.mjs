// A stand-in for the GitHub CLI: one pull request in a JSON file.
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

const file = join(process.env.CLAUDE_CONFIG_DIR, 'fake-gh.json')
const argv = process.argv.slice(2)
if (!existsSync(file)) {
  console.error('no pull requests found')
  process.exit(1)
}
const state = JSON.parse(readFileSync(file, 'utf8'))
const save = () => writeFileSync(file, JSON.stringify(state, null, 1))
if (argv[0] === 'pr' && argv[1] === 'view') console.log(JSON.stringify(state.pr))
else if (argv[0] === 'pr' && argv[1] === 'merge') {
  if (state.noAutoMerge) {
    console.error('GraphQL: Auto merge is not allowed for this repository (enablePullRequestAutoMerge)')
    process.exit(1)
  }
  state.pr.autoMergeRequest = argv.includes('--disable-auto') ? null : { mergeMethod: 'SQUASH' }
  state.calls = [...(state.calls ?? []), argv.join(' ')]
  save()
} else if (argv[0] === 'api' && argv[1] === 'user') console.log('me')
else if (argv[0] === 'api') console.log(JSON.stringify(argv[1].includes('/comments') ? (state.comments ?? []) : (state.reviews ?? [])))
else if (argv[0] === 'auth') console.log('Logged in to github.com')
