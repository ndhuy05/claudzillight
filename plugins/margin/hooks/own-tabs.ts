import type { EngineInterface } from 'claude-code'

import { memoryFolder } from './memory-files'
import { NOTE_DIR, noteRoot } from './notes-file'

export type OwnTab = 'Notes' | 'Memory'

// Read at session start, because `$.margin.show` cannot pass its engine on.
let folders: Record<OwnTab, string> | undefined
let wanted: { tab: OwnTab; path: string } | undefined

export async function readFolders($: EngineInterface): Promise<void> {
  const root = await noteRoot($)
  folders = { Notes: `${root}/${NOTE_DIR}`, Memory: await memoryFolder($, root) }
}

// The tab that lists this file. It opens a file at its top, so a later line has none.
export function ownTab(path: string, line = 1): OwnTab | undefined {
  if (line > 1) return undefined
  const folder = path.slice(0, path.lastIndexOf('/'))
  if (folder === folders?.Notes && path.endsWith('.txt')) return 'Notes'
  if (folder === folders?.Memory && path.endsWith('.md')) return 'Memory'
  return undefined
}

// The tab opens it after its next draw (`openWanted`).
export function want(tab: OwnTab, path: string): void {
  wanted = { tab, path }
}

export const isWanted = (tab: OwnTab): boolean => wanted?.tab === tab

export function takeWanted(tab: OwnTab): string | undefined {
  if (wanted?.tab !== tab) return undefined
  const { path } = wanted
  wanted = undefined
  return path
}
