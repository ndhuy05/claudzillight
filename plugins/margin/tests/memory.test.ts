import { expect, test } from 'claude-code/testing'

import { ICON } from '../hooks/kit'
import { cellsOf } from '../hooks/explorer-layout'
import { clock, disk, keyMatching, props, reads, textOf, tree, waitFor } from './explorer-helpers'
import { recordFs, recordWrites } from './notes-helpers'
import { FOLDER, mem, memoryPane } from './memory-helpers'

type Ui = Awaited<ReturnType<typeof memoryPane>>

const cardKeys = async (ui: Ui) => (await ui.findAll({})).map(n => n.key).filter((k): k is string => !!k && /^memory:card:[^:]+$/.test(k))
const cardRow = (text: string, i: number) => text.split('\n')[i]!
const until = async (ok: () => Promise<boolean>, ui: Ui) => {
  for (let i = 0; i < 40 && !(await ok()); i++) await ui.redraw()
}
const press = async (ui: Ui, key: string) => (await ui.press({ key }), await ui.redraw())
const find = async (ui: Ui, text: string) => {
  if (!(await keyMatching(ui, /^memory:search:\d+$/))) await press(ui, 'memory:search-open')
  await ui.input({ key: (await keyMatching(ui, /^memory:search:\d+$/))!, text, kind: 'change' })
  await ui.redraw()
}

const DAY = 86_400_000
const NOW = Date.UTC(2026, 11, 12)
const at = { now: NOW }
const three = {
  'old-rule': mem('old-rule', 'An old rule', 'feedback', 'body one', NOW - 3 * DAY),
  'mid-fact': mem('mid-fact', 'A project fact', 'project', 'body two', NOW - 2 * DAY),
  'new-tip': mem('new-tip', 'A newer tip', 'feedback', 'body three', NOW - 3_600_000),
}

test('the tab bar draws the brain icon for the Memory tab', async ($, on) => {
  const ui = await memoryPane($, on, three, undefined, at)
  expect(ICON.Memory).toBe('\u{F09D1}')
  expect(textOf(await ui.find({ key: 'tab:Memory' }))).toContain(ICON.Memory)
})

test('basic glyphs draw m for the Memory tab', async ($, on) => {
  on('fs.exists', (_, e) => ({ value: String((e as any).path ?? '').endsWith('.claudzilla-basic-glyphs') }))
  const ui = await memoryPane($, on, three, undefined, at)
  expect(textOf(await ui.find({ key: 'tab:Memory' })).trim()).toBe('m')
})

test('the cards list the folder newest first, each keyed by file name, with its type tag and age', async ($, on) => {
  const ui = await memoryPane($, on, three, undefined, at)
  expect(await cardKeys(ui)).toEqual(['memory:card:new-tip', 'memory:card:mid-fact', 'memory:card:old-rule'])
  expect(cardRow(textOf(await ui.find({ key: 'memory:card:mid-fact' })), 1)).toContain('project   2d')
  expect(cardRow(textOf(await ui.find({ key: 'memory:card:old-rule' })), 1)).toContain('feedback   3d')
  expect(await ui.find({ key: 'memory:new' })).toBeUndefined()
})

test('a long CJK name is cut before its tag', async ($, on) => {
  const name = '漢'.repeat(80)
  const ui = await memoryPane($, on, { long: mem(name, 'd', 'user', 'b', NOW) })
  const row = cardRow(textOf(await ui.find({ key: 'memory:card:long' })), 1)
  expect(row).toMatch(/…\s+user  \S+ │$/)
  expect(cellsOf(row.slice(2, -2))).toBeLessThanOrEqual(props.bodyColumns - 6)
})

test('typing a type lists the memories of that type', async ($, on) => {
  const ui = await memoryPane($, on, three, undefined, at)
  await find(ui, 'feedback')
  expect(textOf(await ui.drawn())).toContain('memories with')
  expect(await cardKeys(ui)).toEqual(['memory:card:new-tip', 'memory:card:old-rule'])
  expect(cardRow(textOf(await ui.find({ key: 'memory:card:new-tip' })), 2)).toContain('A newer tip')
  expect(cardRow(textOf(await ui.find({ key: 'memory:card:old-rule' })), 2)).toContain('An old rule')
})

test('a search that matches only the body shows the matching line as the preview', async ($, on) => {
  const ui = await memoryPane($, on, { a: mem('a', 'plain', 'user', 'first\nthe needle is here', NOW) })
  await find(ui, 'NEEDLE')
  expect(await cardKeys(ui)).toEqual(['memory:card:a'])
  expect(cardRow(textOf(await ui.find({ key: 'memory:card:a' })), 2)).toContain('the needle is here')
})

test('the name sort orders by the shown name, A to Z', async ($, on) => {
  const ui = await memoryPane($, on, { 'new-file': mem('zulu', 'd', 'user', 'b', NOW - 1000), 'old-file': mem('alpha', 'd', 'user', 'b', NOW - 2000) })
  expect(await cardKeys(ui)).toEqual(['memory:card:new-file', 'memory:card:old-file'])
  await press(ui, 'memory:sort-key')
  expect(await cardKeys(ui)).toEqual(['memory:card:old-file', 'memory:card:new-file'])
})

test("a card's bottom edge holds @ alone, with no trash", async ($, on) => {
  const ui = await memoryPane($, on, three, undefined, at)
  expect(await ui.find({ key: 'memory:card:new-tip:at' })).toBeDefined()
  expect(await ui.find({ key: 'memory:card:new-tip:trash' })).toBeUndefined()
})

test("the @ fills the memory's path into the prompt", async ($, on) => {
  const filled: Array<{ text: string; mode: string }> = []
  on('prompt.fill', (_, e) => (filled.push(e as any), { isFilled: true }) as any)
  const ui = await memoryPane($, on, three, undefined, at)
  await ui.press({ key: 'memory:card:new-tip:at' })
  const until2 = Date.now() + 2000
  while (!filled.length && Date.now() < until2) await ui.redraw()
  expect(filled[0]).toMatchObject({ text: `@${FOLDER}/new-tip.md`, mode: 'append' })
})

test('the empty card shows with no folder', async ($, on) => {
  const ui = await memoryPane($, on, {}, undefined, { noFolder: true })
  expect(tree.has(FOLDER)).toBe(false)
  expect(textOf(await ui.drawn())).toContain('No memories yet')
  expect(textOf(await ui.drawn())).toContain('Claude saves what it learns here.')
  expect(await keyMatching(ui, /^memory:search/)).toBeUndefined()
})

test('the tab writes and removes nothing under the memory folder', async ($, on) => {
  const writes = recordWrites(on)
  const fs = recordFs(on)
  const ui = await memoryPane($, on, three, undefined, at)
  await find(ui, 'feedback')
  const under = (p: string) => p.startsWith(FOLDER)
  expect(writes.filter(w => under(w.path))).toEqual([])
  expect(fs.removes.filter(r => under(r.path))).toEqual([])
  expect(fs.renames.filter(r => under(r.from) || under(r.to))).toEqual([])
})

test('the tick lists a new memory without a restart', async ($, on) => {
  const ui = await memoryPane($, on, three, undefined, at)
  disk.set(`${FOLDER}/fresh.md`, mem('fresh', 'd', 'user', 'b', NOW))
  tree.set(FOLDER, [...tree.get(FOLDER)!, { name: 'fresh.md', kind: 'file' } as never])
  await clock.advance(5000)
  await until(async () => (await cardKeys(ui)).includes('memory:card:fresh'), ui)
  expect((await cardKeys(ui))[0]).toBe('memory:card:fresh')
})

// The cards keep an empty inert `memory:back`; the reader's draws a glyph.
const inReader = async (ui: Ui) => textOf(await ui.find({ key: 'memory:back' })).trim() !== ''
const wide = { ...props, isFocused: true, bodyColumns: 60 }
// The source of every Code row drawn: the reader's front matter pieces.
const codeRows = async (ui: Ui) => (await ui.findAll({})).map(n => (n.props as any)?.source).filter((s): s is string => typeof s === 'string')
// Each reader row's drawn text, from the `memory:read` box's children. The engine puts `…` only on a row wider than the room, so the harness shows a row too wide as text over the room.
const readerRows = async (ui: Ui) => ((await ui.find({ key: 'memory:read' }))?.children ?? []).map((c: any) => textOf(c.children?.[0]?.props?.source ?? c.text ?? ''))
const wheelOn = ($: any, by: number, bodyRows = props.scroll.bodyRows) =>
  $.ui.scroll({ component: 'Pane', requestId: 'margin', offset: 0, by, bodyRows, contentRows: bodyRows, origin: { kind: 'person' }, pointer: { column: 20, row: 6 } })
const longBody = Array.from({ length: 40 }, (_, i) => `body line ${i + 1}`).join('\n\n')
const tabTo = async ($: any, ui: Ui, name: string) => (await $.command.run({ command: `margin-${name}`, args: '', origin: { kind: 'composer' } } as any), await ui.redraw())

const twenty = Object.fromEntries(Array.from({ length: 20 }, (_, i) => [`m${String(i + 1).padStart(2, '0')}`, mem(`m${i + 1}`, 'd', 'user', 'b', NOW - i * DAY)]))

test('wheel steps faster than the redraw all move the cards', async ($, on) => {
  const ui = await memoryPane($, on, twenty, undefined, at)
  await Promise.all([1, 1, 1, 1, 1].map(by => wheelOn($, by)))
  await ui.redraw()
  expect((await cardKeys(ui))[0]).toBe('memory:card:m02')
  expect((await ui.find({ key: 'memory:rows' }))!.props.marginTop).toBe(-1)
})

test('wheel steps faster than the redraw all move the reader, and stop at its end', async ($, on) => {
  const ui = await memoryPane($, on, { long: mem('long', 'd', 'user', longBody, NOW) }, undefined, at)
  await press(ui, 'memory:card:long')
  await Promise.all([3, 3, 3].map(by => wheelOn($, by)))
  await ui.redraw()
  expect(textOf(await ui.find({ key: 'memory:up-row' }))).toMatch(/↑ 9 more/)
  await Promise.all([wheelOn($, 500), wheelOn($, 500), wheelOn($, -1)])
  await ui.redraw()
  expect(textOf(await ui.find({ key: 'memory:down-row' }))).toMatch(/↓ 1 more/)
})

// An invalidate redraws every chat row margin hooks; the pane alone redraws on its own state.
test('the wheel, the tick, the sort and the search redraw the pane alone', async ($, on) => {
  let full = 0
  on('ui.invalidate', (() => (full++, { value: undefined })) as any)
  on('ui.focus', () => ({ value: {} }) as any)
  const ui = await memoryPane($, on, twenty, undefined, at)
  const top = async () => (await cardKeys(ui))[0]
  full = 0
  await wheelOn($, 4)
  expect(await top()).toBe('memory:card:m02')
  await ui.press({ key: 'memory:up' })
  expect(await top()).toBe('memory:card:m01')
  await ui.press({ key: 'memory:sort-dir' })
  expect(await top()).toBe('memory:card:m20')
  disk.set(`${FOLDER}/m20.md`, mem('renamed', 'd', 'user', 'b', NOW - 19 * DAY + 1))
  await clock.advance(5000)
  await waitFor(() => full > 0 || reads.filter(p => p.endsWith('m20.md')).length > 1)
  expect(full).toBe(0)
  await press(ui, 'memory:search-open')
  const field = () => keyMatching(ui, /^memory:search:\d+$/)
  const first = (await field())!
  expect(full).toBe(0)
  await ui.input({ key: first, text: 'm7', kind: 'change' })
  expect(await cardKeys(ui)).toEqual(['memory:card:m07'])
  expect(full).toBe(0)
  // Text past the field's width is cut, which remounts the field.
  await ui.input({ key: first, text: 'm7'.repeat(200), kind: 'change' })
  expect(await field()).not.toBe(first)
  expect(full).toBe(0)
  await $.ui.focus({ component: 'Pane', requestId: 'margin', element: 'memory:sort-dir', origin: { kind: 'person' } } as any)
  expect(await ui.find({ key: 'memory:search-open' })).toBeDefined()
  expect(full).toBe(0)
})

test('the wheel over the reader redraws the pane alone', async ($, on) => {
  let full = 0
  on('ui.invalidate', (() => (full++, { value: undefined })) as any)
  const ui = await memoryPane($, on, { long: mem('long', 'd', 'user', longBody, NOW) }, undefined, at)
  await press(ui, 'memory:card:long')
  full = 0
  await wheelOn($, 3)
  expect(textOf(await ui.find({ key: 'memory:up-row' }))).toMatch(/↑ 3 more/)
  expect(full).toBe(0)
})

test('a click opens the memory in the reader, drawn as Markdown', async ($, on) => {
  const ui = await memoryPane($, on, three, undefined, at)
  await press(ui, 'memory:card:new-tip')
  expect(await inReader(ui)).toBe(true)
  expect(textOf(await ui.drawn())).toContain('body three')
})

test('index opens MEMORY.md in the reader, titled Index', async ($, on) => {
  const ui = await memoryPane($, on, { ...three, MEMORY: { text: '- [New tip](new-tip.md) — the index hook\n', mtimeMs: NOW } }, undefined, at)
  expect(await cardKeys(ui)).not.toContain('memory:card:MEMORY')
  await press(ui, 'memory:index')
  expect(await inReader(ui)).toBe(true)
  expect(textOf(await ui.find({ key: 'memory:title' })).trim()).toBe('Index')
  expect(textOf(await ui.drawn())).toContain('the index hook')
})

test('the index button shows only once MEMORY.md exists', async ($, on) => {
  const ui = await memoryPane($, on, three, undefined, at)
  expect(await ui.find({ key: 'memory:index' })).toBeUndefined()
  disk.set(`${FOLDER}/MEMORY.md`, { text: '- [New tip](new-tip.md) — hook\n', mtimeMs: NOW })
  tree.set(FOLDER, [...tree.get(FOLDER)!, { name: 'MEMORY.md', kind: 'file' } as never])
  await clock.advance(5000)
  await until(async () => !!(await ui.find({ key: 'memory:index' })), ui)
  expect(await ui.find({ key: 'memory:index' })).toBeDefined()
})

test('a long front matter line wraps in the reader', async ($, on) => {
  const ascii = 'a'.repeat(200)
  const cjk = '漢'.repeat(100)
  const ui = await memoryPane($, on, { one: mem('one', ascii, 'user', 'b', NOW), two: mem('two', cjk, 'user', 'b', NOW - 1000) }, wide, at)
  for (const [file, text] of [['one', ascii], ['two', cjk]] as const) {
    await press(ui, `memory:card:${file}`)
    const rows = await codeRows(ui)
    const mine = rows.filter(r => r.includes(text[0]!) && !r.startsWith('name:'))
    expect(mine.length).toBeGreaterThanOrEqual(4)
    for (const r of rows) expect(cellsOf(r)).toBeLessThanOrEqual(57)
    const drawn = await readerRows(ui)
    expect(drawn.length).toBeGreaterThan(0)
    for (const r of drawn) {
      expect(cellsOf(r)).toBeLessThanOrEqual(57)
      expect(r.endsWith('…')).toBe(false)
    }
    await press(ui, 'memory:back')
  }
})

test('a long name is cut in the reader beside the back button', async ($, on) => {
  const ui = await memoryPane($, on, { long: mem('x'.repeat(200), 'd', 'user', 'b', NOW) }, wide, at)
  await press(ui, 'memory:card:long')
  const title = textOf(await ui.find({ key: 'memory:title' })).trim()
  expect(title.endsWith('…')).toBe(true)
  expect(cellsOf(title)).toBeLessThanOrEqual(wide.bodyColumns - 2 - 2 * cellsOf(' ‹ '))
})

test('the wheel scrolls the reader by rows, with a down cue', async ($, on) => {
  const ui = await memoryPane($, on, { long: mem('long', 'd', 'user', longBody, NOW) }, undefined, at)
  await press(ui, 'memory:card:long')
  expect(textOf(await ui.find({ key: 'memory:down-row' }))).toMatch(/↓ \d+ more/)
  const first = async () => (textOf(await ui.drawn()).match(/body line (\d+)/) ?? [])[1]
  const before = await first()
  await wheelOn($, 3)
  await ui.redraw()
  expect(textOf(await ui.find({ key: 'memory:up-row' }))).toMatch(/↑ 3 more/)
  await wheelOn($, 10)
  await ui.redraw()
  expect(textOf(await ui.find({ key: 'memory:up-row' }))).toMatch(/↑ 13 more/)
  expect(await first()).not.toBe(before)
})

// The tab bar takes pointer rows 0 and 1, so zone row 3 is pointer row 5.
test('a wheel over the first body row scrolls the reader', async ($, on) => {
  const ui = await memoryPane($, on, { long: mem('long', 'd', 'user', longBody, NOW) }, undefined, at)
  await press(ui, 'memory:card:long')
  await $.ui.scroll({ component: 'Pane', requestId: 'margin', offset: 0, by: 3, bodyRows: props.scroll.bodyRows, contentRows: props.scroll.bodyRows, origin: { kind: 'person' }, pointer: { column: 20, row: 5 } })
  await ui.redraw()
  expect(textOf(await ui.find({ key: 'memory:up-row' }))).toMatch(/↑ 3 more/)
})

test('back returns to the cards at the same scroll place and search', async ($, on) => {
  const ui = await memoryPane($, on, three, undefined, at)
  await find(ui, 'feedback')
  await press(ui, 'memory:card:new-tip')
  expect(await inReader(ui)).toBe(true)
  await press(ui, 'memory:back')
  expect(await inReader(ui)).toBe(false)
  expect(await cardKeys(ui)).toEqual(['memory:card:new-tip', 'memory:card:old-rule'])
  expect(textOf(await ui.drawn())).toContain('feedback')
})

test('switching to another tab and back shows the cards', async ($, on) => {
  const ui = await memoryPane($, on, three, undefined, at)
  await press(ui, 'memory:card:new-tip')
  expect(await inReader(ui)).toBe(true)
  await tabTo($, ui, 'overview')
  await tabTo($, ui, 'memory')
  expect(await inReader(ui)).toBe(false)
  expect((await cardKeys(ui)).length).toBe(3)
})

test("the reader's @ mention fills the open memory's path into the prompt", async ($, on) => {
  const filled: Array<{ text: string; mode: string }> = []
  on('prompt.fill', (_, e) => (filled.push(e as any), { isFilled: true }) as any)
  const ui = await memoryPane($, on, three, undefined, at)
  expect(await ui.find({ key: 'memory:mention' })).toBeUndefined()
  await press(ui, 'memory:card:new-tip')
  expect(await ui.find({ key: 'memory:menu' })).toBeUndefined()
  await ui.press({ key: 'memory:mention' })
  await until(async () => filled.length > 0, ui)
  expect(filled[0]).toMatchObject({ text: `@${FOLDER}/new-tip.md`, mode: 'append' })
})

test('a long name is cut before the @ mention', async ($, on) => {
  const ui = await memoryPane($, on, { long: mem('x'.repeat(200), 'd', 'user', 'b', NOW) }, wide, at)
  await press(ui, 'memory:card:long')
  const title = textOf(await ui.find({ key: 'memory:title' })).trim()
  expect(title.endsWith('…')).toBe(true)
  expect(cellsOf(title)).toBeLessThanOrEqual(wide.bodyColumns - 2 - 2 * (cellsOf('@ mention') + 2))
})
test('the tick re-reads a changed memory and keeps the scroll place', async ($, on) => {
  const ui = await memoryPane($, on, { long: mem('long', 'd', 'user', longBody, NOW) }, undefined, at)
  await press(ui, 'memory:card:long')
  await wheelOn($, 5)
  await ui.redraw()
  disk.set(`${FOLDER}/long.md`, mem('long', 'd', 'user', `${longBody}\n\nnewly added tail`, NOW + 1000))
  await clock.advance(5000)
  await until(async () => (await ui.find({ key: 'memory:down-row' })) !== undefined && textOf(await ui.find({ key: 'memory:down-row' })).includes('↓ 6 more'), ui)
  expect(textOf(await ui.find({ key: 'memory:up-row' }))).toMatch(/↑ 5 more/)
  await wheelOn($, 500)
  await ui.redraw()
  expect(textOf(await ui.drawn())).toContain('newly added tail')
})

test('a removed memory takes the reader back to the cards', async ($, on) => {
  const ui = await memoryPane($, on, three, undefined, at)
  await press(ui, 'memory:card:new-tip')
  expect(await inReader(ui)).toBe(true)
  disk.delete(`${FOLDER}/new-tip.md`)
  tree.set(FOLDER, tree.get(FOLDER)!.filter(e => e.name !== 'new-tip.md'))
  await clock.advance(5000)
  await until(async () => !(await inReader(ui)), ui)
  expect(await inReader(ui)).toBe(false)
  expect(await cardKeys(ui)).toEqual(['memory:card:mid-fact', 'memory:card:old-rule'])
})

// Timed against its own open, which must parse the file, so the machine's speed cancels out.
test('a wheel step in a long memory does not parse or draw the whole file again', async ($, on) => {
  const body = Array.from({ length: 3000 }, (_, i) => `- **item ${i + 1}** with \`code\`, a [link](x.md) and enough words to wrap`).join('\n')
  const ui = await memoryPane($, on, { long: mem('long', 'd', 'user', body, NOW) }, wide, at)
  let start = performance.now()
  await press(ui, 'memory:card:long')
  const open = performance.now() - start
  start = performance.now()
  for (let i = 0; i < 4; i++) {
    await wheelOn($, 3)
    await ui.redraw()
  }
  const steps = performance.now() - start
  expect(textOf(await ui.find({ key: 'memory:up-row' }))).toMatch(/↑ 12 more/)
  expect(steps).toBeLessThan(open)
})

test('a resized pane wraps the open memory again', async ($, on) => {
  const ui = await memoryPane($, on, { long: mem('long', 'd', 'user', 'word '.repeat(60), NOW) }, wide, at)
  await press(ui, 'memory:card:long')
  await ui.unmount()
  const narrow = await $.ui.mount({ plugin: 'margin', surface: 'terminal', component: 'Pane', props: { ...wide, bodyColumns: 40 }, requestId: 'margin' })
  const rows = (await narrow.find({ key: 'memory:read' }))!.children.map((c: any) => textOf(c).trimEnd())
  expect(rows.some((r: string) => r.includes('word'))).toBe(true)
  for (const r of rows) expect(cellsOf(r)).toBeLessThanOrEqual(37)
})

const groupRows = async (ui: Ui) => (await ui.findAll({})).filter(n => /^memory:group:.*(?<!-row|-item)$/.test(n.key ?? '')).map(n => textOf(n).trim().replace(/\s+/g, ' '))
const mixed = {
  ...three,
  plain: mem('plain', 'No type here', undefined, 'body four', NOW - 4 * DAY),
}

test('the group button folds the cards into one heading per type, with no type last', async ($, on) => {
  const ui = await memoryPane($, on, mixed, undefined, at)
  expect(await groupRows(ui)).toEqual([])
  await press(ui, 'memory:group')
  expect(await groupRows(ui)).toEqual(['▸ feedback 2', '▸ project 1', '▸ other 1'])
  expect(await cardKeys(ui)).toEqual([])
  await press(ui, 'memory:group')
  expect(await groupRows(ui)).toEqual([])
  expect((await cardKeys(ui)).length).toBe(4)
})

test('a blank row of its own sits above the first heading only, outside its press', async ($, on) => {
  const ui = await memoryPane($, on, mixed, undefined, at)
  await press(ui, 'memory:group')
  const boxes = ((await ui.find({ key: 'memory:rows' }))!.children as any[]).map(c => (c.children as any[]).map(x => x.key ?? x.props?.key))
  expect(boxes.map(b => b.length)).toEqual([2, 1, 1])
  expect(textOf(await ui.find({ key: 'memory:gap-row' })).trim()).toBe('')
  expect((await ui.find({ key: 'memory:group:feedback-row' }))!.props).not.toHaveProperty('paddingTop')
})

test('a heading opens its own cards in the sort order, and folds them again', async ($, on) => {
  const ui = await memoryPane($, on, mixed, undefined, at)
  await press(ui, 'memory:group')
  await press(ui, 'memory:group:feedback')
  expect(await groupRows(ui)).toEqual(['▾ feedback 2', '▸ project 1', '▸ other 1'])
  expect(await cardKeys(ui)).toEqual(['memory:card:new-tip', 'memory:card:old-rule'])
  await press(ui, 'memory:sort-dir')
  expect(await cardKeys(ui)).toEqual(['memory:card:old-rule', 'memory:card:new-tip'])
  await press(ui, 'memory:group:feedback')
  expect(await cardKeys(ui)).toEqual([])
})

test('a grouped card leaves its type to the heading', async ($, on) => {
  const ui = await memoryPane($, on, three, undefined, at)
  await press(ui, 'memory:group')
  await press(ui, 'memory:group:project')
  const card = textOf(await ui.find({ key: 'memory:card:mid-fact' }))
  expect(cardRow(card, 1)).not.toContain('project')
  expect(cardRow(card, 1)).toMatch(/mid-fact\s+2d │$/)
  expect(cellsOf(cardRow(card, 1))).toBe(cellsOf(cardRow(card, 0)))
})

test('a search opens every group with a match, and clearing it brings the folds back', async ($, on) => {
  const ui = await memoryPane($, on, mixed, { ...props, isFocused: true, scroll: { offset: 0, bodyRows: 40 } }, at)
  await press(ui, 'memory:group')
  await press(ui, 'memory:group:project')
  await find(ui, 'rule')
  expect(await groupRows(ui)).toEqual(['▾ feedback 1'])
  expect(await cardKeys(ui)).toEqual(['memory:card:old-rule'])
  await press(ui, 'memory:group:feedback')
  expect(await groupRows(ui)).toEqual(['▸ feedback 1'])
  await find(ui, 'body')
  expect(await groupRows(ui)).toEqual(['▾ feedback 2', '▾ project 1', '▾ other 1'])
  await find(ui, '')
  expect(await groupRows(ui)).toEqual(['▸ feedback 2', '▾ project 1', '▸ other 1'])
})

test('Enter in a grouped search opens the first card shown', async ($, on) => {
  const ui = await memoryPane($, on, { fact: mem('fact', 'd', 'project', 'body newest', NOW), tip: mem('tip', 'd', 'feedback', 'body older', NOW - DAY) }, undefined, at)
  await press(ui, 'memory:group')
  await find(ui, 'body')
  await ui.input({ key: (await keyMatching(ui, /^memory:search:\d+$/))!, text: 'body', kind: 'submit' })
  await ui.redraw()
  expect(textOf(await ui.find({ key: 'memory:title' })).trim()).toBe('tip')
})

test('memories with no type at all draw no group button', async ($, on) => {
  const ui = await memoryPane($, on, { plain: mixed.plain }, undefined, at)
  expect(await ui.find({ key: 'memory:sort-key' })).toBeDefined()
  expect(await ui.find({ key: 'memory:group' })).toBeUndefined()
})

test('a long open group scrolls to its last card and the heading after it', async ($, on) => {
  const files = Object.fromEntries(Array.from({ length: 12 }, (_, i) => [`f${i + 1}`, mem(`f${i + 1}`, 'd', 'feedback', 'b', NOW - i * DAY)]))
  const ui = await memoryPane($, on, { ...files, p: mem('p', 'd', 'project', 'b', NOW) }, undefined, at)
  await press(ui, 'memory:group')
  await press(ui, 'memory:group:feedback')
  expect(textOf(await ui.find({ key: 'memory:down-row' }))).toMatch(/↓ \d+ more/)
  await wheelOn($, 500)
  await ui.redraw()
  expect((await cardKeys(ui)).at(-1)).toBe('memory:card:f12')
  expect(await groupRows(ui)).toEqual(['▸ project 1'])
  expect(textOf(await ui.find({ key: 'memory:down-row' })).trim()).toBe('')
  await press(ui, 'memory:up')
  expect(await groupRows(ui)).toEqual(['▾ feedback 12'])
})

test('the down cue pages past a heading to the first cut card', async ($, on) => {
  const files = Object.fromEntries(Array.from({ length: 12 }, (_, i) => [`f${i + 1}`, mem(`f${i + 1}`, 'd', 'feedback', 'b', NOW - i * DAY)]))
  const ui = await memoryPane($, on, files, { ...props, isFocused: true, scroll: { offset: 0, bodyRows: 18 } }, at)
  await press(ui, 'memory:group')
  await press(ui, 'memory:group:feedback')
  await press(ui, 'memory:down')
  expect((await cardKeys(ui))[0]).toBe('memory:card:f3')
})

test('a pane with no room for a card still draws, scrolled to the end', async ($, on) => {
  const ui = await memoryPane($, on, three, { ...props, isFocused: true, scroll: { offset: 0, bodyRows: 6 } }, at)
  for (let i = 0; i < 3; i++) await press(ui, 'memory:down')
  expect(await ui.find({ key: 'memory:title' })).toBeDefined()
  expect(await cardKeys(ui)).toEqual([])
})

test('the down cue steps one heading at a time when only one row shows', async ($, on) => {
  const ui = await memoryPane($, on, mixed, { ...props, isFocused: true, scroll: { offset: 0, bodyRows: 8 } }, at)
  await press(ui, 'memory:group')
  await press(ui, 'memory:down')
  expect(await groupRows(ui)).toEqual(['▸ project 1'])
})
