import { expect, test } from 'claude-code/testing'

import { mdLayout, mdRows, mdTopFor } from '../hooks/markdown'

const texts = (md: string, width: number) => mdRows(md, width).flatMap(r => ('code' in r ? (r.card === 'top' || r.card === 'bottom' ? [] : [`code:${r.code}`]) : [' '.repeat(r.indent) + r.spans.map(s => s.text).join('')]))

test('inline marks become styles; text glued to a mark keeps no space', () => {
  expect(mdRows('**Why:** see `a.ts` (`b.ts`), [the spec](https://x.io) *now*', 80)).toEqual([
    {
      indent: 0,
      spans: [
        { text: 'Why:', bold: true },
        { text: ' see ' },
        { text: 'a.ts', code: true },
        { text: ' (' },
        { text: 'b.ts', code: true },
        { text: '), ' },
        { text: 'the spec', href: 'https://x.io' },
        { text: ' ' },
        { text: 'now', italic: true },
      ],
    },
  ])
})

test('~~ strikes, *** draws bold italic, a backslash escape draws its character as text', () => {
  expect(mdRows('~~old~~ new', 80)).toEqual([{ indent: 0, spans: [{ text: 'old', strike: true }, { text: ' new' }] }])
  expect(mdRows('***both***', 80)).toEqual([{ indent: 0, spans: [{ text: 'both', bold: true, italic: true }] }])
  expect(mdRows('\\*x\\* \\~~y\\~~ \\\\ C:\\Users', 80)).toEqual([{ indent: 0, spans: [{ text: '*x* ~~y~~ \\ C:\\Users' }] }])
  expect(mdRows('`a\\*b`', 80)).toEqual([{ indent: 0, spans: [{ text: 'a\\*b', code: true }] }])
})

test('paragraphs wrap at the width with words whole, a long word broken, a blank row between blocks', () => {
  expect(texts('aaa bbb ccc\nddd\n\nabcdefghij', 8)).toEqual(['aaa bbb', 'ccc ddd', '', 'abcdefgh', 'ij'])
})

test('headings bold with their level; H1 and H2 get a rule; list items hang under their text; nested lists keep their indent', () => {
  expect(mdRows('## Hi there', 80)).toEqual([
    { indent: 0, spans: [{ text: 'Hi there', bold: true }], level: 2 },
    { indent: 0, spans: [{ text: '─'.repeat(80) }], line: 'row' },
  ])
  expect(texts('- aaa bbb ccc\n  ddd\n  - eee\n1. fff', 9)).toEqual(['- aaa bbb', '  ccc ddd', '  - eee', '1. fff'])
})

test('a heading wraps, and its rule sits under the last row', () => {
  expect(mdRows('# aaa bbb', 4)).toEqual([
    { indent: 0, spans: [{ text: 'aaa', bold: true }], level: 1 },
    { indent: 0, spans: [{ text: 'bbb', bold: true }], level: 1 },
    { indent: 0, spans: [{ text: '────' }], line: 'row' },
  ])
  expect(mdRows('### T', 8)).toEqual([{ indent: 0, spans: [{ text: 'T', bold: true }], level: 3 }])
  expect(mdRows('## ', 8)).toEqual([])
})

test('H1 to H3 get a second blank row above them; H4 and the first block do not', () => {
  expect(texts('### T\n\na\n\n### U\n\nb\n\n#### V', 4)).toEqual(['T', '', 'a', '', '', 'U', '', 'b', '', 'V'])
  // An H2 rule already stands for the first blank row.
  expect(texts('a\n\n## T\n\n## U', 4)).toEqual(['a', '', '', 'T', '────', '', 'U', '────'])
})

test('an H1 keeps the blank row after its rule; an H2 drops that blank row', () => {
  expect(mdLayout('# T\n\nbody', 8).lines).toEqual([0, 0, 0, 2])
  expect(mdLayout('## T\n\nbody', 8).lines).toEqual([0, 0, 2])
  expect(mdRows('## T\n\nbody', 8)[2]).toEqual({ indent: 0, spans: [{ text: 'body' }] })
})

test('a fence draws one code row per line with its language; a table draws as a grid', () => {
  expect(mdRows('```ts\nconst a = 1\n\nb()\n```', 80)).toEqual([
    { code: '', language: 'ts', card: 'top', id: 0 },
    { code: 'const a = 1', language: 'ts', card: 'body', id: 0 },
    { code: '', language: 'ts', card: 'body', id: 0 },
    { code: 'b()', language: 'ts', card: 'body', id: 0 },
    { code: '', language: 'ts', card: 'bottom', id: 0, copy: 'const a = 1\n\nb()' },
  ])
  expect(texts('| a | b | c |\n|---|---|---|\n| x | y | z |', 80)).toEqual(['a │ b  c', '──┼─────', 'x │ y  z'])
  expect(mdRows('', 8)).toEqual([])
})

test('a table cell keeps its own marks in the grid', () => {
  const md = '| a | b |\n|---|---|\n| **foo** | 1 |\n| `x.ts` | 2 |\n| [x](./a.md) | 3 |\n| plain | 4 |\n|  | 5 |'
  expect(texts(md, 80)).toEqual(['a     │ b', '──────┼──', 'foo   │ 1', 'x.ts  │ 2', 'x     │ 3', 'plain │ 4', '      │ 5'])
  expect(mdRows(md, 80)[2].spans.filter(s => s.bold).map(s => s.text)).toEqual(['foo'])
  expect(mdRows(md, 80)[3].spans.filter(s => s.code).map(s => s.text)).toEqual(['x.ts'])
})

test('a table cell keeps an escaped pipe; a table after a paragraph or without outer pipes is still a table', () => {
  expect(texts('| a | b |\n|---|---|\n| `x \\| y` | z \\| w |', 80)).toEqual(['a     │ b    ', '──────┼──────', 'x | y │ z | w'])
  expect(texts('Intro line\n| a | b |\n|---|---|\n| 1 | 2 |', 80)).toEqual(['Intro line', 'a │ b', '──┼──', '1 │ 2'])
  expect(texts('a | b\n:--|--:\n1 | 2', 80)).toEqual(['a │ b', '──┼──', '1 │ 2'])
  expect(texts('a | b\nc', 80)).toEqual(['a | b c'])
})

test('a table that fits draws as a grid: bold header, rule under it, rows padded to the grid width', () => {
  const md = '| # | file | status |\n|---|---|---|\n| 1 | a.ts | ok |\n| 2 | b.ts | failed |'
  expect(texts(md, 80)).toEqual(['# │ file  status', '──┼─────────────', '1 │ a.ts  ok    ', '2 │ b.ts  failed'])
  expect(mdRows(md, 80)[0].spans.filter(s => s.bold).map(s => s.text)).toEqual(['#', 'file', 'status'])
})

test('a blank cell draws as padding; a row longer than the header drops its extra cells; a shorter row draws blank cells', () => {
  expect(texts('| # | file |\n|---|---|\n| 1 |  |', 80)).toEqual(['# │ file', '──┼─────', '1 │     '])
  expect(texts('| a | b |\n|---|---|\n| 1 | 2 | 3 |\n| 4 |', 80)).toEqual(['a │ b', '──┼──', '1 │ 2', '4 │  '])
})

test('a one-column table draws no vertical line', () => {
  expect(texts('| name |\n|---|\n| ab |', 80)).toEqual(['name', '────', 'ab  '])
})

test('a table with no data rows draws its header and rule', () => {
  expect(texts('| a | b |\n|---|---|', 80)).toEqual(['a │ b', '──┼──'])
})

test('a long cell wraps inside the grid while a short column stays unwrapped', () => {
  const md = '| # | item | note |\n|---|---|---|\n| 1 | alpha beta gamma delta epsilon zeta eta theta | short |\n| 2 | x | ok |'
  expect(texts(md, 40)).toEqual([
    '# │ item' + ' '.repeat(27) + 'note ',
    '─'.repeat(2) + '┼' + '─'.repeat(37),
    '1 │ alpha beta gamma delta' + ' '.repeat(9) + 'short',
    '  │ epsilon zeta eta theta' + ' '.repeat(14),
    '  │ ' + ' '.repeat(36),
    '2 │ x' + ' '.repeat(30) + 'ok   ',
  ])
  expect(mdLayout(md, 40).lines).toEqual([0, 1, 2, 2, 2, 3])
})

test('column widths share the room by text length, and a long word breaks at its column width', () => {
  const md = '| a | b |\n|---|---|\n| ' + 'x'.repeat(40) + ' | ' + 'y'.repeat(80) + ' |'
  expect(texts(md, 80)).toEqual([
    'a' + ' '.repeat(28) + ' │ ' + 'b' + ' '.repeat(47),
    '─'.repeat(30) + '┼' + '─'.repeat(49),
    'x'.repeat(29) + ' │ ' + 'y'.repeat(48),
    'x'.repeat(11) + ' '.repeat(18) + ' │ ' + 'y'.repeat(32) + ' '.repeat(16),
  ])
})

test('a long column clamps at 48, and room no other long column takes stays unused', () => {
  // The two short rows keep the grid shorter than its stacked form.
  const md = '| a | b |\n|---|---|\n| ' + 'x'.repeat(100) + ' | b |\n| y | z |\n| y | z |'
  expect(texts(md, 80)).toEqual([
    'a' + ' '.repeat(47) + ' │ b',
    '─'.repeat(49) + '┼' + '─'.repeat(2),
    'x'.repeat(48) + ' │ b',
    'x'.repeat(48) + ' │  ',
    'x'.repeat(4) + ' '.repeat(44) + ' │  ',
    ...Array.from({ length: 2 }, () => [' '.repeat(48) + ' │  ', 'y' + ' '.repeat(47) + ' │ z']).flat(),
  ])
})

test('an aligned column aligns each wrapped line of its cell', () => {
  const md = '| a | n |\n|---|--:|\n| x | ' + 'y'.repeat(40) + ' |'
  expect(texts(md, 40)).toEqual([
    'a │ ' + ' '.repeat(35) + 'n',
    '─'.repeat(2) + '┼' + '─'.repeat(37),
    'x │ ' + 'y'.repeat(36),
    '  │ ' + ' '.repeat(32) + 'y'.repeat(4),
  ])
})

test('a wrapped row with an empty cell keeps a blank line in that column', () => {
  // The two short rows keep the grid shorter than its stacked form.
  const md = '| a | b |\n|---|---|\n| ' + 'x'.repeat(40) + ' |  |\n| y | z |\n| y | z |'
  expect(texts(md, 40)).toEqual([
    'a' + ' '.repeat(35) + ' │ b',
    '─'.repeat(37) + '┼' + '─'.repeat(2),
    'x'.repeat(36) + ' │  ',
    'x'.repeat(4) + ' '.repeat(32) + ' │  ',
    ...Array.from({ length: 2 }, () => [' '.repeat(36) + ' │  ', 'y' + ' '.repeat(35) + ' │ z']).flat(),
  ])
})

test('a body row that wraps gets a blank row after it, and a table of one-line rows does not', () => {
  const wrapping = '| a | b |\n|---|---|\n| ' + 'x'.repeat(40) + ' | 1 |\n| 2 | 3 |'
  expect(texts(wrapping, 40)).toEqual([
    'a' + ' '.repeat(35) + ' │ b',
    '─'.repeat(37) + '┼' + '─'.repeat(2),
    'x'.repeat(36) + ' │ 1',
    'x'.repeat(4) + ' '.repeat(32) + ' │  ',
    ' '.repeat(36) + ' │  ',
    '2' + ' '.repeat(35) + ' │ 3',
  ])
  expect(texts('| a | b |\n|---|---|\n| 1 | 2 |\n| 3 | 4 |', 80)).toEqual(['a │ b', '──┼──', '1 │ 2', '3 │ 4'])
})

test('a header wraps inside its column, stays bold, and has its rule under its last line', () => {
  // The second row keeps the grid shorter than its stacked form, where the long name wraps on every row.
  const md = '| alpha beta gamma delta epsilon zeta | b |\n|---|---|\n| x | y |\n| z | w |'
  expect(texts(md, 36)).toEqual([
    'alpha beta gamma delta epsilon' + ' '.repeat(2) + ' │ b',
    'zeta' + ' '.repeat(28) + ' │  ',
    '─'.repeat(33) + '┼' + '─'.repeat(2),
    'x' + ' '.repeat(31) + ' │ y',
    'z' + ' '.repeat(31) + ' │ w',
  ])
  expect(mdRows(md, 36)[0].spans.filter(s => s.bold).map(s => s.text)).toEqual(['alpha beta gamma delta epsilon', 'b'])
  expect(mdRows(md, 36)[1].spans.filter(s => s.bold).map(s => s.text)).toEqual(['zeta'])
})

test('two long columns share the room at the fit width, and the fit layout draws with no bar', () => {
  const md = '| # | a | b |\n|---|---|---|\n| 1 | ' + 'x'.repeat(60) + ' | ' + 'y'.repeat(60) + ' |'
  expect(texts(md, 60)).toEqual([
    '# │ ' + 'a' + ' '.repeat(28) + 'b' + ' '.repeat(26),
    '─'.repeat(2) + '┼' + '─'.repeat(57),
    '1 │ ' + 'x'.repeat(27) + '  ' + 'y'.repeat(27),
    '  │ ' + 'x'.repeat(27) + '  ' + 'y'.repeat(27),
    '  │ ' + 'x'.repeat(6) + ' '.repeat(21) + '  ' + 'y'.repeat(6) + ' '.repeat(21),
  ])
  expect(mdLayout(md, 60).lines).toEqual([0, 1, 2, 2, 2])
})

test('the spec example at 50 columns draws its fit layout: three rows for scribe, a blank row, and docket', () => {
  const md = '| name | for | where |\n|---|---|---|\n| scribe | lean haiku plan writer agent for settled specs | Soon #55, Later #86 |\n| docket | session panel plugin | Later #30 |'
  expect(texts(md, 50)).toEqual([
    'name' + ' '.repeat(2) + ' │ for' + ' '.repeat(19) + 'where' + ' '.repeat(14),
    '─'.repeat(7) + '┼' + '─'.repeat(42),
    'scribe │ lean haiku plan' + ' '.repeat(7) + 'Soon #55, Later #86',
    ' '.repeat(6) + ' │ writer agent for' + ' '.repeat(25),
    ' '.repeat(6) + ' │ settled specs' + ' '.repeat(28),
    ' '.repeat(6) + ' │ ' + ' '.repeat(41),
    'docket │ session panel plugin' + '  ' + 'Later #30' + ' '.repeat(10),
  ])
  expect(mdLayout(md, 50).lines).toEqual([0, 1, 2, 2, 2, 2, 3])
})

// 200 x at 20 cols: the fit grid takes 2 + 13 lines at width 16; stacked takes a, b, then 12 lines at 18.
test('a wrapped grid taller than its stacked form draws stacked: one label line per field, wraps 2 cells in', () => {
  const md = '| a | b |\n|---|---|\n| x | ' + 'x'.repeat(200) + ' |'
  expect(texts(md, 20)).toEqual(['a: x', 'b:', ...Array.from({ length: 11 }, () => '  ' + 'x'.repeat(18)), '  xx'])
})

// The clamped columns fit 70 cells, but 499 cells wrap to 11 lines at 48; stacked wraps them to 8 at 68.
test('a grid whose clamped columns fit but wrap taller than its stacked form draws stacked', () => {
  const md = `| a | b |\n|---|---|\n| x | ${Array.from({ length: 100 }, () => 'word').join(' ')} |`
  expect(mdRows(md, 70).some(r => 'line' in r && r.line === 'head')).toBe(false)
  expect(texts(md, 70)[0]).toBe('a: x')
})

test('a long column that would fall below FLOOR draws stacked', () => {
  const md = '| a | b |\n|---|---|\n| x | ' + 'x'.repeat(56) + ' |'
  expect(texts(md, 18)).toEqual(['a: x', 'b:', '  ' + 'x'.repeat(16), '  ' + 'x'.repeat(16), '  ' + 'x'.repeat(16), '  ' + 'x'.repeat(8)])
})

test('the line between stacked rows is at most 40 cells', () => {
  const cell = 'x'.repeat(20)
  const row = `| ${cell} | ${cell} | ${cell} | ${cell} | ${cell} |`
  const rows = mdRows(`| a | b | c | d | e |\n|---|---|---|---|---|\n${row}\n${row}`, 80)
  const line = rows.find(r => 'line' in r && r.line === 'row')
  expect(line && 'spans' in line ? line.spans.map(s => s.text).join('').length : 0).toBe(40)
})

test('a one-column table too wide draws its fit layout, with a header and a rule', () => {
  const md = '| name |\n|---|\n| ' + 'x'.repeat(40) + ' |'
  expect(texts(md, 20)).toEqual(['name' + ' '.repeat(16), '─'.repeat(20), 'x'.repeat(20), 'x'.repeat(20)])
  expect(mdLayout(md, 20).lines).toEqual([0, 1, 2, 2])
})

// Its stacked form takes 4 lines too (a, b:, then 18 + 12), so this also pins the tie that keeps the grid.
test('a long column at exactly FLOOR keeps its fit layout, with no bar', () => {
  const md = '| a | b |\n|---|---|\n| x | ' + 'x'.repeat(30) + ' |'
  expect(texts(md, 20)).toEqual([
    'a │ b' + ' '.repeat(15),
    '──┼' + '─'.repeat(17),
    'x │ ' + 'x'.repeat(16),
    '  │ ' + 'x'.repeat(14) + '  ',
  ])
  expect(mdLayout(md, 20).lines).toEqual([0, 1, 2, 2])
})

test('a body row of only dashes stays a data row', () => {
  expect(texts('| k | v |\n|---|---|\n| a | 1 |\n| - | - |\n| b | 2 |', 80)).toEqual(['k │ v', '──┼──', 'a │ 1', '- │ -', 'b │ 2'])
})

test('a grid keeps its source lines: header, rule, then each body row', () => {
  const { rows, lines } = mdLayout('# T\n\n| a | b |\n|---|---|\n| 1 | 2 |\n| 3 | 4 |', 80)
  expect(rows.length).toBe(7)
  expect(lines).toEqual([0, 0, 0, 2, 3, 4, 5])
})

test('inline triple backticks are a code span, not a fence; comments and empty blocks draw nothing', () => {
  expect(texts('```foo``` bar\n\nnext', 80)).toEqual(['foo bar', '', 'next'])
  expect(mdRows('> a\n> b', 80)).toEqual([{ indent: 0, spans: [{ text: 'a b' }], quote: 1 }])
  expect(texts('a\n\n<!-- hidden -->\n\n```\n```\n\nb', 80)).toEqual(['a', '', 'b'])
})

test('control characters in a body draw as spaces; a fence keeps its tab', () => {
  expect(JSON.stringify(mdRows('a\x1b[31mred\x07\n\n```\n\tb\x1bc\n```', 80))).not.toMatch(/\\u00(0[0-8b-f]|1|7f)/)
  expect(mdRows('```\n\tb\x1bc\n```', 80)[1]).toEqual({ code: '\tb c', card: 'body', id: 0 })
})

test('only http and https links stay links: the text of any other scheme draws plain', () => {
  expect(mdRows('[a](x-handler://run) [b](file:///etc/passwd)', 80)).toEqual([{ indent: 0, spans: [{ text: 'a b' }] }])
  expect(mdRows('[a](HTTP://x.io)', 80)).toEqual([{ indent: 0, spans: [{ text: 'a', href: 'HTTP://x.io' }] }])
})

test('a link to a file keeps its target; anchors, other schemes and // targets stay text', () => {
  expect(mdRows('[a](use-branch.md) [b](../x/y.ts#L3) [c](/abs/z.md)', 80)).toEqual([
    { indent: 0, spans: [{ text: 'a', file: 'use-branch.md' }, { text: ' ' }, { text: 'b', file: '../x/y.ts#L3' }, { text: ' ' }, { text: 'c', file: '/abs/z.md' }] },
  ])
  expect(mdRows('[a](#x) [b](mailto:a@b.io) [c](file:///etc/passwd) [d](//host/x)', 80)).toEqual([{ indent: 0, spans: [{ text: 'a b c d' }] }])
})

test('a link title in double or single quotes is dropped, for web and file targets', () => {
  expect(mdRows('[a](https://x.com "t") [b](https://x.com \'t u\') [c](f.md "t") [d](f.md \'t\')', 80)).toEqual([
    { indent: 0, spans: [{ text: 'a', href: 'https://x.com' }, { text: ' ' }, { text: 'b', href: 'https://x.com' }, { text: ' ' }, { text: 'c', file: 'f.md' }, { text: ' ' }, { text: 'd', file: 'f.md' }] },
  ])
})

test('a target in <> may hold spaces; a bare space with no title stays text', () => {
  expect(mdRows('[a](<my file.md>)', 80)).toEqual([{ indent: 0, spans: [{ text: 'a', file: 'my file.md' }] }])
  expect(mdRows('[a](my file.md)', 80)).toEqual([{ indent: 0, spans: [{ text: '[a](my file.md)' }] }])
})

test('an image of a local file draws as before, with no file target', () => {
  expect(mdRows('![alt](local.png)', 80)).toEqual([{ indent: 0, spans: [{ text: '!alt' }] }])
})

test('a file link of several words wrapped over rows keeps its target on each row', () => {
  const rows = mdRows('[one two three four](f.md)', 10) as { spans: { text: string; file?: string }[] }[]
  expect(rows.length).toBeGreaterThan(1)
  for (const r of rows) for (const sp of r.spans) expect(sp.file).toBe('f.md')
  expect(rows.map(r => r.spans.map(sp => sp.text).join('')).join(' ')).toBe('one two three four')
})

test('a multi-line HTML comment reads as blank, as GitHub hides it; inside a fence it stays', () => {
  expect(texts('a\n<!--\nhide\n-->\nb', 80)).toEqual(['a', '', 'b'])
  expect(texts('a\n<!-- hide\nhide -->\nb', 80)).toEqual(['a', '', 'b'])
  expect(texts('```\n<!--\n```', 80)).toEqual(['code:<!--'])
})

test('a fence closes only on its own marker, as long, with no info string', () => {
  expect(texts('```\n~~~\n```js\nx\n```\nafter', 80)).toEqual(['code:~~~', 'code:```js', 'code:x', '', 'after'])
  expect(texts('````\n```\n````', 80)).toEqual(['code:```'])
  expect(texts('```\na\n~~~', 80)).toEqual(['code:a', 'code:~~~'])
})

test('a link past 2048 characters, written or percent-encoded, draws plain: the engine refuses the whole pane on one', () => {
  const at = 'https://x.io/'
  const fit = at + 'a'.repeat(2048 - at.length)
  expect(mdRows(`[a](${fit})`, 80)).toEqual([{ indent: 0, spans: [{ text: 'a', href: fit }] }])
  expect(mdRows(`[a](${fit}a)`, 80)).toEqual([{ indent: 0, spans: [{ text: 'a' }] }])
  expect(mdRows(`[a](${at}${'字'.repeat(1000)})`, 80)).toEqual([{ indent: 0, spans: [{ text: 'a' }] }])
  expect(mdRows(`[a](${at}\ud800)`, 80)).toEqual([{ indent: 0, spans: [{ text: 'a' }] }])
})

test('each row keeps its source line; the top row for a source line is its item or block', () => {
  const { rows, lines } = mdLayout('# T\n\npara one\npara two\n\n- a\n- b\n\n```\nx\n```', 80)
  expect(rows.length).toBe(lines.length)
  expect(lines).toEqual([0, 0, 0, 2, 2, 5, 6, 6, 8, 9, 10])
  expect(mdTopFor(lines, 3)).toBe(3)
  expect(mdTopFor(lines, 6)).toBe(6)
  expect(mdTopFor(lines, 10)).toBe(10)
  expect(mdTopFor(lines, 0)).toBe(0)
})

test('a grid one column too wide draws stacked, a line row between table rows', () => {
  const md = '| # | file | status |\n|---|---|---|\n| 1 | a.ts | ok |\n| 2 | b.ts | failed |'
  expect(texts(md, 16)[0]).toEqual('# │ file  status')
  expect(texts(md, 15)).toEqual(['#: 1', 'file: a.ts', 'status: ok', ' '.repeat(15), '#: 2', 'file: b.ts', 'status:', '  failed'])
  expect(marksOf(mdRows(md, 15))).toEqual(['', '', '', 'row', '', '', '', ''])
})

test('a pane one column wide breaks a word wider than the pane across rows, with no wrap indent', () => {
  expect(texts('| x | y |\n|---|---|\n| 1 | 2 |', 1)).toEqual(['x', ':', '1', 'y', ':', '2'])
})

test('a pane of width 0 draws stacked without hanging', () => {
  expect(texts('| x | y |\n|---|---|\n| 1 | 2 |', 0)).toEqual(['x', ':', '1', 'y', ':', '2'])
})

test('a blank header name drops its label; a blank value drops its field', () => {
  expect(texts('| name |  |\n|---|---|\n| x | 1 |', 7)).toEqual(['name:', '  x', '1'])
  expect(texts('| name | n |\n|---|---|\n| x |  |', 7)).toEqual(['name:', '  x'])
})

test('a stacked label is bold unless the column name has its own marks', () => {
  expect(mdRows('| a | `b` |\n|---|---|\n| foo | 1 |', 6)).toEqual([
    { indent: 0, spans: [{ bold: true, text: 'a:' }] },
    { indent: 2, spans: [{ text: 'foo' }] },
    { indent: 0, spans: [{ code: true, text: 'b' }, { text: ': 1' }] },
  ])
})

test('a header-only table too wide for the grid draws its column names', () => {
  expect(texts('| a | b |\n|---|---|', 4)).toEqual(['a ·', 'b'])
})

test('a stacked table keeps its source lines: every wrapped piece of a row, the line after it, and the header-only entry', () => {
  expect(mdLayout('# T\n\n| a | b |\n|---|---|\n| 1 | 2 |\n| 3 | 4 |', 4).lines).toEqual([0, 0, 0, 4, 4, 4, 4, 4, 5, 5, 5, 5])
  expect(mdLayout('# T\n\n| a | b |\n|---|---|', 4).lines).toEqual([0, 0, 0, 2, 2])
})

test('each column aligns to its separator marker: left by default, center for :-:, right for --:', () => {
  expect(texts('| abc | b | r | d |\n|:--|:-:|--:|---|\n| 1 | 222 | 33 | 4 |', 80)).toEqual(['abc │  b    r  d', '────┼───────────', '1   │ 222  33  4'])
})

const flatRows = (rows: ReturnType<typeof mdRows>) => rows.map(r => ('spans' in r ? r.spans.map(s => s.text).join('') : ''))

test('bar: false draws the first separator as a plain gap and the rule with no ┼', () => {
  const md = '| a | b |\n|---|---|\n| 1 | 2 |'
  expect(flatRows(mdRows(md, 20))).toEqual(['a │ b', '──┼──', '1 │ 2'])
  expect(flatRows(mdRows(md, 20, { gap: 3, bar: false }))).toEqual(['a   b', '─────', '1   2'])
})

test('gapMax spreads the gaps of a table that fits, evenly, and defaults to no spread', () => {
  const md = '| a | b | c |\n|---|---|---|\n| 1 | 2 | 3 |'
  const gapped = (width: number, fit: object) => flatRows(mdRows(md, width, { gap: 3, bar: false, ...fit }))[0]
  expect(gapped(30, { gapMax: 6 })).toBe('a      b      c')
  expect(gapped(11, { gapMax: 6 })).toBe('a    b    c')
  expect(gapped(9, { gapMax: 6 })).toBe('a   b   c')
  expect(gapped(30, {})).toBe('a   b   c')
})

test('apart keeps a blank row between body rows', () => {
  const rows = flatRows(mdRows('| a | b |\n|---|---|\n| 1 | 2 |\n| 3 | 4 |', 20, { apart: true }))
  expect(rows).toHaveLength(5)
  expect(rows[3]!.replace('│', '').trim()).toBe('')
})

const TABLE = { gap: 3, gapMax: 6, bar: false }
const marksOf = (rows: ReturnType<typeof mdRows>) => rows.map(r => ('spans' in r ? r.line ?? '' : ''))

test('the header rule is marked head, and the blank row between body rows is marked row', () => {
  const rows = mdRows('| a | b |\n|---|---|\n| 1 | alpha beta gamma delta epsilon zeta eta theta |\n| 2 | short |', 30, TABLE)
  expect(flatRows(rows)).toEqual(['a      b' + ' '.repeat(21), '─'.repeat(29), '1      alpha beta gamma delta', '       epsilon zeta eta theta', ' '.repeat(29), '2      short' + ' '.repeat(17)])
  expect(marksOf(rows)).toEqual(['', 'head', '', '', 'row', ''])
})
test('a fitting table marks only its rule', () => {
  const rows = mdRows('| a | b |\n|---|---|\n| 1 | 2 |', 20, TABLE)
  expect(flatRows(rows)).toEqual(['a      b', '────────', '1      2'])
  expect(marksOf(rows)).toEqual(['', 'head', ''])
})
test('a one-column table marks its rule and has no gap rows', () => {
  const rows = mdRows('| a |\n|---|\n| 1 |\n| 2 |', 20, TABLE)
  expect(flatRows(rows)).toEqual(['a', '─', '1', '2'])
  expect(marksOf(rows)).toEqual(['', 'head', '', ''])
})
test('a --- line after a table and a blank line is a rule row', () => {
  const rows = mdRows('| a | b |\n|---|---|\n| 1 | 2 |\n\n---', 20, TABLE)
  expect(rows.at(-1)).toEqual({ indent: 0, spans: [{ text: '─'.repeat(20) }], line: 'head' })
})

test('a --- line right under a table is a rule row, not a body row', () => {
  const rows = mdRows('| a | b |\n|---|---|\n| 1 | 2 |\n---', 20, TABLE)
  expect(rows.at(-1)).toEqual({ indent: 0, spans: [{ text: '─'.repeat(20) }], line: 'head' })
  expect(rows.at(-2)).not.toEqual({ indent: 0, spans: [] })
})

test('a thematic break draws a full-width rule row, whatever its marker', () => {
  expect(texts('---\n***\n___\n- - -\n* * *', 5)).toEqual(Array(5).fill('─'.repeat(5)))
  expect(mdRows('---', 6)).toEqual([{ indent: 0, spans: [{ text: '─'.repeat(6) }], line: 'head' }])
  expect(texts('- -', 8)).toEqual(['- -'])
})

test('a rule takes no line under it; a rule under text starts its own row', () => {
  expect(texts('---\nname: a', 8)).toEqual(['─'.repeat(8), 'name: a'])
  expect(texts('Title\n---', 20)).toEqual(['Title', '─'.repeat(20)])
})

test('front matter draws as yaml rows, blank lines inside too, then a blank row', () => {
  expect(mdRows('---\nname: a\n\nb: c\n---\n\nbody', 80)).toEqual([
    { code: '---', language: 'yaml' },
    { code: 'name: a', language: 'yaml' },
    { code: '', language: 'yaml' },
    { code: 'b: c', language: 'yaml' },
    { code: '---', language: 'yaml' },
    { indent: 0, spans: [] },
    { indent: 0, spans: [{ text: 'body' }] },
  ])
  expect(mdLayout('---\nname: a\n\nb: c\n---\n\nbody', 80).lines).toEqual([0, 1, 2, 3, 4, 4, 6])
})

test('front matter closes at the next --- line', () => {
  expect(mdRows('---\nA\n\n---\nB', 80)).toEqual([
    { code: '---', language: 'yaml' },
    { code: 'A', language: 'yaml' },
    { code: '', language: 'yaml' },
    { code: '---', language: 'yaml' },
    { indent: 0, spans: [] },
    { indent: 0, spans: [{ text: 'B' }] },
  ])
})
test('a table whose gaps cannot reach 3 draws stacked, with no rule', () => {
  const rows = mdRows('| a | b |\n|---|---|\n| 1 | 2 |', 4, TABLE)
  expect(flatRows(rows)).toEqual(['a:', '1', 'b:', '2'])
  expect(marksOf(rows)).toEqual(['', '', '', ''])
})
test('a stacked table marks only the line between rows, none after the last', () => {
  const rows = mdRows('| name | value |\n|---|---|\n| alpha | beta gamma delta epsilon zeta eta theta iota kappa lambda mu nu xi omicron |\n| b | c |', 20, TABLE)
  expect(flatRows(rows)[0]).toBe('name: alpha')
  const marks = marksOf(rows)
  expect(marks.filter(Boolean)).toEqual(['row'])
  expect(flatRows(rows).slice(marks.indexOf('row') + 1)).toEqual(['name: b', 'value: c'])
})

test('a stacked table drops body rows with no text, so row lines never touch or sit at an end', () => {
  const rows = mdRows('| name | value |\n|---|---|\n|  |  |\n| x | 1 |\n|  |  |\n| y | 2 |\n|  |  |', 11, TABLE)
  expect(flatRows(rows)).toEqual(['name: x', 'value: 1', ' '.repeat(11), 'name: y', 'value: 2'])
  expect(marksOf(rows)).toEqual(['', '', 'row', '', ''])
})

test('a wrapped table with gapMax trims each column to its widest line, so the gaps are equal and within gap..gapMax', () => {
  const word = (c: string, n: number, k: number) => Array.from({ length: n }, () => c.repeat(k)).join(' ')
  // The three short rows keep the grid shorter than its stacked form.
  const md = `| a | b | c |\n|---|---|---|\n| ${word('a', 9, 8)} | ${word('b', 12, 6)} | ${word('c', 7, 9)} |\n| ${word('a', 3, 8)} | ${word('b', 4, 6)} | ${word('c', 9, 9)} |${'\n| a | b | c |'.repeat(3)}`
  const width = 70
  const gaps = (fit: object) => {
    const rows = flatRows(mdRows(md, width, { gap: 3, bar: false, ...fit }))
    const ends = (c: string) => Math.max(...rows.map(t => t.lastIndexOf(c)))
    const starts = (c: string) => Math.min(...rows.filter(t => t.includes(c)).map(t => t.indexOf(c)))
    return [starts('b') - ends('a') - 1, starts('c') - ends('b') - 1]
  }
  const [x, y] = gaps({ gapMax: 6 })
  expect(x).toBe(y)
  expect(x).toBeGreaterThanOrEqual(3)
  expect(x).toBeLessThanOrEqual(6)
  // Without the trim the wrapped columns leave slack that reads as uneven gaps.
  expect(gaps({ gapMax: 3 })[0]).not.toBe(gaps({ gapMax: 3 })[1])
  expect(Math.max(...flatRows(mdRows(md, width, { gap: 3, bar: false, gapMax: 6 })).map(t => t.length))).toBeLessThanOrEqual(width)
  expect(flatRows(mdRows(md, width, { gap: 3, bar: false, gapMax: 3 }))).toEqual(flatRows(mdRows(md, width, { gap: 3, bar: false })))
})

test('a wrapped table with gapMax reaches width exactly, the rounding remainder going to the last column, gaps equal; a fitting table still hugs', () => {
  const word = (c: string, n: number, k: number) => Array.from({ length: n }, () => c.repeat(k)).join(' ')
  const md = `| a | b | c |\n|---|---|---|\n| ${word('a', 8, 5)} | ${word('b', 9, 6)} | ${word('c', 7, 4)} |\n| ${word('a', 3, 5)} | ${word('b', 4, 6)} | ${word('c', 5, 4)} |`
  let checked = 0
  for (let width = 50; width <= 130; width++) {
    const rows = flatRows(mdRows(md, width, { gap: 3, bar: false, gapMax: 6 }))
    // A width too narrow for a grid draws the stacked form.
    if (!/^─+$/.test(rows[1]!)) continue
    const longest = Math.max(...rows.map(t => t.length))
    const ends = (c: string) => Math.max(...rows.map(t => t.lastIndexOf(c)))
    const starts = (c: string) => Math.min(...rows.filter(t => t.includes(c)).map(t => t.indexOf(c)))
    const gapAB = starts('b') - ends('a') - 1
    const gapBC = starts('c') - ends('b') - 1
    if (gapAB >= 6 || gapBC >= 6) continue
    checked++
    expect(longest).toBe(width)
    expect(gapAB).toBe(gapBC)
  }
  expect(checked).toBeGreaterThan(0)
  const fits = flatRows(mdRows('| a | b |\n|---|---|\n| 1 | 2 |', 60, { gap: 3, gapMax: 6, bar: false }))
  expect(fits.map(t => t.length)).toEqual([8, 8, 8])
})

test('the rounding remainder trails a right- or center-aligned last column, so its gap stays equal', () => {
  const word = (c: string, n: number, k: number) => Array.from({ length: n }, () => c.repeat(k)).join(' ')
  for (const mark of ['---:', ':---:']) {
    const md = `| a | b | c |\n|---|---|${mark}|\n| ${word('a', 8, 5)} | ${word('b', 9, 6)} | ${word('c', 7, 4)} |\n| ${word('a', 3, 5)} | ${word('b', 4, 6)} | ${word('c', 5, 4)} |`
    let checked = 0
    for (let width = 50; width <= 130; width++) {
      const rows = flatRows(mdRows(md, width, { gap: 3, bar: false, gapMax: 6 }))
      if (!/^─+$/.test(rows[1]!)) continue
      const ends = (c: string) => Math.max(...rows.map(t => t.lastIndexOf(c)))
      const starts = (c: string) => Math.min(...rows.filter(t => t.includes(c)).map(t => t.indexOf(c)))
      const gapAB = starts('b') - ends('a') - 1
      if (gapAB >= 6) continue
      checked++
      expect(Math.max(...rows.map(t => t.length))).toBe(width)
      expect(starts('c') - ends('b') - 1).toBe(gapAB)
    }
    expect(checked).toBeGreaterThan(0)
  }
})

test('underscore marks follow the intraword rule', () => {
  expect(mdRows('_x_ and __y__ and __init__', 80)).toEqual([{ indent: 0, spans: [{ text: 'x', italic: true }, { text: ' and ' }, { text: 'y', bold: true }, { text: ' and ' }, { text: 'init', bold: true }] }])
  expect(mdRows('snake_case and my_file.ts', 80)).toEqual([{ indent: 0, spans: [{ text: 'snake_case and my_file.ts' }] }])
  expect(mdRows('café_x_', 80)).toEqual([{ indent: 0, spans: [{ text: 'café_x_' }] }])
  expect(mdRows(`_${'a'.repeat(1001)}_`, 2000)).toEqual([{ indent: 0, spans: [{ text: `_${'a'.repeat(1001)}_` }] }])
})

test('autolinks draw as links; another scheme stays text', () => {
  expect(mdRows('<https://x.io>', 80)).toEqual([{ indent: 0, spans: [{ text: 'https://x.io', href: 'https://x.io' }] }])
  expect(mdRows('See https://x.io.', 80)).toEqual([{ indent: 0, spans: [{ text: 'See ' }, { text: 'https://x.io', href: 'https://x.io' }, { text: '.' }] }])
  expect(mdRows('(see https://x.io)', 80)).toEqual([{ indent: 0, spans: [{ text: '(see ' }, { text: 'https://x.io', href: 'https://x.io' }, { text: ')' }] }])
  expect(mdRows('<ftp://x>', 80)).toEqual([{ indent: 0, spans: [{ text: '<ftp://x>' }] }])
  expect(mdRows('https://. xhttps://a.io', 80)).toEqual([{ indent: 0, spans: [{ text: 'https://. xhttps://a.io' }] }])
})

test('a long autolink draws as text', () => {
  const long = `https://x.io/${'a'.repeat(2100)}`
  expect(mdRows(long, 3000)).toEqual([{ indent: 0, spans: [{ text: long }] }])
  expect(mdRows(`<${long}>`, 3000)).toEqual([{ indent: 0, spans: [{ text: `<${long}>` }] }])
})

test('link text does not nest links', () => {
  expect(mdRows('[https://x.io](https://y.io)', 80)).toEqual([{ indent: 0, spans: [{ text: 'https://x.io', href: 'https://y.io' }] }])
})

test('a URL keeps its underscores in one link', () => {
  expect(mdRows('see https://x.io/__init__ now', 80)).toEqual([{ indent: 0, spans: [{ text: 'see ' }, { text: 'https://x.io/__init__', href: 'https://x.io/__init__' }, { text: ' now' }] }])
})

test('code span contents stay code', () => {
  expect(mdRows('`__init__` and `https://x.io` **`a`**', 80)).toEqual([{ indent: 0, spans: [{ text: '__init__', code: true }, { text: ' and ' }, { text: 'https://x.io', code: true }, { text: ' ' }, { text: 'a', bold: true, code: true }] }])
})

test('marks nest in bold, italic, strike and link text', () => {
  expect(mdRows('**see `x`**', 80)).toEqual([{ indent: 0, spans: [{ text: 'see ', bold: true }, { text: 'x', bold: true, code: true }] }])
  expect(mdRows('[**b** and `c`](https://x.io)', 80)).toEqual([{ indent: 0, spans: [
    { text: 'b', bold: true, href: 'https://x.io' }, { text: ' and ', href: 'https://x.io' }, { text: 'c', code: true, href: 'https://x.io' },
  ] }])
  expect(mdRows('*a **b** c*', 80)).toEqual([{ indent: 0, spans: [{ text: 'a ', italic: true }, { text: 'b', italic: true, bold: true }, { text: ' c', italic: true }] }])
  expect(mdRows('~~a `b` c~~', 80)).toEqual([{ indent: 0, spans: [{ text: 'a ', strike: true }, { text: 'b', strike: true, code: true }, { text: ' c', strike: true }] }])
})

test('adjacent code spans stay apart; a space keeps only the marks both sides share', () => {
  expect(mdRows('`a.ts` `b.ts`', 80)).toEqual([{ indent: 0, spans: [{ text: 'a.ts', code: true }, { text: ' ' }, { text: 'b.ts', code: true }] }])
  expect(mdRows('**a `b` c**', 80)).toEqual([{ indent: 0, spans: [{ text: 'a ', bold: true }, { text: 'b', bold: true, code: true }, { text: ' c', bold: true }] }])
})

test('a code span drawn on two rows keeps its text as whole on each piece', () => {
  expect(mdRows('`abcdefghij`', 8)).toEqual([
    { indent: 0, spans: [{ text: 'abcdefgh', code: true, whole: 'abcdefghij' }] },
    { indent: 0, spans: [{ text: 'ij', code: true, whole: 'abcdefghij' }] },
  ])
  expect(mdRows('`ab cd`', 4)).toEqual([
    { indent: 0, spans: [{ text: 'ab', code: true, whole: 'ab cd' }] },
    { indent: 0, spans: [{ text: 'cd', code: true, whole: 'ab cd' }] },
  ])
  expect(mdRows('`a.ts`', 80)).toEqual([{ indent: 0, spans: [{ text: 'a.ts', code: true }] }])
})

test('two trailing spaces end a row, in a list item too', () => {
  expect(texts('aaa  \nbbb', 80)).toEqual(['aaa', 'bbb'])
  expect(texts('- aaa  \n  bbb', 80)).toEqual(['- aaa', '  bbb'])
  expect(mdLayout('aaa  \nbbb', 80).lines).toEqual([0, 0])
})

test('a trailing backslash ends a row and is not drawn; an escaped backslash is text', () => {
  expect(texts('aaa\\\nbbb', 80)).toEqual(['aaa', 'bbb'])
  expect(texts('aaa\\\\\nbbb', 80)).toEqual(['aaa\\ bbb'])
  expect(texts('aaa\\  \nbbb', 80)).toEqual(['aaa\\', 'bbb'])
  expect(mdRows('https://x.io\\\nnext', 80)[0]).toEqual({ indent: 0, spans: [{ text: 'https://x.io', href: 'https://x.io' }] })
})

test('a mark spans a break', () => {
  expect(mdRows('**a  \nb**', 80)).toEqual([{ indent: 0, spans: [{ text: 'a', bold: true }] }, { indent: 0, spans: [{ text: 'b', bold: true }] }])
})

test('no break before a new item, a heading or the block end', () => {
  expect(texts('aaa  \n- bbb', 80)).toEqual(['aaa', '- bbb'])
  expect(texts('# Head  \naaa', 80)).toEqual(['Head', '─'.repeat(80), 'aaa'])
  expect(texts('aaa\nbbb  ', 80)).toEqual(['aaa bbb'])
  expect(texts('aaa\\', 80)).toEqual(['aaa\\'])
})

test('a code span over a line ending stays one span', () => {
  expect(mdRows('`a  \nb`', 80)).toEqual([{ indent: 0, spans: [{ text: 'a b', code: true }] }])
  expect(mdRows('`a\\\nb`', 80)).toEqual([{ indent: 0, spans: [{ text: 'a\\ b', code: true }] }])
})

test('quote rows carry their depth; the text wraps inside the bars', () => {
  expect(mdRows('> aaa bbb ccc', 9)).toEqual([
    { indent: 0, spans: [{ text: 'aaa bbb' }], quote: 1 },
    { indent: 0, spans: [{ text: 'ccc' }], quote: 1 },
  ])
  expect(mdRows('> > a', 9)).toEqual([{ indent: 0, spans: [{ text: 'a' }], quote: 2 }])
})

test('quote rows wrap inside their bars at a narrow width', () => {
  expect(mdRows('> aaa bbb', 4)).toEqual([
    { indent: 0, spans: [{ text: 'aa' }], quote: 1 },
    { indent: 0, spans: [{ text: 'a' }], quote: 1 },
    { indent: 0, spans: [{ text: 'bb' }], quote: 1 },
    { indent: 0, spans: [{ text: 'b' }], quote: 1 },
  ])
})

test('a list, heading or rule inside a quote keeps its own row shape', () => {
  expect(mdRows('> - a', 9)).toEqual([{ indent: 0, spans: [{ text: '- ' }, { text: 'a' }], quote: 1 }])
  expect(mdRows('> # T', 9)).toEqual([
    { indent: 0, spans: [{ text: 'T', bold: true }], level: 1, quote: 1 },
    { indent: 0, spans: [{ text: '─'.repeat(7) }], line: 'row', quote: 1 },
  ])
  expect(mdRows('> ---', 9)).toEqual([{ indent: 0, spans: [{ text: '─'.repeat(7) }], line: 'head', quote: 1 }])
})

test('the space after > is optional; a nested list keeps its indent inside a quote', () => {
  expect(mdRows('>b', 9)).toEqual([{ indent: 0, spans: [{ text: 'b' }], quote: 1 }])
  expect(mdRows('> - a\n>   - b', 9)).toEqual([
    { indent: 0, spans: [{ text: '- ' }, { text: 'a' }], quote: 1 },
    { indent: 2, spans: [{ text: '- ' }, { text: 'b' }], quote: 1 },
  ])
})

test('a bare > ends the quote paragraph; a plain line after a quote is lazy and joins it', () => {
  expect(mdRows('> a\n>\n> b', 9)).toEqual([
    { indent: 0, spans: [{ text: 'a' }], quote: 1 },
    { indent: 0, spans: [], quote: 1 },
    { indent: 0, spans: [{ text: 'b' }], quote: 1 },
  ])
  expect(mdLayout('> a\n>\n> b', 9).lines).toEqual([0, 1, 2])
  expect(mdRows('> a\nb', 9)).toEqual([{ indent: 0, spans: [{ text: 'a b' }], quote: 1 }])
  expect(mdRows('> a\n>> b', 9)).toEqual([
    { indent: 0, spans: [{ text: 'a' }], quote: 1 },
    { indent: 0, spans: [{ text: 'b' }], quote: 2 },
  ])
})

test('a > line after a plain line starts a new item', () => {
  expect(mdRows('a\n> b', 9)).toEqual([
    { indent: 0, spans: [{ text: 'a' }] },
    { indent: 0, spans: [{ text: 'b' }], quote: 1 },
  ])
})

test('a task item draws its box in place of the list marker, and its text is not struck', () => {
  expect(texts('- [ ] buy\n- [x] done\n1. [X] ok', 20)).toEqual(['☐ buy', '☑ done', '☑ ok'])
  expect(mdRows('- [x] done', 20)).toEqual([{ indent: 0, spans: [{ text: '☑ ' }, { text: 'done' }] }])
  expect(mdRows('- [x](https://a)', 40)).toEqual([{ indent: 0, spans: [{ text: '- ' }, { text: 'x', href: 'https://a' }] }])
})

test('a task item with no text still draws its box', () => {
  expect(mdRows('- [ ]', 20)).toEqual([{ indent: 0, spans: [{ text: '☐ ' }] }])
  expect(mdRows('> - [x]', 20)).toEqual([{ indent: 0, spans: [{ text: '☑ ' }], quote: 1 }])
})

test('a fence wraps each line to the width less its frame; the card maps to its fence lines, closed or not', () => {
  const body = (md: string) => mdRows(md, 8).filter(r => 'code' in r && r.card === 'body').map(r => 'code' in r && r.code)
  expect(body('```\nabcdefghij\n\n```')).toEqual(['abcd', 'efgh', 'ij', ''])
  expect(mdLayout('x\n\n```\nabcdefghij\nk', 8).lines).toEqual([0, 0, 2, 3, 3, 3, 4, 4])
  expect(mdRows('```\na', 80).map(r => ('code' in r ? r.card : '')) ).toEqual(['top', 'body', 'bottom'])
  expect(mdRows('---\nname: a\n---', 80).every(r => 'code' in r && !r.card)).toBe(true)
})

test('a fence wrap never splits an emoji', () => {
  const body = mdRows('```\nab😀cd\n```', 7).filter(r => 'code' in r && r.card === 'body').map(r => 'code' in r && r.code)
  expect(body).toEqual(['ab😀', 'cd'])
})
