import type { EngineInterface } from 'claude-code'

import { resolve } from './settings-model'
import type { Layer, Row } from './settings-model'

export const FILE: Record<Exclude<Layer, 'machine'>, string> = { shared: '.claude/claudzilla.json', local: '.claude/claudzilla.local.json' }

export async function configDir($: EngineInterface): Promise<string> {
  return (await $.env.get('CLAUDE_CONFIG_DIR').catch(() => undefined)) || `${(await $.env.get('HOME').catch(() => undefined)) ?? ''}/.claude`
}

// The file as the person reads it: home written as ~, a folder outside home absolute.
export async function display($: EngineInterface, target: Layer): Promise<string> {
  if (target !== 'machine') return FILE[target]
  const home = (await $.env.get('HOME').catch(() => undefined)) ?? ''
  const file = `${await configDir($)}/claudzilla.json`
  return home && file.startsWith(`${home}/`) ? `~${file.slice(home.length)}` : file
}

const ORDER: Layer[] = ['local', 'shared', 'machine']

export function targetFor(row: Row, from: Layer | 'default'): Layer {
  if (row.machineOnly || from === 'machine') return 'machine'
  // allowMain is for one repo: in the machine file it would let Claude commit to main everywhere.
  if (from === 'default' && row.path !== 'rulesGuard.allowMain') return 'machine'
  return 'local'
}

// The value a row falls back to once its key is gone from `target` and the layers above.
export function valueBelow(row: Row, layers: Record<Layer, unknown>, target: Layer): unknown {
  const masked = { ...layers }
  for (const l of ORDER.slice(0, ORDER.indexOf(target) + 1)) masked[l] = without(layers[l], row.path)
  return resolve(row, masked).value
}

type Obj = Record<string, unknown>
const isObj = (v: unknown): v is Obj => !!v && typeof v === 'object' && !Array.isArray(v)

const without = (layer: unknown, path: string): unknown => {
  const copy = structuredClone(layer)
  const keys = path.split('.')
  const leaf = keys.pop() as string
  const parent = keys.reduce<unknown>((o, k) => (isObj(o) ? o[k] : undefined), copy)
  if (isObj(parent)) delete parent[leaf]
  return copy
}

export function setValue(text: string | undefined, path: string, value: unknown, below: unknown, file: string): { text: string } | { refused: string } {
  let root: unknown = {}
  if (text !== undefined && text.trim() !== '') {
    try { root = JSON.parse(text) } catch { root = undefined }
    if (!isObj(root)) return { refused: `${file} is not valid JSON. Fix it, then retry.` }
  }
  const keys = path.split('.')
  const leaf = keys.pop() as string
  const chain: Obj[] = [root as Obj]
  const top = () => chain[chain.length - 1] as Obj
  for (const k of keys) {
    const cur = top()[k]
    if (cur !== undefined && !isObj(cur)) return { refused: `${file}: "${k}" is not an object. Nothing changed.` }
    chain.push(cur ?? {})
  }
  if (JSON.stringify(value) === JSON.stringify(below)) {
    delete top()[leaf]
    for (let i = chain.length - 1; i > 0 && !Object.keys(chain[i] as Obj).length; i--) delete (chain[i - 1] as Obj)[keys[i - 1] as string]
  } else {
    for (let i = 1; i < chain.length; i++) (chain[i - 1] as Obj)[keys[i - 1] as string] = chain[i] as Obj
    top()[leaf] = value
  }
  return { text: JSON.stringify(root, null, 2) + '\n' }
}

export function lineOf(text: string, path: string): number {
  const lines = text.split('\n')
  let from = 0
  let found = 0
  for (const seg of path.split('.')) {
    const re = new RegExp(`^\\s*"${seg.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}"\\s*:`)
    const i = lines.findIndex((l, n) => n >= from && re.test(l))
    if (i < 0) return 1
    found = i + 1
    from = found
  }
  return found || 1
}

// Joins and folds `.` and `..`; the hook has no node:path.
const joinPath = (dir: string, p: string) => {
  const out: string[] = []
  for (const s of (p.startsWith('/') ? p : `${dir}/${p}`).split('/')) {
    if (s === '..') out.pop()
    else if (s && s !== '.') out.push(s)
  }
  return '/' + out.join('/')
}
const dirOf = (p: string) => p.slice(0, p.lastIndexOf('/')) || '/'

export async function editFile($: EngineInterface, file: string, edit: (text: string | undefined, dest: string) => { text: string } | { refused: string }): Promise<{ dest: string } | { refused: string }> {
  const run = (...argv: string[]) => $.process.run(argv)
  let dest = file
  const stat = await $.fs.stat(file, { resolve: true }).catch(() => undefined)
  if (!stat) {
    // A dangling link makes stat reject: its readlink target is still the file to write.
    const link = await run('readlink', file)
    if (link.exitCode === 0) dest = joinPath(dirOf(file), link.stdout.trim())
  } else if (stat.isLink) {
    if (stat.realPath) dest = stat.realPath
    else dest = joinPath(dirOf(file), (await run('readlink', file)).stdout.trim())
  }
  const text = (await $.fs.exists(dest)) ? await $.fs.read(dest) : undefined
  const set = edit(text, dest)
  if ('refused' in set) return set

  const tmp = `${dirOf(dest)}/.${dest.slice(dest.lastIndexOf('/') + 1)}.claudzilla`
  await $.fs.write(tmp, set.text)
  if ((await run('mv', '-f', tmp, dest)).exitCode !== 0) {
    await run('rm', '-f', tmp)
    return { refused: `Could not write ${dest}.` }
  }
  return { dest }
}

export async function save($: EngineInterface, row: Row, value: unknown, layers: Record<Layer, unknown>, cwd: string): Promise<{ saved: string } | { refused: string }> {
  const target = targetFor(row, resolve(row, layers).from)
  const run = (...argv: string[]) => $.process.run(argv)
  try {
    let file: string
    if (target === 'machine') {
      file = `${await configDir($)}/claudzilla.json`
    } else {
      const top = await run('git', '-C', cwd, 'rev-parse', '--show-toplevel')
      if (top.exitCode !== 0) return { refused: `${cwd} is not in a git repository, so the edit is refused.` }
      const root = top.stdout.trim()
      const dir = `${root}/.claude`
      file = `${dir}/${target === 'local' ? 'claudzilla.local.json' : 'claudzilla.json'}`
      if (target === 'local') {
        if ((await run('git', '-C', root, 'ls-files', '--error-unmatch', '.claude/claudzilla.local.json')).exitCode === 0) return { refused: 'claudzilla.local.json is tracked by git, so the edit is refused.' }
        if ((await run('git', '-C', root, 'check-ignore', '-q', file)).exitCode !== 0) {
          const out = (await run('git', '-C', root, 'rev-parse', '--git-path', 'info/exclude')).stdout.trim()
          const exclude = joinPath(root, out)
          const old = (await $.fs.exists(exclude)) ? await $.fs.read(exclude) : ''
          if (!old.split('\n').includes('/.claude/claudzilla.local.json')) await $.fs.write(exclude, `${old}${old && !old.endsWith('\n') ? '\n' : ''}/.claude/claudzilla.local.json\n`)
        }
      }
      if (!(await $.fs.exists(dir))) await run('mkdir', '-p', dir)
    }

    const done = await editFile($, file, (text, dest) => setValue(text, row.path, value, valueBelow(row, layers, target), dest))
    if ('refused' in done) return done
    return { saved: await display($, target) }
  } catch (err) {
    return { refused: `Could not write ${await display($, target)}: ${(err as Error).message}` }
  }
}
