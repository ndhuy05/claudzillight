import { expect, test } from 'claude-code/testing'

import { mdLayout, mdRows, mdTopFor } from '../hooks/markdown'

const texts = (md: string, width: number) => mdRows(md, width).map(r => ('code' in r ? `code:${r.code}` : ' '.repeat(r.indent) + r.spans.map(s => s.text).join('')))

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

test('headings bold; list items hang under their text; nested lists keep their indent', () => {
  expect(mdRows('## Hi there', 80)).toEqual([{ indent: 0, spans: [{ text: 'Hi there', bold: true }] }])
  expect(texts('- aaa bbb ccc\n  ddd\n  - eee\n1. fff', 9)).toEqual(['- aaa bbb', '  ccc ddd', '  - eee', '1. fff'])
})

test('a fence draws one code row per line with its language; a table draws as a grid', () => {
  expect(mdRows('```ts\nconst a = 1\n\nb()\n```', 80)).toEqual([
    { code: 'const a = 1', language: 'ts' },
    { code: '', language: 'ts' },
    { code: 'b()', language: 'ts' },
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
  const md = '| a | b |\n|---|---|\n| ' + 'x'.repeat(100) + ' | b |'
  expect(texts(md, 80)).toEqual([
    'a' + ' '.repeat(47) + ' │ b',
    '─'.repeat(49) + '┼' + '─'.repeat(2),
    'x'.repeat(48) + ' │ b',
    'x'.repeat(48) + ' │  ',
    'x'.repeat(4) + ' '.repeat(44) + ' │  ',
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
  const md = '| a | b |\n|---|---|\n| ' + 'x'.repeat(40) + ' |  |'
  expect(texts(md, 40)).toEqual([
    'a' + ' '.repeat(35) + ' │ b',
    '─'.repeat(37) + '┼' + '─'.repeat(2),
    'x'.repeat(36) + ' │  ',
    'x'.repeat(4) + ' '.repeat(32) + ' │  ',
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
  const md = '| alpha beta gamma delta epsilon zeta | b |\n|---|---|\n| x | y |'
  expect(texts(md, 36)).toEqual([
    'alpha beta gamma delta epsilon' + ' '.repeat(2) + ' │ b',
    'zeta' + ' '.repeat(28) + ' │  ',
    '─'.repeat(33) + '┼' + '─'.repeat(2),
    'x' + ' '.repeat(31) + ' │ y',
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

test('a table 4 rows taller than its scroll layout draws the list', () => {
  const md = '| a | b |\n|---|---|\n| x | ' + 'x'.repeat(200) + ' |'
  expect(texts(md, 20)).toEqual(['x — b:', ...Array.from({ length: 10 }, () => 'x'.repeat(20))])
})

// 140 x at 20 cols: fit width 16 wraps to 9 lines, scroll width 28 to 5, so 11 - (7 + 1) = 3 = EXTRA.
test('a table exactly EXTRA rows taller than its scroll layout keeps its fit layout', () => {
  const md = '| a | b |\n|---|---|\n| x | ' + 'x'.repeat(140) + ' |'
  const fit = texts(md, 20)
  expect(fit).toHaveLength(11)
  expect(fit[2]).toBe('x │ ' + 'x'.repeat(16))
})

test('a long column that would fall below FLOOR draws the list', () => {
  const md = '| a | b |\n|---|---|\n| x | ' + 'x'.repeat(56) + ' |'
  expect(texts(md, 18)).toEqual(['x — b:', 'x'.repeat(18), 'x'.repeat(18), 'x'.repeat(18), 'x'.repeat(2)])
})

test('a one-column table too wide draws its fit layout, with a header and a rule', () => {
  const md = '| name |\n|---|\n| ' + 'x'.repeat(40) + ' |'
  expect(texts(md, 20)).toEqual(['name' + ' '.repeat(16), '─'.repeat(20), 'x'.repeat(20), 'x'.repeat(20)])
  expect(mdLayout(md, 20).lines).toEqual([0, 1, 2, 2])
})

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
  expect(rows.length).toBe(6)
  expect(lines).toEqual([0, 0, 2, 3, 4, 5])
})

test('inline triple backticks are a code span, not a fence; quotes lose > on every line; comments and empty blocks draw nothing', () => {
  expect(texts('```foo``` bar\n\nnext', 80)).toEqual(['foo bar', '', 'next'])
  expect(texts('> a\n> b', 80)).toEqual(['a b'])
  expect(texts('a\n\n<!-- hidden -->\n\n```\n```\n\nb', 80)).toEqual(['a', '', 'b'])
})

test('control characters in a body draw as spaces; a fence keeps its tab', () => {
  expect(JSON.stringify(mdRows('a\x1b[31mred\x07\n\n```\n\tb\x1bc\n```', 80))).not.toMatch(/\\u00(0[0-8b-f]|1|7f)/)
  expect(mdRows('```\n\tb\x1bc\n```', 80)).toEqual([{ code: '\tb c', language: undefined }])
})

test('only http and https links stay links: the text of any other scheme draws plain', () => {
  expect(mdRows('[a](x-handler://run) [b](file:///etc/passwd)', 80)).toEqual([{ indent: 0, spans: [{ text: 'a b' }] }])
  expect(mdRows('[a](HTTP://x.io)', 80)).toEqual([{ indent: 0, spans: [{ text: 'a', href: 'HTTP://x.io' }] }])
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
  expect(lines).toEqual([0, 0, 2, 2, 5, 6, 6, 9])
  expect(mdTopFor(lines, 3)).toBe(2)
  expect(mdTopFor(lines, 6)).toBe(5)
  expect(mdTopFor(lines, 10)).toBe(7)
  expect(mdTopFor(lines, 0)).toBe(0)
})

test('a grid one column too wide draws as the list, which keeps column names', () => {
  const md = '| # | file | status |\n|---|---|---|\n| 1 | a.ts | ok |\n| 2 | b.ts | failed |'
  expect(texts(md, 16)[0]).toEqual('# │ file  status')
  expect(texts(md, 15)).toEqual(['1 — file: a.ts', '· status: ok', '2 — file: b.ts', '· status:', 'failed'])
})

test('a pane one column wide breaks a word wider than the pane across rows', () => {
  expect(texts('| x | y |\n|---|---|\n| 1 | 2 |', 1)).toEqual(['1', '—', 'y', ':', '2'])
})

test('a pane of width 0 draws the list without hanging', () => {
  expect(texts('| x | y |\n|---|---|\n| 1 | 2 |', 0)).toEqual(['1', '—', 'y', ':', '2'])
})

test('a blank header name drops its label; a blank value drops its cell', () => {
  expect(texts('| name |  |\n|---|---|\n| x | 1 |', 7)).toEqual(['x — 1'])
  expect(texts('| name | n |\n|---|---|\n| x |  |', 7)).toEqual(['x'])
})

test("a list row's first cell is bold unless it has its own marks", () => {
  expect(mdRows('| a | b |\n|---|---|\n| **foo** | 1 |\n| plain | 2 |\n| `x` | 3 |', 8)).toEqual([
    { indent: 0, spans: [{ bold: true, text: 'foo' }, { text: ' — b:' }] },
    { indent: 0, spans: [{ text: '1' }] },
    { indent: 0, spans: [{ bold: true, text: 'plain' }, { text: ' —' }] },
    { indent: 0, spans: [{ text: 'b: 2' }] },
    { indent: 0, spans: [{ code: true, text: 'x' }, { text: ' — b: 3' }] },
  ])
})

test('a header-only table too wide for the grid draws its column names', () => {
  expect(texts('| a | b |\n|---|---|', 4)).toEqual(['a ·', 'b'])
})

test('a list keeps its source lines: every wrapped piece of an entry, and the header-only entry', () => {
  expect(mdLayout('# T\n\n| a | b |\n|---|---|\n| 1 | 2 |\n| 3 | 4 |', 4).lines).toEqual([0, 0, 4, 4, 5, 5])
  expect(mdLayout('# T\n\n| a | b |\n|---|---|', 4).lines).toEqual([0, 0, 2, 2])
})

test('each column aligns to its separator marker: left by default, center for :-:, right for --:', () => {
  expect(texts('| abc | b | r | d |\n|:--|:-:|--:|---|\n| 1 | 222 | 33 | 4 |', 80)).toEqual(['abc │  b    r  d', '────┼───────────', '1   │ 222  33  4'])
})
