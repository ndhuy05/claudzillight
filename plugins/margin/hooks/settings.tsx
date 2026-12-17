import type { EngineInterface } from 'claude-code'

import { clampSplit, entries } from './settings-layout'
import type { BodyProps, View } from './settings-layout'
import { href } from './settings-href'
import { resolve, rowsFrom, valid } from './settings-model'
import type { Experimental, Layer, Row } from './settings-model'
import { readPalette } from './palette'
import { configDir, display, lineOf, save, targetFor } from './settings-write'

// The list takes what the rest leaves: header 2, rule 1, footer 1, and the detail at most 11
// (name, blank, 3 description lines, blank, 5 info rows).
const DETAIL_ROWS = 15
const NOTICE_MS = 3000

type Files = { layers: Record<Layer, unknown>; texts: Record<Layer, string>; paths: Record<Layer, string> }

let rows: Row[] = []
let start: Record<string, unknown> = {}
let version = ''
let loading: Promise<void> | undefined
let files: Files | undefined
let views: Record<string, View> = {}
// Set when the tab is picked: the next draw reads the files again.
let stale = false
let ack = 0
let bodyRowsSeen = 0
let saved: string | null = null
let refused: string | null = null
let notices = 0
// One save at a time: two saves share a temp file name in settings-write.ts.
let queue: Promise<unknown> = Promise.resolve()
// A Client gets no wheel, so the hook sums its ticks until a render sends them on.
let wheel: BodyProps['wheel'] = { seq: 0, by: 0 }
let wheelSent = 0
// The keys the Pane's ui.key hook took, sent on with the props; the last 20 are kept.
let keys: BodyProps['keys'] = { seq: 0, list: [] }

export const markStale = () => { stale = true }

async function readFiles($: EngineInterface): Promise<Files> {
  const cwd = await $.session.cwd().catch(() => '')
  const top = cwd ? await $.process.run(['git', '-C', cwd, 'rev-parse', '--show-toplevel']).catch(() => undefined) : undefined
  const root = top?.exitCode === 0 ? top.stdout.trim() : ''
  const paths: Record<Layer, string> = { machine: `${await configDir($)}/claudzilla.json`, shared: root && `${root}/.claude/claudzilla.json`, local: root && `${root}/.claude/claudzilla.local.json` }
  const texts: Record<Layer, string> = { machine: '', shared: '', local: '' }
  const layers: Record<Layer, unknown> = { machine: {}, shared: {}, local: {} }
  for (const l of ['machine', 'shared', 'local'] as Layer[]) {
    texts[l] = paths[l] ? await $.fs.read(paths[l]).catch(() => '') : ''
    try { layers[l] = JSON.parse(texts[l]) } catch { /* empty or unreadable reads as absent */ }
  }
  return { layers, texts, paths }
}

// Built aside and swapped in whole: a draw during the awaits hands `views` to the engine, which freezes it.
async function refresh($: EngineInterface) {
  const read = await readFiles($)
  const next: Record<string, View> = {}
  for (const row of rows) {
    const { value, from } = resolve(row, read.layers)
    const target = targetFor(row, from)
    next[row.path] = { value, from, start: start[row.path] ?? value, writes: await display($, target), link: read.paths[target] ? href(read.paths[target], lineOf(read.texts[target], row.path)) : '' }
  }
  files = read
  views = next
}

// The clone root is three levels above the linked rules-guard.mjs: hooks, claude, root.
async function readVersion($: EngineInterface, dir: string): Promise<string> {
  const run = (...argv: string[]) => $.process.run(argv).catch(() => undefined)
  const real = (await run('realpath', `${dir}/hooks/rules-guard.mjs`))?.stdout.trim()
  if (!real) return ''
  const root = real.split('/').slice(0, -3).join('/')
  const tag = (await run('git', '-C', root, 'describe', '--tags', '--abbrev=0', '--match', 'v[0-9]*'))?.stdout.trim()
  if (!tag) return ''
  const next = await run('sh', '-c', 'git -C "$1" log --format=\'%s%n%b\' "$2..HEAD" | sh "$1/.github/next-version.sh" "$2"', 'sh', root, tag)
  return next?.exitCode === 0 && next.stdout.trim() ? next.stdout.trim() : tag
}

export function load($: EngineInterface): Promise<void> {
  return (loading ??= (async () => {
    const dir = await configDir($)
    const script = async (name: string, flag: string): Promise<unknown[]> => {
      const out = await $.process.run(['node', `${dir}/hooks/${name}`, flag]).catch(() => undefined)
      try { return out?.exitCode === 0 ? JSON.parse(out.stdout) : [] } catch { return [] }
    }
    version = await readVersion($, dir)
    rows = rowsFrom((await script('rules-guard.mjs', '--describe')) as Omit<Row, 'section'>[], (await script('experimental.mjs', '--list')) as Experimental[], version)
    files = await readFiles($)
    start = Object.fromEntries(rows.map(r => [r.path, resolve(r, (files as Files).layers).value]))
    await refresh($)
  })().catch(err => { loading = undefined; throw err }))
}

export async function bodyProps($: EngineInterface): Promise<BodyProps> {
  const { palette } = await readPalette($)
  const max = entries(rows).length
  const list = Math.max(3, bodyRowsSeen - DETAIL_ROWS)
  wheelSent = wheel.seq
  return {
    rows,
    views,
    palette: { label: palette.shared.label, faint: palette.shared.faint, muted: palette.shared.muted, lit: palette.shared.lit, card: palette.margin.card, fix: palette.margin.types.fix },
    version: version && `${version} (claudzillight)`,
    split: clampSplit(list, max),
    saved,
    refused,
    ack,
    wheel,
    keys,
  }
}

function clearNotices($: EngineInterface) {
  const stamp = ++notices
  $.clock.after(NOTICE_MS, () => {
    if (stamp !== notices) return
    saved = refused = null
    $.ui.invalidate('ui.render')
  })
}

type Edit = { seq: number; path: string; value: unknown }
type Posted = { edits?: unknown; close?: unknown }

async function handleEdits($: EngineInterface, edits: Edit[]) {
  saved = refused = null
  const cwd = await $.session.cwd().catch(() => '')
  let last = ack
  for (const edit of [...edits].sort((a, b) => a.seq - b.seq)) {
    if (edit.seq <= ack) continue
    last = edit.seq
    const row = rows.find(r => r.path === edit.path)
    if (!row) continue
    if (!valid(row, edit.value)) { refused = `${edit.path} cannot be set to ${JSON.stringify(edit.value)}.`; continue }
    const result = await save($, row, edit.value, (await readFiles($)).layers, cwd)
    if ('saved' in result) saved = result.saved
    else refused = result.refused
  }
  await refresh($)
  ack = last
  clearNotices($)
  $.ui.invalidate('ui.render')
}

// A Client post from the Settings body: edits to save, or a close. Anything else is not Settings'.
export const isPosted = (data: unknown): data is Posted => !!data && typeof data === 'object' && (Array.isArray((data as Posted).edits) || !!(data as Posted).close)

export async function onPosted($: EngineInterface, data: Posted, close: () => Promise<unknown>) {
  if (Array.isArray(data.edits)) {
    const edits = data.edits as Edit[]
    const job = queue.then(() => handleEdits($, edits))
    queue = job.catch(() => undefined)
    await job
  }
  if (data.close) {
    await close()
    return {}
  }
  return { props: (await bodyProps($)) as unknown as Record<string, unknown> }
}

export function onWheel($: EngineInterface, by: number, pointer?: { column: number; row: number }) {
  const at = pointer && { column: pointer.column, row: pointer.row }
  wheel = wheel.seq === wheelSent ? { seq: wheel.seq + 1, by, at } : { seq: wheel.seq, by: wheel.by + by, at }
  $.ui.invalidate('ui.render')
}

const PRESSED: Record<string, BodyProps['keys']['list'][number]['input']> = { up: 'up', down: 'down', left: 'left', right: 'right', return: 'enter', space: 'space', ' ': 'space' }

// Whether a key is one the list takes; it is queued for the next draw.
export function onKey($: EngineInterface, e: { key: string; ctrl?: true; meta?: true; shift?: true }): boolean {
  const input = e.ctrl || e.meta || e.shift ? undefined : PRESSED[e.key]
  if (!input) return false
  keys = { seq: keys.seq + 1, list: [...keys.list, { seq: keys.seq + 1, input }].slice(-20) }
  $.ui.invalidate('ui.render')
  return true
}

// /clear fires no session.start but does run the SessionStart settings hooks, which reload the experiments (settings.base.json);
// folio reads its settings at session.start only, so its rows keep the notice.
export async function onClear($: EngineInterface) {
  if (!files) return
  const now = await readFiles($)
  for (const r of rows) if (r.section === 'EXPERIMENTAL') start[r.path] = resolve(r, now.layers).value
  await refresh($)
  $.ui.invalidate('ui.render')
}

// The tab's body: the Client sized to the panel body, which holds the keys while the tab shows.
export async function draw($: EngineInterface, Client: any, columns: number, bodyRows: number): Promise<JSX.Element> {
  await load($).catch(() => undefined)
  if (stale) await refresh($)
  stale = false
  bodyRowsSeen = bodyRows
  const props = await bodyProps($)
  return <Client key="settings-body" {...{ autoFocus: true as const }} module="./settings-body.tsx" props={props as never} width={columns} height={bodyRows} />
}
