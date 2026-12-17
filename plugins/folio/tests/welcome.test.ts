import { expect, test } from 'claude-code/testing'

import { ago, lastAsk } from '../hooks/welcome'

const row = (display: string, project = '/p', sessionId = 'old', timestamp = 1000) => JSON.stringify({ display, pastedContents: {}, timestamp, project, sessionId })

test('the last ask is the newest one that says what the work was, in this folder, from a closed session', () => {
  const history = [
    'cut off mid-line"}',
    row('fix the expiry check'),
    row('remove [Image #1] the worktree\n  and its branch', '/p', 'old', 2000),
    row('[Pasted text #1 +80 lines] [Image #2]'),
    row('go'),
    row('/claudzilla handoff the next step'),
    row('! git status --short'),
    row('an ask from another folder', '/q'),
    row('an ask from a running session', '/p', 'live'),
    'null',
    '',
  ].join('\n')
  expect(lastAsk(history, '/p', new Set(['live']))).toEqual({ text: 'remove the worktree and its branch', at: 2000 })
  expect(lastAsk(history, '/none', new Set())).toBeUndefined()
})

test('an ask that starts with a path is not a command', () => {
  expect(lastAsk(row('/etc/hosts is broken, fix it'), '/p', new Set())?.text).toBe('/etc/hosts is broken, fix it')
})

test('an age counts in its largest unit', () => {
  expect([0, 59_999, 600_000, 2 * 3_600_000 + 1, 3 * 86_400_000].map(ago)).toEqual(['just now', 'just now', '10m ago', '2h ago', '3d ago'])
})

const props = { version: '2.1.347', model: 'Opus 5.5 with xhigh effort', plan: 'Claude Pro', cwd: '~/p', agent: null, isLive: true }
const start = { cwd: '/p', surface: 'terminal' as const, isInteractive: true }
function machine(on: any, history: string, version = 'v1.12.0\n') {
  const w = { id: 'own', reads: [] as string[], files: { '/cfg/history.jsonl': history, '/cfg/sessions/7.json': JSON.stringify({ sessionId: 'live' }) } as Record<string, string> }
  on('session.start', (_: unknown, e: any) => ({ cwd: e.cwd }))
  on('classic.SessionStart', () => ({}))
  on('session.id', () => ({ value: w.id }))
  on('session.root', () => ({ value: '/p' }))
  on('env.get', (_: unknown, e: any) => ({ value: e.name === 'CLAUDE_CONFIG_DIR' ? '/cfg' : undefined }))
  on('fs.list', () => ({ value: [{ name: '7.json', kind: 'file' }, { name: '7.key', kind: 'file' }] }))
  on('fs.stat', () => ({ value: { kind: 'file', size: history.length, mtimeMs: 0, isLink: false } }))
  on('fs.read', (_: unknown, e: any) => (w.reads.push(e.path), w.files[e.path] ? { value: w.files[e.path] } : { deny: 'ENOENT' }))
  on('process.run', () => ({ value: { exitCode: version ? 0 : 1, stdout: version, stderr: '' } }))
  return w
}
const card = async ($: any, over: object = {}) => {
  await $.session.start(start)
  await new Promise(r => setTimeout(r, 20))
  return $.ui.mount({ plugin: 'folio', surface: 'terminal', component: 'Welcome', requestId: 'site:welcome', props: { ...props, ...over }, viewport: { columns: 100, rows: 20 } })
}

test('the start card names both versions, the model, the plan and the last ask here', async ($, on) => {
  machine(on, [row('fix the expiry check', '/p', 'old', Date.now() - 600_000), row('what this session is doing', '/p', 'own'), row('what that session is doing', '/p', 'live')].join('\n'))
  const ui = await card($)
  expect(await ui.find({ type: 'Text', text: 'claudzilla 1.12.0 · Claude Code 2.1.347' })).toBeDefined()
  expect((await ui.find({ type: 'Text', text: /^claudzilla$/ }))?.props.color).toBe('claude')
  expect((await ui.find({ type: 'Text', text: /^Claude Code$/ }))?.props.bold).toBe(true)
  expect(await ui.find({ type: 'Text', text: 'Opus 5.5 xhigh · Claude Pro' })).toBeDefined()
  expect(await ui.find({ type: 'Text', text: 'last here, 10m ago: "fix the expiry check"' })).toBeDefined()
  expect((await ui.find({ type: 'Text', text: /▐▛███▛█/ }))?.props.color).toBe('claude')
})

test('with no ask or version to show, the card keeps the folder and the name', async ($, on) => {
  machine(on, '', '')
  const ui = await card($, { agent: 'reviewer' })
  expect(await ui.find({ type: 'Text', text: 'claudzilla · Claude Code 2.1.347' })).toBeDefined()
  expect(await ui.find({ type: 'Text', text: 'Opus 5.5 xhigh · Claude Pro · reviewer' })).toBeDefined()
  expect(await ui.find({ type: 'Text', text: '~/p' })).toBeDefined()
})

test('a copy of the header, as in the /resume preview, shows its folder, not the last ask', async ($, on) => {
  machine(on, row('fix the expiry check'))
  const ui = await card($, { isLive: false })
  expect(await ui.find({ type: 'Text', text: /last here/ })).toBeUndefined()
  expect(await ui.find({ type: 'Text', text: '~/p' })).toBeDefined()
})

test('a folder the engine hides hides the last ask too', async ($, on) => {
  machine(on, row('fix the expiry check'))
  const ui = await card($, { cwd: '' })
  expect(await ui.find({ type: 'Text', text: /last here/ })).toBeUndefined()
})

test('/clear under a drawn card shows the ask it cleared', async ($, on) => {
  const w = machine(on, row('fix the expiry check'))
  const ui = await card($)
  await new Promise(r => setTimeout(r, 50))
  expect(await ui.find({ type: 'Text', text: /"fix the expiry check"$/ })).toBeDefined()
  w.files['/cfg/history.jsonl'] += `\n${row('remove the worktree', '/p', 'own')}`
  w.id = 'next'
  await $.classic.SessionStart({ source: 'clear' })
  await new Promise(r => setTimeout(r, 50))
  expect(await ui.find({ type: 'Text', text: /"remove the worktree"$/ })).toBeDefined()
})

test('hideLastAsk true shows the folder and never reads the history', async ($, on) => {
  const w = machine(on, row('fix the expiry check'))
  w.files['/cfg/claudzilla.json'] = JSON.stringify({ folio: { hideLastAsk: true } })
  const ui = await card($)
  expect(await ui.find({ type: 'Text', text: /last here/ })).toBeUndefined()
  expect(await ui.find({ type: 'Text', text: '~/p' })).toBeDefined()
  expect(w.reads).not.toContain('/cfg/history.jsonl')
})

test('hideLastAsk false keeps the last ask', async ($, on) => {
  const w = machine(on, row('fix the expiry check'))
  w.files['/cfg/claudzilla.json'] = JSON.stringify({ folio: { hideLastAsk: false } })
  const ui = await card($)
  expect(await ui.find({ type: 'Text', text: /"fix the expiry check"$/ })).toBeDefined()
  expect(w.reads).toContain('/cfg/history.jsonl')
})

test('hideLastAsk true holds when the card draws before session.start', async ($, on) => {
  const w = machine(on, row('fix the expiry check'))
  w.files['/cfg/claudzilla.json'] = JSON.stringify({ folio: { hideLastAsk: true } })
  const ui = await $.ui.mount({ plugin: 'folio', surface: 'terminal', component: 'Welcome', requestId: 'site:welcome', props, viewport: { columns: 100, rows: 20 } })
  await new Promise(r => setTimeout(r, 50))
  expect(await ui.find({ type: 'Text', text: /last here/ })).toBeUndefined()
  expect(w.reads).not.toContain('/cfg/history.jsonl')
})
