import { mock } from 'claude-code/testing'
import type { TestBody } from 'claude-code/testing'

type Body = Parameters<TestBody>
type Entry = { name: string; kind: 'file' | 'dir' }

export const ran = (exitCode: number, stdout = '', isStdoutTruncated = false) => ({ value: { exitCode, stdout, stderr: '', isStdoutTruncated, isStderrTruncated: false } })
export const props = { title: 'Panel', isFocused: false, bodyColumns: 40, placement: 'dock' as const, scroll: { offset: 0, bodyRows: 20 }, view: {} }
// The disk: a test changes a file by setting its entry again. A path in `tree` is a folder.
export const disk = new Map<string, { text: string; mtimeMs: number }>()
// A link spelling that fs.stat resolves to its target.
export const realPaths = new Map<string, string>()
export const tree = new Map<string, Entry[]>()
// A held read answers only when the test releases it (set by the stale-result test).
export const hold: { reads?: Array<() => void>; names?: Array<() => void>; ages?: Array<() => void>; status?: Array<() => void> } = {}
// Every process.run argv, in order, for tests that check a command.
export const runs: string[][] = []
// A test sets fn to answer some process.run argv itself; undefined falls through to the defaults.
export const runOver: { fn?: (argv: string[]) => ReturnType<typeof ran> | undefined } = {}
// A test sets exit to make the detached editor launch fail.
export const launch = { exit: 0 }
// What `git ls-files` answers, NUL-separated.
export const listed = { out: '', cut: false }
// What `git diff` answers: the exit code and the diff text.
export const diffOut = { exit: 0, out: '' }
// What `git status` answers (NUL-separated porcelain), its exit code, and the `status.showUntrackedFiles` config text.
export const statusOut = { exit: 0, out: '', config: '' }
// What the age scan (`sh -c ... stat`) answers: stdout and exit code.
export const ages = { out: '', exit: 0 }
// How many of the next age scans and git status runs the host rejects, as for a command that cannot start. No harness draw is dropped.
export const reject = { ages: 0, status: 0 }
// The clock the plugin's timers run on; a test advances it.
export let clock: ReturnType<typeof mock.clock>
// A test sets failList to make every fs.list fail.
export const failList = { on: false }
// Every fs.read path, in order.
export const reads: string[] = []
// Every state key written, in order.
export const sets: string[] = []
// Every fs.list path, in order.
export const lists: string[] = []
// Polls until `pred` holds. Each turn yields a macrotask, so answers the host queued can land.
export const waitFor = async (pred: () => boolean) => {
  for (let i = 0; i < 1000 && !pred(); i++) await new Promise(done => setTimeout(done, 0))
}
export const textOf = (n: any): string => (n == null ? '' : typeof n === 'string' ? n : Array.isArray(n) ? n.map(textOf).join('') : textOf(n.children ?? n.props?.children))
// The header's path text across its segments, joined in order. The path Box is keyed `path`.
export const pathText = async (ui: { find: (q: any) => Promise<any> }) => textOf(await ui.find({ key: 'path' }))
export const lines = (n: number) => Array.from({ length: n }, (_, i) => `line ${i + 1}`).join('\n')
// What the engine answers for the plugin's state keys.
export const store = new Map<string, unknown>()
// The place the `file` key answers; the plugin's draw applies it. Each call is a new revision, stepping 1000 so it stays above the plugin's own counter.
let revs = 0
export const open = (place: { path: string; line?: number; kind?: 'file' | 'folder' }) => void store.set('file', { rev: 1000 * ++revs, ...place })
export const setup = async ($: Body[0], on: Body[1]) => {
  disk.clear()
  realPaths.clear()
  tree.clear()
  hold.reads = undefined
  hold.names = undefined
  hold.ages = undefined
  hold.status = undefined
  launch.exit = 0
  runOver.fn = undefined
  listed.out = ''
  diffOut.exit = 0
  diffOut.out = ''
  statusOut.exit = 0
  statusOut.out = ''
  statusOut.config = ''
  ages.out = ''
  ages.exit = 0
  reject.ages = 0
  reject.status = 0
  listed.cut = false
  lists.length = 0
  reads.length = 0
  sets.length = 0
  failList.on = false
  tree.set('/repo', [])
  store.clear()
  store.set('tab', 'Explorer')
  on('state.get', (_$, e, next) => (store.has(e.key) ? { value: { value: store.get(e.key), version: 1 } } : next(e)) as any)
  // A write reaches the engine, so the pane redraws; the engine's value answers from then on.
  on('state.set', (_$, e, next) => (sets.push(e.key), store.delete(e.key), next(e)) as any)
  clock = mock.clock(on, { now: 0 })
  on('env.get', () => ({ value: '/home/me' }))
  on('session.id', () => ({ value: 'chat-1' }))
  on('session.cwd', () => ({ value: '/repo' }))
  on('process.run', (_, e) => (runs.push([...e.argv]), runOver.fn?.(e.argv) ?? (e.argv[0] === 'sh' && e.argv[2]?.includes('stat') ? reject.ages > 0 ? (reject.ages--, { deny: 'cannot start' }) : (hold.ages ? new Promise(done => hold.ages!.push(() => done(ran(ages.exit, ages.out)))) : ran(ages.exit, ages.out)) : e.argv.includes('rev-parse') ? ran(0, '/repo\n') : e.argv.includes('diff') ? ran(diffOut.exit, diffOut.out) : e.argv.includes('--get') ? ran(statusOut.config ? 0 : 1, statusOut.config) : e.argv.includes('status') ? reject.status > 0 ? (reject.status--, { deny: 'cannot start' }) : (hold.status ? new Promise(done => hold.status!.push(() => done(ran(statusOut.exit, statusOut.out)))) : ran(statusOut.exit, statusOut.out)) : e.argv.includes('ls-files') ? (hold.names ? new Promise(done => hold.names!.push(() => done(ran(0, listed.out, listed.cut)))) : ran(0, listed.out, listed.cut)) : ran(e.argv.some(x => x.includes('xdg-open')) ? launch.exit : 0))) as any)
  on('fs.stat', (_, e) => (realPaths.has(e.path) ? { value: { kind: 'file', size: 0, mtimeMs: 0, isLink: true, realPath: realPaths.get(e.path) } } : tree.has(e.path) ? { value: { kind: 'dir', size: 0, mtimeMs: 0, isLink: false } } : disk.has(e.path) ? { value: { kind: 'file', size: disk.get(e.path)!.text.length, mtimeMs: disk.get(e.path)!.mtimeMs, isLink: false } } : { deny: 'ENOENT' }) as any)
  on('fs.read', (_, e) => {
    reads.push(e.path)
    const answer = disk.has(e.path) ? { value: disk.get(e.path)!.text } : { deny: 'ENOENT' }
    return (hold.reads ? new Promise(done => hold.reads!.push(() => done(answer))) : answer) as any
  })
  on('fs.list', (_, e) => (lists.push(e.path), failList.on ? { deny: 'EIO' } : { value: (tree.get(e.path) ?? []).map(x => ({ ...x, size: 0, mtimeMs: 0, isLink: false })) }) as any)
}
export const mountPane = ($: Body[0], bodyColumns = props.bodyColumns) => $.ui.mount({ plugin: 'margin', surface: 'terminal', component: 'Pane', props: { ...props, bodyColumns }, requestId: 'margin' })
// An Explorer tab showing `open`, with `text` on disk at its path. `trees` fills folder listings before the mount.
export const explorer = async ($: Body[0], on: Body[1], at: { path: string; line?: number }, text: string, trees: Record<string, Entry[]> = {}, bodyColumns?: number) => {
  await setup($, on)
  for (const [path, list] of Object.entries(trees)) tree.set(path, list)
  disk.set(at.path, { text, mtimeMs: 1 })
  open(at)
  return mountPane($, bodyColumns)
}
// The root folder page, with no file open. `trees` is filled before the mount.
export const explorerRoot = async ($: Body[0], on: Body[1], trees: Record<string, Entry[]> = {}) => {
  await setup($, on)
  for (const [path, list] of Object.entries(trees)) tree.set(path, list)
  return mountPane($)
}
// The tree rows' keys as drawn: a row's Box and its Client share the key `x:<hash>`.
export const treeRow = async (ui: { drawn: () => Promise<any> }, name: string) => {
  const found: any[] = []
  const walk = (n: any) => {
    if (!n || typeof n !== 'object') return
    if (Array.isArray(n)) return n.forEach(walk)
    const left = n.props?.props?.left
    if (n.props?.module && Array.isArray(left) && left.at(-1)?.text === name) found.push(n)
    walk([n.children, n.props?.children])
  }
  walk(await ui.drawn())
  return found[0]
}
// A tree row Client is pressed by a down and up on it.
export const tapTree = async (ui: any, name: string) => {
  const row = (await treeRow(ui, name)).props.key
  await ui.resize({ columns: 30, rows: 1, in: row })
  await ui.pointer({ type: 'down', x: 0, y: 0, button: 'left', in: row })
  await ui.pointer({ type: 'up', x: 0, y: 0, button: 'left', in: row })
}
// Whether any drawn tree row has a piece reading `text` (a chevron or icon glyph).
export const chevron = async (ui: { drawn: () => Promise<any> }, text: string) => {
  let hit: any
  const walk = (n: any) => {
    if (!n || typeof n !== 'object' || hit) return
    if (Array.isArray(n)) return n.forEach(walk)
    if (n.props?.module && n.props.props?.left?.some((x: any) => x.text === text)) hit = n
    walk([n.children, n.props?.children])
  }
  walk(await ui.drawn())
  return hit
}
// The gutter Client's rows as drawn.
export const gutterRows = async (ui: { find: (q: any) => Promise<any> }): Promise<{ row: number; line: number; before?: number; cell: string; lit: boolean; tone?: 'add' | 'del'; bg?: string }[]> => (await ui.find({ key: 'explorer:gutter' }))?.props.props.rows
// The first drawn key matching `re`.
export const keyMatching = async (ui: any, re: RegExp) => {
  const keys: string[] = []
  const walk = (n: any) => {
    if (!n || typeof n !== 'object') return
    if (Array.isArray(n)) return n.forEach(walk)
    if (typeof n.props?.key === 'string' && re.test(n.props.key)) keys.push(n.props.key)
    walk([n.children, n.props?.children])
  }
  walk(await ui.drawn())
  return keys[0]
}
