import type { EngineInterface } from 'claude-code'

import { walkNames } from './explorer-find'
import type { NameEntry } from './explorer-find'
import { parseStatusZ, untrackedFlag } from './git-data'
import type { Listing } from './explorer-tree'
import { parseScan } from './explorer-ages'
import type { Scan } from './explorer-ages'

export type Loaded = { path: string; lines: string[]; unreadable: boolean; missing: boolean; mtimeMs: number; size: number }

export const CUT = 2000

export const gitArgs = (...args: string[]): string[] => ['git', '--no-optional-locks', '-c', 'core.quotePath=false', ...args]

/** Git top-level of the folder the session started in; the folder itself outside a repo. */
export async function projectRoot($: EngineInterface): Promise<string> {
  // Not cwd: a shell `cd` into a nested repo would make that repo the root.
  const start = await $.session.root().catch(() => '')
  const run = await $.process.run(gitArgs('rev-parse', '--show-toplevel'), start ? { cwd: start } : undefined).catch(() => undefined)
  const top = run?.exitCode === 0 ? run.stdout.split('\n')[0]!.trim() : ''
  return top || start || (await $.session.cwd().catch(() => ''))
}

export function statOf($: EngineInterface, path: string): Promise<{ kind: 'file' | 'dir' | 'other'; size: number; mtimeMs: number } | undefined> {
  return $.fs.stat(path).then(s => s, () => undefined)
}

// Collapses `.`, `..` and repeated slashes, so a joined `${cwd}/./x.ts` matches the path an Edit names.
export const normal = (path: string): string => {
  const abs = path.startsWith('/')
  const out: string[] = []
  for (const part of path.split('/')) {
    if (part === '..') {
      if (out.length && out[out.length - 1] !== '..') out.pop()
      else if (!abs) out.push('..')
    } else if (part && part !== '.') out.push(part)
  }
  return (abs ? '/' : '') + out.join('/')
}

export const cleanLine = (text: string): string => text.slice(0, CUT).replace(/[\x00-\x08\x0b-\x1f\x7f]/g, ' ')

export async function loadFile($: EngineInterface, path: string): Promise<Loaded> {
  const st = await statOf($, path)
  if (!st) return { path, lines: [], unreadable: true, missing: true, mtimeMs: 0, size: 0 }
  const base = { path, mtimeMs: st.mtimeMs, size: st.size, missing: false }
  if (st.kind !== 'file') return { ...base, lines: [], unreadable: true }
  const text = await $.fs.read(path).then(String, () => undefined)
  if (text === undefined || text.includes('\0')) return { ...base, lines: [], unreadable: true }
  const lines = text === '' ? [] : text.replace(/\r?\n$/, '').split(/\r?\n/)
  return { ...base, unreadable: false, lines: lines.map(cleanLine) }
}

export async function listDir($: EngineInterface, dir: string): Promise<Listing[]> {
  const entries = await $.fs.list(dir).catch(() => [])
  return Promise.all(entries.map(async (e): Promise<Listing> => {
    if (e.isLink) {
      const target = await statOf($, `${dir}/${e.name}`)
      if (!target) return { name: e.name, kind: 'file', broken: true }
      return { name: e.name, kind: target.kind === 'dir' ? 'dir' : 'file' }
    }
    return { name: e.name, kind: e.kind === 'dir' ? 'dir' : 'file' }
  }))
}

// Run as `sh -c SCRIPT sh <path>`: the path stays in $1, never in the script text. `open` is macOS only (on Linux it may be openvt); bare `open` would run a .command or .app, `-t` only edits.
export const OPEN_EDITOR_SH = [
  'case $1 in -*) set -- "./$1";; esac',
  't=; if command -v code >/dev/null 2>&1; then o=code',
  'elif [ "$(uname)" = Darwin ]; then o=open; t=-t',
  'else o=xdg-open; fi',
  'command -v "$o" >/dev/null 2>&1 || exit 127',
  'if command -v setsid >/dev/null 2>&1; then setsid -f "$o" ${t:+"$t"} "$1" </dev/null >/dev/null 2>&1',
  'else nohup "$o" ${t:+"$t"} "$1" </dev/null >/dev/null 2>&1 &',
  'fi',
].join('\n')

// Run as `sh -c SCRIPT sh <path> <file URI>`: a folder opens itself, a file opens its folder with it selected where the OS can.
// explorer.exe exits 1 even when it opens, so it is detached and its status ignored. dbus-send splits on commas, so the URI comes encoded.
// With no display, a detached xdg-open opens nothing yet exits 0, so the script fails first; D-Bus can still reach a desktop then.
export const SHOW_IN_FOLDER_SH = [
  'case $1 in -*) set -- "./$1" "$2";; esac',
  'detach() { if command -v setsid >/dev/null 2>&1; then setsid -f "$@" </dev/null >/dev/null 2>&1; else nohup "$@" </dev/null >/dev/null 2>&1 & fi; }',
  'if [ "$(uname)" = Darwin ]; then',
  '  if [ -d "$1" ]; then exec open "$1"; else exec open -R "$1"; fi',
  'fi',
  'if grep -qi microsoft /proc/version 2>/dev/null && command -v explorer.exe >/dev/null 2>&1; then',
  '  w=$(wslpath -w "$1") || exit 1',
  '  if [ -d "$1" ]; then detach explorer.exe "$w"; else detach explorer.exe "/select,$w"; fi',
  '  exit 0',
  'fi',
  'if [ ! -d "$1" ] && command -v dbus-send >/dev/null 2>&1 && dbus-send --session --print-reply --reply-timeout=5000 --dest=org.freedesktop.FileManager1 /org/freedesktop/FileManager1 org.freedesktop.FileManager1.ShowItems array:string:"$2" string:"" >/dev/null 2>&1; then exit 0; fi',
  'if [ -d "$1" ]; then f=$1; else f=$(dirname "$1"); fi',
  'command -v xdg-open >/dev/null 2>&1 || exit 127',
  '[ -n "$DISPLAY$WAYLAND_DISPLAY" ] || exit 1',
  'detach xdg-open "$f"',
].join('\n')

/** Counter so a slow load that finished late can tell it was overtaken. */
export function latestOf(): { begin(): number; isLatest(n: number): boolean } {
  let n = 0
  return { begin: () => ++n, isLatest: m => m === n }
}

/** Every file and folder under `folder`, as paths relative to it. `onCap` runs when git's output was cut and rows were lost. */
export async function listNames($: EngineInterface, folder: string, onCap?: () => void): Promise<NameEntry[]> {
  const run = await $.process.run(gitArgs('-C', folder, 'ls-files', '--cached', '--others', '--exclude-standard', '-z', '-s')).catch(() => undefined)
  if (run?.exitCode !== 0 || !run.stdout) return walkNames(dir => $.fs.list(dir).catch(() => []), folder)
  // -s prefixes tracked paths with `mode hash stage<TAB>`; untracked paths come bare. Mode 160000 is a submodule.
  const files = new Set<string>()
  const subs: string[] = []
  const rows = run.stdout.split('\0')
  // The last row of a cut read is a partial path.
  if (run.isStdoutTruncated) (rows.pop(), onCap?.())
  for (const row of rows) {
    if (!row) continue
    const m = /^(\d{6}) [0-9a-f]+ \d\t/.exec(row)
    const path = m ? row.slice(m[0].length) : row
    if (m?.[1] === '160000') subs.push(path)
    else files.add(path)
  }
  const dirs = new Set<string>()
  for (const f of [...files, ...subs]) for (let i = f.indexOf('/'); i >= 0; i = f.indexOf('/', i + 1)) dirs.add(f.slice(0, i))
  for (const s of subs) dirs.add(s)
  return [...dirs].map((path): NameEntry => ({ path, kind: 'dir' })).concat([...files].map((path): NameEntry => ({ path, kind: 'file' })))
}

export async function gitStatus($: EngineInterface, root: string): Promise<{ path: string; xy: string }[] | undefined> {
  const config = await $.process.run(gitArgs('-C', root, 'config', '--get', 'status.showUntrackedFiles')).catch(() => undefined)
  const mode = untrackedFlag(config?.exitCode === 0 ? config.stdout : '')
  // A run that throws (the engine dropped its draw) rejects, so the caller can tell it from a git that answered.
  const run = await $.process.run(gitArgs('-C', root, 'status', '--porcelain=v1', '-z', `--untracked-files=${mode}`))
  if (run.exitCode !== 0) return undefined
  return parseStatusZ(run.stdout).changes
}

// Run as `sh -c SCRIPT sh <page>`: the page stays in $1, never in the script text. Linux stat takes -c, macOS stat takes -f.
const ageList = (stat: string, fmt: string) => [
  `  if [ "$(${gitArgs('rev-parse', '--is-inside-work-tree').join(' ')} 2>/dev/null)" = true ]; then`,
  `    ${gitArgs('ls-files', '-z', '--cached', '--others', '--exclude-standard').join(' ')} | xargs -0 stat ${stat} '${fmt}' -- 2>/dev/null | head -n 5001`,
  '  else',
  `    find . \\( -name .git -o -name node_modules \\) -prune -o -type f -print0 | xargs -0 stat ${stat} '${fmt}' -- 2>/dev/null | head -n 5001`,
  '  fi',
]
export const AGE_SH: string[] = [
  'cd "$1" || exit 1',
  'if [ "$(uname)" = Darwin ]; then',
  ...ageList('-f', '%m %N'),
  'else',
  ...ageList('-c', '%Y %n'),
  'fi',
]

/** Newest-file age per file and folder under `page`; undefined when the scan failed, a rejection when the run threw. */
export async function scanAges($: EngineInterface, page: string): Promise<Scan | undefined> {
  const run = await $.process.run(['sh', '-c', AGE_SH.join('\n'), 'sh', page])
  if (run.exitCode !== 0) return undefined
  return run.isStdoutTruncated ? { capped: true, at: new Map() } : parseScan(run.stdout, page)
}

export async function gitDiff($: EngineInterface, root: string, abs: string): Promise<string | undefined> {
  if (!abs.startsWith(`${root}/`)) return undefined
  const run = await $.process.run(gitArgs('--literal-pathspecs', '-C', root, 'diff', '--no-color', '--no-ext-diff', '--no-textconv', '-U0', 'HEAD', '--', abs.slice(root.length + 1))).catch(() => undefined)
  return run?.exitCode === 0 && !run.isStdoutTruncated ? run.stdout : undefined
}
