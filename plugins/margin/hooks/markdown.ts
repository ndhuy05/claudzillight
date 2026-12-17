// Markdown as one-row pieces any capped or scrolled list can hold: rows of styled spans, and fence lines for the
// engine's `Code`. Draws headings, lists, bold, italic, strikethrough, code spans, links, backslash escapes, fences
// and tables; anything else as text.
// shortcut: widths count characters, not cells; CJK and emoji take two. Upgrade: string-width.

type Style = { bold?: boolean; italic?: boolean; strike?: boolean; code?: boolean; href?: string }
export type MdSpan = Style & { text: string }
export type MdRow = { indent: number; spans: MdSpan[] } | { code: string; language?: string }

// No backtick after the opening ``` : "```foo``` bar" is inline code, not a fence.
const FENCE = /^\s*(`{3,}(?!.*`)|~{3,})\s*(\S*)/
// A fence closes on its own marker, at least as long, with no info string.
const closes = (open: string, line: string) => {
  const m = FENCE.exec(line)
  return !!m && m[1]![0] === open[0] && m[1]!.length >= open.length && !m[2]
}
const ITEM = /^(\s*)([-*+]|\d+[.)])\s+(.*)$/
const same = (a: Style, b: Style) =>
  a.bold === b.bold && a.italic === b.italic && a.strike === b.strike && a.code === b.code && a.href === b.href

// A body can link anywhere: only http(s), and within the engine's 2048 characters, as a longer link refuses the pane.
const linkable = (href: string) => {
  try {
    return /^https?:\/\//i.test(href) && encodeURI(href).length <= 2048
  } catch {
    return false
  }
}

// A backslash before ASCII punctuation draws that character as text, as in CommonMark. A code span opens and
// closes on backtick runs of one length, and keeps its backslashes.
const MARK =
  /\\([!-/:-@[-`{-~])|(`+)(.+?)\2(?!`)|\*\*\*(.+?)\*\*\*|\*\*(.+?)\*\*|~~(.+?)~~|\[([^\]]+)\]\(([^)\s]+)\)|(?<![\w*])\*(?!\s)([^*]+?)\*(?![\w*])/g

// Words with their style; `glue`: no space before it, as in "(`a.ts`)".
const words = (text: string, base: Style) => {
  const out: { text: string; style: Style; glue: boolean }[] = []
  let space = true
  const push = (part: string, style: Style) => {
    for (const piece of part.split(/(\s+)/)) {
      if (/^\s+$/.test(piece)) space = true
      else if (piece) out.push({ text: piece, style: { ...base, ...style }, glue: !space }), (space = false)
    }
  }
  let at = 0
  for (const m of text.matchAll(MARK)) {
    push(text.slice(at, m.index), {})
    if (m[1] !== undefined) push(m[1], {})
    else if (m[2] !== undefined) push(m[3]!, { code: true })
    else if (m[4] !== undefined) push(m[4], { bold: true, italic: true })
    else if (m[5] !== undefined) push(m[5], { bold: true })
    else if (m[6] !== undefined) push(m[6], { strike: true })
    else if (m[7] !== undefined) push(m[7], linkable(m[8]!) ? { href: m[8] } : {})
    else push(m[9]!, { italic: true })
    at = m.index! + m[0].length
  }
  push(text.slice(at), {})
  return out
}

// Packs words into rows `room` wide: glued words stay together, a unit wider than a row is broken.
const wrap = (text: string, base: Style, room: number): MdSpan[][] => {
  const units: { text: string; style: Style }[][] = []
  for (const w of words(text, base)) {
    if (w.glue && units.length) units.at(-1)!.push(w)
    else units.push([w])
  }
  const rows: MdSpan[][] = []
  let row: MdSpan[] = []
  let used = 0
  const add = (text: string, style: Style) => {
    const last = row.at(-1)
    if (last && same(last, style)) last.text += text
    else row.push({ ...style, text })
    used += text.length
  }
  const flush = () => (rows.push(row), (row = []), (used = 0))
  for (const unit of units) {
    const width = unit.reduce((n, w) => n + w.text.length, 0)
    if (used && used + 1 + width > room) flush()
    // The space takes the style both sides share, so a link or code span spans its words.
    if (used) add(' ', same(row.at(-1)!, unit[0]!.style) ? unit[0]!.style : {})
    for (const w of unit)
      for (let rest = w.text; rest; ) {
        if (used >= room) flush()
        const piece = rest.slice(0, room - used)
        add(piece, w.style)
        rest = rest.slice(piece.length)
      }
  }
  if (row.length) flush()
  return rows
}

// `\|` is a pipe inside a cell, code spans included, as on GitHub.
const cells = (line: string) =>
  line
    .trim()
    .replace(/^\||(?<!\\)\|$/g, '')
    .split(/(?<!\\)\|/)
    .map(c => c.trim().replace(/\\\|/g, '|'))
// Outer pipes are optional; a pipe-less `---` stays a paragraph line.
const DELIM = /^\s*\|?\s*:?-+:?\s*(\|\s*:?-+:?\s*)*\|?\s*$/
const tableAt = (lines: string[], i: number) => lines[i]!.includes('|') && i + 1 < lines.length && lines[i + 1]!.includes('|') && DELIM.test(lines[i + 1]!)

const drawn = (spans: MdSpan[]) => spans.reduce((n, s) => n + s.text.length, 0)

const MIN = 28
const MAX = 48
const FLOOR = 16
const EXTRA = 3

// Long columns (natural > MIN) share the room the short ones leave, by text length `len`; cap is min(natural, MAX).
const longCols = (natural: number[]) => natural.flatMap((n, c) => (n > MIN ? [c] : []))
const roomFor = (natural: number[], width: number) =>
  width - (natural.length > 1 ? 2 * natural.length - 1 : 0) - natural.reduce((n, w) => n + (w > MIN ? 0 : w), 0)
// Hands out `spare` among long columns under their cap, by text length, until a round adds nothing.
const spread = (w: number[], natural: number[], len: number[], spare: number) => {
  while (spare > 0) {
    const open = longCols(natural).filter(c => w[c]! < Math.min(natural[c]!, MAX))
    const total = open.reduce((n, c) => n + len[c]!, 0)
    let given = 0
    for (const c of open) {
      const add = Math.min(Math.min(natural[c]!, MAX) - w[c]!, Math.floor((spare * len[c]!) / total))
      w[c] = w[c]! + add
      given += add
    }
    if (!given) return w
    spare -= given
  }
  return w
}

// Step 5 widths: short columns unwrapped, long ones clamped to MIN..cap. They may overflow the room.
const scrollWidths = (natural: number[], len: number[], width: number): number[] => {
  const long = longCols(natural)
  const room = roomFor(natural, width)
  const total = long.reduce((n, c) => n + len[c]!, 0)
  const w = natural.map((n, c) =>
    long.includes(c) ? Math.min(Math.min(n, MAX), Math.max(MIN, Math.floor((room * len[c]!) / total))) : n,
  )
  return spread(w, natural, len, room - long.reduce((n, c) => n + w[c]!, 0))
}

// Step 7 widths: long columns share the room, none under FLOOR. Undefined when there is none, or the room is too small.
const fitWidths = (natural: number[], len: number[], width: number): number[] | undefined => {
  const long = longCols(natural)
  const room = roomFor(natural, width)
  if (!long.length || room < FLOOR * long.length) return undefined
  const w = [...natural]
  const fixed = new Set<number>()
  for (;;) {
    const pool = long.filter(c => !fixed.has(c))
    const total = pool.reduce((n, c) => n + len[c]!, 0)
    const share = (c: number) => Math.floor(((room - FLOOR * fixed.size) * len[c]!) / total)
    const low = pool.filter(c => share(c) < FLOOR)
    if (!low.length) {
      for (const c of pool) w[c] = Math.min(share(c), Math.min(natural[c]!, MAX))
      break
    }
    for (const c of low) fixed.add(c)
  }
  for (const c of fixed) w[c] = FLOOR
  return spread(w, natural, len, room - long.reduce((n, c) => n + w[c]!, 0))
}

// A table that fits `width` draws as a grid: bold header, a rule under it, the first column split off by a bar.
// A long cell wraps inside its column; a table too wide even then draws as a list.
const tableRows = (lines: string[], at: number[], width: number): [MdRow, number][] => {
  const head = cells(lines[0]!)
  const body = lines.slice(2).map(cells)
  const draw = (row: string[], base: Style) => head.map((_, i) => wrap(row[i] ?? '', base, Infinity)[0] ?? [])
  const cellsGrid = [draw(head, { bold: true }), ...body.map(r => draw(r, {}))]
  const natural = head.map((_, c) => cellsGrid.reduce((m, r) => Math.max(m, drawn(r[c]!)), 0))
  const len = head.map((_, c) => cellsGrid.reduce((n, r) => n + drawn(r[c]!), 0))
  const seps = head.length > 1 ? 2 * head.length - 1 : 0
  const line = (spans: MdSpan[], n: number): [MdRow, number] => [{ indent: 0, spans }, n]
  const marks = cells(lines[1]!)
  const sum = (w: number[]) => w.reduce((n, x) => n + x, 0) + seps
  const grid = (widths: number[]): [MdRow, number][] => {
    const row = (cols: MdSpan[][], n: number) =>
      line(
        cols.flatMap((spans, c) => {
          const pad = widths[c]! - drawn(spans)
          const m = marks[c] ?? ''
          // An odd centering gap puts the extra space on the right.
          const before = m.endsWith(':') ? (m.startsWith(':') ? pad >> 1 : pad) : 0
          return [
            ...(c ? [{ text: c === 1 ? ' │ ' : '  ' }] : []),
            ...(before ? [{ text: ' '.repeat(before) }] : []),
            ...spans,
            ...(pad > before ? [{ text: ' '.repeat(pad - before) }] : []),
          ]
        }),
        n,
      )
    // A row is as tall as its tallest cell; the rest pad with blank lines.
    const lined = (r: string[], base: Style, n: number) => {
      const wrapped = head.map((_, c) => {
        const w = wrap(r[c] ?? '', base, widths[c]!)
        return w.length ? w : [[]]
      })
      const tall = Math.max(...wrapped.map(w => w.length))
      return Array.from({ length: tall }, (_, i) => row(wrapped.map(w => w[i] ?? []), n))
    }
    const total = sum(widths)
    const rule = head.length > 1 ? '─'.repeat(widths[0]! + 1) + '┼' + '─'.repeat(total - widths[0]! - 2) : '─'.repeat(total)
    const rows = body.map((r, k) => lined(r, {}, at[k + 2]!))
    // A body row that wraps leaves a blank row after it, so rows stay apart.
    const apart = rows.some(r => r.length > 1)
    return [
      ...lined(head, { bold: true }, at[0]!),
      line([{ text: rule }], at[1]!),
      ...rows.flatMap((r, k) => (apart && k ? [row(head.map(() => []), at[k + 1]!), ...r] : r)),
    ]
  }
  if (sum(natural) <= width) return grid(natural)
  const scroll = scrollWidths(natural, len, width)
  if (sum(scroll) <= width) return grid(scroll)
  const fit = fitWidths(natural, len, width)
  if (fit && (head.length === 1 || grid(fit).length - (grid(scroll).length + 1) <= EXTRA)) return grid(fit)
  // Marks don't nest: a cell with its own keeps them, unbolded.
  const bold = (c: string) => (c && c.search(MARK) < 0 ? `**${c}**` : c)
  // A table that does not fit reads as one entry per data row: the first cell bold, the rest as `name: value`.
  const texts: [string, number][] = body.length
    ? body.map((r, k) => {
        const rest = head.flatMap((name, i) => (i && r[i] ? [name ? `${name}: ${r[i]}` : r[i]!] : []))
        return [bold(r[0] ?? '') + (rest.length ? ` — ${rest.join(' · ')}` : ''), at[k + 2]!]
      })
    : [[head.filter(Boolean).map(bold).join(' · '), at[0]!]]
  return texts.flatMap(([text, n]) => wrap(text, {}, Math.max(1, width)).map(spans => line(spans, n)))
}

// One block's rows, each with the source line it starts at: a fence's lines as code; else headings, list items and paragraphs, each wrapped.
const blockRows = (lines: string[], at: number[], width: number): [MdRow, number][] => {
  const fence = FENCE.exec(lines[0]!)
  if (fence) {
    const body = lines.slice(1)
    if (body.length && closes(fence[1]!, body.at(-1)!)) body.pop()
    return body.map((code, i) => [{ code, ...(fence[2] ? { language: fence[2] } : {}) }, at[i + 1]!])
  }
  if (tableAt(lines, 0)) return tableRows(lines, at, width)
  // A table may start mid-block, right under a paragraph.
  const start = lines.findIndex((_, i) => i > 0 && tableAt(lines, i))
  if (start > 0) return [...blockRows(lines.slice(0, start), at.slice(0, start), width), ...blockRows(lines.slice(start), at.slice(start), width)]
  const items: { lead: number; marker: string; text: string; style: Style; line: number }[] = []
  lines.forEach((raw, k) => {
    const line = raw.replace(/^\s*>\s?/, '')
    const heading = /^#{1,6}\s+(.*)$/.exec(line)
    const item = ITEM.exec(line)
    const last = items.at(-1)
    if (heading) items.push({ lead: 0, marker: '', text: heading[1]!, style: { bold: true }, line: at[k]! })
    else if (item) items.push({ lead: item[1]!.length, marker: `${item[2]} `, text: item[3]!, style: {}, line: at[k]! })
    else if (last && !last.style.bold) last.text += ` ${line.trim()}`
    else items.push({ lead: 0, marker: '', text: line.trim(), style: {}, line: at[k]! })
  })
  return items.flatMap(it =>
    wrap(it.text, it.style, Math.max(1, width - it.lead - it.marker.length)).map((spans, i): [MdRow, number] => [
      i ? { indent: it.lead + it.marker.length, spans } : { indent: it.lead, spans: it.marker ? [{ text: it.marker }, ...spans] : spans },
      it.line,
    ]),
  )
}

// Rows of `md` at `width`: blocks split at blank lines, never inside a fence, a blank row between those that draw.
// An HTML comment reads as blank, as GitHub hides it. Only one that opens a line: mid-line it stays text.
// `lines[i]` is row i's source line index; a blank row between blocks takes the row above's.
export function mdLayout(md: string, width: number): { rows: MdRow[]; lines: number[] } {
  const blocks: { lines: string[]; at: number[] }[] = []
  let cur: string[] = []
  let at: number[] = []
  let fence = ''
  let comment = false
  const end = () => {
    if (cur.length) blocks.push({ lines: cur, at })
    cur = []
    at = []
  }
  // Tab and newline are the only control characters the engine draws.
  md.replace(/\r/g, '').replace(/[\x00-\x08\x0b-\x1f\x7f]/g, ' ').split('\n').forEach((line, n) => {
    const open = FENCE.exec(line)
    if (fence) {
      cur.push(line), at.push(n)
      if (closes(fence, line)) end(), (fence = '')
    } else if (comment) comment = !line.includes('-->')
    // A fence is its own block, even with no blank line around it.
    else if (open) {
      end()
      cur.push(line), at.push(n)
      fence = open[1]!
    } else if (/^\s*<!--/.test(line) && !/-->/.test(line)) {
      comment = true
      end()
    } else if (line.trim() && !/^\s*<!--.*-->\s*$/.test(line)) cur.push(line), at.push(n)
    else end()
  })
  end()
  const rows: MdRow[] = []
  const lines: number[] = []
  for (const block of blocks) {
    const got = blockRows(block.lines, block.at, width)
    if (!got.length) continue
    if (rows.length) rows.push({ indent: 0, spans: [] }), lines.push(lines.at(-1)!)
    for (const [row, line] of got) rows.push(row), lines.push(line)
  }
  return { rows, lines }
}

export const mdRows = (md: string, width: number): MdRow[] => mdLayout(md, width).rows

// The first row of the last item or block starting at or above source line `line`.
export function mdTopFor(lines: readonly number[], line: number): number {
  let top = 0
  for (let i = 0; i < lines.length && lines[i]! <= line; i++) if (lines[i] !== lines[top]) top = i
  return top
}
