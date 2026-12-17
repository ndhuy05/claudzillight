import { SECTIONS } from './settings-model'
import type { Layer, Row, Section } from './settings-model'

export type View = { value: unknown; from: Layer | 'default'; start: unknown; writes: string; link: string }
export type BodyProps = {
  rows: Row[]
  views: Record<string, View>
  palette: { label: string; faint: string; muted: string; lit: string; card: string; fix: string }
  version: string
  split: number
  saved: string | null
  refused: string | null
  ack: number
  // Wheel rows not yet drawn, under a new `seq` per render that carries them; `at`: the body cell the pointer was on.
  wheel: { seq: number; by: number; at?: { column: number; row: number } }
  // Keys the hook took in a docked pane, where the Client holds no keys: each applied once, by its seq.
  keys: { seq: number; list: { seq: number; input: 'up' | 'down' | 'left' | 'right' | 'enter' | 'space' }[] }
}
export type Entry = { kind: 'title'; section: string } | { kind: 'gap' } | { kind: 'rule' } | { kind: 'row'; row: Row }
// `plain`: the terminal's own colour, as margin draws its list text.
export type Style = 'label' | 'claude' | 'text' | 'plain' | 'faint' | 'muted' | 'warning' | 'success' | 'fix'
export type Span = { text: string; col: number; style: Style; bold?: boolean; choice?: number }
export type RowLayout = { text: string; spans: Span[] }

export const NAME_COL = 2
export const STAGE_COL = 13
const STAGE_W = 6
const STAGE_STYLE = { new: 'fix', trial: 'warning', proven: 'success' } as const
// The widest value cell, `‹ 1000000 ›`: a narrow row moves its values left to keep it.
const VALUE_W = 11
export const HINTS = ['↑↓ move', '←→ change', '⏎ toggle', 'esc close']
export const FOOTER = HINTS.join('  ')
export const CARD: Record<Section, string> = {
  'STATUS LINE': 'The rows under the prompt box: model, context, usage limits, git and the session.',
  EXPERIMENTAL: 'Features still being tried out. Each row turns one on or off.',
  FOLIO: 'How tool calls and edits are drawn in the chat.',
  'RULES GUARD': "Checks on Claude's git commands, commits and replies, and how firmly each one acts.",
}

// The pane's width less 1 cell each side, as margin pads its panes (margin kit.tsx PAD).
export const block = (columns: number) => ({ left: 1, width: Math.max(0, columns - 2) })

export function entries(rows: Row[]): Entry[] {
  const out: Entry[] = []
  for (const section of SECTIONS) {
    const own = rows.filter(r => r.section === section)
    if (!own.length) continue
    if (out.length) out.push({ kind: 'gap' }, { kind: 'rule' })
    out.push({ kind: 'title', section }, ...own.map((row): Entry => ({ kind: 'row', row })))
  }
  return out
}

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b)
export const isChanged = (view: View) => !same(view.value, view.start)
export const isPending = (row: Row, view: View) => isChanged(view) && row.applies === 'next session'

const label = (v: unknown) => (v === true ? 'on' : v === false ? 'off' : String(v))
const choicesOf = (row: Row): unknown[] => (row.kind === 'bool' ? [true, false] : (row.choices ?? []))
const nameOf = (row: Row) => row.path.slice(row.path.lastIndexOf('.') + 1)

// Cells a row's choices take at 2-cell gaps.
const tightOf = (row: Row) => choicesOf(row).reduce((n: number, c, i) => n + label(c).length + (i ? 2 : 0), 0)

// One value column for all rows: 2 cells past the longest name, or past the stage word on an experiment row
// while every row's choices still fit past it in `width`; narrower, the stage words go.
export function valueColOf(rows: Row[], width = Infinity) {
  const past = (staged: boolean) => Math.max(0, ...rows.map(r => (staged && r.stage ? STAGE_COL + STAGE_W : NAME_COL + nameOf(r).length))) + 2
  const col = past(true)
  return rows.every(r => tightOf(r) <= width - 2 - col) ? col : past(false)
}

// Lays spans out on one line, cutting whatever passes `width`.
function compose(spans: Span[], width: number): RowLayout {
  let text = ''
  const kept: Span[] = []
  for (const s of [...spans].sort((a, b) => a.col - b.col)) {
    const room = width - s.col
    if (room <= 0 || s.col < text.length) continue
    const cut = s.text.slice(0, room)
    text += ' '.repeat(s.col - text.length) + cut
    kept.push({ ...s, text: cut })
  }
  return { text, spans: kept }
}

export function rowLayout(row: Row, state: { value: unknown; start: unknown; selected: boolean; pending: boolean }, width: number, column: number): RowLayout {
  const { value, start, selected, pending } = state
  const changed = !same(value, start)
  const valueCol = Math.min(column, Math.max(NAME_COL + 2, width - 2 - VALUE_W))
  // The stage word sits between the name and the choices when both fit; a row without it keeps the full name room.
  const staged = row.stage && STAGE_COL + STAGE_W < valueCol ? row.stage : undefined
  const fits = (staged ? STAGE_COL : valueCol) - NAME_COL - 1
  const full = nameOf(row)
  const name: Span = { text: full.length <= fits ? full : `${full.slice(0, fits - 1)}…`, col: NAME_COL, style: 'plain' }
  const room = width - 3 - valueCol + 1
  const now: Style = pending ? 'warning' : selected ? 'claude' : 'text'
  // Spans, 1 or more, centred as one unit in the value area that starts at `from`.
  const centred = (parts: Omit<Span, 'col'>[], gap: number[], from = valueCol): Span[] => {
    const len = parts.reduce((n, p, i) => n + p.text.length + (gap[i] ?? 0), 0)
    let col = from + Math.max(0, Math.floor((width - 2 - from - len) / 2))
    return parts.map((p, i) => {
      const span = { ...p, col }
      col += p.text.length + (gap[i] ?? 0)
      return span
    })
  }
  let spans: Span[] = []
  if (row.kind === 'list') {
    spans = centred([{ text: 'edit file', style: 'faint' }], [])
  } else if (row.kind === 'number') {
    // Unselected, blanks hold the ‹ › cells, so selecting never shifts the row.
    const val = selected ? `‹ ${label(value)} ›` : `  ${label(value)}  `
    const parts: Omit<Span, 'col'>[] = [{ text: val, style: now, bold: true, choice: 0 }]
    const gaps = [2]
    if (row.range) {
      const range = `${row.range.min} to ${row.range.max}`
      // Sized for the widest in-range value and the start value too, so an edit never hides the range.
      const most = 4 + Math.max(`${row.range.min}`.length, `${row.range.max}`.length) + 2 + range.length + 2 + label(start).length
      if (most <= room) {
        parts.push({ text: range, style: 'faint' })
        if (changed) { gaps.push(2); parts.push({ text: label(start), style: 'muted' }) }
      }
    }
    const total = parts.reduce((n, p, i) => n + p.text.length + (gaps[i] ?? 0), 0)
    spans = centred(total > room ? parts.slice(0, 1) : parts, gaps)
  } else {
    const choices = choicesOf(row)
    const at = choices.findIndex(c => same(c, value))
    const from = choices.findIndex(c => same(c, start))
    const all = choices.map((c, i): Omit<Span, 'col'> => ({ text: label(c), choice: i, ...(i === at ? { style: now, bold: true } : { style: changed && i === from ? 'muted' : 'faint' }) }))
    const len = all.reduce((n, p) => n + p.text.length, 0)
    // The widest gap, 5 down to 2, that fits every choice in `cells`.
    const gapIn = (cells: number) => [5, 4, 3, 2].find(g => len + g * (all.length - 1) <= cells)
    // Too little room past the shared column: 2-cell gaps, ending where the other rows end, while that clears the row's own name by 2; else the current one alone.
    const gap = gapIn(room)
    const slide = width - 2 - tightOf(row)
    if (gap !== undefined) spans = centred(all, all.map(() => gap))
    else if (slide >= NAME_COL + full.length + 2) spans = centred(all, all.map(() => 2), slide)
    else spans = centred([at >= 0 ? (all[at] as Omit<Span, 'col'>) : { text: label(value), style: now, bold: true }], [])
  }
  const stage: Span[] = staged ? [{ text: staged.word, col: STAGE_COL, style: STAGE_STYLE[staged.word] }] : []
  return compose([name, ...stage, ...spans], width)
}

export const choiceAt = (layout: RowLayout, x: number): number | undefined =>
  layout.spans.find(s => s.choice !== undefined && x >= s.col && x < s.col + s.text.length)?.choice

const LABEL_W = 10
const NOTE_LIST = 'A list in a file replaces the default list, so copy every word you want to keep'

// Items that fit `room` whole, then `+N more`.
function fit(items: string[], room: number): string {
  let n = 0
  while (n < items.length) {
    const left = items.length - n - 1
    if (items.slice(0, n + 1).join(', ').length + (left ? `, +${left} more`.length : 0) > room) break
    n++
  }
  if (n === items.length) return items.join(', ')
  return (n ? items.slice(0, n).join(', ') + ', ' : '') + `+${items.length - n} more`
}

export function detailRows(row: Row, view: View, width: number): Array<{ label: string; text: string; link?: string }> {
  const out: Array<{ label: string; text: string; link?: string }> = []
  const list = row.kind === 'list'
  if (row.range) out.push({ label: 'range', text: `${row.range.min} to ${row.range.max}, step ${row.range.step}` })
  if (list) {
    const items = (Array.isArray(view.value) ? view.value : Array.isArray(row.default) ? row.default : []).map(String)
    out.push({ label: row.noun === 'phrase' ? 'phrases' : 'words', text: fit(items, Math.max(0, width - LABEL_W)) })
  } else {
    out.push({ label: 'default', text: label(row.default) })
  }
  out.push({ label: list ? 'edit in' : 'writes', text: view.writes, ...(view.link && { link: view.link }) })
  out.push({ label: 'applies', text: row.applies })
  if (row.stage) {
    const { word, since, defaultSince } = row.stage
    out.push({ label: 'stage', text: `${word}: since v${since}, ${defaultSince ? `on by default since v${defaultSince}` : 'off by default'}` })
  }
  if (row.machineOnly) out.push({ label: '', text: `Read only from ${view.writes}.` })
  if (view.from === 'shared') out.push({ label: '', text: 'Set in the shared file. An edit goes to the local file.' })
  if (list) out.push({ label: '', text: row.noun === 'phrase' ? NOTE_LIST.replace('word', 'phrase') : NOTE_LIST })
  return out
}

export const DETAIL_LABEL_W = LABEL_W

// Greedy word wrap into at most `max` lines; the last is cut with an ellipsis when text remains.
export function wrapLines(text: string, width: number, max = Infinity): string[] {
  const lines: string[] = []
  let cur = ''
  for (const w of text.split(/\s+/).filter(Boolean)) {
    if (cur && cur.length + 1 + w.length > width) { lines.push(cur); cur = w } else cur = cur ? `${cur} ${w}` : w
  }
  if (cur) lines.push(cur)
  if (lines.length <= max) return lines
  const kept = lines.slice(0, max)
  kept[max - 1] = `${(kept[max - 1] as string).slice(0, Math.max(0, width - 1))}…`
  return kept
}

// A card opens under its title, or above when its border and rows would pass the body's last row.
export const cardPlacement = (titleRow: number, cardRows: number, bodyRows: number): 'below' | 'above' =>
  titleRow + 1 + cardRows + 2 <= bodyRows ? 'below' : 'above'

export const cardWidth = (lines: string[], blockWidth: number) => Math.min(Math.floor(blockWidth * 0.75), Math.max(0, ...lines.map(l => l.length)) + 4)

export const clampSplit = (v: number, max: number) => Math.min(Math.max(0, v), max)

export const scrollTo = (off: number, index: number, height: number) => (index < off ? index : index >= off + height ? index - height + 1 : off)

// Scrolling up to a section's first row keeps its title in view.
export const scrollReveal = (all: Entry[], off: number, index: number, height: number) =>
  scrollTo(off, index < off && all[index - 1]?.kind === 'title' ? index - 1 : index, height)

export const NOTICE = 'applies next session'
const cut = (t: string, n: number) => (t.length <= n ? t : n > 0 ? `${t.slice(0, n - 1)}…` : '')

// Row 1: `Settings`, the notice centred from `col`, the version at the right; each is dropped when it would pass `width`.
export function header(width: number, version: string, pending: boolean): { title: string; notice: string; col: number; version: string } {
  const title = cut('Settings', width)
  const col = Math.max(title.length + 1, Math.floor((width - NOTICE.length) / 2))
  const notice = pending && col + NOTICE.length <= width ? NOTICE : ''
  const used = notice ? col + NOTICE.length : title.length
  return { title, notice, col, version: used + 1 + version.length <= width ? version : '' }
}

export const footer = (width: number, note: string) => cut(note, width)
