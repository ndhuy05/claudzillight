import type { EngineInterface } from 'claude-code'
import { HUD, PAD, TABLE_FIT, basicGlyphs, mdView, redrawPane } from './kit'
import type { TabCtx, TabDraw } from './kit'
import { cardList, cue, cutLine, leaveSearch } from './card-list'
import { cellsOf } from './explorer-layout'
import { mdRows } from './markdown'
import type { MdRow } from './markdown'
import type { ListState } from './card-list'
import { listMemories, memoryFolder } from './memory-files'
import type { MemoryRow } from './memory-files'
import { noteRoot, readNote, statNote } from './notes-file'
import type { Stamp } from './notes-file'
import { openLink, openWanted } from './tab-file'
import { fillPath } from './tab-notes'

type State = ListState & { view: 'cards' | 'reader'; path?: string; text?: string; stamp?: Stamp; laid?: { text: string; width: number; rows: MdRow[] }; readTop: number; root?: string; folder?: string; cards?: MemoryRow[]; index?: Stamp; loading?: Promise<void> }

const fresh = (): State => ({ view: 'cards', readTop: 0, search: '', searchN: 0, searching: false, sortBy: 'time', sortDesc: true, top: 0, taking: false })
// Module state outlives a mount; tests reset it through resetMemory.
let state = fresh()

export function resetMemory(): void {
  state = fresh()
}

export function leaveMemorySearch(element: string | undefined): boolean {
  return state.view === 'cards' && leaveSearch(state, 'memory', element)
}

export function leaveMemory(): void {
  state.view = 'cards'
  state.readTop = 0
}

async function openMemory($: EngineInterface, path: string): Promise<boolean> {
  const st = state
  const read = await readNote($, path)
  if (!read) return false
  Object.assign(st, { view: 'reader', path, text: read.text, stamp: read.stamp, readTop: 0 })
  $.ui.invalidate('ui.render')
  return true
}

function goCards($: EngineInterface): void {
  leaveMemory()
  $.ui.invalidate('ui.render')
}

export async function memoryTick($: EngineInterface): Promise<void> {
  const st = state
  if (!st.folder) return
  if (st.view === 'reader' && st.path) {
    const now = await statNote($, st.path)
    if (!now) leaveMemory()
    else if (now.mtimeMs !== st.stamp?.mtimeMs || now.size !== st.stamp?.size) {
      const read = await readNote($, st.path)
      if (read) Object.assign(st, { text: read.text, stamp: read.stamp })
    }
  }
  st.cards = await listMemories($, st.folder, st.cards ?? [])
  st.index = await statNote($, `${st.folder}/MEMORY.md`)
  await redrawPane($)
}

export async function draw($: EngineInterface, ctx: TabCtx): Promise<TabDraw> {
  const { Box } = ctx.el
  const st = state
  st.loading ??= (async () => {
    st.root = await noteRoot($)
    st.folder = await memoryFolder($, st.root)
    st.cards = await listMemories($, st.folder)
    st.index = await statNote($, `${st.folder}/MEMORY.md`)
  })().catch(e => {
    st.loading = undefined
    throw e
  })
  await st.loading
  openWanted($, ctx, 'Memory', path => openMemory($, path))
  const rows = Math.max(0, ctx.props.scroll.bodyRows)
  if (st.view === 'reader' && st.text !== undefined) return reader($, ctx, st)
  const list = await cardList($, ctx, st, {
    prefix: 'memory',
    title: 'Memory',
    cards: (st.cards ?? []).map(m => ({ ...m, id: m.file, hay: [m.name, m.description, m.type ?? '', m.text], desc: m.description, tag: m.type })),
    empty: { title: 'No memories yet', lines: ['Claude saves what it learns here.'] },
    noMatch: query => `No memory matches "${query}".`,
    onOpen: path => openMemory($, path),
    onFill: path => fillPath($, path),
    onIndex: st.index ? () => openMemory($, `${st.folder}/MEMORY.md`) : undefined,
  })
  return {
    body: (
      <Box flexDirection="column" height={rows} flexShrink={0}>
        {list.body}
      </Box>
    ),
    zones: [{ tab: 'Memory', kind: 'list', from: 4, to: 4 + list.room, offset: ctx.props.scroll.offset, wheel: list.wheel }],
    trace: { tab: 'Memory' },
    rules: [1],
  }
}

async function reader($: EngineInterface, ctx: TabCtx, st: State): Promise<TabDraw> {
  const { Box, Button, Text } = ctx.el
  const rows = Math.max(0, ctx.props.scroll.bodyRows)
  const basic = await basicGlyphs($)
  const W = ctx.props.bodyColumns - 2 * PAD
  const backGlyph = basic ? '‹' : String.fromCharCode(0xea9b)
  if (st.laid?.text !== st.text || st.laid?.width !== W) st.laid = { text: st.text!, width: W, rows: mdRows(st.text!, W - 1, TABLE_FIT, cellsOf) }
  const all = st.laid!.rows
  const room = Math.max(0, rows - 4)
  const top = Math.max(0, Math.min(st.readTop, all.length - room))
  st.readTop = top
  const below = Math.max(0, all.length - top - room)
  const setTop = (to: number) => {
    st.readTop = Math.max(0, Math.min(to, all.length - room))
    return redrawPane($)
  }
  const blank = (key: string) => (
    <Box key={`${key}-row`} flexShrink={0}>
      <Text> </Text>
    </Box>
  )
  const file = st.path!.split('/').pop()!
  const name = (st.cards ?? []).find(c => c.path === st.path)?.name ?? (file === 'MEMORY.md' ? 'Index' : file.replace(/\.md$/, ''))
  // Room beside the wider edge button and a 2-cell gap, on both sides, so the title stays centred.
  const edge = cellsOf('@ mention') + 2
  const body = [
    <Box key="memory:head" height={1} flexShrink={0}>
      <Box key="memory:title" width={W} justifyContent="center">
        <Text bold color={HUD.label}>{cutLine(name, Math.max(1, W - 2 * edge))}</Text>
      </Box>
      <Box position="absolute" top={0} left={0}>
        <Button plain key="memory:back" onPress={() => goCards($)}>
          <Text color="claude">{` ${backGlyph} `}</Text>
        </Button>
      </Box>
      <Box position="absolute" top={0} right={0}>
        <Button plain key="memory:mention" onPress={() => void fillPath($, st.path!)}>
          <Text color={HUD.action}>@ mention</Text>
        </Button>
      </Box>
    </Box>,
    <Box key="memory:rule" marginX={-PAD}>
      <Text color="promptBorder">{'─'.repeat(W + 2 * PAD)}</Text>
    </Box>,
    top > 0 ? cue(ctx.el, W, 'memory:up', '↑', top, () => setTop(0)) : blank('memory:up'),
    <Box key="memory:read" height={room} flexShrink={0} flexDirection="column" overflow="hidden">
      {mdView(ctx.el, all.slice(top, top + room), undefined, 'm', t => openLink($, ctx, st.path!.slice(0, st.path!.lastIndexOf('/')), t))}
    </Box>,
    below > 0 ? cue(ctx.el, W, 'memory:down', '↓', below, () => setTop(top + Math.max(1, room))) : blank('memory:down'),
  ]
  return {
    body: (
      <Box flexDirection="column" height={rows} flexShrink={0}>
        {body}
      </Box>
    ),
    zones: [{ tab: 'Memory', kind: 'list', from: 3, to: 3 + room, offset: ctx.props.scroll.offset, wheel: by => setTop(st.readTop + by) }],
    trace: { tab: 'Memory' },
    rules: [1],
  }
}
