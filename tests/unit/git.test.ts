// Changes and worktrees on real repositories in a temporary folder.
import { cpSync, existsSync, rmSync } from 'node:fs'
import { basename, join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { dir, git, project, read, write } from './place.ts'
import { changesIn, createWorktree, diffOf, gitInfo, parsePatch, removeWorktree, samePath, worktreeState } from '../../src/main/services/git.ts'

const ten = Array.from({ length: 10 }, (_, i) => `line ${i + 1}`).join('\n') + '\n'
const template = project('template', { 'README.md': '# Garden\n', 'src/beds.ts': ten, 'old.txt': 'old\n', '.gitignore': '.env\ndist/\n' }, true)
let n = 0
/** A repository of its own for each test, so they can run side by side. */
const garden = (): string => {
  const repo = join(dir, 'projects', `garden-${++n}`)
  cpSync(template, repo, { recursive: true })
  return repo
}
/** A folder without a repository, or one without commits. */
const plain = (files: Record<string, string> = {}, started = false): string => {
  const folder = project(`plain-${++n}`, files)
  if (started) git(folder, 'init', '-q')
  return folder
}

describe.concurrent('what a folder is', () => {
  it('knows branch, branches and unsaved changes', async () => {
    const repo = garden()
    git(repo, 'branch', 'other')
    expect(await gitInfo(repo)).toMatchObject({ repo: true, root: repo, branch: 'main', defaultBranch: 'main', dirty: false })
    expect((await gitInfo(join(repo, 'src'))).branches.sort()).toEqual(['main', 'other'])
    write(join(repo, 'README.md'), 'x')
    expect((await gitInfo(repo)).dirty).toBe(true)
  })

  it('copes with no repository, no commits and no branch', async () => {
    const repo = garden()
    expect(await gitInfo(plain())).toEqual({ repo: false, branches: [] })
    expect(await gitInfo(plain({}, true))).toMatchObject({ repo: true, branch: 'main', branches: [] })
    git(repo, 'checkout', '-q', '--detach')
    expect((await gitInfo(repo)).branch).toBeUndefined()
  })
})

describe.concurrent('the Changes pane', () => {
  it('lists changed, new, deleted and untracked files with their numbers', async () => {
    const repo = garden()
    write(join(repo, 'src', 'beds.ts'), ten.replace('line 5', 'LINE 5'))
    write(join(repo, 'notes', 'žlutý kůň.md'), 'one\ntwo')
    write(join(repo, 'staged.txt'), 'a\nb\n')
    write(join(repo, '.env'), 'SECRET=1')
    git(repo, 'add', 'staged.txt')
    rmSync(join(repo, 'old.txt'))
    const changes = await changesIn(repo)
    expect(changes!.files).toEqual([
      { path: 'notes/žlutý kůň.md', status: 'untracked', added: 2, removed: 0 }, { path: 'old.txt', status: 'deleted', added: 0, removed: 1 },
      { path: 'src/beds.ts', status: 'modified', added: 1, removed: 1 }, { path: 'staged.txt', status: 'added', added: 2, removed: 0 }
    ])
    expect(changes).toMatchObject({ source: 'git', branch: 'main', base: 'uncommitted', added: 5, removed: 2 })
    expect(await changesIn(plain())).toBeUndefined()
  })

  it('names files from the folder of the chat when that is inside the repository', async () => {
    const repo = garden()
    write(join(repo, 'src', 'beds.ts'), 'x\n')
    write(join(repo, 'src', 'new.ts'), 'y\n')
    write(join(repo, 'README.md'), 'outside of src\n')
    expect((await changesIn(join(repo, 'src')))!.files.map((f) => f.path)).toEqual(['beds.ts', 'new.ts'])
    expect((await diffOf(join(repo, 'src'), 'beds.ts')).added).toBe(1)
  })

  it('compares with the last commit and with the whole branch', async () => {
    const repo = garden()
    git(repo, 'checkout', '-q', '-b', 'work')
    for (const name of ['first.txt', 'second.txt']) {
      write(join(repo, name), 'x\n')
      git(repo, 'add', '-A')
      git(repo, 'commit', '-q', '-m', name)
    }
    expect((await changesIn(repo))!.files).toEqual([])
    expect((await changesIn(repo, 'last'))!.files.map((f) => f.path)).toEqual(['second.txt'])
    expect((await changesIn(repo, 'branch'))!.files.map((f) => f.path)).toEqual(['first.txt', 'second.txt'])
  })

  it('works before the first commit', async () => {
    const fresh = plain({ 'a.txt': 'a\n', 'b.txt': 'b\n' }, true)
    git(fresh, 'add', 'a.txt')
    expect((await changesIn(fresh))!.files.map((f) => [f.path, f.status])).toEqual([['a.txt', 'added'], ['b.txt', 'untracked']])
    expect(await changesIn(fresh, 'last')).toBeTruthy()
  })

  it('shows a file with its line numbers', async () => {
    const repo = garden()
    write(join(repo, 'src', 'beds.ts'), ten.replace('line 5', 'LINE 5'))
    const { hunks, added, removed } = await diffOf(repo, 'src/beds.ts')
    expect([added, removed]).toEqual([1, 1])
    expect(hunks[0]).toMatchObject({ oldStart: 2, oldLines: 7, newStart: 2, newLines: 7 })
    expect(hunks[0]!.lines).toEqual([' line 2', ' line 3', ' line 4', '-line 5', '+LINE 5', ' line 6', ' line 7', ' line 8'])
  })

  it('shows new, deleted, empty and binary files', async () => {
    const repo = garden()
    write(join(repo, 'new.txt'), 'a\r\nb')
    write(join(repo, 'empty.txt'), '')
    write(join(repo, 'image.bin'), Buffer.from([1, 0, 2]))
    rmSync(join(repo, 'old.txt'))
    expect(await diffOf(repo, 'new.txt')).toMatchObject({ added: 2, removed: 0, hunks: [{ newStart: 1, newLines: 2, lines: ['+a', '+b'] }] })
    expect(await diffOf(repo, 'empty.txt')).toEqual({ hunks: [], added: 0, removed: 0 })
    expect(await diffOf(repo, 'image.bin')).toMatchObject({ binary: true, hunks: [] })
    expect(await diffOf(repo, 'old.txt')).toMatchObject({ added: 0, removed: 1 })
    expect(await diffOf(repo, 'nowhere.txt')).toEqual({ hunks: [], added: 0, removed: 0 })
    expect((await changesIn(repo))!.files.find((f) => f.path === 'image.bin')).toMatchObject({ binary: true })
  })

  it('takes a name that looks like an option as a name', async () => {
    const repo = garden()
    write(join(repo, '--help.txt'), 'x\n')
    expect((await diffOf(repo, '--help.txt')).added).toBe(1)
  })

  it('reads patches with one line, without a line break at the end, and content that looks like a header', () => {
    const { hunks, added, removed } = parsePatch('diff --git a/x b/x\n--- a/x\n+++ b/x\n@@ -1 +1,2 @@ title\n-a\n+--- b\n++++ c\n\\ No newline at end of file\ndiff --git a/y b/y\n--- a/y\n+++ b/y\n@@ -3,0 +4 @@\n+z\n')
    expect(hunks).toEqual([{ oldStart: 1, oldLines: 1, newStart: 1, newLines: 2, lines: ['-a', '+--- b', '++++ c'] }, { oldStart: 3, oldLines: 0, newStart: 4, newLines: 1, lines: ['+z'] }])
    expect([added, removed]).toEqual([3, 1])
  })
})

describe.concurrent('worktrees', () => {
  const make = (cwd: string, more: Partial<Parameters<typeof createWorktree>[0]> = {}) => createWorktree({ cwd, prefix: 'claude/', location: '', name: 'Fix the login', ...more })

  it('starts in .claude/worktrees on its own branch, and the main folder stays clean', async () => {
    const repo = garden()
    const made = await make(repo)
    expect(made).toEqual({ path: join(repo, '.claude', 'worktrees', 'fix-the-login'), branch: 'claude/fix-the-login', base: 'main', root: repo })
    expect(git(made.path, 'branch', '--show-current')).toBe('claude/fix-the-login')
    expect(read(join(made.path, 'README.md'))).toBe('# Garden\n')
    expect(git(repo, 'status', '--porcelain')).toBe('')
    expect(read(join(repo, '.gitignore'))).toBe('.env\ndist/\n')
  })

  it('takes a second name when the first is in use, and names anything', async () => {
    const repo = garden()
    await make(repo)
    expect((await make(repo)).branch).toBe('claude/fix-the-login-2')
    expect((await make(repo, { name: '  Žluťoučký kůň: 100 % / "test"  ' })).branch).toMatch(/^claude\/[a-z0-9_-]+$/)
    expect((await make(repo, { name: '???' })).branch).toBe('claude/task')
    expect((await make(repo, { name: 'x'.repeat(200) })).branch.length).toBeLessThan(60)
  })

  it('starts from the branch I chose, with my prefix, in the folder I set', async () => {
    const repo = garden()
    git(repo, 'checkout', '-q', '-b', 'release')
    write(join(repo, 'release.txt'), 'x')
    git(repo, 'add', '-A')
    git(repo, 'commit', '-q', '-m', 'Release')
    git(repo, 'checkout', '-q', 'main')
    const made = await make(repo, { base: 'release', prefix: 'me/', location: join(dir, 'trees') })
    expect(made).toMatchObject({ path: join(dir, 'trees', basename(repo), 'fix-the-login'), branch: 'me/fix-the-login', base: 'release' })
    expect(existsSync(join(made.path, 'release.txt'))).toBe(true)
  })

  it('belongs to the main checkout when it is made from another worktree', async () => {
    const repo = garden()
    const first = await make(repo)
    const second = await make(first.path, { name: 'Second' })
    expect(second.root).toBe(repo)
    expect(second.path).toBe(join(repo, '.claude', 'worktrees', 'second'))
  })

  it('takes the newest state of the default branch from the remote', async () => {
    const repo = garden()
    const remote = join(dir, `${basename(repo)}.git`)
    git(repo, 'clone', '-q', '--bare', repo, remote)
    git(repo, 'remote', 'add', 'origin', remote)
    git(repo, 'fetch', '-q', 'origin')
    git(repo, 'remote', 'set-head', 'origin', 'main')
    const other = join(dir, `${basename(repo)}-clone`)
    git(dir, 'clone', '-q', remote, other)
    write(join(other, 'newer.txt'), 'x')
    git(other, 'add', '-A')
    git(other, 'commit', '-q', '-m', 'Newer')
    git(other, 'push', '-q', 'origin', 'main')
    const made = await make(repo)
    expect(made.base).toBe('origin/main')
    expect(existsSync(join(made.path, 'newer.txt'))).toBe(true)
    // Offline, what is known is good enough.
    git(repo, 'remote', 'set-url', 'origin', join(dir, 'gone.git'))
    expect(existsSync(join((await make(repo, { name: 'Offline' })).path, 'newer.txt'))).toBe(true)
  })

  it('copies only files that .worktreeinclude names and Git ignores', async () => {
    const repo = garden()
    write(join(repo, '.worktreeinclude'), '.env\n*.local\nREADME.md\n')
    write(join(repo, '.env'), 'SECRET=1')
    write(join(repo, 'config', 'app.local'), 'not ignored')
    write(join(repo, 'dist', 'out.js'), 'ignored but not named')
    const made = await make(repo)
    expect(read(join(made.path, '.env'))).toBe('SECRET=1')
    expect(existsSync(join(made.path, 'config', 'app.local'))).toBe(false)
    expect(existsSync(join(made.path, 'dist'))).toBe(false)
  })

  it('says why it cannot be made', async () => {
    const repo = garden()
    await expect(make(plain())).rejects.toThrow('not in a Git repository')
    await expect(make(plain({}, true))).rejects.toThrow('no commits yet')
    await expect(make(repo, { base: 'nonsense' })).rejects.toThrow('could not make the worktree')
  })

  it('tells what would be lost', async () => {
    const repo = garden()
    const made = await make(repo)
    expect(await worktreeState(made)).toEqual({ path: made.path, branch: made.branch, exists: true, changes: [], commits: 0 })
    write(join(made.path, 'README.md'), 'changed')
    write(join(made.path, 'new.txt'), 'new')
    expect((await worktreeState(made)).changes.sort()).toEqual(['README.md', 'new.txt'])
    git(made.path, 'add', '-A')
    git(made.path, 'commit', '-q', '-m', 'Work')
    expect(await worktreeState(made)).toMatchObject({ changes: [], commits: 1 })
    git(repo, 'merge', '-q', made.branch)
    expect(await worktreeState(made)).toMatchObject({ commits: 0 })
  })

  it('names a renamed file once and in full', async () => {
    const repo = garden()
    const made = await make(repo)
    git(made.path, 'mv', 'README.md', 'LIESMICH.md')
    const { changes } = await worktreeState(made)
    expect(changes).toContain('LIESMICH.md')
    expect(changes.every((c) => ['LIESMICH.md', 'README.md'].includes(c))).toBe(true)
  })

  it('keeps work that is not saved, unless I say to discard it', async () => {
    const repo = garden()
    const made = await make(repo)
    write(join(made.path, 'new.txt'), 'new')
    await expect(removeWorktree(made, false)).rejects.toThrow('could not remove the worktree')
    expect(read(join(made.path, 'new.txt'))).toBe('new')
    await removeWorktree(made, true)
    expect(existsSync(made.path)).toBe(false)
    expect(git(repo, 'branch', '--list', made.branch)).toBe('')
    expect(await worktreeState(made)).toMatchObject({ exists: false })
  })

  it('keeps a branch with commits that are nowhere else', async () => {
    const repo = garden()
    const made = await make(repo)
    write(join(made.path, 'new.txt'), 'new')
    git(made.path, 'add', '-A')
    git(made.path, 'commit', '-q', '-m', 'Work')
    await removeWorktree(made, false)
    expect(existsSync(made.path)).toBe(false)
    expect(git(repo, 'branch', '--list', made.branch)).toContain(made.branch)
  })

  it('compares paths as Windows does', async () => {
    const repo = garden()
    expect(await samePath(repo.toUpperCase(), `${repo}\\.`)).toBe(true)
    expect(await samePath(repo, dir)).toBe(false)
  })
})
