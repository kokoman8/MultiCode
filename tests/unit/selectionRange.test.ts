import { expect, test } from 'vitest'
import { selectionRange } from '../../src/renderer/pages/selectionRange.ts'

const rows = ['a', 'b', 'c', 'd'].map((id) => ({ id }))

test('Shift selection follows the anchor chat after sorting in either direction', () => {
  expect(selectionRange(rows, 3, 'b')).toEqual(['b', 'c', 'd'])
  expect(selectionRange([...rows].reverse(), 0, 'b')).toEqual(['d', 'c', 'b'])
})

test('a filtered or cleared anchor selects only the clicked chat', () => {
  expect(selectionRange(rows.slice(1), 2, 'a')).toEqual(['d'])
  expect(selectionRange(rows, 2)).toEqual(['c'])
})
