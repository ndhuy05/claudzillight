import type { BodyProps } from './settings-layout'
import type { Row } from './settings-model'

export type Edit = { seq: number; path: string; value: unknown }
export type State = { sel: string; off: number; seq: number; edits: Edit[]; note: string | null }
export type Input = { dir: 'up' | 'down' | 'left' | 'right' } | { key: 'enter' | 'space' } | { click: { row: string; choice?: number } }

export const NOTE_LIST = 'Lists are file edits: click the path above to open it'

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b)
const choicesOf = (row: Row): unknown[] => (row.kind === 'bool' ? [true, false] : (row.choices ?? []))

export const live = (state: State, ack: number): State => (state.edits.some(e => e.seq <= ack) ? { ...state, edits: state.edits.filter(e => e.seq > ack) } : state)

export function shown(path: string, props: BodyProps, state: State): unknown {
  const edit = state.edits.findLast(e => e.path === path)
  if (edit) return edit.value
  return props.views[path]?.value ?? props.rows.find(r => r.path === path)?.default
}

export const pending = (props: BodyProps, state: State): Row[] =>
  props.rows.filter(r => r.applies === 'next session' && props.views[r.path] && !same(shown(r.path, props, state), props.views[r.path]?.start))

// The value one step from `value` for a number or choice row; undefined when it stays put.
function stepped(row: Row, value: unknown, by: 1 | -1, wrap = false): unknown {
  if (row.kind === 'number' && row.range) {
    const { min, max, step } = row.range
    const v = Number(value)
    if (by > 0) return v >= max ? undefined : Math.min(v + step, max)
    return v <= min ? undefined : Math.max(v - step, min)
  }
  const all = choicesOf(row)
  const at = all.findIndex(c => same(c, value))
  const to = wrap ? (at + by + all.length) % all.length : Math.min(Math.max(at + by, 0), all.length - 1)
  return to === at ? undefined : all[to]
}

export function step(props: BodyProps, state: State, input: Input): State {
  const row = (path: string) => props.rows.find(r => r.path === path)
  const cur = row(state.sel)
  let next: State = { ...state, note: null }
  const set = (r: Row, value: unknown) => {
    if (value === undefined || same(value, shown(r.path, props, state))) return
    next = { ...next, seq: next.seq + 1, edits: [...next.edits, { seq: next.seq + 1, path: r.path, value }] }
  }
  if ('dir' in input && (input.dir === 'up' || input.dir === 'down')) {
    const at = props.rows.findIndex(r => r.path === state.sel)
    const to = props.rows[Math.min(Math.max(at + (input.dir === 'down' ? 1 : -1), 0), props.rows.length - 1)]
    if (to) next.sel = to.path
  } else if (cur && 'dir' in input) {
    if (cur.kind === 'list') next.note = NOTE_LIST
    else set(cur, stepped(cur, shown(cur.path, props, state), input.dir === 'right' ? 1 : -1))
  } else if (cur && 'key' in input) {
    if (cur.kind === 'list') next.note = input.key === 'enter' ? NOTE_LIST : null
    else if (cur.kind === 'bool' || cur.kind === 'choice') set(cur, stepped(cur, shown(cur.path, props, state), 1, true))
  } else if ('click' in input) {
    const target = row(input.click.row)
    if (target) {
      const { choice } = input.click
      next.sel = target.path
      if (choice !== undefined) {
        if (target.kind === 'number') { if (target.path === state.sel) set(target, stepped(target, shown(target.path, props, state), 1)) }
        else if (target.kind !== 'list') set(target, choicesOf(target)[choice])
      }
    }
  }
  return next
}
