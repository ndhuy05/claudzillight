import { expect, mock, test } from 'claude-code/testing'
import type { TestBody } from 'claude-code/testing'

import { DESCRIBE, EXPERIMENTAL } from './settings-fixtures'
import { bodyProps, draw, markStale, onKey } from '../hooks/settings'
import { BAR_ROWS } from '../hooks/register'
import Body from '../hooks/settings-body'
import { rowsFrom } from '../hooks/settings-model'

const ok = (stdout = '', exitCode = 0) => ({ value: { exitCode, stdout, stderr: '' } }) as any

function host(on: Parameters<TestBody>[1], env: Record<string, string> = { CLAUDE_CONFIG_DIR: '/cfg' }, placed: boolean | (() => boolean) = true, links: Record<string, unknown> = {}) {
  const files: Record<string, string> = {}
  on('env.get', (_, e: any) => ({ value: env[e.name] }) as any)
  on('session.id', () => ({ value: 'chat-1' }))
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('command.register', (_, e) => ({ value: { command: e.name } }))
  on('ui.panes', () => ({ value: (typeof placed === 'function' ? placed() : placed) ? [{ id: 'margin', isPlaced: true }] : [] }) as any)
  on('process.run', (_, e: any) => {
    const [a0, a1] = e.argv as string[]
    if (a0 === 'node') return ok(a1?.endsWith('rules-guard.mjs') ? JSON.stringify(DESCRIBE) : JSON.stringify(EXPERIMENTAL))
    if (a0 === 'mv') { files[e.argv[3]] = files[e.argv[2]] as string; delete files[e.argv[2]] }
    return ok('', a0 === 'git' || a0 === 'realpath' || a0 === 'readlink' ? 1 : 0)
  })
  on('fs.read', (_, e: any) => { if (e.path in files) return { value: files[e.path] } as any; throw new Error('ENOENT') })
  on('fs.exists', (_, e: any) => ({ value: e.path in files }) as any)
  on('fs.write', (_, e: any) => { files[e.path] = e.content ?? e.text; return { value: undefined } as any })
  on('fs.stat', (_, e: any) => { if (e.path in links) return { value: links[e.path] } as any; throw new Error('ENOENT') })
  mock.clock(on, { now: 0 })
  return files
}
const props = { title: 'Panel', isFocused: false, placement: 'dock', bodyColumns: 96, scroll: { offset: 0, bodyRows: 41 }, view: {} } as any
const mountPane = ($: Parameters<TestBody>[0], p = props) => $.ui.mount({ plugin: 'margin', surface: 'terminal', component: 'Pane', props: p, requestId: 'margin' })
// Settings has no bar tab: a person reaches it with /claudzilla-settings (or its icon pane).
const toSettings = async ($: Parameters<TestBody>[0], ui: { redraw: () => Promise<unknown> }) => {
  await $.command.run({ command: 'claudzilla-settings' })
  await ui.redraw()
}
// The pane on its Settings tab.
const mount = async ($: Parameters<TestBody>[0], p = props) => {
  const ui = await mountPane($, p)
  await toSettings($, ui)
  return ui
}

test('/claudzilla-settings selects the Settings tab: the settings show and the pane takes the keys', async ($, on) => {
  host(on)
  const opened: any[] = []
  on('ui.open', (_, e: any) => (opened.push([e.id, e.focus, e.closeOnEscape]), { value: { isPlaced: true } }) as any)
  await $.session.start({ cwd: '/proj', surface: 'terminal', isInteractive: true })
  const ui = await mountPane($)
  expect(await ui.find({ key: 'settings-body' })).toBeUndefined()
  await toSettings($, ui)
  expect(await ui.find({ key: 'settings-body' })).toBeDefined()
  expect(await ui.find({ in: 'settings-body', type: 'Text', text: /hud.layout|layout/ })).toBeDefined()
  expect(opened.at(-1)).toEqual(['margin', true, undefined])
})
test('picking Settings on an open pane moves the focus ring onto it', async ($, on) => {
  host(on)
  const focused: unknown[] = []
  on('ui.focus', { plugin: '*' }, (_, e: any) => (focused.push([e.requestId, e.element]), {}) as any)
  on('ui.open', () => ({ value: { isPlaced: true } }) as any)
  await mount($)
  expect(focused).toEqual([['margin', 'Settings']])
})
// A docked pane's ring rests on a tab Button: its keys reach the list through the Pane's ui.key hook. The test engine
// cannot raise `ui.key` for a Pane, so the hook's mapping and the body's use of the keys it sends are tested apart.
const fakeHook = { ui: { invalidate: () => undefined } } as any
test('the pane takes the keys the list uses and leaves the rest', () => {
  for (const key of ['up', 'down', 'left', 'right', 'return', 'space', ' ']) expect(onKey(fakeHook, { key })).toBe(true)
  for (const e of [{ key: 'tab' }, { key: 'escape' }, { key: 'a' }, { key: 'down', ctrl: true as const }, { key: 's', meta: true as const }]) expect(onKey(fakeHook, e)).toBe(false)
})
test('the body applies the keys sent in its props once: down, up and left save a change, and a later draw does not repeat them', async () => {
  const rows = rowsFrom(DESCRIBE as any, EXPERIMENTAL as any, '')
  const posts: any[] = []
  const el = () => null
  const surface: any = { elements: { Box: el, Text: el, Link: el }, columns: 100, rows: 40, state: undefined, setState(s: any) { surface.state = s }, onKey() {}, onPointer() {}, post: (d: any) => posts.push(d) }
  const base = { rows, views: {}, palette: { label: '', faint: '', muted: '', lit: '', card: '', fix: '' }, version: '', split: 9, saved: null, refused: null, ack: 0, wheel: { seq: 0, by: 0 } }
  Body({ ...base, keys: { seq: 0, list: [] } } as any, surface)
  const keys = { seq: 3, list: [{ seq: 1, input: 'down' }, { seq: 2, input: 'up' }, { seq: 3, input: 'left' }] }
  Body({ ...base, keys } as any, surface)
  expect(surface.state.sel).toBe(rows[0]!.path)
  expect(surface.state.keySeq).toBe(3)
  expect(posts).toEqual([{ edits: [{ seq: 1, path: 'hud.layout', value: 'full' }] }])
  Body({ ...base, keys } as any, surface)
  expect(posts).toHaveLength(1)
})
test('a key counter that restarts below the one seen is a reset, not old keys', () => {
  const rows = rowsFrom(DESCRIBE as any, EXPERIMENTAL as any, '')
  const posts: any[] = []
  const el = () => null
  const surface: any = { elements: { Box: el, Text: el, Link: el }, columns: 100, rows: 40, state: undefined, setState(s: any) { surface.state = s }, onKey() {}, onPointer() {}, post: (d: any) => posts.push(d) }
  const base = { rows, views: {}, palette: { label: '', faint: '', muted: '', lit: '', card: '', fix: '' }, version: '', split: 9, saved: null, refused: null, ack: 0, wheel: { seq: 0, by: 0 } }
  Body({ ...base, keys: { seq: 5, list: [] } } as any, surface)
  Body({ ...base, keys: { seq: 1, list: [{ seq: 1, input: 'left' }] } } as any, surface)
  expect(surface.state.keySeq).toBe(1)
  expect(posts).toEqual([{ edits: [{ seq: 1, path: 'hud.layout', value: 'full' }] }])
})
test('a press on another tab leaves Settings and gives the keys back', async ($, on) => {
  host(on)
  const opened: any[] = []
  on('ui.open', (_, e: any) => (opened.push([e.focus, e.closeOnEscape]), { value: { isPlaced: true } }) as any)
  const ui = await mount($)
  await ui.press({ key: 'History' })
  expect(await ui.find({ key: 'settings-body' })).toBeUndefined()
  expect(opened.at(-1)).toEqual([undefined, undefined])
})
test('/claudzilla-settings opens the pane on the Settings tab, and closes it when that tab shows', async ($, on) => {
  let placed = false
  host(on, { CLAUDE_CONFIG_DIR: '/cfg' }, () => placed)
  const closed: unknown[] = []
  on('ui.close', (_, e: any) => (closed.push(e.id), { value: undefined }) as any)
  const opened: any[] = []
  on('ui.open', (_, e: any) => (opened.push([e.id, e.focus]), { value: { isPlaced: true } }) as any)
  await $.session.start({ cwd: '/proj', surface: 'terminal', isInteractive: true })
  opened.length = 0
  await $.command.run({ command: 'claudzilla-settings' })
  expect(opened.at(-1)).toEqual(['margin', true])
  placed = true
  await $.command.run({ command: 'claudzilla-settings' })
  expect(closed).toEqual(['margin', 'margin-memory', 'margin-usage', 'margin-settings'])
})
test('/margin reopens on a saved Settings tab without taking the keys or closing on Escape', async ($, on) => {
  host(on, {}, () => false)
  const opened: any[] = []
  on('ui.open', (_, e: any) => (e.id === 'margin' && opened.push([e.focus, e.closeOnEscape]), { value: { isPlaced: true } }) as any)
  await $.session.start({ cwd: '/proj', surface: 'terminal', isInteractive: true })
  const ui = await mountPane($)
  await toSettings($, ui)
  opened.length = 0
  await $.command.run({ command: 'margin' })
  expect(opened).toEqual([[undefined, undefined]])
})
test('a press re-reads a file changed since the last open', async ($, on) => {
  const files = host(on)
  on('ui.open', () => ({ value: { isPlaced: true } }) as any)
  await $.session.start({ cwd: '/proj', surface: 'terminal', isInteractive: true })
  const ui = await mount($)
  const layout = async () => ((await ui.find({ key: 'settings-body' }))?.props as any).props.views['hud.layout'].value
  expect(await layout()).toBe('compact')
  files['/cfg/claudzilla.json'] = JSON.stringify({ hud: { layout: 'full' } })
  await ui.press({ key: 'History' })
  await toSettings($, ui)
  expect(await layout()).toBe('full')
})
test('edits posted in one frame are both saved, in order', async ($, on) => {
  const files = host(on)
  await $.session.start({ cwd: '/proj', surface: 'terminal', isInteractive: true })
  const ui = await mount($)
  await ui.post({ edits: [{ seq: 1, path: 'folio.hideEditDiff', value: false }, { seq: 2, path: 'rulesGuard.subjectMax', value: 40 }] })
  expect(JSON.parse(files['/cfg/claudzilla.json'] as string)).toEqual({ folio: { hideEditDiff: false }, rulesGuard: { subjectMax: 40 } })
  await ui.post({ edits: [{ seq: 2, path: 'rulesGuard.subjectMax', value: 60 }] })
  expect(JSON.parse(files['/cfg/claudzilla.json'] as string).rulesGuard.subjectMax).toBe(40)
})
test('a symlinked claudzilla.json takes the edit, and the link stays', async ($, on) => {
  const files = host(on, { CLAUDE_CONFIG_DIR: '/cfg' }, true, { '/cfg/claudzilla.json': { isLink: true, realPath: '/dotfiles/claudzilla.json' } })
  await $.session.start({ cwd: '/proj', surface: 'terminal', isInteractive: true })
  const ui = await mount($)
  await ui.post({ edits: [{ seq: 1, path: 'folio.hideEditDiff', value: false }] })
  expect(JSON.parse(files['/dotfiles/claudzilla.json'] as string)).toEqual({ folio: { hideEditDiff: false } })
  expect(files['/cfg/claudzilla.json']).toBeUndefined()
})
test('a key in the Client reaches the file', async ($, on) => {
  const files = host(on)
  await $.session.start({ cwd: '/proj', surface: 'terminal', isInteractive: true })
  const ui = await mount($)
  await ui.key({ key: 'left' })
  expect(JSON.parse(files['/cfg/claudzilla.json'] as string)).toEqual({ hud: { layout: 'full' } })
})
test('a refused edit is acknowledged, and a later good edit clears its notice', async ($, on) => {
  const files = host(on)
  await $.session.start({ cwd: '/proj', surface: 'terminal', isInteractive: true })
  const ui = await mount($)
  await ui.resize({ columns: 100, rows: 40, in: 'settings-body' })
  await ui.post({ edits: [{ seq: 1, path: 'hud.layout', value: 'bogus' }] })
  expect(await ui.find({ in: 'settings-body', type: 'Text', text: /hud.layout cannot be set to/ })).toBeDefined()
  expect(files['/cfg/claudzilla.json']).toBeUndefined()
  await ui.post({ edits: [{ seq: 1, path: 'hud.layout', value: 'bogus' }, { seq: 2, path: 'folio.hideEditDiff', value: false }] })
  expect(await ui.find({ in: 'settings-body', type: 'Text', text: /cannot be set to/ })).toBeUndefined()
  expect(await ui.find({ in: 'settings-body', type: 'Text', text: /saved to \/cfg\/claudzilla.json/ })).toBeDefined()
})
test('alt+s in the pane closes it after saving the unacked edits', async ($, on) => {
  const files = host(on)
  const closed: unknown[] = []
  on('ui.close', (_, e: any) => (closed.push(e.id), { value: undefined }) as any)
  await $.session.start({ cwd: '/proj', surface: 'terminal', isInteractive: true })
  const ui = await mount($)
  await ui.key({ key: 'left' })
  await ui.key({ key: 's', meta: true })
  expect(closed).toEqual(['margin', 'margin-memory', 'margin-usage', 'margin-settings'])
  expect(JSON.parse(files['/cfg/claudzilla.json'] as string)).toEqual({ hud: { layout: 'full' } })
})
test('a title card shows only while the pointer is on the title name, as the last root child', async ($, on) => {
  host(on)
  await $.session.start({ cwd: '/proj', surface: 'terminal', isInteractive: true })
  const ui = await mount($)
  await ui.resize({ columns: 100, rows: 40, in: 'settings-body' })
  const root = async () => (await ui.find({ in: 'settings-body', type: 'Box' })) as unknown as { props: Record<string, unknown>; children: { props?: Record<string, unknown> }[] }
  const card = async () => (await root()).children.at(-1)?.props?.position === 'absolute'
  const left = Number((await root()).props.marginLeft ?? 0)
  const y = (await root()).children.findIndex(c => c.props?.key === 't:FOLIO')
  expect(await card()).toBe(false)
  await ui.pointer({ type: 'move', x: left + 1, y, in: 'settings-body' })
  expect(await card()).toBe(true)
  await ui.pointer({ type: 'move', x: left + 1, y: y + 1, in: 'settings-body' })
  expect(await card()).toBe(false)
  await ui.pointer({ type: 'move', x: left + 'FOLIO'.length + 2, y, in: 'settings-body' })
  expect(await card()).toBe(false)
})
test('a phrase list too long for its row draws its +N more', async ($, on) => {
  host(on)
  await $.session.start({ cwd: '/proj', surface: 'terminal', isInteractive: true })
  const ui = await mount($)
  await ui.resize({ columns: 65, rows: 40, in: 'settings-body' })
  for (let i = 0; i < 80 && !/^\s*debugedit file/.test((await ui.find({ in: 'settings-body', type: 'Box', key: 'd:name' }))?.text ?? ''); i++) await ui.key({ key: 'down' })
  expect(await ui.find({ in: 'settings-body', type: 'Text', text: /\+\d+ more$/ })).toBeDefined()
})

type Drawn = { key?: string; props: Record<string, any>; children?: unknown[] }
const textOf = (el: unknown): string => (typeof el === 'string' ? el : ((el as Drawn).children ?? []).map(textOf).join(''))
// Root children run header, rule, then one per list entry, so a child's index is its row.
async function listRows(ui: Awaited<ReturnType<typeof mount>>) {
  const root = (await ui.find({ in: 'settings-body', type: 'Box' })) as unknown as Drawn
  const kids = (root.children ?? []) as Drawn[]
  const rows = kids.map((c, y) => ({ y, key: String(c.props?.key ?? ''), el: c })).filter(r => r.key.startsWith('r:'))
  return { left: Number(root.props.marginLeft ?? 0), rows, lit: rows.filter(r => r.el.props.backgroundColor !== undefined).map(r => r.key) }
}
test('only one row is lit: the pointer row on a move, the selected row after a key', async ($, on) => {
  host(on)
  await $.session.start({ cwd: '/proj', surface: 'terminal', isInteractive: true })
  const ui = await mount($)
  await ui.resize({ columns: 100, rows: 40, in: 'settings-body' })
  const before = await listRows(ui)
  const far = before.rows.at(-1)!
  expect(before.lit).toEqual(['r:hud.layout'])
  await ui.pointer({ type: 'move', x: before.left + 1, y: far.y, in: 'settings-body' })
  expect((await listRows(ui)).lit).toEqual([far.key])
  await ui.key({ key: 'down' })
  const after = await listRows(ui)
  expect(after.lit).toHaveLength(1)
  expect(after.lit[0]).not.toBe(far.key)
  await ui.pointer({ type: 'leave', x: 0, y: 0, in: 'settings-body' })
  expect((await listRows(ui)).lit).toEqual(after.lit)
})
test('a row name takes the terminal colour, not the theme text colour', async ($, on) => {
  host(on)
  await $.session.start({ cwd: '/proj', surface: 'terminal', isInteractive: true })
  const ui = await mount($)
  await ui.resize({ columns: 100, rows: 40, in: 'settings-body' })
  const names = (await listRows(ui)).rows.find(r => r.key === 'r:hud.layout')!
  // A Text with no style is drawn as its bare string.
  const name = ((names.el.children ?? []) as Drawn[]).find(k => textOf(k) === 'layout')!
  expect(name.props?.color).toBeUndefined()
})
test('the pointer on a choice lights it claude and bold', async ($, on) => {
  host(on)
  await $.session.start({ cwd: '/proj', surface: 'terminal', isInteractive: true })
  const ui = await mount($)
  await ui.resize({ columns: 100, rows: 40, in: 'settings-body' })
  const { left, rows } = await listRows(ui)
  const names = rows.find(r => r.key === 'r:hud.layout')!
  const kids = (names.el.children ?? []) as Drawn[]
  const at = kids.findIndex(k => textOf(k) === 'full')
  const x = left + kids.slice(0, at).reduce((n, k) => n + textOf(k).length, 0)
  await ui.pointer({ type: 'move', x, y: names.y, in: 'settings-body' })
  const off = (((await listRows(ui)).rows.find(r => r.key === 'r:hud.layout')!.el.children ?? []) as Drawn[])[at]!
  expect([off.props.color, off.props.bold]).toEqual(['claude', true])
})
test('the lit row stays after the pointer leaves, and the next key starts from it', async ($, on) => {
  host(on)
  await $.session.start({ cwd: '/proj', surface: 'terminal', isInteractive: true })
  const ui = await mount($)
  await ui.resize({ columns: 100, rows: 40, in: 'settings-body' })
  const { left, rows } = await listRows(ui)
  const [mid, next] = [rows[3]!, rows[4]!]
  await ui.pointer({ type: 'move', x: left + 1, y: mid.y, in: 'settings-body' })
  await ui.pointer({ type: 'leave', x: 0, y: 0, in: 'settings-body' })
  expect((await listRows(ui)).lit).toEqual([mid.key])
  await ui.key({ key: 'down' })
  expect((await listRows(ui)).lit).toEqual([next.key])
})
test('a hovered row looks plain until the pointer is on its value, which then looks selected and steps on a click', async ($, on) => {
  host(on)
  await $.session.start({ cwd: '/proj', surface: 'terminal', isInteractive: true })
  const ui = await mount($)
  await ui.resize({ columns: 100, rows: 40, in: 'settings-body' })
  let seen = await listRows(ui)
  for (let i = 0; i < 80 && !seen.rows.some(r => r.key === 'r:rulesGuard.subjectMax'); i++) { await ui.key({ key: 'down' }); seen = await listRows(ui) }
  const { left, rows, lit: [arrow] } = seen
  const usage = rows.find(r => r.key === 'r:rulesGuard.subjectMax')!
  const kids = (key: string) => listRows(ui).then(l => (l.rows.find(r => r.key === key)!.el.children ?? []) as Drawn[])
  await ui.pointer({ type: 'move', x: left + 1, y: usage.y, in: 'settings-body' })
  expect((await kids(usage.key)).map(k => textOf(k).trim())).toContain('50')
  expect((await kids(usage.key)).some(k => k.props?.color === 'claude')).toBe(false)
  expect((await kids(arrow!)).some(k => k.props?.color === 'claude')).toBe(false)
  const at = (await kids(usage.key)).findIndex(k => textOf(k).trim() === '50')
  const x = left + (await kids(usage.key)).slice(0, at).reduce((n, k) => n + textOf(k).length, 0)
  await ui.pointer({ type: 'move', x, y: usage.y, in: 'settings-body' })
  expect((await kids(usage.key)).find(k => textOf(k) === '‹ 50 ›')?.props.color).toBe('claude')
  await ui.pointer({ type: 'down', x, y: usage.y, button: 'left', in: 'settings-body' })
  expect((await kids(usage.key)).map(textOf)).toContain('‹ 51 ›')
})
test('the footer sits on the last row: the root fills the pane and a spacer takes what the detail leaves', async ($, on) => {
  host(on)
  await $.session.start({ cwd: '/proj', surface: 'terminal', isInteractive: true })
  const ui = await mount($)
  await ui.resize({ columns: 100, rows: 40, in: 'settings-body' })
  const root = (await ui.find({ in: 'settings-body', type: 'Box' })) as unknown as Drawn
  const kids = (root.children ?? []) as Drawn[]
  expect(root.props.height).toBe(40)
  expect(kids.at(-2)?.props.flexGrow).toBe(1)
})
test('the wheel scrolls the list and leaves the selection where it is', async ($, on) => {
  host(on)
  await $.session.start({ cwd: '/proj', surface: 'terminal', isInteractive: true })
  const ui = await mount($)
  await ui.resize({ columns: 100, rows: 40, in: 'settings-body' })
  const name = async () => (await ui.find({ in: 'settings-body', type: 'Box', key: 'd:name' }))?.text
  const before = await listRows(ui)
  const picked = await name()
  const probe = before.rows.find(r => r.y >= 6)!
  // Over the footer, not a list row, so nothing lights.
  await $.ui.scroll({ component: 'Pane', requestId: 'margin', offset: 0, by: 3, bodyRows: 40, contentRows: 40, origin: { kind: 'person' }, pointer: { column: 0, row: 41 } } as any)
  await ui.redraw()
  expect((await listRows(ui)).rows.find(r => r.key === probe.key)?.y).toBe(probe.y - 3)
  expect(await name()).toBe(picked)
})
test('a click with no move before it lights and selects the clicked row', async ($, on) => {
  host(on)
  await $.session.start({ cwd: '/proj', surface: 'terminal', isInteractive: true })
  const ui = await mount($)
  await ui.resize({ columns: 100, rows: 40, in: 'settings-body' })
  const { left, rows } = await listRows(ui)
  const [a, b] = [rows[2]!, rows[5]!]
  await ui.pointer({ type: 'move', x: left + 1, y: a.y, in: 'settings-body' })
  await ui.pointer({ type: 'down', x: left + 1, y: b.y, button: 'left', in: 'settings-body' })
  expect((await listRows(ui)).lit).toEqual([b.key])
  expect((await ui.find({ in: 'settings-body', type: 'Box', key: 'd:name' }))?.text).toContain(b.key.slice(b.key.lastIndexOf('.') + 1))
})
test('the rule above the detail is plain, with no drag handle', async ($, on) => {
  host(on)
  await $.session.start({ cwd: '/proj', surface: 'terminal', isInteractive: true })
  const ui = await mount($)
  await ui.resize({ columns: 100, rows: 40, in: 'settings-body' })
  expect(await ui.find({ in: 'settings-body', type: 'Text', text: /⇕/ })).toBeUndefined()
})
test('on a short pane the detail is cut to fit, ending in …', async ($, on) => {
  host(on)
  await $.session.start({ cwd: '/proj', surface: 'terminal', isInteractive: true })
  const ui = await mountPane($, { ...props, scroll: { offset: 0, bodyRows: 13 } })
  // The command picks the tab.
  await $.command.run({ command: 'claudzilla-settings' })
  await ui.resize({ columns: 100, rows: 10, in: 'settings-body' })
  const kids = ((await ui.find({ in: 'settings-body', type: 'Box' })) as unknown as Drawn).children as Drawn[]
  const list = kids.filter(k => /^(r:|t:|u|p)/.test(String(k.props?.key ?? ''))).length
  const detail = kids.slice(2 + list + 1, kids.findIndex(k => k.props?.flexGrow === 1))
  expect(2 + list + 1 + detail.length + 1).toBeLessThanOrEqual(10)
  expect(textOf(detail.at(-1)).trim()).toBe('…')
})
// The detail rows: what the root draws between the rule under the list and the spacer.
async function detailOf(ui: Awaited<ReturnType<typeof mount>>) {
  const kids = ((await ui.find({ in: 'settings-body', type: 'Box' })) as unknown as Drawn).children as Drawn[]
  const list = kids.filter(k => /^(r:|t:|u|p)/.test(String(k.props?.key ?? ''))).length
  return { list, rows: kids.slice(2 + list + 1, kids.findIndex(k => k.props?.flexGrow === 1)).map(textOf) }
}
test('the detail starts flush with the section titles, with a blank row after the name and after the description', async ($, on) => {
  host(on)
  await $.session.start({ cwd: '/proj', surface: 'terminal', isInteractive: true })
  const ui = await mount($)
  await ui.resize({ columns: 100, rows: 40, in: 'settings-body' })
  const { rows } = await detailOf(ui)
  expect(rows[0]!.startsWith('layout')).toBe(true)
  expect(rows[1]).toBe('')
  const info = rows.findIndex(t => t.startsWith('default'))
  expect(rows[info - 1]).toBe('')
  expect(rows[2]).not.toBe('')
})
test('on a full pane no row cuts its detail, even where descriptions wrap to 3 lines', async ($, on) => {
  host(on)
  await $.session.start({ cwd: '/proj', surface: 'terminal', isInteractive: true })
  const ui = await mount($)
  await ui.resize({ columns: 40, rows: 40, in: 'settings-body' })
  for (let i = 0; i < 60; i++) {
    const { list, rows } = await detailOf(ui)
    expect(rows.at(-1)?.trim()).not.toBe('…')
    expect(2 + list + 1 + rows.length + 1).toBeLessThanOrEqual(40)
    await ui.key({ key: 'down' })
  }
})
test('rows out of view show as ↑ N more in the header rule and ↓ N more in the detail rule', async ($, on) => {
  host(on)
  await $.session.start({ cwd: '/proj', surface: 'terminal', isInteractive: true })
  const ui = await mount($)
  await ui.resize({ columns: 100, rows: 40, in: 'settings-body' })
  const total = ((await ui.find({ key: 'settings-body' }))?.props as any).props.rows.length as number
  const kids = async () => ((await ui.find({ in: 'settings-body', type: 'Box' })) as unknown as Drawn).children as Drawn[]
  const count = (t: string) => Number(/(\d+) more/.exec(t)?.[1] ?? 0)
  // As margin's ruled cue: the rule runs the pane's width, the arrow bold in the border colour.
  const arrow = (row: Drawn) => ((row.children ?? []) as Drawn[]).find(c => /^[↑↓]$/.test(textOf(c)))?.props
  const { list } = await detailOf(ui)
  let k = await kids()
  const [head, foot] = [() => k[1]!, () => k[2 + list]!]
  expect(textOf(head())).toMatch(/^─+$/)
  expect(textOf(foot())).toMatch(/^─+ ↓ \d+ more ─+$/)
  expect(textOf(foot())).toHaveLength(98)
  expect([arrow(foot())?.bold, arrow(foot())?.color]).toEqual([true, 'promptBorder'])
  expect(count(textOf(foot())) + (await listRows(ui)).rows.length).toBe(total)
  expect(textOf(k.at(-1)!)).not.toMatch(/more/)
  await $.ui.scroll({ component: 'Pane', requestId: 'margin', offset: 0, by: 6, bodyRows: 40, contentRows: 40, origin: { kind: 'person' }, pointer: { column: 0, row: 8 } } as any)
  await ui.redraw()
  k = await kids()
  expect(textOf(head())).toMatch(/^─+ ↑ \d+ more ─+$/)
  expect(textOf(head())).toHaveLength(98)
  expect([arrow(head())?.bold, arrow(head())?.color]).toEqual([true, 'promptBorder'])
  expect(count(textOf(head())) + (await listRows(ui)).rows.length + count(textOf(foot()))).toBe(total)
})
test('a key keeps the selected row in view', async ($, on) => {
  host(on)
  await $.session.start({ cwd: '/proj', surface: 'terminal', isInteractive: true })
  const ui = await mount($)
  await ui.resize({ columns: 100, rows: 40, in: 'settings-body' })
  for (const key of [...Array(45).fill('down'), ...Array(45).fill('up')]) {
    await ui.key({ key })
    expect((await listRows(ui)).lit).toHaveLength(1)
  }
})
test('the detail follows the lit row: the pointer row on a move, the selected row after a key', async ($, on) => {
  host(on)
  await $.session.start({ cwd: '/proj', surface: 'terminal', isInteractive: true })
  const ui = await mount($)
  await ui.resize({ columns: 100, rows: 40, in: 'settings-body' })
  const name = async () => (await ui.find({ in: 'settings-body', type: 'Box', key: 'd:name' }))?.text ?? ''
  const nameOf = (key: string) => key.slice(key.lastIndexOf('.') + 1)
  const { left, rows } = await listRows(ui)
  const far = rows.at(-1)!
  await ui.pointer({ type: 'move', x: left + 1, y: far.y, in: 'settings-body' })
  expect(await name()).toContain(nameOf(far.key))
  await ui.pointer({ type: 'leave', x: 0, y: 0, in: 'settings-body' })
  expect(await name()).toContain(nameOf(far.key))
  await ui.key({ key: 'down' })
  expect(await name()).toContain(nameOf((await listRows(ui)).lit[0]!))
})
test('a wheel tick lights the row it brings under a still pointer, and the detail follows', async ($, on) => {
  host(on)
  await $.session.start({ cwd: '/proj', surface: 'terminal', isInteractive: true })
  const ui = await mount($)
  await ui.resize({ columns: 100, rows: 40, in: 'settings-body' })
  const { left, rows } = await listRows(ui)
  const probe = rows.find(r => r.y >= 9)!
  await $.ui.scroll({ component: 'Pane', requestId: 'margin', offset: 0, by: 3, bodyRows: 40, contentRows: 40, origin: { kind: 'person' }, pointer: { column: left + 1 + 1, row: probe.y - 3 + BAR_ROWS } } as any)
  await ui.redraw()
  expect((await listRows(ui)).lit).toEqual([probe.key])
  expect((await ui.find({ in: 'settings-body', type: 'Box', key: 'd:name' }))?.text).toContain(probe.key.slice(probe.key.lastIndexOf('.') + 1))
})
test('the footer spreads its key hints across the pane', async ($, on) => {
  host(on)
  await $.session.start({ cwd: '/proj', surface: 'terminal', isInteractive: true })
  const ui = await mount($)
  await ui.resize({ columns: 100, rows: 40, in: 'settings-body' })
  const kids = ((await ui.find({ in: 'settings-body', type: 'Box' })) as unknown as Drawn).children as Drawn[]
  const foot = kids[kids.findIndex(k => k.props?.flexGrow === 1) + 1]!
  expect(foot.props.justifyContent).toBe('space-between')
  expect(((foot.children ?? []) as Drawn[]).map(textOf)).toEqual(['↑↓ move', '←→ change', '⏎ toggle', 'esc close'])
})
test('a /clear clears the next-session notice for an experiment, not for a plugin setting', async ($, on) => {
  host(on)
  on('session.end', (_, e: any) => ({ sessionId: e.sessionId }))
  await $.session.start({ cwd: '/proj', surface: 'terminal', isInteractive: true })
  const ui = await mount($)
  await ui.resize({ columns: 100, rows: 40, in: 'settings-body' })
  const notice = () => ui.find({ in: 'settings-body', type: 'Text', text: /applies next session/ })
  await ui.post({ edits: [{ seq: 1, path: 'experimental.steward', value: false }] })
  expect(await notice()).toBeDefined()
  await $.session.end({ reason: 'clear', sessionId: 's1', resume: { id: 's1' } })
  await ui.redraw()
  expect(await notice()).toBeUndefined()
  await ui.post({ edits: [{ seq: 2, path: 'folio.hideEditDiff', value: false }] })
  await $.session.end({ reason: 'clear', sessionId: 's2', resume: { id: 's2' } })
  await ui.redraw()
  expect(await notice()).toBeDefined()
})
// The writes line is the detail's only link; its text starts with the href.
const writes = async (ui: Awaited<ReturnType<typeof mount>>) => (await ui.find({ in: 'settings-body', type: 'Link' }))?.text?.replace(/^file:\/\/\S*#L\d+/, '')
test('the writes line and the saved note name the real config folder, home as ~', async ($, on) => {
  host(on, { CLAUDE_CONFIG_DIR: '/home/u/.claude-openrouter', HOME: '/home/u' })
  await $.session.start({ cwd: '/proj', surface: 'terminal', isInteractive: true })
  const ui = await mount($)
  await ui.resize({ columns: 100, rows: 40, in: 'settings-body' })
  expect(await writes(ui)).toBe('~/.claude-openrouter/claudzilla.json')
  expect(await ui.find({ in: 'settings-body', type: 'Text', text: 'Read only from ~/.claude-openrouter/claudzilla.json.' })).toBeDefined()
  await ui.key({ key: 'left' })
  expect(await ui.find({ in: 'settings-body', type: 'Text', text: /saved to ~\/\.claude-openrouter\/claudzilla\.json/ })).toBeDefined()
})
test('a folder outside home shows as an absolute path, and no folder var means ~/.claude', async ($, on) => {
  host(on, { CLAUDE_CONFIG_DIR: '/etc/cz', HOME: '/home/u' })
  await $.session.start({ cwd: '/proj', surface: 'terminal', isInteractive: true })
  const ui = await mount($)
  await ui.resize({ columns: 100, rows: 40, in: 'settings-body' })
  expect(await writes(ui)).toBe('/etc/cz/claudzilla.json')
})
test('with no CLAUDE_CONFIG_DIR the writes line says ~/.claude', async ($, on) => {
  host(on, { HOME: '/home/u' })
  await $.session.start({ cwd: '/proj', surface: 'terminal', isInteractive: true })
  const ui = await mount($)
  await ui.resize({ columns: 100, rows: 40, in: 'settings-body' })
  expect(await writes(ui)).toBe('~/.claude/claudzilla.json')
})

// A draw that starts while another refreshes, as when Settings is picked from the chat (a tab change, an
// open and a focus, each drawing): the engine keeps the props it was handed, so a later refresh must not write into them.
test('a refresh never writes into rows an earlier draw handed out', async () => {
  let armed = false
  const eng: any = {
    env: {
      get: async (name: string) => {
        if (name === 'HOME' && armed) {
          armed = false
          Object.freeze((await bodyProps(eng)).views)
        }
        return ({ CLAUDE_CONFIG_DIR: '/cfg', HOME: '/home/u' } as Record<string, string>)[name]
      },
    },
    process: {
      run: async (argv: string[]) =>
        argv[0] === 'node' ? { exitCode: 0, stdout: JSON.stringify(argv[1]?.endsWith('rules-guard.mjs') ? DESCRIBE : EXPERIMENTAL), stderr: '' } : { exitCode: 1, stdout: '', stderr: '' },
    },
    fs: { read: async () => { throw new Error('ENOENT') }, exists: async () => false },
    session: { cwd: async () => '' },
    ui: { invalidate: () => undefined, toast: () => undefined },
    clock: { after: () => undefined, now: async () => 0 },
  }
  const Client = () => null
  await draw(eng, Client, 60, 30)
  markStale()
  armed = true
  await draw(eng, Client, 60, 30)
  expect(armed).toBe(false)
})
