import { expect, test } from 'vitest'
import { isBare, mendModels, modelName } from '../../src/shared/models.ts'
import type { ModelInfo } from '../../src/shared/types.ts'

const m = (id: string, name: string, resolved: string, more = false): ModelInfo => ({ id, name, resolved, description: '', efforts: [], ...(more ? { more } : {}) })
const bare = [m('default', 'Default', 'claude-opus-5-6'), m('opus', 'Opus', 'claude-opus-5-6'), m('haiku', 'Haiku', 'claude-haiku-5-5')]
const full = [m('default', 'Default', 'claude-opus-5-5'), m('opus', 'Opus 5.5', 'claude-opus-5-5'), m('claude-opus-5', 'Opus 5', 'claude-opus-5', true), m('claude-haiku-5-5', 'Haiku 5.5', 'claude-haiku-5-5', true)]

test('a bare list gets its versions back and the earlier models seen before', () => {
  expect(isBare(bare)).toBe(true)
  const mended = mendModels(bare, full)
  expect(mended.map((x) => x.name)).toEqual(['Default', 'Opus 5.6', 'Haiku 5.5', 'Opus 5'])
  expect(isBare(mended)).toBe(false)
  expect(mendModels(bare).map((x) => x.name)).toEqual(['Default', 'Opus 5.6', 'Haiku 5.5'])
})

test('a full list stays as it is, and an unknown name is left alone', () => {
  expect(isBare(full)).toBe(false)
  expect(mendModels(full, bare)).toBe(full)
  expect(isBare([])).toBe(false)
  expect(mendModels([m('house', 'House model', 'house-model')])[0]!.name).toBe('House model')
  expect(modelName('claude-haiku-4-5-20251001')).toBe('Haiku 4.5')
})
