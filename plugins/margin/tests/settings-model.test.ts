import { expect, test } from 'claude-code/testing'

import { DESCRIBE, EXPERIMENTAL } from './settings-fixtures'
import { resolve, rowsFrom, SMALL_TABLE, valid } from '../hooks/settings-model'
import type { Layer, Row } from '../hooks/settings-model'

const row = (path: string) => {
  const r = rowsFrom(DESCRIBE, EXPERIMENTAL).find(x => x.path === path)
  if (!r) throw new Error(path)
  return r as Row
}
const layers = (o: Partial<Record<Layer, unknown>>) => ({ machine: {}, shared: {}, local: {}, ...o }) as Record<Layer, unknown>

test('local beats shared beats machine', () => {
  const l = layers({ shared: { rulesGuard: { subjectMax: 40 } }, local: { rulesGuard: { subjectMax: 60 } }, machine: { rulesGuard: { subjectMax: 80 } } })
  expect(resolve(row('rulesGuard.subjectMax'), l)).toEqual({ value: 60, from: 'local' })
})
test('invalid counts as absent', () => {
  const l = layers({ shared: { rulesGuard: { subjectMax: 40 } }, local: { rulesGuard: { subjectMax: 0 } } })
  expect(resolve(row('rulesGuard.subjectMax'), l)).toEqual({ value: 40, from: 'shared' })
})
test('machine-only rows ignore local', () => {
  expect(resolve(row('experimental.steward'), layers({ local: { experimental: { steward: false } } }))).toEqual({ value: true, from: 'default' })
})
test('list and number validity', () => {
  expect(valid(row('rulesGuard.commitTypes'), ['feat', 'Fix'])).toBe(false)
  expect(valid(row('rulesGuard.commitTypes'), ['feat'])).toBe(true)
  expect(valid(row('rulesGuard.keywords.debug'), [' '])).toBe(false)
  expect(valid(row('rulesGuard.compactNudge'), 0)).toBe(true)
  expect(valid(row('rulesGuard.compactNudge'), 1.5)).toBe(false)
})
test('rowsFrom: counts and section order', () => {
  const exp = EXPERIMENTAL
  const rows = rowsFrom(DESCRIBE, exp)
  expect(rows.filter(r => r.section === 'RULES GUARD')).toHaveLength(36)
  const e = rows.filter(r => r.section === 'EXPERIMENTAL')
  expect(e).toHaveLength(exp.length)
  expect(e.every(r => r.machineOnly)).toBe(true)
  expect(SMALL_TABLE.every(s => rows.some(r => r.path === s.path && r.section === s.section))).toBe(true)
  expect([...new Set(rows.map(r => r.section))]).toEqual(['STATUS LINE', 'EXPERIMENTAL', 'FOLIO', 'RULES GUARD'])
})
test('rowsFrom: stage from the current release', () => {
  const stage = (release: string) => Object.fromEntries(rowsFrom(DESCRIBE, EXPERIMENTAL, release).filter(r => r.section === 'EXPERIMENTAL').map(r => [r.path.slice(13), r.stage?.word]))
  expect(stage('v1.11.0')).toEqual({ baton: 'trial', bursar: 'new', chancery: 'trial', steward: 'proven', vigil: 'trial' })
  expect(stage('v1.12.3')).toEqual({ baton: 'trial', bursar: 'trial', chancery: 'proven', steward: 'proven', vigil: 'new' })
  // 1.10 sorts after 1.9 by number, not by text.
  expect(stage('v1.10.0')).toMatchObject({ baton: 'new', chancery: 'new', steward: 'proven' })
  expect(rowsFrom(DESCRIBE, EXPERIMENTAL, '').every(r => r.stage === undefined)).toBe(true)
  expect(row('experimental.steward').stage).toBeUndefined()
})

