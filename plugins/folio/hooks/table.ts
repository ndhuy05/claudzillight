const NUM = /^[~+\-−]?[$€£]?\d[\d,.]*\s?(%|x|k|M|ms|s|min|h)?$/
const PH = /^(|-|—|n\/a)$/

const split = (line: string) =>
  line
    .trim()
    .replace(/^\||(?<!\\)\|$/g, '')
    .split(/(?<!\\)\|/)
    .map(c => c.trim())

const bare = (c: string) => c.replace(/^([*_]{1,3})(.*?)\1$/, '$2').trim()

/** Marks bare `---` columns of numbers and placeholders (one number at least) as right-aligned. */
export function alignNumeric(table: string): string {
  const lines = table.split('\n')
  if (lines.length < 2) return table
  const marks = split(lines[1])
  const body = lines.slice(2).map(split)
  const right = marks.map((m, i) => {
    if (!/^-+$/.test(m)) return false
    const col = body.map(r => bare(r[i] ?? ''))
    return col.every(c => PH.test(c) || NUM.test(c)) && col.some(c => NUM.test(c))
  })
  if (!right.some(Boolean)) return table
  let i = -1
  lines[1] = lines[1].replace(/(?<!\\)(:?-+:?)(?=\s*(?:\||$))/g, m => (right[++i] && /^-+$/.test(m) ? m + ':' : m))
  return lines.join('\n')
}

/** Pads every cell to its column's widest, so the Markdown reads as a grid in plain text too. */
export function padTable(table: string): string {
  const [head = [], marks = [], ...body] = table.split('\n').map(split)
  const rows = [head, ...body]
  const width = (c: string) => [...c].length
  const cols = Math.max(...rows.map(r => r.length))
  // A column with no cells stays 1 wide, so a centred mark still has its dash.
  const widths = Array.from({ length: cols }, (_, i) => Math.max(1, ...rows.map(r => width(r[i] ?? ''))))
  const align = widths.map((_, i) => {
    const m = marks[i] ?? ''
    return m.startsWith(':') && m.endsWith(':') && m.length > 1 ? 'center' : m.endsWith(':') ? 'right' : m.startsWith(':') ? 'left' : ''
  })
  const pad = (c: string, i: number) => {
    const room = widths[i]! - width(c)
    if (align[i] === 'right') return ' '.repeat(room) + c
    if (align[i] === 'center') return ' '.repeat(room >> 1) + c + ' '.repeat(room - (room >> 1))
    return c + ' '.repeat(room)
  }
  const line = (r: string[]) => `| ${widths.map((_, i) => pad(r[i] ?? '', i)).join(' | ')} |`
  const dashes = widths.map((w, i) => {
    const a = align[i]
    return (a === 'left' || a === 'center' ? ':' : '-') + '-'.repeat(w) + (a === 'right' || a === 'center' ? ':' : '-')
  })
  return [line(head), `|${dashes.join('|')}|`, ...body.map(line)].join('\n')
}

const graphemes = new Intl.Segmenter()
const WIDE = /[\u1100-\u115F\u2329\u232A\u2B50\u2B55\u2E80-\uA4CF\uA960-\uA97C\uAC00-\uD7A3\uF900-\uFAFF\uFE10-\uFE19\uFE30-\uFE4F\uFE50-\uFE6B\uFF00-\uFF60\uFFE0-\uFFE6\u{16FE0}-\u{18CFF}\u{1AFF0}-\u{1B2FF}\u{1F000}-\u{1FAFF}\u{20000}-\u{3FFFF}]/u

/** True when a grapheme is an emoji or an East Asian wide or fullwidth one, which a drawn grid cannot size. */
export const isWide = (text: string) =>
  [...graphemes.segment(text)].some(({ segment }) => /\p{Emoji_Presentation}/u.test(segment) || segment.includes('\uFE0F') || WIDE.test(String.fromCodePoint(segment.codePointAt(0)!)))
