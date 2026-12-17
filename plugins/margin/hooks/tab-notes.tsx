import { atom, read } from 'claude-code'
import type { EngineInterface } from 'claude-code'
import type { Modal } from '../types'
import { CARD as MENU_BG, HUD, PAD, basicGlyphs, redrawPane } from './kit'
import { contentFrame, modalFrame } from './modal'
import type { TabCtx, TabDraw } from './kit'
import { NOTE_DIR, cleanName, createDraft, createNamed, ensureExclude, isUnnamed, listNotes, noteRoot, readNote, removeNote, renameNote, resetFallback, saveNote, statNote, sweepTrash, trashNote, trashText } from './notes-file'
import type { NoteRow, Stamp } from './notes-file'
import { cellsOf, expandTabs } from './explorer-layout'
import { cardList, cardWindow, cue, cutLine, leaveSearch } from './card-list'
import { wrapLines } from './tab-overview'
import { OPEN_EDITOR_SH, SHOW_IN_FOLDER_SH } from './explorer-load'
import { capWidth, copyText, escapeSent, fitField, openWanted, paneBase, seedOf } from './tab-file'

const modal = atom({ plugin: 'margin', key: 'modal' } as const, null as Modal | null)

type State = {
  root?: string
  path?: string
  view: 'cards' | 'note'
  cards?: NoteRow[]
  menuPinned: boolean
  naming?: string
  nameN: number
  renaming?: boolean
  search: string
  searchN: number
  searching: boolean
  sortBy: 'time' | 'name'
  sortDesc: boolean
  top: number
  taking: boolean
  text: string
  editing: boolean
  focusSeen: boolean
  textTop: number
  // The focus ring was last seen outside the edit field. A reload leaves the ring where it is, so it keeps this too.
  off: boolean
  laid?: { text: string; width: number; rows: string[] }
  // The text as last read or saved; a rename elsewhere is followed by matching it.
  saved?: string
  stamp?: Stamp
  confirm?: { path: string; name: string; last: Stamp; from: 'note' | 'card' }
  typed?: string
  remount: number
  gen: number
  excluded: boolean
  deleted: boolean
  lost: string
  trace: string[]
  saving?: boolean
  running?: Promise<void>
  again?: boolean
  // Shared by overlapping draws, so none seeds the field before the note is read.
  loading?: Promise<void>
}

const fresh = (): State => ({ view: 'note', menuPinned: false, nameN: 0, search: '', searchN: 0, searching: false, sortBy: 'time', sortDesc: true, top: 0, taking: false, text: '', editing: false, focusSeen: false, off: false, textTop: 0, remount: 0, gen: 0, excluded: false, deleted: false, lost: '', trace: [] })
// Module state outlives a mount; tests reset it through resetNotes.
let state = fresh()

export function resetNotes(): void {
  state = fresh()
  resetFallback()
}

// Typing over a deleted note drops its path, so the next save creates a new one.
function startOver(st: State): boolean {
  if (!st.deleted) return false
  st.deleted = false
  st.path = undefined
  st.stamp = undefined
  return true
}

// ctrl+c clears the engine's field in one event; a deliberate edit never drops 2 or more characters at once to empty.
function wasCleared(st: State, v: string): boolean {
  if (v !== '') return false
  // Characters as drawn: an emoji or a family emoji is one, so backspacing it still empties the note.
  const chars = typeof Intl.Segmenter === 'function' ? [...new Intl.Segmenter().segment(st.text)] : [...st.text]
  return chars.length > 1
}

function putBack($: EngineInterface, st: State): void {
  st.remount++
  $.ui.invalidate('ui.render')
  $.ui.toast('ctrl+c clears the field; the note is unchanged.')
}

function typeIn($: EngineInterface, v: string, from: number): void {
  const st = state
  // shortcut: keys typed in the few ms before a new field mounts (after Enter, reload, delete or restore) are dropped; upgrade if the engine keeps a field's text.
  if (from !== st.remount) return
  if (wasCleared(st, v)) return putBack($, st)
  if (startOver(st)) $.ui.invalidate('ui.render')
  if (noteRing(`notes:field:${from}`)) void redrawPane($)
  st.text = v
  st.typed = v
  const at = ++st.gen
  $.clock.after(1000, () => (st.gen === at ? void save($, st) : undefined))
}

export async function saveNow($: EngineInterface, typed?: string): Promise<void> {
  await save($, state, typed)
}

// The engine drops a redrawn value equal to the last one it had, so a new key remounts the field.
async function submit($: EngineInterface, v: string, from: number): Promise<void> {
  const st = state
  if (from !== st.remount) return
  if (wasCleared(st, v)) return putBack($, st)
  startOver(st)
  st.text = v
  if (v !== '') (st.editing = false, st.focusSeen = false)
  st.remount++
  $.ui.invalidate('ui.render')
  await save($, st, v)
}

async function save($: EngineInterface, st: State, typed?: string): Promise<void> {
  if (typed !== undefined) (startOver(st), st.text = typed, st.typed = typed)
  if (st.typed === undefined) return
  if (st.saving) return void (st.again = true, await st.running)
  st.saving = true
  st.running = (async () => {
    try {
      do {
        st.again = false
        if (st.typed !== undefined) await saveOnce($, st)
      } while (st.again)
    } finally {
      st.saving = false
    }
  })()
  await st.running
}

async function saveOnce($: EngineInterface, st: State): Promise<void> {
  const text = st.text
  try {
    const root = st.root ?? (st.root = await noteRoot($))
    if (!st.excluded) {
      await ensureExclude($, root).catch(() => undefined)
      st.excluded = true
    }
    let done: Awaited<ReturnType<typeof saveNote>>
    if (st.path) done = await saveNote($, st.path, text, st.stamp ?? 0)
    else if (text.trim() === '') {
      if (st.text === text) st.typed = undefined
      return
    } else {
      const made = await createDraft($, root, text)
      if (!made) return void $.ui.toast('Could not save the note.')
      st.path = made.path
      done = made
    }
    if (done === 'miss') return st.path ? await reloadFromDisk($, true) : undefined
    st.stamp = done.stamp
    st.saved = text
    if (st.text === text) {
      st.typed = undefined
      $.ui.invalidate('ui.render')
    }
    if (done.ignored) st.trace.push('notes: the engine ignored the write condition, using mtime and size')
  } catch {
    // The text stays in st.typed, so the next change saves it.
    $.ui.toast('Could not save the note.')
  }
}

async function reloadFromDisk($: EngineInterface, toast: boolean): Promise<void> {
  const st = state
  const path = st.path
  if (!path) return
  const read = await readNote($, path)
  if (st.path !== path) return
  if (!read) return (await followRename($, path)) || st.path !== path ? undefined : await markDeleted($)
  if (!toast && st.typed !== undefined) return
  if (read.text === '' || st.deleted || (!toast && st.text === '')) (st.editing = read.text === '', st.focusSeen = false)
  st.deleted = false
  st.text = read.text
  st.saved = read.text
  st.stamp = read.stamp
  st.typed = undefined
  st.remount++
  if (toast) $.ui.toast('Note changed on disk: reloaded, your unsaved typing was dropped.')
  $.ui.invalidate('ui.render')
}

// A rename made in another session leaves one note with the text this session last read or saved.
async function followRename($: EngineInterface, path: string): Promise<boolean> {
  const st = state
  if (st.renaming || !st.saved) return false
  const saved = st.saved
  st.root ??= await noteRoot($)
  const rows = (await listNotes($, st.root, st.cards)).filter(r => r.text === saved)
  if (st.path !== path || st.renaming || rows.length !== 1) return false
  Object.assign(st, { path: rows[0]!.path, stamp: rows[0]!.stamp })
  // Typing pending stays in st.typed; re-arm its save, which now targets the followed file.
  if (st.typed !== undefined) {
    const at = ++st.gen
    $.clock.after(1000, () => (st.gen === at ? void save($, st) : undefined))
  }
  $.ui.invalidate('ui.render')
  return true
}

async function markDeleted($: EngineInterface): Promise<void> {
  const st = state
  if (st.deleted) return
  st.lost = st.text
  st.text = ''
  st.editing = true
  st.focusSeen = false
  st.typed = undefined
  st.stamp = undefined
  st.deleted = true
  st.remount++
  $.ui.invalidate('ui.render')
}

export async function restoreNote($: EngineInterface): Promise<void> {
  const st = state
  if (!st.path || !st.deleted) return
  const done = await saveNote($, st.path, st.lost, 0).catch(() => undefined)
  if (!st.deleted) return
  if (!done) return $.ui.toast('Could not restore the note.')
  if (done === 'miss') return await reloadFromDisk($, true)
  st.text = st.lost
  st.editing = false
  st.focusSeen = false
  st.stamp = done.stamp
  st.deleted = false
  st.typed = undefined
  st.remount++
  $.ui.invalidate('ui.render')
}

export async function beforeEdit($: EngineInterface, call: { tool: string } & Record<string, unknown>): Promise<void> {
  const at = call.file_path
  if (!['Edit', 'Write'].includes(call.tool) || typeof at !== 'string' || state.path === undefined || state.typed === undefined) return
  const real = async (p: string) => (await $.fs.stat(p, { resolve: true }).catch(() => undefined))?.realPath ?? p
  if ((await real(at)) === (await real(state.path))) await saveNow($)
}

// Saves the open note, removes an emptied Untitled one, and keeps a deleted one's text in the trash. False when that text could not be kept.
async function settleNote($: EngineInterface, st: State): Promise<boolean> {
  await saveNow($)
  if (st.path && st.stamp && !st.deleted && st.typed === undefined && st.text.trim() === '' && isUnnamed(nameOf(st))) {
    const gone = await removeNote($, st.path, st.stamp).catch(() => ($.ui.toast('Could not delete the note.'), 'miss'))
    if (gone === 'removed') Object.assign(st, { path: undefined, text: '', stamp: undefined })
  }
  st.root ??= await noteRoot($)
  if (st.path && st.deleted && st.lost.trim() !== '') {
    const kept = await trashText($, st.root, nameOf(st), st.lost, await $.clock.now()).catch(() => false)
    if (!kept) {
      $.ui.toast('Could not save the note.')
      return false
    }
    Object.assign(st, { path: undefined, text: '', stamp: undefined, lost: '', deleted: false })
  }
  return true
}

export async function goCards($: EngineInterface): Promise<void> {
  const st = state
  if (!(await settleNote($, st))) return
  st.cards = await listNotes($, st.root!, st.cards)
  st.view = 'cards'
  st.menuPinned = false
  st.naming = undefined
  st.search = ''
  st.searchN++
  st.searching = false
  st.top = 0
  $.ui.invalidate('ui.render')
}

export async function openNote($: EngineInterface, path: string): Promise<void> {
  const st = state
  const read = await readNote($, path)
  if (!read) return void (st.cards = undefined, $.ui.invalidate('ui.render'))
  showNote($, st, path, read)
}

function showNote($: EngineInterface, st: State, path: string, read: { text: string; stamp: Stamp }): void {
  Object.assign(st, { view: 'note', path, text: read.text, editing: read.text === '', focusSeen: false, off: false, textTop: 0, saved: read.text, stamp: read.stamp, typed: undefined, deleted: false, naming: undefined, menuPinned: false })
  st.remount++
  $.ui.invalidate('ui.render')
}

// Opens a pressed note over the one shown, once all typed text is saved; text that cannot be saved stays on screen. False when the note cannot be read.
async function openAsked($: EngineInterface, path: string): Promise<boolean> {
  const st = state
  // A rename still running sets the path when it ends, which would point this note's text at the renamed file.
  if (st.renaming || (st.view === 'note' && st.path === path && !st.deleted)) return true
  let read: Awaited<ReturnType<typeof readNote>>
  // Again while keys arrive during the awaits.
  do {
    const text = st.text
    await saveNow($)
    if (st.typed !== undefined && st.text === text) return true
    if (st.view === 'note' && !(await settleNote($, st))) return true
    read = await readNote($, path)
  } while (st.typed !== undefined)
  // One may have started during the awaits.
  if (st.renaming) return true
  if (!read) return false
  showNote($, st, path, read)
  return true
}

export async function newDraft($: EngineInterface): Promise<void> {
  const st = state
  Object.assign(st, { view: 'note', path: undefined, stamp: undefined, text: '', editing: true, focusSeen: false, off: false, textTop: 0, typed: undefined, deleted: false, naming: undefined })
  st.remount++
  $.ui.invalidate('ui.render')
}

export async function askDelete($: EngineInterface, ctx: TabCtx, row: NoteRow, from: 'note' | 'card'): Promise<void> {
  // The modal first: a draw that finds a confirm with no modal open drops it.
  await ctx.setModal(() => ({ key: 'notes-delete', top: 0 }))
  state.confirm = { path: row.path, name: row.name, last: row.stamp, from }
  $.ui.invalidate('ui.render')
}

async function cancelDelete(ctx: TabCtx): Promise<void> {
  state.confirm = undefined
  await ctx.setModal(() => null)
}

async function refreshCards($: EngineInterface): Promise<void> {
  const st = state
  st.root ??= await noteRoot($)
  st.cards = await listNotes($, st.root, st.cards)
  $.ui.invalidate('ui.render')
}

export async function deleteNow($: EngineInterface, ctx: TabCtx): Promise<void> {
  const st = state
  const c = st.confirm
  if (!c) return
  // Taken before the first await, so a second press finds none.
  st.confirm = undefined
  const open = st.path === c.path
  const mount = st.remount
  const before = st.stamp
  if (open) await saveNow($)
  // A save that reloaded or lost the note moved the stamp to what is on disk, not to what the user confirmed.
  const changed = open && st.remount !== mount
  const last = open && !changed && st.stamp !== before && st.stamp ? st.stamp : c.last
  let out: Awaited<ReturnType<typeof trashNote>> = 'miss'
  if (!changed) {
    try {
      out = await trashNote($, (st.root ??= await noteRoot($)), c.path, c.name, last, await $.clock.now())
    } catch {
      st.confirm = c
      return $.ui.toast('Could not delete the note.')
    }
  }
  await cancelDelete(ctx)
  if (out === 'miss') {
    $.ui.toast('Note changed on disk: not deleted.')
    if (c.from === 'note') await reloadFromDisk($, false)
    return await refreshCards($)
  }
  if (st.path === c.path) {
    Object.assign(st, { path: undefined, text: '', stamp: undefined, typed: undefined, deleted: false })
    st.remount++
  }
  if (c.from === 'note') return await goCards($)
  await refreshCards($)
}

// `shown`: the Notes tab is the shown tab and the pane is placed; the card list is only read then.
export async function notesTick($: EngineInterface, shown = true): Promise<string[]> {
  const st = state
  if (shown && st.view === 'cards' && st.root && !st.saving) {
    st.cards = await listNotes($, st.root, st.cards)
    await redrawPane($)
  }
  if (st.view === 'note' && st.path && !st.deleted && !st.saving && !st.renaming) {
    const now = await statNote($, st.path)
    const was = st.stamp
    const same = was && now && was.mtimeMs === now.mtimeMs && was.size === now.size
    if (!same && st.typed === undefined) await reloadFromDisk($, false)
  }
  return st.trace.splice(0)
}

// The list kept while another tab showed is old; read before Notes draws.
export async function rereadCards($: EngineInterface): Promise<void> {
  const st = state
  if (st.view === 'cards' && st.root && !st.saving) st.cards = await listNotes($, st.root, st.cards)
}

export async function fillPath($: EngineInterface, path: string): Promise<void> {
  const cwd = await $.session.cwd()
  const ref = path.startsWith(`${cwd}/`) ? path.slice(cwd.length + 1) : path
  const { isFilled } = await $.prompt.fill({ text: /\s/.test(ref) ? `@"${ref}"` : `@${ref}`, mode: 'append' })
  if (!isFilled) $.ui.toast('Could not fill the prompt box.')
}

// A note being written keeps the keys: a pressed tab Button would hold them over the field's autoFocus, as the text's press does.
export const notesEditing = (): boolean => state.view === 'note' && state.editing
export async function focusNote($: EngineInterface): Promise<void> {
  await $.ui.open({ ...paneBase, ...(escapeSent.value && { closeOnEscape: true as const }), focus: true }).catch(() => undefined)
  await $.ui.focus({ requestId: 'margin', key: `notes:field:${state.remount}` }).catch(() => undefined)
}
export const notesWantsEscape = (): boolean => state.view === 'note' && (state.menuPinned || state.naming !== undefined)

// The name field stays: opening it takes the title away, which drops the ring into the note field.
export function unpinNoteMenu(): boolean {
  if (state.view !== 'note' || !state.menuPinned) return false
  state.menuPinned = false
  return true
}

export function notesEscape(): boolean {
  if (!notesWantsEscape()) return false
  state.menuPinned = false
  state.naming = undefined
  return true
}

async function renameTo($: EngineInterface, raw: string): Promise<void> {
  const st = state
  const name = cleanName(raw)
  if (!name || name === nameOf(st)) return void ((st.naming = undefined), $.ui.invalidate('ui.render'))
  let was: string | undefined
  let cut = false
  st.renaming = true
  try {
    const root = st.root ?? (st.root = await noteRoot($))
    // A draft save already running may give the note a path; only a draft still unsaved drops its pending save.
    await st.running
    if (!st.path) {
      was = st.typed
      cut = true
      st.gen++
      st.typed = undefined
    }
    let taken = false
    if (st.path) {
      await saveNow($)
      const to = await renameNote($, root, st.path, name)
      if (to === 'taken') taken = true
      else Object.assign(st, { path: to, stamp: (await statNote($, to)) ?? st.stamp })
    } else {
      const text = st.text
      const out = await createNamed($, root, name, text)
      if (out === 'taken') taken = true
      else Object.assign(st, { path: out.path, stamp: out.stamp, saved: text })
    }
    if (taken) {
      return $.ui.toast(`A note named "${name}" already exists.`)
    }
    st.naming = undefined
    $.ui.invalidate('ui.render')
  } catch {
    $.ui.toast('Could not rename the note.')
  } finally {
    st.renaming = false
    // A draft that stays unnamed gets its cut save back.
    if (cut && !st.path && was !== undefined && st.typed === undefined) {
      st.typed = was
      const at = ++st.gen
      $.clock.after(1000, () => (st.gen === at ? void save($, st) : undefined))
    }
  }
}

const LABEL = 18
const MENU_ROWS = 6

export { cardWindow, cutLine }

// True when the ring moved on or off the edit field, which changes the field's width.
export function noteRing(element: string | undefined): boolean {
  if (state.view !== 'note') return false
  const off = !element?.startsWith('notes:field:')
  if (state.off === off) return false
  state.off = off
  return state.editing
}

// An arrow past the first or last line moves the ring to a stand-in beside the field: null keeps it in the field.
// Coming from another button, it goes on into the field, whose key is returned.
export function stepNote(element: string | undefined): string | null | undefined {
  if (!element?.startsWith('notes:step-')) return undefined
  return state.off ? `notes:field:${state.remount}` : null
}

export function leaveNotesSearch(element: string | undefined): boolean {
  return state.view === 'cards' && leaveSearch(state, 'notes', element)
}

const nameOf = (st: State): string => st.path?.slice(st.path.lastIndexOf('/') + 1).replace(/\.txt$/, '') ?? 'Untitled'

const DELETE_BODY = 'It moves to .claude/notes/.trash and is removed after 30 days.'
// Content cells of the delete card: the body breaks after `.trash` into two even rows.
const DELETE_W = 32

/** Text in rows of at most `width` cells, broken at spaces; a line's leading spaces stay on its first row. */
export function wrapCells(text: string, width: number): string[] {
  const out: string[] = []
  for (const line of text.replace(/\r/g, '').split('\n')) {
    let row = ''
    let n = 0
    let gap = ''
    for (const tok of expandTabs(line).match(/ +|[^ ]+/g) ?? []) {
      if (tok[0] === ' ') {
        gap = tok
        continue
      }
      let piece = gap + tok
      gap = ''
      if (row !== '' && n + cellsOf(piece) > width) {
        out.push(row)
        row = ''
        n = 0
        piece = tok
      }
      for (const ch of piece) {
        const c = cellsOf(ch)
        if (row !== '' && n + c > width) {
          out.push(row)
          row = ''
          n = 0
        }
        row += ch
        n += c
      }
    }
    out.push(row)
  }
  return out
}

// `Delete <name>?` in rows of `width` cells, the name marked hot; past three rows the third is cut.
function titleRows(name: string, width: number): { ch: string; hot: boolean }[][] {
  const n = Array.from(name).length
  const chars = Array.from(`Delete ${name}?`).map((ch, i) => ({ ch, hot: i >= 7 && i < 7 + n }))
  const rows: typeof chars[] = [[]]
  let used = 0
  for (const c of chars) {
    if (used + cellsOf(c.ch) > width) (rows.push([]), (used = 0))
    rows.at(-1)!.push(c)
    used += cellsOf(c.ch)
  }
  if (rows.length <= 3) return rows
  const tail = rows.slice(2).flat()
  const cut = Array.from(cutLine(tail.map(c => c.ch).join(''), width))
  return [...rows.slice(0, 2), cut.map((ch, i) => ({ ch, hot: tail[Math.min(i, tail.length - 1)]!.hot }))]
}

// shortcut: the cells the engine keeps beside a focused field for `⏎  · \⏎ new line` and its gap (2.1.348). A shorter hint would
// clip the text's right end; recount when the hint changes, or drop this once an Input can hide it.
const HINT = 18

const PLACEHOLDER = 'Write a note. Alt+Enter types a new line. It saves as you type and stays across sessions.'

export async function draw($: EngineInterface, ctx: TabCtx): Promise<TabDraw> {
  const { Box, Button, Input, Text } = ctx.el
  // A draw from an earlier mount must not write into a later state.
  const st = state
  st.loading ??= (async () => {
    st.root = await noteRoot($)
    await sweepTrash($, st.root, await $.clock.now())
    const list = await listNotes($, st.root)
    st.path = list[0]?.path
    // No notes: open on the empty card list, not a blank draft.
    if (!list.length) Object.assign(st, { view: 'cards', cards: list })
    const read = st.path ? await readNote($, st.path) : undefined
    if (read) {
      st.text = read.text
      st.saved = read.text
      st.stamp = read.stamp
    }
    st.editing = st.text === ''
  })().catch(e => {
    st.loading = undefined
    throw e
  })
  await st.loading
  openWanted($, ctx, 'Notes', path => openAsked($, path))
  const rows = Math.max(0, ctx.props.scroll.bodyRows)
  const open = await read($, modal)
  const confirm = st.confirm && open?.key === 'notes-delete' ? st.confirm : undefined
  if (st.confirm && !confirm) st.confirm = undefined
  const basic = await basicGlyphs($)
  const W = ctx.props.bodyColumns - 2 * PAD
  const trash = basic ? 'x' : String.fromCharCode(0xea81)
  const rule = (
    <Box marginX={-PAD}>
      <Text color="promptBorder">{'─'.repeat(W + 2 * PAD)}</Text>
    </Box>
  )
  // Under the header and its rule, so the frame centres on the body rows below them.
  const sheet = (() => {
    if (!confirm) return undefined
    const avail = modalFrame(ctx.props.bodyColumns, Math.max(0, rows - 2), 0).width - 4
    const inner = Math.max(1, Math.min(avail, DELETE_W))
    const head = titleRows(confirm.name, inner)
    const lines = wrapLines(DELETE_BODY, inner)
    const label = `${trash} delete`
    // Both labels, the row's 2-cell insets and a 2-cell gap; narrower, cancel goes under delete.
    const stack = inner < cellsOf(label) + cellsOf('cancel') + 6
    const frame = contentFrame(modalFrame(ctx.props.bodyColumns, Math.max(0, rows - 2), (stack ? 6 : 5) + head.length + lines.length), inner)
    const box = (
      <Box key="modal" position="absolute" top={frame.top + 2} left={frame.left - PAD} width={frame.width} height={frame.height} flexDirection="column" borderStyle="round" borderColor="promptBorder" backgroundColor={MENU_BG} paddingX={1}>
        <Box key="notes:delete-title" flexDirection="column" flexShrink={0}>
          {head.map((row, i) => (
            <Text key={`t${i}`}>
              {row.map((c, j) => (
                <Text key={`c${j}`} bold color={c.hot ? 'error' : 'text'}>{c.ch}</Text>
              ))}
            </Text>
          ))}
        </Box>
        <Text> </Text>
        {lines.map((line, i) => (
          <Text key={`b${i}`} color={HUD.faint}>{line}</Text>
        ))}
        <Text> </Text>
        <Box key="notes:delete-buttons" flexDirection={stack ? 'column' : 'row'} justifyContent="space-between" paddingX={2}>
          <Button plain key="m:notes:delete" onPress={() => void deleteNow($, ctx)}>
            <Text color="error">{label}</Text>
          </Button>
          <Button plain key="m:notes:cancel" onPress={() => void cancelDelete(ctx)}>
            <Text>cancel</Text>
          </Button>
        </Box>
      </Box>
    )
    const zone = { tab: 'Notes' as const, kind: 'modal' as const, from: frame.top + 2, to: frame.top + 2 + frame.height, offset: 0, columns: [frame.left, frame.left + frame.width] as [number, number], wheel: async () => undefined }
    return { box, zone }
  })()
  const fade = sheet ? { fade: { keep: new Set(['modal']) } } : {}
  if (st.view === 'cards') {
    st.cards ??= await listNotes($, st.root!)
    const list = await cardList($, ctx, st, {
      prefix: 'notes',
      title: 'Notes',
      cards: st.cards ?? [],
      empty: { title: 'No notes yet', lines: ['Your own notes for this project.', '+ new to start one.'] },
      noMatch: query => `No note matches "${query}".`,
      onOpen: path => openNote($, path),
      onFill: path => fillPath($, path),
      onDelete: card => askDelete($, ctx, card, 'card'),
      onNew: () => newDraft($),
    })
    return {
      body: (
        <Box flexDirection="column" height={rows} flexShrink={0}>
          {[...list.body, sheet?.box]}
        </Box>
      ),
      zones: sheet ? [sheet.zone] : open ? [] : [{ tab: 'Notes', kind: 'list', from: 4, to: 4 + list.room, offset: ctx.props.scroll.offset, wheel: list.wheel }],
      trace: { tab: 'Notes' },
      rules: [1],
      ...fade,
    }
  }
  // A draw before the field takes focus keeps the field.
  if (st.editing && ctx.props.isFocused) st.focusSeen = true
  if (st.editing && st.focusSeen && !ctx.props.isFocused && st.text !== '') (st.editing = false, st.focusSeen = false)
  const mount = st.remount
  const key = `notes:field:${mount}`
  const backGlyph = basic ? '‹' : String.fromCharCode(0xea9b)
  const menuGlyph = basic ? '≡' : String.fromCharCode(0xeb94)
  // Room beside the wider edge button and a 2-cell gap, on both sides, so the title stays centred.
  const edge = Math.max(cellsOf(` ${backGlyph} `), cellsOf(`@ mention  ${menuGlyph} `)) + 2
  const title = cutLine(nameOf(st), Math.max(1, W - 2 * edge))
  const name = nameOf(st)
  const nameKey = `notes:name:${st.nameN}`
  const live = !!st.path
  // One text row always stays, so there is a row to click.
  const room = Math.max(1, rows - 4 - (st.deleted ? 1 : 0))
  if (st.laid?.text !== st.text || st.laid?.width !== W) st.laid = { text: st.text, width: W, rows: wrapCells(st.text, W - 1) }
  const all = st.laid.rows
  const top = Math.max(0, Math.min(st.textTop, all.length - room))
  st.textTop = top
  const below = Math.max(0, all.length - top - room)
  const setTop = (to: number) => {
    st.textTop = Math.max(0, Math.min(to, all.length - room))
    return redrawPane($)
  }
  const blank = (k: string) => (
    <Box key={`${k}-row`} flexShrink={0}>
      <Text> </Text>
    </Box>
  )
  const stand = (way: 'up' | 'down') => (
    <Button plain key={`notes:step-${way}`} onPress={() => undefined}>
      <Text>{''}</Text>
    </Button>
  )
  // The card is 8 rows at top 1; a shorter body lifts it beside the menu button and drops the divider.
  const short = rows < 10
  const unpin = () => {
    st.menuPinned = false
    $.ui.invalidate('ui.render')
  }
  const item = (id: string, label: string, act: (path: string) => unknown, color?: string) => (
    <Button
      plain
      key={`notes:menu:${id}`}
      onPress={async () => {
        unpin()
        if (st.path) await act(st.path)
      }}
    >
      <Text color={color ?? (live ? undefined : HUD.faint)}>{label.padEnd(LABEL)}</Text>
    </Button>
  )
  const divider = (id: string) => (
    <Box key={`notes:menu-rule:${id}`} marginLeft={-1}>
      <Text color="promptBorder">{'─'.repeat(LABEL + 1)}</Text>
    </Box>
  )
  // The divider's last cell sits on the covered border column, so it is drawn over the cover.
  const cover = (row: number) => (
    <Box key={`notes:menu-cover:${row}`} position="absolute" top={row} right={0}>
      <Text color="promptBorder">─</Text>
    </Box>
  )
  const menu = (
    <Box
      key="notes:menu-card"
      position="absolute"
      top={short ? 0 : 1}
      right={short ? 3 : -PAD}
      display={st.menuPinned ? 'flex' : 'none'}
      hover={st.menuPinned ? undefined : { scope: 'notes:menu', display: 'flex' }}
    >
      <Box flexDirection="column" borderStyle="round" borderColor="promptBorder" backgroundColor={MENU_BG} paddingLeft={1}>
        {item('copy-path', 'Copy path', async () => {
          const rel = `${NOTE_DIR}/${name}.txt`
          if (await copyText($, rel)) $.ui.toast(`copied ${rel}`)
        })}
        {item('copy-abs', 'Copy absolute path', async p => {
          if (await copyText($, p)) $.ui.toast(`copied ${p}`)
        })}
        {item('open-editor', 'Open in editor', async p => {
          const launched = await $.process.run(['sh', '-c', OPEN_EDITOR_SH, 'sh', p]).catch(() => undefined)
          $.ui.toast(launched?.exitCode === 0 ? `opened ${name}` : `failed to open ${name}`)
        })}
        {item('show-folder', 'Show in folder', async p => {
          const uri = `file://${p.split('/').map(encodeURIComponent).join('/')}`
          const launched = await $.process.run(['sh', '-c', SHOW_IN_FOLDER_SH, 'sh', p, uri]).catch(() => undefined)
          $.ui.toast(launched?.exitCode === 0 ? `opened ${name}` : `failed to open ${name}`)
        })}
        {!short && divider('2')}
        {item('delete', 'Delete', () => (st.stamp ? askDelete($, ctx, { path: st.path!, name, text: st.text, stamp: st.stamp }, 'note') : undefined), live ? 'error' : undefined)}
      </Box>
      {!short && (
        <Box position="absolute" top={0} left={0}>
          <Text color="promptBorder">┬</Text>
        </Box>
      )}
      {!short && cover(0)}
      {!short && <Box position="absolute" top={1} bottom={1} right={0} width={1} backgroundColor={MENU_BG} />}
      {!short && cover(MENU_ROWS - 1)}
      {!short && cover(MENU_ROWS + 1)}
    </Box>
  )
  const body = (
    <Box flexDirection="column" height={rows} flexShrink={0}>
      <Box height={1} flexShrink={0}>
        <Box width={W} justifyContent="center">
          {st.naming === undefined ? (
            <Button
              plain
              key="notes:title"
              onPress={async () => {
                st.naming = name
                st.nameN++
                $.ui.invalidate('ui.render')
                // With the caret in the prompt the pane holds no keys, and the field does not draw until it does; take them, as takeSearch does.
                escapeSent.value = true
                await $.ui.open({ ...paneBase, closeOnEscape: true, focus: true }).catch(() => undefined)
                await $.ui.focus({ requestId: 'margin', key: `notes:name:${st.nameN}` }).catch(() => undefined)
              }}
            >
              <Text bold color={HUD.label}>{title}</Text>
            </Button>
          ) : (
            <Box width={capWidth(st.naming, 'rename', W - 2 * edge)} flexShrink={0}>
              <Input key={nameKey} value={seedOf(nameKey, st.naming)} submitLabel="rename" autoFocus onInput={v => ((st.naming = fitField($, v, W - 2 * edge - 5 - 'rename'.length, st.naming ?? '', () => st.nameN++)), $.ui.invalidate('ui.render'))} onSubmit={v => void renameTo($, v)} />
            </Box>
          )}
        </Box>
        <Box position="absolute" top={0} left={0}>
          <Button plain key="notes:back" onPress={() => void goCards($)}>
            <Text color="claude">{` ${backGlyph} `}</Text>
          </Button>
        </Box>
        <Box position="absolute" top={0} right={0} gap={1}>
          <Button plain key="notes:mention" onPress={() => void (st.path && fillPath($, st.path))}>
            <Text color={live ? HUD.action : HUD.faint}>@ mention</Text>
          </Button>
          <Button
            plain
            key="notes:menu"
            hover={st.menuPinned ? undefined : { scope: 'notes:menu' }}
            onPress={() => {
              st.menuPinned = !st.menuPinned
              $.ui.invalidate('ui.render')
            }}
          >
            <Text color="claude" inverse={st.menuPinned}>{` ${menuGlyph} `}</Text>
          </Button>
        </Box>
      </Box>
      {rule}
      {st.editing ? (
        // Without a width the field wraps at the pane's, which ignores the side padding, and a long line then blanks the rows below it.
        // With the ring it also keeps HINT cells free on every row, so it is drawn that much wider and clipped.
        <Box key="notes:edit" width={W} overflow="hidden">
          <Box key="notes:edit-wide" width={ctx.props.isFocused && !st.off ? W - 1 + HINT : W} flexShrink={0}>
            {stand('up')}
            <Input key={key} value={seedOf(key, st.text)} placeholder={ctx.props.isFocused ? undefined : PLACEHOLDER} submitLabel="" autoFocus onInput={v => typeIn($, v, mount)} onSubmit={v => void submit($, v, mount)} rows={Math.max(2, rows - 2 - (st.deleted ? 1 : 0))} />
            {/* A deleted note leaves Down its way to [restore]. */}
            {!st.deleted && stand('down')}
          </Box>
        </Box>
      ) : (
        [
          top > 0 ? cue(ctx.el, W, 'notes:up', '↑', top, () => setTop(0)) : blank('notes:up'),
          // Out into the left pad, as a card: the card Button keeps the pad's column for its pointer bar; the cover hides the bar.
          <Box key="notes:text-box" marginLeft={-PAD} flexDirection="column">
            <Button
              plain
              key="notes:text"
              onPress={async () => {
                st.editing = true
                st.off = false
                st.focusSeen = false
                st.remount++
                $.ui.invalidate('ui.render')
                if (ctx.props.isFocused) return
                await $.ui.open({ ...paneBase, ...(escapeSent.value && { closeOnEscape: true as const }), focus: true }).catch(() => undefined)
                await $.ui.focus({ requestId: 'margin', key: `notes:field:${st.remount}` }).catch(() => undefined)
              }}
            >
              <Box key="notes:text-rows" height={room} flexShrink={0} flexDirection="column" overflow="hidden">
                {/* A press lands only on drawn cells, so blanks fill the rest of the block. */}
                {Array.from({ length: room }, (_, i) => all[top + i]).map((row, i) => (
                  <Box key={`notes:${row === undefined ? 'fill' : 'row'}:${i}`} flexShrink={0}>
                    <Text>{(row ?? '') + ' '.repeat(Math.max(0, W - cellsOf(row ?? '')))}</Text>
                  </Box>
                ))}
              </Box>
            </Button>
            <Box key="notes:text-cover" position="absolute" top={0} left={0} width={1}>
              <Text>{Array(room).fill(' ').join('\n')}</Text>
            </Box>
          </Box>,
          below > 0 ? cue(ctx.el, W, 'notes:down', '↓', below, () => setTop(top + Math.max(1, room))) : blank('notes:down'),
        ]
      )}
      {st.deleted && (
        <Box key="notes:bar">
          <Text color={HUD.dirty}>Note file was deleted. </Text>
          <Button plain key="notes:restore" onPress={() => void restoreNote($)}>
            <Text color={HUD.action}>[restore]</Text>
          </Button>
        </Box>
      )}
      {menu}
      {sheet?.box}
    </Box>
  )
  return {
    body,
    zones: sheet ? [sheet.zone] : open || st.editing ? [] : [{ tab: 'Notes', kind: 'list', from: 3, to: 3 + room, offset: ctx.props.scroll.offset, wheel: by => setTop(st.textTop + by) }],
    ...fade,
    trace: { tab: 'Notes' },
    rules: [1, ...(!short && st.menuPinned ? [MENU_ROWS + 2] : [])],
    tees: short || st.menuPinned ? [] : [{ row: MENU_ROWS + 2, scope: 'notes:menu' }],
  }
}
