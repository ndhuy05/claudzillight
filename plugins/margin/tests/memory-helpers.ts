import type { TestBody } from 'claude-code/testing'

import { resetMemory } from '../hooks/tab-memory'
import { clock, disk, failList, props, ran, runOver, setup, store, tree } from './explorer-helpers'

type Body = Parameters<TestBody>

export const FOLDER = '/home/me/projects/-repo/memory'

const focusedPane = { ...props, isFocused: true }

// setup's env.get answers /home/me for every name, so the config folder is /home/me.
// A Memory tab on repo `/repo` whose folder holds `files` (name without .md to text and mtime).
export const memoryPane = async ($: Body[0], on: Body[1], files: Record<string, { text: string; mtimeMs: number }>, pane: typeof props = focusedPane, opts: { now?: number; noFolder?: boolean } = {}) => {
  resetMemory()
  await setup($, on)
  if (opts.now !== undefined) await clock.set(opts.now)
  runOver.fn = a => (a.includes('--git-common-dir') ? ran(0, '/repo/.git\n') : a.includes('info/exclude') ? ran(0, '.git/info/exclude\n') : a.includes('check-ignore') ? ran(1) : undefined)
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('ui.panes', () => ({ value: [{ id: 'margin', isPlaced: true }] }) as any)
  on('store.keys', () => ({ value: [] }))
  on('command.register', (_, e) => ({ value: { command: e.name } }))
  on('tool.register', (_, e) => ({ value: { tool: `mcp__margin__${e.name}` } }) as any)
  on('settings.read', () => ({ value: {} }) as any)
  store.set('tab', 'Memory')
  // The fake fs.list answers [] for an unknown path; a missing folder is a failing list.
  failList.on = !!opts.noFolder
  if (!opts.noFolder) tree.set(FOLDER, Object.keys(files).map(name => ({ name: `${name}.md`, kind: 'file' })))
  for (const [name, file] of Object.entries(files)) disk.set(`${FOLDER}/${name}.md`, file)
  const ui = await $.ui.mount({ plugin: 'margin', surface: 'terminal', component: 'Pane', props: pane, requestId: 'margin' })
  await $.session.start({ source: 'startup', cwd: '/repo', surface: null, isInteractive: false } as any)
  return ui
}

// A memory file: front matter then body.
export const mem = (name: string, description: string, type: string | undefined, body: string, mtimeMs: number) => ({
  text: `---\nname: ${name}\ndescription: ${description}\n${type ? `type: ${type}\n` : ''}---\n${body}\n`,
  mtimeMs,
})
