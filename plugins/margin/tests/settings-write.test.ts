import { expect, test } from 'claude-code/testing'

import { DESCRIBE, EXPERIMENTAL } from './settings-fixtures'
import { rowsFrom } from '../hooks/settings-model'
import type { Layer, Row } from '../hooks/settings-model'
import { lineOf, save, setValue, targetFor, valueBelow } from '../hooks/settings-write'

const row = (path: string) => rowsFrom(DESCRIBE, EXPERIMENTAL).find(x => x.path === path) as Row
const layers = (o: Partial<Record<Layer, unknown>>) => ({ machine: {}, shared: {}, local: {}, ...o }) as Record<Layer, unknown>
const F = 'f.json'
const SUBJ = row('rulesGuard.subjectMax')

test('targetFor', () => {
  expect(targetFor(row('hud.layout'), 'local')).toBe('machine')
  expect(targetFor(SUBJ, 'machine')).toBe('machine')
  expect(targetFor(SUBJ, 'default')).toBe('machine')
  expect(targetFor(SUBJ, 'local')).toBe('local')
  expect(targetFor(SUBJ, 'shared')).toBe('local')
  // allowMain is for one repo; a value already in the machine file is still edited there.
  expect(targetFor(row('rulesGuard.allowMain'), 'default')).toBe('local')
  expect(targetFor(row('rulesGuard.allowMain'), 'machine')).toBe('machine')
})

test('setValue creates, prunes and keeps siblings', () => {
  expect(setValue('', 'rulesGuard.subjectMax', 40, 50, F)).toEqual({ text: '{\n  "rulesGuard": {\n    "subjectMax": 40\n  }\n}\n' })
  expect(setValue('{"rulesGuard":{"subjectMax":40}}', 'rulesGuard.subjectMax', 50, 50, F)).toEqual({ text: '{}\n' })
  const kept = setValue('{"folio":{"hideEditDiff":false},"rulesGuard":{"allowMain":true}}', 'rulesGuard.subjectMax', 40, 50, F) as { text: string }
  expect(JSON.parse(kept.text)).toEqual({ folio: { hideEditDiff: false }, rulesGuard: { allowMain: true, subjectMax: 40 } })
})

test('setValue refuses bad text and non-object parents', () => {
  for (const t of ['{', '[]', 'null', '5']) expect(setValue(t, 'rulesGuard.subjectMax', 40, 50, F)).toEqual({ refused: 'f.json is not valid JSON. Fix it, then retry.' })
  expect(setValue('{"rulesGuard":"on"}', 'rulesGuard.subjectMax', 40, 50, F)).toEqual({ refused: 'f.json: "rulesGuard" is not an object. Nothing changed.' })
  expect(setValue('{"folio":[]}', 'folio.hideEditDiff', false, true, F)).toHaveProperty('refused')
})

test('valueBelow follows resolve fallbacks', () => {
  expect(valueBelow(SUBJ, layers({ shared: { rulesGuard: { subjectMax: 60 } } }), 'local')).toBe(60)
  expect(valueBelow(SUBJ, layers({ shared: { rulesGuard: { subjectMax: 60 } } }), 'machine')).toBe(50)
})

test('lineOf', () => {
  const t = '{\n  "pushVerify": 1,\n  "rulesGuard": {\n    "rules": {\n      "pushVerify": "off"\n    }\n  }\n}\n'
  expect(lineOf(t, 'rulesGuard.rules.pushVerify')).toBe(5)
  expect(lineOf(t, 'nope.x')).toBe(1)
})

// A fake `$` over an in-memory file map; git and shell calls are answered by argv.
function world(files: Record<string, string>, opts: { tracked?: boolean; links?: Record<string, string>; unreadable?: Record<string, true> } = {}) {
  const writes: string[] = []
  const links = opts.links ?? {}
  opts.unreadable ??= {}
  const $ = {
    env: { get: async (n: string) => (n === 'CLAUDE_CONFIG_DIR' ? '/cfg' : undefined) },
    fs: {
      exists: async (p: string) => p in files || p in links || p === '/proj/.claude',
      read: async (p: string) => { if (p in opts.unreadable!) throw new Error('too big'); if (p in files) return files[p] as string; throw new Error('ENOENT') },
      write: async (p: string, t: string) => { writes.push(p); files[p] = t },
      // stat resolves links, so a dangling one rejects like a missing file.
      stat: async () => { throw new Error('ENOENT') },
    },
    process: {
      run: async (argv: string[]) => {
        const [a0, a1, a2, a3, a4] = argv as [string, string, string, string, string]
        const ok = (exitCode: number, stdout = '') => ({ exitCode, stdout, stderr: '' })
        if (a0 === 'mv') { files[a3] = files[a2] as string; delete files[a2]; return ok(0) }
        if (a0 === 'readlink') return a1 in links ? ok(0, links[a1] + '\n') : ok(1)
        if (a0 !== 'git') return ok(0)
        const sub = a3
        if (sub === 'rev-parse') return ok(0, a4 === '--show-toplevel' ? '/proj\n' : '.git/info/exclude\n')
        if (sub === 'ls-files') return ok(opts.tracked ? 0 : 1)
        if (sub === 'check-ignore') return ok((files[EXCL] ?? '').includes('/.claude/claudzilla.local.json') ? 0 : 1)
        return ok(1)
      },
    },
  }
  return { $: $ as any, files, writes }
}
const LOCAL = '/proj/.claude/claudzilla.local.json'
const EXCL = '/proj/.git/info/exclude'
const localLayers = layers({ local: { rulesGuard: { subjectMax: 60 } } })

test('save refuses a tracked local file', async () => {
  const w = world({}, { tracked: true })
  expect(await save(w.$, SUBJ, 40, localLayers, '/proj')).toEqual({ refused: 'claudzilla.local.json is tracked by git, so the edit is refused.' })
  expect(w.writes).toEqual([])
})

test('save adds the exclude line once', async () => {
  const w = world({ [EXCL]: '# x\n' })
  await save(w.$, SUBJ, 40, localLayers, '/proj')
  await save(w.$, SUBJ, 41, localLayers, '/proj')
  expect(w.files[EXCL]).toBe('# x\n/.claude/claudzilla.local.json\n')
})

test('save writes into an empty local file and reports the display name', async () => {
  const w = world({ [LOCAL]: '  \n' })
  expect(await save(w.$, SUBJ, 40, localLayers, '/proj')).toEqual({ saved: '.claude/claudzilla.local.json' })
  expect(JSON.parse(w.files[LOCAL] as string)).toEqual({ rulesGuard: { subjectMax: 40 } })
})

test('save refuses a non-object parent and never writes', async () => {
  const w = world({ [LOCAL]: '{"rulesGuard":"on"}' })
  const r = await save(w.$, SUBJ, 40, localLayers, '/proj')
  expect(r).toHaveProperty('refused')
  expect(w.writes).not.toContain(LOCAL)
  expect(w.writes.some(p => p.endsWith('.claudzilla'))).toBe(false)
  expect(w.files[LOCAL]).toBe('{"rulesGuard":"on"}')
})

test('save follows a dangling symlink to its target', async () => {
  const w = world({}, { links: { '/cfg/claudzilla.json': '../dot/claudzilla.json' } })
  expect(await save(w.$, row('hud.layout'), 'full', layers({}), '/proj')).toEqual({ saved: '/cfg/claudzilla.json' })
  expect(JSON.parse(w.files['/dot/claudzilla.json'] as string)).toEqual({ hud: { layout: 'full' } })
  expect(w.writes).toContain('/dot/.claudzilla.json.claudzilla')
})

test('save keeps keys another session added', async () => {
  const w = world({ [LOCAL]: '{"folio":{"hideEditDiff":false}}' })
  await save(w.$, SUBJ, 40, localLayers, '/proj')
  expect(JSON.parse(w.files[LOCAL] as string)).toEqual({ folio: { hideEditDiff: false }, rulesGuard: { subjectMax: 40 } })
})

test('save refuses and keeps the exclude file when it cannot be read', async () => {
  const w = world({ [EXCL]: '# mine\n' }, { unreadable: { [EXCL]: true } })
  expect(await save(w.$, SUBJ, 40, localLayers, '/proj')).toHaveProperty('refused')
  expect(w.files[EXCL]).toBe('# mine\n')
  expect(w.writes).toEqual([])
})
