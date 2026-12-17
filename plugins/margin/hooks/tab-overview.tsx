import { atom, read, update } from 'claude-code'
import type { EngineInterface } from 'claude-code'

import type { AgentRow, Modal, Spawn, Step, Take } from '../types'
import { footerRow, leftColumn, stackedFooter } from './footer'
import { meterEstimate } from './meters'
import type { FooterProps, FooterState } from './footer'
import { printable } from './git-data'
import { ownTab } from './own-tabs'
import { DIMMED, EMPTY_INTENT, EMPTY_OVERVIEW, EMPTY_USED, HUD, LIT, PAD, PILL_CAPS, SCOPE, TYPES, USE_KINDS, card as kitCard, clock, contentFrame, capped, counted, cues, drawLayer, emptyNote, fade, fadeBg, fit, heading, kv as kitKv, modalFrame, modalZone, readersOf, stackFrame, row as kitRow, rowHovers, toPieces, colWidth, zoneWindow } from './kit'
import type { Layer, LayerCtx, Piece, RowCtx, TabCtx, TabDraw, UseKind, Zone } from './kit'

const intent = atom({ plugin: 'margin', key: 'intent' } as const, EMPTY_INTENT)
const turnStart = atom({ plugin: 'margin', key: 'turnStart' } as const, 0)
const spend = atom({ plugin: 'margin', key: 'spend' } as const, { turn: -1, usd: null } as { turn: number; usd: number | null })
const bursar = atom({ plugin: 'margin', key: 'bursar' } as const, false)
const overview = atom({ plugin: 'margin', key: 'overview' } as const, EMPTY_OVERVIEW)
const spawns = atom({ plugin: 'margin', key: 'spawns' } as const, [] as Spawn[])
const expanded = atom({ plugin: 'margin', key: 'expanded' } as const, -1)
const used = atom({ plugin: 'margin', key: 'used' } as const, EMPTY_USED)
const modal = atom({ plugin: 'margin', key: 'modal' } as const, null as Modal | null)
const stepsTop = atom({ plugin: 'margin', key: 'stepsTop' } as const, 0)
const stepsFollow = atom({ plugin: 'margin', key: 'stepsFollow' } as const, true)
const stepsScrolledAt = atom({ plugin: 'margin', key: 'stepsScrolledAt' } as const, 0)
const rowPointer = atom({ plugin: 'margin', key: 'rowPointer' } as const, { left: null, at: null } as { left: string | null; at: string | null })

// The name a USED row shows for a full value.
export const shortName = (kind: UseKind, name: string, source?: string): string => {
  const base = name.slice(name.lastIndexOf('/') + 1)
  if (kind === 'files') return base
  if (kind === 'memory') return base.replace(/\.md$/, '')
  if (kind === 'web' && source !== 'search') {
    try {
      return new URL(name).host
    } catch {
      return name
    }
  }
  return name
}

// The top STEPS last drew, kept once the run ends and no step is in progress; a new prompt clears it.
let stepsHeld: number | undefined
export function resetStepsHeld() {
  stepsHeld = undefined
}

const STEP_WORD: Record<Step['status'], string> = { completed: 'done', in_progress: 'working', pending: 'not started' }
const AGENT_WORD: Record<AgentRow['status'], string> = { completed: 'done', pending: 'not started', planned: 'not started', running: 'running', waiting: 'waiting', idle: 'done', failed: 'failed', killed: 'stopped' }
// A STEPS row: a step or agent with its card, or a fold toggle.
type StepLine = { key: string; left: JSX.Element[]; word?: string; mark?: string; more?: JSX.Element[]; fold?: boolean }

// A named agent idles once done, waiting on a SendMessage that may never come.
const WORKING = ['running', 'waiting']
export const same = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase()
// Agents under each step: by the description Claude listed, never by position, as a redraft reorders steps.
// An earlier turn's agent fills a listed entry by description only while it works: a finished one would show old
// work as new. By name it fills from any turn: names are never reused, and a resumed agent's record keeps its turn.
export const hang = (steps: Step[], spawns: Spawn[], turn: number): AgentRow[][] => {
  const left = spawns.filter(one => one.turn === turn || (one.turn < turn && WORKING.includes(one.status)))
  const named = spawns.filter(one => one.name && !left.includes(one))
  const rows = steps.map(step =>
    (step.agents ?? []).map(description => {
      const old = named.findIndex(one => same(one.name!, description))
      if (old >= 0) {
        const [one] = named.splice(old, 1)
        return { id: one.id, name: one.name, description: one.description, status: one.status }
      }
      const byName = left.findIndex(one => one.name && same(one.name, description))
      const i = byName >= 0 ? byName : left.findIndex(one => same(one.description, description))
      if (i < 0) return { description, status: 'planned' as const }
      const [one] = left.splice(i, 1)
      return { id: one.id, name: one.name, description: one.description, status: one.status }
    }),
  )
  const current = steps.findIndex(step => step.status === 'in_progress')
  for (const one of left.filter(one => one.turn === turn)) {
    const at = steps.findIndex(step => step.text === one.step)
    rows[at >= 0 ? at : current >= 0 ? current : steps.length - 1]?.push({ id: one.id, name: one.name, description: one.description, status: one.status })
  }
  return rows
}

const LABEL_CARD = {
  SESSION: 'What this chat is about, summed up from your prompts',
  TOPIC: 'What your latest prompts are about; show all lists every topic',
  ASK: "What you asked this turn, in Claude's words",
  TAKE: "Claude's view of the ask before working",
  PLAN: 'The steps Claude set for this turn, and their progress',
  USED: 'What Claude read this turn; press a row to list it',
}
type Label = keyof typeof LABEL_CARD

// The lines a text takes wrapped at w: words packed greedily, one past the width broken, as Text wraps.
// shortcut: counts characters, not cells; CJK and emoji take two, so the count runs short. Upgrade: string-width.
export const wrapLines = (text: string, w: number): string[] =>
  text.split('\n').flatMap(para => {
    const lines: string[] = []
    let cur = ''
    for (const word of para.split(' ')) {
      if (cur.length + (cur ? 1 : 0) + word.length <= w) cur = cur ? `${cur} ${word}` : word
      else {
        if (cur) lines.push(cur)
        let rest = word
        for (; rest.length > w; rest = rest.slice(w)) lines.push(rest.slice(0, w))
        cur = rest
      }
    }
    return [...lines, cur]
  })

// Agent colours, none near one that already means something (memory: one colour per meaning): the common types
// (99% of calls, transcripts since 2026-10-01) their own, any other name one of AGENT_HASHED, so never a fixed one.
const AGENT_FIXED: Record<string, string> = { 'general-purpose': '#e8927c', 'cavecrew-reviewer': '#d17fcf', 'cavecrew-investigator': '#b3c46a', 'cavecrew-builder': '#c8b08a' }
const AGENT_HASHED = ['#7f9cb0', '#8a8fe0']
// An agent's shown name: its launch name, else its type without the plugin; `agent` for one no longer listed.
const agentShown = (one?: Spawn) => (one && printable(one.name ?? (one.type ?? '').replace(/^[^:]+:/, ''))) || 'agent'
// A model id as name and version (`claude-haiku-5-5` reads `haiku 5.5`); an alias or other id as given.
export const modelName = (id: string) => id.replace(/^claude-([a-z]+)-(\d+)-(\d+)\b.*$/, '$1 $2.$3')
// An agent's colour in PLAN and every USED modal: a common type its own; any other by its type's hash, so the
// colour means the type and a name tells agents of one type apart; one no longer listed faint.
const agentTone = (one?: Spawn) => {
  if (!one) return HUD.faint
  const fixed = AGENT_FIXED[(one.type ?? '').replace(/^[^:]+:/, '')]
  if (fixed) return fixed
  const type = printable((one.type ?? '').replace(/^[^:]+:/, '')) || 'agent'
  return AGENT_HASHED[[...type].reduce((h, c) => (h * 31 + c.charCodeAt(0)) >>> 0, 0) % AGENT_HASHED.length]
}

export type OverviewCtx = TabCtx & {
  // The agent whose transcript the main view shows; read when drawn and when pressed.
  viewing: () => string | undefined
  // A skill's SKILL.md as its prompt reported it.
}

export async function draw($: EngineInterface, ctx: OverviewCtx): Promise<TabDraw> {
  const { Box, Button, Link, Text } = ctx.el
  const { props } = ctx
  const drawn: Zone[] = []
  // One batch, every read before the hover state clears: a press or a second draw in an await would find it empty.
  const [stored, about, sparks, open, modalNow, usedNow, pointer, following, storedSteps, bursarNow, since, spendNow] = await Promise.all([
    read($, intent),
    read($, overview),
    read($, spawns),
    read($, expanded),
    read($, modal),
    read($, used),
    read($, rowPointer),
    read($, stepsFollow),
    read($, stepsTop),
    read($, bursar),
    read($, turnStart),
    read($, spend),
  ])
  // Last turn's report is not this turn's: until Claude reports, ASK, TAKE, PLAN and USED hold placeholders.
  const shown = stored.waiting && !stored.agents ? { ...stored, wants: '', take: undefined, steps: [], estimate: undefined } : stored
  const agentRows = hang(shown.steps, sparks, shown.turn ?? -1)
  const usedShown = shown.waiting ? (shown.agents ? (usedNow.last ?? {}) : {}) : usedNow.kinds
  const width = props.bodyColumns - 2 * PAD
  // A later read keeps SESSION and TOPIC as they were, its words on their headers; TOPIC's replaces show all.
  const readSlot = about.running ? 'skimming the story so far…' : about.failed ? 'update failed' : ''
  const topicSlot = about.running ? 'naming the thread…' : readSlot
  const done = shown.steps.filter(step => step.status === 'completed').length
  // Ended with every step closed: an answer; else interrupted or failed, as Claude left it.
  // Working is lit as History lights the prompt in view; done is the branch row's green; stopped Git's dirty amber.
  // Waiting on agents takes plan mode's teal: the theme's other blues are working and the tabs.
  const [state, stateColor]: [FooterState, string] = !shown.ended
    ? shown.agents
      ? ['waiting', 'planMode']
      : shown.waiting
        ? ['planning', 'claude']
        : ['working', 'claude']
    : done === shown.steps.length
      ? ['done', 'success']
      : ['stopped', 'inactive']
  const MARK = { completed: '✓', in_progress: '●', pending: '○' }
  // The marks scan as progress on their own; done text stays readable, a step back; the current step is lit.
  // Last turn's report, waiting on background agents, is dimmed whole.
  const MARK_SHADE = { completed: 'success', in_progress: 'claude', pending: HUD.faint }
  const TEXT_SHADE = { completed: SCOPE, in_progress: 'claude', pending: undefined }
  // An agent marks as its step would: working lit, not started faint, ended its outcome; ended text a step back.
  const AGENT_MARK: Record<AgentRow['status'], [string, string]> = {
    planned: ['○', HUD.faint], pending: ['◌', HUD.faint], running: ['◌', 'claude'], waiting: ['◌', 'claude'], idle: ['✓', 'success'],
    completed: ['✓', 'success'], failed: ['✗', TYPES.fix], killed: ['■', 'inactive'],
  }
  // fine is done's green, concern the warning amber, against failed's red, unsure the faint of pending.
  const TAKE_MARK: Record<Take['stance'], [string, string]> = {
    fine: ['✓', HUD.action], concern: ['!', 'warning'], against: ['✗', TYPES.fix!], unsure: ['?', HUD.faint],
  }
  const agentText = (status: AgentRow['status']) => (WORKING.includes(status) ? undefined : status === 'planned' || status === 'pending' ? HUD.faint : SCOPE)
  const shade = (color?: string) => (shown.waiting ? HUD.faint : color)
  const count = (text: string) => (shown.waiting ? text : counted(ctx.el, text))
  // No topics and failed: a lone TOPIC heading over no list reads as empty.
  // The first read, with no topics yet: faint words name what each row is waiting on the read fills.
  const loading = about.running && !about.topics.length
  const hasAbout = about.topics.length > 0 || loading
  const hasReport = !!(shown.wants || shown.waiting || shown.ended)
  // The tab body the modal sits in.
  const tabRows = props.scroll.bodyRows
  const LABEL = 7
  const USED_LINE = 100000
  // A step or agent row is a row Client; its card shows on hover, as the Git tab's rows do.
  const hv = rowHovers.Overview
  const topicsOpen = modalNow?.key === 'topics' && about.topics.length > 0
  const usedKind = modalNow?.key === 'used' ? modalNow.kind : undefined
  const usedEntry = usedKind && usedShown[usedKind]
  // Dim behind what is drawn: a stored modal with nothing to show is not open.
  const dimmed = topicsOpen || !!(usedKind && usedEntry)
  const cwd = usedEntry ? await $.session.cwd().catch(() => '') : ''
  const home = usedEntry ? await $.env.get('HOME').catch(() => undefined) : undefined
  const spans = hv.spans
  hv.spans = {}
  hv.acts = {}
  hv.lines = {}
  const gone = pointer.left && spans[pointer.left]
  const cards: JSX.Element[] = []
  const upOf = (at: number, n: number) => at + 4 + n > tabRows
  const rc: RowCtx = { el: ctx.el, hover: hv, dimmed, pointer, gone: gone || undefined, cards, columns: props.bodyColumns, cardWidth: Math.floor(props.bodyColumns * 0.75), up: upOf }
  const acts: Record<string, () => unknown> = {}
  // Behind a modal only the open row acts: its press closes it.
  hv.acts = dimmed ? (usedKind ? { [`o:used:${usedKind}`]: () => ctx.setModal(() => null) } : {}) : acts
  const Client = 'Client' in ctx.el ? ctx.el.Client : undefined
  const view = async (id?: string) => {
    const shown = await $.ui.view(id && ctx.viewing() !== id ? { agentId: id } : {})
    if (shown.deny) $.ui.toast(shown.deny)
  }
  // A line a label card dims: nested, it follows the card's group but cannot heat it, so only the word does.
  const dimText = (hover: object | undefined, color: string | undefined, children: JSX.Children, wrap?: 'wrap') => (
    <Text wrap={wrap} color={color}>
      <Text color={color} hover={hover}>{children}</Text>
    </Text>
  )
  // Purple inline label, the text wrapping under itself.
  const labelled = (label: string, text: string, color?: string, hover?: object) => (
    <Box key={label}>
      {/* A fixed column: beside wrapping text, a padded label shrank and lost its gap. */}
      <Box width={LABEL} flexShrink={0}>
        {labelWord(label as Label)}
      </Box>
      {dimText(hover, color, count(text), 'wrap')}
    </Box>
  )
  // A part after ASK opens under a rule from one column before the text to the panel's edge.
  const partRule = (label: string, start: number) => (
    <Box key={`rule:${label}`} paddingLeft={LABEL - 1} marginRight={-PAD}>
      {dimText(dimFor(start), 'promptBorder', '─'.repeat(Math.max(0, width - LABEL + 1 + PAD)))}
    </Box>
  )
  const wrapRows = (text: string, w: number) => wrapLines(text, w).length
  // No report yet this turn: ASK, TAKE, PLAN and USED hold their rows with faint words until it lands.
  const pending = !!shown.waiting && !shown.wants && !shown.agents
  const ask = shown.wants || (pending ? 'parsing the ask…' : '')
  const take = shown.take
  const takeText = take ? `${TAKE_MARK[take.stance][0]} ${take.label}${take.why ? `, ${take.why}` : ''}` : pending ? 'forming an opinion…' : ''
  // A message typed mid-turn waits under ASK until Claude's next full report takes it in.
  const newMessage = !!shown.midTurn && !!shown.wants
  const askRows = wrapRows(ask, Math.max(1, width - LABEL)) + (newMessage ? 1 : 0)
  // ASK and TAKE as wrapped: the divider goes no lower than TAKE's last row over the footer.
  const reportRows = askRows + (takeText ? 1 + wrapRows(takeText, Math.max(1, width - LABEL)) : 0)
  // TOPIC shows the latest topic; "show all" opens the rest in a modal, newest first.
  const latest = about.topics.at(-1)
  const latestRows = latest ? wrapRows(latest, Math.max(1, width - 2)) : loading ? 1 : 0
  // SESSION over TOPIC: its header, the summary cut at 4 rows (15 words ask for 2), a rule.
  const summaryRows = loading ? 1 : about.summary && hasAbout ? Math.min(4, wrapRows(about.summary, Math.max(1, width - 2))) : 0
  const sessionRows = summaryRows && 2 + summaryRows
  const zoned = !!ask && hasAbout
  const layers: { m?: Layer; s?: Layer } = {}
  const lc: LayerCtx = { el: ctx.el, layers, setModal: change => ctx.setModal(change) }
  const topicsModal = () => {
    const w = Math.max(1, modalFrame(props.bodyColumns, tabRows, 0).width - 4 - 3)
    const items = [...about.topics].reverse().map(topic => wrapLines(topic, w))
    const rows = items.flatMap((lines, i) =>
      lines.map((line, j) => {
        const last = i === items.length - 1
        const glyph = j ? (last ? '  ' : '│ ') : last ? '└ ' : '├ '
        return (
          <Text>
            <Text color="promptBorder">{` ${glyph}`}</Text>
            <Text color={i === 0 ? 'claude' : undefined}>{line}</Text>
          </Text>
        )
      }),
    )
    const f = modalFrame(props.bodyColumns, tabRows, 5 + rows.length)
    return drawLayer($, lc, 'm', f, { top: f.top, left: f.left - PAD }, [], [heading(ctx.el, 'TOPICS', <Text color={HUD.faint}>{`${about.topics.length} total`}</Text>)], rows, modalNow!.top)
  }
  const usedModal = (kind: UseKind, entry: NonNullable<typeof usedEntry>) => {
    const { sourceOf = {} } = entry
    const sourceFor = (name: string) => (Object.hasOwn(sourceOf, name) ? sourceOf[name] : undefined)
    const agentName = (id?: string) => agentShown(sparks.find(s => s.id === id))
    // A reader's colour: Claude the accent, an agent its own.
    const toneOf = (reader: string) => (reader === 'main' ? 'claude' : agentTone(sparks.find(s => s.id === reader)))
    // A branch per reader, Claude first; on the web, a page sits under the search that led to it.
    const readers = readersOf(entry)
      .filter(([, m]) => m.length)
      .sort(([a], [b]) => Number(b === 'main') - Number(a === 'main'))
    type Item = { name: string; glyph: string; count?: number; branch?: string; tone?: string; total?: string; all?: string }
    const branchOf = (reader: string) => (reader === 'main' ? 'Claude' : agentName(reader))
    const totalOf = (m: [string, number][]) => `${m.reduce((n, [, c]) => n + c, 0)} total`
    // A reader's names under `stem`; `cap`: its newest few, then "show all" one column further in than the names.
    const treeOf = (reader: string, m: [string, number][], stem: string, cap: boolean): Item[] => {
      const parents = entry.parentOf?.find(([r]) => r === reader)?.[1] ?? []
      const isSearch = ([n]: [string, number]) => kind === 'web' && sourceFor(n) === 'search'
      const searches = m.filter(isSearch)
      const parentOf = (n: string) => parents.find(([u]) => u === n)?.[1]
      const under = (q: string) => m.filter(x => !isSearch(x) && parentOf(x[0]) === q)
      const top = [...searches, ...m.filter(x => !isSearch(x) && !searches.some(([q]) => q === parentOf(x[0])))]
      // Pages count against the cap: a search with many pages still shows only the first few rows.
      const flat = top.flatMap(([name, count]) => [{ name, count, page: false }, ...(isSearch([name, count]) ? under(name) : []).map(([p, c]) => ({ name: p, count: c, page: true }))])
      const cut = cap ? capped(flat) : { rows: flat, more: false }
      // Glyphs from the rows shown: the last top row shown ends the branch, the last page shown ends its search.
      const topAfter = (i: number) => cut.rows.slice(i + 1).some(r => !r.page)
      return [
        ...cut.rows.map(({ name, count, page }, i) =>
          page
            ? { name, count, glyph: `${stem}${topAfter(i) ? '│ ' : '  '}${cut.rows[i + 1]?.page ? '├ ' : '└ '}` }
            : { name, count, glyph: `${stem}${topAfter(i) ? '├ ' : '└ '}` },
        ),
        ...(cut.more ? [{ name: '', glyph: `${stem}   `, all: reader }] : []),
      ]
    }
    const items: Item[] = readers.flatMap(([reader, m], ri) => {
      const last = ri === readers.length - 1
      return [{ name: '', glyph: last ? '└ ' : '├ ', branch: branchOf(reader), tone: toneOf(reader), total: totalOf(m) }, ...treeOf(reader, m, last ? '  ' : '│ ', true)]
    })
    const subKey = modalNow?.sub?.key
    const subReader = subKey !== undefined ? readers.find(([r]) => r === subKey) : undefined
    // As for the Git tab: a stacked list whose reader has gone closes.
    if (subKey !== undefined && !subReader && !ctx.signal.aborted) $.clock.after(0, () => ctx.setModal(m => (m?.sub?.key === subKey ? { ...m, sub: undefined } : m)))
    const subItems = subReader ? treeOf(subReader[0], subReader[1], '', false) : []
    const countOf = (count?: number) => (count && count > 1 ? `×${count}` : '')
    // Columns from every name, shown or behind "show all", so both layers line up the same.
    const named = readers.flatMap(([r, m]) => treeOf(r, m, '', false))
    const cw = colWidth(named.map(x => countOf(x.count)))
    const sw = colWidth(named.map(x => sourceFor(x.name)))
    // Each column padded to its widest, so counts end in one column and sources start in one.
    const hintOf = (name: string, count?: number) =>
      [...(cw ? [countOf(count).padStart(cw)] : []), ...(sw ? [(sourceFor(name) ?? '').padEnd(sw)] : [])].join('  ')
    const hintW = cw && sw ? cw + 2 + sw : cw + sw
    const shown = (name: string) => {
      const text = printable(name)
      if (kind === 'files') return cwd && text.startsWith(`${cwd}/`) ? text.slice(cwd.length + 1) : home && text.startsWith(`${home}/`) ? `~/${text.slice(home.length + 1)}` : text
      if (kind === 'memory') return shortName('memory', text)
      if (kind === 'web' && sourceFor(name) !== 'search') return text.replace(/^https?:\/\//, '')
      return text
    }
    const total = `${entry.main + entry.agents} total`
    // Totals and hints share one right-hand column: every name and path stops 2 before it. The header's
    // total sums every reader's, so none is wider.
    const rightW = Math.max(hintW, total.length)
    const widthOf = (x: Item) =>
      x.glyph.length + 1 + (x.branch !== undefined ? x.branch.length + 2 + rightW : x.all !== undefined ? 'show all'.length : shown(x.name).length + rightW + 2)
    // As wide as its rows, not the pane, so a short list keeps each hint beside its name.
    const widest = Math.max(kind.length + total.length + 2, ...items.map(widthOf))
    const full = modalFrame(props.bodyColumns, tabRows, 5 + items.length)
    const f = contentFrame(full, widest)
    const rowsOf = (list: Item[], layer: 'm' | 's', inner: number) => {
      let itemAt = 0
      return list.map(({ name, glyph, count, branch, tone, total: own, all }) => {
        if (branch !== undefined)
          return (
            <Box justifyContent="space-between" gap={2}>
              <Text>
                <Text color="promptBorder">{` ${glyph}`}</Text>
                <Text color={tone}>{fit(branch, Math.max(1, inner - (glyph.length + 1) - 2 - rightW))}</Text>
              </Text>
              <Box flexShrink={0}>
                <Text color={HUD.faint}>{own}</Text>
              </Box>
            </Box>
          )
        if (all !== undefined)
          return (
            <Box>
              <Text color="promptBorder">{` ${glyph}`}</Text>
              <Button key={`m:all:${all}`} plain onPress={() => ctx.setModal(m => m && { ...m, sub: { key: all, top: 0 } })}>
                <Text color="claude">show all</Text>
              </Button>
            </Box>
          )
        const i = itemAt++
        // A row with neither count nor source keeps its blank columns out of the draw.
        const padded = hintOf(name, count)
        const hint = padded.trim() ? padded : ''
        const room = Math.max(1, inner - (glyph.length + 1) - rightW - 2)
        const text = printable(name)
        // Path or URL pieces: a folder or path part SCOPE, every slash the border colour.
        const parts = (segs: string[], tone: (i: number) => string | undefined) =>
          segs.flatMap((seg, k) => [
            ...(k ? [<Text key={`/${k}`} color="promptBorder">/</Text>] : []),
            ...(seg ? [<Text key={`s${k}`} color={tone(k)}>{seg}</Text>] : []),
          ])
        let pieces: JSX.Element[] = [<Text>{text}</Text>]
        if (kind === 'files') {
          const rel = shown(name)
          const cut = rel.length > room ? `…${rel.slice(1 - room)}` : rel
          const segs = cut.split('/')
          pieces = parts(segs, k => (k < segs.length - 1 ? SCOPE : undefined))
        } else if (kind === 'memory') {
          pieces = [<Text>{shown(name)}</Text>]
        } else if (kind === 'web' && sourceFor(name) !== 'search') {
          const rest = fit(shown(name), room)
          const q = rest.search(/[?#]/)
          const segs = (q < 0 ? rest : rest.slice(0, q)).split('/')
          pieces = [...parts(segs, k => (k ? SCOPE : undefined)), ...(q < 0 ? [] : [<Text color={HUD.faint}>{rest.slice(q)}</Text>])]
        }
        const main = <Text wrap="truncate-end">{pieces}</Text>
        const web = kind === 'web' && sourceFor(name) !== 'search'
        // Only a note or a memory has a view here: its own tab.
        const path = (kind === 'files' || kind === 'memory') && ownTab(name) ? name : undefined
        if ((kind === 'files' || kind === 'memory') && Client) {
          const key = `o:${layer}:use:${i}`
          if (path) hv.acts[key] = () => $.margin.show({ path })
          const left = toPieces([<Text color="promptBorder">{` ${glyph}`}</Text>, ...pieces])
          return (
            // Keyed, its own hover scope: unkeyed, it would light whenever the pointer is anywhere in the modal.
            <Box key={`${key}:box`} flexDirection="column" height={1} {...(path && { hover: { backgroundColor: LIT } })}>
              <Client key={`row:${key}`} module="./row.tsx" height={1} props={{ left, right: hint ? toPieces(<Text color={HUD.faint}>{hint}</Text>) : [] }} />
            </Box>
          )
        }
        const target = web ? (
          <Link href={name}>{main}</Link>
        ) : path ? (
          <Button key={`${layer}:use:${i}`} plain onPress={() => $.margin.show({ path })}>
            {main}
          </Button>
        ) : (
          main
        )
        return (
          <Box justifyContent="space-between" gap={2}>
            {/* A Text's trailing space beside a sibling is dropped, so the gap holds the glyph's space. */}
            <Box flexShrink={1} overflow="hidden" gap={1}>
              <Box flexShrink={0}>
                <Text color="promptBorder">{` ${glyph.trimEnd()}`}</Text>
              </Box>
              {target}
            </Box>
            {hint ? (
              <Box flexShrink={0}>
                <Text color={HUD.faint}>{hint}</Text>
              </Box>
            ) : null}
          </Box>
        )
      })
    }
    const head = drawLayer($, lc, 'm', f, { top: f.top, left: f.left - PAD }, [], [heading(ctx.el, kind.toUpperCase(), <Text color={HUD.faint}>{total}</Text>)], rowsOf(items, 'm', f.width - 4), modalNow!.top)
    if (!subReader) return head
    // The stacked list is drawn after the modal, not in it, so the modal's border never paints over it.
    // Stacked over the modal's full width, then narrowed to its own rows: the modal's narrowing would cut its names.
    const subTotal = totalOf(subReader[1])
    const subHead = heading(ctx.el, branchOf(subReader[0]), <Text color={HUD.faint}>{subTotal}</Text>, toneOf(subReader[0]))
    const subWidest = Math.max(branchOf(subReader[0]).length + subTotal.length + 2, ...subItems.map(widthOf))
    const sf = contentFrame(stackFrame(props.bodyColumns, tabRows, { ...f, left: full.left, width: full.width }, 5 + subItems.length), subWidest)
    return [head, drawLayer($, lc, 's', sf, { top: sf.top, left: sf.left - PAD }, [], [subHead], rowsOf(subItems, 's', sf.width - 4), modalNow!.sub!.top)]
  }
  const modalBox = topicsOpen ? topicsModal() : usedKind && usedEntry ? usedModal(usedKind, usedEntry) : null
  // Its list gone (a new prompt or /clear emptied it), the modal closes: left open, it would come back with the next list.
  if (usedKind && !usedEntry && !ctx.signal.aborted) $.clock.after(0, () => ctx.setModal(m => (m?.key === 'used' && m.kind === usedKind ? null : m)))
  if (modalNow?.key === 'topics' && !about.topics.length && !ctx.signal.aborted) $.clock.after(0, () => ctx.setModal(m => (m?.key === 'topics' ? null : m)))
  const layerZone = modalZone($, 'Overview', layers)
  if (layerZone) drawn.push(layerZone)
  const trace = {
    zones: !hasReport && !hasAbout ? 'empty' : zoned ? 'report+topic' : hasReport ? 'report' : 'topic',
    steps: shown.steps.length, topics: about.topics.length, topicRows: latestRows, reading: about.running, failed: about.failed,
  }
  // The body never scrolls (nothing in it stays pinned): STEPS gets the rows left under TAKE, its cues included.
  // TOPICS' header, zone and divider, ASK, TAKE and their rules, the footer.
  // Last turn's report, back after a stop before Claude reported, ended before this turn began: its meters would run backwards.
  const est = shown.ended && shown.at < since ? undefined : meterEstimate(shown, bursarNow)
  // Bursar asks every report for an estimate: until this turn's report comes, the footer's right side holds a placeholder.
  const sizing = !est && pending && bursarNow
  const stacked = !!(est && since > 0) || sizing
  const meterRows = stacked ? 1 : 0
  const roomLeft =
    props.scroll.bodyRows - meterRows - (hasReport ? 2 : 0) - (zoned ? 2 + latestRows : 0) - sessionRows - reportRows - 1
  // USED under STEPS: its rule and a row per kind, only while STEPS keep 3 rows.
  const usedKinds = USE_KINDS.filter(kind => usedShown[kind])
  const usedRows = shown.wants && usedKinds.length && roomLeft - (1 + usedKinds.length) >= 3 ? 1 + usedKinds.length : 0
  // Its placeholder only where last turn had a USED, and where the real one would fit.
  const usedPending = pending && Object.keys(usedNow.last ?? {}).length > 0 && roomLeft - 2 >= 3
  const stepRoom = roomLeft - usedRows
  // Over USED and the footer's 2 rows.
  const from = props.scroll.bodyRows - 2 - meterRows - usedRows - stepRoom
  // The tab-body row each drawn label sits on, counted down the column; PLAN's and USED's come from STEPS.
  const askAt = sessionRows + (hasAbout ? 2 + latestRows : 0)
  const takeAt = askAt + askRows + 1
  const takeRows = takeText ? wrapRows(takeText, Math.max(1, width - LABEL)) : 0
  // The rule row under ASK, or under TAKE when there is one.
  const ruleAt = takeText ? takeAt + takeRows : askAt + askRows
  const labelAt: Partial<Record<Label, number>> = {
    ...(summaryRows > 0 && { SESSION: 0 }),
    ...(hasAbout && { TOPIC: sessionRows }),
    ...(ask && { ASK: askAt }),
    ...(ask && takeText && { TAKE: takeAt }),
    ...(shown.wants && shown.steps.length > 0 && { PLAN: from }),
    ...(pending && { PLAN: ruleAt + 1 }),
    ...(usedPending && { USED: ruleAt + 3 }),
    ...(usedRows > 0 && { USED: ruleAt + 1 }),
  }
  const cardOf = (label: Label) => wrapLines(LABEL_CARD[label], rc.cardWidth - 4)
  // The line a label's card dims: the first row of the element starting at `start`, or inside the label's own text.
  const dimFor = (start: number, rows = 1, own?: Label) => {
    if (dimmed) return undefined
    for (const [label, at] of Object.entries(labelAt) as [Label, number][]) {
      const t = rc.up(at, cardOf(label).length) ? at - 1 : at + 1
      if (t === start || (label === own && t > start && t < start + rows)) return { scope: `card:o:label:${label}`, color: DIMMED }
    }
  }
  const labelWord = (label: Label) => {
    // Not a row card: the row last left, kept until another row is entered, must not hide it.
    kitCard({ ...rc, gone: undefined }, `card:o:label:${label}`, labelAt[label]!, 'left', ...cardOf(label).map(l => <Text>{l}</Text>))
    return (
      <Box key={`o:label:${label}`} width={label.length} height={1} hover={dimmed ? undefined : { scope: `card:o:label:${label}` }}>
        <Text bold color={HUD.label}>{label}</Text>
      </Box>
    )
  }
  const setSteps = async (to: number) => {
    const at = await $.clock.now()
    await update($, stepsScrolledAt, () => at)
    await update($, stepsFollow, () => false)
    await update($, stepsTop, () => to)
  }
  const topicRows = latest
    ? [
        <Box key="topic" paddingLeft={2} flexShrink={0}>
          {dimText(dimFor(sessionRows + 1), undefined, latest, 'wrap')}
        </Box>,
      ]
    : loading
      ? [<Box key="topic" paddingLeft={2} flexShrink={0} height={1} overflow="hidden">{dimText(dimFor(sessionRows + 1), HUD.faint, 'naming the thread…')}</Box>]
      : []
  const right = shown.waiting
    ? shown.agents ? [] : [{ text: '░/░ steps', color: HUD.faint }]
    : shown.steps.length
      ? [{ text: `${done}`, color: 'claude' }, { text: '/', color: HUD.faint }, { text: `${shown.steps.length}`, color: 'claude' }, { text: ' steps', color: HUD.faint }]
      : []
  const now = await $.clock.now()
  const colours = { label: HUD.label, note: HUD.note, track: HUD.track, rampLow: HUD.rampLow, rampHigh: HUD.rampHigh, rampHot: HUD.rampHot, fix: TYPES.fix }
  const footerProps: FooterProps = {
    state, color: stateColor, since, now,
    ...(shown.ended && { at: shown.at, end: clock(shown.at) }),
    // Stacked, row two's left is blank while agents run, as the right side is when waiting on them.
    right: stacked && state === 'waiting' ? [] : right, faint: HUD.faint, clockColor: HUD.clock,
    ...(stacked && { stacked: est && since > 0 ? { cost: { spent: spendNow.turn === shown.turn ? spendNow.usd : null, est: est.usd }, time: { est: est.min * 60_000 }, colours } : { sizing: true as const, colours: { ...colours, label: HUD.faint, note: HUD.faint, track: HUD.faint } } }),
  }
  // Without a Client the row is drawn once, at the first frame.
  const footer =
    Client ? (
      <Client key="footer-row" module="./footer.tsx" height={stacked ? 2 : 1} props={footerProps} />
    ) : stacked ? (
      stackedFooter(ctx.el, footerProps, 0, now, width)
    ) : (
      footerRow(ctx.el, footerProps, 0, now, width)
    )
  // The footer, pinned at the pane bottom: one place whether a report, TOPIC or both show.
  const divider = leftColumn(state, footerProps.right.reduce((n, x) => n + x.text.length, 0)) + 1
  const statusRow = (
    <Box key="footer" flexDirection="column" flexShrink={0}>
      <Box marginX={-PAD}>
        <Text color="promptBorder">{stacked ? ('─'.repeat(divider + PAD) + '┬' + '─'.repeat(Math.max(0, width + 2 * PAD - divider - PAD - 1))).slice(0, width + 2 * PAD) : '─'.repeat(width + 2 * PAD)}</Text>
      </Box>
      {footer}
    </Box>
  )
  const body =
    !hasReport && !hasAbout ? (
      // The pane rows.
      emptyNote(
        ctx.el,
        props.scroll.bodyRows,
        'Nothing here yet',
        <Text color={HUD.faint}>What Claude is doing and</Text>,
        <Text color={HUD.faint}>what this chat is about.</Text>,
      )
    ) : (
      <Box flexDirection="column" height={Math.max(0, props.scroll.bodyRows)}>
        {/* Its cut spans the margins too: a rule runs out to the body's edges, and an inner cut would trim it. */}
        <Box flexDirection="column" flexGrow={1} flexShrink={1} overflow="hidden" marginX={-PAD} paddingX={PAD}>
          {/* Unshrinkable: past the footer it is cut at the bottom, not squeezed row by row. */}
          <Box key="report" flexDirection="column" flexShrink={0}>
            {hasAbout && [
              ...(summaryRows
                ? [
                    <Box key="sessionHead" justifyContent="space-between">
                      {labelWord('SESSION')}
                      {!loading && <Text color={HUD.faint}>{fit(readSlot, Math.max(1, width - 'SESSION'.length - 1))}</Text>}
                    </Box>,
                    <Box key="summary" paddingLeft={2} height={summaryRows} overflow="hidden" flexShrink={0}>
                      {dimText(dimFor(1), loading ? HUD.faint : undefined, loading ? 'skimming the story so far…' : about.summary, 'wrap')}
                    </Box>,
                    <Box key="sessionRule" marginX={-PAD}>{dimText(dimFor(1 + summaryRows), 'promptBorder', '─'.repeat(width + 2 * PAD))}</Box>,
                  ]
                : []),
              <Box key="topicHead" justifyContent="space-between">
                {labelWord('TOPIC')}
                <Box gap={2}>
                  {!loading && (!summaryRows || about.running) && <Text color={HUD.faint}>{fit(topicSlot, Math.max(1, width - 'TOPIC'.length - 1))}</Text>}
                  {about.topics.length > 1 && !about.running && (
                    <Button key="o:topics:all" plain onPress={() => ctx.setModal(() => ({ key: 'topics', top: 0 }))}>
                      <Text color="claude" hover={{ scope: 'o:topics:all', inverse: true }}>show all</Text>
                    </Button>
                  )}
                </Box>
              </Box>,
              ...topicRows,
              ...(ask ? [<Box key="topicRule" marginX={-PAD}>{dimText(dimFor(sessionRows + 1 + latestRows), 'promptBorder', '─'.repeat(width + 2 * PAD))}</Box>] : []),
            ]}
            {ask && [
              labelled('ASK', ask, shade(), dimFor(askAt, askRows - (newMessage ? 1 : 0), 'ASK')),
              newMessage && (
                <Box key="newMessage" paddingLeft={LABEL}>
                  {dimText(dimFor(askAt + askRows - 1, 1, 'ASK'), HUD.faint, fit('parsing the new message…', Math.max(1, width - LABEL)))}
                </Box>
              ),
              takeText && partRule('TAKE', askAt + askRows),
              pending && labelled('TAKE', takeText, shade(), dimFor(takeAt, takeRows, 'TAKE')),
              pending && partRule('STEPS', ruleAt),
              pending && labelled('PLAN', 'sketching a route…', shade(), dimFor(ruleAt + 1, 1, 'PLAN')),
              usedPending && partRule('USED', ruleAt + 2),
              usedPending && labelled('USED', 'taking stock…', shade(), dimFor(ruleAt + 3, 1, 'USED')),
              take && (
                <Box key="TAKE">
                  <Box width={LABEL} flexShrink={0}>
                    {labelWord('TAKE')}
                  </Box>
                  {dimText(
                    dimFor(takeAt, takeRows, 'TAKE'),
                    undefined,
                    [
                      <Text color={shade(TAKE_MARK[take.stance][1])}>{`${TAKE_MARK[take.stance][0]} `}</Text>,
                      <Text bold color={shade(TAKE_MARK[take.stance][1])}>{take.label}</Text>,
                      take.why && <Text color={shade()}>{count(`, ${take.why}`)}</Text>,
                    ],
                    'wrap',
                  )}
                </Box>
              ),
              shown.steps.length > 0 && partRule('STEPS', ruleAt),
              shown.steps.length > 0 && (
                <Box key="steps">
                  <Box width={LABEL} flexShrink={0}>
                    {labelWord('PLAN')}
                  </Box>
                  <Box flexDirection="column" width={width - LABEL}>
                    {((perStep: StepLine[][]) => {
                      const rows = perStep.flat()
                      // Following, the step in progress near the top: one row of the step before it, then the step and
                      // what comes next. The list's end holds the last steps lower.
                      const doing = following ? shown.steps.findIndex(step => step.status === 'in_progress') : -1
                      const first = doing < 0 ? -1 : perStep.slice(0, doing).reduce((n, one) => n + one.length, 0)
                      const at = first < 0 ? -1 : Math.max(0, first - 1)
                      const w = zoneWindow(rows.length, at < 0 ? (following ? (stepsHeld ?? storedSteps) : storedSteps) : at, stepRoom)
                      if (!ctx.signal.aborted) stepsHeld = w.top
                      if (usedRows > 0) labelAt.USED = from + (w.above > 0 ? 1 : 0) + w.shown + (w.below > 0 ? 1 : 0) + 1
                      const stepsEnd = zoneWindow(rows.length, Infinity, stepRoom).top
                      drawn.push({
                        tab: 'Overview', kind: 'list', from, to: from + Math.min(rows.length, stepRoom), offset: props.scroll.offset,
                        // While following, from the row drawn: it may be past the offset stored. Then from the offset, as steps may beat the redraw.
                        wheel: async by => {
                          const now = await $.clock.now()
                          let followed = false
                          await update($, stepsScrolledAt, () => now)
                          await update($, stepsFollow, was => ((followed = was), false))
                          await update($, stepsTop, top => Math.max(0, Math.min((followed ? w.top : Math.min(top, stepsEnd)) + by, stepsEnd)))
                        },
                      })
                      const stepCues = cues(ctx.el, 'steps', width - LABEL, w, setSteps, true, false)
                      // Tab-body rows: the zone's start is the body's first row.
                      const atOf = (k: number) => from + (w.above > 0 ? 1 : 0) + (k - w.top)
                      hv.lines = Object.fromEntries(rows.flatMap((r, k) => (r.key && k >= w.top && k < w.top + w.shown ? [[r.key, atOf(k)]] : [])))
                      const inWindow = (k: number) => k >= w.top && k < w.top + w.shown && !!rows[k]?.key && !rows[k]!.fold
                      // The line between a row and its card dims, as the Git tab's: the next row when the card opens down, the one above when up.
                      const faded = (scope: string, x: Piece) => ({ scope, color: PILL_CAPS.has(x.text) ? fadeBg(x.color) : fade(x.color), ...(x.backgroundColor && { backgroundColor: fadeBg(x.backgroundColor) }) })
                      const dimOn = (k: number, pieces: Piece[]) => {
                        if (dimmed) return pieces
                        const fromAbove = inWindow(k - 1) && !upOf(atOf(k - 1), 1)
                        const fromBelow = inWindow(k + 1) && upOf(atOf(k + 1), 1)
                        // PLAN's card dims the row under it too; a second group goes on `under` when the row above holds `hover`.
                        const plan = dimFor(atOf(k))
                        return pieces.map(x => ({
                          ...x,
                          ...(fromAbove ? { hover: faded(`line:${k - 1}`, x) } : plan && { hover: plan }),
                          ...(fromBelow ? { under: faded(`line:${k + 1}`, x) } : fromAbove && plan && { under: plan }),
                        }))
                      }
                      const shownRows = rows.slice(w.top, w.top + w.shown).map((r, n) => {
                        const k = w.top + n
                        // A Button row posts no enter, so the left Client row's card cannot hide its card: hover alone shows it.
                        if (!r.fold) kitCard(r.key in acts ? { ...rc, gone: undefined } : rc, `card:${r.key}`, atOf(k), 'center', kitKv(rc, 'status', <Text color={r.mark}>{r.word}</Text>), ...(r.more ?? []))
                        // A fold row is a row Client: its press is the plugin's own, so it needs no Button.
                        return kitRow(rc, r.key, r.left, [], { pieces: (key, node) => dimOn(k, toPieces(node)), line: k, act: false, lit: true, press: !r.fold && r.key in acts })
                      })
                      return [w.above > 0 && stepCues.up, ...shownRows, w.below > 0 && stepCues.down]
                    })(shown.steps.map((step, i) => {
                      const all = agentRows[i] ?? []
                      // Past 3, the earlier ones fold into a count under the step and the 2 newest show, so a fan-out
                      // does not push later steps out of view.
                      const folds = all.length > 3
                      const rows = folds && open !== i ? all.slice(-2) : all
                      const hidden = all.slice(0, all.length - rows.length)
                      // A named row's description starts 2 columns past the longest name shown; an unnamed row draws none.
                      const nameCol = Math.max(0, ...rows.flatMap(row => (row.name ? [row.name.length] : [])))
                      // Each count in claude, its glyph in the mark colour; ◌ is lit when any of them runs, faint when none has started.
                      const counts = ['◌', '✗', '■', '○', '✓'].flatMap(glyph => {
                        const of = hidden.filter(row => AGENT_MARK[row.status][0] === glyph)
                        if (!of.length) return []
                        const color = AGENT_MARK[(of.find(row => row.status !== 'pending') ?? of[0]!).status][1]
                        return [<Text key={`n${glyph}`} color={shade('claude')}>{` ${of.length}`}</Text>, <Text key={`g${glyph}`} color={shade(color)}>{` ${glyph}`}</Text>]
                      })
                      // A row that is a Button inverts only its text under the pointer: padded, the whole row does, as the lit row.
                      const padded = (left: JSX.Element[], used: number) => [...left, <Text key="pad">{' '.repeat(Math.max(0, width - LABEL - used))}</Text>]
                      const stepLine = [
                        <Text key="mark" color={shade(MARK_SHADE[step.status])}>{`${MARK[step.status]} `}</Text>,
                        <Text key="text" color={shade(TEXT_SHADE[step.status])}>{count(fit(step.text, width - LABEL - 2))}</Text>,
                      ]
                      // A spawned agent's row opens its transcript; the one in view is lit across the row, as the shown tab is.
                      const agentLine = (row: AgentRow, tree: string, j: number): StepLine => {
                        const [glyph, color] = AGENT_MARK[row.status]
                        const text = fit(row.name || row.description, width - LABEL - tree.length - 2)
                        const room = width - LABEL - tree.length - 2 - nameCol - 2
                        const desc = row.name && row.description && room >= 4 ? `${' '.repeat(nameCol - text.length + 2)}${fit(row.description, room)}` : ''
                        const key = `o:agent:${i}:${j}`
                        if (row.id) acts[key] = () => view(row.id)
                        const left =
                          row.id && row.id === ctx.viewing()
                            ? [<Text bold inverse color={shade('claude')}>{`${tree}${glyph} ${text}${desc}`.padEnd(width - LABEL)}</Text>]
                            : (marks => (row.id ? padded(marks, tree.length + 2 + text.length + desc.length) : marks))([
                                <Text key="tree" color={shade('promptBorder')}>{tree}</Text>,
                                <Text key="mark" color={shade(color)}>{`${glyph} `}</Text>,
                                // The mark keeps the status colour; the text takes the agent's own once it runs.
                                <Text key="text" color={shade((one => (one ? agentTone(one) : agentText(row.status)))(row.id ? sparks.find(s => s.id === row.id) : undefined))}>{text}</Text>,
                                ...(desc ? [<Text key="desc" color={shade(HUD.faint)}>{desc}</Text>] : []),
                              ])
                        const one = row.id ? sparks.find(s => s.id === row.id) : undefined
                        const type = one?.type?.replace(/^[^:]+:/, '')
                        const more = [
                          // Wrapped, not cut: one kv row per line, unlabelled after the first. 13 = 'description' and its gap.
                          ...(one?.description ? wrapLines(printable(one.description), Math.max(8, rc.cardWidth - 4 - 13)).map((line, n) => kitKv(rc, n ? '' : 'description', line)) : []),
                          ...(type ? [kitKv(rc, 'type', <Text color={agentTone(one)}>{printable(type)}</Text>)] : []),
                          ...(one?.model ? [kitKv(rc, 'model', printable(modelName(one.model)))] : []),
                          ...(one?.effort ? [kitKv(rc, 'effort', one.effort)] : []),
                        ]
                        return { key, left, word: AGENT_WORD[row.status], mark: shade(color), more }
                      }
                      const toggle = (key: string, label: string, to: number, tail: JSX.Element[] = []): StepLine => {
                        acts[key] = () => update($, expanded, () => to)
                        return { key, fold: true, left: [<Text key="tree" color={shade('promptBorder')}>{'  ├ '}</Text>, <Text key="label" color={shade(HUD.faint)}>{label}</Text>, ...tail] }
                      }
                      const stepKey = `o:step:${i}`
                      return [
                        { key: stepKey, left: stepLine, word: STEP_WORD[step.status], mark: shade(MARK_SHADE[step.status]) },
                        folds && (hidden.length ? toggle(`o:more:${i}`, `… ${hidden.length} earlier `, i, counts) : toggle('o:less', '… less', -1)),
                        ...rows.map((row, j) => agentLine(row, j === rows.length - 1 ? '  └ ' : '  ├ ', hidden.length + j)),
                      ].filter(Boolean) as StepLine[]
                    }))}
                  </Box>
                </Box>
              ),
              usedRows > 0 && partRule('USED', labelAt.USED! - 1),
              ...(usedRows > 0 ? usedKinds : []).map((kind, i) => {
                const { main, agents, names: recent, fromAgents = [], sourceOf = {} } = usedShown[kind]!
                // Claude's own names first, agents' after, each newest first.
                const agentOnly = new Set(fromAgents)
                const names = [...recent.filter(n => !agentOnly.has(n)), ...recent.filter(n => agentOnly.has(n))]
                const extra = agents > 0 ? ` +${agents}` : ''
                // Counts right-aligned, as the Git tab's churn columns; +N in its own column after them.
                const mainW = colWidth(usedKinds.map(k => usedShown[k]!.main))
                const extraW = colWidth(usedKinds.map(k => (usedShown[k]!.agents > 0 ? ` +${usedShown[k]!.agents}` : '')))
                const kindW = colWidth(usedKinds) + 2
                const room = Math.max(1, width - LABEL - kindW - mainW - extraW - 2)
                const shorts = names.map(n => printable(shortName(kind, n, sourceOf[n])))
                const line = fit(shorts.join(', '), room)
                let at = 0
                const dh = dimFor(labelAt.USED! + i)
                acts[`o:used:${kind}`] = () => ctx.setModal(() => ({ key: 'used', top: 0, kind }))
                const left = [
                  <Text color={HUD.faint}>{kind.padEnd(kindW)}</Text>,
                  <Text color={shown.waiting ? HUD.faint : 'claude'}>{String(main).padStart(mainW)}</Text>,
                  <Text color={HUD.faint}>{extra.padEnd(extraW)}</Text>,
                  <Text>{'  '}</Text>,
                  // Cut as one line, then split back per name: an agent's name dims as its +N does.
                  ...names.map((name, n) => {
                    const piece = line.slice(at - (n > 0 ? 2 : 0), at + shorts[n].length)
                    at += shorts[n].length + 2
                    return piece ? <Text key={name} color={shown.waiting || agentOnly.has(name) ? HUD.faint : undefined}>{piece}</Text> : null
                  }),
                ]
                return (
                  <Box key={`used:${kind}`}>
                    <Box width={LABEL} flexShrink={0}>
                      {i === 0 ? labelWord('USED') : <Text>{''}</Text>}
                    </Box>
                    {/* Past the step rows' line ids, so the two never share a hover group. */}
                    {kitRow(rc, `o:used:${kind}`, left, [], { pieces: (_key, node) => toPieces(node).map(x => ({ ...x, ...(dh && { hover: dh }) })), line: USED_LINE + i, act: false, width: width - LABEL })}
                  </Box>
                )
              }),
            ]}
          </Box>
        </Box>
        {hasReport && statusRow}
        {cards}
        {modalBox}
      </Box>
    )
  return { body, zones: drawn, trace, ...(topicsOpen && { fade: { keep: new Set(['modal']), open: 'o:topics:all' } }), ...(modalBox && usedKind && { fade: { keep: new Set([layers.s ? 'stack' : 'modal']), open: `${'Client' in ctx.el ? 'row' : 'hov'}:o:used:${usedKind}` } }) }
}
