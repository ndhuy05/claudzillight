import type { EngineInterface } from 'claude-code'
import { HUD, PAD, TABLE_LINE, basicGlyphs, emptyNote, redrawPane } from './kit'
import type { Els, TabCtx } from './kit'
import type { NoteRow } from './notes-file'
import { cellsOf } from './explorer-layout'
import { ageText } from './explorer-recent'
import { fnv1a } from './git-data'
import { capWidth, escapeSent, fitField, host, paneBase, seedOf } from './tab-file'

export type ListState = { search: string; searchN: number; searching: boolean; sortBy: 'time' | 'name'; sortDesc: boolean; top: number; taking: boolean; grouped?: boolean; open?: string[]; shut?: string[] }
export type CardRow = NoteRow & { id?: string; hay?: string[]; desc?: string; tag?: string }
export type CardListOptions = {
  prefix: 'notes' | 'memory'
  title: string
  cards: CardRow[]
  empty: { title: string; lines: string[] }
  noMatch: (query: string) => string
  onOpen: (path: string) => unknown
  onFill: (path: string) => unknown
  onDelete?: (row: CardRow) => unknown
  onNew?: () => unknown
  onIndex?: () => unknown
}

const CARD = 4

// At rest the search is a button: an autoFocus field would take every click on blank space, and a field takes no click itself.
// The press opens the field and asks for the keys, as Explorer's takeKeys does.
async function takeSearch($: EngineInterface, st: ListState, prefix: string): Promise<void> {
  st.searching = true
  st.taking = true
  try {
    await redrawPane($).catch(() => undefined)
    await $.ui.open({ ...paneBase, ...host, ...(escapeSent.value && { closeOnEscape: true as const }), focus: true }).catch(() => undefined)
    await $.ui.focus({ requestId: host.id, key: `${prefix}:search:${st.searchN}` }).catch(() => undefined)
  } finally {
    st.taking = false
  }
}

// The ring moving off the search closes the field into its button; it would not take a click back.
// Not while the field takes the keys: the pressed ‹ leaves the list, and the ring falling off it is no move.
export function leaveSearch(st: ListState, prefix: string, element: string | undefined): boolean {
  if (st.taking || !st.searching || !element || element.startsWith(`${prefix}:search`)) return false
  st.searching = false
  return true
}

// Each item's first row, then the row after the last one.
const startsOf = (heights: readonly number[]): number[] => heights.reduce((at, h) => (at.push(at.at(-1)! + h), at), [0])

// `heights`: the rows of each card or heading; `top`: the viewport's first row in the list; `rows`: its height.
// `above` and `below` count cut items too.
export function cardWindow(heights: readonly number[], top: number, rows: number): { top: number; full: number; above: number; below: number } {
  const starts = startsOf(heights)
  const at = Math.max(0, Math.min(top, starts.at(-1)! - rows))
  const above = heights.filter((_, i) => starts[i]! < at).length
  const below = Math.min(heights.length - above, heights.filter((_, i) => starts[i + 1]! > at + rows).length)
  return { top: at, full: heights.length - above - below, above, below }
}

export function cutLine(text: string, width: number): string {
  if (cellsOf(text) <= width) return text
  let head = ''
  for (const ch of text) {
    if (cellsOf(head + ch) > width - 1) break
    head += ch
  }
  return `${head}…`
}

function matchPreview(row: CardRow, query: string, width: number): string {
  const lines = row.text.split('\n')
  const q = query.toLowerCase()
  const hit = q ? lines.find(l => l.toLowerCase().includes(q)) : undefined
  if (hit === undefined) return cutLine(row.desc ?? lines.find(l => l.trim()) ?? '', width)
  const at = hit.toLowerCase().indexOf(q)
  return cutLine(at + q.length >= width ? `…${hit.slice(Math.max(0, at - 12))}` : hit, width)
}

// The rule runs over both margins to the rail; left out of `rules`, so the rail does not join it.
export function cue(el: Els, W: number, key: string, arrow: string, n: number, press: () => void): JSX.Element {
  const { Box, Button, Text } = el
  const mid = ` ${n} more `
  const fill = Math.max(0, W + 2 * PAD - 2 - mid.length)
  return (
    <Box key={`${key}-row`} flexShrink={0} marginX={-PAD}>
      <Text color={TABLE_LINE}>{'╌'.repeat(Math.floor(fill / 2))}</Text>
      {/* The press covers the label. A Box makes it a card Button, which keeps a column for its pointer bar: that column is
          the label's leading space, under a cover. */}
      <Box flexShrink={0}>
        <Button plain key={key} onPress={press}>
          <Box key={`${key}:label`}>
            <Text hover={{ color: 'claude', bold: true }}>{arrow}</Text>
            <Text> </Text>
            <Text color="claude" hover={{ bold: true }}>{String(n)}</Text>
            <Text hover={{ color: 'claude', bold: true }}>{' more '}</Text>
          </Box>
        </Button>
        <Box key={`${key}:cover`} position="absolute" top={0} left={0} width={1}>
          <Text> </Text>
        </Box>
      </Box>
      <Text color={TABLE_LINE}>{'╌'.repeat(Math.ceil(fill / 2))}</Text>
    </Box>
  )
}

export async function cardList($: EngineInterface, ctx: TabCtx, st: ListState, opts: CardListOptions): Promise<{ body: JSX.Element[]; room: number; wheel: (by: number) => Promise<unknown> }> {
  const { Box, Button, Input, Text } = ctx.el
  const { prefix, cards } = opts
  const rows = Math.max(0, ctx.props.scroll.bodyRows)
  const basic = await basicGlyphs($)
  const W = ctx.props.bodyColumns - 2 * PAD
  const trash = basic ? 'x' : String.fromCharCode(0xea81)
  const now = await $.clock.now()
  // One blank cell, the frame and one pad space on each side: the tab's columns minus 6.
  const inner = Math.max(1, ctx.props.bodyColumns - 6)
  const side = (text: any) => (
    <Text>
      <Text color="promptBorder">│ </Text>
      {text}
      <Text color="promptBorder"> │</Text>
    </Text>
  )
  const q = st.search.toLowerCase()
  const order = (a: CardRow, b: CardRow) => (st.sortBy === 'time' ? a.stamp.mtimeMs - b.stamp.mtimeMs : a.name.localeCompare(b.name))
  const shown = cards.filter(c => (c.hay ?? [c.name, c.text]).some(h => h.toLowerCase().includes(q))).sort((a, b) => (st.sortDesc ? order(b, a) : order(a, b)))
  const tagged = cards.some(c => c.tag)
  const grouped = !!st.grouped && tagged
  const groupOf = (c: CardRow) => c.tag ?? 'other'
  // A search opens every group, apart from those folded during it; `open` keeps the folds it goes back to.
  const folds = st.search ? 'shut' : 'open'
  const isOpen = (group: string) => !!st[folds]?.includes(group) !== !!st.search
  const groups = grouped ? [...new Set(shown.map(groupOf))].sort((a, b) => Number(a === 'other') - Number(b === 'other') || a.localeCompare(b)) : []
  const items: Array<CardRow | { group: string; n: number }> = !grouped
    ? shown
    : groups.flatMap(group => {
        const mine = shown.filter(c => groupOf(c) === group)
        return [{ group, n: mine.length }, ...(isOpen(group) ? mine : [])]
      })
  // The first heading keeps a blank row under the sort row.
  const gapOf = (group: string) => (group === groups[0] ? 1 : 0)
  const heights = items.map(x => ('group' in x ? 1 + gapOf(x.group) : CARD))
  const starts = startsOf(heights)
  const firstCard = items.find((x): x is CardRow => !('group' in x))
  // The arrow flips the order; the key switches time and name, each starting in its natural order: newest first, A to Z.
  const sortBy = (key: 'time' | 'name', desc: boolean) => {
    Object.assign(st, { sortBy: key, sortDesc: desc, top: 0 })
    void redrawPane($)
  }
  // No notes to find: the search row hides and the list area takes its row.
  const bare = cards.length === 0
  const room = Math.max(0, rows - (bare ? 4 : 5))
  const win = cardWindow(heights, st.top, room)
  st.top = win.top
  const setTop = (to: number) => {
    st.top = Math.max(0, Math.min(to, starts.at(-1)! - room))
    return redrawPane($)
  }
  const blank = (key: string) => (
    <Box key={`${key}-row`} flexShrink={0}>
      <Text> </Text>
    </Box>
  )
  const searchKey = `${prefix}:search:${st.searchN}`
  // Off the keys the field closes into its button, which takes a click; not mid-take, while the keys are on their way to it.
  if (st.searching && !ctx.props.isFocused && !st.taking) st.searching = false
  const typing = st.searching && ctx.props.isFocused
  const lead = `${basic ? '/' : String.fromCharCode(0xea6d)} `
  const across = W - cellsOf(lead)
  const with_ = `${prefix === 'memory' ? 'memories' : prefix} with `
  const label = !st.search ? 'type to find ' : cellsOf(st.search) > across - cellsOf(with_) - 9 ? '' : with_
  const head = lead + label
  // Typing, the caret marks mid-row while the field is empty, then the middle of the typed text does; the row stops at the right edge.
  // At rest no caret or Enter hint draws, so the text centres alone.
  const rest = Math.floor((W - cellsOf((head + st.search).trimEnd())) / 2)
  const typed = cellsOf(st.search)
  const anchored = Math.min(Math.floor(W / 2) - cellsOf(head) - Math.floor(Math.max(0, typed - 1) / 2), W - (cellsOf(head) + typed + 5 + 'open'.length))
  // The items any row of which shows.
  const from = heights.filter((_, i) => starts[i + 1]! <= win.top).length
  const to = heights.filter((_, i) => starts[i]! < win.top + room).length
  // The whole row presses, as the search row's does.
  const heading = (group: string, n: number) => {
    const name = ` ${isOpen(group) ? '▾' : '▸'} ${cutLine(group, Math.max(1, W - cellsOf(String(n)) - 5))}`
    return (
      <Box key={`${prefix}:group:${group}-item`} flexDirection="column" flexShrink={0}>
        {/* Outside the heading's row, so it takes no hover or press. */}
        {gapOf(group) > 0 && blank(`${prefix}:gap`)}
        <Box key={`${prefix}:group:${group}-row`} flexShrink={0}>
          <Button
            plain
            key={`${prefix}:group:${group}`}
            onPress={() => {
              const was = st[folds] ?? []
              st[folds] = was.includes(group) ? was.filter(g => g !== group) : [...was, group]
              void redrawPane($)
            }}
          >
            <Box width={W}>
              <Text hover={{ color: 'claude', bold: true }}>{name.padEnd(name.length + Math.max(1, W - 1 - cellsOf(name) - cellsOf(String(n))))}</Text>
              <Text color="claude" hover={{ bold: true }}>{`${n} `}</Text>
            </Box>
          </Button>
          <Box position="absolute" top={0} left={0} width={1}>
            <Text> </Text>
          </Box>
        </Box>
      </Box>
    )
  }
  const edge = (l: string, r: string) => <Text color="promptBorder">{`${l}${'─'.repeat(inner + 2)}${r}`}</Text>
  const body = [
    <Box key={`${prefix}:head`} height={1} flexShrink={0}>
      <Box key={`${prefix}:title`} width={W} justifyContent="center">
        <Text bold color={HUD.label}>{opts.title}</Text>
      </Box>
      {/* The note view's back button, empty and inert: the focus ring its press leaves stays here, not on + new. */}
      <Box position="absolute" top={0} left={0}>
        <Button plain key={`${prefix}:back`} onPress={() => undefined}><Text>{''}</Text></Button>
      </Box>
      {opts.onNew && (
        <Box position="absolute" top={0} right={0}>
          <Button plain key={`${prefix}:new`} onPress={() => void opts.onNew!()}>
            <Text color={HUD.action}>+ new</Text>
          </Button>
        </Box>
      )}
      {opts.onIndex && (
        <Box position="absolute" top={0} right={0}>
          <Button plain key={`${prefix}:index`} onPress={() => void opts.onIndex!()}>
            <Text color={HUD.action}>index</Text>
          </Button>
        </Box>
      )}
    </Box>,
    <Box key={`${prefix}:rule`} marginX={-PAD}>
      <Text color="promptBorder">{'─'.repeat(W + 2 * PAD)}</Text>
    </Box>,
    !bare && (
      <Box key={`${prefix}:search`} justifyContent="flex-start" flexShrink={0}>
        {st.searching && <Text>{' '.repeat(Math.max(0, typing ? anchored : rest))}</Text>}
        {st.searching && <Text>{lead}</Text>}
        {st.searching && <Text color={HUD.faint}>{label}</Text>}
        {st.searching && (
          <Box width={capWidth(st.search, 'open', across - (st.search ? cellsOf(label) : 0))} flexShrink={0}>
            <Input key={searchKey} value={seedOf(searchKey, st.search)} submitLabel="open" autoFocus onInput={v => ((st.search = fitField($, v, across - 9, st.search, () => st.searchN++)), (st.top = 0), (st.shut = []), void redrawPane($))} onSubmit={() => (firstCard ? void opts.onOpen(firstCard.path) : undefined)} />
          </Box>
        )}
        {!st.searching && (
          // The whole row presses. Out into the left pad, as a card: the Box makes it a card Button, which keeps the pad's
          // column for its pointer bar; the cover hides the bar.
          <Box marginLeft={-PAD} flexShrink={0}>
            <Button plain key={`${prefix}:search-open`} onPress={() => void takeSearch($, st, prefix)}>
              <Box key={`${prefix}:search-open:row`} width={W}>
                <Text>{' '.repeat(Math.max(0, rest))}</Text>
                {/* Each piece lights in one accent while the row is hovered, as kit's press rows do. */}
                <Text hover={{ color: 'claude', bold: true }}>{lead}</Text>
                <Text color={HUD.faint} hover={{ color: 'claude', bold: true }}>{label}</Text>
                <Text hover={{ color: 'claude', bold: true }}>{st.search}</Text>
                {/* A press lands only on drawn cells, so blanks fill the rest of the row. */}
                <Text>{' '.repeat(Math.max(0, W - Math.max(0, rest) - cellsOf(head + st.search)))}</Text>
              </Box>
            </Button>
            <Box key={`${prefix}:search-open:cover`} position="absolute" top={0} left={0} width={1}>
              <Text> </Text>
            </Box>
          </Box>
        )}
      </Box>
    ),
    win.above > 0 ? (
      cue(ctx.el, W, `${prefix}:up`, '↑', win.above, () => setTop(0))
    ) : shown.length > 0 ? (
      <Box key={`${prefix}:up-row`} flexShrink={0} justifyContent="space-between">
        <Box>
          {/* Each goes bold on its own hover. */}
          <Button plain key={`${prefix}:sort-dir`} hover={{ scope: `${prefix}:sort-dir` }} onPress={() => sortBy(st.sortBy, !st.sortDesc)}>
            <Text color="claude" hover={{ scope: `${prefix}:sort-dir`, bold: true }}>{st.sortDesc ? ' ↓ ' : ' ↑ '}</Text>
          </Button>
          <Button plain key={`${prefix}:sort-key`} hover={{ scope: `${prefix}:sort-key` }} onPress={() => (st.sortBy === 'time' ? sortBy('name', false) : sortBy('time', true))}>
            <Text color="claude" hover={{ scope: `${prefix}:sort-key`, bold: true }}>{st.sortBy}</Text>
          </Button>
          {tagged && (
            <Box marginX={1}>
              <Text color={HUD.faint}>·</Text>
            </Box>
          )}
          {tagged && (
            <Button plain key={`${prefix}:group`} hover={{ scope: `${prefix}:group` }} onPress={() => (Object.assign(st, { grouped: !grouped, top: 0 }), void redrawPane($))}>
              <Text color={grouped ? 'claude' : HUD.faint} hover={{ scope: `${prefix}:group`, color: 'claude', bold: true }}>group</Text>
            </Button>
          )}
        </Box>
        {/* A query lights the count: the number in claude, the word in the text colour. */}
        {st.search ? (
          <Box>
            <Text color="claude">{String(shown.length)}</Text>
            <Text>{' total'}</Text>
          </Box>
        ) : (
          <Text color={HUD.faint}>{`${shown.length} total`}</Text>
        )}
      </Box>
    ) : (
      blank(`${prefix}:up`)
    ),
    // Out into the left pad: a card Button keeps its bar column there.
    <Box key={`${prefix}:list`} marginLeft={-PAD} height={room} flexShrink={0} flexDirection="column" overflow="hidden">
      {shown.length === 0 && (
        // The card centres on the whole body, as History's does: up past the title, rule and blank row above the list.
        <Box key={`${prefix}:empty`} paddingLeft={PAD} flexDirection="column" flexShrink={0} marginTop={bare ? -3 : 0}>
          {bare ? (
            emptyNote(
              ctx.el,
              rows,
              opts.empty.title,
              ...opts.empty.lines.map(l => <Text color={HUD.faint}>{l}</Text>),
            )
          ) : (
            <Text color={HUD.faint}>{opts.noMatch(st.search)}</Text>
          )}
        </Box>
      )}
      {/* Scrolled by rows: the list starts at the top card and moves up by the rows cut off it. */}
      <Box key={`${prefix}:rows`} marginTop={(starts[from] ?? 0) - win.top} flexShrink={0} flexDirection="column">
      {items.slice(from, to).map((card, i) => {
        if ('group' in card) return heading(card.group, card.n)
        const id = card.id ?? card.name
        const age = ageText(card.stamp.mtimeMs, now)
        const tag = card.tag && !grouped ? `${card.tag}  ` : ''
        const name = cutLine(card.name, Math.max(1, inner - cellsOf(tag) - cellsOf(age) - 1))
        const first = matchPreview(card, st.search, inner)
        const scope = `${prefix}:hover:${fnv1a(id)}`
        return (
          <Box key={`${prefix}:clip:${id}`} flexDirection="column" height={Math.min(CARD, win.top + room - starts[from + i]!)} flexShrink={0} overflow="hidden" hover={{ scope }}>
            {/* A Box inside makes it a card Button: the pointer bars its left column, which the cover hides, instead of inverting it. */}
            <Button plain key={`${prefix}:card:${id}`} onPress={() => void opts.onOpen(card.path)}>
              <Box>
                <Text>
                  {edge('╭', '╮')}
                  {'\n'}
                  {side(
                    <Text>
                      <Text bold>{name}</Text>
                      <Text>{' '.repeat(Math.max(1, inner - cellsOf(name) - cellsOf(tag) - cellsOf(age)))}</Text>
                      {tag ? <Text color={HUD.faint}>{tag}</Text> : null}
                      <Text color={HUD.faint}>{age}</Text>
                    </Text>,
                  )}
                  {'\n'}
                  {side(
                    <Text>
                      <Text color={HUD.faint}>{first}</Text>
                      <Text>{' '.repeat(Math.max(0, inner - cellsOf(first)))}</Text>
                    </Text>,
                  )}
                </Text>
              </Box>
            </Button>
            <Box flexShrink={0}>
              <Box width={1} flexGrow={1} height={1} overflow="hidden">
                <Button plain key={`${prefix}:card:${id}:fill`} onPress={() => void opts.onOpen(card.path)}>
                  <Box>
                    <Text color="promptBorder">{`╰${'─'.repeat(inner + 1)}`}</Text>
                  </Box>
                </Button>
              </Box>
              <Box key={`${prefix}:card:${id}:edge`} display="none" hover={{ scope, display: 'flex' }}>
                <Button plain key={`${prefix}:card:${id}:at`} onPress={() => void opts.onFill(card.path)}>
                  <Text color={HUD.action}>{' @ '}</Text>
                </Button>
                {opts.onDelete && <Text color="promptBorder">│</Text>}
                {opts.onDelete && (
                  <Button plain key={`${prefix}:card:${id}:trash`} onPress={() => void opts.onDelete!(card)}>
                    <Text color="error">{` ${trash} `}</Text>
                  </Button>
                )}
              </Box>
              <Text color="promptBorder">─╯</Text>
            </Box>
            <Box key={`${prefix}:card:${id}:cover`} position="absolute" top={0} left={0} width={1} height={CARD}>
              <Text>{Array(CARD).fill(' ').join('\n')}</Text>
            </Box>
          </Box>
        )
      })}
      </Box>
    </Box>,
    win.below > 0 ? cue(ctx.el, W, `${prefix}:down`, '↓', win.below, () => setTop(win.top + (starts[win.above + win.full]! - starts[win.above]! || heights[from]!))) : blank(`${prefix}:down`),
  ]
  return { body: body as JSX.Element[], room, wheel: by => setTop(st.top + by) }
}
