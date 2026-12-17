import { expect, test } from 'claude-code/testing'

import { DESCRIBE, EXPERIMENTAL } from './settings-fixtures'
import { live, NOTE_LIST, pending, shown, step } from '../hooks/settings-keys'
import type { Input, State } from '../hooks/settings-keys'
import type { BodyProps, View } from '../hooks/settings-layout'
import { rowsFrom } from '../hooks/settings-model'

const rows = rowsFrom(DESCRIBE, EXPERIMENTAL)
const views = (over: Record<string, unknown> = {}) =>
  Object.fromEntries(rows.map(r => {
    const value = r.path in over ? over[r.path] : r.default
    return [r.path, { value, from: 'default', start: value, writes: '', link: '' } satisfies View]
  }))
const props = (over: Record<string, unknown> = {}): BodyProps => ({ rows, views: views(over), palette: { label: '', faint: '', muted: '', lit: '', card: '', fix: '' }, version: '', split: 10, saved: null, refused: null, ack: 0, wheel: { seq: 0, by: 0 } })
const at = (sel: string, o: Partial<State> = {}): State => ({ sel, off: 0, seq: 0, edits: [], note: null, ...o })
const go = (p: BodyProps, s: State, ...inputs: Input[]) => inputs.reduce((st, i) => step(p, st, i), s)
const kinds = (kind: string) => rows.filter(r => r.kind === kind)
const lastExp = rows.filter(r => r.section === 'EXPERIMENTAL').at(-1)?.path as string
const firstFolio = rows.find(r => r.section === 'FOLIO')?.path as string
const list = kinds('list')[0]?.path as string
const choice = kinds('choice').find(r => r.path.startsWith('rulesGuard'))?.path as string
const bool = 'folio.hideEditDiff'
const max = 'rulesGuard.subjectMax'

test('down from the last experimental row lands on the first folio row', () => {
  expect(step(props(), at(lastExp), { dir: 'down' }).sel).toBe(firstFolio)
  expect(step(props(), at(firstFolio), { dir: 'up' }).sel).toBe(lastExp)
})
test('right on the last choice stays', () => {
  const p = props({ [choice]: 'off' })
  expect(step(p, at(choice), { dir: 'right' }).edits).toEqual([])
})
test('right on a number at its maximum stays; above it left steps down', () => {
  expect(step(props({ [max]: 200 }), at(max), { dir: 'right' }).edits).toEqual([])
  const p = props({ [max]: 500 })
  expect(step(p, at(max), { dir: 'right' }).edits).toEqual([])
  expect(step(p, at(max), { dir: 'left' }).edits).toEqual([{ seq: 1, path: max, value: 499 }])
})
test('a bool: right is off, left is on, enter toggles', () => {
  expect(step(props(), at(bool), { dir: 'right' }).edits[0]?.value).toBe(false)
  expect(step(props({ [bool]: false }), at(bool), { dir: 'left' }).edits[0]?.value).toBe(true)
  expect(step(props(), at(bool), { key: 'space' }).edits[0]?.value).toBe(false)
})
test('enter on a list row sets the note; the next move clears it', () => {
  const s = step(props(), at(list), { key: 'enter' })
  expect(s.note).toBe(NOTE_LIST)
  expect(s.note).toBe('Lists are file edits: click the path above to open it')
  expect(step(props(), s, { dir: 'down' }).note).toBeNull()
  expect(step(props(), at(list), { dir: 'left' }).note).toBe(NOTE_LIST)
})
test('clicks select, set a choice, and step the selected number', () => {
  const p = props()
  expect(step(p, at(bool), { click: { row: max } }).sel).toBe(max)
  expect(step(p, at(bool), { click: { row: choice, choice: 1 } })).toMatchObject({ sel: choice, edits: [{ path: choice, value: p.rows.find(r => r.path === choice)?.choices?.[1] }] })
  expect(step(p, at(max), { click: { row: max, choice: 0 } }).edits).toEqual([{ seq: 1, path: max, value: 51 }])
  expect(step(p, at(bool), { click: { row: max, choice: 0 } }).edits).toEqual([])
})
test('two edits post together; live drops the acknowledged; shown follows', () => {
  const p = props()
  const two = go(p, at(bool), { dir: 'right' }, { click: { row: max } }, { click: { row: max, choice: 0 } })
  expect(two.edits.map(e => e.path)).toEqual([bool, max])
  expect(live(two, 1).edits.map(e => e.path)).toEqual([max])
  expect(shown(max, p, two)).toBe(51)
  expect(shown(max, p, live(two, 2))).toBe(50)
  expect(shown(bool, p, live(two, 1))).toBe(true)
})
test('pending lists a changed next-session row and drops it when changed back', () => {
  const p = props()
  expect(pending(p, at(bool))).toEqual([])
  const s = step(p, at(bool), { dir: 'right' })
  expect(pending(p, s).map(r => r.path)).toEqual([bool])
  expect(pending(p, step(p, s, { dir: 'left' }))).toEqual([])
  expect(pending(p, step(p, at(max), { dir: 'right' }))).toEqual([])
})
