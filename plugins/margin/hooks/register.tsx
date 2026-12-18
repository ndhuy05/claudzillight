import { atom, read, update } from 'claude-code'
import type { EngineInterface, Register, UiPane } from 'claude-code'

import type { CommitView, LogRow, Gh, Intent, Modal, PrView, Spawn, Step, Tab, Take } from '../types'
import { parseCommitView, parsePrView, parsePrs, printable } from './git-data'
import { EMPTY_INTENT, EMPTY_OVERVIEW, EMPTY_USED, HUD, ICON, PAD, WHEEL_HOLD, applyPalette, basicGlyphs, isBasic, configDir, readBursar, readEstimateMap, clock, dim, drawnZones, fadeTree, fit, hoverOf, keepZones, modalOpen, readersOf, redrawPane, setZones } from './kit'
import type { Prompt, Readers, TabCtx, TabDraw, UseEntry, UseKind, Used, Zone } from './kit'
import { capped } from './modal'
import { ESTIMATE_SCHEMA, keepEstimate, keepSpend, mapMinutes, mappedLine, readEstimate, readSpend } from './meters'
import { readPalette } from './palette'
import { normal } from './explorer-load'
import { escapeSent, host, paneBase, resetSeeds } from './tab-file'
import { autoFetch, draw as drawGit, resetGitReads } from './tab-git'
import { draw as drawHistory } from './tab-history'
import { beforeEdit, draw as drawNotes, focusNote, leaveNotesSearch, notesEditing, notesEscape, notesTick, notesWantsEscape, noteRing, rereadCards, saveNow, stepNote, unpinNoteMenu } from './tab-notes'
import { draw as drawMemory, leaveMemory, leaveMemorySearch, memoryTick } from './tab-memory'
import { draw as drawUsage, readUsage } from './tab-usage'
import { ownTab, readFolders, want } from './own-tabs'
import { draw as drawOverview, resetStepsHeld, same } from './tab-overview'
import { draw as drawSettings, isPosted, load as loadSettings, markStale, onClear as clearSettings, onKey as keySettings, onPosted, onWheel } from './settings'
import { tracer } from './trace'
import { traceIo } from './trace-io'

export { ICON, zoneWindow } from './kit'
export { gitWeb } from './tab-git'
export { dayLabel, inView, litPrompt } from './tab-history'
export { hang, wrapLines } from './tab-overview'
export { EMPTY_USED, USE_KINDS } from './kit'
export type { Used, UseKind } from './kit'

const t = tracer('margin')
// The pane's last traced draw: a draw repeats on every scroll and click, so only a change is traced.
let lastPane = ''

const PANE = 'margin'
// Every tab, in order.
const TABS: Extract<Tab, keyof typeof ICON>[] = ['Overview', 'History', 'Git', 'Notes', 'Memory', 'Usage', 'Settings']
// The tabs named in the bar. The rest show in panes of their own, so the engine draws their icons as tabs on the
// close mark's row, the one shown lit.
const BAR = TABS.slice(0, 4)
const ICON_PANES = TABS.slice(4).map(one => ({ id: `${PANE}-${one.toLowerCase()}`, tab: one }))
// Every pane a tab shows in: the margin, then the icon panes.
const HOSTS = [PANE, ...ICON_PANES.map(({ id }) => id)]
// The pane a tab shows in, as its open takes it. Read basicGlyphs first.
const hostOf = (one: Tab) => {
  const icon = ICON_PANES.find(pane => pane.tab === one)
  return icon ? { id: icon.id, title: isBasic() ? KEYS[icon.tab] : ICON[icon.tab] } : { id: PANE, title: paneBase.title }
}
// The tabs with an alt key: each runs /margin-<tab>; Settings runs /claudzilla-settings.
const KEYS: Record<(typeof TABS)[number], string> = { Overview: 'o', History: 'h', Git: 'g', Notes: 'n', Memory: 'm', Usage: 'u', Settings: 's' }
// The bar's rows: names, and the line under them, thick under the open tab.
export const BAR_ROWS = 2
const cells = (text: string) => Array.from(text).length
// Each tab's text, by the first level that fits `columns` with every tab as wide as the widest plus a gap: names,
// else icons (a key letter in basic glyphs). Narrower still, trailing closed tabs drop: a bar never wraps. Tabs share
// the width equally; `w`: a tab's cells, `left`: the text's centring pad, `rest`: spare cells after the last tab.
export const barLayout = (columns: number, open: Tab, basic: boolean) => {
  const icon = (one: (typeof TABS)[number]) => (basic ? KEYS[one] : ICON[one])
  const levels = [(one: (typeof TABS)[number]) => one, icon]
  const build = (text: (one: (typeof TABS)[number]) => string) => BAR.map(one => ({ tab: one, text: text(one), w: cells(text(one)) }))
  const total = (tabs: { w: number }[]) => tabs.length * (Math.max(...tabs.map(t => t.w)) + 1)
  let tabs = build(levels.find(f => total(build(f)) <= columns) ?? levels[1]!)
  while (total(tabs) > columns && tabs.length > 1) {
    const at = tabs.findLastIndex(t => t.tab !== open)
    tabs = tabs.filter((_, i) => i !== at)
  }
  const w = Math.max(Math.floor(columns / tabs.length), ...tabs.map(t => t.w))
  // A tab with an odd spare takes one leftover cell, else gives one up when 3+ spare, so its text sits exactly centred;
  // a lone spare with no leftover stays as the gap. Freed cells go back two at a time, so the bar still fills the width.
  let rest = Math.max(0, columns - tabs.length * w)
  const placed = tabs.map(t => {
    const odd = (w - t.w) % 2 ? (rest > 0 ? (rest--, 1) : w - t.w > 1 ? (rest++, -1) : 0) : 0
    return { ...t, w: w + odd, left: Math.floor((w + odd - t.w) / 2) }
  })
  for (const t of placed) if (rest >= 2 && t.w < w) ((t.w += 2), (t.left += 1), (rest -= 2))
  return { tabs: placed, rest }
}
const MAX_PROMPTS = 100
// Built-in tools that never change files: their calls leave the Git tab's reads standing.
const READ_ONLY = new Set(['Read', 'Grep', 'Glob', 'WebFetch', 'WebSearch'])

const OWN_PLUGINS = ['byline', 'folio', 'ledger', 'margin', 'primer']
const str = (v: unknown) => (typeof v === 'string' && v ? v : undefined)

// The kind, full name and source a tool call counts under; none for any other call.
export const useOf = (call: { tool: string } & Record<string, unknown>): { kind: UseKind; name: string; source?: string } | undefined => {
  const { tool } = call
  if (tool === 'Read') {
    const path = str(call.file_path)
    if (!path) return undefined
    return { kind: /\/\.claude\/projects\/[^/]+\/memory\//.test(path) ? 'memory' : 'files', name: path }
  }
  if (tool === 'Grep' || tool === 'Glob') {
    const name = str(call.pattern)
    return name && { kind: 'other', name, source: tool.toLowerCase() }
  }
  if (tool === 'WebSearch') {
    const name = str(call.query)
    return name && { kind: 'web', name, source: 'search' }
  }
  if (tool === 'WebFetch') {
    const url = str(call.url)
    if (!url) return undefined
    try {
      // Drawn as a link: a web page's only, never the raw string.
      const u = new URL(url)
      if (!/^https?:$/.test(u.protocol)) return undefined
      return { kind: 'web', name: u.href }
    } catch {
      return undefined
    }
  }
  if (tool === 'Skill') {
    const name = str(call.skill)
    return name && { kind: 'skills', name }
  }
  if (tool.startsWith('mcp__')) {
    const [server, ...rest] = tool.slice(5).split('__')
    const name = rest.join('__')
    if (!name || OWN_PLUGINS.includes(server)) return undefined
    const arg = server === 'context7' ? (str(call.libraryName) ?? str(call.query)) : server === 'codegraph' ? str(call.query) : undefined
    return { kind: 'other', name: arg ?? name, source: server.replace(/^claude_ai_/, '') }
  }
  return undefined
}

// A search or read command at the start of a part, after VAR= settings, rtk or a path.
const BASH_SEARCH = /^\s*((\w+=\S*|rtk)\s+)*(\S*\/)?(git\s+grep|grep|rg|find|fd|ag|ack|cat|ls)(\s|$)/

// The paths a Bash command's search or read parts name, absolute: from `cwd`, or the last plain `cd` before
// them; a grep's pattern is in too, as only a stat tells it from a file. Redirects and flags are not.
export const bashPaths = (cmd: string, cwd: string, home?: string): string[] => {
  // Same-length blanking keeps indexes aligned: heredoc bodies, escapes, quoted text and fd redirects are data, not commands.
  const blank = (m: string) => '_'.repeat(m.length)
  const bare = cmd
    .replace(/(<<-?\s*(['"]?)(\w+)\2[^\n]*\n)([\s\S]*?\n[ \t]*\3[ \t]*(?=\n|$))/g, (_, head: string, _q, _w, body: string) => head + blank(body))
    .replace(/\\[\s\S]/g, blank)
    .replace(/'[^']*'|"(?:\\.|[^"\\])*"/g, blank)
    .replace(/\d*>&\d+|&>/g, blank)
  const abs = (base: string, word: string) => {
    const w = word.replace(/^["']|["']$/g, '')
    const full = home ? w.replace(/^(~|\$HOME|\$\{HOME\})(?=\/|$)/, home) : w
    if (!full.startsWith('/') && !base) return undefined
    const segs: string[] = []
    for (const seg of (full.startsWith('/') ? full : `${base}/${full}`).split('/')) if (seg === '..') segs.pop(); else if (seg && seg !== '.') segs.push(seg)
    return `/${segs.join('/')}`
  }
  const paths: string[] = []
  let base = cwd
  let at = 0
  for (const m of [...bare.matchAll(/&&|\|\||[;|&\n()`]/g), { index: cmd.length, 0: '' }]) {
    const part = bare.slice(at, m.index)
    const orig = cmd.slice(at, m.index)
    const from = at
    at = m.index! + m[0].length
    const cd = /^\s*cd\s+(\S+)\s*$/.exec(orig)
    if (cd) base = abs(base, cd[1]) ?? base
    const head = BASH_SEARCH.exec(part)
    // A heredoc feeds the command text; `cat > f <<EOF` writes, it reads nothing.
    if (cd || !head || part.includes('<<')) continue
    let skip = false
    for (const w of part.slice(head[0].length).matchAll(/\S+/g)) {
      const word = cmd.slice(from + head[0].length + w.index!, from + head[0].length + w.index! + w[0].length)
      // A redirect, and its target when apart: `> out.txt`.
      if (skip || /[<>]/.test(word) || word.startsWith('-')) {
        skip = /^(\d*|&)[<>]+$/.test(word)
        continue
      }
      const path = abs(base, word)
      if (path) paths.push(path)
    }
  }
  return paths
}

// Each use, given or the call's own, recorded in turn.
export const recordUse = (used: Used, call: { tool: string } & Record<string, unknown>, uses = [useOf(call)].filter(u => !!u)): Used =>
  uses.reduce((u, use) => recordOne(u, call, use), used)

// The files a Bash command reached, each counted as its Read would be; folders, patterns and missing paths none.
const bashFiles = async ($: EngineInterface, cmd: string, cwd: string) => {
  const home = await $.env.get('HOME').catch(() => undefined)
  const found = await Promise.all([...new Set(bashPaths(cmd, cwd, home))].map(path => $.fs.stat(path).then(s => (s.kind === 'file' ? path : undefined), () => undefined)))
  return found.flatMap(path => (path ? [{ ...useOf({ tool: 'Read', file_path: path })!, source: 'bash' }] : []))
}

// shortcut: an agent spawned before the prompt that first calls after it still counts; read spawn times from `spawns` to fix.
const recordOne = (used: Used, call: { tool: string } & Record<string, unknown>, use: { kind: UseKind; name: string; source?: string }): Used => {
  const id = str(call.agentId)
  if (id && used.stale.includes(id)) return used
  const was = used.kinds[use.kind] ?? { main: 0, agents: 0, names: [], fromAgents: [] }
  // Stored before fromAgents, agentOf and sourceOf existed.
  const fromAgents = was.fromAgents ?? []
  const agentOf = was.agentOf ?? {}
  const sourceOf = was.sourceOf ?? {}
  const names = [use.name, ...was.names.filter(n => n !== use.name)]
  // A name stays an agent's until Claude uses it too.
  const agentOnly = id && (!was.names.includes(use.name) || fromAgents.includes(use.name))
  const keptFrom = [...(agentOnly ? [use.name] : []), ...fromAgents.filter(n => n !== use.name)]
  const keep = <T,>(rec: Record<string, T>, own?: [string, T]) =>
    Object.fromEntries([...(own ? [own] : []), ...Object.entries(rec).filter(([n]) => n !== use.name)])
  const reader = id ?? 'main'
  const prev = readersOf(was)
  const mine = prev.find(([r]) => r === reader)?.[1] ?? []
  const read: [string, number][] = [[use.name, (mine.find(([n]) => n === use.name)?.[1] ?? 0) + 1], ...mine.filter(([n]) => n !== use.name)]
  // The reader reading now moves to the front: readers list latest first.
  const byReader: Readers = [[reader, read], ...prev.filter(([r]) => r !== reader)]
  // A page fetched under this reader's latest search; its first parent stays.
  const latest = mine.find(([n]) => sourceOf[n] === 'search')?.[0]
  const pages = was.parentOf ?? []
  const mineP = pages.find(([r]) => r === reader)?.[1] ?? []
  const parentOf: NonNullable<UseEntry['parentOf']> =
    use.kind === 'web' && !use.source && latest && !mine.some(([n]) => n === use.name)
      ? [...pages.filter(([r]) => r !== reader), [reader, [...mineP, [use.name, latest]]]]
      : pages
  const kind = {
    main: was.main + (id ? 0 : 1),
    agents: was.agents + (id ? 1 : 0),
    names,
    fromAgents: keptFrom,
    agentOf: keep(agentOf, agentOnly && id ? [use.name, id] : undefined),
    sourceOf: keep(sourceOf, use.source ? [use.name, use.source] : undefined),
    byReader,
    parentOf,
  }
  return { ...used, kinds: { ...used.kinds, [use.kind]: kind }, seen: id && !used.seen.includes(id) ? [...used.seen, id] : used.seen }
}

// A new prompt: agents met so far become stale, counts restart.
export const resetUsed = (used: Used): Used => ({ kinds: {}, last: used.kinds, stale: [...used.stale, ...used.seen], seen: [] })

const tab = atom({ plugin: 'margin', key: 'tab' } as const, 'Overview' as Tab)
// Bumped by redrawPane; every tab reads it.
const paneTick = atom({ plugin: 'margin', key: 'paneTick' } as const, 0)
// Content hooks flag tabs here.
const notices = atom({ plugin: 'margin', key: 'notices' } as const, [] as Tab[])
// Bumped per prompt so the History list redraws.
const submitted = atom({ plugin: 'margin', key: 'submitted' } as const, 0)
// Bumped per tool call so the Git tab redraws.
const toolCalls = atom({ plugin: 'margin', key: 'toolCalls' } as const, 0)
// As the row Clients posted: `left`, the top row the pointer last left, until a row is entered; `at`, the row it is on.
// The left row's card, and any card over the same rows, is not drawn: hover alone keeps a card lit under the pointer,
// and a hidden card under a resting pointer is revealed once the card over it goes. Every other card is drawn hidden,
// so hover reveals it with its row.
const rowPointer = atom({ plugin: 'margin', key: 'rowPointer' } as const, { left: null, at: null } as { left: string | null; at: string | null })
// Rows the Git tab's CHANGES zone takes, as the divider was dragged; -1 until it is.
const split = atom({ plugin: 'margin', key: 'split' } as const, -1)
// The History list's, on a key of its own: a reload keeps what older code stored under `scrolled`.
const historyTop = atom({ plugin: 'margin', key: 'historyTop' } as const, 0)
// The first STEPS row shown, and whether it follows the step in progress: the wheel or a cue there stops that until
// the next prompt.
const stepsTop = atom({ plugin: 'margin', key: 'stepsTop' } as const, 0)
const stepsFollow = atom({ plugin: 'margin', key: 'stepsFollow' } as const, true)
const stepsScrolledAt = atom({ plugin: 'margin', key: 'stepsScrolledAt' } as const, 0)
// After the wheel moves STEPS, a new step in progress brings them back once this long has passed.
const FOLLOW_GRACE_MS = 5000
const doingOf = (now: Intent) => now.steps.findIndex(step => step.status === 'in_progress')
const refollow = async ($: EngineInterface) => {
  if (await read($, stepsFollow)) return
  const scrolled = await read($, stepsScrolledAt)
  const left = FOLLOW_GRACE_MS - ((await $.clock.now()) - scrolled)
  if (left <= 0) return update($, stepsFollow, () => true)
  // A wheel during the wait starts its own grace: this one stands down.
  $.clock.after(left, async () => {
    if ((await read($, stepsScrolledAt)) !== scrolled) return
    await update($, stepsFollow, () => true)
    $.ui.invalidate('ui.render')
  })
}

// What this turn's tool calls read or fetched, by kind.
const used = atom({ plugin: 'margin', key: 'used' } as const, EMPTY_USED)
// Claude's last intent report.
const intent = atom({ plugin: 'margin', key: 'intent' } as const, EMPTY_INTENT)
// This turn's spend in list USD, as cost-trace read it; null while unknown.
const spend = atom({ plugin: 'margin', key: 'spend' } as const, { turn: -1, usd: null } as { turn: number; usd: number | null })
// Whether experimental.bursar is on, read at session start and at each turn start.
const bursar = atom({ plugin: 'margin', key: 'bursar' } as const, false)
// Agents the main loop started, kept past their end: no event says one finished, the list does.
const spawns = atom({ plugin: 'margin', key: 'spawns' } as const, [] as Spawn[])
// Bumped per user prompt: tells this turn's agents from earlier ones.
const turns = atom({ plugin: 'margin', key: 'turns' } as const, 0)
// When the typed prompt that began this turn was sent, in ms; a background agent's result does not reset it.
const turnStart = atom({ plugin: 'margin', key: 'turnStart' } as const, 0)
// Last turn's start and spend: a stop before Claude reports brings its meters back with its report.
const lastTurn = atom({ plugin: 'margin', key: 'lastTurn' } as const, { start: 0, spend: { turn: -1, usd: null } as { turn: number; usd: number | null } })
// The step whose agents all show, past the 3 each shows folded; -1 for none.
const expanded = atom({ plugin: 'margin', key: 'expanded' } as const, -1)
// The Git tab's open modal, or none; a top of -1 opens the branch modal on the current branch.
const modal = atom({ plugin: 'margin', key: 'modal' } as const, null as Modal | null)
let rerunning = false
// GitHub's PRs for this repo, read on a timer off the draw path; each PR's modal details once opened.
const gh = atom({ plugin: 'margin', key: 'gh' } as const, { at: 0, remote: '', prs: [] } as Gh)
const prViews = atom({ plugin: 'margin', key: 'prViews' } as const, {} as Record<number, PrView>)
// Each opened commit: its row as COMMITS drew it, so the modal outlives a scroll, and its body and files once read.
const commitViews = atom({ plugin: 'margin', key: 'commitViews' } as const, {} as Record<string, { row: LogRow; view?: CommitView }>)
// The agent whose transcript the main view shows, as the pane last drew: a press on its row goes back.
let viewing: string | undefined

// TOPICS: what this chat is about, read from its prompts alone.
const overview = atom({ plugin: 'margin', key: 'overview' } as const, EMPTY_OVERVIEW)

// Claude reports its own intent through this tool; the rule says when.
const INTENT_TOOL = 'mcp__margin__intent'
const INTENT_RULE = [
  'Intent reporting: the user watches a side panel showing your reading of their request and your take on it.',
  `Call the \`${INTENT_TOOL}\` tool with wants, take and steps at the start of every turn that answers a user prompt, as the first block of your message, before any other tool call in it.`,
  'Then ping it as {"now": n}, n the 1-based step, as the first block of the message that starts a new step, and only then, as a ping splits the chat\'s tool rows;',
  'send wants, take and steps again only when your reading or steps change. Never call it alone just to mark the last step done:',
  'your answer closes it. Do not mention the tool in your reply. Write wants, take (label and why included) and steps in the language the user writes in; the English examples below only illustrate meaning.',
  'A message the user sent while you were working changes your reading: send a full report at your next message, with wants covering both asks and finished steps kept as completed, or a fresh one when the message replaces the work.',
  "When a step spawns agents, list each Agent call's name in that step's agents when you passed one, else its description, exactly as passed, and keep listing them when you redraft. Pass a `name` parameter on each Agent call, unless agent teams are on: the tool accepts it though its schema does not list it. Make it a playful kebab-case character name, not a job label, and switch styles from one agent to the next. Never reuse one this session. When a hook gives start letters, begin each new name with the next one.",
  'take is your reaction to the ask, given before any work; never the answer. On a work ask: your stance on doing it as asked. On a question with no work: how sure you are and what you will check, or a premise you doubt; never your expected answer, even when context already holds it: name the source, not what it says.',
  'Bad: "fairly sure, wording invites a mini-answer". Good: "fairly sure, will read the take rule".',
  "stance: fine = you would do it as asked; concern = you would do it but see a real risk or a better way; against = you'd want the user to reconsider before you act: the ask as stated is irreversible, bypasses a safeguard (review, CI, backup, confirmation), or breaks a stated rule. Pick against over concern whenever one of these holds, even if you would still do it after confirming; unsure = you cannot judge yet.",
  'label: required, 1 or 2 words saying how sure you are, never what the work is. Examples: fine "sure", "confident"; concern "wary", "fairly sure"; against "doubtful", "very wary"; unsure "unsure", "can\'t tell". A degree of certainty, never a feeling such as "excited" or "happy". Write label and why in the user\'s language: these English examples show meaning, never words to copy.',
  'why: required, one clause, about 60 characters at most: what you will do or doubt, and why. It follows the label after a comma, so start it lower case unless the first word is a name. With unsure, the why names the input you will check (a file, a command or the session), never a finding.',
].join(' ')
// An answer closed every step; an interrupt left some open, for pings to pick back up.
const isAnswered = (now: Intent) => now.ended && now.steps.every(step => step.status === 'completed')
// Background agents Claude started: each one's result comes back as a task notification.
const runningAgents = async ($: EngineInterface) =>
  (await $.agent.list().catch(() => []))
    .filter(agent => agent.parentId === undefined && agent.spawnedBy === undefined && agent.teammateId === undefined && ['pending', 'running', 'waiting'].includes(agent.status))
// A plugin's agent is dropped once the list names its plugin; one the list lost keeps its last status.
const refreshSpawns = async ($: EngineInterface) => {
  const listed = new Map((await $.agent.list().catch(() => [])).map(agent => [agent.id, agent]))
  await update($, spawns, now =>
    now.flatMap(one => {
      const agent = listed.get(one.id)
      return !agent ? [one] : agent.spawnedBy !== undefined ? [] : [{ ...one, status: agent.status }]
    }),
  )
}
const refreshSpend = async ($: EngineInterface) => {
  if (!(await read($, bursar))) return
  const turn = await read($, turns)
  const from = await read($, turnStart)
  const run = await $.process.run(['node', `${await configDir($)}/hooks/cost-trace.mjs`, 'tokens', await $.session.id()]).catch(() => undefined)
  // A stop restored last turn's start and spend while this ran: its write would clobber them.
  if ((await read($, turnStart)) !== from) return
  const prev = await read($, spend)
  await update($, spend, () => ({ turn, usd: keepSpend(run ? readSpend(run.stdout) : undefined, prev, turn) }))
}
const INTENT_SPEC = {
  name: 'intent',
  // The rule rides here, not in prompt.compose: the sec-default guard skips a user mod's system prompt edits.
  description: `Report how you read the user request and your take on it, for the side panel. Returns ok, or a \`bursar:\` line to act on. ${INTENT_RULE}`,
  isDeferred: false,
  inputSchema: {
    type: 'object',
    properties: {
      wants: { type: 'string', description: 'what the user wants, 1-2 lines; full report only' },
      take: {
        type: 'object',
        description: 'your reaction to the ask, before any work; full report only',
        properties: {
          stance: { enum: ['fine', 'concern', 'against', 'unsure'] },
          label: { type: 'string' },
          why: { type: 'string' },
        },
        required: ['stance', 'label', 'why'],
      },
      estimate: ESTIMATE_SCHEMA,
      now: { type: 'integer', minimum: 1, description: 'progress ping: the 1-based step you are working on' },
      steps: {
        type: 'array',
        items: {
          type: 'object',
          properties: {
            text: { type: 'string' },
            status: { enum: ['pending', 'in_progress', 'completed'] },
            agents: { type: 'array', items: { type: 'string' }, description: "each Agent call's name when passed, else its description, exactly as passed" },
          },
          required: ['text', 'status'],
        },
      },
    },
  },
} as const
const PROMPTS_ARE = 'These are the prompts a user sent in one coding-assistant chat, oldest first.'
// Told to cover all topics, the line listed them; told the one goal they serve, it named one (replayed over past chats).
const SESSION_LINE =
  'Reply with one line starting "> ": what the whole session is about: the one goal all its topics serve (the current ones and any new last one), in one short sentence of at most 15 words, never a list of them, with no file names, branches, PR numbers or step details,'
const IN_LANGUAGE = 'Write them in the language the user writes in.'
// Told only what a topic is not, the model made topics of asks about how to run the chat:
// 6 of 43 first-read topics over 6 past chats, 0 of 29 with this (replayed once each).
const TOPIC_IS = [
  'A topic is a piece of work, named by what it produces or settles, such as a feature, a fix, a doc or a decision.',
  'Asks that only steer how the assistant runs this chat, such as which model or subagents, reply style, review, tests, commit or push,',
  'belong to the topic they serve and never make a topic of their own; nor do one-off questions or tool checks.',
].join(' ')
const OVERVIEW_ASK = [
  PROMPTS_ARE,
  'Group them into topics: the pieces of work the chat covered, oldest first, the newest work last.',
  TOPIC_IS,
  SESSION_LINE,
  'then only the topics, one per line, each starting "- ", at most 8 words.',
  IN_LANGUAGE,
].join(' ')
// Regrouped from scratch, every read reworded every line; kept whole, broad topics swallowed new work
// and went stale. Sent back whole, Opus could still drop or reword them, so it now answers only the last
// one and the code keeps the rest: about 70% less output, 0 of 18 bad replies (replayed over past chats).
const LATEST_ASK = [
  PROMPTS_ARE,
  SESSION_LINE,
  'Reply with only the session line, then the last topic: reworded to fit the newest prompts, or kept word for word',
  'and followed by a new last topic when they start a different piece of work, so one or two lines each starting "- ", at most 8 words.',
  IN_LANGUAGE,
].join(' ')
const OVERVIEW_KEEP = [
  TOPIC_IS,
  'Current topics, shown to the user, oldest first; all but the last stay as they are:',
].join(' ')
// Written fresh, the summary was reworded every read; sent back, it held until the work changed (replayed over past chats).
const SESSION_KEEP =
  'Current session line, shown to the user: keep it word for word unless the newest prompts change what the whole session is about; then write a new one:'
// Always sent back, the line changed on 7 of 183 replayed reads and kept naming old work. Written fresh after
// a read that added a topic or once the prompts pass one of these counts, it changed on 83 of 185.
const SESSION_REFRESH = [4, 8, 16, 32, 64]
// Bounds the reply on a long chat; replays merged cleanly at 10 and 20.
const OVERVIEW_CAP = 30
// Below the cap, so a merge always shrinks the list: asked for at most 30, Opus sent 30 back unmerged.
const MERGE_TO = 20
const OVERVIEW_TOKENS = 2000
// Exact counts: told only "at the limit", Opus sent 32 topics back unchanged.
const overviewMerge = (count: number) =>
  [
    `There are ${count} current topics, shown to the user; the reply must have at most ${MERGE_TO} lines,`,
    'so combine the most closely related topics into fewer lines, keep the newest few lines word for word, in order,',
    'and reword the last to fit the newest prompts or add a new last topic when they start a different piece of work:',
  ].join(' ')
// A merge replaces the list, so one that drops the newest lines the user saw is refused.
const keptTopics = (shown: string[], topics: string[]) =>
  topics.length <= MERGE_TO && shown.slice(-4, -1).every(topic => topics.includes(topic))
export const parseTopics = (text: string) =>
  text
    .split('\n')
    .flatMap(line => /^\s*[-•*]\s+(.+)$/.exec(line)?.[1]?.trim() ?? [])
export const parseSummary = (text: string) => /^[ \t]*>[ \t]+(\S.*)$/m.exec(text)?.[1]?.trim()
// A newer run's seq drops an older answer; stale marks a read the hidden tab still owes, as on load.
let overviewSeq = 0
let overviewStale = true
const overviewShown = async ($: EngineInterface) =>
  (await read($, tab)) === 'Overview' && (await $.ui.panes()).some(pane => pane.id === PANE && pane.isPlaced)
// Reads only while the tab shows, so its cost follows use.
// retries: a submit's row may reach the chat file after its hook runs, and a mod's sent prompt is in no history file.
// fromPeer: a peer message's submit, which only a session with no prompt of its own reads for.
const readOverview = async ($: EngineInterface, retries = 0, fromPeer = false) => {
  overviewStale = true
  if (!(await overviewShown($).catch(() => false))) return
  overviewStale = false
  // A peer read that turns out not needed must not drop a read in flight: it takes its seq once it knows.
  let seq = fromPeer ? -1 : ++overviewSeq
  // Newest first from history and the chat file; a paste can be long, its head says enough.
  const [typed, sent] = await Promise.all([pastPrompts($), sentPrompts($)])
  const own = [...typed, ...sent.filter(one => 'sent' in one)].filter(prompt => !isBareCommand(prompt))
  if (fromPeer) {
    // With prompts of its own, a session's peer messages are reports back, not its work.
    if (own.length) return
    seq = ++overviewSeq
  }
  const prompts = (own.length ? own : sent.filter(prompt => !isBareCommand(prompt))).sort((a, b) => b.timestamp - a.timestamp).slice(0, MAX_PROMPTS).reverse()
  if (!prompts.length) {
    overviewStale = true
    // Checked when it fires: a newer read or /clear in the wait ends this chain.
    if (retries > 0) $.clock.after(500, () => seq === overviewSeq && readOverview($, retries - 1, fromPeer))
    return
  }
  await update($, overview, now => ({ ...now, running: true }))
  try {
    const { topics: shown, summary: was, prompts: before = 0, grew } = await read($, overview)
    const merging = shown.length >= OVERVIEW_CAP
    const refresh = grew || SESSION_REFRESH.some(mark => before < mark && mark <= prompts.length)
    // The first read and a merge get the whole list back; any other read only the last topic or two.
    const latest = shown.length > 0 && !merging
    const keep = (was && !refresh ? `\n${SESSION_KEEP}\n> ${was}` : '') + (shown.length ? `\n${merging ? overviewMerge(shown.length) : OVERVIEW_KEEP}\n${shown.map(topic => `- ${topic}`).join('\n')}` : '')
    const prompt = `${latest ? LATEST_ASK : OVERVIEW_ASK}${keep}\n\nPrompts:\n${prompts.map(one => `- ${flat(one.display).slice(0, 'sent' in one ? SENT_CAP : 300)}`).join('\n')}`
    const ask = () => $.model.complete({ model: 'opus', prompt, effort: 'low', maxTokens: OVERVIEW_TOKENS, timeoutMs: 20_000 })
    let reply = await ask()
    // A timeout leaves SESSION and TOPIC empty until the next prompt, so retry it once.
    if (!reply.isAnswered && reply.reason === 'aborted' && seq === overviewSeq) reply = await ask()
    if (seq !== overviewSeq) {
      t.event('overview.read', { dropped: 'newer read started' }, 'debug')
      return
    }
    const got = reply.isAnswered ? parseTopics(reply.text) : []
    const kept = latest ? shown.slice(0, -1) : []
    // An echo of the kept topics is dropped only when exact: one reworded on the way back would add a near-copy.
    const echoed = kept.length > 0 && kept.every((topic, i) => got[i] === topic)
    const fresh = [...new Set(echoed ? got.slice(kept.length) : got)]
    const topics = [...kept, ...fresh]
    const summary = reply.isAnswered ? parseSummary(reply.text) : undefined
    // A cut reply loses its last lines, the current topic among them.
    const failed = !reply.isAnswered
      ? reply.reason
      : !fresh.length
        ? 'unreadable'
        : reply.usage.output_tokens >= OVERVIEW_TOKENS
          ? 'cut short'
          : (latest ? fresh.length <= 2 : !merging || keptTopics(shown, topics))
            ? undefined
            : 'dropped topics'
    t.event('overview.read', { prompts: prompts.length, topics: topics.length, failed })
    await update($, overview, now => (failed ? { ...now, running: false, failed } : { topics, summary: summary ?? now.summary, running: false, prompts: prompts.length, grew: topics.length > shown.length }))
  } catch (err) {
    t.error('overview.read', err)
    // complete rejects on a request the engine refuses to send (a blocked model).
    if (seq === overviewSeq) await update($, overview, now => ({ ...now, running: false, failed: 'error' }))
  }
}

const PASTE = /\[Pasted text #(\d+)(?: \+\d+ lines)?\]/g
// A pasted "/x" is sent as a prompt; only a typed one runs. A path ("/home/…") is a prompt too.
const isCommand = (prompt: Prompt) => /^\/[\w:-]+(\s|$)/.test(prompt.typed ?? prompt.display)
// A command's args can carry the ask ("/blueprint add CSV export"); a bare one says nothing of the work.
const isBareCommand = (prompt: Prompt) => /^\/[\w:-]+\s*$/.test(prompt.typed ?? prompt.display)
// A ! shell command is "!cmd" in history, wrapped in bash-input tags in the chat.
const shell = (text: string) => text.replace(/^<bash-input>([\s\S]*)<\/bash-input>$/, '!$1')

// History keeps a long paste as a placeholder, its text inline or, longer still, in paste-cache.
const unpaste = async ($: EngineInterface, dir: string, row: any): Promise<string> => {
  let text: string = row.display
  for (const [tag, id] of row.display.matchAll(PASTE)) {
    const paste = row.pastedContents?.[id]
    const body =
      paste?.content ??
      (paste?.contentHash
        ? await $.fs.read(`${dir}/paste-cache/${paste.contentHash}.txt`).then(String, () => undefined)
        : undefined)
    if (typeof body === 'string') text = text.replace(tag, () => body)
  }
  return text
}

// This chat's prompts from Claude Code's prompt history, keyed by session id:
// the session's cwd follows a shell `cd`, so a folder match drifts.
// grep takes only this chat's lines, as the history of every chat outgrows what $.fs.read takes
// (4 MiB); read whole where no process runs (desktop).
// -a: a crash can leave NUL bytes, and grep then takes the file for binary and prints no line.
// /quit, /exit, /resume and /clear only leave this chat, /rewind only opens its picker, /margin
// only toggles this pane.
const LEAVES = /^\/(quit|exit|resume|clear|rewind|margin)\b/
const pastPrompts = async ($: EngineInterface): Promise<Prompt[]> => {
  const [dir, sessionId] = await Promise.all([configDir($), $.session.id()])
  const path = `${dir}/history.jsonl`
  let text: string
  try {
    text = (await $.process.run(['grep', '-a', '-F', '--', `"sessionId":"${sessionId}"`, path])).stdout
  } catch {
    try {
      text = String(await $.fs.read(path))
    } catch {
      return []
    }
  }
  const prompts: Prompt[] = []
  for (const line of text.split('\n')) {
    try {
      const row = JSON.parse(line)
      if (row.sessionId === sessionId && typeof row.display === 'string' && !LEAVES.test(row.display)) {
        const display = await unpaste($, dir, row)
        const typed = display === row.display ? {} : { typed: row.display }
        prompts.push({ display, timestamp: Number(row.timestamp), ...typed })
      }
    } catch {
      // blank or partly written line
    }
  }

  return prompts.reverse()
}

// A mod's prompt sent as the user (primer's handoff) and a peer session's message are in the chat file only:
// history keeps typed prompts. -a: as in pastPrompts.
const sentPrompts = async ($: EngineInterface): Promise<(Prompt & ({ sent: true } | { peer: true }))[]> => {
  const path = await chatPath($).catch(() => '')
  if (!path) return []
  const { stdout } = await $.process.run(['grep', '-a', '-F', '-e', '"asUser":true', '-e', '"kind":"peer"', '--', path]).catch(() => ({ stdout: '' }))
  return stdout.split('\n').flatMap((line): (Prompt & ({ sent: true } | { peer: true }))[] => {
    try {
      const row = JSON.parse(line)
      const content = row.message?.content
      const timestamp = Date.parse(row.timestamp)
      // A peer message's body is its text without the wrapper the engine adds; senderTaskId marks a subagent's report.
      if (row.type === 'user' && row.origin?.kind === 'peer') return typeof row.origin.body === 'string' && !row.origin.senderTaskId && Number.isFinite(timestamp) ? [{ display: row.origin.body, timestamp, peer: true as const }] : []
      if (row.type !== 'user' || row.isMeta || row.origin?.asUser !== true || typeof content !== 'string' || !Number.isFinite(timestamp)) return []
      // primer puts the user's ask after a note of 4000+ characters: first, it survives SENT_CAP.
      const [note, ask] = content.split(HANDOFF_ASK)
      return [{ display: ask ? `${ask}\n\n${note}` : content, timestamp, sent: true as const }]
    } catch {
      return []
    }
  })
}
// A handoff's header fills the first 300 characters.
const SENT_CAP = 2000
// primer's heading over the user's ask in its handoff.
const HANDOFF_ASK = "\n## User's ask\n\n"

// The chat wraps a paste in <pasted_content> tags; history keeps it bare. A control character (a
// pasted escape sequence) would get the whole pane refused, so it reads as a space.
const flat = (text: string) =>
  text
    .replace(/<\/?pasted_content[^>]*>/g, '')
    .replace(/[\s\x00-\x1f\x7f]+/g, ' ')
    .trim()

const STANCES = ['fine', 'concern', 'against', 'unsure']
const readTake = (raw: { stance?: unknown; label?: unknown; why?: unknown } | undefined): Take | undefined => {
  if (!raw || !STANCES.includes(raw.stance as string)) return undefined
  const label = typeof raw.label === 'string' ? flat(raw.label) : ''
  if (!label) return undefined
  const why = typeof raw.why === 'string' ? flat(raw.why) : ''
  return { stance: raw.stance as Take['stance'], label, ...(why && { why }) }
}

// A prompt typed while a turn runs reaches the chat as a queued note, never a user message, so
// it is remembered here per session: one key each, for the newest MID_TURN_SESSIONS sessions, as
// the store caps at 4 MiB.
const MID_TURN_SESSIONS = 50
// How the engine tells the model of a note, right before its text.
const MID_TURN_SAYS = 'user sent a new message while you were working:\n'
const midTurnKey = async ($: EngineInterface) => `midTurn:${await $.session.id()}`
const midTurn = async ($: EngineInterface) => {
  const kept = await $.store.get(await midTurnKey($)).catch(() => undefined)
  return Array.isArray(kept) ? kept.filter((text): text is string => typeof text === 'string') : []
}

// Which prompts (newest first) are still matched by `texts`, a repeated prompt's newest copies first.
const found = (prompts: Prompt[], texts: string[]) => {
  const left = new Map<string, number>()
  for (const text of texts) left.set(flat(text), (left.get(flat(text)) ?? 0) + 1)
  return prompts.map(prompt => {
    const n = left.get(flat(prompt.display)) ?? 0
    if (n) left.set(flat(prompt.display), n - 1)
    return n > 0
  })
}

// $.session.messages reads at most the newest 4096 entries.
const READ_MAX = 4096

// Which prompts (newest first) are still in the chat, with a marker opening each run of gone ones:
// a run reaching the oldest was compacted away if the chat ever was (`compacted`), else rewound like
// any other (an Esc-cancel looks the same). A compacted prompt the chat still shows stays live, the
// marker on the first the model lost. A capped read (the newest READ_MAX entries) says nothing of prompts
// older than it holds.
export const gone = (
  prompts: Prompt[],
  chat: string[],
  model: string[],
  notes: string[] = [],
  capped = { chat: false, model: false },
  compacted = true,
): { isLive: boolean; marker?: 'Rewound' | 'Compacted' }[] => {
  // A slash command is never in the chat as typed, nor a paste whose text paste-cache dropped,
  // so each takes the state of the run around it.
  const real = prompts.map(prompt => !isCommand(prompt) && !/\[Pasted text #\d+/.test(prompt.display))
  // A stored mid-turn note is never a chat message: it counts while a prompt sent before it does,
  // which a reload after a compaction drops along with it.
  const oldest = found(prompts, chat).lastIndexOf(true)
  // A /rewind drops the note from what the model is sent, never from the store: with that read whole
  // and no compaction, a note counts only while the model still holds it.
  // shortcut: matches the engine's mid-turn wording; if it changes, mid-turn prompts show dim. Upgrade
  // to a mod API field for mid-turn messages if one ships.
  const isModelWhole = model.length > 0 && !capped.model && !compacted
  const kept = notes.filter(note => {
    const at = prompts.findIndex(prompt => flat(prompt.display) === flat(note))
    return at >= 0 && at < oldest && (!isModelWhole || model.some(text => text.includes(`${MID_TURN_SAYS}${note}\n\n`)))
  })
  const inChat = found(prompts, chat.concat(kept)).map((hit, i) => hit && real[i])
  const inModel = found(prompts, model).map((hit, i) => hit && real[i])
  // An empty read failed; a chat reloaded after a compaction holds no prompt until one is typed.
  if (!chat.length) return prompts.map(() => ({ isLive: true }))
  // Compaction drops the oldest part, so only prompts older than any the model sees count; a model
  // holding none (right after /compact) lost them all.
  const seen = inModel.lastIndexOf(true)
  const cut = model.length && !capped.model ? inChat.findIndex((hit, i) => i > seen && hit && !inModel[i]) : -1
  let isOpen = false
  const rows = prompts.map((_, i): { isLive: boolean; marker?: 'Rewound' | 'Compacted' } => {
    if (capped.chat && i > oldest) return { isLive: true }
    if (!real[i]) {
      const older = inChat.findIndex((_, j) => j > i && real[j])
      return { isLive: !(isOpen && (older < 0 || !inChat[older])) }
    }
    if (inChat[i]) {
      isOpen = false
      return i === cut ? { isLive: true, marker: 'Compacted' } : { isLive: true }
    }
    if (isOpen) return { isLive: false }
    isOpen = true
    return { isLive: false, marker: !compacted || inChat.slice(i).some(Boolean) ? 'Rewound' : 'Compacted' }
  })
  // Only the newest compaction is marked, right under the /compact that ran it when one sits above.
  let at = rows.findIndex(row => row.marker === 'Compacted')
  for (let i = at - 1; at > 0 && i >= 0 && !real[i]; i--)
    if (/^\/compact\b/.test(prompts[i]!.typed ?? prompts[i]!.display)) at = i + 1
  return rows.map(({ marker, ...row }, i) =>
    i === at ? { ...row, marker: 'Compacted' } : marker === 'Rewound' ? { ...row, marker } : row,
  )
}
// The History tab's reads, and which prompts they leave live.
const readHistory = async ($: EngineInterface) => {
  const all = await pastPrompts($)
  const prompts = all.slice(0, MAX_PROMPTS)
  // A failed read marks nothing (see gone) instead of blanking the tab.
  const queued = await midTurn($)
  const chatRead = await $.session.messages().catch(() => [])
  const sent = chatRead
    .filter(message => message.role === 'user' && !message.toolResults?.length && message.text)
    .map(message => shell(message.text))
  // A mid-turn prompt is never a chat message, nor most slash commands (/compact is): reachable
  // once drawn. One sent as a turn ended landed as a normal message instead.
  const landed = new Set(sent.map(flat))
  const drawnOnly = new Set(queued.map(flat).filter(text => !landed.has(text)))
  const commands = new Set(sent.flatMap(text => typedCommand(text) ?? []))
  // What the model is sent: the last compaction's summary in place of what it replaced.
  // Each text block alone, as reminders ride in the same message; of tool results only those a
  // mid-turn note rides in, as any other could read as a prompt.
  const modelRead = await $.session.messages({ as: 'api' }).catch(() => [])
  const model = modelRead
    .filter(message => message.role === 'user')
    .flatMap(message =>
      message.content.flatMap(block =>
        typeof block.text === 'string'
          ? [shell(block.text)]
          : typeof block.content === 'string' && block.content.includes(MID_TURN_SAYS)
            ? [block.content]
            : [],
      ),
    )
  const capped = { chat: chatRead.length >= READ_MAX, model: modelRead.length >= READ_MAX }
  // A compaction leaves a compact_boundary row in the chat's file; grep exits 1 on none. A failed
  // read counts as compacted.
  const boundary = await chatPath($)
    .then(path => $.process.run(['grep', '-a', '-F', '-q', '--', '"subtype":"compact_boundary"', path]))
    .catch(() => undefined)
  return { all, prompts, drawnOnly, commands, rows: gone(prompts, sent, model, queued, capped, boundary?.exitCode !== 1) }
}
// Kept for up to READ_TTL, or until a prompt is sent: a chat scroll redraws the pane many times a
// second, and every read grows with the chat.
const READ_TTL = 1000
let historyRead: { key: string; at: number; reads: ReturnType<typeof readHistory> } | undefined

// The divider the last notch moved, with its pointer row and time: it moves off the pointer, so notches on that
// row less than WHEEL_HOLD ms apart keep moving it.
let wheeling: { zone: 'git'; row: number; at: number } | undefined
// A row's leave, held LEAVE_HOLD ms: a move onto the next row posts its enter just after, and a draw between the two
// drops the cards under the left row's card for a frame. An enter in time takes it in; else it lands alone.
const LEAVE_HOLD = 30
let leaving: { row: string; n: number } | undefined
let leaves = 0

// The chat's own file holds every prompt's message id, drawn or not; searched with grep, as it
// outgrows what $.fs.read takes whole. A repeated prompt resolves to the copy sent nearest the
// history entry's time.
// Found by session id, not rebuilt from the root: Claude Code cuts a long root's folder name and
// hashes it, and /cd or a worktree move changes the root. Kept once found.
const chatPaths = new Map<string, string>()
const chatPath = async ($: EngineInterface) => {
  const [dir, sessionId] = await Promise.all([configDir($), $.session.id()])
  if (!chatPaths.has(sessionId)) {
    // -H: projects/ may be a link (a second config dir sharing one), and find skips a linked start point without it.
    const { stdout } = await $.process.run(['find', '-H', `${dir}/projects`, '-maxdepth', '2', '-name', `${sessionId}.jsonl`])
    const path = stdout.split('\n')[0]
    if (path) chatPaths.set(sessionId, path)
  }
  return chatPaths.get(sessionId) ?? ''
}
// -a: as in pastPrompts.
const transcriptId = async ($: EngineInterface, prompt: Prompt) => {
  try {
    const path = await chatPath($)
    if (isCommand(prompt)) {
      // -A1: the output line follows its command's row.
      const name = `<command-name>${prompt.display.split(/\s/, 1)[0]}</command-name>`
      const { stdout } = await $.process.run(['grep', '-a', '-F', '-A1', '--', name, path])
      return nearestCommandId(stdout, prompt)
    }
    const patterns = needles(prompt.typed ?? prompt.display).flatMap(text => ['-e', text])
    const { stdout } = await $.process.run(['grep', '-a', '-F', ...patterns, '--', path])
    return nearestId(stdout, prompt)
  } catch {
    return undefined
  }
}

// How a prompt's row in the chat file opens, JSON-escaped: its first line up to any paste, as the
// chat wraps a paste in tags; one opening with a paste, by that tag. A prompt sent with an image
// opens a text block.
export const needles = (typed: string) => {
  const first = typed.split(/\n|\[Pasted text #/)[0]
  const head = JSON.stringify(first?.startsWith('!') ? `<bash-input>${first.slice(1)}` : first || '\n\n<pasted_content id=').slice(0, -1)
  return [`"content":${head}`, `"text":${head}`]
}

// A prompt's text: the content itself, or the text blocks beside an image; a tool result is none.
const promptText = (content: unknown) => {
  if (typeof content === 'string') return content
  if (!Array.isArray(content) || !content.length || content.some(block => !['text', 'image'].includes(block?.type))) return
  return content.flatMap(block => (block.type === 'text' ? [String(block.text)] : [])).join('\n')
}

// The ids the chat file's last rows may be drawn under, newest first: a line's tool calls and
// results (a tool row's), then its own (a message row's).
export const lastRowIds = (tail: string) => [
  ...new Set(
    tail
      .split('\n')
      .reverse()
      .flatMap(line => {
        try {
          const row = JSON.parse(line)
          const blocks: { id?: unknown; tool_use_id?: unknown }[] = Array.isArray(row.message?.content) ? row.message.content : []
          return [...blocks.map(block => block.id ?? block.tool_use_id).reverse(), row.uuid].filter((id): id is string => typeof id === 'string')
        } catch {
          // blank or partly written line
          return []
        }
      }),
  ),
]
export const nearestId = (text: string, prompt: Prompt) => {
  let best: { id: string; gap: number } | undefined
  for (const line of text.split('\n')) {
    try {
      const row = JSON.parse(line)
      const text = promptText(row.message?.content)
      if (row.type !== 'user' || text === undefined || flat(shell(text)) !== flat(prompt.display)) continue
      const gap = Math.abs(Date.parse(row.timestamp) - prompt.timestamp)
      if (!best || gap < best.gap) best = { id: row.uuid, gap }
    } catch {
      // blank or partly written line
    }
  }

  return best?.id
}

// A slash command is stored as its own row, then its output line's, which is the row the chat
// draws; a repeated command resolves to the run nearest the history entry's time.
// A command row's "/name args", flattened; undefined for any other text.
const typedCommand = (text: string) => {
  const name = /<command-name>(.*?)<\/command-name>/.exec(text)?.[1]
  const args = /<command-args>([\s\S]*?)<\/command-args>/.exec(text)?.[1] ?? ''
  return name ? flat(`${name} ${args}`) : undefined
}

export const nearestCommandId = (text: string, prompt: Prompt) => {
  const rows = text.split('\n').flatMap(line => {
    try {
      return [JSON.parse(line)]
    } catch {
      return [] // blank, partly written, or grep's -- separator
    }
  })
  let best: { id: string; gap: number } | undefined
  for (const row of rows) {
    const content = row.content ?? row.message?.content
    if (typeof content !== 'string') continue
    if (typedCommand(content) !== flat(prompt.display)) continue
    const output = rows.find(next => next.parentUuid === row.uuid)
    const gap = Math.abs(Date.parse(row.timestamp) - prompt.timestamp)
    if (output && (!best || gap < best.gap)) best = { id: output.uuid, gap }
  }

  return best?.id
}

// Transcript row ids by prompt text, learned as rows draw (a render hook may not write $.state).
// Empty after a reload until rows redraw; a repeated prompt maps to the row drawn last.
const rowIds = new Map<string, string>()
// Redraws within 100 ms, once however many rows moved or drew meanwhile. It redraws every chat row
// this plugin hooks too, which is what makes the rows that did not move say where they are again
// (History lights only rows reported since the last settle). Due by the clock, not a flag: a timer dropped with the draw that set it holds off
// nothing past its 100 ms.
let due = -Infinity
const redrawSoon = async ($: EngineInterface) => {
  const at = await $.clock.now().catch(() => undefined)
  if (at === undefined || at < due) return
  due = at + 100
  $.clock.after(100, () => idle().then(() => $.ui.invalidate('ui.render')))
}
// A chat move redraws the pane alone. The checks live here, in a clock callback: a state read during a
// chat row's draw would subscribe that row to the state.
let paneDue = -Infinity
let moveAt = -Infinity
let moveUnplaced = false
const paneSoon = async ($: EngineInterface) => {
  const at = await $.clock.now().catch(() => undefined)
  if (at === undefined || at < paneDue) return
  paneDue = at + 100
  $.clock.after(100, () => paneDraw($))
}
const paneDraw = async ($: EngineInterface) => {
  if ((await read($, tab)) !== 'History') return
  if (!(await isPlaced($))) {
    moveUnplaced = true
    return
  }
  await redrawPane($)
  if (moveAt > settleAt) {
    const seq = ++settleSeq
    $.clock.after(Math.max(0, moveAt + SCROLL_SETTLE - (await $.clock.now())), () => seq === settleSeq && settle($))
  }
}
// Each draw finishes only after the one started before it: once an older draw finished after a
// newer one, the terminal dropped every click on the pane until the next redraw. A draw that never
// settled would hold back the ones after it.
let lastDraw: Promise<unknown> = Promise.resolve()
export const ordered = <T,>(draw: () => Promise<T>) => {
  const before = lastDraw
  const result = draw().finally(() => before)
  lastDraw = result.catch(err => {
    t.error('pane.draw.rejected', err)
    return undefined
  })
  return result
}
// Settles once no pane draw runs: a redraw started during one drops it, and the reads it awaits.
const idle = async () => {
  for (let draw = lastDraw; ; draw = lastDraw) {
    await draw
    if (draw === lastDraw) return
  }
}
// Every PR of this repo in one gh call, off the draw path: with checks it takes seconds. A failed call (no gh,
// logged out, no GitHub remote) keeps what was read before.
const GH_FIELDS = 'number,title,state,isDraft,headRefName,baseRefName,isCrossRepository,author,createdAt,mergedAt,closedAt,additions,deletions,changedFiles,mergeable,statusCheckRollup,url'
// Kept with the origin it came from: after a shell cd into another repo, the draw shows none of it.
// Open PRs read on their own: one older than the 50 newest of all states would be lost.
const readGh = async ($: EngineInterface) => {
  const list = (state: string, limit: string) => $.process.run(['gh', 'pr', 'list', '--state', state, '--limit', limit, '--json', GH_FIELDS]).catch(() => undefined)
  const [run, open, origin] = await Promise.all([list('all', '50'), list('open', '100'), $.process.run(['git', 'remote', 'get-url', 'origin']).catch(() => undefined)])
  const remote = origin?.exitCode === 0 ? origin.stdout.trim() : ''
  if (run?.exitCode !== 0) return
  // Written only when it changed: each write draws the pane, and a tab press's second draw drops the next click.
  const all = parsePrs(run.stdout), seen = new Set(all.map(pr => pr.n))
  // A failed open-only call still leaves the newest 50.
  const prs = [...all, ...(open?.exitCode === 0 ? parsePrs(open.stdout) : []).filter(pr => !seen.has(pr.n))]
  const was = await read($, gh)
  if (was.remote === remote && JSON.stringify(prs) === JSON.stringify(was.prs)) return
  const at = await $.clock.now()
  await update($, gh, () => ({ at, remote, prs }))
}
// One commit's body and files, read each time its modal opens. A merge lists its files against its first parent.
const readCommitView = async ($: EngineInterface, sha: string) => {
  const show = (...argv: string[]) => $.process.run(['git', 'show', ...argv, sha]).then(run => (run.exitCode === 0 ? run.stdout : undefined), () => undefined)
  const [message, nameStatus, numstat] = await Promise.all([
    show('-s', '--format=%B'),
    show('--format=', '--name-status', '-z', '-M', '--diff-merges=first-parent'),
    show('--format=', '--numstat', '-z', '-M', '--diff-merges=first-parent'),
  ])
  if (message === undefined) return
  const view = parseCommitView(message, nameStatus ?? '', numstat ?? '')
  await update($, commitViews, all => (all[sha] ? { ...all, [sha]: { ...all[sha], view } } : all))
}
// One PR's description, commits and files, read when its modal opens; with a failed check's job, its last log lines.
const readPrView = async ($: EngineInterface, n: number, failed?: { name: string; job: string }) => {
  const [run, log] = await Promise.all([
    $.process.run(['gh', 'pr', 'view', String(n), '--json', 'body,commits,files']).catch(() => undefined),
    failed ? $.process.run(['gh', 'run', 'view', '--job', failed.job, '--log-failed']).catch(() => undefined) : undefined,
  ])
  const view = run?.exitCode === 0 ? parsePrView(run.stdout) : undefined
  if (!view) return
  // Each line: job, step, then a timestamp before the text.
  const lines = (log?.exitCode === 0 ? log.stdout.split('\n') : [])
    .filter(line => line.trim())
    .slice(-3)
    .map(line => printable(line.split('\t').at(-1)!.replace(/^\d{4}-\d\d-\d\dT[\d:.]+Z ?/, '').replace(/\x1b\[[\d;]*[A-Za-z]/g, '')))
  await update($, prViews, all => ({ ...all, [n]: { ...view, ...(failed && lines.length && { log: { check: failed.name, lines } }) } }))
}
// Reruns each failed run of a PR's checks, then reads the PR list again.
const rerunFailed = async ($: EngineInterface, runs: string[]) => {
  if (rerunning) return
  rerunning = true
  try {
    let started = true
    for (const id of runs) {
      const run = await $.process.run(['gh', 'run', 'rerun', id, '--failed']).catch(() => undefined)
      if (run?.exitCode !== 0) {
        started = false
        $.ui.toast(`gh run rerun failed: ${(run?.stderr ?? '').split('\n')[0]}`)
      }
    }
    if (started) $.ui.toast('Rerun started')
    await readGh($)
  } finally {
    rerunning = false
  }
}
// Unpins the Notes menu card for any press but its own; the field is not the card.
const unpinNotes = ($: EngineInterface, element?: string) => {
  if (!element?.startsWith('notes:menu') && !element?.startsWith('notes:name:') && notesEscape()) $.ui.invalidate('ui.render')
}
// When a tab was last picked, so an icon click does not undo a key pressed just before or during it.
let pickedAt = -Infinity
// `raise`: bring the tab's pane to the front; off when its pane is shown already, by a click on its engine tab.
const pick = async ($: EngineInterface, next: Tab, raise = true) => {
  pickedAt = await $.clock.now()
  unpinNotes($)
  if (next !== 'Memory' && (await read($, tab)) === 'Memory') leaveMemory()
  if (next !== (await read($, tab)) && (await read($, modal))) await setModal($, () => null)
  // Picking Git reads the repo afresh: it may have changed outside this chat.
  if (next === 'Git') resetGitReads()
  resetSeeds()
  const was = await read($, tab)
  if (next === 'Notes' && was !== 'Notes') await rereadCards($).catch(() => undefined)
  await update($, tab, () => next)
  const panes = await $.ui.panes().catch(() => [])
  // An icon tab whose pane is not open draws in the margin.
  Object.assign(host, panes.some(pane => pane.id === hostOf(next).id) ? hostOf(next) : hostOf(BAR[0]!))
  if (next === 'Settings') markStale()
  if (next === 'Usage') void readUsage($)
  // A click on an icon's engine tab leaves the keys where they are: a pane holding them can only be left by reopening
  // every pane, which blinks.
  if (raise) await raiseHost($, next, panes)
  // Off Settings in the margin, a reopen without focus gives the keys back.
  if (was === 'Settings' && next !== 'Settings' && host.id === PANE && panes.some(pane => pane.id === PANE && pane.isPlaced)) await $.ui.open(await paneArgs($)).catch(() => undefined)
  if (next === 'Overview' && overviewStale && (await isPlaced($))) $.clock.after(0, () => readOverview($))
  // Each write draws the pane; a second draw could land before the first, and the terminal
  // then dropped the next click.
  if ((await read($, notices)).includes(next)) await update($, notices, list => list.filter(one => one !== next))
  if (next === 'Git') {
    // Not awaited: a fetch can take a minute.
    void autoFetch($)
    void readGh($)
  }
  // The ring leaves the tab it was on, which would draw lit beside the new one; a note being written takes the keys.
  if (next === 'Notes' && notesEditing()) await focusNote($)
  else await $.ui.focus({ requestId: host.id, key: next }).catch(() => undefined)
}
const tabCommand = (name: string) => (name === 'Settings' ? 'claudzilla-settings' : `margin-${name.toLowerCase()}`)
// A pane waiting for room is not shown: the person's open places it.
const isPlaced = async ($: EngineInterface) => (await $.ui.panes()).some(pane => pane.id === PANE && pane.isPlaced)
const closePane = ($: EngineInterface) => $.ui.close({ id: PANE })
// Opened before a fresh margin, so the margin, opened last, is the pane shown. Read basicGlyphs first.
const openIcons = async (open: (args: { id: string; title: string }) => Promise<unknown>) => {
  for (const { id, tab: one } of ICON_PANES) await open({ id, title: isBasic() ? KEYS[one] : ICON[one] }).catch(() => undefined)
}
// True while front closes and reopens every pane: that close is no one closing the panel.
let fronting = false
// Brings the margin to the front: every pane closed and opened again in order, the margin last. Only a fresh open
// raises a pane once another pane holds the keys, and the margin is last, so the order stays.
const front = async ($: EngineInterface) => {
  fronting = true
  try {
    await closePane($).catch(() => undefined)
    for (const { id } of ICON_PANES) await $.ui.close({ id }).catch(() => undefined)
    await openIcons(args => $.ui.open(args))
    await $.ui.open(await paneArgs($)).catch(() => undefined)
  } finally {
    fronting = false
  }
}
// Shows the pane a picked tab draws in. An icon pane comes to the front in place, with the keys: a raise asks for
// focus, which the engine grants only while the prompt has the keys. Settings takes the keys in any case.
const raiseHost = async ($: EngineInterface, next: Tab, panes: UiPane[]) => {
  const to = hostOf(next)
  // A margin waiting for room, or closed, shows nothing to raise.
  if (!panes.some(one => one.id === PANE && one.isPlaced)) return
  // An icon pane not open leaves its tab to the margin, which draws the open tab.
  const pane = panes.find(one => one.id === to.id)
  if (to.id !== PANE) {
    if (pane && (!pane.isShown || next === 'Settings')) await $.ui.open({ ...paneBase, ...to, focus: true }).catch(() => undefined)
    // Settings in the margin takes the keys there.
    else if (!pane && next === 'Settings') await $.ui.open(await paneArgs($, true)).catch(() => undefined)
  } else {
    const shown = panes.find(one => one.id !== PANE && one.isShown && ICON_PANES.some(({ id }) => id === one.id))
    // A raise in place, unless the icon pane holds the keys: only then every pane reopens, which blinks. Read before
    // the raise: a read just after it may not show it yet.
    if (shown?.isFocused) await front($)
    else if (shown) await $.ui.open(await paneArgs($, true)).catch(() => undefined)
  }
}
// A click on an icon pane's engine tab shows that pane: its tab becomes the open one. Run by a timer, as a pane
// shown again is not always drawn again. A pick just made wins over a pane its raise has not shown yet.
const syncShown = async ($: EngineInterface) => {
  if (fronting || (await $.clock.now()) - pickedAt < 1000) return
  const panes = await $.ui.panes().catch(() => [])
  const shown = ICON_PANES.find(({ id }) => panes.find(pane => pane.id === id)?.isShown)
  if (shown && (await read($, tab)) !== shown.tab) await pick($, shown.tab, false)
}
// The pane's open arguments. While a Git modal is open the pane takes Escape as a close, which ui.close turns
// into closing the modal: the engine reports Escape and the pane's close mark alike.
// A pinned Notes menu card takes Escape too, to unpin.
const wantsEscape = async ($: EngineInterface) => !!(await read($, modal)) || (notesWantsEscape() && (await read($, tab)) === 'Notes')
let fieldDrawn = ''
// `focus`: picking the Settings tab hands the pane the keys; a reopen leaves them where they were, as on any tab.
const paneArgs = async ($: EngineInterface, focus = false) => {
  escapeSent.value = await wantsEscape($)
  return { ...paneBase, ...(focus && { focus: true as const }), ...(escapeSent.value && { closeOnEscape: true as const }) }
}
// Reopens an open pane when a pin opening or closing changed whether it takes Escape.
const syncEscape = async ($: EngineInterface) => {
  if ((await wantsEscape($)) === escapeSent.value || !(await $.ui.panes().catch(() => [])).some(pane => pane.id === PANE)) return
  await $.ui.open(await paneArgs($)).catch(() => undefined)
}
// Every open and close of a Git modal goes here, so Escape follows it; an open pane gets the new arguments.
const setModal = async ($: EngineInterface, change: (m: Modal | null) => Modal | null) => {
  const was = !!(await read($, modal))
  const now = !!(await update($, modal, change))
  if (was === now || !(await $.ui.panes().catch(() => [])).some(pane => pane.id === PANE)) return
  await $.ui.open(await paneArgs($)).catch(() => undefined)
}
const openPane = async ($: EngineInterface, focus = false) => {
  await $.store.set('open', true).catch(() => undefined)
  // The closed pane's card list is old: notes change while no tool call re-reads it.
  if ((await read($, tab)) === 'Notes') await rereadCards($).catch(() => undefined)
  await basicGlyphs($)
  await openIcons(args => $.ui.open(args))
  const opened = await $.ui.open(await paneArgs($, focus))
  // No output text: a key toggles often, and a chat row per toggle is noise.
  if (!opened.isPlaced) $.ui.toast('Margin waits: terminal too narrow.')
  // Reopened on Overview: read what the closed pane missed.
  else {
    if (overviewStale) $.clock.after(0, () => readOverview($))
    // Reopened on Usage: the closed pane read nothing.
    if ((await read($, tab)) === 'Usage') void readUsage($)
  }
}
// Rows the panel shows dim until they draw, as only a drawn row can be jumped to: drawing one
// redraws the panel.
const awaited = new Set<string>()
const learn = ($: EngineInterface, key: string, requestId: string) => {
  rowIds.set(key, requestId)
  if (awaited.delete(key)) redrawSoon($)
}

// Chat rows on screen, by id: where on screen, what the chat file knows them by (a tool group by its
// first call), and when they last reported. Only the fullscreen layout says; elsewhere this stays empty.
// Rows a long jump unmounted never say they left: past SHOWN_MAX, the longest silent go, as a
// screen never holds that many.
const shown = new Map<string, { where: string; key: string; at: number }>()
const SHOWN_MAX = 200
// Sets `key` as `map`'s newest entry, then drops the oldest past `max`.
export const keepNewest = <K, V>(map: Map<K, V>, key: K, value: V, max: number) => {
  map.delete(key)
  map.set(key, value)
  if (map.size > max) map.delete(map.keys().next().value!)
}
// A clicked prompt, by its time, stays lit through its own jump: until a row moves after `after`.
type Pin = { timestamp: number; after: number; limit: number }
let pin: Pin | undefined
const SETTLE = 300
let settleAt = -Infinity
let lastTab: Tab | undefined
let settleSeq = 0
const SCROLL_SETTLE = 300
// Tests only.
export const resetScrollState = () => {
  paneDue = moveAt = settleAt = -Infinity
  moveUnplaced = false
  lastTab = undefined
  settleSeq++
  shown.clear()
}
// One full redraw once moves stop, so rows that did not move report again. Runs from a clock callback only.
const settle = async ($: EngineInterface) => {
  if ((await read($, tab)) !== 'History' || !(await isPlaced($))) return
  moveUnplaced = false
  if (shown.size === 0) return
  await idle()
  settleAt = await $.clock.now()
  $.ui.invalidate('ui.render')
  await paneSoon($)
}
const pinPrompt = (timestamp: number, now: number) => {
  pin = { timestamp, after: now + SETTLE, limit: now + 2 * SETTLE }
}
// A pin outlasts the moves its own jump makes, reported up to `after`.
export const pinHolds = (pinned: { after: number } | undefined, at: number) => !!pinned && at <= pinned.after
// Each held move pushes `after` on, as a jump's rows can keep reporting past its first SETTLE ms;
// never past `limit`, so the reader's own wheel right after the jump cannot keep the pin.
export const keepPin = (pinned: Pin | undefined, at: number) => (pinned && pinHolds(pinned, at) ? { ...pinned, after: Math.min(at + SETTLE, pinned.limit) } : undefined)

// Only a move redraws, or the redraw it causes would report again forever. A row growing, as a
// reply streams in, has not moved.
type Seen = { first: number; last: number } | null | undefined
const see = async ($: EngineInterface, requestId: string, onScreen: Seen, key = requestId) => {
  if (onScreen === undefined) return
  if (!onScreen) {
    if (shown.delete(requestId)) {
      moveAt = await $.clock.now()
      settleSeq++
      await paneSoon($)
    }
    return
  }
  const where = `${onScreen.first}-${onScreen.last}`
  const moved = shown.get(requestId)?.where !== where
  const at = await $.clock.now()
  keepNewest(shown, requestId, { where, key, at }, SHOWN_MAX)
  if (moved) pin = keepPin(pin, at)
  if (moved) {
    moveAt = at
    settleSeq++
    await paneSoon($)
  }
}

// When the chat file stamped each row, by its uuid or a tool call's id: grep -o's pattern, then its
// output read back. A row's "uuid" sits right before its "timestamp", right after on a command's
// output row; a tool call's "id" comes before its row's "timestamp".
export const stampPattern = (keys: string[]) => {
  const calls = keys.filter(key => key.startsWith('toolu_')).join('|')
  const rows = keys.filter(key => !key.startsWith('toolu_')).join('|')
  return [
    ...(rows ? [`"uuid":"(${rows})","timestamp":"[^"]+"`, `"timestamp":"[^"]+","uuid":"(${rows})"`] : []),
    ...(calls ? [`"id":"(${calls})".*"timestamp":"[^"]+"`] : []),
  ].join('|')
}
export const readStamps = (printed: string) => {
  const times = new Map<string, number>()
  for (const line of printed.split('\n')) {
    const idFirst = /^"(?:uuid|id)":"([^"]+)".*"timestamp":"([^"]+)"$/.exec(line)
    const stampFirst = /^"timestamp":"([^"]+)","uuid":"([^"]+)"$/.exec(line)
    const [key, at] = idFirst ? [idFirst[1], idFirst[2]] : stampFirst ? [stampFirst[2], stampFirst[1]] : []
    if (key && Number.isFinite(Date.parse(at!))) times.set(key, Date.parse(at!))
  }
  return times
}
// A row's stamp never changes: searched for until found, then kept.
const stamps = new Map<string, number>()
// A row the chat file does not hold yet (mid-turn: the reply streaming in, a running tool) is
// looked for again at most once per READ_TTL, as each look greps the whole file.
const looked = new Map<string, number>()
const rowTimes = async ($: EngineInterface, keys: string[]) => {
  const now = await $.clock.now()
  const missing = keys.filter(key => !stamps.has(key) && /^[\w-]+$/.test(key) && now - (looked.get(key) ?? -Infinity) >= READ_TTL)
  if (missing.length) {
    try {
      // -a: as in pastPrompts.
      const { stdout } = await $.process.run(['grep', '-a', '-o', '-E', '--', stampPattern(missing), await chatPath($)])
      // Marked only once the grep returns: a newer pane draw aborts an older one's, and the next draw retries.
      for (const key of missing) keepNewest(looked, key, now, SHOWN_MAX)
      for (const [key, at] of readStamps(stdout)) stamps.set(key, at)
    } catch {
      // no file yet, or aborted by a newer draw
    }
  }
  return new Map(keys.flatMap(key => (stamps.has(key) ? [[key, stamps.get(key)!] as const] : [])))
}

export const register: Register = (on, options) => {
  // Off: Claude is never asked, so its prompt and tools stay as without the panel.
  const isIntentOn = options.intent !== false

  on('engine.create', async (_$, e, next) => {
    const built = await next(e)
    // Calls on `built` only: it is refused as an argument. Not through /margin: its hook skips a run the plugin's own code raises
    // ("command.run skipped: re-entry"). The open overlaps /margin's on purpose.
    // Only a note or a memory has a view here; any other file is told so.
    const show = async ({ path: given, line, diff }: { path: string; line?: number; diff?: string }) => {
      const path = normal(given)
      const own = diff === undefined ? ownTab(path, line) : undefined
      if (!own) return void built.ui.toast('Margin shows only notes and memories: ctrl+click opens a file.')
      want(own, path)
      const placed = (await built.ui.panes()).some(pane => pane.id === PANE && pane.isPlaced)
      // As setModal: the open pane drops closeOnEscape.
      if ((await built.state.get({ plugin: 'margin', key: 'modal' } as const)).value) {
        await built.state.set({ plugin: 'margin', key: 'modal' } as const, null)
        if (placed) await built.ui.open(paneBase).catch(() => undefined)
      }
      // One write when its own tab opens: a second would start a draw that cancels the first one's reads. As redrawPane when the tab already shows.
      if ((await built.state.get({ plugin: 'margin', key: 'tab' } as const)).value !== own) {
        // As pick; never while its own tab shows, where it would replace keys still on their way to a note's field.
        resetSeeds()
        await built.state.set({ plugin: 'margin', key: 'tab' } as const, own)
      } else await built.state.set({ plugin: 'margin', key: 'paneTick' } as const, ((await built.state.get({ plugin: 'margin', key: 'paneTick' } as const)).value ?? 0) + 1)
      Object.assign(host, hostOf(own))
      if (!placed) {
        await built.store.set('open', true).catch(() => undefined)
        await openIcons(args => built.ui.open(args))
        const opened = await built.ui.open(paneBase)
        if (!opened.isPlaced) built.ui.toast('Margin waits: terminal too narrow.')
      }
      // A memory shows in the Memory icon's pane, brought to the front.
      if (host.id !== PANE) await built.ui.open({ ...paneBase, ...host, focus: true }).catch(() => undefined)
    }

    return { ...built, margin: { show } }
  })

  on('session.start', async ($, e, next) => {
    const { palette, ignored } = await readPalette($)
    applyPalette(palette)
    // Paths are the user's own JSON keys: no control bytes into the toast, and a bounded length.
    const named = ignored.slice(0, 5).map(path => [...path.replace(/[\x00-\x1f\x7f-\x9f]/g, '')]).map(cps => (cps.length > 40 ? `${cps.slice(0, 39).join('')}…` : cps.join('')))
    const more = ignored.length > 5 ? ` +${ignored.length - 5} more` : ''
    if (named.length) $.ui.toast(`claudzilla.json: ignored ${named.join(', ')}${more}`)
    await t.start(traceIo($))
    const bursarNow = await readBursar($)
    await update($, bursar, () => bursarNow)
    // Until it is read, or when it cannot be, a note or memory link opens nothing.
    void readFolders($).catch(() => undefined)
    $.clock.every(30_000, () => {
      void (async () => {
        const now = await read($, intent)
        if (!now.estimate || now.ended) return
        await refreshSpend($)
        $.ui.invalidate('ui.render')
      })()
    })
    // A reload drops the module's runs; the atom stays, maybe mid-run, and would show reading… for good.
    await update($, overview, now => (now.running ? { ...now, running: false } : now))
    // immediate: a key mid-turn opens the pane now, not once the turn ends; it prints nothing.
    await $.command.register({ name: 'margin', description: 'Toggle the margin', immediate: true })
    void loadSettings($).catch(() => undefined)
    // GitHub's PRs and a due fetch while the Git tab shows; its redraw also ages the fetch time.
    $.clock.every(60_000, () => {
      void (async () => {
        if ((await read($, tab)) === 'Git' && (await isPlaced($))) await Promise.all([readGh($), autoFetch($)])
      })()
    })
    // An icon pane shown by a click on its engine tab makes its tab the open one.
    $.clock.every(200, () => void syncShown($))
    $.clock.every(5_000, () => {
      void (async () => {
        if ((await read($, tab)) === 'Notes' && (await isPlaced($))) for (const line of await notesTick($)) t.event(line)
        if ((await read($, tab)) === 'Memory' && (await isPlaced($))) await memoryTick($)
      })()
    })
    for (const name of Object.keys(KEYS)) await $.command.register({ name: tabCommand(name), description: `Margin: ${name} tab`, immediate: true })
    // Keys come back in the order first set: the oldest sessions' notes go.
    const notes = (await $.store.keys().catch(() => [])).filter(key => key.startsWith('midTurn:'))
    await Promise.all(notes.slice(0, -MID_TURN_SESSIONS).map(key => $.store.delete(key).catch(() => undefined)))
    if (isIntentOn) await $.tool.register(INTENT_SPEC).catch(() => undefined)
    // Opens as the last session left it; never asked yet, open. Below 144 columns (110 once asked) it waits for room.
    // Read here as well, so the icon titles show() opens later know the glyphs.
    await basicGlyphs($)
    if (e.isInteractive && (await $.store.get('open').catch(() => undefined)) !== false) {
      await openIcons(args => $.ui.open(args))
      await $.ui.open(await paneArgs($)).catch(() => undefined)
    }
    // A reload or resume with the tab open: read now, not at the next prompt. After the open: before it, no pane to read for.
    $.clock.after(0, () => readOverview($))

    return next(e)
  })

  // An unload (reload, crash) is no one closing it.
  on('ui.close', { id: PANE }, async ($, e, next) => {
    if (fronting) return next(e)
    // Escape, or the close mark, while a Git modal is open: its top layer closes and the pane stays.
    if (e.origin.kind === 'person' && (await read($, modal))) {
      await setModal($, m => (m?.sub ? { ...m, sub: undefined } : null))
      // Answered without next: the pane stays open.
      return { deny: 'closed the Git modal' } as never
    }
    // Escape with the Notes menu pinned unpins it; the pane stays.
    if (e.origin.kind === 'person' && (await read($, tab)) === 'Notes' && notesEscape()) {
      $.ui.invalidate('ui.render')
      return { deny: 'closed a Notes layer' } as never
    }
    resetSeeds()
    if (e.origin.kind !== 'unload') await $.store.set('open', false).catch(() => undefined)
    const closed = await next(e)
    // Left open, an icon pane would be shown next, and its click would reopen the margin.
    if (e.origin.kind !== 'unload') for (const { id } of ICON_PANES) await $.ui.close({ id }).catch(() => undefined)

    return closed
  })

  // The close mark over an icon pane closes the whole panel, as over the margin.
  on('ui.close', { id: ICON_PANES.map(({ id }) => id) }, async ($, e, next) => {
    const closed = await next(e)
    if (!fronting && e.origin.kind === 'person') await closePane($).catch(() => undefined)

    return closed
  })

  on('command.run', { command: 'margin' }, async $ => {
    if (await isPlaced($)) await closePane($)
    else await openPane($)

    return {}
  })

  for (const name of Object.keys(KEYS)) {
    // /claudzilla-settings stays in the command list: it is the one name people type.
    if (name !== 'Settings') on('command.describe', { command: tabCommand(name) }, ($, e, next) => next({ ...e, isHidden: true }))
    on('command.run', { command: tabCommand(name) }, async $ => {
      const placed = await isPlaced($)
      const shown = await read($, tab)
      if (placed && (TABS.includes(shown) ? shown : TABS[0]) === name) await closePane($)
      else {
        await pick($, name as Tab)
        if (!placed) await openPane($, name === 'Settings')
      }

      return {}
    })
  }

  on('prompt.submit', async ($, e, next) => {
    t.turn()
    void t.flush(traceIo($))
    const result = await next(e)
    if (e.turnId) {
      const texts = [...(await midTurn($)), e.text].slice(-MAX_PROMPTS)
      await $.store.set(await midTurnKey($), texts).catch(() => undefined)
    }
    // The new prompt lists first: back to the top to show it.
    await update($, historyTop, () => 0)
    await update($, stepsTop, () => 0)
    await update($, stepsFollow, () => true)
    resetStepsHeld()
    await update($, submitted, n => n + 1)
    // A background task's result carries the last request on: Claude pings its report, not a new one, so it reopens.
    if (e.origin.kind === 'task-notification') {
      await refreshSpawns($)
      await update($, intent, now => (now.wants ? { ...now, ended: false, agents: undefined } : { ...now, agents: undefined }))
    } else if (!e.command && !e.isMeta) {
      // Commands stay out: most bring no report (/compact, /resume), so a waiting report would hold the meter skeleton for good.
      // One typed over a running turn joins it.
      if (!e.turnId) {
        await update($, turns, n => n + 1)
        await update($, used, resetUsed)
      }
      $.clock.after(0, () => readOverview($, 10))
      // Last turn's answered report is not this turn's: shown as it was, it read as current. Kept as waiting, placeholders
      // show until Claude reports; with intent off no report comes, so it just goes.
      await update($, intent, now =>
        !isIntentOn ? (isAnswered(now) ? EMPTY_INTENT : now)
        : isAnswered(now) ? { ...now, ended: false, waiting: true } : !now.wants ? { ...EMPTY_INTENT, waiting: true } : { ...now, agents: undefined, estimate: e.turnId ? now.estimate : undefined, midTurn: e.turnId ? true : undefined },
      )
    } else if (e.origin.kind === 'peer') {
      // Another session's message comes in as meta, but it is this session's task.
      $.clock.after(0, () => readOverview($, 10, true))
    } else if (e.command?.args?.trim() && !e.isMeta && !LEAVES.test(e.text)) {
      $.clock.after(0, () => readOverview($, 10))
    }
    // A skill's turn counts from its own submit too; TOPICS reads it only when it carries args.
    // After the report turns waiting, so no draw between the writes finds last turn's report ending before this start and drops the meters.
    if (!e.turnId && e.origin.kind !== 'task-notification' && !e.isMeta) {
      const started = await $.clock.now()
      const start = await read($, turnStart)
      const spent = await read($, spend)
      await update($, lastTurn, () => ({ start, spend: spent }))
      await update($, turnStart, () => started)
      // Read per turn, not only at session.start: after /clear the start-time value is gone.
      const bursarNow = await readBursar($)
      await update($, bursar, () => bursarNow)
    }

    return result
  })

  // Claude skips a report only to close its last steps, and its answer is often the last one: an answer
  // closes them all; an interrupted or failed turn keeps the steps as Claude left them.
  on('turn.complete', async ($, e, next) => {
    const result = await next(e)
    await refreshSpawns($)
    const close = e.reason === 'answer'
    if (e.agentId === undefined) {
      // Over, the turn no longer owes a report on a message typed into it.
      await update($, intent, now => (now.midTurn ? { ...now, midTurn: undefined } : now))
      if ((await read($, tab)) === 'Usage' && (await isPlaced($))) void readUsage($)
      // A turn that ends while a background agent runs is not answered yet, even one started before the prompt:
      // a follow-up prompt often carries the same plan on. The agent's result reopens it.
      const agents = close ? (await runningAgents($)).length : 0
      if (agents) {
        // Waiting shows whether or not Claude reported this turn; with intent off there is no status row to show it.
        await update($, intent, now => (now.wants || now.waiting ? { ...now, agents } : now))
        return result
      }
      const at = await $.clock.now()
      // No report this turn: done if answered; stopped brings last turn's report and USED back, or shows nothing.
      const before = await read($, intent)
      const stopped = !!before.waiting && !close && !!before.wants
      // Before the report comes back, so no draw between the writes finds it ending before this turn's start and drops the meters.
      if (stopped) {
        const last = await read($, lastTurn)
        await update($, turnStart, () => last.start)
        await update($, spend, () => last.spend)
      }
      let estimated = false
      await update($, intent, now => {
        estimated = !!readEstimate(now.estimate)
        return now.waiting
          ? close
            ? { ...EMPTY_INTENT, ended: true, at }
            : now.wants
              ? { ...now, waiting: false, ended: true }
              : EMPTY_INTENT
          : now.wants
            ? { ...now, ended: true, at, steps: close ? now.steps.map(step => ({ ...step, status: 'completed' as const })) : now.steps }
            : now
      })
      // A stop keeps last turn's spend, so its cost-trace run would be thrown away.
      if (estimated && !stopped) await refreshSpend($)
      if (stopped) await update($, used, now => (Object.keys(now.kinds).length || !now.last ? now : { ...now, kinds: now.last }))
    }

    return result
  })

  if (isIntentOn) {
    // A subagent's report is answered, not drawn: the tab follows the main conversation.
    on('tool.call', { tool: new RegExp(`^${INTENT_TOOL}$`) }, async ($, e) => {
      const report = e as unknown as Partial<Pick<Intent, 'wants' | 'steps'>> & { take?: { stance?: unknown; label?: unknown; why?: unknown } } & { agentId?: string; now?: unknown; estimate?: unknown }
      if (report.agentId !== undefined) return { result: 'ok' }
      const before = doingOf(await read($, intent))
      let line = 'ok'
      // A ping moves this turn's marks: done before it, in progress at it. One after an answer, every step
      // done or waiting on a new prompt, is dropped; one after an interrupt picks the report back up, as Claude carries on with pings alone.
      if (report.wants === undefined && typeof report.now === 'number') {
        const current = report.now - 1
        const status = (i: number): Step['status'] => (i < current ? 'completed' : i === current ? 'in_progress' : 'pending')
        await update($, intent, now =>
          isAnswered(now) || now.waiting || !now.steps.length ? now : { ...now, ended: false, agents: undefined, steps: now.steps.map((step, i) => ({ ...step, status: status(i) })) },
        )
      } else {
        const at = await $.clock.now()
        const turn = await read($, turns)
        const prior = await read($, intent)
        const raw = readEstimate(report.estimate)
        const first = raw && !(prior.turn === turn && readEstimate(prior.estimate)) && (await read($, bursar))
        const entry = first ? mapMinutes(raw, await readEstimateMap($)) : undefined
        if (entry) line = mappedLine(entry)
        // A report missing ASK or TAKE, or with a bad take, keeps the last ones, or the tab goes blank.
        await update($, intent, now => ({
          wants: flat(String(report.wants ?? now.wants)),
          take: readTake(report.take) ?? (now.turn === turn ? now.take : undefined),
          steps: Array.isArray(report.steps)
            ? report.steps.map(step => ({ ...step, text: flat(String(step.text)), agents: Array.isArray(step.agents) ? step.agents.map(one => flat(String(one))) : undefined }))
            : [],
          at,
          ended: false,
          turn,
          estimate: entry && raw ? { usd: raw.usd, min: entry.min } : keepEstimate(report.estimate, now.estimate, now.turn === turn),
        }))
        await update($, expanded, () => -1)
        if (readEstimate(report.estimate)) void refreshSpend($)
      }
      const after = doingOf(await read($, intent))
      if (after >= 0 && after !== before) await refollow($)

      return { result: line }
    })

    // Main-loop agents only: a subagent's or a teammate would read as Claude's own step work. A workflow's
    // are left out too: the list never names them, so their rows would stay not started.
    on('agent.spawn', async ($, e, next) => {
      const result = await next(e)
      const id = result.agentId
      if (!id || e.parentAgentId !== undefined || e.isTeammate || e.workflow) return result
      // A resumed agent keeps its record: only its status moves.
      if (!(await read($, spawns)).some(one => one.id === id)) {
        const shown = await read($, intent)
        const turn = await read($, turns)
        const step = shown.steps.find(one => one.status === 'in_progress')?.text ?? ''
        await update($, spawns, now => [...now, { id, description: e.description, step, turn, status: 'pending', name: e.name, type: e.subagentType, model: result.model }])
        // Whether Claude listed it: how often it does is the later consistency check.
        t.event('agent.spawn', { listed: shown.steps.some(one => one.agents?.some(listed => (e.name && same(listed, e.name)) || same(listed, e.description))) })
      }
      await refreshSpawns($)

      return result
    })

    // Effort is on no spawn field: a subagent's first model request carries it.
    // On every subagent request: once stored, an agent costs no store read, and a failed write never fails the request.
    const withEffort = new Set<string>()
    on('turn.step', async function* ($, e, next) {
      const { agentId: id, effort } = e
      if (id && typeof effort === 'string' && !withEffort.has(id))
        try {
          if ((await read($, spawns)).some(one => one.id === id)) {
            await update($, spawns, now => now.map(one => (one.id === id && !one.effort ? { ...one, effort } : one)))
            withEffort.add(id)
          }
        } catch {}
      return yield* next(e)
    })
  }

  on('ui.focus', { requestId: HOSTS }, async ($, e, next) => {
    const field = stepNote(e.element)
    if (field === null) return {}
    if (field) e = { ...e, element: field }
    if (noteRing(e.element)) void redrawPane($)
    if (e.element?.startsWith('notes:field:') && unpinNoteMenu()) $.ui.invalidate('ui.render')
    if (leaveNotesSearch(e.element) || leaveMemorySearch(e.element)) void redrawPane($)
    return next(e)
  })

  // Tabs switch here, not in their onPress: mid-turn, a click landing as a redraw swaps the tree
  // reached this hook but lost its onPress.
  on('ui.press', { requestId: HOSTS }, async ($, e, next) => {
    unpinNotes($, e.element)
    // An open modal takes every press: its own act; any other closes the top layer and does nothing else.
    // A tab press closes it whole and switches.
    // The open row's own Button (`open:`) closes the whole modal through its onPress.
    if (modalOpen() && !/^([ms]|open):/.test(e.element ?? '')) {
      const isTab = TABS.some(one => e.element === one)
      await setModal($, m => (m?.sub && !isTab ? { ...m, sub: undefined } : null))
      if (!isTab) return { element: e.element }
    }
    if (e.element === 'o:topics:all') {
      await setModal($, () => ({ key: 'topics', top: 0 }))

      return { element: e.element }
    }
    const picked = TABS.find(one => e.element === one)
    if (!picked) return next(e)
    if (picked !== 'Notes' && (await read($, tab)) === 'Notes') await saveNow($)
    await pick($, picked)

    return { element: e.element }
  })

  // A docked Client gets no ring (`autoFocus` is for a full pane): the pane's ring walks the tab Buttons, and an arrow
  // would move it. The keys the Settings list takes are queued for its next draw instead.
  on('ui.key', { component: 'Pane', requestId: HOSTS }, async ($, e, next) => {
    if ((await read($, tab)) === 'Settings' && keySettings($, e)) return {}
    return next(e)
  })

  // A divider, dragged or clicked: the render clamps a divider to keep 1 row on either side.
  on('ui.message', async ($, e, next) => {
    // A press in a Client is a press in the pane: it unpins the Notes menu, the act still runs.
    if (HOSTS.includes(e.requestId) && typeof e.element === 'string' && e.element.startsWith('row:') && (e.data as { press?: boolean } | undefined)?.press) unpinNotes($)
    // A row Client: the pointer entered or left it, or it was pressed.
    if (HOSTS.includes(e.requestId) && typeof e.element === 'string' && e.element.startsWith('row:')) {
      const row = e.element.slice(4)
      const data = e.data as { hover?: boolean; press?: boolean } | undefined
      // A row under the left row's card is entered as the pointer lands on that card: its card stays undrawn.
      const under = (left: string | null) => {
        const span = left ? hoverOf(row).spans[left] : undefined
        return !!span && hoverOf(row).lines[row]! >= span[0] && hoverOf(row).lines[row]! < span[1]
      }
      if (data?.hover) {
        const held = leaving?.row
        leaving = undefined
        await update($, rowPointer, ({ left }) => ({ left: under(held ?? left) ? (held ?? left) : null, at: row }))
      } else if (data?.hover === false) {
        const n = ++leaves
        leaving = { row, n }
        void $.clock.after(LEAVE_HOLD, async () => {
          if (leaving?.n !== n) return
          leaving = undefined
          await update($, rowPointer, ({ at }) => ({ left: row, at: at === row ? null : at }))
        })
      }
      // A press opens a modal, behind which faded rows post no leave: forget the left row first.
      if (data?.press) {
        leaving = undefined
        await update($, rowPointer, () => ({ left: null, at: null }))
        await hoverOf(row).acts[row]?.()
      }
      return {}
    }
    if (HOSTS.includes(e.requestId) && isPosted(e.data)) return onPosted($, e.data, () => closePane($))
    const rows = (e.data as { split?: unknown } | undefined)?.split
    if (!HOSTS.includes(e.requestId) || e.element !== 'divider' || typeof rows !== 'number') return next(e)
    await update($, split, () => Math.max(0, rows))

    return {}
  })

  // Wheel zone order: an open modal takes every notch; then a held or hovered divider; then the zone under the pointer;
  // then the tab's fallback; else next(e).
  on('ui.scroll', { requestId: HOSTS }, async ($, e, next) => {
    // A Client gets no wheel: the Settings hook sums the ticks and sends them on the next draw, the pointer in the Client's cells.
    if ((await read($, tab)) === 'Settings') {
      onWheel($, e.by, e.pointer && { column: e.pointer.column - PAD, row: e.pointer.row - BAR_ROWS })
      return {}
    }
    const zones = drawnZones()
    // The bar takes the pane's first rows: a tab's rows start below it.
    const rowIn = (z: Zone) => (e.pointer ? e.pointer.row - BAR_ROWS + z.offset : undefined)
    const over = (z: Zone) => {
      const row = rowIn(z)
      return row !== undefined && row >= z.from && row < z.to && (!z.columns || (e.pointer!.column >= z.columns[0] && e.pointer!.column < z.columns[1]))
    }
    // 1. An open modal takes every notch: over its top layer it scrolls it, anywhere else nothing.
    const layer = zones.find(z => z.kind === 'modal')
    if (layer) {
      if (over(layer)) await layer.wheel(e.by)
      return {}
    }
    // 2. A divider under the pointer, or still wheeled within WHEEL_HOLD on the same row.
    const dividers = zones.filter(z => z.kind === 'divider')
    if (dividers.length) {
      const now = await $.clock.now().catch(() => -Infinity)
      const held = (z: Zone) => !!wheeling && wheeling.zone === z.hold && e.pointer?.row === wheeling.row && now - wheeling.at < WHEEL_HOLD
      const divider = dividers.find(z => rowIn(z) === z.from || held(z))
      if (divider) {
        wheeling = { zone: divider.hold!, row: e.pointer!.row, at: now }
        await divider.wheel(e.by)
        return {}
      }
    }
    // 3. The list under the pointer; 4. else the tab's fallback. The Overview has none: the engine scrolls it.
    const list = zones.find(z => z.kind === 'list' && over(z)) ?? zones.find(z => z.fallback)
    if (!list) return next(e)
    await list.wheel(e.by)
    return {}
  })

  // /clear starts the conversation over: no report.
  on('session.end', async ($, e, next) => {
    t.event('margin.end', { reason: e.reason })
    await t.flush(traceIo($))
    await saveNow($).catch(() => undefined)
    if (e.reason === 'clear') {
      await clearSettings($)
      // A read still running answers for the old chat.
      overviewSeq++
      await update($, intent, () => EMPTY_INTENT)
      await update($, spawns, () => [])
      await update($, overview, () => EMPTY_OVERVIEW)
    }
    // An in-session /resume starts no session: the trace and TOPICS move to the resumed chat once its id is in,
    // up to 5 s later; read before that, they found the old chat.
    if (e.reason === 'resume') {
      overviewSeq++
      // Old topics would carry into the new list, and a dropped read leaves reading… on.
      await update($, overview, () => EMPTY_OVERVIEW)
      const was = await $.session.id().catch(() => '')
      const moved = async (left: number) => {
        const id = await $.session.id().catch(() => was)
        if (id === was) {
          if (left > 0) $.clock.after(100, () => void moved(left - 1))
          return
        }
        void t.start(traceIo($))
        void readOverview($)
      }
      $.clock.after(100, () => void moved(50))
    }

    return next(e)
  })

  // A tool call may change the repo; the built-in read-only ones never do, and each reread is 5 git runs.
  on('tool.call', async ($, e, next) => {
    await beforeEdit($, e as { tool: string } & Record<string, unknown>).catch(() => undefined)
    const result = await next(e)
    if (['Bash', 'Edit', 'Write'].includes(e.tool)) {
      const shown = (await read($, tab)) === 'Notes' && (await isPlaced($))
      for (const line of await notesTick($, shown).catch(() => [])) t.event(line)
    }
    if (!READ_ONLY.has(e.tool)) await update($, toolCalls, n => n + 1)

    return result
  })

  // Recorded after the call runs: a call that fails or is refused used nothing. Intent off: USED never draws, so nothing is recorded.
  if (isIntentOn) on('tool.call', { tool: /^(Read|Grep|Glob|WebSearch|WebFetch|Skill|Bash|mcp__.+)$/ }, async ($, e, next) => {
    const command = e.tool === 'Bash' ? String((e as { command?: unknown }).command ?? '') : ''
    // Before the call: a `cd` in it moves the session's cwd. A command naming no search word skips both reads.
    const bash = /\b(grep|rg|find|fd|ag|ack|cat|ls)\b/.test(command)
    const cwd = bash ? await $.session.cwd().catch(() => '') : ''
    const result = await next(e)
    if ('deny' in result) return result
    const uses = e.tool !== 'Bash' ? [useOf(e as never)].filter(u => !!u) : bash ? await bashFiles($, command, cwd) : []
    if (uses.length) await update($, used, u => recordUse(u, e as never, uses))

    return result
  })

  // A compaction changes which prompts are live: redraw now, not at the next prompt. The engine
  // stores the compacted chat only after this hook returns.
  // ponytail: fixed wait (the store lagged 8 ms when measured); poll $.session.messages if it lags more.
  on('session.compact', async ($, e, next) => {
    const result = await next(e)
    $.clock.after(500, () => $.ui.invalidate('ui.render'))

    return result
  })

  on('ui.render', { component: 'UserMessage' }, async ($, e, next) => {
    learn($, flat(e.props.text), e.requestId)
    await see($, e.requestId, e.props.onScreen)

    return next(e)
  })

  // A slash command's only row in the chat is its output line, keyed as history shows the command.
  on('ui.render', { component: 'CommandOutput' }, async ($, e, next) => {
    learn($, flat(`/${e.props.command} ${e.props.args}`), e.requestId)
    await see($, e.requestId, e.props.onScreen)

    return next(e)
  })

  // A long reply fills the screen with no prompt row: its rows say whose turn is in view.
  on('ui.render', { component: ['AssistantMessage', 'ToolUse', 'ToolResult'] }, async ($, e, next) => {
    // A call's output row shares its command row's id: one slot for both reads every redraw as a move.
    await see($, e.component === 'ToolResult' ? `${e.requestId}:result` : e.requestId, e.props.onScreen, e.requestId)
    // The intent report shows in the panel, not as a chat row.
    if (e.component !== 'AssistantMessage' && e.props.tool === INTENT_TOOL) {
      const { Box } = $.ui.resolve(e)

      return <Box />
    }

    return next(e)
  })

  // A group's own id is not in the chat file; its first call's is.
  on('ui.render', { component: 'ToolGroup' }, async ($, e, next) => {
    await see($, e.requestId, e.props.onScreen, e.props.calls[0]?.tool_use_id)

    return next(e)
  })

  on('ui.render', { component: 'Pane', requestId: HOSTS }, async ($, e, next) => ordered(async () => {
    const draw = t.span('pane.draw')
    const elements = $.ui.resolve(e)
    const { Box, Button, Text } = elements
    // An icon pane draws its own tab; the margin the open one. A tab saved before it was hidden falls back to the first shown.
    const own = ICON_PANES.find(pane => pane.id === e.requestId)
    // An icon pane drawn may be one a click just showed: its tab becomes the open one now, not at the next tick.
    if (own) $.clock.after(0, () => syncShown($))
    const saved = own?.tab ?? (await read($, tab))
    const current = TABS.find(one => one === saved) ?? TABS[0]!
    // History drawn after another tab, or after a move the pane missed: its rows may be stale.
    if (current === 'History' && (lastTab !== 'History' || moveUnplaced)) $.clock.after(0, () => settle($))
    lastTab = current

    // Tries the transcript's id first, then the drawn row's, until one scrolls. The pin's settle
    // starts again once the scroll lands, as the search before it can be slow.
    const jump = async (prompt: Prompt) => {
      pinPrompt(prompt.timestamp, await $.clock.now())
      const ids = [await transcriptId($, prompt), rowIds.get(flat(prompt.display))]
      for (const requestId of new Set(ids)) {
        if (!requestId) continue
        const moved = await $.ui.scroll({ to: { requestId }, block: 'start' }).catch(() => ({ deny: 'failed' }))
        if (!moved.deny) {
          pinPrompt(prompt.timestamp, await $.clock.now())
          return
        }
      }
      pin = undefined
      t.event('pane.jump', { found: false, tried: ids.filter(Boolean).length }, 'warn')
      $.ui.toast("Can't jump: not found in the chat. ↻\u00a0reuses it.")
    }
    const reuse = async (display: string) => {
      const { isFilled } = await $.prompt.fill({ text: display })
      if (!isFilled) $.ui.toast('The prompt box did not take it.')
    }
    // /rewind takes no target, so this opens its picker; the person picks the message there.
    const rewind = () => $.command.run({ command: 'rewind' }).catch(() => $.ui.toast('Could not open /rewind.'))
    // The chat scrolls only to a row, never to its end: its newest row that is drawn, a tool group's
    // calls not being drawn under their own ids.
    const latest = async () => {
      // By bytes, under process.run's 4 MiB: a line holding an image may be MBs, and a cut keeps the head.
      const tail = await $.process.run(['tail', '-c', '4000000', await chatPath($)]).catch(() => undefined)
      for (const requestId of lastRowIds(tail?.stdout ?? '').slice(0, 10)) {
        const moved = await $.ui.scroll({ to: { requestId }, block: 'end' }).catch(() => ({ deny: 'failed' }))
        if (!moved.deny) return
      }
      $.ui.toast("Can't scroll to the chat's end.")
    }

    // Kept while a Git draw reads: a wheel tick meanwhile still scrolls its zone.
    keepZones(current)
    const inner = Math.max(0, e.props.scroll.bodyRows - BAR_ROWS)
    const ctx: TabCtx = { props: { ...e.props, bodyColumns: e.props.bodyColumns, scroll: { ...e.props.scroll, bodyRows: inner } }, signal: next.signal, el: elements, pick: tab => pick($, tab), setModal: change => setModal($, change) }
    // A pin change asks for Escape or gives it back.
    const pinned = notesWantsEscape() && current === 'Notes' ? 'pinned' : ''
    if (pinned !== fieldDrawn) {
      fieldDrawn = pinned
      $.clock.after(0, () => syncEscape($))
    }
    // Read on every tab: redrawPane redraws the pane through it.
    await read($, paneTick)
    let out: TabDraw
    if (current === 'History') {
      out = await drawHistory($, {
        ...ctx,
        reads: async () => {
          const key = `${await $.session.id()}:${await read($, submitted)}`
          const at = await $.clock.now()
          if (historyRead?.key !== key || at - historyRead.at >= READ_TTL) historyRead = { key, at, reads: readHistory($) }
          return historyRead.reads
        },
        rowTimes: keys => rowTimes($, keys),
        rowIds,
        settledAt: () => settleAt,
        awaited,
        shown,
        pin: () => pin,
        flat,
        isCommand,
        jump,
        reuse,
        rewind,
        latest,
      })
    } else if (current === 'Git') {
      out = await drawGit($, { ...ctx, readGh: () => readGh($), readCommitView: sha => readCommitView($, sha), readPrView: (n, failed) => readPrView($, n, failed), rerunFailed: runs => rerunFailed($, runs) })
    } else if (current === 'Settings') {
      const Client = 'Client' in elements ? elements.Client : undefined
      out = { body: Client ? await drawSettings($, Client, ctx.props.bodyColumns - 2 * PAD, inner) : <Text>no Client on this surface</Text>, zones: [], trace: {} }
    } else if (current === 'Notes') {
      out = await drawNotes($, ctx)
    } else if (current === 'Memory') {
      out = await drawMemory($, ctx)
    } else if (current === 'Usage') {
      out = await drawUsage($, ctx)
    } else {
      viewing = e.props.view?.agentId
      out = await drawOverview($, { ...ctx, viewing: () => viewing })
    }
    if (!next.signal.aborted && (await read($, tab)) === saved) setZones(current, out.zones)
    const body = out.fade ? fadeTree(out.body, out.fade.keep, () => setModal($, () => null), out.fade.open) : out.body
    // What the tab drew, or hid and why.
    const zones = out.trace
    // Kept in the entry but out of the change key: a wheel tick moves these alone.
    const scroll = out.scroll ?? {}

    const key = `${current}|${e.props.bodyColumns}|${e.props.scroll.bodyRows}|${JSON.stringify(zones)}`
    if (key !== lastPane) {
      lastPane = key
      draw.end({ tab: current, columns: e.props.bodyColumns, bodyRows: e.props.scroll.bodyRows, ...zones, ...scroll })
    }
    const basic = await basicGlyphs($)
    const flagged = await read($, notices)
    const bar = barLayout(e.props.bodyColumns, current, basic)
    return (
      <Box flexDirection="column" height={Math.max(0, e.props.scroll.bodyRows)}>
        <Box key="tabs" height={1}>
          {bar.tabs.map(t => (
            <Box key={`tab:${t.tab}`}>
              {/* A Button for the open tab too, so the ring can rest on it. */}
              <Button key={t.tab} plain onPress={t.tab === current ? () => undefined : () => pick($, t.tab)}>
                {/* One Text with its padding, so a hover tints the whole tab in one colour. */}
                <Text bold={t.tab === current} color={t.tab === current ? 'claude' : flagged.includes(t.tab) ? 'warning' : HUD.faint}>
                  {' '.repeat(t.left) + t.text + ' '.repeat(t.w - t.left - cells(t.text))}
                </Text>
              </Button>
            </Box>
          ))}
        </Box>
        {/* A thick accent line under the open tab, the pane border colour under the rest. */}
        <Box key="tabs-base" height={1}>
          {bar.tabs.map(t => (t.tab === current ? <Text key={t.tab} color="claude">{'━'.repeat(t.w)}</Text> : <Text key={t.tab} color="promptBorder">{'─'.repeat(t.w)}</Text>))}
          {bar.rest > 0 && <Text color="promptBorder">{'─'.repeat(bar.rest)}</Text>}
        </Box>
        {/* Cut at the pane's bottom: the pane never scrolls; Overview's ⇕ shares the room. */}
        <Box key="body" flexDirection="column" width={e.props.bodyColumns} flexShrink={0} height={inner} paddingX={PAD} overflow="hidden">
          {/* Unshrinkable: a tall tab is cut at the bottom, not squeezed row by row. */}
          <Box flexDirection="column" flexShrink={0}>
            {body}
          </Box>
        </Box>
      </Box>
    )
  }))
}
