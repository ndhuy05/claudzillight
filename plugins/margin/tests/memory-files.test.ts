import { expect, test } from 'claude-code/testing'
import type { EngineInterface } from 'claude-code'

import { listMemories, memoryFolder, parseMemory, projectFolderName } from '../hooks/memory-files'

type Entry = { name: string; kind: 'file' | 'dir'; size: number; mtimeMs: number }

const engine = (over: { folders?: Record<string, Entry[]>; disk?: Record<string, { text: string; mtimeMs: number }>; settings?: Record<string, Record<string, unknown>>; failSource?: string } = {}) =>
  ({
    env: { get: async (k: string) => ({ CLAUDE_CONFIG_DIR: '/cfg', HOME: '/home/me' })[k] },
    settings: { read: async ({ source }: { source: string }) => {
        if (source === over.failSource) throw new Error('EIO')
        return over.settings?.[source] ?? {}
      },
    },
    fs: {
      list: async (p: string) => {
        const l = over.folders?.[p]
        if (!l) throw new Error('ENOENT')
        return l
      },
      stat: async (p: string) => {
        const f = over.disk?.[p]
        if (!f) throw new Error('ENOENT')
        return { kind: 'file', size: f.text.length, mtimeMs: f.mtimeMs, isLink: false }
      },
      read: async (p: string) => {
        const f = over.disk?.[p]
        if (!f) throw new Error('ENOENT')
        return f.text
      },
    },
  }) as unknown as EngineInterface

const file = (name: string, kind: 'file' | 'dir' = 'file'): Entry => ({ name, kind, size: 1, mtimeMs: 1 })

test('parseMemory reads name, description and the metadata type', () => {
  const text = '---\nname: no-artifacts-unasked\ndescription: Never call the Artifact tool unasked\nmetadata:\n  type: feedback\n---\nBody line\n'
  expect(parseMemory(text, 'x.md')).toEqual({ name: 'no-artifacts-unasked', description: 'Never call the Artifact tool unasked', type: 'feedback', body: 'Body line\n' })
})

test('parseMemory reads a top-level type too', () => {
  expect(parseMemory('---\nname: a\ntype: project\n---\nb', 'a.md').type).toBe('project')
})

test('parseMemory with no front matter takes the file name and first line', () => {
  const m = parseMemory('Some line', 'a-b.md')
  expect(m.name).toBe('a-b')
  expect(m.description).toBe('Some line')
  expect(m.type).toBeUndefined()
})

test('parseMemory treats an unclosed block as no front matter', () => {
  const m = parseMemory('---\nname: other\n', 'x.md')
  expect(m.name).toBe('x')
  expect(m.description).not.toBe('---')
})

test('parseMemory strips quotes from a quoted description', () => {
  expect(parseMemory('---\ndescription: "Use: sudo -S"\n---\n', 'a.md').description).toBe('Use: sudo -S')
})

test('projectFolderName maps / to -', () => {
  expect(projectFolderName('/home/ht0710/claudzilla')).toBe('-home-ht0710-claudzilla')
})

test('memoryFolder uses the config dir and the project name', async () => {
  expect(await memoryFolder(engine(), '/repo')).toBe('/cfg/projects/-repo/memory')
})

test('memoryFolder honours a user autoMemoryDirectory with ~/ expanded', async () => {
  expect(await memoryFolder(engine({ settings: { user: { autoMemoryDirectory: '~/mem' } } }), '/repo')).toBe('/home/me/mem')
})

test('memoryFolder drops a trailing slash', async () => {
  expect(await memoryFolder(engine({ settings: { user: { autoMemoryDirectory: '~/mem/' } } }), '/repo')).toBe('/home/me/mem')
})

test('memoryFolder ignores project and local settings and relative paths', async () => {
  const $ = engine({ settings: { project: { autoMemoryDirectory: '/x' }, local: { autoMemoryDirectory: '/y' }, policy: { autoMemoryDirectory: 'mem' } } })
  expect(await memoryFolder($, '/repo')).toBe('/cfg/projects/-repo/memory')
})

test('memoryFolder prefers policy over flag over user', async () => {
  const $ = engine({ settings: { policy: { autoMemoryDirectory: '/p' }, flag: { autoMemoryDirectory: '/f' }, user: { autoMemoryDirectory: '/u' } } })
  expect(await memoryFolder($, '/repo')).toBe('/p')
})

test('listMemories leaves out MEMORY.md, non-.md files and folders', async () => {
  const disk = Object.fromEntries(['MEMORY.md', 'a.md', 'b.txt'].map(n => [`/m/${n}`, { text: 'x', mtimeMs: 1 }]))
  const $ = engine({ folders: { '/m': [file('MEMORY.md'), file('a.md'), file('b.txt'), file('c.md', 'dir')] }, disk })
  expect((await listMemories($, '/m')).map(r => r.file)).toEqual(['a'])
})

test('listMemories of a folder that cannot be listed is empty', async () => {
  expect(await listMemories(engine(), '/nope')).toEqual([])
})

test('listMemories skips a file that vanishes before its read', async () => {
  const $ = engine({ folders: { '/m': [file('gone.md'), file('a.md')] }, disk: { '/m/a.md': { text: 'hi', mtimeMs: 1 } } })
  expect((await listMemories($, '/m')).map(r => r.file)).toEqual(['a'])
})

test('projectFolderName maps . and _ as Claude Code does', () => {
  expect(projectFolderName('/tmp/memfold.dir_x')).toBe('-tmp-memfold-dir-x')
})

test('memoryFolder returns the default when a higher source cannot be read', async () => {
  const $ = engine({ failSource: 'policy', settings: { user: { autoMemoryDirectory: '/u' } } })
  expect(await memoryFolder($, '/repo')).toBe('/cfg/projects/-repo/memory')
})

test('parseMemory reads a CRLF file like an LF one', () => {
  const text = '---\r\nname: a\r\ndescription: Desc\r\nmetadata:\r\n  type: feedback\r\n---\r\nBody\r\n'
  expect(parseMemory(text, 'x.md')).toEqual({ name: 'a', description: 'Desc', type: 'feedback', body: 'Body\n' })
})
