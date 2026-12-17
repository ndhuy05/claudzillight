import { expect, mock, test } from 'claude-code/testing'

import { split } from '../hooks/register'
import { alignNumeric, padTable } from '../hooks/table'

test('a numeric column aligns right, a placeholder included', () => {
  expect(alignNumeric('| # | n |\n|---|---|\n| **1** | 12 |\n| **2** | — |'))
    .toBe('| # | n |\n|---:|---:|\n| **1** | 12 |\n| **2** | — |')
})

test('a column with a word stays left, and a header number does not count', () => {
  expect(alignNumeric('| 2026 | w |\n|---|---|\n| x | 3 |')).toBe('| 2026 | w |\n|---|---:|\n| x | 3 |')
})

test('a column with no number stays left, and a column marked :--- stays left', () => {
  expect(alignNumeric('| n |\n|---|\n| — |\n| - |')).toBe('| n |\n|---|\n| — |\n| - |')
  expect(alignNumeric('| n | m |\n|:---|---|\n| 12 | 3 |')).toBe('| n | m |\n|:---|---:|\n| 12 | 3 |')
})

test('signs, currency, separators, units and a space before a unit count as numbers', () => {
  expect(alignNumeric('| v |\n|---|\n| ~1,200 |\n| +3.5% |\n| $4k |\n| -2 |\n| 12ms |\n| 1.5x |\n| 3 min |'))
    .toBe('| v |\n|---:|\n| ~1,200 |\n| +3.5% |\n| $4k |\n| -2 |\n| 12ms |\n| 1.5x |\n| 3 min |')
})

test('an escaped pipe is one cell', () => {
  expect(alignNumeric('| k | n |\n|---|---|\n| x \\| y | 3 |')).toBe('| k | n |\n|---|---:|\n| x \\| y | 3 |')
})

test('padTable pads each column to its widest cell and keeps each alignment', () => {
  expect(padTable('| a | mid | c |\n|:---|:---:|---:|\n| long | x | 1 |')).toBe(
    '| a    | mid | c |\n|:-----|:---:|--:|\n| long |  x  | 1 |',
  )
})

test('padTable fills a short row and keeps a row with extra cells whole', () => {
  expect(padTable('| a | b |\n|---|---|\n| x |\n| 1 | 2 | 3 |')).toBe(
    '| a | b |   |\n|---|---|---|\n| x |   |   |\n| 1 | 2 | 3 |',
  )
})

test('a top-level table is a table part', () => {
  expect(split('Intro\n\n| a | b |\n|---|---|\n| 1 | 2 |')).toEqual([
    { text: 'Intro' }, { table: '| a | b |\n|---|---|\n| 1 | 2 |' }])
})

test('a table inside a fence stays code', () => {
  expect(split('```md\n| a |\n|---|\n```')).toEqual([{ code: { lang: 'md', body: '| a |\n|---|' } }])
})

test('an indented or quoted table stays text', () => {
  expect(split('- item\n\n  | a |\n  |---|\n  | 1 |')).toEqual([{ text: '- item\n\n  | a |\n  |---|\n  | 1 |' }])
  expect(split('> | a |\n> |---|\n> | 1 |')).toEqual([{ text: '> | a |\n> |---|\n> | 1 |' }])
})

test('a table with a CJK character, ✅, 🚀 or ❤️ stays text', () => {
  for (const t of ['| 中文 | b |\n|---|---|\n| 1 | 2 |', '| ✅ | b |\n|---|---|\n| 1 | 2 |', '| 🚀 | b |\n|---|---|\n| 1 | 2 |', '| ❤️ | b |\n|---|---|\n| 1 | 2 |'])
    expect(split(t)).toEqual([{ text: t }])
})

test('a table with ✓ or ✗ is a table part', () => {
  expect(split('| ✓ | b |\n|---|---|\n| ✗ | 2 |')).toEqual([{ table: '| ✓ | b |\n|---|---|\n| ✗ | 2 |' }])
})

test('a table is a table part once its delimiter line exists, partial last row included', () => {
  expect(split('| a | b |')).toEqual([{ text: '| a | b |' }])
  expect(split('| a | b |\n|---|---|')).toEqual([{ table: '| a | b |\n|---|---|' }])
  expect(split('| a | b |\n|---|---|\n| 1 | 2')).toEqual([{ table: '| a | b |\n|---|---|\n| 1 | 2' }])
})

test('a text line right under a table, with no blank line, is text', () => {
  expect(split('| a |\n|---|\n| 1 |\nafter')).toEqual([{ table: '| a |\n|---|\n| 1 |' }, { text: 'after' }])
})

test('a fence line right under a table ends it', () => {
  expect(split('| a |\n|---|\n| 1 |\n```ts | x\nlet a\n```')).toEqual([{ table: '| a |\n|---|\n| 1 |' }, { code: { lang: 'ts', body: 'let a' } }])
})

const flat = (n: any): string => (typeof n === 'string' ? n : n.text ?? (n.children ?? []).map(flat).join(''))
// A table Box's rows, each as the text it draws.
const gridRows = async (ui: any, key: string) => ((await ui.find({ type: 'Box', key }))?.children ?? []).map(flat)

const draw = ($: any, on: any, requestId: string, text: string, isFirstOfReply = true, surface = 'terminal') => {
  on('ui.render', { component: 'AssistantMessage' }, (_$: any, e: any) => ({ type: 'Text' as const, children: [e.props.text] }))
  return $.ui.mount({ plugin: 'folio', surface, component: 'AssistantMessage', requestId,
    props: { text, isFirstOfReply }, viewport: { columns: 44, rows: 20 } })
}

const at = ($: any, requestId: string, text: string, columns: number) =>
  $.ui.mount({ plugin: 'folio', surface: 'terminal', component: 'AssistantMessage', requestId,
    props: { text, isFirstOfReply: false }, viewport: { columns, rows: 20 } })

test('a table draws with no frame and no bars, a bold header, and a ─ line under the header and under the last row, as wide as the table', async ($, on) => {
  const ui = await draw($, on, 'm1', 'Intro\n\n| a | b |\n|---|---|\n| 1 | 2 |')
  const texts: any[] = await ui.findAll({ type: 'Text' })
  expect(texts.some(t => /[╭╰├┤┼│]/.test(t.text))).toBe(false)
  // Viewport 44, 2-cell indent, 2 cells off the right: room 40, laid out at 37, so the gap is 6 and the content 1 + 6 + 1 = 8 wide.
  const rows = await gridRows(ui, 'table:m1:1')
  // Content rows sit 2 cells in; the lines are content + 2, starting 1 cell in.
  expect(rows[0]).toBe('  a      b')
  expect(rows[1]).toBe('─'.repeat(10))
  expect(rows[1]).toHaveLength(10)
  expect(rows.at(-1)).toBe('─'.repeat(10))
  const box0: any = await ui.find({ type: 'Box', key: 'table:m1:1' })
  expect(box0.children[1].props.paddingLeft).toBe(1)
  expect(box0.children.at(-1).props.paddingLeft).toBe(1)
  const lines = texts.filter(t => t.props.color === 'promptBorder' && /^─+$/.test(flat(t)))
  expect(lines.length).toBeGreaterThan(0)
  expect(texts.some(t => t.props.bold && t.text === 'a')).toBe(true)
  const box: any = await ui.find({ type: 'Box', key: 'table:m1:1' })
  expect(box?.props).toMatchObject({ paddingTop: 1, marginLeft: 2, width: 11 })
})

test('columns stand 6 cells apart on a wide chat, 3 on a narrow one, and between in the middle', async ($, on) => {
  const md = 'Intro\n\n| a | b |\n|---|---|\n| x | y |'
  // room = columns - 2, laid out at room - 3; the gap is room - 2 content cells, clamped to 3..6.
  on('ui.render', { component: 'AssistantMessage' }, (_$: any, e: any) => ({ type: 'Text' as const, children: [e.props.text] }))
  for (const [columns, gap] of [[100, 6], [10, 3], [12, 5]] as const) {
    const ui = await at($, `g${columns}`, md, columns)
    const rows = await gridRows(ui, `table:g${columns}:1`)
    expect(rows[2]).toBe(`  x${' '.repeat(gap)}y`)
    expect(rows[1]).toHaveLength(4 + gap)
  }
})

test('a right-aligned number column keeps its space on the left', async ($, on) => {
  const ui = await draw($, on, 'mf', 'Intro\n\n| a | n |\n|---|---:|\n| x | 55 |\n| y | 5 |')
  const rows = await gridRows(ui, 'table:mf:1')
  expect(rows[2]).toBe(`  x${' '.repeat(6)}55`)
  expect(rows[4]).toBe(`  y${' '.repeat(6)} 5`)
})


// The Box's rows that are a line, with the colour of the Text inside.
const lineColours = async (ui: any, key: string) =>
  ((await ui.find({ type: 'Box', key }))?.children ?? []).map((c: any) => {
    const t = c.type === 'Box' && c.props.paddingLeft === 1 ? c.children.find((g: any) => g.type === 'Text') : undefined
    return t && /^─+$/.test(flat(t)) ? t.props.color : undefined
  })

test('a line sits between body rows and at the bottom, in the tableLine colour, 1 cell in and content + 2 wide; no blank rows', async ($, on) => {
  const ui = await draw($, on, 'mb', 'Intro\n\n| a | b |\n|---|---|\n| 1 | 2 |\n| 3 | 4 |')
  const rows = (await gridRows(ui, 'table:mb:1')).map((t: string) => t.trim())
  // header, line, row, line, row, bottom line
  expect(rows.length).toBe(6)
  expect(rows[1]).toMatch(/^─+$/)
  expect(rows[2]).toMatch(/^1\s+2$/)
  expect(rows[3]).toBe('─'.repeat(10))
  expect(rows[4]).toMatch(/^3\s+4$/)
  expect(rows[5]).toBe('─'.repeat(10))
  expect(rows.includes('')).toBe(false)
  const colours = await lineColours(ui, 'table:mb:1')
  expect(colours).toEqual([undefined, 'promptBorder', undefined, '#263240', undefined, '#263240'])
})

test('a themed shared.tableLine colours the lines between rows and at the bottom, not the header line, and hud.divider does not reach them', async ($, on) => {
  on('session.start', (_: unknown, e: any) => ({ cwd: e.cwd }))
  on('env.get', (_: unknown, e: any) => ({ value: e.name === 'CLAUDE_CONFIG_DIR' ? '/cfg' : undefined }))
  on('fs.read', (_: unknown, e: any) => (e.path === '/cfg/claudzilla.json' ? { value: JSON.stringify({ palette: { shared: { tableLine: '#112233' }, hud: { divider: '#445566' } } }) } : { deny: 'ENOENT' }))
  on('process.run', () => ({ value: { exitCode: 0, stdout: '/repo\n', stderr: '' } }))
  on('ui.render', { component: 'AssistantMessage' }, (_$: any, e: any) => ({ type: 'Text' as const, children: [e.props.text] }))
  await $.session.start({ cwd: '/repo', surface: 'terminal', isInteractive: true })
  const ui = await $.ui.mount({ plugin: 'folio', surface: 'terminal', component: 'AssistantMessage', requestId: 'mt',
    props: { text: 'Intro\n\n| a | b |\n|---|---|\n| 1 | 2 |\n| 3 | 4 |', isFirstOfReply: false }, viewport: { columns: 44, rows: 20 } })
  expect(await lineColours(ui, 'table:mt:1')).toEqual([undefined, 'promptBorder', undefined, '#112233', undefined, '#112233'])
})

test('a reply that opens with a table puts ● beside its header, under a blank row', async ($, on) => {
  const ui = await draw($, on, 'm2', '| a | b |\n|---|---|\n| 1 | 2 |')
  const bullet = (await ui.findAll({ type: 'Text' })).find((t: any) => t.props.color === 'text' && t.text === '● ')
  expect(bullet).toBeDefined()
  const wrap = (await ui.findAll({ type: 'Box' })).find((b: any) => b.props.marginTop === 1 && b.text === '● ')
  expect(wrap).toBeDefined()
  expect((await ui.find({ type: 'Box', key: 'table:m2:0' }))?.props).toMatchObject({ paddingTop: 1 })
  const rows = await gridRows(ui, 'table:m2:0')
  expect(rows[0]).toMatch(/^ *a +b$/)
  expect(rows[2]).toMatch(/^ *1 +2$/)
})

test('a table under a code card, a diff card or another table gets 2 blank rows; under text or a rule, 1', async ($, on) => {
  const t = '| a | b |\n|---|---|\n| 1 | 2 |'
  on('ui.render', { component: 'AssistantMessage' }, (_$: any, e: any) => ({ type: 'Text' as const, children: [e.props.text] }))
  const gap = async (id: string, above: string) => {
    const ui = await at($, id, `${above}\n\n${t}`, 44)
    return (await ui.find({ type: 'Box', key: `table:${id}:1` }))?.props.paddingTop
  }
  expect(await gap('gc', '```text\nx\n```')).toBe(2)
  expect(await gap('gd', '```diff\n-a\n+b\n```')).toBe(2)
  expect(await gap('gt', t)).toBe(2)
  expect(await gap('gx', 'Intro')).toBe(1)
  expect(await gap('gr', '─'.repeat(10))).toBe(1)
})

test('the table Box is mono off the terminal, so other surfaces draw the grid in a monospaced cell', async ($, on) => {
  const ui = await draw($, on, 'mm', 'Intro\n\n| a | b |\n|---|---|\n| 1 | 2 |', true, 'desktop')
  const box: any = await ui.find({ type: 'Box', key: 'table:mm:1' })
  // Claude Code 2.1.326 refuses mono and draws the reply itself, so there is no Box to check.
  if (box) expect(box.props.mono).toBe(true)
})

test('the table Box on the terminal has no mono', async ($, on) => {
  const ui = await draw($, on, 'mt', 'Intro\n\n| a | b |\n|---|---|\n| 1 | 2 |')
  const box: any = await ui.find({ type: 'Box', key: 'table:mt:1' })
  expect(box).toBeDefined()
  expect(box.props).not.toHaveProperty('mono')
})

test('a column of _12_ and __3__ aligns right', () => {
  expect(alignNumeric('| n |\n|---|\n| _12_ |\n| __3__ |')).toBe('| n |\n|---:|\n| _12_ |\n| __3__ |')
})

test('a 10-row table of one-line rows draws 22 rows: header line, 10 rows, 9 lines between, bottom line', async ($, on) => {
  const body = Array.from({ length: 10 }, (_, k) => `| ${k} | row ${k} |`)
  const ui = await draw($, on, 'm9', ['Intro', '', '| n | v |', '|---|---|', ...body].join('\n'))
  const box: any = await ui.find({ type: 'Box', key: 'table:m9:1' })
  expect(box?.children.filter((c: any) => c.type === 'Text' || c.type === 'Box')).toHaveLength(22)
})

test('a numeric column aligns right, with a — placeholder', async ($, on) => {
  const ui = await draw($, on, 'm3', 'Intro\n\n| # | n | w |\n|---|---|---|\n| 1 | 12 | apples |\n| 2 | — | pears |')
  const rows = await gridRows(ui, 'table:m3:1')
  expect(rows[2]).toMatch(/^ *1 {6}12 {6}apples$/)
  expect(rows[4]).toMatch(/^ *2 {7}— {6}pears +$/)
})

test("a table too wide for the chat draws stacked, as margin's: a bold label per field", async ($, on) => {
  const c = (s: string) => s.repeat(30)
  const ui = await draw($, on, 'm4', `Intro\n\n| a | b | c |\n|---|---|---|\n| ${c('x')} | ${c('y')} | ${c('z')} |`)
  expect(await ui.find({ type: 'Text', text: /^─+$/ })).toBeUndefined()
  expect((await ui.findAll({ type: 'Text' })).some((t: any) => t.props.bold && t.text === 'b:')).toBe(true)
})

test('a stacked table draws a line between rows, none after the last', async ($, on) => {
  const ui = await draw($, on, 'ms', `Intro\n\n| a | b | c |\n|---|---|---|\n| ${'x'.repeat(30)} | ${'y'.repeat(30)} | ${'z'.repeat(30)} |\n| 1 | 2 | 3 |`)
  const rows = await gridRows(ui, 'table:ms:1')
  expect(rows.filter((t: string) => /^ *─+ *$/.test(t))).toHaveLength(1)
  expect(rows.at(-1)).not.toMatch(/─/)
})

test('a stacked row line is 40 cells at the text column, and a wrapped value continues 2 cells in', async ($, on) => {
  on('ui.render', { component: 'AssistantMessage' }, (_$: any, e: any) => ({ type: 'Text' as const, children: [e.props.text] }))
  const words = (n: number) => Array.from({ length: n }, () => 'word').join(' ')
  const row = `| ${words(24)} | ${words(17)} | ${words(17)} | ${words(17)} | ${words(17)} |`
  const ui = await at($, 'mw', `Intro\n\n| a | b | c | d | e |\n|---|---|---|---|---|\n${row}\n${row}`, 100)
  const rows = await gridRows(ui, 'table:mw:1')
  expect(rows[0]).toMatch(/^ {2}a: word/)
  expect(rows[1]).toMatch(/^ {4}word/)
  expect(rows.filter((t: string) => /─/.test(t))).toEqual(['  ' + '─'.repeat(40)])
})

test('a one-row stacked table has no line', async ($, on) => {
  const ui = await draw($, on, 'ml', `Intro\n\n| a | b | c |\n|---|---|---|\n| ${'x'.repeat(30)} | ${'y'.repeat(30)} | ${'z'.repeat(30)} |`)
  const rows = await gridRows(ui, 'table:ml:1')
  expect(rows.some((t: string) => /─/.test(t))).toBe(false)
})

test('a ragged row draws without error', async ($, on) => {
  const ui = await draw($, on, 'm5', 'Intro\n\n| a | b |\n|---|---|\n| 1 |\n| 3 | 4 | 5 |')
  const rows = await gridRows(ui, 'table:m5:1')
  expect(rows.some((t: string) => /^ *1 /.test(t))).toBe(true)
  expect(rows.some((t: string) => /^ *3 +4/.test(t))).toBe(true)
})

test('bold draws bold, code in permission, a link as a Link (spec Design 6, not in the Verify list)', async ($, on) => {
  const ui = await draw($, on, 'm6', 'Intro\n\n| a | b |\n|---|---|\n| **bold** | `code` [site](https://e.test) |')
  const texts = await ui.findAll({ type: 'Text' })
  expect(texts.some((t: any) => t.props.bold && t.text === 'bold')).toBe(true)
  expect(texts.some((t: any) => t.props.color === 'permission' && t.text === 'code')).toBe(true)
  expect((await ui.findAll({ type: 'Link' })).some((l: any) => l.props.href === 'https://e.test')).toBe(true)
})

test('a table 41 cells wide draws stacked, every row text (lead included) at most 38', async ($, on) => {
  // Natural width 41 (24 + 14 + 3 cells between) does not fit the room of 40, so it draws stacked, wrapped 4 cells short of the room.
  const ui = await draw($, on, 'm8', `Intro\n\n| ${'a'.repeat(24)} | ${'b'.repeat(14)} |\n|---|---|\n| x | y |`)
  const texts = await ui.findAll({ type: 'Text' })
  expect(Math.max(...texts.map((t: any) => t.text.length))).toBeLessThanOrEqual(38)
  expect(texts.some((t: any) => t.props.bold && t.text === `${'a'.repeat(24)}:`)).toBe(true)
})

test("a long column fills the chat width, past margin's 48-cell cap", async ($, on) => {
  on('ui.render', { component: 'AssistantMessage' }, (_$: any, e: any) => ({ type: 'Text' as const, children: [e.props.text] }))
  const ui = await $.ui.mount({ plugin: 'folio', surface: 'terminal', component: 'AssistantMessage', requestId: 'mw',
    props: { text: `Intro\n\n| # | topic | description |\n|---|---|---|\n| 1 | Rail gaps | ${'word '.repeat(40)}|`, isFirstOfReply: false },
    viewport: { columns: 100, rows: 20 } })
  const longest = Math.max(...(await ui.findAll({ type: 'Text', text: /^1 |^ {5}/ })).map((t: any) => t.text.length))
  // Capped at 48 the row is 1 + 3 + 5 + 3 + 48 = 60 cells; the grid takes the whole room, 100 - 0 - 2 = 98.
  expect(longest).toBeGreaterThan(60)
  expect(longest).toBeLessThanOrEqual(98)
})

test('columns stand at least 3 cells apart', async ($, on) => {
  const ui = await draw($, on, 'mg', 'Intro\n\n| a | b | c |\n|---|---|---|\n| 1 | 2 | 3 |')
  expect((await gridRows(ui, 'table:mg:1'))[2]).toMatch(/^ *1 {3,}2 {3,}3 *$/)
})

test("✓ and ✗ draw in folio's grid", async ($, on) => {
  const ui = await draw($, on, 'm7', 'Intro\n\n| ✓ | b |\n|---|---|\n| ✗ | 2 |')
  expect((await gridRows(ui, 'table:m7:1'))[2]).toMatch(/^ *✗ +2/)
})

const TABLE = '| # | n |\n|---|---|\n| 1 | x \\| yz |'

test('a table shows Copy hidden at the right end of its bottom line, in the flow, and none on the header line', async ($, on) => {
  const ui = await draw($, on, 'm1', `Intro\n\n${TABLE}`)
  const box: any = await ui.find({ type: 'Box', key: 'table:m1:1' })
  expect(box.children[1].children.some((c: any) => c.props?.display === 'none')).toBe(false)
  expect(flat(box.children[1])).toMatch(/^─+$/)
  const line: any = box.children.at(-1)
  expect(line?.type).toBe('Box')
  const reveal = line?.children.find((c: any) => c.props?.display === 'none')
  expect(reveal).toBeDefined()
  expect(reveal.props).not.toHaveProperty('position')
  expect(await ui.find({ type: 'Button', key: 'copy:table:m1:1' })).toBeDefined()
})

test('the bottom line spans cells 1 to width + 2, with Copy hidden and shown', async ($, on) => {
  on('ui.copy', () => ({ value: { isCopied: true } }))
  const ui = await draw($, on, 'mh', `Intro\n\n${TABLE}`)
  // Padded 1 cell on the left only, so the line and its Copy end at the table Box's right edge (content + 3).
  const check = async () => {
    const box: any = await ui.find({ type: 'Box', key: 'table:mh:1' })
    const line = box.children.at(-1)
    expect(line.props).toMatchObject({ paddingLeft: 1 })
    expect(line.props).not.toHaveProperty('paddingRight')
    expect(box.props.width).toBe(flat(line.children[0]).length + 1)
  }
  await check()
  await ui.press({ key: 'copy:table:mh:1' })
  await ui.redraw()
  await check()
})

test('Copy puts the table as padded Markdown on the clipboard, and says so for 2 s', async ($, on) => {
  const copied: string[] = []
  const clock = mock.clock(on, { now: 0 })
  on('ui.copy', (_: any, e: any) => { copied.push(e.text); return { value: { isCopied: true } } })
  const ui = await draw($, on, 'm2', `Intro\n\n${TABLE}`)
  await ui.press({ key: 'copy:table:m2:1' })
  expect(copied).toEqual(['| # | n       |\n|--:|---------|\n| 1 | x \\| yz |'])
  await ui.redraw()
  expect((await ui.find({ key: 'copy:table:m2:1' }))?.text).toBe('✓ Copied')
  expect((await ui.findAll({ type: 'Box' })).some((b: any) => b.props.display === 'flex')).toBe(true)
  await clock.advance(2000)
  await ui.redraw()
  expect((await ui.find({ key: 'copy:table:m2:1' }))?.text).toBe('⧉ Copy')
})

test('two tables in one reply each copy their own table', async ($, on) => {
  const copied: string[] = []
  on('ui.copy', (_: any, e: any) => { copied.push(e.text); return { value: { isCopied: true } } })
  const A = '| name | qty |\n|---|---|\n| apple | 3 |'
  const B = '| item | cost |\n|---|---|\n| tea | 4 |'
  const ui = await draw($, on, 'm3', `${A}\n\nmid\n\n${B}`)
  await ui.press({ key: 'copy:table:m3:2' })
  expect(copied).toEqual(['| item | cost |\n|------|-----:|\n| tea  |    4 |'])
})

test('a table narrower than 13 cells has no Copy', async ($, on) => {
  on('ui.render', { component: 'AssistantMessage' }, (_$: any, e: any) => ({ type: 'Text' as const, children: [e.props.text] }))
  const ui = await $.ui.mount({ plugin: 'folio', surface: 'terminal', component: 'AssistantMessage', requestId: 'm4',
    props: { text: 'Intro\n\n| # | n |\n|---|---|\n| 1 | x |', isFirstOfReply: false }, viewport: { columns: 14, rows: 20 } })
  expect((await gridRows(ui, 'table:m4:1'))[1]).toMatch(/^─+$/)
  expect(await ui.find({ type: 'Button', key: 'copy:table:m4:1' })).toBeUndefined()
})

test('a stacked table has no Copy', async ($, on) => {
  const ui = await draw($, on, 'm5', `Intro\n\n| a | b | c |\n|---|---|---|\n| ${'x'.repeat(30)} | ${'y'.repeat(30)} | ${'z'.repeat(30)} |`)
  expect(await ui.find({ type: 'Button', key: 'copy:table:m5:1' })).toBeUndefined()
})

// Answers beneath the mod: the engine's drawing, the working directory, the clock, and which paths are files.
function files(on: any, kinds: Record<string, 'file' | 'dir'>) {
  let timers: { at: number; fn: () => unknown }[] = []
  const w = {
    stats: [] as string[], cwds: 0, clocks: 0, now: 1_000_000,
    // Moves the clock and fires the timers now due.
    advance: async (ms: number) => {
      w.now += ms
      const due = timers.filter(t => t.at <= w.now)
      timers = timers.filter(t => t.at > w.now)
      for (const t of due) t.fn()
      // The mod runs a timer's callback once the engine's answer reaches it.
      if (due.length) await new Promise(r => setTimeout(r, 0))
    },
  }
  on('ui.render', { component: 'AssistantMessage' }, (_$: any, e: any) => ({ type: 'Text' as const, children: [e.props.text] }))
  on('session.cwd', () => (w.cwds++, { value: '/r' }))
  on('clock.now', () => (w.clocks++, { value: w.now }))
  on('clock.after', (_: any, e: any) => new Promise(fire => timers.push({ at: w.now + e.ms, fn: () => fire({ value: undefined }) })))
  on('fs.stat', (_: any, e: any) => {
    w.stats.push(e.path)
    const kind = kinds[e.path]
    return kind ? { value: { kind, size: 1, mtimeMs: 0, isLink: false } } : { deny: 'ENOENT' }
  })
  return w
}

test('a code span that names no file stays plain', async ($, on) => {
  files(on, {})
  const ui = await draw($, on, 'm2', 'Intro\n\n| cmd | note |\n|---|---|\n| `npm test` | x |')
  expect((await ui.findAll({ type: 'Button' })).some((b: any) => b.key?.startsWith('link:m2:1:'))).toBe(false)
})

test('a file span in a header cell keeps bold on its button text', async ($, on) => {
  files(on, { '/r/a.ts': 'file' })
  const ui = await draw($, on, 'm22', 'Intro\n\n| `a.ts` | note |\n|---|---|\n| x | y |')
  expect((await ui.findAll({ type: 'Text' })).some((t: any) => t.props.bold && t.text === 'a.ts')).toBe(true)
})

test('a table that stacks at room - 3 but fits a grid at room - 4 draws as a grid, with its Copy button', async ($, on) => {
  on('ui.render', { component: 'AssistantMessage' }, (_$: any, e: any) => ({ type: 'Text' as const, children: [e.props.text] }))
  const md = 'Intro\n\n| col0 | col1 | col2 |\n|---|---|---|\n| iota | iota epsilon alpha alpha alpha zeta alpha epsilon alpha alpha alpha | iota |'
  const ui = await at($, 'fl', md, 80)
  const texts: any[] = await ui.findAll({ type: 'Text' })
  expect(texts.some(t => t.props.color === 'promptBorder' && /^─+$/.test(flat(t)))).toBe(true)
  expect(await ui.find({ type: 'Button', key: 'copy:table:fl:1' })).toBeTruthy()
})
