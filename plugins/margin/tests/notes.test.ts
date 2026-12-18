import { expect, test } from 'claude-code/testing'

import { HUD, PAD, TABLE_LINE } from '../hooks/kit'
import { cardWindow, cutLine, resetNotes, wrapCells } from '../hooks/tab-notes'
import { escapeSent, resetSeeds } from '../hooks/tab-file'
import { clock, disk, hold, keyMatching, lines, lists, props, realPaths, runs, store, textOf, tree, waitFor } from './explorer-helpers'
import { NOTE, notesFiles, notesPane, recordFs, recordWrites } from './notes-helpers'
import { fnv1a } from '../hooks/git-data'

// The colour of the first Text inside a node.
const colourOf = (n: any): string | undefined => (!n || typeof n !== 'object' ? undefined : n.type === 'Text' ? n.props?.color : [n?.children, n?.props?.children].flat().map(colourOf).find(Boolean))

test("the note view's header reads the note name, and the field has its placeholder and submit label", async ($, on) => {
  const ui = await notesPane($, on, 'one', { ...props, bodyColumns: 60 })
  await editField(ui)
  expect(textOf(await ui.find({ key: 'notes:title' }))).toBe('20261212-140455')
  const field = (await ui.find({ key: (await keyMatching(ui, /^notes:field:\d+$/))! }))!.props
  expect(field.placeholder).toBe('Write a note. Alt+Enter types a new line. It saves as you type and stays across sessions.')
  const buttons = (await ui.findAll({ type: 'Button' })).map((b: any) => b.props.key ?? b.key)
  expect(buttons.indexOf('notes:mention')).toBe(buttons.indexOf('notes:menu') - 1)
  // An empty label leaves the text the room that the word would take.
  expect(field.submitLabel).toBe('')
})

test('one press on the title opens the name field and moves the ring onto it', async ($, on) => {
  const focused: string[] = []
  on('ui.focus', (_: any, e: any) => (e.origin?.kind === 'plugin' && focused.push(e.element), { value: {} }) as any)
  const ui = await notesPane($, on)
  await editField(ui)
  await ui.press({ key: 'notes:title' })
  await ui.redraw()
  // The pressed title goes away, so the ring drops back into the note field.
  await $.ui.focus({ component: 'Pane', requestId: 'margin', element: (await keyMatching(ui, /^notes:field:\d+$/))!, origin: { kind: 'person' } } as any)
  await ui.redraw()
  const name = (await keyMatching(ui, /^notes:name:\d+$/))!
  expect(name).toBeDefined()
  await waitFor(() => focused.includes(name))
})

// Records the pane opens that ask for the keys, and the plugin's own ring moves.
const recordTakes = (on: any) => {
  const takes: string[] = []
  on('ui.open', (_: any, e: any) => (e.focus && takes.push('open'), { value: {} }) as any)
  on('ui.focus', (_: any, e: any) => (e.origin?.kind === 'plugin' && takes.push(e.element), { value: {} }) as any)
  return takes
}

test('a title press in a pane without the keys takes them for the name field, with Escape', async ($, on) => {
  const takes: any[] = []
  on('ui.open', (_: any, e: any) => (e.focus && takes.push(e), { value: {} }) as any)
  on('ui.focus', () => ({ value: {} }) as any)
  const ui = await notesPane($, on, 'one', props)
  await ui.press({ key: 'notes:title' })
  await waitFor(() => takes.length > 0)
  // Without closeOnEscape, Escape would close the pane instead of the field.
  expect(takes[0]).toMatchObject({ closeOnEscape: true })
})

test('search: ‹ back and a Notes tab pick leave the search a button', async ($, on) => {
  const takes = recordTakes(on)
  const ui = await notesFiles($, on, found)
  await toCards(ui)
  expect(await keyMatching(ui, /^notes:search:\d+$/)).toBeUndefined()
  expect(await ui.find({ key: 'notes:search-open' })).toBeDefined()
  await ui.press({ key: 'Overview' })
  await ui.redraw()
  await ui.press({ key: 'Notes' })
  await ui.redraw()
  expect(await ui.find({ key: 'notes:search-open' })).toBeDefined()
  expect(takes).toEqual([])
})

test('search: the ring falling off the pressed button while the field takes the keys leaves the field open', async ($, on) => {
  let release = () => {}
  const gate = new Promise<void>(r => (release = r))
  on('ui.open', async (_: any, e: any) => (e.focus && (await gate), { value: {} }) as any)
  on('ui.focus', () => ({ value: {} }) as any)
  const ui = await notesFiles($, on, found)
  await toCards(ui)
  await openSearch(ui)
  // The pressed button is gone once the field draws, so the engine moves the ring elsewhere.
  await $.ui.focus({ component: 'Pane', requestId: 'margin', element: 'notes:new', origin: { kind: 'person' } } as any)
  release()
  await ui.redraw()
  expect(await keyMatching(ui, /^notes:search:\d+$/)).toBeDefined()
})

test('search: the field draws as soon as the take starts, since the ring move waits for it only briefly', async ($, on) => {
  let release = () => {}
  const gate = new Promise<void>(r => (release = r))
  on('ui.open', async (_: any, e: any) => (e.focus && (await gate), { value: {} }) as any)
  on('ui.focus', () => ({ value: {} }) as any)
  const ui = await notesFiles($, on, found, props)
  await toCards(ui)
  await openSearch(ui)
  // The keys are still on their way: the pane does not hold them yet.
  expect(await keyMatching(ui, /^notes:search:\d+$/)).toBeDefined()
  release()
  for (let i = 0; i < 20 && !(await ui.find({ key: 'notes:search-open' })); i++) await ui.redraw()
  expect(await keyMatching(ui, /^notes:search:\d+$/)).toBeUndefined()
})

test('search: in a pane without the keys the row is a button, and its press takes them for the field', async ($, on) => {
  const takes = recordTakes(on)
  const ui = await notesFiles($, on, found, props)
  await toCards(ui)
  // A field there would not take a click, so the button stands in for it.
  expect(await keyMatching(ui, /^notes:search:\d+$/)).toBeUndefined()
  expect(textOf(await ui.find({ key: 'notes:search-open' })).trim()).toMatch(/^\S type to find$/)
  takes.length = 0
  await ui.press({ key: 'notes:search-open' })
  await waitFor(() => takes.includes('open'))
})

test('search: the ring moving onto a card closes the empty field into the button', async ($, on) => {
  on('ui.focus', () => ({ value: {} }) as any)
  const ui = await notesFiles($, on, found)
  await toCards(ui)
  await openSearch(ui)
  expect(await keyMatching(ui, /^notes:search:\d+$/)).toBeDefined()
  await $.ui.focus({ component: 'Pane', requestId: 'margin', element: 'notes:card:beta', origin: { kind: 'person' } } as any)
  await ui.redraw()
  expect(await keyMatching(ui, /^notes:search:\d+$/)).toBeUndefined()
  expect(await ui.find({ key: 'notes:search-open' })).toBeDefined()
})

test('the focused note field has no placeholder', async ($, on) => {
  const ui = await notesPane($, on, 'one', { ...props, isFocused: true })
  await editField(ui)
  const field = (await ui.find({ key: (await keyMatching(ui, /^notes:field:\d+$/))! }))!.props
  expect(field.placeholder).toBeUndefined()
})

test('the tab opens the newest note as text', async ($, on) => {
  const ui = await notesPane($, on)
  expect(await rowOf(ui)).toBe('one')
  expect(await keyMatching(ui, /^notes:field:\d+$/)).toBeUndefined()
  expect(await ui.find({ key: 'notes:menu' })).toBeDefined()
  expect(await ui.find({ key: 'notes:at' })).toBeUndefined()
  expect(await ui.find({ key: 'notes:status' })).toBeUndefined()
})

test('cutLine: a line within the width is unchanged', () => {
  expect(cutLine('abcde', 5)).toBe('abcde')
})

test('cutLine: a longer line ends in … at the width', () => {
  expect(cutLine('abcdefghij', 5)).toBe('abcd…')
})

test('wrapCells: words pack greedily and no row passes the width', () => {
  expect(wrapCells('abc def', 3)).toEqual(['abc', 'def'])
  expect(wrapCells('abcd', 4)).toEqual(['abcd'])
})

test('wrapCells: a word wider than the row breaks by cells, and a wide glyph moves whole', () => {
  expect(wrapCells('abcdefgh', 3)).toEqual(['abc', 'def', 'gh'])
  expect(wrapCells('ab日', 3)).toEqual(['ab', '日'])
  expect(wrapCells('abc日本語', 4)).toEqual(['abc', '日本', '語'])
})

test("wrapCells: a line's leading spaces stay on its first row", () => {
  expect(wrapCells('  alpha beta gamma', 8)).toEqual(['  alpha', 'beta', 'gamma'])
})

test('wrapCells: blank lines stay, CR is dropped, tabs expand to the next stop', () => {
  expect(wrapCells('x\n\ny', 5)).toEqual(['x', '', 'y'])
  expect(wrapCells('a\r\nb', 5)).toEqual(['a', 'b'])
  expect(wrapCells('a\tb', 20)).toEqual(['a   b'])
  expect(wrapCells('abc\tdefgh', 6)).toEqual(['abc', 'defgh'])
  expect(wrapCells('abc def\r\nxy', 5)).toEqual(['abc', 'def', 'xy'])
  expect(wrapCells('\tabcdefgh', 6)).toEqual(['    ab', 'cdefgh'])
  expect(wrapCells('', 5)).toEqual([''])
})

test('header: a title longer than the room is cut with … and both edge buttons stay drawn', async ($, on) => {
  const ui = await notesPane($, on, 'one', { ...props, bodyColumns: 20 })
  const title = textOf(await ui.find({ key: 'notes:title' }))
  expect(title.endsWith('…')).toBe(true)
  expect(title.length).toBeLessThan('20261212-140455'.length)
  expect(await ui.find({ key: 'notes:menu' })).toBeDefined()
  expect(await ui.find({ key: 'notes:back' })).toBeDefined()
})

test('Memory, Usage and Settings come after Notes', async ($, on) => {
  const ui = await notesPane($, on)
  const cells = (await ui.findAll({ type: 'Box' })).map(b => b.key).filter(key => key?.startsWith('tab:'))
  expect(cells.slice(-4)).toEqual(['tab:Notes', 'tab:Memory', 'tab:Usage', 'tab:Settings'])
})

test('basic glyphs draw n for the Notes tab', async ($, on) => {
  on('fs.exists', (_, e) => ({ value: String((e as any).path ?? '').endsWith('.claudzilla-basic-glyphs') }))
  // Too narrow for the names: the bar shows key letters.
  const ui = await notesPane($, on, 'one', { ...props, bodyColumns: 20 })
  expect(textOf(await ui.find({ key: 'tab:Notes' })).trim()).toBe('n')
})

test('a 44-column body draws the field', async ($, on) => {
  const ui = await notesPane($, on, 'one', { ...props, bodyColumns: 44 })
  await editField(ui)
  expect(await keyMatching(ui, /^notes:field:\d+$/)).toBeDefined()
})

test('draws that overlap the first load all show the note in the text view', async ($, on) => {
  const ui = await notesPane($, on)
  resetNotes()
  resetSeeds()
  hold.reads = []
  const first = ui.redraw()
  await waitFor(() => hold.reads!.length > 0)
  const second = ui.redraw()
  await new Promise(done => setTimeout(done, 50))
  hold.reads.splice(0).forEach(release => release())
  hold.reads = undefined
  await Promise.all([first, second])
  expect(await rowOf(ui)).toBe('one')
})

type Ui = Awaited<ReturnType<typeof notesPane>>
const send = async (ui: Ui, text: string, kind: 'change' | 'submit') => ui.input({ key: (await keyMatching(ui, /^notes:field:\d+$/))!, text, kind })
// A person backspaces to empty: the engine reports one character, then none. A single event to empty is ctrl+c.
const clearField = async (ui: Ui) => (await send(ui, 'x', 'change'), await send(ui, '', 'change'))
const editField = async (ui: Ui) => (await ui.press({ key: 'notes:text' }), await ui.redraw())
// Rows are blank-filled to the edge, so the text is compared without its tail.
const rowOf = async (ui: Ui, i = 0) => textOf(await ui.find({ key: `notes:row:${i}` })).trimEnd()
const hostOk = (on: any) => on('tool.call', () => ({ result: { stdout: '', stderr: '' } }) as any)
const notesOnly = (writes: { path: string; text: string }[]) => writes.filter(w => w.path.includes('/.claude/notes/'))

test('save: 1 s after the last change', async ($, on) => {
  const writes = recordWrites(on)
  const ui = await notesPane($, on)
  await editField(ui)
  await send(ui, 'one a', 'change')
  await clock.advance(500)
  await send(ui, 'one ab', 'change')
  await clock.advance(999)
  expect(notesOnly(writes)).toHaveLength(0)
  await clock.advance(1)
  await waitFor(() => notesOnly(writes).length > 0)
  expect(notesOnly(writes)).toEqual([{ path: NOTE, text: 'one ab' }])
})

test('save: Enter saves at once', async ($, on) => {
  const writes = recordWrites(on)
  const ui = await notesPane($, on)
  await editField(ui)
  await send(ui, 'one!', 'submit')
  await waitFor(() => notesOnly(writes).length > 0)
  expect(notesOnly(writes)).toEqual([{ path: NOTE, text: 'one!' }])
})

test('save: after Enter the field is reseeded with the note, and typing adds to it', async ($, on) => {
  const writes = recordWrites(on)
  const ui = await notesPane($, on)
  await editField(ui)
  const before = (await keyMatching(ui, /^notes:field:\d+$/))!
  await send(ui, 'FFF', 'submit')
  await waitFor(() => notesOnly(writes).length > 0)
  await ui.redraw()
  expect(await keyMatching(ui, /^notes:field:\d+$/)).toBeUndefined()
  expect(await rowOf(ui)).toBe('FFF')
  await editField(ui)
  const after = (await keyMatching(ui, /^notes:field:\d+$/))!
  // The engine drops a redrawn value equal to the last one it had, so a new key remounts the field.
  expect(after).not.toBe(before)
  expect((await ui.find({ key: after }))!.props.value).toBe('FFF')
  expect((await ui.find({ key: after }))!.props.autoFocus).toBe(true)
  await send(ui, 'FFFG', 'change')
  await clock.advance(1000)
  await waitFor(() => notesOnly(writes).length > 1)
  expect(notesOnly(writes).at(-1)).toEqual({ path: NOTE, text: 'FFFG' })
})

test('save: a burst from the replaced field carrying the full text plus new keys leaves the note as submitted', async ($, on) => {
  const writes = recordWrites(on)
  const ui = await notesPane($, on)
  await editField(ui)
  const old = (await keyMatching(ui, /^notes:field:\d+$/))!
  await Promise.all([ui.input({ key: old, text: 'FFF', kind: 'submit' }), ui.input({ key: old, text: 'FFFGGG', kind: 'change' })])
  await ui.redraw()
  await clock.advance(1000)
  await waitFor(() => notesOnly(writes).length > 0)
  expect(await rowOf(ui)).toBe('FFF')
  expect(notesOnly(writes).map(w => w.text)).not.toContain('FFFFFFGGG')
  expect(notesOnly(writes).at(-1)!.text).toBe('FFF')
})

test('save: a burst from the replaced field carrying only new keys leaves the note as submitted', async ($, on) => {
  const writes = recordWrites(on)
  const ui = await notesPane($, on)
  await editField(ui)
  const old = (await keyMatching(ui, /^notes:field:\d+$/))!
  await Promise.all([ui.input({ key: old, text: 'FFF', kind: 'submit' }), ui.input({ key: old, text: 'GGG', kind: 'change' })])
  await ui.redraw()
  await clock.advance(1000)
  await waitFor(() => notesOnly(writes).length > 0)
  expect(await rowOf(ui)).toBe('FFF')
  expect(notesOnly(writes).at(-1)!.text).toBe('FFF')
})

test('save: clearing the field saves an empty file', async ($, on) => {
  const writes = recordWrites(on)
  const ui = await notesPane($, on)
  await editField(ui)
  await clearField(ui)
  await clock.advance(1000)
  await waitFor(() => notesOnly(writes).length > 0)
  expect(notesOnly(writes)).toEqual([{ path: NOTE, text: '' }])
})

test('draft: the first save is Untitled.txt, and the next draft is Untitled 2.txt', async ($, on) => {
  const writes = recordWrites(on)
  const ui = await notesPane($, on, null)
  await newNote(ui)
  await send(ui, 'first', 'change')
  await clock.advance(1000)
  await waitFor(() => notesOnly(writes).length > 0)
  expect(notesOnly(writes)).toEqual([{ path: '/repo/.claude/notes/Untitled.txt', text: 'first' }])
  await ui.press({ key: 'notes:back' })
  await ui.redraw()
  await ui.press({ key: 'notes:new' })
  await ui.redraw()
  await send(ui, 'second', 'change')
  await clock.advance(1000)
  await waitFor(() => notesOnly(writes).length > 1)
  expect(notesOnly(writes)[1]).toEqual({ path: '/repo/.claude/notes/Untitled 2.txt', text: 'second' })
  expect(disk.get('/repo/.claude/notes/Untitled.txt')!.text).toBe('first')
})

test('draft: + new then back with nothing typed writes no file', async ($, on) => {
  const writes = recordWrites(on)
  const ui = await notesFiles($, on, two)
  await toCards(ui)
  await ui.press({ key: 'notes:new' })
  await ui.redraw()
  await toCards(ui)
  expect(notesOnly(writes)).toEqual([])
})

test('draft: only spaces and line breaks writes no file', async ($, on) => {
  const writes = recordWrites(on)
  const ui = await notesFiles($, on, two)
  await toCards(ui)
  await ui.press({ key: 'notes:new' })
  await ui.redraw()
  await send(ui, '  \n ', 'change')
  await ui.press({ key: 'notes:back' })
  await ui.redraw()
  expect(notesOnly(writes)).toEqual([])
})

test('draft: no free Untitled name toasts and keeps the typed text', async ($, on) => {
  const toasts = toastsOf(on)
  const writes = recordWrites(on)
  const files: Record<string, { text: string; mtimeMs: number }> = { Untitled: { text: 'x', mtimeMs: 1 } }
  for (let n = 2; n <= 100; n++) files[`Untitled ${n}`] = { text: 'x', mtimeMs: 1 }
  const ui = await notesFiles($, on, files)
  await ui.press({ key: 'notes:back' })
  await ui.redraw()
  await ui.press({ key: 'notes:new' })
  await ui.redraw()
  await send(ui, 'mine', 'change')
  await ui.redraw()
  await clock.advance(1000)
  await waitFor(() => toasts.length > 0)
  await ui.redraw()
  expect(toasts).toEqual(['Could not save the note.'])
  expect(notesOnly(writes)).toEqual([])
  disk.delete('/repo/.claude/notes/Untitled 7.txt')
  tree.set('/repo/.claude/notes', (tree.get('/repo/.claude/notes') ?? []).filter(x => x.name !== 'Untitled 7.txt'))
  await ui.redraw()
  await toCards(ui)
  await waitFor(() => notesOnly(writes).length > 0)
  expect(notesOnly(writes)).toEqual([{ path: '/repo/.claude/notes/Untitled 7.txt', text: 'mine' }])
})

test('save: a rejected write keeps the text, and the next change saves', async ($, on) => {
  let deny = true
  let denied = 0
  const writes: { path: string; text: string }[] = []
  on('fs.write', ((_, e: any) => {
    if (deny && e.path.includes('/.claude/notes/')) return (denied++, { deny: 'EACCES' })
    writes.push({ path: e.path, text: e.text })
    disk.set(e.path, { text: e.text, mtimeMs: Date.now() })
    return { value: undefined }
  }) as any)
  const ui = await notesPane($, on)
  await editField(ui)
  await send(ui, 'one x', 'change')
  await clock.advance(1000)
  await ui.redraw()
  expect(denied).toBe(1)
  expect(notesOnly(writes)).toHaveLength(0)
  expect(disk.get(NOTE)!.text).toBe('one')
  deny = false
  await send(ui, 'one xy', 'change')
  await clock.advance(1000)
  await waitFor(() => disk.get(NOTE)?.text === 'one xy')
})

test('save: the file holds the typed text once the pause ends', async ($, on) => {
  recordWrites(on)
  const ui = await notesPane($, on)
  await editField(ui)
  await send(ui, 'one 2', 'change')
  await ui.redraw()
  expect(disk.get(NOTE)!.text).toBe('one')
  await clock.advance(1000)
  await waitFor(() => disk.get(NOTE)?.text === 'one 2')
})

test('save: text typed during a write is saved after it', async ($, on) => {
  const writes: string[] = []
  let release: (() => void) | undefined
  on('fs.write', ((_, e: any) => {
    if (!e.path.includes('/.claude/notes/')) return { value: undefined }
    writes.push(e.text)
    const put = () => (disk.set(e.path, { text: e.text, mtimeMs: Date.now() }), { value: undefined })
    return writes.length > 1 ? put() : new Promise(done => (release = () => done(put())))
  }) as any)
  const ui = await notesPane($, on)
  await editField(ui)
  await send(ui, 'one a', 'change')
  await clock.advance(1000)
  await waitFor(() => writes.length === 1)
  await send(ui, 'one ab', 'change')
  release!()
  await waitFor(() => disk.get(NOTE)?.text === 'one a')
  await clock.advance(1000)
  await waitFor(() => disk.get(NOTE)?.text === 'one ab')
})

const toastsOf = (on: Parameters<Parameters<typeof test>[1]>[1]) => {
  const toasts: string[] = []
  on('ui.toast', (_, e) => (toasts.push(String((e as any).text)), { value: undefined }))
  return toasts
}
const until = async (ok: () => Promise<boolean>, ui: Ui) => {
  for (let i = 0; i < 40 && !(await ok()); i++) await ui.redraw()
}
const CHANGED = 'Note changed on disk: reloaded, your unsaved typing was dropped.'

test('poll: another writer changes the file, the tab reloads with no toast', async ($, on) => {
  const toasts = toastsOf(on)
  const ui = await notesPane($, on)
  expect(await keyMatching(ui, /^notes:field:\d+$/)).toBeUndefined()
  disk.set(NOTE, { text: 'two', mtimeMs: 2 })
  await clock.advance(5000)
  await until(async () => (await rowOf(ui)) === 'two', ui)
  expect(await rowOf(ui)).toBe('two')
  expect(await keyMatching(ui, /^notes:field:\d+$/)).toBeUndefined()
  expect(toasts).toEqual([])
})

test('poll: typing is not reloaded over, and the save misses', async ($, on) => {
  const toasts = toastsOf(on)
  recordWrites(on)
  const ui = await notesPane($, on)
  await editField(ui)
  await clock.advance(4500)
  disk.set(NOTE, { text: 'two', mtimeMs: 2 })
  await send(ui, 'one mine', 'change')
  const before = await keyMatching(ui, /^notes:field:\d+$/)
  await clock.advance(500)
  await ui.redraw()
  expect(toasts).toEqual([])
  await clock.advance(500)
  await waitFor(() => toasts.length > 0)
  expect(toasts).toEqual([CHANGED])
  expect(disk.get(NOTE)!.text).toBe('two')
  await ui.redraw()
  expect(await keyMatching(ui, /^notes:field:\d+$/)).not.toBe(before)
})

test('poll: a cleared field whose save misses keeps the field', async ($, on) => {
  const toasts = toastsOf(on)
  recordWrites(on)
  const ui = await notesPane($, on)
  await editField(ui)
  await clock.advance(4500)
  disk.set(NOTE, { text: 'two', mtimeMs: 2 })
  await clearField(ui)
  await clock.advance(1000)
  await waitFor(() => toasts.length > 0)
  expect(toasts).toEqual([CHANGED])
  await ui.redraw()
  expect(await keyMatching(ui, /^notes:field:\d+$/)).toBeDefined()
})

test("poll: the tab's own save is not a change", async ($, on) => {
  const toasts = toastsOf(on)
  recordWrites(on)
  const ui = await notesPane($, on)
  await editField(ui)
  const before = await keyMatching(ui, /^notes:field:\d+$/)
  await send(ui, 'two', 'change')
  await clock.advance(1000)
  await waitFor(() => disk.get(NOTE)?.text === 'two')
  await clock.advance(5000)
  await ui.redraw()
  expect(await keyMatching(ui, /^notes:field:\d+$/)).toBe(before)
  expect(toasts).toEqual([])
})

test('ifVersion miss at tab level', async ($, on) => {
  const toasts = toastsOf(on)
  let writes = 0
  on('fs.write', ((_, e: any) => {
    if (!e.path.includes('/.claude/notes/')) return { value: undefined }
    writes++
    if (writes === 2) return { value: { isSet: false, version: 4 } }
    disk.set(e.path, { text: e.text, mtimeMs: 2 })
    return { value: { isSet: true, version: 3 } }
  }) as any)
  const ui = await notesPane($, on, null)
  await newNote(ui)
  await send(ui, 'one a', 'submit')
  await waitFor(() => writes === 1)
  await ui.redraw()
  await editField(ui)
  await send(ui, 'one ab', 'submit')
  await waitFor(() => toasts.length > 0)
  expect(toasts).toEqual([CHANGED])
  await ui.redraw()
  expect(await rowOf(ui)).toBe('one a')
})

test('a save leads to a redraw', async ($, on) => {
  recordWrites(on)
  let drawn = 0
  on('ui.invalidate', (() => (drawn++, { value: undefined })) as any)
  const ui = await notesPane($, on)
  await editField(ui)
  drawn = 0
  await send(ui, 'one 2', 'change')
  expect(drawn).toBe(0)
  await send(ui, 'one 23', 'change')
  expect(drawn).toBe(0)
  await clock.advance(1000)
  await waitFor(() => drawn > 1)
})

test('poll: typing that starts during the poll read is kept', async ($, on) => {
  const toasts = toastsOf(on)
  const writes = recordWrites(on)
  const ui = await notesPane($, on)
  await editField(ui)
  const before = await keyMatching(ui, /^notes:field:\d+$/)
  disk.set(NOTE, { text: 'two', mtimeMs: 2 })
  hold.reads = []
  await clock.advance(5000)
  await waitFor(() => hold.reads!.length > 0)
  await send(ui, 'one mine', 'change')
  hold.reads.splice(0).forEach(release => release())
  hold.reads = undefined
  await new Promise(done => setTimeout(done, 50))
  await ui.redraw()
  expect(await keyMatching(ui, /^notes:field:\d+$/)).toBe(before)
  expect(toasts).toEqual([])
  expect(notesOnly(writes)).toHaveLength(0)
})

test('deleted: the bar and [restore] appear once the file is gone', async ($, on) => {
  const ui = await notesPane($, on)
  disk.delete(NOTE)
  await clock.advance(5000)
  await until(async () => (await ui.find({ key: 'notes:bar' })) !== undefined, ui)
  expect(textOf(await ui.find({ key: 'notes:bar' }))).toContain('Note file was deleted.')
  expect(textOf(await ui.find({ key: 'notes:restore' }))).toContain('[restore]')
})

test('deleted: restore writes the last text back', async ($, on) => {
  const toasts = toastsOf(on)
  const writes: { path: string; text: string }[] = []
  on('fs.write', ((_, e: any) => {
    writes.push({ path: e.path, text: e.text })
    disk.set(e.path, { text: e.text, mtimeMs: 2 })
    return { value: { isSet: true, version: 1 } }
  }) as any)
  const ui = await notesPane($, on)
  disk.delete(NOTE)
  await clock.advance(5000)
  await until(async () => (await ui.find({ key: 'notes:bar' })) !== undefined, ui)
  await clock.advance(5000)
  await ui.press({ key: 'notes:restore' })
  await waitFor(() => notesOnly(writes).length === 1)
  expect(notesOnly(writes)).toEqual([{ path: NOTE, text: 'one' }])
  await until(async () => (await ui.find({ key: 'notes:bar' })) === undefined, ui)
  expect(await ui.find({ key: 'notes:bar' })).toBeUndefined()
  expect(toasts).toEqual([])
})

test('deleted: typing over it removes the bar at once', async ($, on) => {
  recordWrites(on)
  const ui = await notesPane($, on)
  disk.delete(NOTE)
  await clock.advance(5000)
  await until(async () => (await ui.find({ key: 'notes:bar' })) !== undefined, ui)
  await send(ui, 'fresh', 'change')
  await ui.redraw()
  expect(await ui.find({ key: 'notes:bar' })).toBeUndefined()
  expect(textOf(await ui.find({ key: 'notes:title' }))).toBe('Untitled')
})

test('save: a write that throws toasts, and the text stays unsaved', async ($, on) => {
  const toasts = toastsOf(on)
  on('fs.write', ((_, e: any) => (e.path.includes('/.claude/notes/') ? { deny: 'EIO' } : { value: undefined })) as any)
  const ui = await notesPane($, on)
  await editField(ui)
  await send(ui, 'one x', 'change')
  await clock.advance(1000)
  await waitFor(() => toasts.length > 0)
  expect(toasts).toEqual(['Could not save the note.'])
  expect(disk.get(NOTE)!.text).toBe('one')
})

test('deleted: typing after a deleted note starts a draft saved as Untitled.txt', async ($, on) => {
  const writes = recordWrites(on)
  const ui = await notesPane($, on)
  disk.delete(NOTE)
  await clock.advance(5000)
  await until(async () => (await ui.find({ key: 'notes:bar' })) !== undefined, ui)
  await send(ui, 'fresh', 'submit')
  await waitFor(() => notesOnly(writes).length === 1)
  expect(notesOnly(writes)[0]).toEqual({ path: '/repo/.claude/notes/Untitled.txt', text: 'fresh' })
})

const gone = async (ui: Awaited<ReturnType<typeof notesPane>>) => {
  disk.delete(NOTE)
  await clock.advance(5000)
  await until(async () => (await ui.find({ key: 'notes:bar' })) !== undefined, ui)
}

test('deleted: a write that throws toasts and keeps the bar', async ($, on) => {
  const toasts = toastsOf(on)
  on('fs.write', (() => ({ deny: 'EIO' })) as any)
  const ui = await notesPane($, on)
  await gone(ui)
  await ui.press({ key: 'notes:restore' })
  await waitFor(() => toasts.length > 0)
  expect(toasts).toEqual(['Could not restore the note.'])
  await ui.redraw()
  expect(await ui.find({ key: 'notes:bar' })).toBeDefined()
})

test('deleted: restore finds the file back, reloads it and toasts', async ($, on) => {
  const toasts = toastsOf(on)
  recordWrites(on)
  const ui = await notesPane($, on)
  await gone(ui)
  disk.set(NOTE, { text: 'other', mtimeMs: 3 })
  await ui.press({ key: 'notes:restore' })
  await waitFor(() => toasts.length > 0)
  expect(toasts).toEqual([CHANGED])
  await until(async () => (await ui.find({ key: 'notes:bar' })) === undefined, ui)
  expect(disk.get(NOTE)!.text).toBe('other')
})

test('deleted: typing while restore writes keeps the typed text', async ($, on) => {
  const writes: { path: string; text: string }[] = []
  const release: Array<() => void> = []
  on('fs.write', ((_, e: any) => {
    writes.push({ path: e.path, text: e.text })
    disk.set(e.path, { text: e.text, mtimeMs: 2 })
    const answer = { value: { isSet: true, version: 1 } }
    return writes.length === 1 ? new Promise(done => release.push(() => done(answer))) : answer
  }) as any)
  const ui = await notesPane($, on)
  await gone(ui)
  await ui.press({ key: 'notes:restore' })
  await waitFor(() => release.length > 0)
  await send(ui, 'typed', 'submit')
  release.splice(0).forEach(r => r())
  await waitFor(() => writes.length >= 2)
  await new Promise(done => setTimeout(done, 50))
  await ui.redraw()
  expect(writes[writes.length - 1].text).toBe('typed')
  expect(await rowOf(ui)).toBe('typed')
})

const mention = async (ui: Ui) => ui.press({ key: 'notes:mention' })

test('mention: the @ button appends @ and the relative path with no trailing space', async ($, on) => {
  const filled: Array<{ text: string; mode: string }> = []
  on('prompt.fill', (_, e) => (filled.push(e as any), { isFilled: true }) as any)
  const ui = await notesPane($, on)
  await mention(ui)
  await waitFor(() => filled.length > 0)
  expect(filled[0]).toMatchObject({ text: '@.claude/notes/20261212-140455.txt', mode: 'append' })
})

test('mention: the @ button gives the absolute path when the note lives outside the session folder', async ($, on) => {
  const filled: Array<{ text: string }> = []
  on('prompt.fill', (_, e) => (filled.push(e as any), { isFilled: true }) as any)
  const ui = await notesPane($, on, 'far', props, '/elsewhere')
  await mention(ui)
  await waitFor(() => filled.length > 0)
  expect(filled[0]!.text).toBe('@/elsewhere/.claude/notes/20261212-140455.txt')
})

test('mention: the @ button toasts when the prompt box refuses the fill', async ($, on) => {
  const toasts = toastsOf(on)
  on('prompt.fill', () => ({ isFilled: false }) as any)
  const ui = await notesPane($, on)
  await mention(ui)
  await waitFor(() => toasts.length > 0)
  expect(toasts).toEqual(['Could not fill the prompt box.'])
})

test('mention: the @ button quotes a path with a space', async ($, on) => {
  const filled: Array<{ text: string }> = []
  on('prompt.fill', (_, e) => (filled.push(e as any), { isFilled: true }) as any)
  const ui = await notesPane($, on, 'far', props, '/my project')
  await mention(ui)
  await waitFor(() => filled.length > 0)
  expect(filled[0]!.text).toBe('@"/my project/.claude/notes/20261212-140455.txt"')
})

const menuCard = async (ui: Ui) => await ui.find({ key: 'notes:menu-card' })
const hoverOf = async (ui: Ui, key: string) => {
  const walk = (n: any): any => (!n || typeof n !== 'object' ? undefined : Array.isArray(n) ? n.map(walk).find(Boolean) : n.props?.key === key ? n : walk([n.children, n.props?.children]))
  return walk(await ui.drawn())?.hover
}

test('menu: opens on hover, pins on a click, and a second click unpins', async ($, on) => {
  const ui = await notesPane($, on)
  expect((await menuCard(ui))!.props.display).toBe('none')
  expect(await hoverOf(ui, 'notes:menu-card')).toEqual({ scope: 'notes:menu', display: 'flex' })
  expect(await hoverOf(ui, 'notes:menu')).toEqual({ scope: 'notes:menu' })
  await ui.press({ key: 'notes:menu' })
  await ui.redraw()
  expect((await menuCard(ui))!.props.display).toBe('flex')
  expect(await hoverOf(ui, 'notes:menu-card')).toBeUndefined()
  await ui.press({ key: 'notes:menu' })
  await ui.redraw()
  expect((await menuCard(ui))!.props.display).toBe('none')
})

// A person's Escape reaches the ui.close hook, which the test engine cannot send as a person; the pane asking for Escape is what is checked.
test('menu: pinned, the pane asks for Escape; unpinned, it gives it back', async ($, on) => {
  const opens: unknown[] = []
  on('ui.open', (_, e) => (opens.push((e as any).closeOnEscape), { value: { isPlaced: true } }) as any)
  const ui = await notesPane($, on)
  await ui.press({ key: 'notes:menu' })
  await ui.redraw()
  await clock.advance(0)
  expect(opens.at(-1)).toBe(true)
  await ui.press({ key: 'notes:menu' })
  await ui.redraw()
  await clock.advance(0)
  expect(opens.at(-1)).toBeUndefined()
})

test('menu: Copy path copies .claude/notes/<name>.txt and toasts it', async ($, on) => {
  const toasts = toastsOf(on)
  const copied: string[] = []
  on('ui.copy', (_, e) => (copied.push(e.text), { value: { isCopied: true } }) as any)
  const ui = await notesPane($, on)
  await ui.press({ key: 'notes:menu:copy-path' })
  await waitFor(() => toasts.length > 0)
  expect(copied).toEqual(['.claude/notes/20261212-140455.txt'])
  expect(toasts).toEqual(['copied .claude/notes/20261212-140455.txt'])
})

test('menu: Copy absolute path copies the full path and toasts it', async ($, on) => {
  const toasts = toastsOf(on)
  const copied: string[] = []
  on('ui.copy', (_, e) => (copied.push(e.text), { value: { isCopied: true } }) as any)
  const ui = await notesPane($, on)
  await ui.press({ key: 'notes:menu:copy-abs' })
  await waitFor(() => toasts.length > 0)
  expect(copied).toEqual([NOTE])
  expect(toasts).toEqual([`copied ${NOTE}`])
})

test('menu: Open in editor runs the editor launcher and toasts opened <name>', async ($, on) => {
  const toasts = toastsOf(on)
  const ui = await notesPane($, on)
  runs.length = 0
  await ui.press({ key: 'notes:menu:open-editor' })
  await waitFor(() => toasts.length > 0)
  expect(runs.find(a => a[0] === 'sh' && a.at(-1) === NOTE)).toBeDefined()
  expect(toasts).toEqual(['opened 20261212-140455'])
})

test('menu: Show in folder runs the folder launcher and toasts opened <name>', async ($, on) => {
  const toasts = toastsOf(on)
  const ui = await notesPane($, on)
  runs.length = 0
  await ui.press({ key: 'notes:menu:show-folder' })
  await waitFor(() => toasts.length > 0)
  expect(runs.find(a => a[0] === 'sh' && a.at(-2) === NOTE && a.at(-1) === `file://${NOTE}`)).toBeDefined()
  expect(toasts).toEqual(['opened 20261212-140455'])
})

test('menu: items are in order, with a divider before Delete', async ($, on) => {
  const ui = await notesPane($, on)
  const keys = (await ui.findAll({})).map(n => n.key).filter((k): k is string => !!k && /^notes:menu(:|-rule:)/.test(k))
  expect(keys).toEqual(['notes:menu:copy-path', 'notes:menu:copy-abs', 'notes:menu:open-editor', 'notes:menu:show-folder', 'notes:menu-rule:2', 'notes:menu:delete'])
  expect(colourOf(await ui.find({ key: 'notes:menu:delete' }))).toBe('error')
})

test('before Edit: unsaved typing saves first', async ($, on) => {
  hostOk(on)
  const writes = recordWrites(on)
  const ui = await notesPane($, on)
  await editField(ui)
  await send(ui, 'one a', 'change')
  await $.tool.call({ tool: 'Edit', file_path: NOTE } as any)
  expect(notesOnly(writes)).toEqual([{ path: NOTE, text: 'one a' }])
})

test('before Edit: another file does not save', async ($, on) => {
  hostOk(on)
  const writes = recordWrites(on)
  const ui = await notesPane($, on)
  await editField(ui)
  await send(ui, 'one a', 'change')
  await $.tool.call({ tool: 'Edit', file_path: '/repo/src/a.ts' } as any)
  await $.tool.call({ tool: 'Read', file_path: NOTE } as any)
  expect(notesOnly(writes)).toHaveLength(0)
})

test('Edit runs after the note save', async ($, on) => {
  const log: string[] = []
  on('fs.write', ((_, e: any) => {
    if (e.path === NOTE) log.push('note')
    disk.set(e.path, { text: e.text, mtimeMs: Date.now() })
    return { value: undefined }
  }) as any)
  on('tool.call', () => (log.push('host'), { result: { stdout: '', stderr: '' } }) as any)
  const ui = await notesPane($, on)
  await editField(ui)
  await send(ui, 'one a', 'change')
  await $.tool.call({ tool: 'Edit', file_path: NOTE } as any)
  expect(log).toEqual(['note', 'host'])
})

test('before Edit: a symlinked path matches by real path', async ($, on) => {
  hostOk(on)
  const writes = recordWrites(on)
  const ui = await notesPane($, on)
  await editField(ui)
  realPaths.set('/link/note.txt', NOTE)
  await send(ui, 'one a', 'change')
  await $.tool.call({ tool: 'Write', file_path: '/link/note.txt' } as any)
  expect(notesOnly(writes)).toEqual([{ path: NOTE, text: 'one a' }])
})

test('Edit waits for a save already in flight and the typing after it', async ($, on) => {
  const log: string[] = []
  const release: Array<() => void> = []
  on('fs.write', ((_, e: any) => {
    if (e.path !== NOTE) return { value: undefined }
    const land = () => (log.push(`note:${e.text}`), disk.set(e.path, { text: e.text, mtimeMs: Date.now() }), { value: undefined })
    return release.length === 0 ? new Promise(done => release.push(() => done(land()))) : land()
  }) as any)
  on('tool.call', () => (log.push('host'), { result: { stdout: '', stderr: '' } }) as any)
  const ui = await notesPane($, on)
  await editField(ui)
  await send(ui, 'one a', 'change')
  await clock.advance(1000)
  await waitFor(() => release.length > 0)
  await send(ui, 'one ab', 'change')
  const edit = $.tool.call({ tool: 'Edit', file_path: NOTE } as any)
  release[0]!()
  await edit
  expect(log).toEqual(['note:one a', 'note:one ab', 'host'])
})

test('save: a second Enter from the replaced field writes nothing', async ($, on) => {
  const writes = recordWrites(on)
  const ui = await notesPane($, on)
  await editField(ui)
  const old = (await keyMatching(ui, /^notes:field:\d+$/))!
  await Promise.all([ui.input({ key: old, text: 'FFF', kind: 'submit' }), ui.input({ key: old, text: '', kind: 'submit' })])
  await ui.redraw()
  await clock.advance(1000)
  expect(notesOnly(writes)).toEqual([{ path: NOTE, text: 'FFF' }])
  expect(disk.get(NOTE)!.text).toBe('FFF')
})

test('save: an Enter from a field drawn before a poll reload writes nothing', async ($, on) => {
  const writes = recordWrites(on)
  const ui = await notesPane($, on)
  await editField(ui)
  const old = (await keyMatching(ui, /^notes:field:\d+$/))!
  disk.set(NOTE, { text: 'two', mtimeMs: 2 })
  await Promise.all([clock.advance(5000), ui.input({ key: old, text: 'stale', kind: 'submit' })])
  await until(async () => (await keyMatching(ui, /^notes:field:\d+$/)) !== old, ui)
  expect(notesOnly(writes)).toHaveLength(0)
  expect(disk.get(NOTE)!.text).toBe('two')
})

test('after Edit: a change the call made reloads the tab at once', async ($, on) => {
  on('tool.call', () => (disk.set(NOTE, { text: 'two', mtimeMs: 2 }), { result: { stdout: '', stderr: '' } }) as any)
  const ui = await notesPane($, on)
  await editField(ui)
  const before = await keyMatching(ui, /^notes:field:\d+$/)
  await $.tool.call({ tool: 'Edit', file_path: NOTE } as any)
  await until(async () => (await keyMatching(ui, /^notes:field:\d+$/)) !== before, ui)
  expect((await ui.find({ key: (await keyMatching(ui, /^notes:field:\d+$/))! }))!.props.value).toBe('two')
})

const two = { a: { text: 'first note', mtimeMs: 1 }, b: { text: 'second note\nmore', mtimeMs: 3 } }
const cardKeys = async (ui: Ui) => (await ui.findAll({})).map(n => n.key).filter((k): k is string => !!k && /^notes:card:[^:]+$/.test(k))
const toCards = async (ui: Ui) => (await ui.press({ key: 'notes:back' }), await ui.redraw())
const newNote = async (ui: Ui) => (await ui.press({ key: 'notes:new' }), await ui.redraw())

test('back: the list draws an empty notes:back button', async ($, on) => {
  const ui = await notesPane($, on)
  await toCards(ui)
  const back = await ui.find({ key: 'notes:back' })
  expect(back).toBeDefined()
  expect(textOf(back)).toBe('')
})

test('cards: newest change first', async ($, on) => {
  const ui = await notesFiles($, on, two)
  await toCards(ui)
  expect(await cardKeys(ui)).toEqual(['notes:card:b', 'notes:card:a'])
  expect(textOf(await ui.find({ key: 'notes:title' }))).toBe('Notes')
})

test('cards: a click opens the note as text', async ($, on) => {
  const ui = await notesFiles($, on, two)
  await toCards(ui)
  await ui.press({ key: 'notes:card:b' })
  await ui.redraw()
  expect(await rowOf(ui)).toBe('second note')
  expect(await rowOf(ui, 1)).toBe('more')
  expect(textOf(await ui.find({ key: 'notes:title' }))).toBe('b')
})

test('cards: + new opens an Untitled draft and writes no file', async ($, on) => {
  const writes = recordWrites(on)
  const ui = await notesFiles($, on, two)
  await toCards(ui)
  await ui.press({ key: 'notes:new' })
  await ui.redraw()
  expect(textOf(await ui.find({ key: 'notes:title' }))).toBe('Untitled')
  expect((await ui.find({ key: (await keyMatching(ui, /^notes:field:\d+$/))! }))!.props.value).toBe('')
  expect(writes).toEqual([])
})

test('cards: back shows the cards, and a redraw keeps them', async ($, on) => {
  const ui = await notesFiles($, on, two)
  await toCards(ui)
  await ui.redraw()
  expect(await cardKeys(ui)).toHaveLength(2)
  expect(await keyMatching(ui, /^notes:field:\d+$/)).toBeUndefined()
})

test('cards: the tab reopens the view left in this session', async ($, on) => {
  const ui = await notesFiles($, on, two)
  await toCards(ui)
  await ui.press({ key: 'Overview' })
  await ui.redraw()
  await ui.press({ key: 'Notes' })
  await ui.redraw()
  expect(await cardKeys(ui)).toHaveLength(2)
})

test('leave: pending typing saves when another tab is pressed', async ($, on) => {
  const writes = recordWrites(on)
  const ui = await notesPane($, on)
  await editField(ui)
  await send(ui, 'abc', 'change')
  await ui.press({ key: 'Overview' })
  expect(notesOnly(writes)).toEqual([{ path: NOTE, text: 'abc' }])
})

test('cards: with no notes the tab opens on the empty card', async ($, on) => {
  const ui = await notesPane($, on, null)
  expect(await keyMatching(ui, /^notes:field:\d+$/)).toBeUndefined()
  expect(await ui.find({ type: 'Text', text: 'No notes yet' })).toBeDefined()
  expect(await ui.find({ key: 'notes:search' })).toBeUndefined()
})

test('cards: a note saved elsewhere appears on the next tick', async ($, on) => {
  const ui = await notesFiles($, on, two)
  await toCards(ui)
  tree.set('/repo/.claude/notes', [...tree.get('/repo/.claude/notes')!, { name: 'c.txt', kind: 'file' }])
  disk.set('/repo/.claude/notes/c.txt', { text: 'third', mtimeMs: 9 })
  await clock.advance(5000)
  for (let i = 0; i < 100 && !(await cardKeys(ui)).includes('notes:card:c'); i++) (await new Promise(done => setTimeout(done, 5)), await ui.redraw())
  expect((await cardKeys(ui))[0]).toBe('notes:card:c')
})

const longName = 'n'.repeat(60)
const cardRow = (text: string, i: number) => text.split('\n')[i]!

test('cards: a long name keeps its age and is cut with …', async ($, on) => {
  const ui = await notesFiles($, on, { [longName]: { text: 'body', mtimeMs: Date.now() } })
  await toCards(ui)
  const row = cardRow(textOf(await ui.find({ key: `notes:card:${longName}` })), 1)
  expect(row.slice(0, 2)).toBe('│ ')
  const inner = row.slice(2, -2)
  expect([...inner].length).toBe(row.length - 4)
  expect(row.length).toBe(props.bodyColumns - 2)
  expect(inner.endsWith('…' + ' ' + 'now')).toBe(true)
})

test("cards: a long first line is cut with … at the card's inner width", async ($, on) => {
  const ui = await notesFiles($, on, { a: { text: 'x'.repeat(80), mtimeMs: 1 } })
  await toCards(ui)
  const row = cardRow(textOf(await ui.find({ key: 'notes:card:a' })), 2)
  expect(row).toBe(`│ ${'x'.repeat(props.bodyColumns - 7)}… │`)
})

test('cards: the card and its edge fill hold a Box, so the pointer does not invert them, and a cover hides their bar', async ($, on) => {
  const ui = await notesFiles($, on, { a: { text: 'body', mtimeMs: 1 } })
  await toCards(ui)
  const first = (n: any) => [n?.children ?? n?.props?.children].flat()[0]
  for (const key of ['notes:card:a', 'notes:card:a:fill']) expect(first(await ui.find({ key }))?.type).toBe('Box')
  expect(await ui.find({ key: 'notes:card:a:end' })).toBeUndefined()
  expect((await ui.find({ key: 'notes:card:a:cover' }))?.props).toMatchObject({ position: 'absolute', top: 0, left: 0, width: 1 })
})

const found = { alpha: { text: 'first note', mtimeMs: 1 }, beta: { text: 'a line\nsecond needle here', mtimeMs: 3 } }
const searchKey = async (ui: Ui) => (await keyMatching(ui, /^notes:search:\d+$/))!
// The search is a button at rest: its press opens the field.
const openSearch = async (ui: Ui) => (await ui.press({ key: 'notes:search-open' }), await ui.redraw())
const find = async (ui: Ui, text: string, kind: 'change' | 'submit' = 'change') => {
  if (!(await keyMatching(ui, /^notes:search:\d+$/))) await openSearch(ui)
  await ui.input({ key: await searchKey(ui), text, kind })
  await ui.redraw()
}

test('search: filters by name and by text, ignoring case', async ($, on) => {
  const ui = await notesFiles($, on, found)
  await toCards(ui)
  await find(ui, 'ALPHA')
  expect(await cardKeys(ui)).toEqual(['notes:card:alpha'])
  await find(ui, 'needle')
  expect(await cardKeys(ui)).toEqual(['notes:card:beta'])
})

test('search: a text match shows the matching line as the preview', async ($, on) => {
  const ui = await notesFiles($, on, found)
  await toCards(ui)
  await find(ui, 'needle')
  expect(cardRow(textOf(await ui.find({ key: 'notes:card:beta' })), 2)).toContain('second needle here')
})

test("preview: a match past the card's right edge shows in the second row", async ($, on) => {
  const ui = await notesFiles($, on, { a: { text: `${'x'.repeat(120)}needle`, mtimeMs: 1 } }, { ...props, isFocused: true, bodyColumns: 46 })
  await toCards(ui)
  await find(ui, 'needle')
  expect(cardRow(textOf(await ui.find({ key: 'notes:card:a' })), 2)).toContain('needle')
})

test('search: the empty field shows the white search icon and the faint label type to find', async ($, on) => {
  const ui = await notesFiles($, on, found)
  await toCards(ui)
  await openSearch(ui)
  const label = (await ui.findAll({ type: 'Text' })).find(t => textOf(t).startsWith('type to find'))!
  expect(colourOf(label)).toBe(HUD.faint)
  // Pad, icon, label, field: the icon draws in the text colour.
  const icon = (await ui.find({ key: 'notes:search' }))!.children[1]
  expect(textOf(icon)).toMatch(/^\S $/)
  expect(colourOf(icon)).toBeUndefined()
  expect((await ui.find({ key: await searchKey(ui) }))!.props.placeholder).toBeUndefined()
})

// The search icon and its space.
const LEAD = 2
// The search row's blank cells before the icon (the pad's own; a margin is no text), and the row's width (the title's).
const searchPad = async (ui: any) => [textOf(await ui.find({ key: 'notes:search' })).match(/^ */)![0].length, (await ui.find({ key: 'notes:title' }))!.props.width]

test('search: at rest the field centres on its label, with no Enter hint drawn', async ($, on) => {
  const ui = await notesFiles($, on, found, props)
  await toCards(ui)
  const [pad, W] = await searchPad(ui)
  expect(pad).toBe(Math.floor((W - LEAD - 'type to find'.length) / 2))
  // Blanks fill the button to the row's end: a press lands only on drawn cells.
  expect(textOf(await ui.find({ key: 'notes:search-open' })).length).toBe(W)
})

test('search: focused, the caret sits mid-row; typed, the middle of the typed text does', async ($, on) => {
  const ui = await notesFiles($, on, found, { ...props, isFocused: true })
  await toCards(ui)
  await openSearch(ui)
  const [pad, W] = await searchPad(ui)
  const mid = Math.floor(W / 2)
  expect(pad).toBe(mid - LEAD - 'type to find '.length)
  await find(ui, 'a')
  expect((await searchPad(ui))[0]).toBe(mid - LEAD - 'notes with '.length)
  await find(ui, 'ab')
  expect((await searchPad(ui))[0]).toBe(mid - LEAD - 'notes with '.length)
  await find(ui, 'abcde')
  expect((await searchPad(ui))[0]).toBe(mid - LEAD - 'notes with '.length - 2)
})

test('sort: newest first; the key button switches to names A to Z, and the arrow flips the order', async ($, on) => {
  const ui = await notesFiles($, on, found)
  await toCards(ui)
  const press = async (key: string) => (await ui.press({ key }), await ui.redraw())
  expect(textOf(await ui.find({ key: 'notes:sort-dir' }))).toBe(' ↓ ')
  expect(textOf(await ui.find({ key: 'notes:sort-key' }))).toBe('time')
  // Both in claude.
  for (const key of ['notes:sort-dir', 'notes:sort-key']) {
    const button = (await ui.find({ key }))!
    expect(colourOf(button)).toBe('claude')
  }
  expect(await cardKeys(ui)).toEqual(['notes:card:beta', 'notes:card:alpha'])
  await press('notes:sort-key')
  expect(textOf(await ui.find({ key: 'notes:sort-key' }))).toBe('name')
  expect(textOf(await ui.find({ key: 'notes:sort-dir' }))).toBe(' ↑ ')
  expect(await cardKeys(ui)).toEqual(['notes:card:alpha', 'notes:card:beta'])
  await press('notes:sort-dir')
  expect(await cardKeys(ui)).toEqual(['notes:card:beta', 'notes:card:alpha'])
  await press('notes:sort-key')
  await press('notes:sort-dir')
  expect(textOf(await ui.find({ key: 'notes:sort-dir' }))).toBe(' ↑ ')
  expect(await cardKeys(ui)).toEqual(['notes:card:alpha', 'notes:card:beta'])
})

test('search: Enter opens the top card', async ($, on) => {
  const ui = await notesFiles($, on, found)
  await toCards(ui)
  await find(ui, 'zzz')
  await find(ui, 'zzz', 'submit')
  expect(await keyMatching(ui, /^notes:field:\d+$/)).toBeUndefined()
  expect(await cardKeys(ui)).toEqual([])
  expect(textOf(await ui.find({ key: 'notes:empty' }))).toBe('No note matches "zzz".')
  await find(ui, 'beta')
  await find(ui, 'beta', 'submit')
  expect(await rowOf(ui)).toBe('a line')
  expect(await rowOf(ui, 1)).toBe('second needle here')
})

test('search: an empty field shows every card', async ($, on) => {
  const ui = await notesFiles($, on, found)
  await toCards(ui)
  await find(ui, 'alpha')
  await find(ui, '')
  expect(await cardKeys(ui)).toHaveLength(2)
})

test('preview: a note starting with a blank line shows its first non-empty line', async ($, on) => {
  const ui = await notesFiles($, on, { a: { text: '\n\nreal first', mtimeMs: 1 } })
  await toCards(ui)
  expect(cardRow(textOf(await ui.find({ key: 'notes:card:a' })), 2)).toContain('real first')
})

test('search: a query longer than the row keeps the field within the tab width', async ($, on) => {
  const ui = await notesFiles($, on, found)
  await toCards(ui)
  await find(ui, 'q'.repeat(200))
  const box: any = (await ui.find({ key: 'notes:search' }))!.children.at(-1)
  const value: string = box.children[0].props.value
  // Without a width cap the Input draws its value, a cursor cell and the "open" hint as wide as they are.
  expect(box.props.width ?? value.length + 5 + 'open'.length).toBeLessThanOrEqual(props.bodyColumns)
  expect(textOf(await ui.find({ key: await searchKey(ui) })).replace(/\s+$/, '').length).toBeLessThan(200)
})

const cards = (n: number): number[] => Array(n).fill(4)

test('cardWindow: 10 cards in 13 rows give full 3, below 7, and the cut card counted', () => {
  expect(cardWindow(cards(10), 0, 13)).toEqual({ top: 0, full: 3, above: 0, below: 7 })
})

test('cardWindow: a list that fits shows no ↓ and no ↑', () => {
  expect(cardWindow(cards(3), 0, 13)).toEqual({ top: 0, full: 3, above: 0, below: 0 })
})

test('cardWindow: top clamps so the last card ends on the last row', () => {
  expect(cardWindow(cards(10), 99, 13)).toEqual({ top: 27, full: 3, above: 7, below: 0 })
  expect(cardWindow(cards(10), -2, 13).top).toBe(0)
})

test('cardWindow: a top inside a card counts that card above', () => {
  expect(cardWindow(cards(10), 1, 13)).toEqual({ top: 1, full: 2, above: 1, below: 7 })
})

test('cardWindow: one-row headings count as items and keep the last row reachable', () => {
  const heights = [1, ...cards(5), 1]
  expect(cardWindow(heights, 0, 13)).toEqual({ top: 0, full: 4, above: 0, below: 3 })
  expect(cardWindow(heights, 99, 13)).toEqual({ top: 9, full: 4, above: 3, below: 0 })
})

const many = Object.fromEntries(Array.from({ length: 10 }, (_, i) => [`c${String(i + 1).padStart(2, '0')}`, { text: `note ${i + 1}`, mtimeMs: i + 1 }]))
const tall = { ...props, isFocused: true, scroll: { offset: 0, bodyRows: 20 } }
const wheelOn = ($: any, by: number) =>
  $.ui.scroll({ component: 'Pane', requestId: 'margin', offset: 0, by, bodyRows: 20, contentRows: 20, origin: { kind: 'person' }, pointer: { column: 20, row: 6 } })

// An invalidate redraws every chat row margin hooks; the pane alone redraws on its own state.
test('cards: the wheel and the tick redraw the pane alone', async ($, on) => {
  let full = 0
  on('ui.invalidate', (() => (full++, { value: undefined })) as any)
  const ui = await notesFiles($, on, many, tall)
  await toCards(ui)
  full = 0
  await wheelOn($, 4)
  expect((await cardKeys(ui))[0]).toBe('notes:card:c09')
  const dir = [...tree.keys()].find(k => k.endsWith('/notes'))!
  disk.set(`${dir}/c11.txt`, { text: 'note 11', mtimeMs: 11 })
  tree.set(dir, [...tree.get(dir)!, { name: 'c11.txt', kind: 'file' } as never])
  await clock.advance(5000)
  for (let i = 0; i < 40 && (await cardKeys(ui))[0] !== 'notes:card:c10'; i++) await new Promise(done => setTimeout(done, 5))
  expect((await cardKeys(ui))[0]).toBe('notes:card:c10')
  expect(full).toBe(0)
})

test('scroll: with 10 cards in 13 viewport rows, ↓ 7 more shows on the last row, and the fourth card shows one row', async ($, on) => {
  const ui = await notesFiles($, on, many, tall)
  await toCards(ui)
  expect(textOf(await ui.find({ key: 'notes:down-row' }))).toContain('↓ 7 more')
  expect((await ui.find({ key: 'notes:clip:c07' }))!.props.height).toBe(1)
  expect((await ui.find({ key: 'notes:clip:c10' }))!.props.height).toBe(4)
  expect(await ui.find({ key: 'notes:card:c06' })).toBeUndefined()
})

test('scroll: the more rules draw dashed', async ($, on) => {
  const ui = await notesFiles($, on, many, tall)
  await toCards(ui)
  const rule = await ui.find({ key: 'notes:down-row' })
  const row = textOf(rule)
  expect(row).toContain('╌')
  expect(row).not.toContain('─')
  expect(colourOf(rule)).toBe(TABLE_LINE)
  // The count in claude; the arrow and "more" in the text colour.
  const texts = await ui.findAll({ type: 'Text' })
  expect(colourOf(texts.find(t => textOf(t) === '7'))).toBe('claude')
  expect(colourOf((await ui.find({ key: 'notes:down:label' }))!.children[0])).toBeUndefined()
  // The press covers the whole label, not the arrow alone.
  expect(textOf(await ui.find({ key: 'notes:down' }))).toBe('↓ 7 more ')
  expect(colourOf(texts.find(t => textOf(t) === ' more '))).toBeUndefined()
})

test('scroll: ↓ turns the page by the cards fully shown, and ↑ 3 more shows above', async ($, on) => {
  const ui = await notesFiles($, on, many, tall)
  await toCards(ui)
  await ui.press({ key: 'notes:down' })
  await ui.redraw()
  expect((await cardKeys(ui))[0]).toBe('notes:card:c07')
  expect(textOf(await ui.find({ key: 'notes:up-row' }))).toContain('↑ 3 more')
  expect(textOf(await ui.find({ key: 'notes:up-row' }))).not.toContain('total')
  await ui.press({ key: 'notes:up' })
  await ui.redraw()
  expect((await cardKeys(ui))[0]).toBe('notes:card:c10')
})

test('scroll: at the top the up row shows the sort buttons and, faint at its right end, the count; it is not in TabDraw.rules', async ($, on) => {
  const ui = await notesFiles($, on, many, tall)
  await toCards(ui)
  const row = await ui.find({ key: 'notes:up-row' })
  expect(textOf(row)).toBe(' ↓ time10 total')
  expect(row!.props.justifyContent).toBe('space-between')
  expect(colourOf(row!.children.at(-1))).toBe(HUD.faint)
  await find(ui, 'note 1')
  expect(textOf(await ui.find({ key: 'notes:up-row' }))).toBe(' ↓ time2 total')
  // A query lights the count: the number in claude, the word in the text colour.
  const texts = await ui.findAll({ type: 'Text' })
  expect(colourOf(texts.find(t => textOf(t) === '2'))).toBe('claude')
  expect(colourOf(texts.find(t => textOf(t) === ' total'))).toBeUndefined()
})

test('scroll: the wheel moves one row, and no list zone is returned while the modal shows', async ($, on) => {
  on('ui.scroll', () => ({}) as any)
  const ui = await notesFiles($, on, many, tall)
  await toCards(ui)
  const shift = async () => (await ui.find({ key: 'notes:rows' }))!.props.marginTop
  await wheelOn($, 1)
  await ui.redraw()
  expect((await cardKeys(ui))[0]).toBe('notes:card:c10')
  expect(await shift()).toBe(-1)
  // One row off the first card's top gives the fourth card a second row.
  expect((await ui.find({ key: 'notes:clip:c07' }))!.props.height).toBe(2)
  store.set('modal', { key: 'notes-delete', top: 0 })
  await ui.redraw()
  await wheelOn($, 1)
  await ui.redraw()
  expect(await shift()).toBe(-1)
})

test('scroll: a new search starts at the top', async ($, on) => {
  const ui = await notesFiles($, on, many, tall)
  await toCards(ui)
  await ui.press({ key: 'notes:down' })
  await ui.redraw()
  await find(ui, 'note')
  expect((await cardKeys(ui))[0]).toBe('notes:card:c10')
})

test('menu: pressing a tab unpins the card', async ($, on) => {
  const ui = await notesPane($, on)
  await ui.press({ key: 'notes:menu' })
  await ui.redraw()
  await ui.press({ key: 'Overview' })
  await ui.redraw()
  await ui.press({ key: 'Notes' })
  await ui.redraw()
  expect((await menuCard(ui))!.props.display).toBe('none')
})

test('menu: on a draft the file items are faint and do nothing; after the first save they work', async ($, on) => {
  const filled: Array<{ text: string }> = []
  on('prompt.fill', (_, e) => (filled.push(e as any), { isFilled: true }) as any)
  const toasts = toastsOf(on)
  on('fs.write', ((_, e: any) => (disk.set(e.path, { text: e.text, mtimeMs: 2 }), { value: { isSet: true, version: 3 } })) as any)
  const ui = await notesPane($, on, null)
  await newNote(ui)
  for (const id of ['copy-path', 'copy-abs', 'open-editor', 'show-folder']) expect(colourOf(await ui.find({ key: `notes:menu:${id}` }))).toBe(HUD.faint)
  expect(colourOf(await ui.find({ key: 'notes:menu:delete' }))).toBe(HUD.faint)
  expect(colourOf(await ui.find({ key: 'notes:mention' }))).toBe(HUD.faint)
  await mention(ui)
  expect(filled).toEqual([])
  await send(ui, 'x', 'change')
  await clock.advance(1000)
  await waitFor(() => [...disk.keys()].some(k => k.includes('/.claude/notes/') && disk.get(k)!.text === 'x'))
  await until(async () => colourOf(await ui.find({ key: 'notes:mention' })) !== HUD.faint, ui)
  expect(toasts).toEqual([])
  expect(colourOf(await ui.find({ key: 'notes:mention' }))).not.toBe(HUD.faint)
  await mention(ui)
  await waitFor(() => filled.length > 0)
  expect(filled[0]!.text).toMatch(/^@.*\.claude\/notes\//)
})

const FLAG = 'Note changed on disk: not deleted.'
const NOW = new Date(2026, 11, 13, 23, 15, 0).getTime()
const TRASH = '/repo/.claude/notes/.trash'
const TRASHED = `${TRASH}/20261213-231500 20261212-140455.txt`
const openDelete = async (ui: Ui) => (await ui.press({ key: 'notes:menu' }), await ui.redraw(), await ui.press({ key: 'notes:menu:delete' }), await ui.redraw())
const shown = async (ui: Ui) => !!(await ui.find({ key: 'm:notes:delete' }))

test('delete: the Delete menu item opens the confirm modal titled Delete <name>?', async ($, on) => {
  recordFs(on)
  const ui = await notesPane($, on)
  await openDelete(ui)
  expect(await shown(ui)).toBe(true)
  expect(textOf(await ui.find({ key: 'notes:delete-title' }))).toBe('Delete 20261212-140455?')
  expect(await ui.find({ key: 'm:notes:delete' })).toBeDefined()
  expect(await ui.find({ key: 'm:notes:cancel' })).toBeDefined()
})

test('delete: delete moves the file to .trash/<time> <name>.txt and goes to the cards', async ($, on) => {
  const { renames } = recordFs(on)
  const ui = await notesPane($, on, 'one', props, '/repo', { now: NOW })
  await openDelete(ui)
  await ui.press({ key: 'm:notes:delete' })
  await ui.redraw()
  expect(disk.has(NOTE)).toBe(false)
  expect(renames).toEqual([{ from: NOTE, to: TRASHED }])
  expect(disk.get(TRASHED)?.text).toBe('one')
  expect(await shown(ui)).toBe(false)
  expect(await ui.find({ key: 'notes:new' })).toBeDefined()
  expect(await ui.find({ key: 'notes:empty' })).toBeDefined()
})

test('delete: cancel keeps the file and closes the modal', async ($, on) => {
  const { renames } = recordFs(on)
  const ui = await notesPane($, on)
  await openDelete(ui)
  await ui.press({ key: 'm:notes:cancel' })
  await ui.redraw()
  expect(renames).toEqual([])
  expect(disk.get(NOTE)?.text).toBe('one')
  expect(await shown(ui)).toBe(false)
  expect(await ui.find({ key: 'm:notes:delete' })).toBeUndefined()
})

test('delete: an outside press closes the modal', async ($, on) => {
  const { renames } = recordFs(on)
  const ui = await notesPane($, on)
  await openDelete(ui)
  await ui.press({ key: 'Overview' })
  await ui.redraw()
  expect(await shown(ui)).toBe(false)
  expect(renames).toEqual([])
  expect(await ui.find({ key: 'm:notes:delete' })).toBeUndefined()
})

// A person's Escape reaches the ui.close hook, which the test engine cannot send as a person; the pane asking for Escape is what is checked.
test('delete: Escape closes the modal, and the pane asks for it while the modal shows', async ($, on) => {
  const opens: unknown[] = []
  on('ui.open', (_, e) => (opens.push((e as any).closeOnEscape), { value: { isPlaced: true } }) as any)
  recordFs(on)
  const ui = await notesPane($, on)
  await openDelete(ui)
  await clock.advance(0)
  expect(opens.at(-1)).toBe(true)
  await ui.press({ key: 'm:notes:cancel' })
  await ui.redraw()
  await clock.advance(0)
  expect(opens.at(-1)).toBeUndefined()
})

test('delete: while the modal shows, the tab fades and its buttons stop pressing', async ($, on) => {
  recordFs(on)
  const ui = await notesPane($, on)
  expect(await ui.find({ key: 'notes:back' })).toBeDefined()
  await openDelete(ui)
  expect(await ui.find({ key: 'notes:back' })).toBeUndefined()
  expect(await ui.find({ key: 'modal' })).toBeDefined()
})

test('delete: a pending typed text saves before the removal, and the removal uses the stamp after it', async ($, on) => {
  const writes = recordWrites(on)
  const { renames } = recordFs(on)
  const ui = await notesPane($, on, 'one', props, '/repo', { now: NOW })
  await editField(ui)
  await send(ui, 'one more', 'change')
  await openDelete(ui)
  await ui.press({ key: 'm:notes:delete' })
  await ui.redraw()
  expect(notesOnly(writes).map(w => w.text)).toEqual(['one more'])
  expect(renames).toEqual([{ from: NOTE, to: TRASHED }])
  expect(disk.has(NOTE)).toBe(false)
})

test('delete: a changed file is not deleted, and the toast shows', async ($, on) => {
  const toasts = toastsOf(on)
  const { renames } = recordFs(on)
  const ui = await notesPane($, on)
  disk.set(NOTE, { text: 'one', mtimeMs: 999 })
  await openDelete(ui)
  await ui.press({ key: 'm:notes:delete' })
  await ui.redraw()
  expect(toasts).toEqual([FLAG])
  expect(renames).toEqual([])
  expect(disk.get(NOTE)?.text).toBe('one')
  expect(await shown(ui)).toBe(false)
})

test('delete: a miss from the note view keeps the note open, reloads it, and toasts once', async ($, on) => {
  const toasts = toastsOf(on)
  const { renames } = recordFs(on)
  const ui = await notesPane($, on)
  await editField(ui)
  const before = await keyMatching(ui, /^notes:field:\d+$/)
  disk.set(NOTE, { text: 'one', mtimeMs: 999 })
  await openDelete(ui)
  await ui.press({ key: 'm:notes:delete' })
  await until(async () => (await keyMatching(ui, /^notes:field:\d+$/)) !== before, ui)
  expect(toasts).toEqual([FLAG])
  expect(renames).toEqual([])
  expect(await ui.find({ key: 'notes:mention' })).toBeDefined()
  expect((await ui.find({ key: (await keyMatching(ui, /^notes:field:\d+$/))! }))!.props.value).toBe('one')
})

test('delete: a rejected rename toasts and keeps the file', async ($, on) => {
  const toasts = toastsOf(on)
  const renames: string[] = []
  on('fs.rename', ((_, e: any) => (renames.push(e.from), { deny: 'EACCES' })) as any)
  const ui = await notesPane($, on)
  await openDelete(ui)
  await ui.press({ key: 'm:notes:delete' })
  await ui.redraw()
  expect(toasts).toEqual(['Could not delete the note.'])
  expect(renames).toEqual([NOTE])
  expect(await shown(ui)).toBe(true)
  expect(disk.get(NOTE)?.text).toBe('one')
})

test('menu: Delete on a draft is faint and opens nothing', async ($, on) => {
  const ui = await notesPane($, on, null)
  await newNote(ui)
  await openDelete(ui)
  expect(colourOf(await ui.find({ key: 'notes:menu:delete' }))).toBe(HUD.faint)
  expect(await shown(ui)).toBe(false)
})

test('delete: typing pending while the file changed elsewhere reloads and deletes nothing', async ($, on) => {
  const toasts = toastsOf(on)
  recordWrites(on)
  const { renames } = recordFs(on)
  const ui = await notesPane($, on)
  await editField(ui)
  await send(ui, 'mine', 'change')
  disk.set(NOTE, { text: 'theirs and more', mtimeMs: 777 })
  await openDelete(ui)
  await ui.press({ key: 'm:notes:delete' })
  await ui.redraw()
  expect(renames).toEqual([])
  expect(disk.get(NOTE)?.text).toBe('theirs and more')
  expect(toasts).toContain(FLAG)
  expect(await shown(ui)).toBe(false)
})

test('delete: a poll reload of a changed file while the modal shows makes delete a miss', async ($, on) => {
  const toasts = toastsOf(on)
  const { renames } = recordFs(on)
  const ui = await notesPane($, on)
  await openDelete(ui)
  disk.set(NOTE, { text: 'changed meanwhile', mtimeMs: 888 })
  await clock.advance(5000)
  await ui.redraw()
  await ui.press({ key: 'm:notes:delete' })
  await ui.redraw()
  expect(renames).toEqual([])
  expect(disk.get(NOTE)?.text).toBe('changed meanwhile')
  expect(toasts).toEqual([FLAG])
})

test('delete: two presses delete once and show no miss toast', async ($, on) => {
  const toasts = toastsOf(on)
  const { renames } = recordFs(on)
  const ui = await notesPane($, on)
  await openDelete(ui)
  await Promise.all([ui.press({ key: 'm:notes:delete' }), ui.press({ key: 'm:notes:delete' }).catch(() => undefined)])
  await ui.redraw()
  expect(renames).toHaveLength(1)
  expect(toasts).toEqual([])
  expect(disk.has(NOTE)).toBe(false)
})

test('delete: the modal body says the note moves to the trash', async ($, on) => {
  recordFs(on)
  const ui = await notesPane($, on)
  await openDelete(ui)
  const want = 'It moves to .claude/notes/.trash and is removed after 30 days.'
  expect(textOf(await ui.find({ key: 'modal' })).replace(/\s/g, '')).toContain(want.replace(/\s/g, ''))
})

test('delete: a card too narrow for one button row stacks cancel under delete', async ($, on) => {
  recordFs(on)
  const ui = await notesPane($, on, 'one', { ...props, bodyColumns: 20 })
  await openDelete(ui)
  expect((await ui.find({ key: 'notes:delete-buttons' }))?.props.flexDirection).toBe('column')
})

test('trash: the first draw removes trash files more than 30 days old', async ($, on) => {
  const { removes } = recordFs(on)
  const f = { text: 'x', mtimeMs: 1 }
  const trash = { '20261101-000000 old.txt': f, '20261113-231459 edge.txt': f, '20261113-231500 edge.txt': f, '20261201-000000 new.txt': f, 'kept.txt': f }
  await notesFiles($, on, {}, props, '/repo', { now: NOW, trash })
  expect(removes.map(r => r.path).sort()).toEqual([`${TRASH}/20261101-000000 old.txt`, `${TRASH}/20261113-231459 edge.txt`])
  for (const k of ['20261113-231500 edge.txt', '20261201-000000 new.txt', 'kept.txt']) expect(disk.has(`${TRASH}/${k}`)).toBe(true)
})

const leftGone = async (ui: Ui) => {
  disk.delete(NOTE)
  await clock.advance(5000)
  await until(async () => (await ui.find({ key: 'notes:bar' })) !== undefined, ui)
}

test('trash: a note deleted elsewhere, left by back, leaves its text in .trash', async ($, on) => {
  const toasts = toastsOf(on)
  const writes = recordWrites(on)
  const ui = await notesPane($, on, 'one', props, '/repo', { now: NOW })
  await leftGone(ui)
  await toCards(ui)
  expect(notesOnly(writes)).toEqual([{ path: `${TRASH}/20261213-231505 20261212-140455.txt`, text: 'one' }])
  expect(toasts).toEqual([])
  expect(await ui.find({ key: 'notes:empty' })).toBeDefined()
})

test('trash: a deleted note whose text cannot be kept stays open and toasts', async ($, on) => {
  const toasts = toastsOf(on)
  on('fs.write', ((_, e: any) => (e.path.includes('/.trash/') ? { deny: 'EACCES' } : undefined)) as any)
  const ui = await notesPane($, on, 'one', props, '/repo', { now: NOW })
  await leftGone(ui)
  await toCards(ui)
  expect(toasts).toEqual(['Could not save the note.'])
  expect(await ui.find({ key: 'notes:bar' })).toBeDefined()
  expect(await ui.find({ key: 'notes:restore' })).toBeDefined()
  expect(await keyMatching(ui, /^notes:card:/)).toBeUndefined()
  expect(await ui.find({ key: 'notes:empty' })).toBeUndefined()
})

test('trash: a note deleted elsewhere with empty text, left by back, writes nothing', async ($, on) => {
  const writes = recordWrites(on)
  const ui = await notesPane($, on, '', props, '/repo', { now: NOW })
  await leftGone(ui)
  await toCards(ui)
  expect(notesOnly(writes)).toEqual([])
})

const cardPress = async (ui: Ui, name: string, part: 'at' | 'trash') => (await ui.press({ key: `notes:card:${name}:${part}` }), await ui.redraw())

test("hover: each card's bottom edge holds @ and trash, hidden until hovered", async ($, on) => {
  const ui = await notesFiles($, on, two)
  await toCards(ui)
  for (const name of ['a', 'b']) {
    expect((await ui.find({ key: `notes:card:${name}:edge` }))!.props.display).toBe('none')
    expect(await hoverOf(ui, `notes:card:${name}:edge`)).toEqual({ scope: `notes:hover:${fnv1a(name)}`, display: 'flex' })
    expect(textOf(await ui.find({ key: `notes:card:${name}:at` }))).toBe(' @ ')
    expect(colourOf(await ui.find({ key: `notes:card:${name}:at` }))).toBe(HUD.action)
    expect(colourOf(await ui.find({ key: `notes:card:${name}:trash` }))).toBe('error')
  }
})

test("hover: @ fills the card's note path, with no trailing space", async ($, on) => {
  const filled: Array<{ text: string; mode: string }> = []
  on('prompt.fill', (_, e) => (filled.push(e as any), { isFilled: true }) as any)
  const ui = await notesFiles($, on, two)
  await toCards(ui)
  await cardPress(ui, 'a', 'at')
  await waitFor(() => filled.length > 0)
  expect(filled[0]).toMatchObject({ text: '@.claude/notes/a.txt', mode: 'append' })
})

test('hover: trash opens the confirm modal for that card', async ($, on) => {
  recordFs(on)
  const ui = await notesFiles($, on, two)
  await toCards(ui)
  await cardPress(ui, 'a', 'trash')
  expect(textOf(await ui.find({ key: 'notes:delete-title' }))).toBe('Delete a?')
})

test('delete: a successful delete from a card removes that card and keeps the list', async ($, on) => {
  const { renames } = recordFs(on)
  const ui = await notesFiles($, on, two, props, '/repo', { now: NOW })
  await toCards(ui)
  await cardPress(ui, 'a', 'trash')
  await ui.press({ key: 'm:notes:delete' })
  await ui.redraw()
  expect(renames).toEqual([{ from: '/repo/.claude/notes/a.txt', to: `${TRASH}/20261213-231500 a.txt` }])
  expect(await cardKeys(ui)).toEqual(['notes:card:b'])
  expect(await shown(ui)).toBe(false)
})

test('delete: a miss from a card keeps the card list and toasts', async ($, on) => {
  const toasts = toastsOf(on)
  const { renames } = recordFs(on)
  const ui = await notesFiles($, on, two)
  await toCards(ui)
  disk.set('/repo/.claude/notes/a.txt', { text: 'first note', mtimeMs: 2 })
  await cardPress(ui, 'a', 'trash')
  await ui.press({ key: 'm:notes:delete' })
  await ui.redraw()
  expect(toasts).toEqual([FLAG])
  expect(renames).toEqual([])
  expect(await cardKeys(ui)).toEqual(['notes:card:b', 'notes:card:a'])
  expect(await ui.find({ key: 'notes:new' })).toBeDefined()
})

test('delete: from a card, while the modal shows the tab fades and no list zone is returned', async ($, on) => {
  on('ui.scroll', () => ({}) as any)
  recordFs(on)
  const ui = await notesFiles($, on, many, tall)
  await toCards(ui)
  await cardPress(ui, 'c10', 'trash')
  expect(await ui.find({ key: 'modal' })).toBeDefined()
  expect(await ui.find({ key: 'notes:new' })).toBeUndefined()
  // Faded cards keep the bar column, so the cover still lands in the pad, not on the card's left border.
  const clip = await ui.find({ key: 'notes:clip:c10' })
  expect([clip?.children ?? clip?.props?.children].flat().map((n: any) => n?.props?.paddingLeft).slice(0, 2)).toEqual([1, undefined])
  await wheelOn($, 1)
  await ui.press({ key: 'm:notes:cancel' })
  await ui.redraw()
  expect((await cardKeys(ui))[0]).toBe('notes:card:c10')
})

test('hover: names sharing their first 60 characters get different scopes', async ($, on) => {
  const a = `${'n'.repeat(60)}a`
  const b = `${'n'.repeat(60)}b`
  const ui = await notesFiles($, on, { [a]: { text: 'x', mtimeMs: 1 }, [b]: { text: 'y', mtimeMs: 2 } })
  await toCards(ui)
  const sa = (await hoverOf(ui, `notes:card:${a}:edge`)).scope
  const sb = (await hoverOf(ui, `notes:card:${b}:edge`)).scope
  expect(sa).not.toBe(sb)
  expect(sa.length).toBeLessThanOrEqual(64)
})

test("hover: pressing the bottom edge's fill opens the note", async ($, on) => {
  const ui = await notesFiles($, on, two)
  await toCards(ui)
  await ui.press({ key: 'notes:card:a:fill' })
  await ui.redraw()
  expect(textOf(await ui.find({ key: 'notes:title' }))).toBe('a')
})

const nameKey = async (ui: Ui) => keyMatching(ui, /^notes:name:\d+$/)
const openName = async (ui: Ui) => (await ui.press({ key: 'notes:title' }), await ui.redraw())
const renameTo = async (ui: Ui, text: string) => {
  await openName(ui)
  await ui.input({ key: (await nameKey(ui))!, text, kind: 'submit' })
  await ui.redraw()
}

test('rename: typed text saves before the rename and lands in the new file', async ($, on) => {
  const { renames } = recordFs(on)
  const writes = recordWrites(on)
  const ui = await notesFiles($, on, { a: { text: 'one', mtimeMs: 1 } })
  await editField(ui)
  await send(ui, 'abc', 'change')
  await renameTo(ui, 'ideas')
  expect(notesOnly(writes)).toEqual([{ path: '/repo/.claude/notes/a.txt', text: 'abc' }])
  expect(renames).toEqual([{ from: '/repo/.claude/notes/a.txt', to: '/repo/.claude/notes/ideas.txt' }])
  expect(disk.get('/repo/.claude/notes/ideas.txt')?.text).toBe('abc')
  expect(disk.has('/repo/.claude/notes/a.txt')).toBe(false)
  expect(textOf(await ui.find({ key: 'notes:title' }))).toBe('ideas')
  expect(await nameKey(ui)).toBeUndefined()
})

test('rename: a draft with unsaved typing is written under its new name with that text', async ($, on) => {
  const toasts = toastsOf(on)
  recordFs(on)
  const writes = recordWrites(on)
  const ui = await notesFiles($, on, two)
  await toCards(ui)
  await ui.press({ key: 'notes:new' })
  await ui.redraw()
  await send(ui, 'hello', 'change')
  await renameTo(ui, 'plan')
  expect(toasts).toEqual([])
  expect(notesOnly(writes)).toEqual([{ path: '/repo/.claude/notes/plan.txt', text: 'hello' }])
  await clock.advance(2000)
  expect(notesOnly(writes)).toHaveLength(1)
  expect(textOf(await ui.find({ key: 'notes:title' }))).toBe('plan')
})

test('rename: an empty draft is renamed to an empty file', async ($, on) => {
  recordFs(on)
  const writes = recordWrites(on)
  const ui = await notesFiles($, on, two)
  await toCards(ui)
  await ui.press({ key: 'notes:new' })
  await ui.redraw()
  await renameTo(ui, 'blank')
  expect(notesOnly(writes)).toEqual([{ path: '/repo/.claude/notes/blank.txt', text: '' }])
  expect(textOf(await ui.find({ key: 'notes:title' }))).toBe('blank')
})

test('rename: a name taken by another note shows the toast and keeps the field open', async ($, on) => {
  const toasts = toastsOf(on)
  const { renames } = recordFs(on)
  const ui = await notesFiles($, on, two)
  await renameTo(ui, 'a')
  expect(toasts).toEqual(['A note named "a" already exists.'])
  expect(renames).toEqual([])
  expect(await nameKey(ui)).toBeDefined()
  expect(disk.get('/repo/.claude/notes/a.txt')?.text).toBe('first note')
  expect(disk.get('/repo/.claude/notes/b.txt')?.text).toBe('second note\nmore')
})

test('rename: a draft renamed to a taken name keeps its typed text, and saves it once the pause ends', async ($, on) => {
  const toasts = toastsOf(on)
  recordFs(on)
  const writes = recordWrites(on)
  const ui = await notesFiles($, on, two)
  await toCards(ui)
  await ui.press({ key: 'notes:new' })
  await ui.redraw()
  await send(ui, 'hello', 'change')
  await renameTo(ui, 'a')
  expect(toasts).toEqual(['A note named "a" already exists.'])
  expect(notesOnly(writes)).toEqual([])
  await clock.advance(1000)
  await waitFor(() => notesOnly(writes).length > 0)
  expect(notesOnly(writes)[0]!.text).toBe('hello')
  expect(disk.get('/repo/.claude/notes/a.txt')?.text).toBe('first note')
})

test('rename: a rejected rename toasts and keeps the field open', async ($, on) => {
  const toasts = toastsOf(on)
  on('fs.rename', (() => ({ deny: 'EACCES' })) as any)
  const ui = await notesFiles($, on, { meeting: { text: 'x', mtimeMs: 1 } })
  await renameTo(ui, 'other')
  expect(toasts).toEqual(['Could not rename the note.'])
  expect(await nameKey(ui)).toBeDefined()
})

test('rename: a case-only change of the same note is allowed', async ($, on) => {
  const { renames } = recordFs(on)
  const ui = await notesFiles($, on, { meeting: { text: 'x', mtimeMs: 1 } })
  await renameTo(ui, 'Meeting')
  expect(renames).toEqual([{ from: '/repo/.claude/notes/meeting.txt', to: '/repo/.claude/notes/Meeting.txt' }])
  expect(textOf(await ui.find({ key: 'notes:title' }))).toBe('Meeting')
})

test('rename: an empty name, or the same name in the same case, does nothing', async ($, on) => {
  const toasts = toastsOf(on)
  const { renames } = recordFs(on)
  const ui = await notesFiles($, on, { meeting: { text: 'x', mtimeMs: 1 } })
  await renameTo(ui, '  /. ')
  expect(await nameKey(ui)).toBeUndefined()
  await renameTo(ui, 'meeting.txt')
  expect(await nameKey(ui)).toBeUndefined()
  expect(renames).toEqual([])
  expect(toasts).toEqual([])
})

// A person's Escape reaches the ui.close hook, which the test engine cannot send as a person; the pane asking for Escape is what is checked, and closing the field gives it back.
test('rename: while the field is open the pane asks for Escape, and gives it back once it closes', async ($, on) => {
  const opens: unknown[] = []
  on('ui.open', (_, e) => (opens.push((e as any).closeOnEscape), { value: { isPlaced: true } }) as any)
  const ui = await notesFiles($, on, { meeting: { text: 'x', mtimeMs: 1 } })
  await openName(ui)
  await clock.advance(0)
  expect(opens.at(-1)).toBe(true)
  await ui.input({ key: (await nameKey(ui))!, text: '', kind: 'submit' })
  await ui.redraw()
  await clock.advance(0)
  expect(opens.at(-1)).toBeUndefined()
  expect(await nameKey(ui)).toBeUndefined()
  expect(textOf(await ui.find({ key: 'notes:title' }))).toBe('meeting')
})

test('emptied: an unnamed note emptied and left is deleted', async ($, on) => {
  const toasts = toastsOf(on)
  const { removes } = recordFs(on)
  recordWrites(on)
  const ui = await notesPane($, on)
  await editField(ui)
  await clearField(ui)
  await toCards(ui)
  expect(disk.has(NOTE)).toBe(false)
  expect(removes.map(r => r.path)).toEqual([NOTE])
  expect(await cardKeys(ui)).toEqual([])
  expect(toasts).toEqual([])
})

test('emptied: a named note emptied and left is kept', async ($, on) => {
  const { removes } = recordFs(on)
  recordWrites(on)
  const ui = await notesFiles($, on, two)
  await toCards(ui)
  await ui.press({ key: 'notes:card:b' })
  await ui.redraw()
  await editField(ui)
  await clearField(ui)
  await toCards(ui)
  expect(removes).toEqual([])
  expect(disk.get('/repo/.claude/notes/b.txt')!.text).toBe('')
  expect(await cardKeys(ui)).toContain('notes:card:b')
})

test('emptied: a renamed draft emptied and left is kept', async ($, on) => {
  const { removes } = recordFs(on)
  const writes = recordWrites(on)
  const ui = await notesFiles($, on, two)
  await toCards(ui)
  await ui.press({ key: 'notes:new' })
  await ui.redraw()
  await renameTo(ui, 'plan')
  await send(ui, 'abc', 'submit')
  await ui.redraw()
  await editField(ui)
  await send(ui, 'x', 'change')
  await send(ui, '', 'submit')
  await ui.redraw()
  await toCards(ui)
  expect(removes).toEqual([])
  expect(disk.get('/repo/.claude/notes/plan.txt')!.text).toBe('')
  expect(notesOnly(writes).every(w => w.path.endsWith('/plan.txt'))).toBe(true)
})

test('emptied: a file changed elsewhere is kept and its card shows', async ($, on) => {
  const toasts = toastsOf(on)
  const { removes } = recordFs(on)
  const writes = recordWrites(on)
  const ui = await notesPane($, on)
  await editField(ui)
  await clearField(ui)
  await clock.advance(1000)
  await waitFor(() => notesOnly(writes).length > 0)
  disk.set(NOTE, { text: 'theirs', mtimeMs: Date.now() + 5000 })
  await toCards(ui)
  expect(removes).toEqual([])
  expect(disk.get(NOTE)!.text).toBe('theirs')
  expect(await cardKeys(ui)).toEqual(['notes:card:20261212-140455'])
  expect(toasts).toEqual([])
})

test('emptied: a remove the engine answers with isDeleted false keeps the file and its card', async ($, on) => {
  const toasts = toastsOf(on)
  const { removes, stale } = recordFs(on)
  recordWrites(on)
  const ui = await notesPane($, on)
  await editField(ui)
  stale.add(NOTE)
  await clearField(ui)
  await ui.redraw()
  await toCards(ui)
  expect(removes.map(r => r.path)).toEqual([NOTE])
  expect(disk.has(NOTE)).toBe(true)
  expect(await cardKeys(ui)).toEqual(['notes:card:20261212-140455'])
  expect(toasts).toEqual([])
})

test('emptied: a rejected remove toasts, keeps the file and its card, and still shows the cards', async ($, on) => {
  const toasts = toastsOf(on)
  on('fs.remove', (() => ({ deny: 'EIO' })) as any)
  recordWrites(on)
  const ui = await notesPane($, on)
  await editField(ui)
  await clearField(ui)
  await ui.redraw()
  await toCards(ui)
  expect(toasts).toEqual(['Could not delete the note.'])
  expect(disk.has(NOTE)).toBe(true)
  expect(await cardKeys(ui)).toEqual(['notes:card:20261212-140455'])
})

const moveElsewhere = () => {
  const dir = '/repo/.claude/notes'
  disk.set(`${dir}/b.txt`, disk.get(`${dir}/a.txt`)!)
  disk.delete(`${dir}/a.txt`)
  tree.set(dir, tree.get(dir)!.map(x => (x.name === 'a.txt' ? { ...x, name: 'b.txt' } : x)))
}

test('follow: a rename made elsewhere moves the session, with no deleted bar', async ($, on) => {
  const toasts = toastsOf(on)
  const writes = recordWrites(on)
  const ui = await notesFiles($, on, { a: { text: 'one', mtimeMs: 1 } })
  moveElsewhere()
  await clock.advance(5000)
  await ui.redraw()
  expect(await ui.find({ key: 'notes:bar' })).toBeUndefined()
  expect(toasts).toEqual([])
  expect(textOf(await ui.find({ key: 'notes:title' }))).toBe('b')
  await editField(ui)
  await send(ui, 'two', 'change')
  await clock.advance(1000)
  await waitFor(() => writes.length > 0)
  expect(notesOnly(writes).map(w => w.path)).toEqual(['/repo/.claude/notes/b.txt'])
  expect(disk.get('/repo/.claude/notes/b.txt')?.text).toBe('two')
})

test('follow: two notes with the same text leave the deleted bar', async ($, on) => {
  const ui = await notesFiles($, on, { a: { text: 'one', mtimeMs: 2 }, c: { text: 'one', mtimeMs: 1 } })
  moveElsewhere()
  await clock.advance(5000)
  await ui.redraw()
  expect(await ui.find({ key: 'notes:bar' })).toBeDefined()
})

test('follow: an empty text is never followed', async ($, on) => {
  const ui = await notesFiles($, on, { a: { text: '', mtimeMs: 1 } })
  moveElsewhere()
  await clock.advance(5000)
  await ui.redraw()
  expect(await ui.find({ key: 'notes:bar' })).toBeDefined()
})

test('follow: typing pending when the file is renamed elsewhere still reaches the renamed file', async ($, on) => {
  const writes = recordWrites(on)
  const ui = await notesFiles($, on, { a: { text: 'one', mtimeMs: 1 } })
  await editField(ui)
  await send(ui, 'two', 'change')
  moveElsewhere()
  await clock.advance(1000)
  await clock.advance(1000)
  await waitFor(() => disk.get('/repo/.claude/notes/b.txt')?.text === 'two')
  await ui.redraw()
  expect(await ui.find({ key: 'notes:bar' })).toBeUndefined()
  expect(disk.has('/repo/.claude/notes/a.txt')).toBe(false)
  expect(notesOnly(writes).map(w => w.path)).toEqual(['/repo/.claude/notes/b.txt'])
})

test('follow: opening another card while the follow waits leaves that card alone', async ($, on) => {
  const writes = recordWrites(on)
  const ui = await notesFiles($, on, { a: { text: 'one', mtimeMs: 2 }, c: { text: 'one', mtimeMs: 1 } })
  const dir = '/repo/.claude/notes'
  disk.set(`${dir}/a2.txt`, disk.get(`${dir}/a.txt`)!)
  disk.delete(`${dir}/a.txt`)
  tree.set(dir, tree.get(dir)!.map(x => (x.name === 'a.txt' ? { ...x, name: 'a2.txt' } : x)))
  hold.reads = []
  const waiting = hold.reads
  const tick = clock.advance(5000)
  await waitFor(() => waiting.length > 0)
  hold.reads = undefined
  await toCards(ui)
  await ui.press({ key: 'notes:card:c' })
  await ui.redraw()
  await editField(ui)
  waiting.forEach(release => release())
  await tick
  await ui.redraw()
  expect(await ui.find({ key: 'notes:bar' })).toBeUndefined()
  expect(textOf(await ui.find({ key: 'notes:title' }))).toBe('c')
  await send(ui, 'typed', 'submit')
  await waitFor(() => notesOnly(writes).length > 0)
  expect(notesOnly(writes).map(w => w.path)).toEqual([`${dir}/c.txt`])
  expect(disk.get(`${dir}/a2.txt`)!.text).toBe('one')
})

const fieldKey = (ui: Ui) => keyMatching(ui, /^notes:field:\d+$/)

test('a note with text opens as text, with no field', async ($, on) => {
  const ui = await notesPane($, on)
  expect(await fieldKey(ui)).toBeUndefined()
  expect(await rowOf(ui)).toBe('one')
})

test('an empty note opens in the field, and typing keeps it there', async ($, on) => {
  const ui = await notesPane($, on, '')
  expect(await ui.find({ key: 'notes:text' })).toBeUndefined()
  await send(ui, 'a', 'change')
  await ui.redraw()
  expect(await fieldKey(ui)).toBeDefined()
})

test('Enter on empty text keeps the field', async ($, on) => {
  recordWrites(on)
  const ui = await notesPane($, on, '')
  await send(ui, '', 'submit')
  await ui.redraw()
  expect(await fieldKey(ui)).toBeDefined()
})

test('another session empties the open note: the field opens', async ($, on) => {
  const ui = await notesPane($, on)
  disk.set(NOTE, { text: '', mtimeMs: 2 })
  await clock.advance(5000)
  await until(async () => (await fieldKey(ui)) !== undefined, ui)
  expect(await fieldKey(ui)).toBeDefined()
})

test("the text rows keep the first row's spaces, inside the body less one column", async ($, on) => {
  const ui = await notesPane($, on, '  alpha beta gamma', { ...props, bodyColumns: 8 + 2 * PAD })
  expect([await rowOf(ui), await rowOf(ui, 1), await rowOf(ui, 2)]).toEqual(['  alpha', 'beta', 'gamma'])
  expect(colourOf(await ui.find({ key: 'notes:row:0' }))).toBeUndefined()
})

test('a long line is never cut with … in the text view', async ($, on) => {
  const ui = await notesPane($, on, 'x'.repeat(80), { ...props, bodyColumns: 30 })
  const rows = (await ui.findAll({})).filter(n => /^notes:row:\d+$/.test(n.key ?? '')).map(n => textOf(n).trimEnd())
  expect(rows.length).toBeGreaterThan(1)
  for (const row of rows) {
    expect(row).not.toContain('…')
    expect(row.length).toBeLessThanOrEqual(30 - 2 * PAD - 1)
  }
})

test('the text block is as tall as the room, and one row when the body is short', async ($, on) => {
  const ui = await notesPane($, on, 'one', props)
  // The tab body is one row shorter than the pane's bodyRows of 19.
  expect((await ui.find({ key: 'notes:text-rows' }))!.props.height).toBe(14)
  await ui.redraw({ ...props, scroll: { offset: 0, bodyRows: 4 } })
  expect((await ui.find({ key: 'notes:text-rows' }))!.props.height).toBe(1)
  await editField(ui)
  expect(await fieldKey(ui)).toBeDefined()
})

test('a press on the text takes the keys without a forced closeOnEscape', async ($, on) => {
  escapeSent.value = false
  const takes: any[] = []
  on('ui.open', (_: any, e: any) => (e.focus && takes.push(e), { value: {} }) as any)
  on('ui.focus', () => ({ value: {} }) as any)
  const ui = await notesPane($, on, 'one', props)
  await ui.press({ key: 'notes:text' })
  await waitFor(() => takes.length > 0)
  expect(takes[0].closeOnEscape).toBeUndefined()
})

test('a press on the text draws the field with focus', async ($, on) => {
  const ui = await notesPane($, on, 'one', props)
  await editField(ui)
  const field = (await ui.find({ key: (await fieldKey(ui))! }))!.props
  expect(field.value).toBe('one')
  expect(field.autoFocus).toBe(true)
})

test('the field knows its width inside the pane padding, so a long line wraps beside its hint', async ($, on) => {
  const ui = await notesPane($, on, 'x'.repeat(80), { ...props, bodyColumns: 60 })
  await editField(ui)
  const box = (await ui.find({ key: 'notes:edit' }))!
  expect(box.props.width).toBe(60 - 2 * PAD)
  expect(JSON.stringify(box)).toContain((await fieldKey(ui))!)
})

test("hovering the text shows no bar: a cover as tall as the text hides the Button's column in the pad", async ($, on) => {
  const ui = await notesPane($, on, 'one', props)
  const box = (await ui.find({ key: 'notes:text-box' }))!
  expect(box.props.marginLeft).toBe(-PAD)
  // Drawn after the Button, or the bar would paint over it.
  const drawn = JSON.stringify(box)
  expect(drawn.indexOf('notes:text-cover')).toBeGreaterThan(drawn.indexOf('notes:text-rows'))
  const cover = (await ui.find({ key: 'notes:text-cover' }))!
  expect(cover.props).toMatchObject({ position: 'absolute', top: 0, left: 0, width: 1 })
  expect(textOf(cover).split('\n')).toEqual(Array((await ui.find({ key: 'notes:text-rows' }))!.props.height).fill(' '))
})

const W60 = 60 - 2 * PAD
const wideOf = async (ui: Ui) => (await ui.find({ key: 'notes:edit-wide' }))!.props.width
// Moves the ring as the person does, and gives back the elements that reached the engine.
const ringMoves = (on: any) => {
  const landed: (string | undefined)[] = []
  on('ui.focus', (_: any, e: any) => (landed.push(e.element), { value: {} }) as any)
  return landed
}
const moveRing = ($: any, element?: string) => $.ui.focus({ component: 'Pane', requestId: 'margin', element, origin: { kind: 'person' } } as any)

test("the focused field is drawn wider than the pane, and its hint's room is clipped", async ($, on) => {
  ringMoves(on)
  const ui = await notesPane($, on, 'one', { ...props, bodyColumns: 60, isFocused: true })
  // A click moves the ring onto the text before it presses.
  await moveRing($, 'notes:text')
  await editField(ui)
  expect((await ui.find({ key: 'notes:edit' }))!.props).toMatchObject({ width: W60, overflow: 'hidden' })
  // The hint and its gap take 18 cells, so the text wraps at the text view's width.
  expect(await wideOf(ui)).toBe(W60 - 1 + 18)
})

test('an unfocused field draws no hint, so it keeps the width of the pane', async ($, on) => {
  const ui = await notesPane($, on, '', { ...props, bodyColumns: 60, isFocused: false })
  expect(await wideOf(ui)).toBe(W60)
})

test('the ring on another button narrows the field, and typing widens it again', async ($, on) => {
  ringMoves(on)
  recordWrites(on)
  const focused = { ...props, bodyColumns: 60, isFocused: true }
  const ui = await notesPane($, on, 'one', focused)
  await editField(ui)
  await moveRing($, 'notes:menu')
  await ui.redraw(focused)
  expect(await wideOf(ui)).toBe(W60)
  await send(ui, 'one more', 'change')
  await ui.redraw(focused)
  expect(await wideOf(ui)).toBe(W60 - 1 + 18)
})

for (const way of ['up', 'down'])
  test(`an arrow past the ${way === 'up' ? 'first' : 'last'} line keeps the ring in the field`, async ($, on) => {
    const landed = ringMoves(on)
    const ui = await notesPane($, on, 'one', { ...props, isFocused: true })
    await editField(ui)
    expect(await ui.find({ key: `notes:step-${way}` })).toBeDefined()
    landed.length = 0
    await moveRing($, `notes:step-${way}`)
    expect(landed).toEqual([])
    await ui.redraw({ ...props, isFocused: true })
    expect(await fieldKey(ui)).toBeDefined()
  })

test('a ring coming from another button through a stand-in lands in the field', async ($, on) => {
  const landed = ringMoves(on)
  const ui = await notesPane($, on, 'one', { ...props, isFocused: true })
  await editField(ui)
  await moveRing($, 'notes:menu')
  await moveRing($, 'notes:step-up')
  expect(landed.slice(-2)).toEqual(['notes:menu', await fieldKey(ui)])
})

test('a reload with the ring on another button keeps the field narrow, and Down goes back into it', async ($, on) => {
  const landed = ringMoves(on)
  const focused = { ...props, bodyColumns: 60, isFocused: true }
  const ui = await notesPane($, on, 'one', focused)
  await editField(ui)
  const before = await fieldKey(ui)
  await moveRing($, 'notes:menu')
  disk.set(NOTE, { text: 'two', mtimeMs: 2 })
  await clock.advance(5000)
  await until(async () => (await fieldKey(ui)) !== before, ui)
  await ui.redraw(focused)
  expect(await wideOf(ui)).toBe(W60)
  await moveRing($, 'notes:step-up')
  expect(landed.at(-1)).toBe(await fieldKey(ui))
})

test('a note deleted while the ring is on the menu: Down still reaches the field', async ($, on) => {
  const landed = ringMoves(on)
  const ui = await notesPane($, on, 'one', { ...props, isFocused: true })
  await moveRing($, 'notes:menu')
  disk.delete(NOTE)
  await clock.advance(5000)
  await until(async () => (await ui.find({ key: 'notes:restore' })) !== undefined, ui)
  await moveRing($, 'notes:step-up')
  expect(landed.at(-1)).toBe(await fieldKey(ui))
})

test('a deleted note lets Down reach [restore]', async ($, on) => {
  const ui = await notesPane($, on, 'one', { ...props, isFocused: true })
  disk.delete(NOTE)
  await clock.advance(5000)
  await until(async () => (await ui.find({ key: 'notes:restore' })) !== undefined, ui)
  expect(await ui.find({ key: 'notes:step-up' })).toBeDefined()
  expect(await ui.find({ key: 'notes:step-down' })).toBeUndefined()
})

test('a short note is blank-filled to the edge and the bottom, so a click anywhere opens the field', async ($, on) => {
  const ui = await notesPane($, on, 'one', { ...props, bodyColumns: 60 })
  const block = (await ui.find({ key: 'notes:text-rows' }))!
  const drawn = (await ui.findAll({})).filter(n => /^notes:(row|fill):\d+$/.test(n.key ?? '')).map(textOf)
  expect(drawn.length).toBe(block.props.height)
  for (const row of drawn) expect(row.length).toBe(W60)
})

test('an unfocused draw right after the press keeps the field', async ($, on) => {
  const ui = await notesPane($, on, 'one', props)
  await ui.press({ key: 'notes:text' })
  await ui.redraw({ ...props, isFocused: false })
  expect(await fieldKey(ui)).toBeDefined()
})

test('an unfocused draw after a focused one goes back to the text', async ($, on) => {
  const ui = await notesPane($, on, 'one', props)
  await ui.press({ key: 'notes:text' })
  await ui.redraw({ ...props, isFocused: true })
  await ui.redraw({ ...props, isFocused: false })
  expect(await fieldKey(ui)).toBeUndefined()
  expect(await rowOf(ui)).toBe('one')
})

test('Enter saves and goes back to the text', async ($, on) => {
  const writes = recordWrites(on)
  const ui = await notesPane($, on)
  await editField(ui)
  await send(ui, 'one!', 'submit')
  await waitFor(() => notesOnly(writes).length > 0)
  await ui.redraw()
  expect(await fieldKey(ui)).toBeUndefined()
  expect(await rowOf(ui)).toBe('one!')
})

test('typed text, then focus loss: the text shows it and the save lands', async ($, on) => {
  const writes = recordWrites(on)
  const ui = await notesPane($, on)
  await editField(ui)
  await send(ui, 'one typed', 'change')
  await ui.redraw({ ...props, isFocused: false })
  expect(await rowOf(ui)).toBe('one typed')
  await clock.advance(1000)
  await waitFor(() => notesOnly(writes).length > 0)
  expect(notesOnly(writes).at(-1)).toEqual({ path: NOTE, text: 'one typed' })
})

test('another session writes the open note: the text view shows the new text', async ($, on) => {
  const ui = await notesPane($, on)
  disk.set(NOTE, { text: 'two', mtimeMs: 2 })
  await clock.advance(5000)
  await until(async () => (await rowOf(ui)) === 'two', ui)
  expect(await rowOf(ui)).toBe('two')
})

test('another session writes an empty open note: the text view shows the new text', async ($, on) => {
  const ui = await notesPane($, on, '', props)
  expect(await fieldKey(ui)).toBeDefined()
  disk.set(NOTE, { text: 'two', mtimeMs: 2 })
  await clock.advance(5000)
  await until(async () => (await rowOf(ui)) === 'two', ui)
  expect(await fieldKey(ui)).toBeUndefined()
  expect(await rowOf(ui)).toBe('two')
})

test('a draft opened after a focused field keeps its field through an unfocused draw', async ($, on) => {
  const ui = await notesFiles($, on, two, props)
  await editField(ui)
  await ui.redraw({ ...props, isFocused: true })
  await ui.press({ key: 'notes:back' })
  await ui.redraw({ ...props, isFocused: false })
  await ui.press({ key: 'notes:new' })
  await ui.redraw({ ...props, isFocused: false })
  await send(ui, 'abc', 'change')
  await ui.redraw({ ...props, isFocused: false })
  expect(await fieldKey(ui)).toBeDefined()
})

test('deleted: a restore that finds the note recreated elsewhere goes back to the text view', async ($, on) => {
  recordWrites(on)
  const ui = await notesPane($, on)
  await gone(ui)
  disk.set(NOTE, { text: lines(40), mtimeMs: 3 })
  await ui.press({ key: 'notes:restore' })
  await until(async () => (await rowOf(ui)) === 'line 1', ui)
  expect(await rowOf(ui)).toBe('line 1')
  expect(await fieldKey(ui)).toBeUndefined()
})

test('deleted: restore goes back to the text view', async ($, on) => {
  recordWrites(on)
  const ui = await notesPane($, on)
  await gone(ui)
  await ui.press({ key: 'notes:restore' })
  await until(async () => (await ui.find({ key: 'notes:bar' })) === undefined, ui)
  expect(await rowOf(ui)).toBe('one')
  expect(await fieldKey(ui)).toBeUndefined()
})

test('the menu pins from the text view', async ($, on) => {
  const ui = await notesPane($, on)
  expect(await rowOf(ui)).toBe('one')
  expect(await hoverOf(ui, 'notes:menu-card')).toEqual({ scope: 'notes:menu', display: 'flex' })
  await ui.press({ key: 'notes:menu' })
  await ui.redraw()
  expect((await menuCard(ui))!.props.display).toBe('flex')
})

// 40 lines in a 14-row text block: the top row goes from 0 to 26.
const upRow = async (ui: Ui) => textOf(await ui.find({ key: 'notes:up-row' }))
const downRow = async (ui: Ui) => textOf(await ui.find({ key: 'notes:down-row' }))

test('the wheel moves the top row and clamps at both ends', async ($, on) => {
  const ui = await notesPane($, on, lines(40))
  await wheelOn($, 3)
  await ui.redraw()
  expect(await upRow(ui)).toMatch(/↑ 3 more/)
  await wheelOn($, 500)
  await ui.redraw()
  expect(await upRow(ui)).toMatch(/↑ 26 more/)
  expect((await downRow(ui)).trim()).toBe('')
  await wheelOn($, -500)
  await ui.redraw()
  expect((await upRow(ui)).trim()).toBe('')
})

test('the up and down rows page the text', async ($, on) => {
  const ui = await notesPane($, on, lines(40))
  expect(await downRow(ui)).toMatch(/↓ 26 more/)
  await ui.press({ key: 'notes:down' })
  await ui.redraw()
  expect(await upRow(ui)).toMatch(/↑ 14 more/)
  await ui.press({ key: 'notes:up' })
  await ui.redraw()
  expect((await upRow(ui)).trim()).toBe('')
})

test('the wheel over the text redraws the pane alone', async ($, on) => {
  let full = 0
  on('ui.invalidate', (() => (full++, { value: undefined })) as any)
  const ui = await notesPane($, on, lines(40))
  full = 0
  await wheelOn($, 3)
  expect(await upRow(ui)).toMatch(/↑ 3 more/)
  expect(full).toBe(0)
})

test('another modal takes the wheel', async ($, on) => {
  // With no Notes zone, the wheel falls through to the engine.
  on('ui.scroll', () => ({ value: {} }) as any)
  const ui = await notesPane($, on, lines(40))
  store.set('modal', { key: 'other', top: 0 })
  await ui.redraw()
  await wheelOn($, 3)
  await ui.redraw()
  expect((await upRow(ui)).trim()).toBe('')
})

test('the delete sheet takes the wheel, and the text stays put', async ($, on) => {
  const ui = await notesPane($, on, lines(40))
  await wheelOn($, 3)
  await openDelete(ui)
  await wheelOn($, 3)
  await ui.redraw()
  expect(await upRow(ui)).toMatch(/↑ 3 more/)
})

test('Enter goes back to the text at the same top row', async ($, on) => {
  const writes = recordWrites(on)
  const ui = await notesPane($, on, lines(40))
  await wheelOn($, 3)
  await editField(ui)
  await send(ui, lines(40), 'submit')
  await waitFor(() => notesOnly(writes).length > 0)
  await ui.redraw()
  expect(await fieldKey(ui)).toBeUndefined()
  expect(await upRow(ui)).toMatch(/↑ 3 more/)
})

test('an unfocused draw goes back to the text at the same top row', async ($, on) => {
  const ui = await notesPane($, on, lines(40), props)
  await wheelOn($, 3)
  await editField(ui)
  await ui.redraw({ ...props, isFocused: true })
  await ui.redraw({ ...props, isFocused: false })
  expect(await fieldKey(ui)).toBeUndefined()
  expect(await upRow(ui)).toMatch(/↑ 3 more/)
})

test('a shorter text clamps the top row', async ($, on) => {
  const writes = recordWrites(on)
  const ui = await notesPane($, on, lines(40))
  await wheelOn($, 500)
  await editField(ui)
  await send(ui, 'short', 'submit')
  await waitFor(() => notesOnly(writes).length > 0)
  await ui.redraw()
  expect((await upRow(ui)).trim()).toBe('')
  expect(await rowOf(ui)).toBe('short')
})

test('opening another note starts at the top', async ($, on) => {
  const ui = await notesFiles($, on, { long: { text: lines(40), mtimeMs: 3 }, second: { text: lines(40), mtimeMs: 1 } })
  await wheelOn($, 3)
  await ui.redraw()
  expect(await upRow(ui)).toMatch(/↑ 3 more/)
  await toCards(ui)
  await ui.press({ key: 'notes:card:second' })
  await ui.redraw()
  expect((await upRow(ui)).trim()).toBe('')
})

test('a narrower body re-wraps the open note', async ($, on) => {
  const ui = await notesPane($, on, '  alpha beta gamma', { ...props, bodyColumns: 60 })
  expect(await rowOf(ui)).toBe('  alpha beta gamma')
  await ui.redraw({ ...props, bodyColumns: 8 + 2 * PAD })
  expect(await rowOf(ui)).toBe('  alpha')
})

const notesLists = () => lists.filter(p => p === '/repo/.claude/notes').length

test('tool call: the card list is not re-read while another tab shows', async ($, on) => {
  hostOk(on)
  await notesPane($, on, null)
  store.set('tab', 'Git')
  const before = notesLists()
  await $.tool.call({ tool: 'Bash' } as any)
  expect(notesLists()).toBe(before)
})

test('tool call: the card list is not re-read with the pane closed', async ($, on) => {
  hostOk(on)
  await notesPane($, on, null, undefined, '/repo', { unplaced: true })
  const before = notesLists()
  await $.tool.call({ tool: 'Bash' } as any)
  expect(notesLists()).toBe(before)
})

test('tool call: the card list is re-read while Notes shows', async ($, on) => {
  hostOk(on)
  await notesPane($, on, null)
  const before = notesLists()
  await $.tool.call({ tool: 'Bash' } as any)
  expect(notesLists()).toBe(before + 1)
})

test('picking Notes again re-reads the card list', async ($, on) => {
  hostOk(on)
  const ui = await notesPane($, on, null)
  store.set('tab', 'Git')
  await ui.redraw()
  const before = notesLists()
  await ui.press({ key: 'Notes' })
  expect(notesLists()).toBeGreaterThan(before)
})

test('session end: typing in the last second is saved', async ($, on) => {
  hostOk(on)
  on('session.end', (_, e) => ({ sessionId: e.sessionId }) as any)
  const writes = recordWrites(on)
  const ui = await notesPane($, on)
  await editField(ui)
  await send(ui, 'one a', 'change')
  await $.session.end({ reason: 'other', sessionId: 's1' } as any)
  expect(notesOnly(writes)).toEqual([{ path: NOTE, text: 'one a' }])
})

test('reopening the pane on Notes shows a note written while it was closed', async ($, on) => {
  hostOk(on)
  on('ui.open', () => ({ value: { isPlaced: true } }) as any)
  const ui = await notesPane($, on, null, undefined, '/repo', { unplaced: true })
  const name = '20261212-150000.txt'
  tree.set('/repo/.claude/notes', [{ name, kind: 'file' } as never])
  disk.set(`/repo/.claude/notes/${name}`, { text: 'fresh note', mtimeMs: 5 })
  await $.command.run({ command: 'margin', args: '', origin: { kind: 'composer' } } as any)
  await ui.redraw()
  expect(textOf(await ui.drawn())).toContain('fresh note')
})

test('a field cleared in one input (ctrl+c) is not saved and shows the text again', async ($, on) => {
  hostOk(on)
  const writes = recordWrites(on)
  const toasts = toastsOf(on)
  const ui = await notesPane($, on, 'plan for friday')
  await editField(ui)
  await send(ui, '', 'change')
  await clock.advance(1000)
  await ui.redraw()
  expect(notesOnly(writes)).toHaveLength(0)
  expect((await ui.find({ key: (await keyMatching(ui, /^notes:field:\d+$/))! }))!.props.value).toBe('plan for friday')
  expect(toasts).toEqual(['ctrl+c clears the field; the note is unchanged.'])
})

test('a field cleared in one input (ctrl+c) is not saved by Enter either', async ($, on) => {
  hostOk(on)
  const writes = recordWrites(on)
  const ui = await notesPane($, on, 'plan for friday')
  await editField(ui)
  await send(ui, '', 'submit')
  await clock.advance(1000)
  expect(notesOnly(writes)).toHaveLength(0)
})

test('backspacing the last character still saves the empty note', async ($, on) => {
  hostOk(on)
  const writes = recordWrites(on)
  const ui = await notesPane($, on, 'a')
  await editField(ui)
  await send(ui, '', 'change')
  await clock.advance(1000)
  await waitFor(() => notesOnly(writes).length > 0)
  expect(notesOnly(writes)).toEqual([{ path: NOTE, text: '' }])
})

for (const [label, text] of [['an emoji', '😀'], ['a family emoji', '👨‍👩‍👧']] as const)
  test(`backspacing ${label} still saves the empty note`, async ($, on) => {
    hostOk(on)
    const writes = recordWrites(on)
    const ui = await notesPane($, on, text)
    await editField(ui)
    await send(ui, '', 'change')
    await clock.advance(1000)
    await waitFor(() => notesOnly(writes).length > 0)
    expect(notesOnly(writes)).toEqual([{ path: NOTE, text: '' }])
  })
