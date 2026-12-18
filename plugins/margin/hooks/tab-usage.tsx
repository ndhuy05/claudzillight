import { atom, read, update } from 'claude-code'
import type { EngineInterface, SessionContextBreakdown } from 'claude-code'
import { CARD, HUD, card as kitCard, configDir, cues, fit, PAD, SCOPE, USAGE, line, mixHex } from './kit'
import type { RowCtx, TabCtx, TabDraw, Zone } from './kit'
import { wrapLines } from './tab-overview'
import type { Tab } from '../types'
import { printable } from './git-data'
import { barCells, categories, causeRows, dayShort, fmtK, foldRows, gridCounts, pickSplit, splitMenu, windowLabel } from './usage-math'

export type Span = 'session' | 'today' | 'week' | 'month'
export type Split = 'model' | 'agent' | 'session' | 'day'
export type Cause = { cause: 'agents' | 'compaction' | 'cacheReread' | 'chat'; usd: number; note?: string }
export type Row = { key: string; label: string; usd: number; note: string }
// The JSON `cost-trace.mjs usage` prints.
export type UsageJson = { span: Span; causes: Cause[]; total: { usd: number; requests: number; note: string }; unpriced: number; sessionRequests: number; agentsRan: number; splits: Record<Split, Row[]> }
export type UsageState = { at: number; span: Span; split: Split; result?: UsageJson; breakdown?: SessionContextBreakdown; failed: boolean; cache?: Partial<Record<Span, UsageJson>> }

export const usage = atom({ plugin: 'margin', key: 'usage' } as const, { at: 0, span: 'session', split: 'model', failed: false } as UsageState)
// The Breakdown's first shown row, in its own atom: in `usage` each wheel notch would rewrite every cached span.
export const usageTop = atom({ plugin: 'margin', key: 'usageTop' } as const, 0)
// Register's tab atom, by its key: background reads stop once another tab shows.
const shownTab = atom({ plugin: 'margin', key: 'tab' } as const, 'Overview' as Tab)
// Spans the background loop started, failed ones too: a failed month read must not start again after every turn.
const usageTried = atom({ plugin: 'margin', key: 'usageTried' } as const, [] as Span[])

export async function pickUsage($: EngineInterface, change: { span?: Span; split?: Split }): Promise<void> {
  let reread = false
  await update($, usage, s => ((reread = !!change.span && change.span !== s.span), { ...s, ...change }))
  // A new span or split lists from its top.
  if (change.span || change.split) await update($, usageTop, () => 0)
  if (reread) void readUsage($)
}

// Spans with a read running: a turn end must not stack another parse of the same logs.
const reading = new Set<Span>()
// Spans that asked for a read meanwhile: one trailing read keeps the answer from going a turn stale.
const dropped = new Set<Span>()

// Runs the session call and the cost-log subprocess, then writes the store once and only when it changed.
export async function readUsage($: EngineInterface): Promise<void> {
  const { span } = await read($, usage)
  if (reading.has(span)) return void dropped.add(span)
  await readGuarded($, span)
  // Each other span loads once behind the shown one, so its first pick draws at once; later reads keep to the shown span.
  for (const other of SPANS) {
    const s = await read($, usage)
    // This span's read failed: the others would too.
    if (!s.cache?.[span]) return
    if ((await read($, shownTab)) !== 'Usage') return
    if (s.cache[other] || reading.has(other) || (await read($, usageTried)).includes(other)) continue
    await update($, usageTried, t => [...t, other])
    await readGuarded($, other)
  }
}

async function readGuarded($: EngineInterface, span: Span): Promise<void> {
  reading.add(span)
  try {
    await readSpan($, span)
  } finally {
    reading.delete(span)
    if (dropped.delete(span)) void readGuarded($, span)
  }
}

async function readSpan($: EngineInterface, span: Span): Promise<void> {
  const dir = await configDir($).catch(() => '~/.claude')
  const [id, now] = await Promise.all([$.session.id().catch(() => ''), $.clock.now()])
  const [breakdown, out] = await Promise.all([
    $.session.usage({ breakdown: 'summary' }).then(u => u?.context?.breakdown, () => undefined),
    // A cold month read takes minutes; the default 30 s would kill it before the cache is saved.
    $.process.run(['node', `${dir}/hooks/cost-trace.mjs`, 'usage', '--span', span, '--session', id, '--now', String(now), '--root', `${dir}/projects`], { timeoutMs: 600_000 }).catch(() => undefined),
  ])
  let result: UsageJson | undefined
  if (out?.exitCode === 0) {
    try {
      result = JSON.parse(out.stdout)
    } catch {}
  }
  // A month splits into thousands of agents and sessions, and the store moves every byte on each redraw.
  if (result?.splits) result.splits = Object.fromEntries(Object.entries(result.splits).map(([k, rows]) => [k, foldRows(rows, 100)])) as UsageJson['splits']
  const next = (s: UsageState): UsageState => {
    // A newer read of the shown span already landed: this answer is stale. `at` dates the shown result only, so another span's never counts.
    if (s.span === span && s.result?.span === span && s.at > now) return s
    const cache = result ? { ...s.cache, [span]: result } : s.cache
    // A read for a span not shown, one loading behind it or one the user left, fills only its cache.
    const n = s.span === span ? { ...s, at: now, result, breakdown: breakdown ?? s.breakdown, failed: !result, cache } : { ...s, cache }
    return JSON.stringify({ ...n, at: 0 }) === JSON.stringify({ ...s, at: 0 }) ? s : n
  }
  // Checked before the write too: an unchanged answer must not write or redraw the pane.
  const was = await read($, usage)
  if (next(was) === was) return
  await update($, usage, next)
}

const SPANS: Span[] = ['session', 'today', 'week', 'month']

// The status line's ramp, started higher so small shares stay visible.
export function barColour(share: number, ramp: { rampLow: string; rampHigh: string; rampHot: string }): string {
  const x = 0.35 + 0.65 * (share / 100) ** 0.85
  return x < 0.7 ? mixHex(ramp.rampLow, ramp.rampHigh, x / 0.7) : mixHex(ramp.rampHigh, ramp.rampHot, (x - 0.7) / 0.3)
}

const NAME: Record<Cause['cause'], string> = { agents: 'agents', chat: 'chat', cacheReread: 'cache re-read', compaction: 'compaction' }
const GLYPH: Record<string, string> = { free: '□', buffer: '▪' }
// Each label's hover card, as Overview's.
const LABEL_CARD = {
  CONTEXT: 'What fills the context window now, by category',
  SPENT: 'What the picked span cost at API list prices, split by cause',
}

export async function draw($: EngineInterface, ctx: TabCtx): Promise<TabDraw> {
  const { Box, Button, Text } = ctx.el
  const s = await read($, usage)
  const storedTop = await read($, usageTop)
  const b = s.breakdown
  const window = b?.rawMaxTokens ?? 200000
  const colors = { systemTools: USAGE.systemTools, mcpTools: HUD.action, systemPrompt: SCOPE, memory: HUD.label, skills: USAGE.skills, messages: USAGE.model, free: HUD.faint, buffer: USAGE.note }
  const trace = { tab: 'Usage' }
  const rule = (
    <Box marginX={-PAD}>
      <Text color="promptBorder">{'─'.repeat(ctx.props.bodyColumns)}</Text>
    </Box>
  )
  // Content sits 2 cells in from the title and ends 2 before the summaries.
  const content = (rows: JSX.Element[]) => (
    <Box flexDirection="column" paddingX={2}>
      {rows}
    </Box>
  )
  const failedNote = s.failed ? content([<Text color={HUD.faint}>Could not read the cost log.</Text>]) : undefined
  const cats = categories(b?.categories ?? [])
  // No breakdown yet, or one with no tokens to grid: the fixed rows draw with faint blocks for their figures.
  const loading = !b || cats.every(c => !c.tokens)
  const zones: Zone[] = []
  // Body rows of the rules that run up to the rail, as drawn: the rail joins each with ┤.
  const rules: number[] = []
  const wide = ctx.props.bodyColumns - 2 * PAD - 4
  // Grid 23 + glyph 2 + name 8 + gap 2 + figures 12: below it the legend takes the full width and the grid goes.
  const narrow = wide < 47
  const used = cats.filter(c => c.colorKey !== 'free' && c.colorKey !== 'buffer').reduce((n, c) => n + c.tokens, 0)
  const counts: [number | undefined, string][] = [[b?.mcpTools?.length, 'mcp'], [b?.agents?.length, 'agents'], [b?.memoryFiles?.length, 'mem'], [b?.skills?.totalSkills, 'skills']]
  const summary = loading ? (
    <Text color={HUD.faint}>{narrow ? '░░░░ / ░░' : counts.map(([, word]) => `░░ ${word}`).join('  ')}</Text>
  ) : narrow ? (
    <Text>
      <Text color="claude">{fmtK(used)}</Text>
      <Text color={HUD.faint}>{` / ${windowLabel(window)}`}</Text>
    </Text>
  ) : (
    <Text>
      {counts.flatMap(([n, word]) => (n === undefined ? [] : [{ n, word }])).map(({ n, word }, i) => (
        <Text key={word}>
          {i ? '  ' : ''}
          <Text color="claude">{n}</Text>
          <Text color={SCOPE}>{` ${word}`}</Text>
        </Text>
      ))}
    </Text>
  )
  // A span pick shows that span's last read until the new one lands, never another span's figures.
  const r = s.result?.span === s.span ? s.result : s.cache?.[s.span]
  const splits = splitMenu(s.span)
  const splitNow = pickSplit(s.split, splits)
  // The hover scope shows the menu. A Button, so the pointer inverts the chip; a click does nothing more.
  const chipOf = (which: 'span' | 'split', parts: JSX.Element) => (
    <Button key={`usage:${which}`} plain hover={{ scope: `usage:${which}` }} onPress={() => undefined}>
      {parts}
    </Button>
  )
  // The pointer inverts each Text in its own colour: every chip piece takes one while its group is hovered.
  const lit = (which: 'span' | 'split') => ({ scope: `usage:${which}`, color: 'claude' })
  // Drawn as the root's last children: the engine paints later siblings over earlier ones.
  const cards: JSX.Element[] = []
  // Hovered, a label's card opens under it, over the rows below.
  const rc: RowCtx = { el: ctx.el, hover: { acts: {}, spans: {}, lines: {} }, dimmed: false, pointer: { left: null, at: null }, gone: undefined, cards, columns: ctx.props.bodyColumns, cardWidth: Math.floor(ctx.props.bodyColumns * 0.75), up: (at, n) => at + 4 + n > ctx.props.scroll.bodyRows }
  const titleRow = (label: keyof typeof LABEL_CARD, at: number, right?: JSX.Element) => {
    kitCard(rc, `card:u:label:${label}`, at, 'left', ...wrapLines(LABEL_CARD[label], rc.cardWidth - 4).map(l => <Text>{l}</Text>))
    return (
      <Box justifyContent="space-between" gap={2}>
        <Box key={`u:label:${label}`} width={label.length} height={1} hover={{ scope: `card:u:label:${label}` }}>
          <Text bold color={HUD.label}>{label}</Text>
        </Box>
        {right ? <Box flexShrink={0}>{right}</Box> : null}
      </Box>
    )
  }
  const menuOf = (which: 'span' | 'split', top: number, items: string[], now: string, pick: (name: string) => Promise<void>) => (
    <Box
      key={`usage:${which}-card`}
      position="absolute"
      top={top}
      right={-PAD}
      display="none"
      hover={{ scope: `usage:${which}`, display: 'flex' }}
    >
      <Box flexDirection="column" borderStyle="round" borderColor="promptBorder" backgroundColor={CARD} paddingX={1}>
        {items.map(name => (
          <Button key={`usage:${which}:${name}`} plain onPress={() => pick(name)}>
            {/* One Text, so the pointer inverts it in one colour. */}
            <Text color={name === now ? 'claude' : undefined}>{`${name === now ? '● ' : '  '}${name.padEnd(7)}`}</Text>
          </Button>
        ))}
      </Box>
    </Box>
  )
  const chip = chipOf(
    'span',
    <Text>
      <Text color={SCOPE} hover={lit('span')}>
        {'for '}
      </Text>
      <Text color="claude" hover={lit('span')}>
        {s.span}
      </Text>
      <Text color={SCOPE} hover={lit('span')}>
        {' ▾'}
      </Text>
    </Text>,
  )
  const spanMenu = (row: number) => menuOf('span', row + 1, SPANS, s.span, name => pickUsage($, { span: name as Span, split: pickSplit(s.split, splitMenu(name as Span)) }))
  const splitText = (
    <Text>
      <Text color={SCOPE} hover={lit('split')}>
        {'by '}
      </Text>
      <Text color="claude" hover={lit('split')}>
        {splitNow}
      </Text>
      <Text color={SCOPE} hover={lit('split')}>
        {' ▾'}
      </Text>
    </Text>
  )
  const splitChip = chipOf('split', splitText)
  const splitMenuCard = (row: number) => menuOf('split', row + 1, splits, splitNow, name => pickUsage($, { split: name as Split }))
  // `row`: the body row of the SPENT heading, where the span chip sits.
  const spent = (row: number) => {
    const title = titleRow('SPENT', row, chip)
    cards.push(spanMenu(row))
    // The section rule sits right above the SPENT row.
    rules.push(row - 1)
    const head = (
      <Box key="spent-head" flexDirection="column">
        {title}
      </Box>
    )
    // `splitRow`: the body row of the Breakdown title, under the dashed rule.
    const breakdownOf = (splitRow: number, ...rows: (JSX.Element | false)[]) => {
      rules.push(splitRow - 1)
      cards.push(splitMenuCard(splitRow))
      return (
        <Box key="breakdown" flexDirection="column" paddingLeft={2}>
          {/* Past the pane's padding to the rail, which joins it. */}
          <Box marginRight={-PAD}>
            <Text color="promptBorder">{'╌'.repeat(wide + 2 + PAD)}</Text>
          </Box>
          <Box flexDirection="column">
            {line(ctx.el, <Text color={HUD.label}>Breakdown</Text>, splitChip)}
          </Box>
          {rows}
        </Box>
      )
    }
    if (!r && failedNote) return [head, failedNote]
    if (!r) {
      // Before the span's first read. `chat` and the total always have a row; the other causes show only above $0,
      // so one phrase holds their place.
      const nameW = 9
      const dw = 7
      const pw = 5
      // 10 cells stay free for the notes, as a read's rows leave them.
      const room = Math.max(3, wide - nameW - dw - pw - (narrow ? 0 : 10))
      const blocks = (n: number, w = n) => <Text color={HUD.faint}>{'░'.repeat(n).padStart(w)}</Text>
      return [
        head,
        content([
          <Text> </Text>,
          <Text key="chat">
            {'chat'.padEnd(nameW)}
            {blocks(room)}
            {blocks(5, dw)}
            {blocks(3, pw)}
          </Text>,
          <Text key="more" color={HUD.faint}>{fit('adding up agents, cache, compaction…', wide)}</Text>,
          <Text color="promptBorder">{'─'.repeat(nameW + room + dw)}</Text>,
          <Text key="total">
            {'total'.padEnd(nameW)}
            {' '.repeat(room)}
            {blocks(6, dw)}
          </Text>,
          <Text> </Text>,
        ]),
        // After the SPENT row: blank, 2 rows, rule, total, blank, then the dashed rule.
        breakdownOf(row + 8, <Text> </Text>, <Text color={HUD.faint}>{fit('splitting the bill…', wide)}</Text>),
      ]
    }
    const causes = causeRows(r.causes ?? [])
    const total = r.total?.usd ?? 0
    const usd = (v: number) => `$${v.toFixed(2)}`
    // A $0 span keeps its rows, so a new session draws where its first reply will.
    const share = (v: number) => (total ? (v / total) * 100 : 0)
    const pctOf = (v: number) => `${Math.round(share(v))}%`
    const listed = (r.splits?.[splitNow] ?? []).map(x => ({ ...x, label: splitNow === 'day' && 'key' in x ? dayShort(x.key as string) : x.label }))
    const dw = Math.max(...[...causes.map(c => c.usd), ...listed.map(x => x.usd), total].map(v => usd(v).length + 2))
    const totalNote = r!.total.note
    const note = narrow ? 0 : 2 + Math.max(totalNote.length, ...causes.map(c => (c.note ?? '').length), ...listed.map(x => x.note.length))
    // One percent field for both blocks, right-aligned, its widest 2 cells after the dollars.
    const pctMax = Math.max(0, ...[...causes.map(c => c.usd), ...listed.map(x => x.usd)].map(v => pctOf(v).length))
    const pw = 2 + pctMax
    // Labels repeat (agent type, `unnamed`), so the key is the row's own; session titles and agent names come from user text.
    // 13 at most, cut with an ellipsis, so the 15-wide name field keeps its 2-cell gap.
    const labels = listed.map(x => (l => (l.length > 13 ? `${l.slice(0, 12)}…` : l))(printable(x.label)))
    // One name field for both blocks, so their bars line up: 2 past the longest label, at most 15.
    const longest = Math.min(15, 2 + Math.max(...[...causes.map(c => NAME[c.cause]), 'total', ...labels].map(l => l.length)))
    // Narrow: the name field shrinks so the row (name, bar, dollars, percent) fits `wide`, keeping a 3-cell bar when it can.
    const nameW = narrow ? Math.min(longest, Math.max(6, wide - pw - dw - 3)) : longest
    const room = Math.max(1, wide - nameW - pw - dw - note)
    const name = (l: string) => (narrow && l.length > nameW - 1 ? `${l.slice(0, nameW - 2)}…` : l).padEnd(nameW)
    const barRow = (key: string, label: string, v: number, max: number, noteText: string, noteColor: string) => {
      const on = barCells(v, max, room)
      return (
        <Text key={key}>
          {name(label)}
          <Text color={barColour(share(v), USAGE)}>{'━'.repeat(on)}</Text>
          {' '.repeat(room - on)}
          {usd(v).padStart(dw)}
          <Text color={SCOPE}>{pctOf(v).padStart(pw)}</Text>
          {!narrow && <Text color={noteColor}>{`  ${noteText}`}</Text>}
        </Text>
      )
    }
    const max = Math.max(...causes.map(c => c.usd))
    const bars = causes.map(c => barRow(c.cause, NAME[c.cause], c.usd, max, c.note ?? '', c.warn && c.note ? USAGE.rampHot : SCOPE))
    const tag = r!.unpriced > 0 ? `${r!.unpriced} unpriced` : ''
    // In the total row's empty bar space, 2 cells after `total`: after its note it pushed the row past the pane and wrapped it.
    const inline = !!tag && 'total  '.length + tag.length <= nameW + room
    const sum = (
      <Text key="total">
        {inline ? 'total  ' : name('total')}
        {inline && <Text color={HUD.faint}>{tag}</Text>}
        {' '.repeat(inline ? nameW + room - 'total  '.length - tag.length : room)}
        <Text color="claude">{`≈ ${usd(total)}`.padStart(dw)}</Text>
        {/* No percent: always 100%, its 4 cells would widen every row's field. */}
        {!narrow && <Text color={SCOPE}>{`${' '.repeat(pw)}  ${totalNote}`}</Text>}
      </Text>
    )
    // Its own row when the total row has no room for it.
    const unpriced = tag && !inline ? [<Text key="unpriced" color={HUD.faint}>{tag}</Text>] : []
    // The `+N more` row (no key) sums hundreds of rows: as the scale it would shrink every other bar, so it draws none.
    const top = Math.max(0, ...listed.filter(x => 'key' in x).map(x => x.usd))
    // After the SPENT row, the bars block (blank, bars, rule, total, unpriced, blank), the dashed rule, then the Breakdown row.
    const splitRow = row + 1 + bars.length + 4 + unpriced.length + 1
    // The tab does not scroll: the list takes the rows left under the Breakdown row and its blank, and scrolls in them.
    // The blank row holds the ↑ cue once scrolled, so the cue takes no item row; the ↓ cue takes the last.
    const space = ctx.props.scroll.bodyRows - splitRow - 2
    const end = Math.max(0, listed.length - space)
    const at = Math.max(0, Math.min(storedTop, end))
    const shown = at === end ? Math.min(listed.length, Math.max(0, space)) : Math.max(0, space - 1)
    const w = { top: at, shown, above: at, below: listed.length - at - shown }
    const setTop = (to: number) => update($, usageTop, () => Math.max(0, Math.min(to, end)))
    zones.push({ tab: 'Usage', kind: 'list', from: splitRow + 1, to: splitRow + 2 + Math.min(listed.length, space), offset: ctx.props.scroll.offset, wheel: by => update($, usageTop, top => Math.max(0, Math.min(Math.min(top, end) + by, end))) })
    const listCues = cues(ctx.el, 'usage:list', wide, w, setTop, true, false)
    // A $0 span, or an agent split before any agent ran, says so where its split rows go, when a row is left for it.
    const empty = splitNow === 'agent' ? 'no agents yet' : !total ? 'nothing yet' : ''
    const none = empty && space > 0 ? [<Text key="none" color={HUD.faint}>{empty}</Text>] : []
    const split = listed.length ? listed.slice(w.top, w.top + w.shown).map((x, i) => barRow('key' in x ? String(x.key) : x.label, labels[w.top + i]!, x.usd, 'key' in x ? top : 0, x.note, SCOPE)) : none
    // No row left for the ↓ cue: it would push the body past the pane.
    const breakdown = breakdownOf(splitRow, w.above > 0 ? listCues.up : <Text> </Text>, ...split, w.below > 0 && space > 0 && listCues.down)
    return [head, content([<Text> </Text>, ...bars, <Text color="promptBorder">{'─'.repeat(nameW + room + dw)}</Text>, sum, ...unpriced, <Text> </Text>]), breakdown]
  }
  const cells = gridCounts(cats.map(c => c.tokens))
  // Loading: every cell is a faint free one.
  const flat = loading ? Array<(typeof cats)[number]>(100).fill(cats.find(c => c.colorKey === 'free')!) : cats.flatMap((c, i) => Array<typeof c>(cells[i]).fill(c))
  const pctText = (t: number) => `${Math.round((t * 100) / window)}%`
  // The percent field fits the widest, 2 cells after the tokens.
  const pctW = 2 + (loading ? 3 : Math.max(...[...cats.map(c => c.tokens), used].map(t => pctText(t).length)))
  const figures = (tokens: JSX.Element) => (loading ? <Text color={HUD.faint}>{`${'░░░░░'.padStart(6)}${'░░░'.padStart(pctW)}`}</Text> : tokens)
  const pct = (t: number) => pctText(t).padStart(pctW)
  const glyph = (k: keyof typeof colors) => <Text color={colors[k]}>{`${GLYPH[k] ?? '■'} `}</Text>
  const legend = cats.map(c => {
    const faint = c.colorKey === 'free' || c.colorKey === 'buffer'
    return line(
      ctx.el,
      [glyph(c.colorKey), <Text color={faint || loading ? HUD.faint : undefined}>{c.name}</Text>],
      figures(
        <Text>
          {fmtK(c.tokens).padStart(6)}
          <Text color={SCOPE}>{pct(c.tokens)}</Text>
        </Text>,
      ),
    )
  })
  // 23: the grid and its gap.
  const side = [
    ...legend,
    <Text color="promptBorder">{'─'.repeat(Math.max(0, wide - (narrow ? 0 : 23)))}</Text>,
    line(
      ctx.el,
      [<Text color={SCOPE}>used of </Text>, loading ? <Text color={HUD.faint}>░░</Text> : <Text>{windowLabel(window)}</Text>],
      figures(
        <Text>
          <Text color="claude">{fmtK(used).padStart(6)}</Text>
          <Text color={SCOPE}>{pct(used)}</Text>
        </Text>,
      ),
    ),
  ]
  const rows = side.map((right, r) => narrow ? <Box key={r} flexDirection="column">{right}</Box> : (
    <Box key={r}>
      <Box flexShrink={0}>
        <Text>
          {flat.slice(r * 10, r * 10 + 10).map((c, i) => (
            <Text key={i}>{glyph(c.colorKey)}</Text>
          ))}
          {'   '}
        </Text>
      </Box>
      {/* A column stretches the legend line to the pane edge, so its figures sit flush right. */}
      <Box flexGrow={1} flexDirection="column">{right}</Box>
    </Box>
  ))
  const body = (
    <Box flexDirection="column">
      {titleRow('CONTEXT', 0, summary)}
      {content([<Text> </Text>, ...rows, <Text> </Text>])}
      {rule}
      {spent(side.length + 4)}
      {cards}
    </Box>
  )
  return { body, zones, trace, rules }
}
