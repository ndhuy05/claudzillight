import type { ClientModule, ClientSurface, JsonValue } from 'claude-code'

import { live, pending as pendingRows, shown as shownValue, step } from './settings-keys'
import type { Input, State } from './settings-keys'
import { block, choiceAt, footer, header, HINTS, CARD, cardPlacement, cardWidth, DETAIL_LABEL_W, detailRows, entries, FOOTER, isPending, rowLayout, scrollReveal, valueColOf, wrapLines } from './settings-layout'
import type { BodyProps, Entry, Span, View } from './settings-layout'
import type { Row, Section } from './settings-model'

// `hover`: the row and choice under the pointer since its last move; a key clears it, so one row is lit at a time.
// `card`: the section whose title name is under the pointer; its card shows only then, never while over the card.
// `wheelSeq`: the last props.wheel the window took.
export type S = State & { hover?: { row: string; choice?: number }; card?: string; wheelSeq?: number; keySeq?: number }

const OWN = { claude: 'claude', text: 'text', plain: undefined, warning: 'warning', success: 'success' } as const

const viewOf = (row: Row, views: Record<string, View>): View => views[row.path] ?? { value: row.default, from: 'default', start: row.default, writes: '', link: '' }
const valueText = (v: unknown) => (v === true ? 'on' : v === false ? 'off' : String(v))

const Body = (props: BodyProps, surface: ClientSurface<S>) => {
  const { Box, Text, Link } = surface.elements
  const { palette, views, split } = props
  const all = entries(props.rows)
  const { left, width } = block(surface.columns)
  const column = valueColOf(props.rows, width)
  const first = props.rows[0]
  const init: S = { sel: first ? first.path : '', off: 0, seq: props.ack, edits: [], note: null, wheelSeq: props.wheel.seq, keySeq: props.keys.seq }
  const current = (): S => live(surface.state ?? init, props.ack) as S
  const height = Math.max(1, Math.min(split, all.length))
  const clampOff = (n: number) => Math.min(Math.max(0, all.length - height), Math.max(0, n))
  let state = current()
  // The row and choice drawn at body cell (x, y) of the window from `o`. Blanks hold a number's ‹ › cells, so the
  // selected look does not move a choice.
  const pointedAt = (o: number, x: number, y: number, st: S) => {
    const entry = y >= 2 && y < 2 + height ? all[o + y - 2] : undefined
    if (entry?.kind !== 'row') return undefined
    const lay = rowLayout(entry.row, { value: shownValue(entry.row.path, props, st), start: viewOf(entry.row, views).start, selected: false, pending: false }, width, column)
    return { row: entry.row.path, choice: choiceAt(lay, x - left) }
  }
  // Kept from the first draw, so no wheel tick waits on a first key or move; each new tick moves the window once.
  if (surface.state === undefined || props.wheel.seq !== state.wheelSeq) {
    if (props.wheel.seq !== state.wheelSeq) {
      const off = clampOff(state.off + props.wheel.by)
      const at = props.wheel.at
      // The rows moved under a still pointer: light the one now under it, as a move would.
      const hover = at ? (pointedAt(off, at.column, at.row, state) ?? (state.hover && { row: state.hover.row })) : state.hover
      state = { ...state, off, wheelSeq: props.wheel.seq, hover }
    }
    surface.setState(state)
  }
  // Only a key pulls the selection into view (apply), so the wheel still moves the list.
  const off = clampOff(state.off)
  const shown = all.slice(off, off + height)
  const rowsIn = (es: Entry[]) => es.filter(e => e.kind === 'row').length
  const [above, below] = [rowsIn(all.slice(0, off)), rowsIn(all.slice(off + height))]
  // The lit row: the pointer's after a hover, else the selected one.
  const sel = props.rows.find(r => r.path === (state.hover?.row ?? state.sel))
  const colour = (s: Span['style']) => (s === 'label' ? palette.label : s === 'faint' ? palette.faint : s === 'muted' ? palette.muted : s === 'fix' ? palette.fix : OWN[s])
  // The selected look: the key row, or after a hover only a number whose value is under the pointer.
  const looksSelected = (row: Row, st: S) =>
    st.hover ? st.hover.row === row.path && st.hover.choice !== undefined && row.kind === 'number' : row.path === st.sel

  const advance = (st: S, input: Input): S => {
    // A key starts from the lit row: after a hover, that is the pointer's.
    const base = !st.hover ? st : { ...st, sel: st.hover.row }
    const next = step(props, base, input)
    const at = all.findIndex(x => x.kind === 'row' && x.row.path === next.sel)
    return { ...base, ...next, hover: 'click' in input ? st.hover : undefined, off: at < 0 ? next.off : scrollReveal(all, st.off, at, height) }
  }
  const apply = (st: S, input: Input) => {
    const to = advance(st, input)
    surface.setState(to)
    if (to.edits.length) surface.post({ edits: to.edits as unknown as JsonValue })
  }
  // The hook's keys, as it sends the wheel: the pane's ring, not this Client, held them.
  if (props.keys.seq !== state.keySeq) {
    const before = state.edits.length
    // A smaller seq than the one seen is the hook's counter restarting (a plugin reload): none of those keys are old.
    const seen = props.keys.seq < (state.keySeq ?? 0) ? 0 : (state.keySeq ?? 0)
    for (const k of props.keys.list) if (k.seq > seen) state = advance(state, k.input === 'enter' || k.input === 'space' ? { key: k.input } : { dir: k.input })
    state = { ...state, keySeq: props.keys.seq }
    surface.setState(state)
    if (state.edits.length > before) surface.post({ edits: state.edits as unknown as JsonValue })
  }
  surface.onKey(ev => {
    // While the list holds the keys, the Chat binding for alt+s does not fire: the pane closes itself.
    if (ev.meta && ev.key === 's') { surface.post({ close: true, edits: current().edits as unknown as JsonValue }); return }
    if (ev.ctrl || ev.meta) return
    const dir = ev.key === 'up' || ev.key === 'down' || ev.key === 'left' || ev.key === 'right' ? ev.key : undefined
    if (dir) apply(current(), { dir })
    else if (ev.key === 'return') apply(current(), { key: 'enter' })
    else if (ev.key === ' ') apply(current(), { key: 'space' })
  })
  surface.onPointer(e => {
    const st = current()
    const entry = e.y >= 2 && e.y < 2 + height ? all[off + e.y - 2] : undefined
    // Laid out as drawn, so a number's ‹ › stay under the pointer once shown.
    const choiceOf = (row: Row) =>
      choiceAt(rowLayout(row, { value: shownValue(row.path, props, st), start: viewOf(row, views).start, selected: looksSelected(row, st), pending: false }, width, column), e.x - left)
    if (e.type === 'down' && e.button === 'left' && entry?.kind === 'row') {
      // The click is where the pointer is, even when no move came first (the wheel moved the rows under it).
      const choice = choiceOf(entry.row)
      apply({ ...st, hover: { row: entry.row.path, choice } }, { click: { row: entry.row.path, choice } })
    } else {
      if (e.type !== 'enter' && e.type !== 'move' && e.type !== 'leave') return
      const inside = e.type !== 'leave'
      // Off the rows the last hovered row stays lit, without its choice.
      const hover = inside && entry?.kind === 'row' ? { row: entry.row.path, choice: choiceOf(entry.row) } : st.hover && { row: st.hover.row }
      const card = inside && entry?.kind === 'title' && e.x >= left && e.x < left + entry.section.length ? entry.section : undefined
      if (hover?.row !== st.hover?.row || hover?.choice !== st.hover?.choice || card !== st.card) surface.setState({ ...st, hover, card })
    }
  })

  const rule = <Text color="promptBorder">{'─'.repeat(width)}</Text>

  // Drawn last in the root Box: a later sibling row would paint over a card inside the title's Box.
  const cards: JSX.Element[] = []
  const titleBox = (section: Section, at: number) => {
    if (state.card === section) {
      const lines = wrapLines(CARD[section], Math.floor(width * 0.75) - 4)
      const up = cardPlacement(2 + at, lines.length, surface.rows > 0 ? surface.rows : 2 + height) === 'above'
      cards.push(
        <Box position="absolute" top={2 + at + (up ? -(lines.length + 2) : 1)} left={0} width={cardWidth(lines, width)} flexDirection="column" borderStyle="round" borderColor="promptBorder" backgroundColor={palette.card} paddingX={1}>
          {lines.map((l, i) => <Text key={`c${i}`}>{l}</Text>)}
        </Box>,
      )
    }
    return (
      <Box key={`t:${section}`} height={1}>
        <Text bold color={palette.label}>{section}</Text>
      </Box>
    )
  }

  // A row as the person sees it: an edit the hook has not acknowledged shows at once.
  const seen = (row: Row): View => ({ ...viewOf(row, views), value: shownValue(row.path, props, state) })

  const rowBox = (row: Row) => {
    const view = seen(row)
    const selected = looksSelected(row, state)
    const lay = rowLayout(row, { value: view.value, start: view.start, selected, pending: isPending(row, view) }, width, column)
    const pointed = state.hover?.row === row.path ? state.hover.choice : undefined
    let col = 0
    const parts: JSX.Element[] = []
    lay.spans.forEach((s, i) => {
      if (s.col > col) parts.push(<Text key={`g${i}`}>{' '.repeat(s.col - col)}</Text>)
      const hot = s.choice !== undefined && s.choice === pointed
      parts.push(<Text key={`s${i}`} color={hot ? 'claude' : colour(s.style)} bold={hot || s.bold || undefined}>{s.text}</Text>)
      col = s.col + s.text.length
    })
    return (
      <Box key={`r:${row.path}`} height={1} width={width} flexShrink={0} {...(row.path === (state.hover?.row ?? state.sel) && { backgroundColor: palette.lit })}>
        {parts}
      </Box>
    )
  }

  const listRow = (e: Entry, i: number) =>
    e.kind === 'title' ? titleBox(e.section as Section, i)
    : e.kind === 'rule' ? <Box key={`u${i + off}`} height={1}>{rule}</Box>
    : e.kind === 'gap' ? <Box key={`p${i + off}`} height={1} />
    : rowBox(e.row)

  const detail: JSX.Element[] = []
  // Where the blank rows sit, so a cut never ends on one.
  const gaps: number[] = []
  const gap = () => { gaps.push(detail.length); detail.push(<Box key={`d:g${gaps.length}`} height={1} />) }
  if (sel) {
    const view = seen(sel)
    const name = sel.path.slice(sel.path.lastIndexOf('.') + 1)
    detail.push(
      <Box key="d:name" height={1} justifyContent="space-between">
        <Text bold>{name}</Text>
        {sel.kind === 'list' ? <Text color={palette.faint}>edit file </Text> : <Text color="claude">{valueText(view.value)} </Text>}
      </Box>,
    )
    gap()
    const lines = wrapLines(sel.description, width, 3)
    lines.forEach((l, i) => detail.push(<Text key={`d:l${i}`} wrap="truncate-end">{l}</Text>))
    if (lines.length) gap()
    detailRows(sel, view, width).forEach((d, i) => {
      if (!d.label) detail.push(<Text key={`d:n${i}`} color={palette.faint} wrap="truncate-end">{d.text}</Text>)
      else {
        const more = /,? ?\+\d+ more$/.exec(d.text)
        const text = d.link ? <Link href={d.link}>{d.text}</Link> : more ? <Text>{d.text.slice(0, more.index)}<Text color={palette.faint}>{more[0]}</Text></Text> : d.text
        detail.push(
          <Text key={`d:${i}`} wrap="truncate-end">
            <Text color={palette.faint}>{d.label.padEnd(DETAIL_LABEL_W)}</Text>
            {text}
          </Text>,
        )
      }
    })
  }
  // A short pane cuts the detail from the bottom, info rows before the description; `…` marks the cut.
  const room = surface.rows > 0 ? surface.rows - 2 - height - 2 : detail.length
  let kept = Math.max(0, room - 1)
  while (kept > 1 && gaps.includes(kept - 1)) kept--
  const fitted = detail.length <= room ? detail : room < 2 ? detail.slice(0, Math.max(0, room)) : [...detail.slice(0, kept), <Text key="d:cut" color={palette.faint}>…</Text>]

  const head = header(width, props.version, pendingRows(props, state).length > 0)
  const message = state.note ?? props.refused ?? (props.saved ? `✓ saved to ${props.saved}` : FOOTER)
  const foot = footer(width, message)
  // The rules around the list carry what it hides, as margin's ruled scroll cue (margin kit.tsx cues): ── ↑ N more ──,
  // the arrow bold in the border colour, the count faint.
  const cue = (arrow: string, n: number) => {
    if (!n) return <Box height={1}>{rule}</Box>
    const mid = ` ${n} more `
    const fill = Math.max(0, width - 2 - mid.length)
    return (
      <Box height={1}>
        <Text color="promptBorder">{`${'─'.repeat(Math.floor(fill / 2))} `}</Text>
        <Text bold color="promptBorder">{arrow}</Text>
        <Text color={palette.faint}>{mid}</Text>
        <Text color="promptBorder">{'─'.repeat(Math.ceil(fill / 2))}</Text>
      </Box>
    )
  }
  const noteColour = state.note || props.refused ? 'warning' : props.saved ? 'success' : palette.faint

  return (
    <Box flexDirection="column" marginLeft={left} width={width} {...(surface.rows > 0 && { height: surface.rows })}>
      <Box height={1} width={width} overflow="hidden">
        <Text bold color={palette.label} wrap="truncate-end">{head.title}</Text>
        {head.notice && <Text color="warning">{' '.repeat(head.col - head.title.length)}{head.notice}</Text>}
        {head.version && <Box flexGrow={1} justifyContent="flex-end"><Text color={palette.label}>{head.version}</Text></Box>}
      </Box>
      {cue('↑', above)}
      {shown.map(listRow)}
      {cue('↓', below)}
      {fitted}
      {/* Takes the rows a short detail leaves, so the footer stays on the last row. */}
      <Box flexGrow={1} />
      {/* The key hints spread over the width when they fit; a note takes the row whole. */}
      {message === FOOTER && FOOTER.length <= width ? (
        <Box height={1} width={width} justifyContent="space-between">
          {HINTS.map(hint => <Text key={hint} color={noteColour}>{hint}</Text>)}
        </Box>
      ) : (
        <Box height={1} width={width} overflow="hidden">
          <Text color={noteColour} wrap="truncate-end">{foot}</Text>
        </Box>
      )}
      {cards}
    </Box>
  )
}

// Row holds `unknown` defaults, which the JsonValue constraint refuses; the hook sends only JSON.
export default Body as unknown as ClientModule<{ readonly [key: string]: JsonValue }, S>
