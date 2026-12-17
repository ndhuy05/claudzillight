// Markdown as one-row pieces any capped or scrolled list can hold: rows of styled spans, and fence lines for the
// engine's `Code`. Draws headings, lists, task boxes, quotes, rules, front matter, nested bold, italic (* or _), strikethrough,
// code spans, links, autolinks, backslash escapes, fences and tables; anything else as text.
// shortcut: widths count characters, not cells; CJK and emoji take two. Upgrade: string-width.

type Style = { bold?: boolean; italic?: boolean; strike?: boolean; code?: boolean; href?: string; file?: string }
// `whole`: a code span drawn on several rows keeps its full text on each piece.
export type MdSpan = Style & { text: string; whole?: string }
export type MdRow = { indent: number; spans: MdSpan[]; line?: 'head' | 'row'; level?: number; quote?: number } | { code: string; language?: string; card?: 'top' | 'body' | 'bottom'; id?: number; copy?: string }

// No backtick after the opening ``` : "```foo``` bar" is inline code, not a fence.
const FENCE = /^\s*(`{3,}(?!.*`)|~{3,})\s*(\S*)/
// A fence closes on its own marker, at least as long, with no info string.
const closes = (open: string, line: string) => {
  const m = FENCE.exec(line)
  return !!m && m[1]![0] === open[0] && m[1]!.length >= open.length && !m[2]
}
const RULE = /^\s*([-*_])(\s*\1){2,}\s*$/
const ITEM = /^(\s*)([-*+]|\d+[.)])\s+(.*)$/
const same = (a: Style, b: Style) =>
  a.bold === b.bold && a.italic === b.italic && a.strike === b.strike && a.code === b.code && a.href === b.href && a.file === b.file

// A body can link anywhere: only http(s), and within the engine's 2048 characters, as a longer link refuses the pane.
const linkable = (href: string) => {
  try {
    return /^https?:\/\//i.test(href) && encodeURI(href).length <= 2048
  } catch {
    return false
  }
}

// A link target that names a file: no scheme, not an anchor, not `//host`.
const fileTarget = (target: string) => !linkable(target) && !/^[a-z][a-z0-9+.-]*:/i.test(target) && !/^(#|\/\/)/.test(target)

// A backslash before ASCII punctuation draws that character as text, as in CommonMark. A code span opens and
// closes on backtick runs of one length, and keeps its backslashes.
// shortcut: a closer inside a code span ends the mark early, upgrade: a delimiter scanner
// shortcut: _ and __ marks over 1000 characters draw as text, so an unclosed opener scans at most that far; upgrade: a delimiter scanner
const MARK =
  /\\([!-/:-@[-`{-~])|(`+)([\s\S]+?)\2(?!`)|\*\*\*([\s\S]+?)\*\*\*|\*\*([\s\S]+?)\*\*|~~([\s\S]+?)~~|\[([^\]]+)\]\((?:<([^<>]+)>|([^)\s]+))(?:\s+(?:"[^"]*"|'[^']*'))?\)|<(https?:\/\/[^\s<>]+)>|(?<![\p{L}\p{N}])__(?!\s)([\s\S]{1,1000}?)(?<!\s)__(?![\p{L}\p{N}])|(?<![\p{L}\p{N}])_(?!\s)([\s\S]{1,1000}?)(?<!\s)_(?![\p{L}\p{N}])|(?<![\w*])\*(?!\s)((?:\*\*[^*]+?\*\*|[^*])+?)\*(?![\w*])|(?<![\p{L}\p{N}])(https?:\/\/(?:[^\s<>\\]|\\(?!\n))+)/gu

// A bare URL stops before trailing punctuation, and before a closing bracket its text does not open.
const trimUrl = (url: string) => {
  for (;;) {
    const cut = /[.,:;!?]$/.test(url) || (url.endsWith(')') && !url.includes('(')) || (url.endsWith(']') && !url.includes('['))
    if (!cut) return url
    url = url.slice(0, -1)
  }
}

// A word's link and code span, by id: `wrap()` joins only words of one mark, so two code spans side by side stay two.
type Word = { text: string; style: Style; glue: boolean; link?: number; cid?: number; whole?: string }

// Words with their style; `glue`: no space before it, as in "(`a.ts`)". Marks recurse into their text; link text takes no autolinks.
const words = (text: string, base: Style, inLink = false) => {
  const out: Word[] = []
  let space = true
  let ids = 0
  const walk = (text: string, base: Style, inLink: boolean, link?: number) => {
    const push = (part: string, style: Style, mark: { link?: number; cid?: number; whole?: string } = {}) => {
      const pieces = part.split(/(\s+)/)
      pieces.forEach((raw, i) => {
        // A backslash right before a break is the marker; a code span keeps it.
        const piece = raw.endsWith('\\') && pieces[i + 1]?.startsWith('\n') ? raw.slice(0, -1) : raw
        if (/^\s+$/.test(piece)) {
          // A newline in a space run is a hard break, drawn by `wrap()` as the end of a row.
          if (piece.includes('\n')) out.push({ text: '\n', style: base, glue: false })
          space = true
        }
        else if (piece) out.push({ text: piece, style: { ...base, ...style }, glue: !space, link, ...mark }), (space = false)
      })
    }
    const inner = (part: string, style: Style) => walk(part, { ...base, ...style }, inLink, link)
    let at = 0
    for (const m of text.matchAll(MARK)) {
      push(text.slice(at, m.index), {})
      at = m.index! + m[0].length
      if (m[1] !== undefined) push(m[1], {})
      else if (m[2] !== undefined) {
        const whole = m[3]!.replace(/ ?\n/g, ' ')
        push(whole, { code: true }, { cid: ++ids, whole })
      }
      else if (m[4] !== undefined) inner(m[4], { bold: true, italic: true })
      else if (m[5] !== undefined) inner(m[5], { bold: true })
      else if (m[6] !== undefined) inner(m[6], { strike: true })
      else if (m[7] !== undefined) {
        const target = (m[8] ?? m[9])!
        // An image (`![`) keeps drawing as text.
        const mark = linkable(target) ? { href: target } : fileTarget(target) && text[m.index! - 1] !== '!' ? { file: target } : undefined
        walk(m[7], mark ? { ...base, ...mark } : base, true, mark ? ++ids : link)
      }
      else if (m[10] !== undefined || m[14] !== undefined) {
        const url = m[10] ?? trimUrl(m[14]!)
        if (inLink || !linkable(url) || /^https?:\/\/$/.test(url)) push(m[0], {})
        else push(url, { href: url }, { link: ++ids }), push(m[0].slice(m[10] !== undefined ? m[0].length : url.length), {})
      } else if (m[11] !== undefined) inner(m[11], { bold: true })
      else inner((m[12] ?? m[13])!, { italic: true })
    }
    push(text.slice(at), {})
  }
  walk(text, base, inLink)
  return out
}

// Packs words into rows `room` wide: glued words stay together, a unit wider than a row is broken.
const wrap = (text: string, base: Style, room: number): MdSpan[][] => {
  const units: Word[][] = []
  for (const w of words(text, base)) {
    if (w.glue && units.length) units.at(-1)!.push(w)
    else units.push([w])
  }
  type Piece = MdSpan & { link?: number; cid?: number }
  const rows: Piece[][] = []
  let row: Piece[] = []
  let used = 0
  const add = (text: string, style: Style, link?: number, cid?: number, whole?: string) => {
    const last = row.at(-1)
    if (last && same(last, style) && last.link === link && last.cid === cid) last.text += text
    else row.push({ ...style, text, link, cid, whole })
    used += text.length
  }
  const flush = () => (rows.push(row), (row = []), (used = 0))
  for (const unit of units) {
    if (unit[0]!.text === '\n') {
      if (row.length) flush()
      continue
    }
    const width = unit.reduce((n, w) => n + w.text.length, 0)
    if (used && used + 1 + width > room) flush()
    if (used) {
      // The space keeps the marks both sides share: emphasis always, code and link only within one span.
      const a = row.at(-1)!, b = unit[0]!
      const style: Style = {}
      if (a.bold && b.style.bold) style.bold = true
      if (a.italic && b.style.italic) style.italic = true
      if (a.strike && b.style.strike) style.strike = true
      const cid = a.cid && a.cid === b.cid ? a.cid : undefined
      const link = a.link && a.link === b.link ? a.link : undefined
      if (cid) style.code = true
      if (link) (style.href = a.href), (style.file = a.file)
      add(' ', style, link, cid, cid ? a.whole : undefined)
    }
    for (const w of unit)
      for (let rest = w.text; rest; ) {
        if (used >= room) flush()
        const piece = rest.slice(0, room - used)
        add(piece, w.style, w.link, w.cid, w.whole)
        rest = rest.slice(piece.length)
      }
  }
  if (row.length) flush()
  // A code span on several rows: each piece keeps the whole text, so a file lookup finds it.
  const seen = new Map<number, Set<Piece[]>>()
  for (const r of rows) for (const p of r) if (p.cid) seen.set(p.cid, (seen.get(p.cid) ?? new Set()).add(r))
  return rows.map(r => r.map(({ link: _l, cid, whole, ...p }) => (cid && seen.get(cid)!.size > 1 ? { ...p, whole } : p)))
}

// `\|` is a pipe inside a cell, code spans included, as on GitHub.
const cells = (line: string) =>
  line
    .trim()
    .replace(/^\||(?<!\\)\|$/g, '')
    .split(/(?<!\\)\|/)
    .map(c => c.trim().replace(/\\\|/g, '|'))
// Outer pipes are optional. A pipe-less `---` is a thematic break.
const DELIM = /^\s*\|?\s*:?-+:?\s*(\|\s*:?-+:?\s*)*\|?\s*$/
export const tableAt = (lines: string[], i: number) => lines[i]!.includes('|') && i + 1 < lines.length && lines[i + 1]!.includes('|') && DELIM.test(lines[i + 1]!)

const drawn = (spans: MdSpan[]) => spans.reduce((n, s) => n + s.text.length, 0)

/** Table layout: `max` caps a long column (default 48), `gap` sets the cells between columns after the first bar (default 2), `gapMax` lets a table that fits spread its gaps up to it (default `gap`), `bar: false` drops the bar after the first column, `apart` keeps a blank row between body rows. */
export type Fit = { max?: number; gap?: number; gapMax?: number; bar?: boolean; apart?: boolean }

const MIN = 28
const MAX = 48
const FLOOR = 16

// Long columns (natural > MIN) share the room the short ones leave, by text length `len`; cap is min(natural, max).
const longCols = (natural: number[]) => natural.flatMap((n, c) => (n > MIN ? [c] : []))
const roomFor = (natural: number[], width: number, seps: number) =>
  width - seps - natural.reduce((n, w) => n + (w > MIN ? 0 : w), 0)
// Hands out `spare` among long columns under their cap, by text length, until a round adds nothing.
const spread = (w: number[], natural: number[], len: number[], spare: number, max: number) => {
  while (spare > 0) {
    const open = longCols(natural).filter(c => w[c]! < Math.min(natural[c]!, max))
    const total = open.reduce((n, c) => n + len[c]!, 0)
    let given = 0
    for (const c of open) {
      const add = Math.min(Math.min(natural[c]!, max) - w[c]!, Math.floor((spare * len[c]!) / total))
      w[c] = w[c]! + add
      given += add
    }
    if (!given) return w
    spare -= given
  }
  return w
}

// Step 5 widths: short columns unwrapped, long ones clamped to MIN..cap. They may overflow the room.
const scrollWidths = (natural: number[], len: number[], width: number, max: number, seps: number): number[] => {
  const long = longCols(natural)
  const room = roomFor(natural, width, seps)
  const total = long.reduce((n, c) => n + len[c]!, 0)
  const w = natural.map((n, c) =>
    long.includes(c) ? Math.min(Math.min(n, max), Math.max(MIN, Math.floor((room * len[c]!) / total))) : n,
  )
  return spread(w, natural, len, room - long.reduce((n, c) => n + w[c]!, 0), max)
}

// Step 7 widths: long columns share the room, none under FLOOR. Undefined when there is none, or the room is too small.
const fitWidths = (natural: number[], len: number[], width: number, max: number, seps: number): number[] | undefined => {
  const long = longCols(natural)
  const room = roomFor(natural, width, seps)
  if (!long.length || room < FLOOR * long.length) return undefined
  const w = [...natural]
  const fixed = new Set<number>()
  for (;;) {
    const pool = long.filter(c => !fixed.has(c))
    const total = pool.reduce((n, c) => n + len[c]!, 0)
    const share = (c: number) => Math.floor(((room - FLOOR * fixed.size) * len[c]!) / total)
    const low = pool.filter(c => share(c) < FLOOR)
    if (!low.length) {
      for (const c of pool) w[c] = Math.min(share(c), Math.min(natural[c]!, max))
      break
    }
    for (const c of low) fixed.add(c)
  }
  for (const c of fixed) w[c] = FLOOR
  return spread(w, natural, len, room - long.reduce((n, c) => n + w[c]!, 0), max)
}

// A table that fits `width` draws as a grid: bold header, a rule under it, the first column split off by a bar.
// A long cell wraps inside its column; a table too wide even then, or taller wrapped than stacked, draws stacked.
const tableRows = (lines: string[], at: number[], width: number, { max = MAX, gap: gapCells = 2, gapMax = gapCells, bar = true, apart: spaced = false }: Fit): [MdRow, number][] => {
  const head = cells(lines[0]!)
  const body = lines.slice(2).map(cells)
  const draw = (row: string[], base: Style) => head.map((_, i) => wrap(row[i] ?? '', base, Infinity)[0] ?? [])
  const cellsGrid = [draw(head, { bold: true }), ...body.map(r => draw(r, {}))]
  const natural = head.map((_, c) => cellsGrid.reduce((m, r) => Math.max(m, drawn(r[c]!)), 0))
  const len = head.map((_, c) => cellsGrid.reduce((n, r) => n + drawn(r[c]!), 0))
  // The first separator is the 3-cell bar, or a plain gap with no bar.
  const sepsAt = (g: number) => (head.length > 1 ? (bar ? 3 + (head.length - 2) * g : (head.length - 1) * g) : 0)
  const seps = sepsAt(gapCells)
  const line = (spans: MdSpan[], n: number, mark?: 'head' | 'row'): [MdRow, number] => [{ indent: 0, spans, ...(mark && { line: mark }) }, n]
  const marks = cells(lines[1]!)
  const sum = (w: number[]) => w.reduce((n, x) => n + x, 0) + seps
  const grid = (widths: number[], g = gapCells, extra = 0): [MdRow, number][] => {
    const row = (cols: MdSpan[][], n: number, mark?: 'row') =>
      line(
        cols.flatMap((spans, c) => {
          // The rounding remainder trails the last column, whatever its alignment.
          const trail = c === widths.length - 1 ? extra : 0
          const pad = widths[c]! - trail - drawn(spans)
          const m = marks[c] ?? ''
          // An odd centering gap puts the extra space on the right.
          const before = m.endsWith(':') ? (m.startsWith(':') ? pad >> 1 : pad) : 0
          return [
            ...(c ? [{ text: c === 1 && bar ? ' │ ' : ' '.repeat(g) }] : []),
            ...(before ? [{ text: ' '.repeat(before) }] : []),
            ...spans,
            ...(pad + trail > before ? [{ text: ' '.repeat(pad + trail - before) }] : []),
          ]
        }),
        n,
        mark,
      )
    // A row is as tall as its tallest cell; the rest pad with blank lines.
    const lined = (r: string[], base: Style, n: number) => {
      const wrapped = head.map((_, c) => {
        const w = wrap(r[c] ?? '', base, widths[c]! - (c === widths.length - 1 ? extra : 0))
        return w.length ? w : [[]]
      })
      const tall = Math.max(...wrapped.map(w => w.length))
      return Array.from({ length: tall }, (_, i) => row(wrapped.map(w => w[i] ?? []), n))
    }
    const total = widths.reduce((n, x) => n + x, 0) + sepsAt(g)
    const rule = head.length > 1 && bar ? '─'.repeat(widths[0]! + 1) + '┼' + '─'.repeat(total - widths[0]! - 2) : '─'.repeat(total)
    const rows = body.map((r, k) => lined(r, {}, at[k + 2]!))
    // A body row that wraps leaves a blank row after it, so rows stay apart.
    const apart = spaced || rows.some(r => r.length > 1)
    return [
      ...lined(head, { bold: true }, at[0]!),
      line([{ text: rule }], at[1]!, 'head'),
      ...rows.flatMap((r, k) => (apart && k ? [row(head.map(() => []), at[k + 1]!, 'row'), ...r] : r)),
    ]
  }
  // A table that fits spreads its gaps evenly, between the min and `gapMax`.
  const gaps = head.length - (bar ? 2 : 1)
  const gapFor = (w: number[]) => (gaps > 0 ? Math.min(gapMax, Math.max(gapCells, Math.floor((width - sum(w) + gaps * gapCells) / gaps))) : gapCells)
  if (sum(natural) <= width) return grid(natural, gapFor(natural))
  // A wrapped column ends short of its width; with `gapMax` it shrinks to its widest line and the cells it frees widen the gaps.
  const tight = (w: number[]) => {
    if (gapMax <= gapCells) return grid(w)
    const t = w.map((x, c) =>
      Math.min(x, Math.max(0, ...[head, ...body].flatMap((r, k) => wrap(r[c] ?? '', k ? {} : { bold: true }, x).map(drawn)))),
    )
    const g = gapFor(t)
    // The rounding left over goes to the last column's padding, so the table reaches `width`; its lines keep their wrap.
    const rest = width - sum(t) - (sepsAt(g) - seps)
    const extra = g < gapMax && rest > 0 && rest < gaps ? rest : 0
    return grid(extra ? t.map((x, c) => (c === t.length - 1 ? x + extra : x)) : t, g, extra)
  }
  const scroll = scrollWidths(natural, len, width, max, seps)
  const fit = sum(scroll) <= width ? scroll : fitWidths(natural, len, width, max, seps)
  const wrapped = fit && tight(fit)
  if (wrapped && head.length === 1) return wrapped
  // A cell with marks of its own stays unbolded: ** around them would collide with their delimiters.
  const bold = (c: string) => (c && c.search(MARK) < 0 ? `**${c}**` : c)
  if (!body.length) return wrapped || wrap(head.filter(Boolean).map(bold).join(' · '), {}, Math.max(1, width)).map(spans => line(spans, at[0]!))
  // Stacked, as the chat draws a table too wide for it: a bold `name:` line per field, wrapped 2 cells in, a line between rows.
  const hang = width > 2 ? 2 : 0
  // A row of empty cells draws nothing, so it gets no line either.
  const fields = body
    .map((r, k) =>
      head.flatMap((name, i) =>
        r[i] ? wrap(`${name ? `${bold(`${name}:`)} ` : ''}${r[i]}`, {}, Math.max(1, width - hang)).map((spans, j): [MdRow, number] => [{ indent: j ? hang : 0, spans }, at[k + 2]!]) : [],
      ),
    )
    .filter(lines => lines.length)
  // The line between rows carries the source line of the row above it, as a grid's does.
  const stacked = fields.flatMap((lines, n): [MdRow, number][] => [
    ...(n ? [line([{ text: ' '.repeat(Math.max(0, Math.min(40, width))) }], fields[n - 1]![0]![1], 'row')] : []),
    ...lines,
  ])
  // The shorter form wins; a tie keeps the grid.
  return wrapped && wrapped.length <= stacked.length ? wrapped : stacked
}

// The marker that ends a row: two trailing spaces, or an odd run of backslashes (an even run is an escaped backslash).
const hard = (raw: string) => (/ {2,}$/.test(raw) ? ' ' : /(?<!\\)(?:\\\\)*\\$/.test(raw) ? '\\' : '')

// One block's rows, each with the source line it starts at: a fence's lines as code; else headings, list items and paragraphs, each wrapped.
const blockRows = (lines: string[], at: number[], width: number, fit: Fit): [MdRow, number][] => {
  const fence = FENCE.exec(lines[0]!)
  if (fence) {
    const body = lines.slice(1)
    if (body.length && closes(fence[1]!, body.at(-1)!)) body.pop()
    if (!body.length) return []
    const language = fence[2] ? { language: fence[2] } : {}
    const room = Math.max(1, width - 4)
    // Every row of a card carries its opening line as `id`; the bottom row carries the unwrapped body for Copy.
    const id = at[0]!
    const pieces = body.flatMap((code, i) => {
      // Cut by code point, so a wrap never splits an emoji's surrogate pair.
      const chars = Array.from(code)
      const cut = Array.from({ length: Math.max(1, Math.ceil(chars.length / room)) }, (_, k) => chars.slice(k * room, (k + 1) * room).join(''))
      return cut.map((c): [MdRow, number] => [{ code: c, ...language, card: 'body', id }, at[i + 1]!])
    })
    return [
      [{ code: '', ...language, card: 'top', id }, at[0]!],
      ...pieces,
      [{ code: '', ...language, card: 'bottom', id, copy: body.join('\n') }, at[lines.length - 1]!],
    ]
  }
  if (tableAt(lines, 0)) {
    const cut = lines.findIndex(l => RULE.test(l))
    if (cut < 0) return tableRows(lines, at, width, fit)
    return [...blockRows(lines.slice(0, cut), at.slice(0, cut), width, fit), ...blockRows(lines.slice(cut), at.slice(cut), width, fit)]
  }
  // A table may start mid-block, right under a paragraph.
  const start = lines.findIndex((_, i) => i > 0 && tableAt(lines, i))
  if (start > 0) return [...blockRows(lines.slice(0, start), at.slice(0, start), width, fit), ...blockRows(lines.slice(start), at.slice(start), width, fit)]
  const items: { lead: number; marker: string; text: string; style: Style; line: number; hard?: string; level?: number; rule?: boolean; bare?: boolean; q: number }[] = []
  lines.forEach((raw, k) => {
    let line = raw
    let q = 0
    for (let m; (m = /^\s*>\s?/.exec(line)); q++) line = line.slice(m[0].length)
    const heading = /^(#{1,6})\s+(.*)$/.exec(line)
    const item = ITEM.exec(line)
    const last = items.at(-1)
    if (q && !line.trim()) items.push({ lead: 0, marker: '', text: '', style: {}, line: at[k]!, bare: true, q })
    else if (RULE.test(line)) items.push({ lead: 0, marker: '', text: '', style: {}, line: at[k]!, rule: true, q })
    else if (heading) items.push({ lead: 0, marker: '', text: heading[2]!, style: { bold: true }, line: at[k]!, level: heading[1]!.length, q })
    else if (item) {
      const task = /^\[([ xX])\](\s|$)/.exec(item[3]!)
      if (task) items.push({ lead: item[1]!.length, marker: task[1] === ' ' ? '☐ ' : '☑ ', text: item[3]!.slice(task[0].length), style: {}, line: at[k]!, hard: hard(line), q })
      else items.push({ lead: item[1]!.length, marker: `${item[2]} `, text: item[3]!, style: {}, line: at[k]!, hard: hard(line), q })
    } else if (last && !last.style.bold && !last.rule && !last.bare && (!q || q === last.q)) {
      // A space break keeps one space and a backslash break keeps its `\`, so `words()` can tell them apart.
      if (last.hard) last.text = last.hard === ' ' ? last.text.replace(/ +$/, ' ') : last.text
      last.text += `${last.hard ? '\n' : ' '}${line.trimStart()}`
      last.hard = hard(line)
    } else items.push({ lead: 0, marker: '', text: line.trimStart(), style: {}, line: at[k]!, hard: hard(line), q })
  })
  return items.flatMap(it => {
    const room = Math.max(1, width - 2 * it.q)
    const mark = <T extends MdRow>(row: T): T => (it.q ? { ...row, quote: it.q } : row)
    if (it.bare) return [[mark({ indent: 0, spans: [] }), it.line] as [MdRow, number]]
    if (it.rule) return [[mark({ indent: 0, spans: [{ text: '─'.repeat(room) }], line: 'head' }), it.line] as [MdRow, number]]
    const wrapped = wrap(it.text, it.style, Math.max(1, room - it.lead - it.marker.length))
    const out = (!wrapped.length && /^[☐☑]/.test(it.marker) ? [[]] : wrapped).map((spans, i): [MdRow, number] => [
      mark(i ? { indent: it.lead + it.marker.length, spans } : { indent: it.lead, spans: it.marker ? [{ text: it.marker }, ...spans] : spans }),
      it.line,
    ])
    if (it.level) for (const [row] of out) (row as { level?: number }).level = it.level
    if (out.length && it.level && it.level < 3) out.push([mark({ indent: 0, spans: [{ text: '─'.repeat(room) }], line: 'row' }), it.line])
    return out
  })
}

// Rows of `md` at `width`: blocks split at blank lines, never inside a fence, a blank row between those that draw.
// An HTML comment reads as blank, as GitHub hides it. Only one that opens a line: mid-line it stays text.
// `lines[i]` is row i's source line index; a blank row between blocks takes the row above's.
export function mdLayout(md: string, width: number, fit: Fit = {}, cells?: (text: string) => number): { rows: MdRow[]; lines: number[] } {
  const blocks: { lines: string[]; at: number[] }[] = []
  let cur: string[] = []
  let at: number[] = []
  let fence = ''
  let comment = false
  const rows: MdRow[] = []
  const lines: number[] = []
  const src = md.replace(/\r/g, '').replace(/[\x00-\x08\x0b-\x1f\x7f]/g, ' ').split('\n')
  const bar = (l: string) => /^---\s*$/.test(l)
  const fmEnd = bar(src[0]!) ? src.findIndex((l, i) => i > 0 && bar(l)) : -1
  for (let n = 0; n <= fmEnd; n++) {
    // With `cells`, a long line wraps into pieces that each fit the width, one code point at a time.
    const pieces: string[] = []
    let piece = ''
    for (const ch of cells ? src[n]! : '') {
      if (piece && cells!(piece + ch) > width) pieces.push(piece), (piece = '')
      piece += ch
    }
    pieces.push(cells ? piece : src[n]!)
    for (const code of pieces) rows.push({ code, language: 'yaml' }), lines.push(n)
  }
  const end = () => {
    if (cur.length) blocks.push({ lines: cur, at })
    cur = []
    at = []
  }
  // Tab and newline are the only control characters the engine draws.
  src.forEach((line, n) => {
    if (n <= fmEnd) return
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
  for (const block of blocks) {
    const got = blockRows(block.lines, block.at, width, fit)
    if (!got.length) continue
    // An H2 rule already separates it from the block below.
    const last = rows.at(-1)
    const prev = rows.at(-2)
    const h2 = !!last && !!prev && 'line' in last && 'level' in prev && last.line === 'row' && prev.level === 2
    if (rows.length && !h2) rows.push({ indent: 0, spans: [] }), lines.push(lines.at(-1)!)
    // A heading draws at text size, so an H1 to H3 gets a second blank row to stand out.
    if (rows.length && ((got[0]![0] as { level?: number }).level ?? 9) <= 3) rows.push({ indent: 0, spans: [] }), lines.push(lines.at(-1)!)
    for (const [row, line] of got) rows.push(row), lines.push(line)
  }
  return { rows, lines }
}

export const mdRows = (md: string, width: number, fit: Fit = {}, cells?: (text: string) => number): MdRow[] => mdLayout(md, width, fit, cells).rows

// The first row of the last item or block starting at or above source line `line`.
export function mdTopFor(lines: readonly number[], line: number): number {
  let top = 0
  for (let i = 0; i < lines.length && lines[i]! <= line; i++) if (lines[i] !== lines[top]) top = i
  return top
}
