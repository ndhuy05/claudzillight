import type { Register } from 'claude-code'
import { expect, test } from 'claude-code/testing'

import { clock, disk, hold, keyMatching, sets, store, textOf, waitFor } from './explorer-helpers'
import { FOLDER, mem, memoryPane } from './memory-helpers'
import { NOTE, notesFiles, recordWrites } from './notes-helpers'

// Folio's path press, as it calls `$.margin.show` (the args carry the place as JSON).
const folio = { name: 'folio-press', register: (on => { on('command.run', { command: 'show-path' }, async ($, e) => (await ($ as any).margin.show(JSON.parse((e as any).args)), {})) }) as Register }
const press = ($: any, at: { path: string; line?: number; diff?: string }) => $.command.run({ command: 'show-path', args: JSON.stringify(at), origin: { kind: 'composer' } } as any)
// The tab opens the path from a timer its draw sets.
const settle = async (ui: any) => {
  await ui.redraw()
  await clock.advance(1)
  for (let i = 0; i < 5; i++) await ui.redraw()
}
const type = async (ui: any, text: string) => ui.input({ key: (await keyMatching(ui, /^notes:field:\d+$/))!, text, kind: 'change' })
const show = async ($: any, ui: any, at: { path: string; line?: number; diff?: string }) => {
  await press($, at)
  await settle(ui)
}
const IDEAS = '/repo/.claude/notes/ideas.txt'
const inExplorer = async (ui: any) => !!(await ui.find({ key: 'path' }))
const T = Date.UTC(2026, 11, 12, 14, 4, 55)
const memories = { tip: mem('A tip', 'd', 'feedback', 'tip body', T), MEMORY: { text: '- [A tip](tip.md) and [far](/repo/a.md)\n', mtimeMs: T } }
const notes = { todo: { text: 'todo text', mtimeMs: T }, ideas: { text: 'ideas text', mtimeMs: T - 1000 } }

test('a pressed memory path opens in the Memory reader', { plugins: [folio] }, async ($, on) => {
  const ui = await memoryPane($, on, memories)
  await show($, ui, { path: `${FOLDER}/tip.md` })
  expect(await inExplorer(ui)).toBe(false)
  expect(textOf(await ui.find({ key: 'memory:title' })).trim()).toBe('A tip')
})

// Folio sends line 1 for a bare path that is not Markdown.
test('a pressed note path opens in the Notes tab', { plugins: [folio] }, async ($, on) => {
  const ui = await notesFiles($, on, notes)
  await show($, ui, { path: IDEAS, line: 1 })
  expect(await inExplorer(ui)).toBe(false)
  expect(textOf(await ui.drawn())).toContain('ideas text')
})

test('unsaved note text is saved before the pressed note opens', { plugins: [folio] }, async ($, on) => {
  const writes = recordWrites(on)
  const ui = await notesFiles($, on, { '20261212-140455': { text: '', mtimeMs: T }, ideas: { text: 'ideas text', mtimeMs: T - 1000 } })
  await type(ui, 'just typed')
  await show($, ui, { path: IDEAS, line: 1 })
  expect(writes.filter(w => w.path === NOTE)).toEqual([{ path: NOTE, text: 'just typed' }])
  expect(textOf(await ui.drawn())).toContain('ideas text')
})

test('text typed while the pressed note loads is saved too', { plugins: [folio] }, async ($, on) => {
  const writes = recordWrites(on)
  const ui = await notesFiles($, on, { '20261212-140455': { text: '', mtimeMs: T }, ideas: { text: 'ideas text', mtimeMs: T - 1000 } })
  await type(ui, 'one')
  await clock.advance(1000)
  hold.reads = []
  await press($, { path: IDEAS, line: 1 })
  await ui.redraw()
  void clock.advance(1)
  await waitFor(() => hold.reads!.length > 0)
  await type(ui, 'one two')
  const held = hold.reads!
  hold.reads = undefined
  held.forEach(release => release())
  await settle(ui)
  expect(writes.filter(w => w.path === NOTE).at(-1)?.text).toBe('one two')
  expect(textOf(await ui.drawn())).toContain('ideas text')
})

test('a note whose save fails stays on screen', { plugins: [folio] }, async ($, on) => {
  on('fs.write', ((_: unknown, e: any) => (e.path.includes('/.claude/notes/') ? { deny: 'EACCES' } : { value: undefined })) as any)
  const ui = await notesFiles($, on, { '20261212-140455': { text: '', mtimeMs: T }, ideas: { text: 'ideas text', mtimeMs: T - 1000 } })
  const field = (await keyMatching(ui, /^notes:field:\d+$/))!
  const value = (await ui.find({ key: field }))?.props.value
  await type(ui, 'just typed')
  await show($, ui, { path: IDEAS, line: 1 })
  expect(textOf(await ui.find({ key: 'notes:title' })).trim()).not.toBe('ideas')
  // The same field with the same value: a changed one would replace keys still on their way.
  expect((await ui.find({ key: field }))?.props.value).toBe(value)
})

test('a press during a rename leaves the renamed note open', { plugins: [folio] }, async ($, on) => {
  let finish: (() => void) | undefined
  on('fs.rename', ((_: unknown, e: any) => new Promise(done => (finish = () => (disk.set(e.to, disk.get(e.from)!), done({ value: undefined }))))) as any)
  const ui = await notesFiles($, on, notes)
  await ui.press({ key: 'notes:title' })
  await ui.redraw()
  void ui.input({ key: (await keyMatching(ui, /^notes:name:\d+$/))!, text: 'renamed', kind: 'submit' })
  await waitFor(() => !!finish)
  await show($, ui, { path: IDEAS, line: 1 })
  finish!()
  await settle(ui)
  expect(textOf(await ui.find({ key: 'notes:title' })).trim()).toBe('renamed')
  expect(textOf(await ui.drawn())).toContain('todo text')
})

test('a rename started while the pressed note loads keeps its own note', { plugins: [folio] }, async ($, on) => {
  let finish: (() => void) | undefined
  on('fs.rename', ((_: unknown, e: any) => new Promise(done => (finish = () => (disk.set(e.to, disk.get(e.from)!), done({ value: undefined }))))) as any)
  const ui = await notesFiles($, on, notes)
  await ui.press({ key: 'notes:title' })
  await ui.redraw()
  hold.reads = []
  await press($, { path: IDEAS, line: 1 })
  await ui.redraw()
  void clock.advance(1)
  await waitFor(() => hold.reads!.length > 0)
  void ui.input({ key: (await keyMatching(ui, /^notes:name:\d+$/))!, text: 'renamed', kind: 'submit' })
  await waitFor(() => !!finish)
  const held = hold.reads!
  hold.reads = undefined
  held.forEach(release => release())
  await settle(ui)
  finish!()
  await settle(ui)
  expect(textOf(await ui.find({ key: 'notes:title' })).trim()).toBe('renamed')
  expect(textOf(await ui.drawn())).toContain('todo text')
})

// A second write would start a draw that cancels the first one's reads.
test('a press redraws the pane once', { plugins: [folio] }, async ($, on) => {
  const ui = await memoryPane($, on, memories)
  const drawing = () => sets.filter(key => key === 'tab' || key === 'paneTick')
  sets.length = 0
  await press($, { path: `${FOLDER}/tip.md` })
  expect(drawing()).toEqual(['paneTick'])
  await settle(ui)
  store.set('tab', 'Overview')
  sets.length = 0
  await press($, { path: `${FOLDER}/tip.md` })
  expect(drawing()).toEqual(['tab'])
})

const toasted = (on: any) => {
  const toasts: string[] = []
  on('ui.toast', (_: unknown, e: any) => (toasts.push(e.text), { value: undefined }) as any)
  return toasts
}

test('a deleted memory toasts and stays on its tab', { plugins: [folio] }, async ($, on) => {
  const toasts = toasted(on)
  const ui = await memoryPane($, on, memories)
  await show($, ui, { path: `${FOLDER}/gone.md` })
  expect(await inExplorer(ui)).toBe(false)
  expect(toasts).toEqual([`Could not open: ${FOLDER}/gone.md`])
})

test('a deleted note toasts and stays on its tab', { plugins: [folio] }, async ($, on) => {
  const toasts = toasted(on)
  const ui = await notesFiles($, on, notes)
  await show($, ui, { path: '/repo/.claude/notes/gone.txt', line: 1 })
  expect(await inExplorer(ui)).toBe(false)
  expect(toasts).toEqual(['Could not open: /repo/.claude/notes/gone.txt'])
})

for (const [name, at] of [
  ['a line past the first', { path: `${FOLDER}/tip.md`, line: 3 }],
  ['an edit', { path: `${FOLDER}/tip.md`, diff: '@@ -1 +1 @@\n-a\n+b\n' }],
  ["another project's memory", { path: '/home/me/projects/-other/memory/tip.md' }],
  ['a file that is no memory', { path: `${FOLDER}/data.json` }],
] as const)
  test(`${name} opens no tab and toasts`, { plugins: [folio] }, async ($, on) => {
    const toasts = toasted(on)
    const ui = await memoryPane($, on, memories)
    disk.set(at.path, disk.get(at.path) ?? { text: 'x', mtimeMs: T })
    await show($, ui, at)
    expect(await inExplorer(ui)).toBe(false)
    expect(toasts).toEqual(['Margin shows only notes and memories: ctrl+click opens a file.'])
  })

test('a memory link in the reader stays in the Memory tab, any other file only toasts', async ($, on) => {
  const toasts = toasted(on)
  const ui = await memoryPane($, on, memories)
  disk.set('/repo/a.md', { text: 'far', mtimeMs: T })
  const links = async () => (await ui.findAll({})).map(n => n.key).filter((k): k is string => !!k && /:link:/.test(k))
  await ui.press({ key: 'memory:index' })
  await ui.redraw()
  await ui.press({ key: (await links())[0]! })
  await settle(ui)
  expect(textOf(await ui.find({ key: 'memory:title' })).trim()).toBe('A tip')
  expect(await inExplorer(ui)).toBe(false)
  await ui.press({ key: 'memory:back' })
  await ui.redraw()
  await ui.press({ key: 'memory:index' })
  await ui.redraw()
  await ui.press({ key: (await links())[1]! })
  await ui.redraw()
  expect(await inExplorer(ui)).toBe(false)
  expect(toasts).toEqual(['Opens only notes and memories: /repo/a.md'])
})
