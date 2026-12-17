import { cells } from './prompt'

export type Span = { text: string; changed: boolean }
// block: change block id, counted from 0 across the fence. Undefined on context rows.
export type Row = { left?: Span[]; right?: Span[]; block?: number }
export type Hunk = { label: string; rows: Row[] }

// eslint-disable-next-line no-control-regex
const CONTROLS = /[\x00-\x08\x0b-\x1f\x7f-\x9f]/g
// eslint-disable-next-line no-control-regex
const SGR = /\x1b\[[0-9;]*m/g
const HEADER = /^(?:diff --git|index |new file mode|deleted file mode|old mode|new mode|similarity index|dissimilarity index|rename from|rename to|copy from|copy to|\\)/
const KNOWN = /^(?: |\+|-|@@)/
// Claude writes a bare ... or … for skipped lines; a real diff never has one, so it breaks hunks like @@.
const ELIDED = /^(?:\.\.\.|…)$/
// Claude writes a # line to name the file; a real diff never has one, so it starts a hunk labelled with its text.
const LABEL = /^#+\s*(.*)$/

export function wholeSpans(text: string): Span[] {
  const indent = /^\s*/.exec(text)![0]
  const rest = text.slice(indent.length)
  return [...(indent ? [{ text: indent, changed: false }] : []), ...(rest ? [{ text: rest, changed: true }] : [])]
}

const plain = (text: string): Span[] => (text ? [{ text, changed: false }] : [])

const RUN = /[\p{L}\p{M}\p{N}_]+|\s+|[^\p{L}\p{M}\p{N}_\s]+/gu
const MAX_RUNS = 300
const isSpace = (run: string) => /^\s/.test(run)

function lcsMatched(a: string[], b: string[]): [boolean[], boolean[]] {
  const w = b.length + 1
  const t = new Uint16Array((a.length + 1) * w)
  for (let i = a.length - 1; i >= 0; i--)
    for (let j = b.length - 1; j >= 0; j--)
      t[i * w + j] = a[i] === b[j] ? t[(i + 1) * w + j + 1]! + 1 : Math.max(t[(i + 1) * w + j]!, t[i * w + j + 1]!)
  const ma = a.map(() => false), mb = b.map(() => false)
  for (let i = 0, j = 0; i < a.length && j < b.length;) {
    if (a[i] === b[j]) { ma[i++] = mb[j++] = true }
    else if (t[(i + 1) * w + j]! >= t[i * w + j + 1]!) i++
    else j++
  }
  return [ma, mb]
}

function toSpans(indent: string, runs: string[], same: boolean[]): Span[] {
  const out: Span[] = []
  const push = (text: string, changed: boolean) => {
    const last = out[out.length - 1]
    if (last && last.changed === changed) out[out.length - 1] = { text: last.text + text, changed }
    else if (text) out.push({ text, changed })
  }
  push(indent, false)
  runs.forEach((run, i) => {
    const bridge = isSpace(run) && i > 0 && i < runs.length - 1 && !same[i - 1] && !same[i + 1]
    // A changed space that touches unchanged text stays plain, so shading never ends in a blank cell.
    const edge = isSpace(run) && (same[i - 1] === true || same[i + 1] === true)
    push(run, (!same[i] && !edge) || bridge)
  })
  return out
}

export function shadePair(a: string, b: string): [Span[], Span[]] {
  const ia = /^\s*/.exec(a)![0], ib = /^\s*/.exec(b)![0]
  const ra = a.slice(ia.length).match(RUN) ?? [], rb = b.slice(ib.length).match(RUN) ?? []
  let head = 0
  while (head < ra.length && head < rb.length && ra[head] === rb[head]) head++
  let tail = 0
  while (tail < ra.length - head && tail < rb.length - head && ra[ra.length - 1 - tail] === rb[rb.length - 1 - tail]) tail++
  const midA = ra.slice(head, ra.length - tail), midB = rb.slice(head, rb.length - tail)
  const long = midA.length > MAX_RUNS || midB.length > MAX_RUNS
  const [ma, mb] = long ? [midA.map(() => false), midB.map(() => false)] : lcsMatched(midA, midB)
  const sameA = [...ra.slice(0, head).map(() => true), ...ma, ...ra.slice(ra.length - tail).map(() => true)]
  const sameB = [...rb.slice(0, head).map(() => true), ...mb, ...rb.slice(rb.length - tail).map(() => true)]
  if (!long) {
    const len = (runs: string[], same: boolean[]) => runs.reduce((n, r, i) => n + (same[i] && !isSpace(r) ? r.length : 0), 0)
    const M = len(ra, sameA)
    const T = [...ra, ...rb].reduce((n, r) => n + (isSpace(r) ? 0 : r.length), 0)
    if (5 * M < T) return [wholeSpans(a), wholeSpans(b)]
  }
  return [toSpans(ia, ra, sameA), toSpans(ib, rb, sameB)]
}

export function parseDiff(lang: string, body: string): Hunk[] | undefined {
  if (lang !== 'diff') return undefined
  const lines = body.split('\n').map(l => l.replace(SGR, '').replace(CONTROLS, ''))
  while (lines.length && !lines[lines.length - 1]!.trim()) lines.pop()
  if (lines.some(l => l.trim() && !KNOWN.test(l) && !HEADER.test(l) && !ELIDED.test(l) && !LABEL.test(l))) return undefined

  const hunks: Hunk[] = []
  let hunk: Hunk = { label: '', rows: [] }
  let removed: string[] = []
  let added: string[] = []
  let block = 0
  let kept = false
  const changed = new Set<Hunk>()

  const flush = () => {
    if (!removed.length && !added.length) return
    for (let i = 0; i < Math.max(removed.length, added.length); i++) {
      const l = removed[i], r = added[i]
      const [ls, rs] = l !== undefined && r !== undefined ? shadePair(l, r) : []
      hunk.rows.push({
        ...(l !== undefined && { left: ls ?? wholeSpans(l) }),
        ...(r !== undefined && { right: rs ?? wholeSpans(r) }),
        block,
      })
    }
    changed.add(hunk)
    block++
    removed = []
    added = []
  }
  const close = () => {
    flush()
    const blank = (r: Row) => r.block === undefined && !r.left?.length
    while (hunk.rows.length && blank(hunk.rows[0]!)) hunk.rows.shift()
    while (hunk.rows.length && blank(hunk.rows[hunk.rows.length - 1]!)) hunk.rows.pop()
    if (hunk.rows.length) hunks.push(hunk)
  }

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]!
    if (line.startsWith('@@') || ELIDED.test(line) || LABEL.test(line)) {
      // A # line names a new file, so a ---/+++ pair right after it is that file's header.
      kept = !LABEL.test(line)
      close()
      hunk = { label: (/^@@.*?@@\s*(.*)$/.exec(line) ?? LABEL.exec(line))?.[1]?.trim() ?? '', rows: [] }
    } else if (HEADER.test(line)) {
      continue
    } else if (
      line.startsWith('---') && lines[i + 1]?.startsWith('+++') &&
      (!kept || lines[i + 2]?.startsWith('@@'))
    ) {
      i++
    } else if (line.startsWith('-')) {
      kept = true
      if (added.length) flush()
      removed.push(line.slice(1))
    } else if (line.startsWith('+')) {
      kept = true
      added.push(line.slice(1))
    } else {
      kept = true
      flush()
      const ctx = plain(line.slice(1))
      hunk.rows.push({ left: ctx, right: ctx })
    }
  }
  close()
  return hunks.length && hunks.every(h => changed.has(h)) ? hunks : undefined
}

export type Layout = 'pair' | 'before' | 'after' | 'stack'
const STACK_BELOW = 90

const BOX = /[─-╿]/
const flat = (spans: Span[] | undefined) => spans?.map(s => s.text).join('').replace(/\t/g, '  ') ?? ''
const wide = (spans: Span[] | undefined, width: number) => cells(flat(spans)) > width
const art = (spans: Span[] | undefined, width: number) => BOX.test(flat(spans)) && wide(spans, width)

// inner: text widths of the Before and After cards side by side; full: a stacked card's.
export function layoutOf(hunk: Hunk, columns: number, inner: [number, number], full: number): Layout {
  const changed = hunk.rows.filter(r => r.block !== undefined)
  const left = changed.some(r => r.left)
  const right = changed.some(r => r.right)
  if (!right) return 'before'
  if (!left) return 'after'
  const over = (test: typeof wide) => hunk.rows.some(r => test(r.left, inner[0]) || test(r.right, inner[1]))
  // A wrapped line reads as two, so a hunk stacks when that ends the wrap; wrapped box art breaks apart, so it always stacks.
  const fits = !hunk.rows.some(r => wide(r.left, full) || wide(r.right, full))
  return columns < STACK_BELOW || over(art) || (fits && over(wide)) ? 'stack' : 'pair'
}

export function pairWidths(room: number): [number, number] {
  const left = Math.floor((room - 3) / 2)
  return [left, room - 3 - left]
}
