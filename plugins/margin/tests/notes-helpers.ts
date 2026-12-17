import type { TestBody } from 'claude-code/testing'

import { resetNotes } from '../hooks/tab-notes'
import { clock, disk, props, ran, runOver, setup, store, tree } from './explorer-helpers'

type Body = Parameters<TestBody>

export const NOTE = '/repo/.claude/notes/20261212-140455.txt'
const ID = '20261212-140455.txt'

type NotesOpts = { now?: number; unplaced?: boolean; trash?: Record<string, { text: string; mtimeMs: number }> }

// The person works in the pane, so it holds the keys: the search field draws only then.
const focusedPane = { ...props, isFocused: true }

// A Notes tab on repo `/repo` whose folder holds `files` (name without .txt to text and mtime).
export const notesFiles = async ($: Body[0], on: Body[1], files: Record<string, { text: string; mtimeMs: number }>, pane: typeof props = focusedPane, root = '/repo', opts: NotesOpts = {}) => {
  resetNotes()
  await setup($, on)
  if (opts.now !== undefined) await clock.set(opts.now)
  runOver.fn = a => (a.includes('--git-common-dir') ? ran(0, `${root}/.git\n`) : a.includes('info/exclude') ? ran(0, '.git/info/exclude\n') : a.includes('check-ignore') ? ran(1) : undefined)
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('ui.panes', () => ({ value: [{ id: 'margin', isPlaced: !opts.unplaced }] }) as any)
  on('store.keys', () => ({ value: [] }))
  on('command.register', (_, e) => ({ value: { command: e.name } }))
  on('tool.register', (_, e) => ({ value: { tool: `mcp__margin__${e.name}` } }) as any)
  store.set('tab', 'Notes')
  tree.set(`${root}/.claude/notes`, Object.keys(files).map(name => ({ name: `${name}.txt`, kind: 'file' })))
  for (const [name, file] of Object.entries(files)) disk.set(`${root}/.claude/notes/${name}.txt`, file)
  const trash = Object.entries(opts.trash ?? {})
  if (trash.length) tree.set(`${root}/.claude/notes/.trash`, trash.map(([name]) => ({ name, kind: 'file' }) as never))
  for (const [name, file] of trash) disk.set(`${root}/.claude/notes/.trash/${name}`, file)
  const ui = await $.ui.mount({ plugin: 'margin', surface: 'terminal', component: 'Pane', props: pane, requestId: 'margin' })
  await $.session.start({ source: 'startup', cwd: '/repo', surface: null, isInteractive: false } as any)
  return ui
}

// A Notes tab on repo `/repo`, with `text` as its newest note; null leaves the folder empty (undefined would take the default).
export const notesPane = ($: Body[0], on: Body[1], text: string | null = 'one', pane: typeof props = focusedPane, root = '/repo', opts: NotesOpts = {}) =>
  notesFiles($, on, text === null ? {} : { [ID.slice(0, -4)]: { text, mtimeMs: Date.UTC(2026, 11, 12, 14, 4, 55) } }, pane, root, opts)

// Records every fs.write and keeps its text on the disk. It answers the create condition as 2.1.346 does.
export const recordWrites = (on: Body[1]) => {
  const writes: { path: string; text: string }[] = []
  on('fs.write', ((_, e: any) => {
    writes.push({ path: e.path, text: e.text })
    disk.set(e.path, { text: e.text, mtimeMs: Date.now() })
    return { value: { isSet: true, version: writes.length } }
  }) as any)
  return writes
}

// Records every fs.remove and fs.rename. A path in `stale` answers isDeleted false and stays; any other leaves the disk and the folder. A rename moves the file and its folder entry.
export const recordFs = (on: Body[1]) => {
  const removes: { path: string; ifVersion?: number }[] = []
  const renames: { from: string; to: string }[] = []
  const stale = new Set<string>()
  on('fs.rename', ((_, e: any) => {
    renames.push({ from: e.from, to: e.to })
    const file = disk.get(e.from)
    if (file) (disk.delete(e.from), disk.set(e.to, file))
    const dir = e.from.slice(0, e.from.lastIndexOf('/'))
    const to = e.to.slice(0, e.to.lastIndexOf('/'))
    const [oldName, newName] = [e.from.slice(dir.length + 1), e.to.slice(to.length + 1)]
    if (dir === to) tree.set(dir, (tree.get(dir) ?? []).map(x => (x.name === oldName ? { ...x, name: newName } : x)))
    else {
      tree.set(dir, (tree.get(dir) ?? []).filter(x => x.name !== oldName))
      tree.set(to, [...(tree.get(to) ?? []), { name: newName, kind: 'file' } as never])
    }
    return { value: undefined }
  }) as any)
  on('fs.remove', ((_, e: any) => {
    removes.push({ path: e.path, ifVersion: e.ifVersion })
    if (stale.has(e.path)) return { value: { isDeleted: false } }
    disk.delete(e.path)
    const at = e.path.lastIndexOf('/')
    const dir = e.path.slice(0, at)
    tree.set(dir, (tree.get(dir) ?? []).filter(x => x.name !== e.path.slice(at + 1)))
    return { value: { isDeleted: true } }
  }) as any)
  return { removes, renames, stale }
}
