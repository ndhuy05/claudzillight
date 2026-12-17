import type { EngineInterface } from 'claude-code'

import { gitArgs, projectRoot, statOf } from './explorer-load'

export const NOTE_DIR = '.claude/notes'

export async function noteRoot($: EngineInterface): Promise<string> {
  const start = await $.session.root().catch(() => '')
  const git = async (...args: string[]) => {
    const run = await $.process.run(gitArgs(...args), start ? { cwd: start } : undefined).catch(() => undefined)
    return run?.exitCode === 0 ? run.stdout.split('\n')[0]!.trim() : ''
  }
  const common = await git('rev-parse', '--path-format=absolute', '--git-common-dir')
  if (common.endsWith('/.git')) return common.slice(0, -5) || '/'
  return (common && (await git('rev-parse', '--show-toplevel'))) || projectRoot($)
}

export type Stamp = { version?: number; mtimeMs: number; size: number }

// Set once an engine answers a conditional write without `isSet`: it ignored the condition.
let fallback = false
export const resetFallback = (): void => void (fallback = false)

export async function statNote($: EngineInterface, path: string): Promise<Stamp | undefined> {
  const st = await statOf($, path)
  if (!st) return undefined
  const { version } = st as { version?: number }
  return { ...(typeof version === 'number' ? { version } : {}), mtimeMs: st.mtimeMs, size: st.size }
}

export type NoteRow = { path: string; name: string; text: string; stamp: Stamp }

export async function listNotes($: EngineInterface, root: string, known: readonly NoteRow[] = []): Promise<NoteRow[]> {
  const dir = `${root}/${NOTE_DIR}`
  const list = await $.fs.list(dir).catch(() => [])
  const rows = await Promise.all(
    list.filter(x => x.kind === 'file' && x.name.endsWith('.txt')).map(async (x): Promise<NoteRow | undefined> => {
      const path = `${dir}/${x.name}`
      const stamp = await statNote($, path)
      if (!stamp) return undefined
      const old = known.find(k => k.path === path && k.stamp.mtimeMs === stamp.mtimeMs && k.stamp.size === stamp.size)
      const text = old ? old.text : await $.fs.read(path).then(String, () => undefined)
      return text === undefined ? undefined : { path, name: x.name.slice(0, -4), text, stamp }
    }),
  )
  return rows.filter((r): r is NoteRow => !!r).sort((a, b) => b.stamp.mtimeMs - a.stamp.mtimeMs)
}

export async function readNote($: EngineInterface, path: string): Promise<{ text: string; stamp: Stamp } | undefined> {
  const stamp = await statNote($, path)
  if (!stamp) return undefined
  const text = await $.fs.read(path).then(String, () => undefined)
  return text === undefined ? undefined : { text, stamp }
}

export async function saveNote($: EngineInterface, path: string, text: string, last: Stamp | 0): Promise<{ stamp: Stamp; ignored: boolean } | 'miss'> {
  const now = await statNote($, path)
  if (last === 0 ? now : false) return 'miss'
  const version = last === 0 ? 0 : fallback ? undefined : last.version
  if (version === undefined && last !== 0 && (!now || now.mtimeMs !== last.mtimeMs || now.size !== last.size)) return 'miss'
  let ignored = false
  let answer: { isSet?: boolean; version?: number } | undefined
  if (version === undefined) await $.fs.write(path, text)
  else {
    answer = (await $.fs.write(path, text, { ifVersion: version })) as typeof answer
    if (answer?.isSet === false) return 'miss'
    if (answer?.isSet === undefined) (ignored = !fallback, fallback = true)
  }
  const after = await statNote($, path)
  const stamp: Stamp = { mtimeMs: after?.mtimeMs ?? 0, size: after?.size ?? text.length }
  if (typeof answer?.version === 'number') stamp.version = answer.version
  return { stamp, ignored }
}

export async function ensureExclude($: EngineInterface, root: string): Promise<void> {
  const run = (...args: string[]) => $.process.run(gitArgs(...args), { cwd: root }).catch(() => undefined)
  const path = await run('rev-parse', '--git-path', 'info/exclude')
  if (path?.exitCode !== 0) return
  const [tracked, ignored] = await Promise.all([run('ls-files', NOTE_DIR), run('check-ignore', '-q', '--no-index', `${NOTE_DIR}/x.txt`)])
  if (tracked?.stdout.trim() || ignored?.exitCode === 0) return
  const rel = path.stdout.split('\n')[0]!.trim()
  const file = rel.startsWith('/') ? rel : `${root}/${rel}`
  const cur = await $.fs.read(file).then(String, () => undefined)
  if (cur === undefined && (await statOf($, file))) return
  const old = cur ?? ''
  if (old.split('\n').includes(`${NOTE_DIR}/`)) return
  await $.fs.write(file, `${old && !old.endsWith('\n') ? `${old}\n` : old}${NOTE_DIR}/\n`)
}

export function cleanName(raw: string): string {
  const name = raw
    .trim()
    .replace(/[/\u0000-\u001f\u007f]/g, '')
    .replace(/\.txt$/, '')
    .replace(/^\.+/, '')
    .trim()
  return Array.from(name).slice(0, 100).join('')
}

export const isUnnamed = (name: string): boolean => /^(Untitled( \d+)?|\d{8}-\d{6})$/.test(name)

export async function nameTaken($: EngineInterface, root: string, file: string, self?: string, strict = false): Promise<boolean> {
  const list = await $.fs.list(`${root}/${NOTE_DIR}`).catch(e => { if (strict) throw e; return [] })
  const key = file.toLowerCase()
  return list.some(x => x.name !== self && x.name.toLowerCase() === key)
}

export async function createNamed($: EngineInterface, root: string, name: string, text: string): Promise<{ path: string; stamp: Stamp; ignored: boolean } | 'taken'> {
  if (await nameTaken($, root, `${name}.txt`)) return 'taken'
  const path = `${root}/${NOTE_DIR}/${name}.txt`
  const out = await saveNote($, path, text, 0)
  return out === 'miss' ? 'taken' : { path, ...out }
}

export async function createDraft($: EngineInterface, root: string, text: string): Promise<{ path: string; stamp: Stamp; ignored: boolean } | undefined> {
  for (let n = 1; n <= 100; n++) {
    const out = await createNamed($, root, n === 1 ? 'Untitled' : `Untitled ${n}`, text)
    if (out !== 'taken') return out
  }
  return undefined
}

// strict: the source file lives in the folder, so a failed list is an error, and `rename` would replace a file at `to`.
export async function renameNote($: EngineInterface, root: string, from: string, name: string): Promise<string | 'taken'> {
  if (await nameTaken($, root, `${name}.txt`, from.slice(from.lastIndexOf('/') + 1), true)) return 'taken'
  const to = `${root}/${NOTE_DIR}/${name}.txt`
  await $.fs.rename(from, to)
  return to
}

function sameStamp(now: Stamp, last: Stamp): boolean {
  return now.version !== undefined && last.version !== undefined ? now.version === last.version : now.mtimeMs === last.mtimeMs && now.size === last.size
}

export async function removeNote($: EngineInterface, path: string, last: Stamp): Promise<'removed' | 'miss'> {
  const now = await statNote($, path)
  if (!now) return 'miss'
  if (!sameStamp(now, last)) return 'miss'
  const answer = (await (last.version === undefined ? $.fs.remove(path) : $.fs.remove(path, { ifVersion: last.version }))) as { isDeleted?: boolean } | undefined
  return answer?.isDeleted === false ? 'miss' : 'removed'
}

export const TRASH_DIR = `${NOTE_DIR}/.trash`

export function timeId(ms: number): string {
  const d = new Date(ms)
  const p = (n: number) => String(n).padStart(2, '0')
  return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}`
}

async function trashPath($: EngineInterface, root: string, name: string, ms: number): Promise<string> {
  const dir = `${root}/${TRASH_DIR}`
  const taken = new Set((await $.fs.list(dir).catch(() => [])).map(x => x.name.toLowerCase()))
  for (let n = 1; ; n++) {
    const head = `${timeId(ms)} `
    const tail = `${n === 1 ? '' : ` ${n}`}.txt`
    const cut = Array.from(name)
    while (cut.length && new TextEncoder().encode(head + cut.join('') + tail).length > 255) cut.pop()
    const file = head + cut.join('') + tail
    if (!taken.has(file.toLowerCase())) return `${dir}/${file}`
  }
}

export async function trashNote($: EngineInterface, root: string, path: string, name: string, last: Stamp, ms: number): Promise<'moved' | 'miss'> {
  const now = await statNote($, path)
  if (!now || !sameStamp(now, last)) return 'miss'
  await $.fs.rename(path, await trashPath($, root, name, ms))
  return 'moved'
}

export async function trashText($: EngineInterface, root: string, name: string, text: string, ms: number): Promise<boolean> {
  return (await saveNote($, await trashPath($, root, name, ms), text, 0)) !== 'miss'
}

export async function sweepTrash($: EngineInterface, root: string, ms: number): Promise<void> {
  const dir = `${root}/${TRASH_DIR}`
  const list = await $.fs.list(dir).catch(() => [])
  await Promise.all(
    list.map(async x => {
      const m = x.kind === 'file' && /^(\d{4})(\d{2})(\d{2})-(\d{2})(\d{2})(\d{2}) /.exec(x.name)
      if (!m) return
      const [y, mo, d, h, mi, sec] = m.slice(1).map(Number)
      if (ms - new Date(y!, mo! - 1, d, h, mi, sec).getTime() > 30 * 86_400_000) await $.fs.remove(`${dir}/${x.name}`).catch(() => undefined)
    }),
  )
}
