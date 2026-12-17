import type { EngineInterface } from 'claude-code'

import { normal } from './explorer-load'
import { configDir } from './kit'
import { readNote, statNote, type NoteRow } from './notes-file'

export type MemoryRow = NoteRow & { file: string; description: string; type?: string }

export const projectFolderName = (root: string): string => root.replace(/[^a-zA-Z0-9]/g, '-')

// Only sources a user controls: project and local files must not redirect where memory is read from.
const SOURCES = ['policy', 'flag', 'user'] as const

export async function memoryFolder($: EngineInterface, root: string): Promise<string> {
  for (const source of SOURCES) {
    // A failed read stops the search: a lower source must not override a higher one that could not be read.
    const read = await $.settings.read({ source }).catch(() => undefined)
    if (!read) break
    const value = (read as { autoMemoryDirectory?: unknown }).autoMemoryDirectory
    if (typeof value !== 'string') continue
    if (value.startsWith('/')) return normal(value)
    if (value.startsWith('~/')) return normal(`${await $.env.get('HOME')}/${value.slice(2)}`)
  }
  return `${await configDir($)}/projects/${projectFolderName(root)}/memory`
}

const unquote = (v: string): string => v.replace(/^(["'])(.*)\1$/, '$2')

export function parseMemory(text: string, file: string): { name: string; description: string; type?: string; body: string } {
  const lines = text.split(/\r?\n/)
  const end = lines[0] === '---' ? lines.indexOf('---', 1) : -1
  const fields: Record<string, string> = {}
  if (end > 0) {
    for (const line of lines.slice(1, end)) {
      const m = /^\s*(name|description|type):\s*(.*?)\s*$/.exec(line)
      if (m && !(m[1]! in fields)) fields[m[1]!] = unquote(m[2]!)
    }
  }
  const body = end > 0 ? lines.slice(end + 1).join('\n') : text
  const first = (end > 0 ? lines.slice(end + 1) : lines).find(l => l.trim() && l !== '---')?.trim() ?? ''
  const type = fields.type
  return { name: fields.name || file.replace(/\.md$/, ''), description: fields.description || first, ...(type ? { type } : {}), body }
}

export async function listMemories($: EngineInterface, folder: string, known: readonly MemoryRow[] = []): Promise<MemoryRow[]> {
  const list = await $.fs.list(folder).catch(() => [])
  const rows = await Promise.all(
    list.filter(x => x.kind === 'file' && x.name.endsWith('.md') && x.name !== 'MEMORY.md').map(async (x): Promise<MemoryRow | undefined> => {
      const path = `${folder}/${x.name}`
      const stamp = await statNote($, path)
      if (!stamp) return undefined
      const old = known.find(k => k.path === path && k.stamp.mtimeMs === stamp.mtimeMs && k.stamp.size === stamp.size)
      if (old) return old
      const read = await readNote($, path)
      if (!read) return undefined
      const m = parseMemory(read.text, x.name)
      return { path, name: m.name, text: m.body, stamp: read.stamp, file: x.name.slice(0, -3), description: m.description, ...(m.type ? { type: m.type } : {}) }
    }),
  )
  return rows.filter((r): r is MemoryRow => !!r)
}
