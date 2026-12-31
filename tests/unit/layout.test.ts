import { describe, expect, it } from 'vitest'
import { activate, changeMini, cleanLayout, columnsOf, emptyLayout, findStack, makePane, minimise, movePane, openPane, panesOf, removePane, resizeColumns, resizeStacks, stacksOf, togglePane, visiblePanes, type Layout, type Pane } from '../../src/renderer/state/layout.ts'

const changes = makePane('changes')
const terminal = makePane('terminal')
const files = makePane('files')
const plan = makePane('plan')

/** "changes*+files | terminal*" for each side: columns by |, stacks by /, tabs by +, the front one with *. */
const draw = (layout: Layout): string => {
  const side = (list: Layout['left']): string => list.map((c) => c.stacks.map((s) => s.panes.map((p) => (p.id === s.active ? `${p.id}*` : p.id)).join('+')).join(' / ')).join(' | ')
  return `${side(layout.left)} [chat] ${side(layout.right)}`.trim()
}
const open = (...panes: Pane[]): Layout => panes.reduce((l, p) => openPane(l, p), emptyLayout())
const stackOf = (layout: Layout, pane: Pane): string => findStack(layout, pane.id)!.id
const beside = (layout: Layout, pane: Pane, other: Pane, edge: 'left' | 'right' | 'top' | 'bottom' | 'center', before?: Pane): Layout => movePane(layout, pane.id, { stack: stackOf(layout, other), edge, ...(before ? { before: before.id } : {}) })

/** What must be true of every layout, whatever was done to it. */
const sound = (layout: Layout): void => {
  const panes = panesOf(layout).map((p) => p.id)
  expect(new Set(panes).size).toBe(panes.length)
  for (const stack of stacksOf(layout)) {
    expect(stack.panes.length).toBeGreaterThan(0)
    expect(stack.panes.map((p) => p.id)).toContain(stack.active)
    expect(stack.size).toBeGreaterThan(0)
  }
  for (const column of columnsOf(layout)) {
    expect(column.stacks.length).toBeGreaterThan(0)
    expect(column.size).toBeGreaterThan(0)
  }
  if (layout.focus) expect(panes).toContain(layout.focus)
  const ids = [...columnsOf(layout), ...stacksOf(layout)].map((x) => x.id)
  expect(new Set(ids).size).toBe(ids.length)
}

describe('opening and closing panes', () => {
  it('puts the first pane right of the chat and the next ones into the same tabs', () => {
    const layout = open(changes, terminal)
    expect(draw(layout)).toBe('[chat] changes+terminal*')
    expect(layout.focus).toBe('terminal')
    expect(visiblePanes(layout).map((p) => p.id)).toEqual(['terminal'])
  })

  it('brings an open pane to the front instead of opening it twice', () => {
    const layout = openPane(open(changes, terminal), changes)
    expect(draw(layout)).toBe('[chat] changes*+terminal')
    expect(layout.focus).toBe('changes')
  })

  it('shows hidden panes again when one of them is opened', () => {
    const layout = openPane({ ...open(changes, terminal), hidden: true }, changes)
    expect(layout.hidden).toBe(false)
    expect(visiblePanes({ ...layout, hidden: true })).toEqual([])
  })

  it('opens in the background without taking the keyboard or the front', () => {
    const first = openPane(emptyLayout(), plan, { background: true })
    expect(first).toMatchObject({ hidden: true })
    expect(first.focus).toBeUndefined()
    const second = openPane(open(changes), plan, { background: true })
    expect(draw(second)).toBe('[chat] changes*+plan')
    expect(second.focus).toBe('changes')
  })

  it('opens where the keyboard is, or in the stack that was named', () => {
    const two = beside(open(changes, terminal), terminal, changes, 'bottom')
    expect(draw(openPane({ ...two, focus: 'terminal' }, files))).toBe('[chat] changes* / terminal+files*')
    expect(draw(openPane({ ...two, focus: 'terminal' }, files, { stack: stackOf(two, changes) }))).toBe('[chat] changes+files* / terminal*')
  })

  it('replaces the list of panes with the pane picked from it', () => {
    expect(draw(openPane(open(makePane('empty')), files))).toBe('[chat] files*')
  })

  it('keeps terminals and subagents apart by what they show', () => {
    const layout = open(makePane('subagent', 'a', 'Look for tests'), makePane('subagent', 'b'))
    expect(panesOf(layout)).toEqual([{ id: 'subagent:a', kind: 'subagent', arg: 'a', title: 'Look for tests' }, { id: 'subagent:b', kind: 'subagent', arg: 'b' }])
  })

  it('goes on with the neighbour when the front tab is closed', () => {
    const three = open(changes, terminal, files)
    expect(draw(removePane(three, 'files'))).toBe('[chat] changes+terminal*')
    expect(draw(removePane(activate(three, 'changes'), 'changes'))).toBe('[chat] terminal*+files')
    expect(draw(removePane(three, 'changes'))).toBe('[chat] terminal+files*')
    expect(removePane(three, 'files').focus).toBeUndefined()
    expect(removePane(three, 'changes').focus).toBe('files')
  })

  it('takes empty stacks and columns away, and is not "hidden" when nothing is left', () => {
    const layout = beside(open(changes, terminal), terminal, changes, 'right')
    expect(draw(removePane(layout, 'terminal'))).toBe('[chat] changes*')
    expect(removePane({ ...open(changes), hidden: true }, 'changes')).toMatchObject({ left: [], right: [], hidden: false })
  })

  it('switches a pane on and off with one key', () => {
    const one = togglePane(emptyLayout(), changes)
    expect(draw(one)).toBe('[chat] changes*')
    expect(draw(togglePane(one, changes))).toBe('[chat]')
    // A pane behind another tab, or in the hidden panel, comes to the front first.
    expect(draw(togglePane(open(changes, terminal), changes))).toBe('[chat] changes*+terminal')
    expect(togglePane({ ...one, hidden: true }, changes)).toMatchObject({ hidden: false, focus: 'changes' })
  })
})

describe('moving panes', () => {
  const two = open(changes, terminal)

  it('splits a stack at each of its edges', () => {
    expect(draw(beside(two, terminal, changes, 'left'))).toBe('[chat] terminal* | changes*')
    expect(draw(beside(two, terminal, changes, 'right'))).toBe('[chat] changes* | terminal*')
    expect(draw(beside(two, terminal, changes, 'top'))).toBe('[chat] terminal* / changes*')
    expect(draw(beside(two, terminal, changes, 'bottom'))).toBe('[chat] changes* / terminal*')
  })

  it('shares the room of the place it splits', () => {
    const across = beside(two, terminal, changes, 'right')
    expect(columnsOf(across).map((c) => c.size)).toEqual([0.5, 0.5])
    const below = beside(two, terminal, changes, 'bottom')
    expect(columnsOf(below).map((c) => c.size)).toEqual([1])
    expect(stacksOf(below).map((s) => s.size)).toEqual([0.5, 0.5])
  })

  it('goes to either side of the chat', () => {
    const left = movePane(two, 'terminal', { chat: 'left' })
    expect(draw(left)).toBe('terminal* [chat] changes*')
    expect(draw(movePane(left, 'terminal', { chat: 'right' }))).toBe('[chat] terminal* | changes*')
  })

  it('joins other tabs at the end or before a tab', () => {
    const split = beside(open(changes, files, terminal), terminal, changes, 'bottom')
    expect(draw(beside(split, terminal, changes, 'center'))).toBe('[chat] changes+files+terminal*')
    expect(draw(beside(split, terminal, changes, 'center', files))).toBe('[chat] changes+terminal*+files')
    expect(draw(beside(split, terminal, changes, 'center', changes))).toBe('[chat] terminal*+changes+files')
  })

  it('sorts tabs within their stack', () => {
    const three = open(changes, terminal, files)
    expect(draw(beside(three, files, changes, 'center', changes))).toBe('[chat] files*+changes+terminal')
    expect(draw(beside(three, changes, files, 'center', files))).toBe('[chat] terminal+changes*+files')
  })

  it('stays as it is when a pane is dropped on itself, or on something that is gone', () => {
    const one = open(changes)
    for (const edge of ['left', 'right', 'top', 'bottom', 'center'] as const) expect(draw(beside(one, changes, changes, edge))).toBe('[chat] changes*')
    expect(movePane(one, 'terminal', { chat: 'left' })).toBe(one)
    expect(movePane(two, 'terminal', { stack: 'gone', edge: 'left' })).toBe(two)
  })

  it('stays sound after many random moves', () => {
    // A fixed series, so a failure can be repeated.
    let seed = 7
    const random = (n: number): number => (seed = (seed * 48_271) % 2_147_483_647) % n
    const all = [changes, terminal, files, plan, makePane('browser'), makePane('tasks'), makePane('subagent', 'x')]
    const edges = ['left', 'right', 'top', 'bottom', 'center'] as const
    let layout = emptyLayout()
    for (let n = 0; n < 3000; n++) {
      const pane = all[random(all.length)]!
      const stacks = stacksOf(layout)
      const kind = random(7)
      if (kind === 0) layout = removePane(layout, pane.id)
      else if (kind === 1) layout = movePane(layout, pane.id, { chat: random(2) ? 'left' : 'right' })
      else if (kind === 2) layout = togglePane(layout, pane)
      else if (kind === 3) layout = minimise(layout, pane.id)
      else if (kind === 4 && stacks.length) layout = movePane(layout, pane.id, { stack: stacks[random(stacks.length)]!.id, edge: edges[random(5)]! })
      else layout = openPane(layout, pane, { background: random(4) === 0 })
      sound(layout)
      const floating = layout.mini.map((m) => m.pane.id)
      expect(panesOf(layout).filter((p) => floating.includes(p.id))).toEqual([])
    }
  })
})

describe('sizes', () => {
  it('moves the border between the chat and a column, and keeps both visible', () => {
    const layout = open(changes)
    const column = layout.right[0]!.id
    const wide = resizeColumns(layout, 'chat', column, 0.75)
    expect([wide.chat, wide.right[0]!.size]).toEqual([1.5, 0.5])
    expect(resizeColumns(layout, 'chat', column, 5).right[0]!.size).toBeCloseTo(0.16)
    expect(resizeColumns(layout, 'chat', column, -1).chat).toBeCloseTo(0.16)
  })

  it('moves the border between two stacks and leaves the others alone', () => {
    const three = beside(beside(open(changes, terminal, files), terminal, changes, 'bottom'), files, changes, 'top')
    const [a, b, c] = stacksOf(three)
    const after = stacksOf(resizeStacks(three, a!.id, b!.id, 0.8))
    expect(after[0]!.size + after[1]!.size).toBeCloseTo(a!.size + b!.size)
    expect(after[0]!.size).toBeCloseTo((a!.size + b!.size) * 0.8)
    expect(after[2]!.size).toBe(c!.size)
  })
})

describe('small floating panes', () => {
  it('leaves its place and comes back when it is opened', () => {
    const small = minimise(open(changes, terminal), 'terminal')
    expect(draw(small)).toBe('[chat] changes*')
    expect(small.mini).toMatchObject([{ pane: { id: 'terminal' }, corner: 'bottom-right' }])
    expect(changeMini(small, 'terminal', { corner: 'top-left', width: 400 }).mini).toMatchObject([{ corner: 'top-left', width: 400, height: 220 }])
    const back = openPane(small, terminal)
    expect(draw(back)).toBe('[chat] changes+terminal*')
    expect(back.mini).toEqual([])
  })

  it('goes away when it is closed', () => {
    expect(removePane(minimise(open(changes, terminal), 'terminal'), 'terminal').mini).toEqual([])
  })
})

describe('a stored layout', () => {
  it('comes back as it was', () => {
    const layout = minimise(beside(open(changes, terminal, files), terminal, changes, 'left'), 'files')
    expect(cleanLayout(JSON.parse(JSON.stringify(layout)))).toEqual(JSON.parse(JSON.stringify({ ...layout, focus: undefined })))
  })

  it('loses side chats and panes this version does not know', () => {
    const layout = open(changes, makePane('side', 'x'), { id: 'telescope', kind: 'telescope' as 'files' })
    expect(draw(cleanLayout(layout))).toBe('[chat] changes*')
    expect(cleanLayout(open(makePane('empty')))).toEqual(emptyLayout())
  })

  it.each<[string, unknown]>([
    ['nothing', null], ['a word', 'x'], ['a number', 3], ['a list', []], ['an old form', { panes: ['changes'] }],
    ['a column without stacks', { left: [], right: [{ id: 'a', size: 1 }] }],
    ['a column that is null', { left: [null], right: [] }],
    ['a stack that is null', { left: [], right: [{ id: 'a', size: 1, stacks: [null] }] }],
    ['a pane that is null', { left: [], right: [{ id: 'a', size: 1, stacks: [{ id: 'b', size: 1, active: 'x', panes: [null] }] }] }],
    ['small panes that are no list', { left: [], right: [], mini: { a: 1 } }],
    ['a small pane that is null', { left: [], right: [], mini: [null] }]
  ])('survives %s', (_, raw) => {
    // The window reads all layouts when it starts; one that throws would leave it empty.
    expect(cleanLayout(raw)).toEqual(emptyLayout())
  })
})
