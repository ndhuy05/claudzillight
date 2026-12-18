import { expect, mock, test } from 'claude-code/testing'
import type { TestBody } from 'claude-code/testing'
import type { AgentStatus, Register } from 'claude-code'
import type { Spawn, Step } from '../types'
import { fileKey } from '../hooks/git-data'
import { DIMMED, clock, hoverOf, readersOf, rowHovers } from '../hooks/kit'
import { duration } from '../hooks/footer'

import { BAR_ROWS, EMPTY_USED, ICON, dayLabel, gitWeb, gone, hang, inView, keepNewest, keepPin, lastRowIds, litPrompt, nearestCommandId, nearestId, needles, ordered, parseSummary, parseTopics, pinHolds, readStamps, recordUse, resetScrollState, resetUsed, stampPattern, useOf, bashPaths, wrapLines, zoneWindow } from '../hooks/register'
import { modelName } from '../hooks/tab-overview'

// A process.run result with `stdout`.
const ran = (stdout: string) => ({ value: { exitCode: 0, stdout, stderr: '', isStdoutTruncated: false, isStderrTruncated: false } })
// Text a row Client draws: its pieces are props, so the tree's Texts never hold them. Each side joined alone.
const rowText = async (ui: { drawn: () => Promise<unknown> }, text: RegExp) => {
  const sides: string[] = []
  const walk = (n: any) => {
    if (!n || typeof n !== 'object') return
    if (Array.isArray(n)) return n.forEach(walk)
    const p = n.props?.props
    if (Array.isArray(p?.left)) sides.push(p.left.map((x: any) => x.text).join(''), p.right.map((x: any) => x.text).join(''))
    walk([n.children, n.props?.children])
  }
  walk(await ui.drawn())
  return sides.find(t => text.test(t))
}
// The Texts under the drawn node keyed `key` that hold their own string, each with its color, in draw order.
const textsUnder = async (ui: { drawn: () => Promise<unknown> }, key: string) => {
  const found: { text: string; color?: string }[] = []
  const walk = (n: any, inside: boolean) => {
    if (!n || typeof n !== 'object') return
    if (Array.isArray(n)) return n.forEach(x => walk(x, inside))
    const here = inside || n.props?.key === key
    const kids = [n.children, n.props?.children].flat().filter(x => x !== undefined && x !== null)
    if (here && n.type === 'Text' && kids.length && kids.every(x => typeof x === 'string')) found.push({ text: kids.join(''), color: n.props?.color })
    walk(kids, here)
  }
  walk(await ui.drawn(), false)
  return found
}
// The footer Client's state Text (glyph at its first frame and word) and its colour.
const footerTexts = async (ui: { resize: (s: any) => Promise<void>; find: (q: any) => Promise<any>; findAll: (q: any) => Promise<any[]> }, columns = 44) => {
  if (!(await ui.find({ key: 'footer-row' }))) return []
  await ui.resize({ columns, rows: 1, in: 'footer-row' })
  return ui.findAll({ type: 'Text', in: 'footer-row' })
}
const stateText = async (ui: any) => (await footerTexts(ui))[0]?.text as string | undefined
const stateColor = async (ui: any) => (await footerTexts(ui))[0]?.props.color as string | undefined
const countText = async (ui: any) => (await footerTexts(ui)).find(t => /steps$/.test(t.text) && t.children.length > 1)?.text as string | undefined
// The footer's middle group as drawn at `columns`: lead word, counter and end time, or undefined when it is left out.
const middle = async (ui: any, columns = 44) => {
  const leaves = (await footerTexts(ui, columns)).filter(t => t.children.every((c: unknown) => typeof c === 'string'))
  const texts = leaves.map(t => t.text as string)
  const from = texts.findIndex(t => /^(for|in|after) $/.test(t))
  return from < 0 ? undefined : { lead: texts[from].trim(), counter: texts[from + 1], clock: texts[from + 2] === ' at ' ? texts[from + 3] : undefined, clockColor: texts[from + 2] === ' at ' ? leaves[from + 3].props.color : undefined }
}
// Stands for grep pulling this chat's lines from the prompt history.
const isHistoryGrep = (argv: readonly string[]) => argv.at(-1)?.endsWith('history.jsonl') ?? false

const props = {
  title: 'Panel',
  isFocused: false,
  bodyColumns: 40,
  placement: 'dock' as const,
  scroll: { offset: 0, bodyRows: 20 },
  view: {},
}

for (const surface of ['terminal', 'desktop'] as const) {
  test(`${surface}: History, Git and Overview tabs show, Overview first`, async ($, on) => {
    on('clock.now', () => ({ value: 0 }))
    on('env.get', () => ({ value: '/home/me' }))
    on('session.id', () => ({ value: 'chat-1' }))
    on('fs.read', () => ({ value: '' }))
    const ui = await $.ui.mount({ plugin: 'margin', surface, component: 'Pane', props, requestId: 'margin' })
    expect(await ui.find({ key: 'Activity' })).toBeUndefined()
    expect(await ui.find({ key: 'Git' })).toBeDefined()
    expect(await ui.find({ key: 'History' })).toBeDefined()
    expect(await ui.find({ type: 'Text', text: 'Nothing here yet' })).toBeDefined()
  })
}

// Stands for git in the session's folder: each subcommand the test holds answers its text.
// A log answer written as "full short subject" lines, turned into the log's real format: \x1f fields, author HT0710.
const asLog = (text: string) =>
  text.split('\n').map(line => (!line || line.includes('\x1f') ? line : [...line.split(' ').slice(0, 2), 'HT0710', '1790000000', '', line.split(' ').slice(2).join(' ')].join('\x1f'))).join('\n')
// A status answer written as porcelain lines, in -z form: NUL-ended records, a rename as "XY new\0old".
const asStatusZ = (text: string) =>
  text.includes('\0') ? text : text.split('\n').filter(Boolean).map(line => (line.includes(' -> ') ? `${line.slice(0, 3)}${line.slice(3).split(' -> ').reverse().join('\0')}` : line)).join('\0') + '\0'
const git = (repo: Record<string, string>) => (argv: readonly string[]) => {
  if (argv[0] !== 'git') return undefined
  const [command, answer = ''] = Object.entries(repo).find(([command]) => argv.includes(command)) ?? []
  // Only the COMMITS read takes the \x1f format; a rebase's own log reads its tab format as written.
  if (command === 'status' && argv.includes('-z')) return asStatusZ(answer)
  return command === 'log' && argv.some(arg => arg.includes('%x1f')) ? asLog(answer) : answer
}
// An empty History.
// `now` null: the test's own mock clock answers.
const noHistory = (on: Parameters<TestBody>[1], now: (() => number) | null = () => 0) => {
  if (now) on('clock.now', () => ({ value: now() }))
  on('env.get', () => ({ value: '/home/me' }))
  on('session.id', () => ({ value: 'chat-1' }))
  on('fs.read', () => ({ value: '' }))
}

test('Git tab shows the branch, changed files and last commits', async ($, on) => {
  noHistory(on)
  const repo = {
    status: '## main...origin/main [ahead 1, behind 2]\n M hooks/register.tsx\nA  new.ts\n?? notes.md\n',
    log: 'abc1234ffff abc1234 feat: add thing\nghi9012ffff ghi9012 chore(ci): tidy\njkl3456ffff jkl3456 wip: try\ndef5678ffff def5678 fix(core): old bug\n',
    diff: '80\t4\thooks/register.tsx\0' + '6\t2\tnew.ts\0',
    // Answers only the list that leaves out commits a remote has.
    '--remotes': 'abc1234ffff\nghi9012ffff\njkl3456ffff\n',
    '--count': '142\n',
  }
  on('process.run', (_, e) => ran(git(repo)(e.argv) ?? ''))

  const ui = await $.ui.mount({ plugin: 'margin', surface: 'terminal', component: 'Pane', props, requestId: 'margin' })
  await ui.press({ key: 'Git' })

  // The name alone; diverged from its upstream, one mark: the counts are in the branch card.
  expect(await ui.find({ type: 'Text', text: 'main', in: 'row:branch' })).toBeDefined()
  expect(await ui.find({ type: 'Text', text: ' ↕', in: 'row:branch' })).toBeDefined()
  // A rule under the branch, as wide as the body: margins and all, to the rail.
  expect(await ui.find({ type: 'Text', text: new RegExp(`^─{${props.bodyColumns}}$`) })).toBeDefined()
  // The file count faint, then the lines added and removed, summed.
  expect((await ui.find({ type: 'Text', text: '3 files' }))?.props.color).toBe('#808080')
  expect(await ui.find({ type: 'Text', text: '+86' })).toBeDefined()
  expect(await ui.find({ type: 'Text', text: '−6' })).toBeDefined()
  expect(await rowText(ui, /hooks\/register\.tsx/)).toBeDefined()
  expect(await rowText(ui, /notes\.md/)).toBeDefined()
  expect(await ui.find({ type: 'Text', text: 'abc1234' })).toBeDefined()
  // Unpushed is ahead, gold as everywhere; the total faint.
  expect((await ui.find({ type: 'Text', text: '↑3' }))?.props.color).toBe('#d4b860')
  expect((await ui.find({ type: 'Text', text: /^ {2}142 total$/ }))?.props.color).toBe('#808080')
  // Local bright, pushed dim.
  expect((await ui.find({ type: 'Text', text: /^add thing$/, in: 'row:c:abc1234ffff' }))?.props.color).toBeUndefined()
  expect((await ui.find({ type: 'Text', text: /^old bug$/, in: 'row:c:def5678ffff' }))?.props.color).toBe('#808080')
  // Each type its own color, pushed at 60%; a type outside the git rules stays gray.
  expect((await ui.find({ type: 'Text', text: /^feat$/, in: 'row:c:abc1234ffff' }))?.props.color).toBe('#98c379')
  expect((await ui.find({ type: 'Text', text: /^chore$/, in: 'row:c:ghi9012ffff' }))?.props.color).toBe('#9d7cd8')
  expect((await ui.find({ type: 'Text', text: /^wip$/, in: 'row:c:jkl3456ffff' }))?.props.color).toBe('#808080')
  expect((await ui.find({ type: 'Text', text: /^fix$/, in: 'row:c:def5678ffff' }))?.props.color).toBe('#864146')
  // A local scope a light gray under its subject; its parentheses stay faint.
  expect((await ui.find({ type: 'Text', text: /^ci$/, in: 'row:c:ghi9012ffff' }))?.props.color).toBe('#808286')
  expect((await ui.find({ type: 'Text', text: /^\($/, in: 'row:c:ghi9012ffff' }))?.props.color).toBe('#808080')
  expect((await ui.find({ type: 'Text', text: /^\): $/, in: 'row:c:ghi9012ffff' }))?.props.color).toBe('#808080')
  expect((await ui.find({ type: 'Text', text: /^core$/, in: 'row:c:def5678ffff' }))?.props.color).toBe('#808080')
})

test('a remote on a known host gives its commit and branch pages; any other host none', () => {
  expect(gitWeb('git@github.com:o/r.git')?.commit('abc')).toBe('https://github.com/o/r/commit/abc')
  expect(gitWeb('https://github.com/o/r.git\n')?.branch('release/1.5')).toBe('https://github.com/o/r/tree/release/1.5')
  expect(gitWeb('ssh://git@gitlab.com:22/g/sub/r.git')?.commit('abc')).toBe('https://gitlab.com/g/sub/r/-/commit/abc')
  expect(gitWeb('https://user@gitlab.com/g/r')?.branch('main')).toBe('https://gitlab.com/g/r/-/tree/main')
  expect(gitWeb('https://codeberg.org/o/r.git')?.branch('a#b')).toBe('https://codeberg.org/o/r/src/branch/a%23b')
  expect(gitWeb('git@git.sr.ht:~u/r')?.commit('abc')).toBe('https://git.sr.ht/~u/r/commit/abc')
  expect(gitWeb('git@GitHub.com:123/r')?.commit('abc')).toBe('https://github.com/123/r/commit/abc')
  expect(gitWeb('https://github.com/o/r/')?.commit('abc')).toBe('https://github.com/o/r/commit/abc')
  expect(gitWeb('https://github.com:443/o/r.git/')?.commit('abc')).toBe('https://github.com/o/r/commit/abc')
  // A token in the remote never reaches the link.
  expect(gitWeb('https://me:tok@github.com/o/r.git')?.commit('abc')).toBe('https://github.com/o/r/commit/abc')
  expect(gitWeb('git@git.acme.com:o/r.git')).toBeUndefined()
  expect(gitWeb('file:///srv/r.git')).toBeUndefined()
  expect(gitWeb('/srv/r.git')).toBeUndefined()
  expect(gitWeb('')).toBeUndefined()
})

test('a commit subject with no Conventional Commits type shows whole', async ($, on) => {
  noHistory(on)
  on('process.run', (_, e) => ran(git({ status: '## main\n', log: 'abc1234ffff abc1234 Merge branch x\n', '--remotes': 'abc1234ffff\n' })(e.argv) ?? ''))

  const ui = await $.ui.mount({ plugin: 'margin', surface: 'terminal', component: 'Pane', props, requestId: 'margin' })
  await ui.press({ key: 'Git' })

  expect((await ui.find({ type: 'Text', text: /^ Merge branch x$/ }))?.props.color).toBeUndefined()
})

test("a changed file shows git's two status letters: the index's dim, the worktree's bright", async ($, on) => {
  noHistory(on)
  on('process.run', (_, e) => ran(git({ status: '## main\n M a.ts\nA  b.ts\nAM c.ts\n?? d.ts\nUU e.ts\n' })(e.argv) ?? ''))

  const ui = await $.ui.mount({ plugin: 'margin', surface: 'terminal', component: 'Pane', props, requestId: 'margin' })
  await ui.press({ key: 'Git' })

  const inRow = async (path: string, text: RegExp) => (await ui.findAll({ type: 'Text', text, in: `row:${fileKey(path)}` })).map(t => t.props.color)
  expect(await inRow('a.ts', /^M$/)).toEqual(['#e5c07b'])
  expect((await inRow('a.ts', /a\.ts$/)).at(-1)).toBeUndefined()
  // Staged, then edited again: the index's letter at 60%, the worktree's bright.
  expect([...(await inRow('c.ts', /^A$/)), ...(await inRow('c.ts', /^M$/))]).toEqual(['#5b7549', '#e5c07b'])
  // Wholly staged: its path faint too.
  expect(await inRow('b.ts', /^A$/)).toEqual(['#5b7549'])
  expect((await inRow('b.ts', /b\.ts$/)).at(-1)).toBe('#808080')
  // Untracked and conflicted: both letters bright in one colour.
  expect(await inRow('d.ts', /^\?$/)).toEqual(['#56b6c2', '#56b6c2'])
  expect(await inRow('e.ts', /^U$/)).toEqual(['#e06c75', '#e06c75'])
})

test('Git tab redraws after a tool call changes the repo', async ($, on) => {
  noHistory(on)
  const repo = { status: '## main\n M a.ts\n', log: 'abc1234ffff abc1234 first\n' }
  on('process.run', (_, e) => ran(git(repo)(e.argv) ?? ''))
  on('tool.call', () => ({ result: { stdout: '', stderr: '' } }) as any)

  const ui = await $.ui.mount({ plugin: 'margin', surface: 'terminal', component: 'Pane', props, requestId: 'margin' })
  await ui.press({ key: 'Git' })
  Object.assign(repo, { status: '## main...origin/main [ahead 1]\n', log: 'fed4321ffff fed4321 second\nabc1234ffff abc1234 first\n' })
  await $.tool.call({ tool: 'Bash', command: 'git commit -am second' })

  expect(await ui.find({ type: 'Text', text: 'main', in: 'row:branch' })).toBeDefined()
  expect(await ui.find({ type: 'Text', text: 'fed4321' })).toBeDefined()
})

// A git status held until released; `held` collects the releases.
const holdingStatus = (repo: Record<string, string>, held: Array<() => void>, on: Parameters<TestBody>[1], when: () => boolean) =>
  on('process.run', (_, e) => {
    const answer = ran(git(repo)(e.argv) ?? '')
    return when() && e.argv[0] === 'git' && e.argv.includes('status') ? new Promise(done => held.push(() => done(answer))) : answer
  })
const timeout = () => new Promise((_, no) => setTimeout(() => no(new Error('draw waited on git')), 500))

test('Git tab draws the last read while the next git status is still running', async ($, on) => {
  noHistory(on)
  const repo = { status: '## main\n M x.ts\n', log: 'abc1234ffff abc1234 first\n' }
  const held: Array<() => void> = []
  let hold = false
  holdingStatus(repo, held, on, () => hold)
  on('tool.call', () => ({ result: { stdout: '', stderr: '' } }) as any)

  const ui = await $.ui.mount({ plugin: 'margin', surface: 'terminal', component: 'Pane', props, requestId: 'margin' })
  await ui.press({ key: 'Git' })
  expect(await rowText(ui, /x\.ts/)).toBeDefined()

  hold = true
  Object.assign(repo, { status: '## main\n M y.ts\n' })
  await $.tool.call({ tool: 'Bash', command: 'touch y.ts' })
  await Promise.race([ui.redraw(), timeout()])
  expect(await rowText(ui, /x\.ts/)).toBeDefined()
  expect(await rowText(ui, /y\.ts/)).toBeUndefined()

  held.splice(0).forEach(release => release())
  hold = false
  await new Promise(done => setTimeout(done, 0))
  await ui.redraw()
  expect(await rowText(ui, /y\.ts/)).toBeDefined()
  expect(await rowText(ui, /x\.ts/)).toBeUndefined()
})

test('after a cd out of the repo, the last read drawn is the failed one, not the old repo', async ($, on) => {
  noHistory(on)
  const repo = { status: '## main\n M x.ts\n', log: 'abc1234ffff abc1234 first\n' }
  const held: Array<() => void> = []
  let outside = false
  let hold = false
  const fatal = { value: { exitCode: 128, stdout: '', stderr: 'fatal: not a git repository', isStdoutTruncated: false, isStderrTruncated: false } }
  on('process.run', (_, e) => {
    const answer = e.argv[0] !== 'git' ? ran('') : outside ? fatal : ran(git(repo)(e.argv) ?? '')
    return hold && e.argv[0] === 'git' && e.argv.includes('status') ? new Promise(done => held.push(() => done(answer))) : answer
  })
  on('tool.call', () => ({ result: { stdout: '', stderr: '' } }) as any)

  const ui = await $.ui.mount({ plugin: 'margin', surface: 'terminal', component: 'Pane', props, requestId: 'margin' })
  await ui.press({ key: 'Git' })
  expect(await rowText(ui, /x\.ts/)).toBeDefined()

  outside = true
  await $.tool.call({ tool: 'Bash', command: 'cd /tmp' })
  await new Promise(done => setTimeout(done, 0))
  await ui.redraw()
  await new Promise(done => setTimeout(done, 0))
  await ui.redraw()
  expect(await ui.find({ type: 'Text', text: 'Not a git repository' })).toBeDefined()

  hold = true
  await $.tool.call({ tool: 'Bash', command: 'ls' })
  await Promise.race([ui.redraw(), timeout()])
  expect(await rowText(ui, /x\.ts/)).toBeUndefined()
  expect(await ui.find({ type: 'Text', text: 'Not a git repository' })).toBeDefined()
  held.splice(0).forEach(release => release())
})

test('picking the Git tab again waits for fresh git, not the last read', async ($, on) => {
  noHistory(on)
  const repo = { status: '## main\n M x.ts\n', log: 'abc1234ffff abc1234 first\n' }
  const held: Array<() => void> = []
  let hold = false
  holdingStatus(repo, held, on, () => hold)

  const ui = await $.ui.mount({ plugin: 'margin', surface: 'terminal', component: 'Pane', props, requestId: 'margin' })
  await ui.press({ key: 'Git' })
  await ui.press({ key: 'History' })
  hold = true
  Object.assign(repo, { status: '## main\n M y.ts\n' })
  const picked = ui.press({ key: 'Git' })
  const state = await Promise.race([picked.then(() => 'drawn'), new Promise(done => setTimeout(() => done('waiting'), 200))])
  expect(state).toBe('waiting')
  expect(await rowText(ui, /x\.ts/)).toBeUndefined()

  held.splice(0).forEach(release => release())
  hold = false
  await picked
  expect(await rowText(ui, /y\.ts/)).toBeDefined()
})

test('the narrowest pane keeps the Git headers on one row, dropping their counts from the right', async ($, on) => {
  noHistory(on)
  const repo = {
    status: '## main\n M a.ts\nA  b.ts\n?? c.md\n',
    log: 'abc1234ffff abc1234 feat: add thing\n',
    diff: '80\t4\ta.ts\0' + '64\t2\tb.ts\0',
    '--remotes': 'abc1234ffff\nghi9012ffff\njkl3456ffff\n',
    '--count': '142\n',
  }
  on('process.run', (_, e) => ran(git(repo)(e.argv) ?? ''))
  const ui = await $.ui.mount({ plugin: 'margin', surface: 'terminal', component: 'Pane', props: { ...props, bodyColumns: 21 }, requestId: 'margin' })
  await ui.press({ key: 'Git' })

  // 19 columns: "CHANGES 3 files" fits, the line counts after it do not; "COMMITS ↑3" fits, the total does not.
  expect(await ui.find({ type: 'Text', text: '3 files' })).toBeDefined()
  expect(await ui.find({ type: 'Text', text: /\+144/ })).toBeUndefined()
  expect(await ui.find({ type: 'Text', text: '↑3' })).toBeDefined()
  expect(await ui.find({ type: 'Text', text: /total/ })).toBeUndefined()
})

test('dragging the divider gives CHANGES more rows', async ($, on) => {
  noHistory(on)
  const files = Array.from({ length: 10 }, (_, i) => ` M file${i}.ts`).join('\n')
  const repo = { status: `## main\n${files}\n`, log: 'abc1234ffff abc1234 first\n' }
  on('process.run', (_, e) => ran(git(repo)(e.argv) ?? ''))

  const ui = await $.ui.mount({ plugin: 'margin', surface: 'terminal', component: 'Pane', props, requestId: 'margin' })
  await ui.press({ key: 'Git' })
  // 20 body rows less 7 fixed: CHANGES takes up to half of 13, 7 rows: 6 files and the ↓ cue.
  expect(await rowText(ui, /file5\.ts/)).toBeDefined()
  expect(await rowText(ui, /file6\.ts/)).toBeUndefined()

  await ui.pointer({ type: 'down', x: 0, y: 0, button: 'left', in: 'divider' })
  await ui.pointer({ type: 'move', x: 0, y: 2, button: 'left', in: 'divider' })
  await ui.pointer({ type: 'up', x: 0, y: 2, button: 'left', in: 'divider' })

  expect(await rowText(ui, /file7\.ts/)).toBeDefined()
  expect(await rowText(ui, /file8\.ts/)).toBeUndefined()
})

test('a one-row CHANGES zone scrolls with no cues', async ($, on) => {
  noHistory(on)
  const files = Array.from({ length: 10 }, (_, i) => ` M file${i}.ts`).join('\n')
  on('process.run', (_, e) => ran(git({ status: `## main\n${files}\n`, log: 'abc1234ffff abc1234 first\n' })(e.argv) ?? ''))
  const scroll = { offset: 0, bodyRows: 9 }
  const ui = await $.ui.mount({ plugin: 'margin', surface: 'terminal', component: 'Pane', props: { ...props, scroll }, requestId: 'margin' })
  await ui.press({ key: 'Git' })
  // 9 body rows less 7 fixed: COMMITS keeps 1, CHANGES the 1 left, on row 5.
  await $.ui.scroll({ component: 'Pane', requestId: 'margin', offset: 0, by: 100, bodyRows: 9, contentRows: 9 - 2, origin: { kind: 'person' }, pointer: { column: 0, row: 6 - 1 } })
  await ui.drawn()
  expect(await rowText(ui, /file9\.ts/)).toBeDefined()
  expect(await ui.find({ type: 'Button', key: 'changes:up' })).toBeUndefined()
})

test('the divider shows how far it is dragged, and resizes once let go', async ($, on) => {
  noHistory(on)
  const files = Array.from({ length: 10 }, (_, i) => ` M file${i}.ts`).join('\n')
  const repo = { status: `## main\n${files}\n`, log: 'abc1234ffff abc1234 first\n' }
  on('process.run', (_, e) => ran(git(repo)(e.argv) ?? ''))

  const ui = await $.ui.mount({ plugin: 'margin', surface: 'terminal', component: 'Pane', props, requestId: 'margin' })
  await ui.press({ key: 'Git' })
  await ui.pointer({ type: 'down', x: 0, y: 0, button: 'left', in: 'divider' })
  await ui.pointer({ type: 'move', x: 0, y: 2, button: 'left', in: 'divider' })
  expect(await ui.find({ type: 'Text', text: '↓2', in: 'divider' })).toBeDefined()
  expect(await rowText(ui, /file7\.ts/)).toBeUndefined()

  await ui.pointer({ type: 'up', x: 0, y: 2, button: 'left', in: 'divider' })
  expect(await rowText(ui, /file7\.ts/)).toBeDefined()
  expect(await ui.find({ type: 'Text', text: '↓2', in: 'divider' })).toBeUndefined()
})

test('a release the divider missed ends the drag at the next move', async ($, on) => {
  noHistory(on)
  const files = Array.from({ length: 10 }, (_, i) => ` M file${i}.ts`).join('\n')
  const repo = { status: `## main\n${files}\n`, log: 'abc1234ffff abc1234 first\n' }
  on('process.run', (_, e) => ran(git(repo)(e.argv) ?? ''))

  const ui = await $.ui.mount({ plugin: 'margin', surface: 'terminal', component: 'Pane', props, requestId: 'margin' })
  await ui.press({ key: 'Git' })
  await ui.pointer({ type: 'down', x: 0, y: 0, button: 'left', in: 'divider' })
  await ui.pointer({ type: 'move', x: 0, y: 2, button: 'left', in: 'divider' })
  // No up came: the next move holds no button.
  await ui.pointer({ type: 'move', x: 0, y: 2, in: 'divider' })

  expect(await rowText(ui, /file7\.ts/)).toBeDefined()
  expect(await ui.find({ type: 'Text', text: '↓2', in: 'divider' })).toBeUndefined()
})

test('the divider lights its grip while the pointer is over it', async ($, on) => {
  noHistory(on)
  on('process.run', (_, e) => ran(git({ status: '## main\n M file0.ts\n', log: 'abc1234ffff abc1234 first\n' })(e.argv) ?? ''))
  const ui = await $.ui.mount({ plugin: 'margin', surface: 'terminal', component: 'Pane', props, requestId: 'margin' })
  await ui.press({ key: 'Git' })
  const grip = async () => (await ui.find({ type: 'Text', text: '⇕', in: 'divider' }))?.props

  expect((await grip())?.inverse).toBeUndefined()
  // The guide's colors: the rule's at rest, its lit grip's under the pointer.
  expect((await grip())?.color).toBe('promptBorder')
  await ui.pointer({ type: 'enter', x: 0, y: 0, in: 'divider' })
  expect((await grip())?.inverse).toBe(true)
  expect((await grip())?.color).toBe('claude')
  await ui.pointer({ type: 'leave', x: 0, y: 0, in: 'divider' })
  expect(await grip()).toBeDefined()
  expect((await grip())?.inverse).toBeUndefined()

  // Lit through a drag; let go off the rule, a drag sends no leave, so the up ends it.
  await ui.resize({ columns: 36, rows: 1, in: 'divider' })
  await ui.pointer({ type: 'down', x: 0, y: 0, button: 'left', in: 'divider' })
  expect((await grip())?.inverse).toBe(true)
  await ui.pointer({ type: 'up', x: 0, y: 1, button: 'left', in: 'divider' })
  expect((await grip())?.inverse).toBeUndefined()
  await ui.pointer({ type: 'down', x: 0, y: 0, button: 'left', in: 'divider' })
  await ui.pointer({ type: 'up', x: 0, y: 0, button: 'left', in: 'divider' })
  expect((await grip())?.inverse).toBe(true)
})

test('the wheel scrolls CHANGES and COMMITS each on its own, up to their ends; ↑ brings each back up', async ($, on) => {
  noHistory(on)
  const files = Array.from({ length: 10 }, (_, i) => ` M file${i}.ts`).join('\n')
  const log = Array.from({ length: 30 }, (_, i) => `c${i}ffff c${i} commit ${i}`).join('\n')
  on('process.run', (_, e) => ran(git({ status: `## main\n${files}\n`, log: `${log}\n` })(e.argv) ?? ''))
  const ui = await $.ui.mount({ plugin: 'margin', surface: 'terminal', component: 'Pane', props, requestId: 'margin' })
  await ui.press({ key: 'Git' })
  // 7 rows of CHANGES end on row 11, 6 of COMMITS start on row 14; once scrolled, the ↑ cue
  // takes a zone's first row.
  const wheel = (by: number, row: number) =>
    $.ui.scroll({ component: 'Pane', requestId: 'margin', offset: 0, by, bodyRows: 20, contentRows: 20, origin: { kind: 'person' }, pointer: { column: 0, row: row + BAR_ROWS } })

  expect(await ui.find({ type: 'Button', key: 'changes:up' })).toBeUndefined()
  await wheel(5, 6)
  expect(await rowText(ui, /file3\.ts/)).toBeUndefined()
  expect(await rowText(ui, /file4\.ts/)).toBeDefined()
  expect(await rowText(ui, /file9\.ts/)).toBeDefined()
  expect(await rowText(ui, /commit 0$/)).toBeDefined()
  expect(await ui.find({ type: 'Button', key: 'changes:up' })).toBeDefined()
  expect(await ui.find({ type: 'Button', key: 'commits:up' })).toBeUndefined()

  await wheel(100, 14)
  expect(await rowText(ui, /commit 24$/)).toBeUndefined()
  expect(await rowText(ui, /commit 25$/)).toBeDefined()
  expect(await rowText(ui, /commit 29$/)).toBeDefined()
  expect(await rowText(ui, /file4\.ts/)).toBeDefined()
  expect(await ui.find({ type: 'Button', key: 'commits:up' })).toBeDefined()

  await ui.press({ key: 'commits:up' })
  expect(await rowText(ui, /commit 0$/)).toBeDefined()
  expect(await ui.find({ type: 'Button', key: 'commits:up' })).toBeUndefined()
  expect(await rowText(ui, /file4\.ts/)).toBeDefined()
  await ui.press({ key: 'changes:up' })
  expect(await rowText(ui, /file0\.ts/)).toBeDefined()
  expect(await ui.find({ type: 'Button', key: 'changes:up' })).toBeUndefined()
})

// The Git modal's cues on a list zone: ── ↑ N more ── once scrolled, ↓ N more while rows remain below.
const cueText = async (ui: { find: (q: any) => Promise<any> }, zone: string) => ({
  up: !!(await ui.find({ type: 'Button', key: `${zone}:up` })),
  down: !!(await ui.find({ type: 'Button', key: `${zone}:down` })),
})
const wheelAt = ($: Parameters<TestBody>[0], by: number, row: number) =>
  $.ui.scroll({ component: 'Pane', requestId: 'margin', offset: 0, by, bodyRows: 20, contentRows: 20, origin: { kind: 'person' }, pointer: { column: 0, row: row + BAR_ROWS } })

test('CHANGES shows the modal cues: ↑ N more once scrolled, ↓ N more turns the page', async ($, on) => {
  noHistory(on)
  const files = Array.from({ length: 30 }, (_, i) => ` M file${i}.ts`).join('\n')
  on('process.run', (_, e) => ran(git({ status: `## main\n${files}\n`, log: 'abc1234ffff abc1234 first\n' })(e.argv) ?? ''))
  const ui = await $.ui.mount({ plugin: 'margin', surface: 'terminal', component: 'Pane', props, requestId: 'margin' })
  await ui.press({ key: 'Git' })
  // 7 rows of CHANGES from row 4: 6 files and ↓ at the top.
  expect(await cueText(ui, 'changes')).toEqual({ up: false, down: true })
  expect(await ui.find({ type: 'Text', text: ' 24 more' })).toBeDefined()
  await wheelAt($, 5, 4)
  // ↑, 5 files, ↓.
  expect(await cueText(ui, 'changes')).toEqual({ up: true, down: true })
  expect(await ui.find({ type: 'Text', text: ' 5 more ' })).toBeDefined()
  expect(await ui.find({ type: 'Text', text: ' 20 more' })).toBeDefined()
  expect(await rowText(ui, /file9\.ts/)).toBeDefined()
  expect(await rowText(ui, /file10\.ts/)).toBeUndefined()
  expect(texts(await ui.find({ type: 'Button', key: 'changes:up' }))[0]?.props).toMatchObject({ bold: true, color: 'promptBorder' })
  await ui.press({ key: 'changes:down' })
  expect(await rowText(ui, /file9\.ts/)).toBeUndefined()
  expect(await rowText(ui, /file10\.ts/)).toBeDefined()
  expect(await ui.find({ type: 'Text', text: ' 10 more ' })).toBeDefined()
  await wheelAt($, 100, 4)
  expect(await cueText(ui, 'changes')).toEqual({ up: true, down: false })
  expect(await rowText(ui, /file29\.ts/)).toBeDefined()
  await ui.press({ key: 'changes:up' })
  expect(await rowText(ui, /file0\.ts/)).toBeDefined()
  expect(await cueText(ui, 'changes')).toEqual({ up: false, down: true })
})

test('COMMITS shows the modal cues; ↓ more counts nothing, as COMMITS reads in pages', async ($, on) => {
  noHistory(on)
  const log = Array.from({ length: 60 }, (_, i) => `c${i}ffff c${i} commit ${i}`).join('\n')
  on('process.run', (_, e) => ran(git({ status: '## main\n', '--count': '60\n', log: `${log}\n` })(e.argv) ?? ''))
  const ui = await $.ui.mount({ plugin: 'margin', surface: 'terminal', component: 'Pane', props, requestId: 'margin' })
  await ui.press({ key: 'Git' })
  // A clean repo: 15 rows of COMMITS, 14 commits and ↓ at the top.
  expect(await cueText(ui, 'commits')).toEqual({ up: false, down: true })
  expect(await ui.find({ type: 'Text', text: ' more' })).toBeDefined()
  expect(await rowText(ui, /commit 13$/)).toBeDefined()
  expect(await rowText(ui, /commit 14$/)).toBeUndefined()
  await wheelAt($, 5, 8)
  expect(await cueText(ui, 'commits')).toEqual({ up: true, down: true })
  expect(await ui.find({ type: 'Text', text: ' 5 more ' })).toBeDefined()
  expect(await rowText(ui, /commit 17$/)).toBeDefined()
  expect(await rowText(ui, /commit 18$/)).toBeUndefined()
  await ui.press({ key: 'commits:down' })
  expect(await rowText(ui, /commit 17$/)).toBeUndefined()
  expect(await rowText(ui, /commit 18$/)).toBeDefined()
  await wheelAt($, 1000, 8)
  expect(await cueText(ui, 'commits')).toEqual({ up: true, down: false })
  expect(await rowText(ui, /commit 59$/)).toBeDefined()
  await ui.press({ key: 'commits:up' })
  expect(await rowText(ui, /commit 0$/)).toBeDefined()
  expect(await cueText(ui, 'commits')).toEqual({ up: false, down: true })
})

test('the wheel over the divider moves it: up gives CHANGES rows, down takes them, each side keeps 1', async ($, on) => {
  noHistory(on)
  const files = Array.from({ length: 10 }, (_, i) => ` M file${i}.ts`).join('\n')
  const log = Array.from({ length: 30 }, (_, i) => `c${i}ffff c${i} commit ${i}`).join('\n')
  on('process.run', (_, e) => ran(git({ status: `## main\n${files}\n`, log: `${log}\n` })(e.argv) ?? ''))
  const ui = await $.ui.mount({ plugin: 'margin', surface: 'terminal', component: 'Pane', props, requestId: 'margin' })
  await ui.press({ key: 'Git' })
  // 7 rows of CHANGES end on row 11: the divider is row 12, then 14 once moved.
  const wheel = (by: number, row: number) =>
    $.ui.scroll({ component: 'Pane', requestId: 'margin', offset: 0, by, bodyRows: 20, contentRows: 20, origin: { kind: 'person' }, pointer: { column: 0, row: row + BAR_ROWS } })

  await wheel(-2, 10)
  expect(await rowText(ui, /file7\.ts/)).toBeDefined()
  expect(await rowText(ui, /file8\.ts/)).toBeUndefined()
  expect(await ui.find({ type: 'Button', key: 'changes:up' })).toBeUndefined()
  expect(await ui.find({ type: 'Button', key: 'commits:up' })).toBeUndefined()

  await wheel(100, 12)
  expect(await rowText(ui, /file0\.ts/)).toBeDefined()
  expect(await rowText(ui, /file1\.ts/)).toBeUndefined()
})

test('notches close together keep moving the divider once it leaves the pointer; after a pause the list scrolls', async ($, on) => {
  let now = 0
  noHistory(on, () => now)
  const files = Array.from({ length: 10 }, (_, i) => ` M file${i}.ts`).join('\n')
  on('process.run', (_, e) => ran(git({ status: `## main\n${files}\n`, log: 'c0ffff c0 commit 0\n' })(e.argv) ?? ''))
  const ui = await $.ui.mount({ plugin: 'margin', surface: 'terminal', component: 'Pane', props, requestId: 'margin' })
  await ui.press({ key: 'Git' })
  // The divider starts on row 12; the pointer stays there as it moves down.
  const wheel = (by: number) =>
    $.ui.scroll({ component: 'Pane', requestId: 'margin', offset: 0, by, bodyRows: 20, contentRows: 20, origin: { kind: 'person' }, pointer: { column: 0, row: 13 - 1 } })

  await wheel(-1)
  now = 300
  await wheel(-1)
  expect(await rowText(ui, /file7\.ts/)).toBeDefined()
  expect(await rowText(ui, /file8\.ts/)).toBeUndefined()
  expect(await ui.find({ type: 'Button', key: 'changes:up' })).toBeUndefined()

  now = 2000
  await wheel(1)
  expect(await ui.find({ type: 'Button', key: 'changes:up' })).toBeDefined()
  expect(await rowText(ui, /file9\.ts/)).toBeUndefined()
})

test('COMMITS reads a page at a time as the wheel goes past it, down to the first commit', async ($, on) => {
  noHistory(on)
  const all = Array.from({ length: 250 }, (_, i) => `c${i}ffff c${i} commit ${i}\n`)
  const skips: number[] = []
  on('process.run', (_, e) => {
    if (!e.argv.includes('log')) return ran(git({ status: '## main\n', '--count': '250\n' })(e.argv) ?? '')
    // The commit cards' shortstat read: no counts.
    if (e.argv.includes('--shortstat')) return ran('')
    const skip = Number(e.argv.find(arg => arg.startsWith('--skip='))?.slice(7))
    skips.push(skip)
    return ran(asLog(all.slice(skip, skip + Number(e.argv.find(arg => /^-\d+$/.test(arg))!.slice(1))).join('')))
  })
  const ui = await $.ui.mount({ plugin: 'margin', surface: 'terminal', component: 'Pane', props, requestId: 'margin' })
  await ui.press({ key: 'Git' })
  // A clean repo: 15 rows of COMMITS, 13 between the cues once scrolled.
  const wheel = (by: number) =>
    $.ui.scroll({ component: 'Pane', requestId: 'margin', offset: 0, by, bodyRows: 20, contentRows: 20, origin: { kind: 'person' }, pointer: { column: 0, row: 11 } })

  await wheel(150)
  expect(await rowText(ui, /commit 149$/)).toBeUndefined()
  expect(await rowText(ui, /commit 162$/)).toBeDefined()
  expect(await rowText(ui, /commit 163$/)).toBeUndefined()
  await wheel(1)
  await wheel(1000)
  expect(await rowText(ui, /commit 234$/)).toBeUndefined()
  expect(await rowText(ui, /commit 249$/)).toBeDefined()
  expect(skips).toEqual([0, 100, 200])
})

test('with no commit count, COMMITS still scrolls page by page to the first commit', async ($, on) => {
  noHistory(on)
  const all = Array.from({ length: 250 }, (_, i) => `c${i}ffff c${i} commit ${i}\n`)
  on('process.run', (_, e) => {
    if (!e.argv.includes('log')) return ran(git({ status: '## main\n' })(e.argv) ?? '')
    // The commit cards' shortstat read: no counts.
    if (e.argv.includes('--shortstat')) return ran('')
    const skip = Number(e.argv.find(arg => arg.startsWith('--skip='))?.slice(7))
    return ran(asLog(all.slice(skip, skip + Number(e.argv.find(arg => /^-\d+$/.test(arg))!.slice(1))).join('')))
  })
  const ui = await $.ui.mount({ plugin: 'margin', surface: 'terminal', component: 'Pane', props, requestId: 'margin' })
  await ui.press({ key: 'Git' })
  const wheel = (by: number) =>
    $.ui.scroll({ component: 'Pane', requestId: 'margin', offset: 0, by, bodyRows: 20, contentRows: 20, origin: { kind: 'person' }, pointer: { column: 0, row: 11 } })

  // Each page's draw lands before the next tick: until then the wheel stops at the page drawn.
  for (const by of [150, 1000, 1000]) {
    await wheel(by)
    await ui.redraw()
  }
  expect(await rowText(ui, /commit 249$/)).toBeDefined()
})

test('a clean repo drops CHANGES and its divider: COMMITS takes their rows', async ($, on) => {
  noHistory(on)
  const log = Array.from({ length: 15 }, (_, i) => `c${i}ffff c${i} commit ${i}`).join('\n')
  on('process.run', (_, e) => ran(git({ status: '## main\n', log: `${log}\n` })(e.argv) ?? ''))

  const ui = await $.ui.mount({ plugin: 'margin', surface: 'terminal', component: 'Pane', props, requestId: 'margin' })
  await ui.press({ key: 'Git' })

  expect(await ui.find({ type: 'Text', text: 'CHANGES' })).toBeUndefined()
  expect(await ui.find({ key: 'divider' })).toBeUndefined()
  // 20 body rows less the branch, its rule and the COMMITS header: COMMITS fills the rest.
  expect(await rowText(ui, /commit 14$/)).toBeDefined()
})

test('the divider drags up to 1 row of CHANGES, and no further', async ($, on) => {
  noHistory(on)
  const files = Array.from({ length: 10 }, (_, i) => ` M file${i}.ts`).join('\n')
  on('process.run', (_, e) => ran(git({ status: `## main\n${files}\n`, log: 'abc1234ffff abc1234 first\n' })(e.argv) ?? ''))

  const ui = await $.ui.mount({ plugin: 'margin', surface: 'terminal', component: 'Pane', props, requestId: 'margin' })
  await ui.press({ key: 'Git' })
  // 7 rows of CHANGES; dragged 9 rows up, past its title.
  await ui.pointer({ type: 'down', x: 0, y: 0, button: 'left', in: 'divider' })
  await ui.pointer({ type: 'move', x: 0, y: -9, button: 'left', in: 'divider' })
  expect(await ui.find({ type: 'Text', text: '↑6', in: 'divider' })).toBeDefined()
  await ui.pointer({ type: 'up', x: 0, y: -9, button: 'left', in: 'divider' })

  expect(await rowText(ui, /file0\.ts/)).toBeDefined()
  expect(await rowText(ui, /file1\.ts/)).toBeUndefined()
})

test('the divider drags down to 1 row of COMMITS, and no further', async ($, on) => {
  noHistory(on)
  const files = Array.from({ length: 15 }, (_, i) => ` M file${i}.ts`).join('\n')
  const log = Array.from({ length: 5 }, (_, i) => `abc123${i}ffff abc123${i} commit${i}`).join('\n')
  on('process.run', (_, e) => ran(git({ status: `## main\n${files}\n`, log: `${log}\n` })(e.argv) ?? ''))

  const ui = await $.ui.mount({ plugin: 'margin', surface: 'terminal', component: 'Pane', props, requestId: 'margin' })
  await ui.press({ key: 'Git' })
  // 13 free rows, 7 of CHANGES; dragged 9 rows down, past COMMITS' first row.
  await ui.pointer({ type: 'down', x: 0, y: 0, button: 'left', in: 'divider' })
  await ui.pointer({ type: 'move', x: 0, y: 9, button: 'left', in: 'divider' })
  expect(await ui.find({ type: 'Text', text: '↓5', in: 'divider' })).toBeDefined()
  await ui.pointer({ type: 'up', x: 0, y: 9, button: 'left', in: 'divider' })

  expect(await rowText(ui, /file10\.ts/)).toBeDefined()
  expect(await rowText(ui, /file11\.ts/)).toBeUndefined()
  expect(await rowText(ui, /commit0/)).toBeDefined()
  expect(await rowText(ui, /commit1/)).toBeUndefined()
})

test('a one-row CHANGES zone stays put dragged up, and grows dragged down', async ($, on) => {
  noHistory(on)
  const log = Array.from({ length: 15 }, (_, i) => `abc12${i}ffff abc12${i} commit${i}`).join('\n')
  on('process.run', (_, e) => ran(git({ status: '## main\n M file0.ts\n', log: `${log}\n` })(e.argv) ?? ''))

  const ui = await $.ui.mount({ plugin: 'margin', surface: 'terminal', component: 'Pane', props, requestId: 'margin' })
  await ui.press({ key: 'Git' })
  // 1 row of CHANGES, 12 of COMMITS: 11 commits and the ↓ cue.
  await ui.pointer({ type: 'down', x: 0, y: 0, button: 'left', in: 'divider' })
  await ui.pointer({ type: 'move', x: 0, y: -2, button: 'left', in: 'divider' })
  expect(await ui.find({ type: 'Text', text: '⇕', in: 'divider' })).toBeDefined()
  await ui.pointer({ type: 'up', x: 0, y: -2, button: 'left', in: 'divider' })
  expect(await rowText(ui, /commit10/)).toBeDefined()

  await ui.pointer({ type: 'down', x: 0, y: 0, button: 'left', in: 'divider' })
  await ui.pointer({ type: 'move', x: 0, y: 1, button: 'left', in: 'divider' })
  expect(await ui.find({ type: 'Text', text: '↓1', in: 'divider' })).toBeDefined()
  await ui.pointer({ type: 'up', x: 0, y: 1, button: 'left', in: 'divider' })
  expect(await rowText(ui, /commit9/)).toBeDefined()
  expect(await rowText(ui, /commit10/)).toBeUndefined()
})

test('a click on the divider moves it to the top, and from the top to the bottom', async ($, on) => {
  noHistory(on)
  const files = Array.from({ length: 15 }, (_, i) => ` M file${i}.ts`).join('\n')
  on('process.run', (_, e) => ran(git({ status: `## main\n${files}\n`, log: 'abc1234ffff abc1234 first\n' })(e.argv) ?? ''))

  const ui = await $.ui.mount({ plugin: 'margin', surface: 'terminal', component: 'Pane', props, requestId: 'margin' })
  await ui.press({ key: 'Git' })
  // 13 free rows, 7 of CHANGES: clicked, 1; clicked again, 12.
  await ui.pointer({ type: 'down', x: 0, y: 0, button: 'left', in: 'divider' })
  await ui.pointer({ type: 'up', x: 0, y: 0, button: 'left', in: 'divider' })
  expect(await rowText(ui, /file0\.ts/)).toBeDefined()
  expect(await rowText(ui, /file1\.ts/)).toBeUndefined()

  await ui.pointer({ type: 'down', x: 0, y: 0, button: 'left', in: 'divider' })
  await ui.pointer({ type: 'up', x: 0, y: 0, button: 'left', in: 'divider' })
  expect(await rowText(ui, /file10\.ts/)).toBeDefined()
  expect(await rowText(ui, /file11\.ts/)).toBeUndefined()
})

test('a drag back to where it began moves the divider nowhere', async ($, on) => {
  noHistory(on)
  const files = Array.from({ length: 10 }, (_, i) => ` M file${i}.ts`).join('\n')
  on('process.run', (_, e) => ran(git({ status: `## main\n${files}\n`, log: 'abc1234ffff abc1234 first\n' })(e.argv) ?? ''))

  const ui = await $.ui.mount({ plugin: 'margin', surface: 'terminal', component: 'Pane', props, requestId: 'margin' })
  await ui.press({ key: 'Git' })
  await ui.pointer({ type: 'down', x: 0, y: 0, button: 'left', in: 'divider' })
  await ui.pointer({ type: 'move', x: 0, y: 2, button: 'left', in: 'divider' })
  await ui.pointer({ type: 'move', x: 0, y: 0, button: 'left', in: 'divider' })
  await ui.pointer({ type: 'up', x: 0, y: 0, button: 'left', in: 'divider' })
  expect(await rowText(ui, /file5\.ts/)).toBeDefined()
  expect(await rowText(ui, /file6\.ts/)).toBeUndefined()
})

test('Git tab reruns git after a tool call, not on every redraw', async ($, on) => {
  noHistory(on)
  const files = Array.from({ length: 10 }, (_, i) => ` M file${i}.ts`).join('\n')
  const repo = { status: `## main\n${files}\n`, log: 'abc1234ffff abc1234 first\n' }
  let runs = 0
  on('process.run', (_, e) => {
    if (e.argv[0] === 'git' && e.argv.includes('status')) runs++
    return ran(git(repo)(e.argv) ?? '')
  })
  on('tool.call', () => ({ result: { stdout: '', stderr: '' } }) as any)

  const ui = await $.ui.mount({ plugin: 'margin', surface: 'terminal', component: 'Pane', props, requestId: 'margin' })
  await ui.press({ key: 'Git' })
  const before = runs
  // A drag redraws the pane; the repo has not changed.
  await ui.pointer({ type: 'down', x: 0, y: 0, button: 'left', in: 'divider' })
  await ui.pointer({ type: 'move', x: 0, y: 2, button: 'left', in: 'divider' })
  await ui.pointer({ type: 'up', x: 0, y: 2, button: 'left', in: 'divider' })
  expect(await rowText(ui, /file7\.ts/)).toBeDefined()
  expect(runs).toBe(before)

  await $.tool.call({ tool: 'Bash', command: 'touch x' })
  await ui.drawn()
  expect(runs).toBe(before + 1)
})

test('a read-only tool call leaves git unread', async ($, on) => {
  noHistory(on)
  let runs = 0
  on('process.run', (_, e) => {
    if (e.argv[0] === 'git' && e.argv.includes('status')) runs++
    return ran(git({ status: '## main\n' })(e.argv) ?? '')
  })
  on('tool.call', () => ({ result: {} }) as any)

  const ui = await $.ui.mount({ plugin: 'margin', surface: 'terminal', component: 'Pane', props, requestId: 'margin' })
  await ui.press({ key: 'Git' })
  const before = runs
  await $.tool.call({ tool: 'Read', file_path: '/x' } as any)
  await $.tool.call({ tool: 'Grep', pattern: 'x' } as any)
  await ui.drawn()

  expect(runs).toBe(before)
})

test('useOf names each kind and skips calls it does not know', () => {
  expect(useOf({ tool: 'Read', file_path: '/r/a/register.tsx' })).toEqual({ kind: 'files', name: '/r/a/register.tsx' })
  expect(useOf({ tool: 'Read', file_path: '/h/.claude/projects/-x/memory/use-branch.md' })).toEqual({ kind: 'memory', name: '/h/.claude/projects/-x/memory/use-branch.md' })
  expect(useOf({ tool: 'Read', file_path: '/r/src/memory/notes.md' })).toEqual({ kind: 'files', name: '/r/src/memory/notes.md' })
  expect(useOf({ tool: 'Read', file_path: '/r/src/memory/x.ts' })).toEqual({ kind: 'files', name: '/r/src/memory/x.ts' })
  expect(useOf({ tool: 'WebFetch', url: 'https://code.claude.com/docs/x' })).toEqual({ kind: 'web', name: 'https://code.claude.com/docs/x' })
  expect(useOf({ tool: 'Skill', skill: 'superpowers:brainstorming' })).toEqual({ kind: 'skills', name: 'superpowers:brainstorming' })
  expect(useOf({ tool: 'Read' })).toBeUndefined()
  expect(useOf({ tool: 'Bash', command: 'cat x' })).toBeUndefined()
  expect(useOf({ tool: 'mcp__margin__intent', wants: 'x' })).toBeUndefined()
})

test('bashPaths: each path word of a search or read part, resolved from the cwd or its cd', () => {
  expect(bashPaths('cat GUIDE.md', '/r')).toEqual(['/r/GUIDE.md'])
  expect(bashPaths('cd plugins/m && grep -c Box hooks/kit.tsx ../x.ts', '/r')).toEqual(['/r/plugins/m/Box', '/r/plugins/m/hooks/kit.tsx', '/r/plugins/x.ts'])
  expect(bashPaths(`cat ~/a.md "$HOME/b c.md"`, '/r', '/h')).toEqual(['/h/a.md', '/h/b c.md'])
  expect(bashPaths('rtk grep -rn x src 2>&1 | head -3; ls -la ./y > out.txt', '/r')).toEqual(['/r/x', '/r/src', '/r/y'])
  expect(bashPaths("cat > f.py <<'EOF'\ncat a\nEOF\npython3 f.py", '/r')).toEqual([])
  expect(bashPaths('git status && sed -n 1,5p a && catalog x', '/r')).toEqual([])
  expect(bashPaths('cat a /abs/b', '')).toEqual(['/abs/b'])
  expect(bashPaths('grep x a.ts &> out.log; cat b 2> err.log', '/r')).toEqual(['/r/x', '/r/a.ts', '/r/b'])
})

test('recordUse records the uses it is given, with their source', () => {
  const u = recordUse(EMPTY_USED, { tool: 'Bash', command: 'cat a.ts' }, [{ kind: 'files', name: '/r/a.ts', source: 'bash' }])
  expect(u.kinds.files!.names).toEqual(['/r/a.ts'])
  expect(u.kinds.files!.sourceOf).toEqual({ '/r/a.ts': 'bash' })
  expect(recordUse(EMPTY_USED, { tool: 'Bash', command: 'cat a.ts' })).toBe(EMPTY_USED)
})

// A fetched URL becomes a link: only a web page's, stored as the parsed href.
test('useOf: a WebFetch counts only http and https, its URL as parsed', () => {
  expect(useOf({ tool: 'WebFetch', url: 'javascript:alert(1)' })).toBeUndefined()
  expect(useOf({ tool: 'WebFetch', url: 'file:///etc/passwd' })).toBeUndefined()
  expect(useOf({ tool: 'WebFetch', url: 'http://a.dev/x\x01y' })).toEqual({ kind: 'web', name: 'http://a.dev/x%01y' })
})

test('a file read 5 times counts 5 and names it once', () => {
  let u = EMPTY_USED
  for (let i = 0; i < 5; i++) u = recordUse(u, { tool: 'Read', file_path: '/r/a.ts' })
  expect(u.kinds.files).toEqual({ main: 5, agents: 0, names: ['/r/a.ts'], fromAgents: [], agentOf: {}, sourceOf: {}, byReader: [['main', [['/r/a.ts', 5]]]], parentOf: [] })
})

test('a subagent call counts as agents, not main', () => {
  const u = recordUse(EMPTY_USED, { tool: 'Read', file_path: '/r/a.ts', agentId: 'a1' })
  expect(u.kinds.files).toEqual({ main: 0, agents: 1, names: ['/r/a.ts'], fromAgents: ['/r/a.ts'], agentOf: { '/r/a.ts': 'a1' }, sourceOf: {}, byReader: [['a1', [['/r/a.ts', 1]]]], parentOf: [] })
  expect(u.seen).toEqual(['a1'])
})

test('useOf: Grep and Glob are other, a search is marked, MCP tools name their source, own plugins skip', () => {
  expect(useOf({ tool: 'Grep', pattern: 'rowHover' })).toEqual({ kind: 'other', name: 'rowHover', source: 'grep' })
  expect(useOf({ tool: 'Glob', pattern: '**/*.tsx' })).toEqual({ kind: 'other', name: '**/*.tsx', source: 'glob' })
  expect(useOf({ tool: 'WebSearch', query: 'ink overlay' })).toEqual({ kind: 'web', name: 'ink overlay', source: 'search' })
  expect(useOf({ tool: 'mcp__context7__query-docs', libraryName: 'react' })).toEqual({ kind: 'other', name: 'react', source: 'context7' })
  expect(useOf({ tool: 'mcp__codegraph__codegraph_explore', query: 'hang' })).toEqual({ kind: 'other', name: 'hang', source: 'codegraph' })
  expect(useOf({ tool: 'mcp__claude_ai_slack__slack_send_message' })).toEqual({ kind: 'other', name: 'slack_send_message', source: 'slack' })
  for (const own of ['byline', 'folio', 'ledger', 'margin', 'primer']) expect(useOf({ tool: `mcp__${own}__x` })).toBeUndefined()
})

test('recordUse keeps every unique name per kind, newest first, with sources and agent ids', () => {
  let u = EMPTY_USED
  for (let i = 0; i < 52; i++) u = recordUse(u, { tool: 'Read', file_path: `/r/f${i}.ts` })
  expect(u.kinds.files!.names).toHaveLength(52)
  expect(u.kinds.files!.names[0]).toBe('/r/f51.ts')
  expect(u.kinds.files!.main).toBe(52)
  u = recordUse(u, { tool: 'Grep', pattern: 'x', agentId: 'a1' })
  expect(u.kinds.other).toEqual({ main: 0, agents: 1, names: ['x'], fromAgents: ['x'], agentOf: { x: 'a1' }, sourceOf: { x: 'grep' }, byReader: [['a1', [['x', 1]]]], parentOf: [] })
  u = recordUse(u, { tool: 'Grep', pattern: 'x' })
  expect(u.kinds.other!.fromAgents).toEqual([])
  expect(u.kinds.other!.agentOf).toEqual({})
})

test('recordUse byReader: counts per reader and name, the latest reader first, a re-read moves to newest', () => {
  const read = (u: typeof EMPTY_USED, f: string, agentId?: string) => recordUse(u, { tool: 'Read', file_path: `/r/${f}`, ...(agentId && { agentId }) })
  let u = read(EMPTY_USED, 'a.ts', 'a1')
  u = read(u, 'a.ts')
  u = read(u, 'b.ts')
  u = read(u, 'a.ts')
  u = read(u, 'c.ts', 'a1')
  expect(u.kinds.files!.byReader).toEqual([
    ['a1', [['/r/c.ts', 1], ['/r/a.ts', 1]]],
    ['main', [['/r/a.ts', 2], ['/r/b.ts', 1]]],
  ])
  // A reader reading again moves to the front.
  const w = read(read(EMPTY_USED, 'a.ts', 'a1'), 'b.ts', 'a2')
  expect(w.kinds.files!.byReader!.map(([r]) => r)).toEqual(['a2', 'a1'])
  expect(read(w, 'c.ts', 'a1').kinds.files!.byReader!.map(([r]) => r)).toEqual(['a1', 'a2'])
  // Agents' reads never push out Claude's.
  let v = read(EMPTY_USED, 'mine.ts')
  for (let i = 0; i < 60; i++) v = read(v, `f${i}.ts`, 'a1')
  expect(v.kinds.files!.byReader).toContainEqual(['main', [['/r/mine.ts', 1]]])
  expect(v.kinds.files!.byReader!.find(([r]) => r === 'a1')![1]).toHaveLength(60)
})

test('recordUse byReader: integer-like names keep read order and __proto__ is an ordinary name', () => {
  let u = recordUse(EMPTY_USED, { tool: 'Grep', pattern: 'abc' })
  u = recordUse(u, { tool: 'Grep', pattern: '404' })
  u = recordUse(u, { tool: 'Grep', pattern: '__proto__' })
  expect(u.kinds.other!.byReader).toEqual([['main', [['__proto__', 1], ['404', 1], ['abc', 1]]]])
})

test('readersOf: an entry stored without byReader keeps its old names when read again', () => {
  const old = { kinds: { files: { main: 2, agents: 1, names: ['/r/b.ts', '/r/a.ts'], fromAgents: ['/r/b.ts'], agentOf: { '/r/b.ts': 'a1' } } }, stale: [], seen: [] } as any
  expect(readersOf(old.kinds.files)).toEqual([['main', [['/r/a.ts', 1]]], ['a1', [['/r/b.ts', 1]]]])
  const u = recordUse(old, { tool: 'Read', file_path: '/r/c.ts' })
  expect(u.kinds.files!.byReader).toEqual([['main', [['/r/c.ts', 1], ['/r/a.ts', 1]]], ['a1', [['/r/b.ts', 1]]]])
})

test('recordUse parentOf: a fetch takes the reader\'s latest search, keeps its first parent, none before a search', () => {
  const fetch = (u: typeof EMPTY_USED, url: string, agentId?: string) => recordUse(u, { tool: 'WebFetch', url, ...(agentId && { agentId }) })
  const search = (u: typeof EMPTY_USED, query: string, agentId?: string) => recordUse(u, { tool: 'WebSearch', query, ...(agentId && { agentId }) })
  let u = fetch(EMPTY_USED, 'https://a.dev/0')
  expect(u.kinds.web!.parentOf).toEqual([])
  u = search(u, 'one')
  u = fetch(u, 'https://a.dev/0')
  expect(u.kinds.web!.parentOf).toEqual([])
  u = fetch(u, 'https://a.dev/1')
  u = search(u, 'two')
  u = fetch(u, 'https://a.dev/1')
  u = fetch(u, 'https://a.dev/2')
  u = search(u, 'other', 'a1')
  u = fetch(u, 'https://a.dev/3', 'a1')
  expect(u.kinds.web!.parentOf).toEqual([
    ['main', [['https://a.dev/1', 'one'], ['https://a.dev/2', 'two']]],
    ['a1', [['https://a.dev/3', 'other']]],
  ])
})

test('a spawn record keeps the launch name and the agent type', async ($, on) => {
  let last: Spawn[] = []
  on('state.set', (_, e, next) => {
    if (e.key === 'spawns') last = e.value as Spawn[]
    return next(e)
  })
  await agentsPane($, on, {})
  await spawn($, 'Read code', { name: 'scout', subagentType: 'caveman:cavecrew-investigator' })
  expect(last.at(-1)).toMatchObject({ id: 'a1', description: 'Read code', name: 'scout', type: 'caveman:cavecrew-investigator' })
})

test('the USED row draws short names from the full values', async ($, on) => {
  on('tool.call', () => ({ result: {} }) as any)
  const ui = await intentPane($, on)
  await $.tool.call({ tool: INTENT, ...REPORT } as any)
  await $.tool.call({ tool: 'Read', file_path: '/proj/hooks/register.tsx' } as any)
  await $.tool.call({ tool: 'Read', file_path: '/h/.claude/projects/-x/memory/use-branch.md' } as any)
  await $.tool.call({ tool: 'WebFetch', url: 'https://code.claude.com/docs/x' } as any)
  await $.tool.call({ tool: 'mcp__claude_ai_slack__slack_send_message' } as any)
  await ui.drawn()
  expect(await usedPiece(ui, 'files', /^register\.tsx$/)).toBeDefined()
  expect(await usedPiece(ui, 'files', /hooks\//)).toBeUndefined()
  expect(await usedPiece(ui, 'memory', /^use-branch$/)).toBeDefined()
  expect(await usedPiece(ui, 'web', /^code\.claude\.com$/)).toBeDefined()
  expect(await usedPiece(ui, 'other', /^slack_send_message$/)).toBeDefined()
})

test('a mid-turn prompt keeps USED; a new prompt clears it', async ($, on) => {
  noHistory(on)
  on('prompt.submit', (_, e) => ({ text: e.text }) as any)
  on('tool.call', () => ({ result: 'ok' }) as any)
  let last: any
  on('state.set', (_, e, next) => {
    if (e.key === 'used') last = e.value
    return next(e)
  })
  await $.tool.call({ tool: 'Read', file_path: '/r/a.ts' } as any)
  expect(last.kinds.files.main).toBe(1)
  await $.prompt.submit({ text: 'also', wait: false, turnId: 't1', origin: { kind: 'composer' } } as any)
  expect(last.kinds.files.main).toBe(1)
  await $.prompt.submit({ text: 'new', wait: false, origin: { kind: 'composer' } } as any)
  expect(last.kinds).toEqual({})
  expect(last.last.files.main).toBe(1)
})

test('a task notification or a slash command keeps USED', async ($, on) => {
  noHistory(on)
  on('prompt.submit', (_, e) => ({ text: e.text }) as any)
  on('tool.call', () => ({ result: 'ok' }) as any)
  let last: any
  on('state.set', (_, e, next) => {
    if (e.key === 'used') last = e.value
    return next(e)
  })
  await $.tool.call({ tool: 'Read', file_path: '/r/a.ts' } as any)
  await $.prompt.submit({ text: '<task-notification>', wait: false, origin: { kind: 'task-notification' } } as any)
  expect(last.kinds.files.main).toBe(1)
  await $.prompt.submit({ text: '/compact', wait: false, origin: { kind: 'composer' }, command: { name: 'compact', args: '' } } as any)
  expect(last.kinds.files.main).toBe(1)
  await $.prompt.submit({ text: 'meta', wait: false, isMeta: true, origin: { kind: 'composer' } } as any)
  expect(last.kinds.files.main).toBe(1)
})

test('a name Claude used stays out of fromAgents when an agent uses it after', () => {
  let u = recordUse(EMPTY_USED, { tool: 'Read', file_path: '/r/a.ts' })
  u = recordUse(u, { tool: 'Read', file_path: '/r/a.ts', agentId: 'a1' })
  expect(u.kinds.files!.fromAgents).toEqual([])
})

test('an agent met before the last prompt no longer counts', () => {
  let u = recordUse(EMPTY_USED, { tool: 'Read', file_path: '/r/a.ts', agentId: 'a1' })
  u = resetUsed(u)
  u = recordUse(u, { tool: 'Read', file_path: '/r/a.ts', agentId: 'a1' })
  expect(u.kinds.files).toBeUndefined()
})

test('a commit subject draws its control characters as spaces', async ($, on) => {
  noHistory(on)
  on('process.run', (_, e) => ran(git({ status: '## main\n', log: 'abc1234ffff abc1234 feat: tab\there\x1bend\n' })(e.argv) ?? ''))

  const ui = await $.ui.mount({ plugin: 'margin', surface: 'terminal', component: 'Pane', props, requestId: 'margin' })
  await ui.press({ key: 'Git' })

  expect(await rowText(ui, /tab here end$/)).toBeDefined()
})

test('Overview tab with nothing read yet shows a note', async ($, on) => {
  noHistory(on)
  const ui = await $.ui.mount({ plugin: 'margin', surface: 'terminal', component: 'Pane', props, requestId: 'margin' })
  expect(await ui.find({ type: 'Text', text: 'Nothing here yet' })).toBeDefined()
})

test('built tabs only: Overview, History, Git, Notes in the bar', async ($, on) => {
  noHistory(on)
  const ui = await $.ui.mount({ plugin: 'margin', surface: 'terminal', component: 'Pane', props, requestId: 'margin' })
  const cells = (await ui.findAll({ type: 'Box' })).map(b => b.key).filter(key => key?.startsWith('tab:'))
  expect(cells).toEqual(['tab:Overview', 'tab:History', 'tab:Git', 'tab:Notes'])
})

test('Memory, Usage and Settings open as icon panes before the margin, so the margin is shown', async ($, on) => {
  const seen = openHost(on)
  await $.session.start({ cwd: '/proj', surface: 'terminal', isInteractive: true })
  const opened = seen.opened as { id: string; title?: string }[]
  expect(opened.map(e => e.id)).toEqual(['margin-memory', 'margin-usage', 'margin-settings', 'margin'])
  expect(opened.slice(0, 3).map(e => e.title)).toEqual([ICON.Memory, ICON.Usage, ICON.Settings])
})

test('basic glyphs title the icon panes with key letters', async ($, on) => {
  const seen = openHost(on)
  on('env.get', () => ({ value: '/home/me' }))
  on('fs.exists', (_, e) => ({ value: String((e as any).path ?? '').endsWith('.claudzilla-basic-glyphs') }))
  await $.session.start({ cwd: '/proj', surface: 'terminal', isInteractive: true })
  expect((seen.opened as { title?: string }[]).slice(0, 3).map(e => e.title)).toEqual(['m', 'u', 's'])
})

// The open tab, as the margin draws it: Usage's heading, or the bar tab over the thick line.
const shownTabIs = async ($: Parameters<TestBody>[0], margin?: Awaited<ReturnType<Parameters<TestBody>[0]['ui']['mount']>>) => {
  margin ??= await $.ui.mount({ plugin: 'margin', surface: 'terminal', component: 'Pane', props, requestId: 'margin' })
  await margin.redraw()
  if (await margin.find({ type: 'Text', text: /CONTEXT/ })) return 'Usage'
  return ['Overview', 'History', 'Git', 'Notes'][(await textsUnder(margin, 'tabs-base')).findIndex(t => t.color === 'claude')]
}
// Pane calls, as `close <id>` and `open <id>`, with the panes the engine reports. `raises`: an open with focus
// shows that pane, as the engine does while the prompt has the keys.
const paneCalls = (on: Parameters<TestBody>[1], panes: { id: string; isShown: boolean; isFocused?: boolean }[], raises = false) => {
  const calls: string[] = []
  on('ui.panes', () => ({ value: panes.map(pane => ({ ...pane, isPlaced: true })) }) as any)
  on('ui.close', (_, e: any) => (calls.push(`close ${e.id}`), { value: undefined }) as any)
  on('ui.open', (_, e: any) => {
    calls.push(`open ${e.id}${e.focus ? ' focus' : ''}`)
    if (raises && e.focus) for (const pane of panes) pane.isShown = pane.id === e.id
    return { value: { isPlaced: true } } as any
  })
  return calls
}
const usageInFront = () => [{ id: 'margin-memory', isShown: false }, { id: 'margin-usage', isShown: true }, { id: 'margin-settings', isShown: false }, { id: 'margin', isShown: false }]

test('a click on an icon pane makes its tab the open one there, and nothing closes or opens', async ($, on) => {
  noHistory(on, null)
  const clock = mock.clock(on)
  const calls = paneCalls(on, usageInFront())
  const usage = await $.ui.mount({ plugin: 'margin', surface: 'terminal', component: 'Pane', props, requestId: 'margin-usage' })
  await clock.advance(0)
  expect(await usage.find({ type: 'Text', text: /CONTEXT/ })).toBeDefined()
  expect(calls).toEqual([])
  expect(await shownTabIs($)).toBe('Usage')
})

test('a click on the Settings icon leaves the keys where they are: nothing opens with focus', async ($, on) => {
  noHistory(on, null)
  const clock = mock.clock(on)
  const calls = paneCalls(on, [{ id: 'margin-memory', isShown: false }, { id: 'margin-usage', isShown: false }, { id: 'margin-settings', isShown: true }, { id: 'margin', isShown: false }])
  await $.ui.mount({ plugin: 'margin', surface: 'terminal', component: 'Pane', props, requestId: 'margin-settings' })
  await clock.advance(0)
  expect(calls).toEqual([])
})

test('a bar tab pressed in an icon pane that holds the keys brings the margin back by reopening every pane, the margin last', async ($, on) => {
  noHistory(on, null)
  mock.clock(on)
  const calls = paneCalls(on, usageInFront().map(pane => (pane.isShown ? { ...pane, isFocused: true } : pane)))
  const usage = await $.ui.mount({ plugin: 'margin', surface: 'terminal', component: 'Pane', props, requestId: 'margin-usage' })
  await usage.press({ key: 'History' })
  expect(calls).toEqual(['close margin', 'close margin-memory', 'close margin-usage', 'close margin-settings', 'open margin-memory', 'open margin-usage', 'open margin-settings', 'open margin'])
  expect(await shownTabIs($)).toBe('History')
})

test('a bar tab pressed in an icon pane raises the margin in place: nothing closes, so nothing blinks', async ($, on) => {
  noHistory(on, null)
  mock.clock(on)
  const calls = paneCalls(on, usageInFront(), true)
  const usage = await $.ui.mount({ plugin: 'margin', surface: 'terminal', component: 'Pane', props, requestId: 'margin-usage' })
  await usage.press({ key: 'History' })
  expect(calls).toEqual(['open margin focus'])
  expect(await shownTabIs($)).toBe('History')
})

test('a tab key for an icon tab raises its pane in place, with focus', async ($, on) => {
  noHistory(on, null)
  mock.clock(on)
  const calls = paneCalls(on, [{ id: 'margin-memory', isShown: false }, { id: 'margin', isShown: true }])
  await $.ui.mount({ plugin: 'margin', surface: 'terminal', component: 'Pane', props, requestId: 'margin' })
  await $.command.run({ command: 'margin-memory' })
  expect(calls).toEqual(['open margin-memory focus'])
})

test('the margin opens with no title, so its engine tab is no name', async ($, on) => {
  const seen = openHost(on)
  await $.session.start({ cwd: '/proj', surface: 'terminal', isInteractive: true })
  expect((seen.opened as { id: string; title?: string }[]).find(e => e.id === 'margin')?.title).toBe('')
})

test('a pick just made wins over an icon pane its raise has not hidden yet', async ($, on) => {
  noHistory(on, null)
  const clock = mock.clock(on)
  paneCalls(on, usageInFront())
  const margin = await $.ui.mount({ plugin: 'margin', surface: 'terminal', component: 'Pane', props, requestId: 'margin' })
  await margin.press({ key: 'History' })
  await $.ui.mount({ plugin: 'margin', surface: 'terminal', component: 'Pane', props, requestId: 'margin-usage' })
  await clock.advance(400)
  expect(await shownTabIs($, margin)).toBe('History')
})

// No test raises a person's close; another plugin's close takes the same path.
const closer = { name: 'closer', register: (on => { on('command.run', { command: 'close-panel' }, async $ => (await $.ui.close({ id: 'margin' }), {})) }) as Register }
test('closing the margin closes the icon panes too', { plugins: [closer] }, async ($, on) => {
  const seen = openHost(on)
  await $.session.start(startHere)
  seen.closed.length = 0
  await $.command.run({ command: 'close-panel', args: '', origin: { kind: 'composer' } } as any)
  expect((seen.closed as { id: string }[]).map(e => e.id)).toEqual(['margin', 'margin-memory', 'margin-usage', 'margin-settings'])
})

// Wide enough for every name in the bar.
const wideProps = { ...props, bodyColumns: 60 }
// The tab bar's two rows as text, top to bottom.
const barRows = async (ui: { drawn: () => Promise<unknown> }) => {
  const text = (n: any): string => (typeof n === 'string' ? n : !n || typeof n !== 'object' ? '' : Array.isArray(n) ? n.map(text).join('') : text([n.children ?? n.props?.children]))
  const drawn = await ui.drawn()
  return ['tabs', 'tabs-base'].map(key => text(findIn(drawn, n => n.props?.key === key)[0]))
}

test('the tab bar draws every name in equal tabs across the width, a thick line under the open tab', async ($, on) => {
  noHistory(on, null)
  openHost(on)
  const ui = await $.ui.mount({ plugin: 'margin', surface: 'terminal', component: 'Pane', props: { ...props, bodyColumns: 60 }, requestId: 'margin' })
  expect(await barRows(ui)).toEqual(['   Overview       History          Git           Notes     ', '━'.repeat(14) + '─'.repeat(46)])
  await ui.press({ key: 'History' })
  expect((await barRows(ui))[1]).toBe('─'.repeat(14) + '━'.repeat(15) + '─'.repeat(31))
  // An icon pane's tab open: no bar tab is lit.
  await ui.redraw({ ...props, bodyColumns: 63 })
  await $.command.run({ command: 'margin-usage' })
  await ui.redraw()
  expect((await barRows(ui))[1]).toBe('─'.repeat(63))
})

test('the tab bar: open tab accent and bold over an accent line, closed tabs dimmer over the border colour', async ($, on) => {
  noHistory(on)
  const ui = await $.ui.mount({ plugin: 'margin', surface: 'terminal', component: 'Pane', props: wideProps, requestId: 'margin' })
  expect((await textsUnder(ui, 'tabs-base')).map(t => t.color)).toEqual(['claude', 'promptBorder', 'promptBorder', 'promptBorder', 'promptBorder'])
  const open = await ui.find({ type: 'Text', text: 'Overview' })
  expect(open?.props).toMatchObject({ color: 'claude', bold: true })
  expect((await ui.find({ type: 'Text', text: 'History' }))?.props.color).not.toBe('claude')
})

test('names fit at 36 columns; at 35 every tab shows its icon', async ($, on) => {
  noHistory(on)
  const ui = await $.ui.mount({ plugin: 'margin', surface: 'terminal', component: 'Pane', props: { ...props, bodyColumns: 36 }, requestId: 'margin' })
  expect((await barRows(ui))[0]).toBe('Overview  History    Git     Notes  ')
  await ui.redraw({ ...props, bodyColumns: 35 })
  // 8 cells a tab leave 3 over: the first three take one each, the last gives one up, every icon centred.
  const one = (icon: string) => `    ${icon}    `
  expect((await barRows(ui))[0]).toBe([ICON.Overview, ICON.History, ICON.Git].map(one).join('') + `   ${ICON.Notes}   `)
  expect((await barRows(ui))[1]).toBe('━'.repeat(9) + '─'.repeat(26))
})

test('a bar never wraps: icons, then fewer tabs, all on 2 rows', async ($, on) => {
  noHistory(on)
  const ui = await $.ui.mount({ plugin: 'margin', surface: 'terminal', component: 'Pane', props: { ...props, bodyColumns: 30 }, requestId: 'margin' })
  await ui.press({ key: 'Notes' })
  const width = (t: string) => Array.from(t).length
  for (const columns of [32, 30, 26, 20, 14, 10, 7, 5]) {
    await ui.redraw({ ...props, bodyColumns: columns })
    const rows = await barRows(ui)
    expect(rows.length).toBe(2)
    for (const row of rows) expect(width(row)).toBeLessThanOrEqual(columns)
    expect(rows[0]).toContain(ICON.Notes)
    expect(rows[0]).not.toMatch(/Notes/)
  }
  await ui.redraw({ ...props, bodyColumns: 12 })
  expect((await barRows(ui))[0]).toBe(` ${ICON.Overview}  ${ICON.History}  ${ICON.Git}  ${ICON.Notes} `)
  await ui.redraw({ ...props, bodyColumns: 7 })
  expect((await barRows(ui))[0]).toBe(` ${ICON.Overview} ${ICON.History} ${ICON.Notes} `)
  await ui.redraw({ ...props, bodyColumns: 5 })
  expect((await barRows(ui))[0]).toBe(` ${ICON.Overview} ${ICON.Notes} `)
})

test('basic glyphs: a narrow bar shows key letters, not icons', async ($, on) => {
  noHistory(on)
  on('fs.exists', (_, e) => ({ value: String((e as any).path ?? '').endsWith('.claudzilla-basic-glyphs') }))
  const ui = await $.ui.mount({ plugin: 'margin', surface: 'terminal', component: 'Pane', props: { ...props, bodyColumns: 30 }, requestId: 'margin' })
  expect((await barRows(ui))[0]).toBe('   o      h      g      n   ')
})

test('a press on a tab switches to it', async ($, on) => {
  noHistory(on)
  const ui = await $.ui.mount({ plugin: 'margin', surface: 'terminal', component: 'Pane', props: wideProps, requestId: 'margin' })
  expect((await ui.find({ type: 'Text', text: 'Overview' }))?.props.bold).toBe(true)
  await ui.press({ key: 'History' })
  expect((await ui.find({ type: 'Text', text: 'History' }))?.props.bold).toBe(true)
  expect((await ui.find({ type: 'Text', text: 'Overview' }))?.props.bold).toBeFalsy()
})

test('the open tab is a Button too, so the ring can rest on it', async ($, on) => {
  noHistory(on)
  const ui = await $.ui.mount({ plugin: 'margin', surface: 'terminal', component: 'Pane', props: wideProps, requestId: 'margin' })
  expect((await ui.find({ key: 'Overview' }))?.type).toBe('Button')
  await ui.press({ key: 'Git' })
  expect((await ui.find({ key: 'Git' }))?.type).toBe('Button')
})

test('a pick moves the focus ring onto the open tab', async ($, on) => {
  noHistory(on)
  const focused: unknown[] = []
  on('ui.focus', { plugin: '*' }, (_, e: any) => (focused.push([e.requestId, e.element]), {}) as any)
  const ui = await $.ui.mount({ plugin: 'margin', surface: 'terminal', component: 'Pane', props: wideProps, requestId: 'margin' })
  await ui.press({ key: 'Git' })
  expect(focused.at(-1)).toEqual(['margin', 'Git'])
})

test('picking Notes back onto a note being written moves the keys into its field', async ($, on) => {
  noHistory(on)
  const focused: unknown[] = []
  on('ui.focus', { plugin: '*' }, (_, e: any) => (focused.push([e.requestId, e.element]), {}) as any)
  const ui = await $.ui.mount({ plugin: 'margin', surface: 'terminal', component: 'Pane', props: wideProps, requestId: 'margin' })
  await ui.press({ key: 'Notes' })
  await ui.press({ key: 'notes:new' })
  await ui.press({ key: 'Git' })
  focused.length = 0
  await ui.press({ key: 'Notes' })
  expect(focused).not.toContainEqual(['margin', 'Notes'])
  expect(String((focused.at(-1) as unknown[])?.[1])).toStartWith('notes:field:')
})

test('the body is the pane height below the tab bar, as wide as the pane', async ($, on) => {
  noHistory(on)
  const ui = await $.ui.mount({ plugin: 'margin', surface: 'terminal', component: 'Pane', props, requestId: 'margin' })
  expect((await ui.find({ key: 'body' }))?.props).toMatchObject({ height: props.scroll.bodyRows - BAR_ROWS, width: props.bodyColumns })
})

// Each write draws the pane: two per press could land out of order, and the terminal then
// dropped the next click.
test('a tab press writes only the tab when no notice is up', async ($, on) => {
  noHistory(on)
  on('process.run', (_, e) => ran(git({ status: '## main\n' })(e.argv) ?? ''))
  const keys: string[] = []
  on('state.set', (_, e, next) => {
    keys.push(e.key)
    return next(e)
  })

  const ui = await $.ui.mount({ plugin: 'margin', surface: 'terminal', component: 'Pane', props, requestId: 'margin' })
  await ui.press({ key: 'Git' })

  expect(keys).toEqual(['tab'])
})

test("a tab press switches even when the button's onPress is lost", async ($, on) => {
  noHistory(on)
  on('process.run', (_, e) => ran(git({ status: '## main\n' })(e.argv) ?? ''))
  // Stands for the terminal losing onPress to a redraw that swaps the tree as the click lands.
  on('ui.press', (_, e) => ({ element: e.element }))

  const ui = await $.ui.mount({ plugin: 'margin', surface: 'terminal', component: 'Pane', props, requestId: 'margin' })
  await ui.press({ key: 'Git' })

  expect(await ui.find({ type: 'Text', text: 'main', in: 'row:branch' })).toBeDefined()
})

test('a slow pane draw finishes before a newer fast one', async () => {
  let open = () => {}
  const gate = new Promise<void>(resolve => (open = resolve))
  const finished: string[] = []

  const older = ordered(async () => {
    await gate
    return 'older'
  }).then(name => finished.push(name))
  const newer = ordered(async () => 'newer').then(name => finished.push(name))
  // The newer draw has settled by now when nothing holds it back.
  for (let i = 0; i < 10; i++) await Promise.resolve()
  open()
  await Promise.all([older, newer])

  expect(finished).toEqual(['older', 'newer'])
})

// The engine drops a draw once a newer one starts, rejecting its git runs; only those are read again
// (no harness draw is dropped). A git that cannot start must not rerun on every draw.
test('a git that cannot start is run once per change, not on every draw', async ($, on) => {
  noHistory(on)
  let statusRuns = 0
  on('process.run', (_, e) => {
    if (e.argv[0] !== 'git') return ran('')
    if (e.argv.includes('status')) statusRuns++
    return { deny: 'git: cannot start' }
  })

  const ui = await $.ui.mount({ plugin: 'margin', surface: 'terminal', component: 'Pane', props, requestId: 'margin' })
  await ui.press({ key: 'Git' })
  await ui.redraw()
  await ui.redraw()

  // Not "Not a git repository": git never answered (none on PATH, a surface that runs no command).
  expect(await ui.find({ type: 'Text', text: 'Not a git repository' })).toBeUndefined()
  expect(await ui.find({ type: 'Text', text: "Git can't run here" })).toBeDefined()
  expect(statusRuns).toBe(1)
})

test('Git tab outside a repo says so', async ($, on) => {
  noHistory(on)
  on('process.run', (_, e) =>
    e.argv[0] === 'git' ? { value: { exitCode: 128, stdout: '', stderr: 'fatal: not a git repository', isStdoutTruncated: false, isStderrTruncated: false } } : ran(''),
  )

  const ui = await $.ui.mount({ plugin: 'margin', surface: 'terminal', component: 'Pane', props, requestId: 'margin' })
  await ui.press({ key: 'Git' })

  expect(await ui.find({ type: 'Text', text: 'Not a git repository' })).toBeDefined()
})

test('a long branch row is cut to fit beside the fetch button, not wrapped', async ($, on) => {
  noHistory(on)
  const head = '## feature/a-really-long-branch-name-that-goes-on...origin/x [ahead 12, behind 3]'
  on('process.run', (_, e) => ran(git({ status: `${head}\n M a.ts\n`, log: 'abc1234ffff abc1234 first\n' })(e.argv) ?? ''))

  const ui = await $.ui.mount({ plugin: 'margin', surface: 'terminal', component: 'Pane', props, requestId: 'margin' })
  await ui.press({ key: 'Git' })

  const name = (await ui.findAll({ type: 'Text', text: /^a-really/, in: 'row:branch' })).at(-1)?.text ?? ''
  const branch = `⎇  feature/${name}`
  expect(branch.endsWith('…')).toBe(true)
  // The body less its margins: the branch, its mark, a space at least, the fetch button.
  const fetch = (await ui.findAll({ type: 'Text', text: /^\uf46a /, in: 'row:fetch' })).at(-1)?.text ?? ''
  expect(branch.length + 2 + 1 + fetch.length).toBeLessThanOrEqual(props.bodyColumns - 2)
})

test("a conflict shows git's two letters, both red, whatever git pairs", async ($, on) => {
  noHistory(on)
  on('process.run', (_, e) => ran(git({ status: '## main\nAA both.ts\nUU c.ts\nDD d.ts\nUD e.ts\n' })(e.argv) ?? ''))

  const ui = await $.ui.mount({ plugin: 'margin', surface: 'terminal', component: 'Pane', props, requestId: 'margin' })
  await ui.press({ key: 'Git' })

  const letters = await Promise.all(['both.ts', 'c.ts', 'd.ts', 'e.ts'].map(async path => (await ui.findAll({ type: 'Text', text: /^[ADU]$/, in: `row:${fileKey(path)}` })).map(t => [t.text, t.props.color])))
  const red = (xy: string) => [...xy].map(l => [l, '#e06c75'])
  expect(letters).toEqual([red('AA'), red('UU'), red('DD'), red('UD')])
})

test('a renamed file shows its new name; paths come unescaped', async ($, on) => {
  noHistory(on)
  const runs: (readonly string[])[] = []
  on('process.run', (_, e) => {
    runs.push(e.argv)
    return ran(git({ status: '## main\nR  old-name.ts -> new-name.ts\n' })(e.argv) ?? '')
  })

  const ui = await $.ui.mount({ plugin: 'margin', surface: 'terminal', component: 'Pane', props, requestId: 'margin' })
  await ui.press({ key: 'Git' })

  expect(await ui.find({ type: 'Text', text: /new-name\.ts$/, in: `row:${fileKey('new-name.ts')}` })).toBeDefined()
  expect(await ui.find({ type: 'Text', text: /old-name/, in: `row:${fileKey('new-name.ts')}` })).toBeUndefined()
  expect(runs.find(argv => argv.includes('status'))).toContain('core.quotePath=false')
})

test("History tab lists this chat's prompts, newest first, wherever the shell cd'd", async ($, on) => {
  on('clock.now', () => ({ value: 0 }))
  const history = [
    JSON.stringify({ display: 'older\nprompt', timestamp: 1, project: '/proj', sessionId: 'chat-1' }),
    JSON.stringify({ display: 'other chat, same folder', timestamp: 2, project: '/proj', sessionId: 'chat-0' }),
    '{"display": "half writ',
    JSON.stringify({ display: 'newest prompt', timestamp: 3, project: '/proj', sessionId: 'chat-1' }),
  ].join('\n')
  on('env.get', (_, e) => ({ value: e.name === 'HOME' ? '/home/me' : undefined }))
  on('session.cwd', () => ({ value: '/proj/sub' }))
  on('session.id', () => ({ value: 'chat-1' }))
  on('fs.read', (_, e) => ({ value: e.path === '/home/me/.claude/history.jsonl' ? history : '' }))

  const ui = await $.ui.mount({ plugin: 'margin', surface: 'terminal', component: 'Pane', props, requestId: 'margin' })
  await ui.press({ key: 'History' })
  await ui.redraw()

  expect((await ui.find({ key: 'jump:0' }))?.text).toContain('newest prompt')
  // "↻ " takes 2 columns; the jump button fills the rest of the row.
  expect((await ui.find({ key: 'jump:0' }))?.text.length).toBe(props.bodyColumns - 2 - 2)
  expect((await ui.find({ key: 'jump:1' }))?.text).toContain('older prompt')
  expect(await ui.find({ key: 'jump:2' })).toBeUndefined()
})

test('History reads the prompt history under CLAUDE_CONFIG_DIR when it is set', async ($, on) => {
  on('clock.now', () => ({ value: 0 }))
  const history = JSON.stringify({ display: 'from the moved folder', timestamp: 1, sessionId: 'chat-1' })
  on('env.get', (_, e) => ({ value: e.name === 'CLAUDE_CONFIG_DIR' ? '/cfg' : '/home/me' }))
  on('session.id', () => ({ value: 'chat-1' }))
  on('fs.read', (_, e) => ({ value: e.path === '/cfg/history.jsonl' ? history : '' }))

  const ui = await $.ui.mount({ plugin: 'margin', surface: 'terminal', component: 'Pane', props, requestId: 'margin' })
  await ui.press({ key: 'History' })

  expect((await ui.find({ key: 'jump:0' }))?.text).toContain('from the moved folder')
})

test('a prompt holding a control character still lists, the character drawn as a space', async ($, on) => {
  on('clock.now', () => ({ value: 0 }))
  // A paste of colored terminal output keeps its escape sequences.
  const history = JSON.stringify({ display: 'paste \x1b[31mred\x07', timestamp: 1, sessionId: 'chat-1' })
  on('env.get', () => ({ value: '/home/me' }))
  on('session.id', () => ({ value: 'chat-1' }))
  on('fs.read', () => ({ value: history }))

  const ui = await $.ui.mount({ plugin: 'margin', surface: 'terminal', component: 'Pane', props, requestId: 'margin' })
  await ui.press({ key: 'History' })

  expect((await ui.find({ key: 'jump:0' }))?.text).toContain('paste [31mred')
})

test('History still lists prompts once the prompt history is too big to read whole', async ($, on) => {
  on('clock.now', () => ({ value: 0 }))
  const line = JSON.stringify({ display: 'found by grep', timestamp: 1, sessionId: 'chat-1' })
  on('env.get', (_, e) => ({ value: e.name === 'HOME' ? '/home/me' : undefined }))
  on('session.id', () => ({ value: 'chat-1' }))
  on('fs.read', () => {
    throw new Error('over 4 MiB')
  })
  on('process.run', (_, e) =>
    ran(e.argv.includes('/home/me/.claude/history.jsonl') && e.argv.includes('"sessionId":"chat-1"') ? `${line}\n` : ''),
  )

  const ui = await $.ui.mount({ plugin: 'margin', surface: 'terminal', component: 'Pane', props, requestId: 'margin' })
  await ui.press({ key: 'History' })

  expect((await ui.find({ key: 'jump:0' }))?.text).toContain('found by grep')
})

test('↻ puts the prompt, line breaks kept, back in the prompt box', async ($, on) => {
  on('clock.now', () => ({ value: 0 }))
  const filled: string[] = []
  on('env.get', () => ({ value: '/home/me' }))
  on('session.id', () => ({ value: 'chat-1' }))
  on('fs.read', () => ({ value: JSON.stringify({ display: 'older\nprompt', timestamp: 1, sessionId: 'chat-1' }) }))
  on('prompt.fill', (_, e) => {
    filled.push(e.text)
    return { isFilled: true }
  })

  const ui = await $.ui.mount({ plugin: 'margin', surface: 'terminal', component: 'Pane', props, requestId: 'margin' })
  await ui.press({ key: 'History' })
  await ui.redraw()
  await ui.press({ key: 'reuse:0' })

  expect(filled).toEqual(['older\nprompt'])
})

test('jumping to a prompt the chat cannot find says so', async ($, on) => {
  const toasts: string[] = []
  on('clock.now', () => ({ value: 1_000_000 }))
  on('env.get', () => ({ value: '/home/me' }))
  on('session.id', () => ({ value: 'chat-1' }))
  on('session.root', () => ({ value: '/proj' }))
  on('fs.read', () => ({ value: JSON.stringify({ display: 'from yesterday', timestamp: 1, sessionId: 'chat-1' }) }))
  on('ui.toast', (_, e) => {
    toasts.push(e.text)
    return { value: undefined }
  })

  const ui = await $.ui.mount({ plugin: 'margin', surface: 'terminal', component: 'Pane', props, requestId: 'margin' })
  await ui.press({ key: 'History' })
  await ui.redraw()
  await ui.press({ key: 'jump:0' })

  expect(toasts).toEqual(["Can't jump: not found in the chat. ↻\u00a0reuses it."])
})

// The chat file's tail: a prompt, a reply calling a tool, its result, a system line, a line half written.
const chatTail = [
  JSON.stringify({ type: 'user', uuid: 'u1', message: { content: 'hi' } }),
  JSON.stringify({ type: 'assistant', uuid: 'a1', message: { content: [{ type: 'text', text: 'ok' }, { type: 'tool_use', id: 'toolu_1' }] } }),
  JSON.stringify({ type: 'user', uuid: 'u2', message: { content: [{ type: 'tool_result', tool_use_id: 'toolu_1' }] } }),
  JSON.stringify({ type: 'file-history-snapshot', messageId: 'x' }),
  '{"type":"assistant","uuid":"a2',
].join('\n')

test("the chat's last row ids, newest first: a line's calls before its own id", () => {
  expect(lastRowIds(chatTail)).toEqual(['toolu_1', 'u2', 'a1', 'u1'])
})

test('⤓ latest reads the chat file\'s tail, and says so when no row of it scrolls', async ($, on) => {
  const toasts: string[] = []
  const runs: string[] = []
  noHistory(on)
  on('process.run', (_, e) => {
    runs.push(e.argv.join(' '))
    if (isHistoryGrep(e.argv)) return ran(JSON.stringify({ display: 'go', timestamp: 1, sessionId: 'chat-1' }))
    return ran(e.argv[0] === 'find' ? '/home/me/projects/p/chat-1.jsonl\n' : e.argv[0] === 'tail' ? chatTail : '')
  })
  on('ui.toast', (_, e) => {
    toasts.push(e.text)
    return { value: undefined }
  })
  const ui = await $.ui.mount({ plugin: 'margin', surface: 'terminal', component: 'Pane', props, requestId: 'margin' })
  await ui.press({ key: 'History' })
  const latest = await ui.find({ key: 'latest' })
  expect(latest?.text).toBe('⤓ latest')
  // Yellow, apart from rewind's green, the back-to-top line's blue and Compacted's darker yellow.
  expect((await ui.find({ type: 'Text', text: '⤓ latest' }))?.props.color).toBe('#fab283')

  // The test surface cannot scroll the chat: every row is refused.
  await ui.press({ key: 'latest' })
  expect(runs).toContain('tail -c 4000000 /home/me/projects/p/chat-1.jsonl')
  expect(toasts).toEqual(["Can't scroll to the chat's end."])
})

test('a jump whose scroll fails says so', async ($, on) => {
  const toasts: string[] = []
  const at = '2026-10-10T10:00:00.000Z'
  const history = JSON.stringify({ display: 'go', timestamp: Date.parse(at), sessionId: 'chat-1' })
  on('clock.now', () => ({ value: 1_000_000 }))
  on('env.get', (_, e) => ({ value: e.name === 'HOME' ? '/home/me' : undefined }))
  on('session.id', () => ({ value: 'chat-1' }))
  on('session.root', () => ({ value: '/proj' }))
  // The chat file holds the prompt's row, so the jump tries to scroll; the test surface cannot.
  on('process.run', (_, e) =>
    ran(isHistoryGrep(e.argv) ? history : JSON.stringify({ type: 'user', uuid: 'go-row', timestamp: at, message: { content: 'go' } })),
  )
  on('ui.toast', (_, e) => {
    toasts.push(e.text)
    return { value: undefined }
  })

  const ui = await $.ui.mount({ plugin: 'margin', surface: 'terminal', component: 'Pane', props, requestId: 'margin' })
  await ui.press({ key: 'History' })
  await ui.press({ key: 'jump:0' }).catch(() => undefined)

  expect(toasts).toEqual(["Can't jump: not found in the chat. ↻ reuses it."])
})

test('a repeated prompt resolves to the transcript copy sent nearest its time', () => {
  const at = (iso: string) => Date.parse(iso)
  const transcript = [
    JSON.stringify({ type: 'user', uuid: 'early', timestamp: '2026-10-10T09:00:00Z', message: { content: 'go' } }),
    JSON.stringify({ type: 'user', uuid: 'right', timestamp: '2026-10-10T10:00:01Z', message: { content: 'go' } }),
    JSON.stringify({ type: 'user', uuid: 'late', timestamp: '2026-10-10T11:00:00Z', message: { content: 'go' } }),
    JSON.stringify({ type: 'user', uuid: 'tool', timestamp: '2026-10-10T10:00:00Z', message: { content: [] } }),
    JSON.stringify({ type: 'assistant', uuid: 'reply', timestamp: '2026-10-10T10:00:00Z', message: { content: 'go' } }),
    '{"type": "user", "uu',
  ].join('\n')

  expect(nearestId(transcript, { display: 'go', timestamp: at('2026-10-10T10:00:00Z') })).toBe('right')
  expect(nearestId(transcript, { display: 'stop', timestamp: at('2026-10-10T10:00:00Z') })).toBeUndefined()
})

test('an empty History hides the rewind and latest buttons', async ($, on) => {
  noHistory(on)
  const ui = await $.ui.mount({ plugin: 'margin', surface: 'terminal', component: 'Pane', props, requestId: 'margin' })
  await ui.press({ key: 'History' })

  expect(await ui.find({ type: 'Text', text: 'No prompts yet' })).toBeDefined()
  expect(await ui.find({ key: 'rewind' })).toBeUndefined()
  expect(await ui.find({ key: 'latest' })).toBeUndefined()
})

test('the rewind button opens the /rewind picker', async ($, on) => {
  on('clock.now', () => ({ value: 0 }))
  const ran: string[] = []
  on('env.get', () => ({ value: '/home/me' }))
  on('session.id', () => ({ value: 'chat-1' }))
  on('fs.read', () => ({ value: JSON.stringify({ display: 'go', timestamp: 1, sessionId: 'chat-1' }) }))
  on('command.run', (_, e) => {
    ran.push(e.command)
    return { text: '' }
  })

  const ui = await $.ui.mount({ plugin: 'margin', surface: 'terminal', component: 'Pane', props, requestId: 'margin' })
  await ui.press({ key: 'History' })
  await ui.redraw()
  await ui.press({ key: 'rewind' })

  expect(ran).toEqual(['rewind'])
})

test('day labels: today, then the date', () => {
  const now = new Date(2026, 9, 11, 1, 20)
  expect(dayLabel(new Date(2026, 9, 11, 0, 5).getTime(), now)).toBe('Today')
  expect(dayLabel(new Date(2026, 9, 10, 23, 41).getTime(), now)).toBe('Sat 10 Oct')
  expect(dayLabel(new Date(2026, 9, 9, 12, 0).getTime(), now)).toBe('Fri 9 Oct')
})

test('a day divider opens each day, once', async ($, on) => {
  on('clock.now', () => ({ value: 0 }))
  const day = 24 * 60 * 60 * 1000
  const history = [Date.now() - 3 * day, Date.now() - 3 * day + 1000, Date.now()]
    .map((timestamp, i) => JSON.stringify({ display: `p${i}`, timestamp, sessionId: 'chat-1' }))
    .join('\n')
  on('env.get', () => ({ value: '/home/me' }))
  on('session.id', () => ({ value: 'chat-1' }))
  on('fs.read', () => ({ value: history }))

  const ui = await $.ui.mount({ plugin: 'margin', surface: 'terminal', component: 'Pane', props, requestId: 'margin' })
  await ui.press({ key: 'History' })
  await ui.redraw()

  expect((await ui.findAll({ type: 'Text', text: 'Today' })).length).toBe(1)
  // "──── Today ────" spans the row exactly (the whole body), label centered.
  const [left] = await ui.findAll({ type: 'Text', text: /^─+ $/ })
  const [right] = await ui.findAll({ type: 'Text', text: /^ ─+$/ })
  expect((left?.text.length ?? 0) + 'Today'.length + (right?.text.length ?? 0)).toBe(props.bodyColumns)
  expect(Math.abs((left?.text.length ?? 0) - (right?.text.length ?? 0))).toBeLessThanOrEqual(1)
  expect(left?.props.color).toBe('#5e4a82')
  expect((await ui.findAll({ type: 'Text', text: dayLabel(Date.now() - 3 * day, new Date()) })).length).toBe(1)
})

const asPrompts = (...texts: string[]) => texts.map((display, i) => ({ display, timestamp: i }))

test('gone runs: a middle run was rewound, a run reaching the oldest was compacted', () => {
  // Newest first, as the panel lists them.
  expect(gone(asPrompts('P6', 'P5', 'P4', 'P3', 'P2', 'P1'), ['P1', 'P2', 'P6'], ['P1', 'P2', 'P6'])).toEqual([
    { isLive: true },
    { isLive: false, marker: 'Rewound' },
    { isLive: false },
    { isLive: false },
    { isLive: true },
    { isLive: true },
  ])
  expect(gone(asPrompts('P9', 'P8', 'P7', 'P1'), ['P8', 'P9'], ['P8', 'P9'], [], undefined, true).map(row => row.marker)).toEqual([
    undefined,
    undefined,
    'Compacted',
    undefined,
  ])
})

test('gone runs: an Esc-cancelled first prompt in a chat never compacted was rewound', () => {
  const chat = ['P2', 'P3', 'P4', 'P5']
  const prompts = asPrompts('P5', 'P4', 'P3', 'cancelled', 'P2', 'first')
  expect(gone(prompts, chat, chat, [], undefined, false).map(row => row.marker)).toEqual([
    undefined,
    undefined,
    undefined,
    'Rewound',
    undefined,
    'Rewound',
  ])
})

test('gone runs: a repeated prompt keeps its newest copies live', () => {
  expect(gone(asPrompts('go', 'x', 'go'), ['go', 'x'], ['go', 'x'])).toEqual([
    { isLive: true },
    { isLive: true },
    { isLive: false, marker: 'Compacted' },
  ])
})

test('gone runs: an empty read marks nothing rather than calling it all compacted', () => {
  expect(gone(asPrompts('a', 'b'), [], [])).toEqual([{ isLive: true }, { isLive: true }])
})

const MID_TURN = (text: string) => `The user sent a new message while you were working:\n${text}\n\nThis is how Claude Code surfaces messages`

test('gone runs: a mid-turn note keeps its prompt live while the model holds it', () => {
  expect(gone(asPrompts('A', 'B'), ['B'], ['B', MID_TURN('A')], ['A'], undefined, false)).toEqual([{ isLive: true }, { isLive: true }])
})

test('gone runs: a mid-turn note is not held live by a longer one that starts with it', () => {
  expect(gone(asPrompts('fix the bug', 'fix', 'B'), ['B'], ['B', MID_TURN('fix the bug')], ['fix', 'fix the bug'], undefined, false)).toEqual([
    { isLive: true },
    { isLive: false, marker: 'Rewound' },
    { isLive: true },
  ])
})

test('gone runs: a mid-turn prompt rewound out of the chat and sent again shows once', () => {
  // A typed mid-turn, its turn failed, /rewind, A sent again: the note outlives the rewind.
  expect(gone(asPrompts('A', '/rewind', 'A', 'B'), ['B', 'A'], ['B', 'A'], ['A'], undefined, false)).toEqual([
    { isLive: true },
    { isLive: true },
    { isLive: false, marker: 'Rewound' },
    { isLive: true },
  ])
})

test('gone runs: a chat reloaded after a compaction, no prompt typed since, is compacted whole', () => {
  expect(gone(asPrompts('/compact', 'b', 'a'), ['summary', '<command-name>/compact</command-name>'], ['summary'])).toEqual([
    { isLive: true },
    { isLive: false, marker: 'Compacted' },
    { isLive: false },
  ])
})

test('gone runs: compacted prompts stay live, the marker on the first one the model lost', () => {
  expect(gone(asPrompts('P4', 'P3', 'P2', 'P1'), ['P1', 'P2', 'P3', 'P4'], ['P3', 'P4'])).toEqual([
    { isLive: true },
    { isLive: true },
    { isLive: true, marker: 'Compacted' },
    { isLive: true },
  ])
  // Right after /compact the model holds the summary alone: every prompt the chat shows was compacted.
  expect(gone(asPrompts('P2', 'P1'), ['P1', 'P2'], ['summary'])).toEqual([{ isLive: true, marker: 'Compacted' }, { isLive: true }])
})

test('gone runs: one Compacted marker, right under the newest /compact above it', () => {
  const prompts = asPrompts('/compact', '/margin', '/restart', 'go', '/compact', '/restart', 'old')
  expect(gone(prompts, ['go'], ['summary']).map(row => row.marker)).toEqual([
    undefined,
    'Compacted',
    undefined,
    undefined,
    undefined,
    undefined,
    undefined,
  ])
})

test('gone runs: a slash command inside a run goes with it, at its edge stays live', () => {
  expect(gone(asPrompts('P4', 'P3', '/margin', 'P2', 'P1'), ['P1', 'P4'], ['P1', 'P4'])).toEqual([
    { isLive: true },
    { isLive: false, marker: 'Rewound' },
    { isLive: false },
    { isLive: false },
    { isLive: true },
  ])
  // /compact under a rewound `hi`: the prompt before it is still in the chat.
  expect(gone(asPrompts('P3', 'hi', '/compact', 'P1'), ['P1', 'P3'], ['P1', 'P3'])).toEqual([
    { isLive: true },
    { isLive: false, marker: 'Rewound' },
    { isLive: true },
    { isLive: true },
  ])
})

test('gone runs: a prompt opening with a path is a prompt, not a slash command', () => {
  expect(gone(asPrompts('P2', '/home/me/notes.txt is broken', 'P1'), ['P1', 'P2'], ['P1', 'P2'])).toEqual([
    { isLive: true },
    { isLive: false, marker: 'Rewound' },
    { isLive: true },
  ])
})

test('the History tab draws Rewound above a rewound run, Compacted where the model lost the chat', async ($, on) => {
  on('clock.now', () => ({ value: 0 }))
  const history = ['old', 'kept', 'undone', 'latest']
    .map((display, i) => JSON.stringify({ display, timestamp: Date.now() - 4 + i, sessionId: 'chat-1' }))
    .join('\n')
  on('env.get', () => ({ value: '/home/me' }))
  on('session.id', () => ({ value: 'chat-1' }))
  on('fs.read', () => ({ value: history }))
  on('session.messages', (_, e) => ({
    value:
      e.as === 'api'
        ? [
            { role: 'user', content: [{ type: 'text', text: 'summary' }] },
            { role: 'user', content: [{ type: 'text', text: 'kept' }, { type: 'text', text: '<system-reminder>' }] },
            { role: 'assistant', content: [{ type: 'text', text: 'ok' }] },
            { role: 'user', content: [{ type: 'text', text: 'latest' }] },
          ]
        : [
            { role: 'user', text: 'old', toolUses: [] },
            { role: 'user', text: 'kept', toolUses: [] },
            { role: 'assistant', text: 'ok', toolUses: [] },
            { role: 'user', text: 'latest', toolUses: [] },
          ],
  }))

  const ui = await $.ui.mount({ plugin: 'margin', surface: 'terminal', component: 'Pane', props, requestId: 'margin' })
  await ui.press({ key: 'History' })
  await ui.redraw()

  expect((await ui.findAll({ type: 'Text', text: 'Rewound' })).length).toBe(1)
  expect((await ui.findAll({ type: 'Text', text: 'Compacted' })).length).toBe(1)
  // Still in the chat but compacted: dim.
  expect((await ui.find({ type: 'Text', text: /^old\s*$/ }))?.props.color).toBe('#808080')
})

test('the History tab draws a cancelled first prompt Rewound when the chat file holds no compaction', async ($, on) => {
  on('clock.now', () => ({ value: 0 }))
  const history = ['cancelled', 'kept', 'latest']
    .map((display, i) => JSON.stringify({ display, timestamp: Date.now() - 3 + i, sessionId: 'chat-1' }))
    .join('\n')
  on('env.get', (_, e) => ({ value: e.name === 'HOME' ? '/home/me' : undefined }))
  on('session.id', () => ({ value: 'chat-1' }))
  on('process.run', (_, e) => {
    if (isHistoryGrep(e.argv)) return ran(history)
    if (e.argv[0] === 'find') return ran('/home/me/.claude/projects/-proj/chat-1.jsonl\n')
    // grep -q finds no compact_boundary row.
    if (e.argv.includes('"subtype":"compact_boundary"')) return { value: { ...ran('').value, exitCode: 1 } }
    return ran('')
  })
  const chat = ['kept', 'latest']
  on('session.messages', (_, e) => ({
    value:
      e.as === 'api'
        ? chat.map(text => ({ role: 'user' as const, content: [{ type: 'text', text }] }))
        : chat.map(text => ({ role: 'user' as const, text, toolUses: [] })),
  }))

  const ui = await $.ui.mount({ plugin: 'margin', surface: 'terminal', component: 'Pane', props, requestId: 'margin' })
  await ui.press({ key: 'History' })
  await ui.redraw()

  expect((await ui.findAll({ type: 'Text', text: 'Rewound' })).length).toBe(1)
  expect(await ui.find({ type: 'Text', text: 'Compacted' })).toBeUndefined()
})

test('gone runs: a paste matches though the chat wraps it in tags', () => {
  const chat = ['see\n\n \n\n<pasted_content id="1">\n~~~ pasted\n</pasted_content id="1">', 'kept']
  expect(gone(asPrompts('see\n\n ~~~ pasted', 'kept'), chat, chat)).toEqual([{ isLive: true }, { isLive: true }])
})

test('a paste kept as a placeholder shows its text and matches the chat', async ($, on) => {
  on('clock.now', () => ({ value: 0 }))
  const history = [
    JSON.stringify({ display: 'kept', timestamp: Date.now() - 3, sessionId: 'chat-1' }),
    JSON.stringify({
      display: '[Pasted text #1 +1 lines]',
      pastedContents: { 1: { id: 1, type: 'text', contentHash: 'abc' } },
      timestamp: Date.now() - 2,
      sessionId: 'chat-1',
    }),
    JSON.stringify({
      display: 'see [Pasted text #2]',
      pastedContents: { 2: { id: 2, type: 'text', content: 'short' } },
      timestamp: Date.now() - 1,
      sessionId: 'chat-1',
    }),
  ].join('\n')
  const chat = [
    'kept',
    '\n\n<pasted_content id="9">\nlong\npaste\n</pasted_content id="9">',
    'see \n\n<pasted_content id="8">\nshort\n</pasted_content id="8">',
  ]
  on('env.get', () => ({ value: '/home/me' }))
  on('session.id', () => ({ value: 'chat-1' }))
  on('fs.read', (_, e) => ({ value: e.path.endsWith('paste-cache/abc.txt') ? 'long\npaste' : history }))
  on('session.messages', (_, e) => ({
    value:
      e.as === 'api'
        ? chat.map(text => ({ role: 'user', content: [{ type: 'text', text }] }))
        : chat.map(text => ({ role: 'user', text, toolUses: [] })),
  }))

  const ui = await $.ui.mount({ plugin: 'margin', surface: 'terminal', component: 'Pane', props, requestId: 'margin' })
  await ui.press({ key: 'History' })
  await ui.redraw()

  expect((await ui.find({ key: 'jump:0' }))?.text).toContain('see short')
  expect((await ui.find({ key: 'jump:1' }))?.text).toContain('long paste')
  expect(await ui.find({ type: 'Text', text: 'Rewound' })).toBeUndefined()
})

test('a ! shell command matches its bash-input row, its ! in the shell prompt color', async ($, on) => {
  on('clock.now', () => ({ value: 0 }))
  // The oldest a ! command too: the model holds it as the chat does, so it marks no compaction.
  const history = ['! ls', 'kept', '! git status', 'next'].map((display, i) => JSON.stringify({ display, timestamp: Date.now() - 4 + i, sessionId: 'chat-1' })).join('\n')
  const chat = ['<bash-input> ls</bash-input>', 'kept', '<bash-input> git status</bash-input>', 'next']
  on('env.get', () => ({ value: '/home/me' }))
  on('session.id', () => ({ value: 'chat-1' }))
  on('fs.read', () => ({ value: history }))
  on('session.messages', (_, e) => ({
    value:
      e.as === 'api'
        ? chat.map(text => ({ role: 'user', content: [{ type: 'text', text }] }))
        : chat.map(text => ({ role: 'user', text, toolUses: [] })),
  }))

  const ui = await $.ui.mount({ plugin: 'margin', surface: 'terminal', component: 'Pane', props, requestId: 'margin' })
  await ui.press({ key: 'History' })
  await ui.redraw()

  expect(await ui.find({ type: 'Text', text: 'Rewound' })).toBeUndefined()
  expect(await ui.find({ type: 'Text', text: 'Compacted' })).toBeUndefined()
  expect((await ui.find({ type: 'Text', text: '!' }))?.props.color).toBe('bashBorder')
  expect((await ui.find({ key: 'jump:1' }))?.text).toContain('! git status')
})

test('a ! command typed with no space reads "! cmd" in History', async ($, on) => {
  on('clock.now', () => ({ value: 0 }))
  const history = ['!echo p1', 'next'].map((display, i) => JSON.stringify({ display, timestamp: Date.now() - 2 + i, sessionId: 'chat-1' })).join('\n')
  const chat = ['<bash-input>echo p1</bash-input>', 'next']
  on('env.get', () => ({ value: '/home/me' }))
  on('session.id', () => ({ value: 'chat-1' }))
  on('fs.read', () => ({ value: history }))
  on('session.messages', (_, e) => ({
    value:
      e.as === 'api'
        ? chat.map(text => ({ role: 'user', content: [{ type: 'text', text }] }))
        : chat.map(text => ({ role: 'user', text, toolUses: [] })),
  }))

  const ui = await $.ui.mount({ plugin: 'margin', surface: 'terminal', component: 'Pane', props, requestId: 'margin' })
  await ui.press({ key: 'History' })
  await ui.redraw()

  expect((await ui.find({ type: 'Text', text: '!' }))?.props.color).toBe('bashBorder')
  expect((await ui.find({ key: 'jump:1' }))?.text).toContain('! echo p1')
})

test('gone runs: a pasted /command is a prompt; a paste whose text is lost takes the run around it', () => {
  const pasted = { display: '/compact keep', typed: '[Pasted text #1]', timestamp: 1 }
  expect(gone([{ display: 'next', timestamp: 2 }, pasted, { display: 'first', timestamp: 0 }], ['first', 'next'], [])).toEqual([
    { isLive: true },
    { isLive: false, marker: 'Rewound' },
    { isLive: true },
  ])
  const chat = ['first', 'next']
  expect(gone(asPrompts('next', '[Pasted text #1 +3 lines]', 'first'), chat, chat)).toEqual([
    { isLive: true },
    { isLive: true },
    { isLive: true },
  ])
})

test('the search text finds a paste prompt: cut at the placeholder, a lone paste by its tag', () => {
  const hits = (typed: string, content: string) =>
    needles(typed).some(text => JSON.stringify({ type: 'user', message: { role: 'user', content } }).includes(text))
  expect(hits('see [Pasted text #1 +2 lines]', 'see \n\n<pasted_content id="1">\nx\n</pasted_content id="1">')).toBe(true)
  expect(hits('[Pasted text #1]', '\n\n<pasted_content id="1">\nx\n</pasted_content id="1">')).toBe(true)
})

test('a prompt sent mid-turn, remembered in the store, is not marked rewound', async ($, on) => {
  on('clock.now', () => ({ value: 0 }))
  const history = ['kept', 'sent mid-turn', 'latest']
    .map((display, i) => JSON.stringify({ display, timestamp: Date.now() - 3 + i, sessionId: 'chat-1' }))
    .join('\n')
  on('env.get', () => ({ value: '/home/me' }))
  on('session.id', () => ({ value: 'chat-1' }))
  on('fs.read', () => ({ value: history }))
  on('session.messages', (_, e) => ({
    value:
      e.as === 'api'
        ? []
        : [
            { role: 'user', text: 'kept', toolUses: [] },
            { role: 'user', text: 'latest', toolUses: [] },
          ],
  }))
  mock.store(on, { 'midTurn:chat-1': ['sent mid-turn'] })

  const ui = await $.ui.mount({ plugin: 'margin', surface: 'terminal', component: 'Pane', props, requestId: 'margin' })
  await ui.press({ key: 'History' })
  await ui.redraw()

  expect((await ui.findAll({ type: 'Text', text: 'Rewound' })).length).toBe(0)
})

test('a mid-turn note the model holds inside a tool result is not marked rewound', async ($, on) => {
  on('clock.now', () => ({ value: 0 }))
  const history = ['kept', 'sent mid-turn']
    .map((display, i) => JSON.stringify({ display, timestamp: Date.now() - 2 + i, sessionId: 'chat-1' }))
    .join('\n')
  on('env.get', (_, e) => ({ value: e.name === 'HOME' ? '/home/me' : undefined }))
  on('session.id', () => ({ value: 'chat-1' }))
  on('process.run', (_, e) => {
    if (isHistoryGrep(e.argv)) return ran(history)
    if (e.argv[0] === 'find') return ran('/home/me/.claude/projects/-proj/chat-1.jsonl\n')
    if (e.argv.includes('"subtype":"compact_boundary"')) return { value: { ...ran('').value, exitCode: 1 } }
    return ran('')
  })
  on('session.messages', (_, e) => ({
    value:
      e.as === 'api'
        ? [
            { role: 'user' as const, content: [{ type: 'text', text: 'kept' }] },
            { role: 'user' as const, content: [{ type: 'tool_result', content: `done\n\n<system-reminder>\n${MID_TURN('sent mid-turn')}\n</system-reminder>` }] },
          ]
        : [{ role: 'user' as const, text: 'kept', toolUses: [] }],
  }))
  mock.store(on, { 'midTurn:chat-1': ['sent mid-turn'] })

  const ui = await $.ui.mount({ plugin: 'margin', surface: 'terminal', component: 'Pane', props, requestId: 'margin' })
  await ui.press({ key: 'History' })
  await ui.redraw()

  expect((await ui.findAll({ type: 'Text', text: 'Rewound' })).length).toBe(0)
})

test('a tool result reading as a compacted prompt does not hold it in the model', async ($, on) => {
  on('clock.now', () => ({ value: 0 }))
  const history = ['old', 'new']
    .map((display, i) => JSON.stringify({ display, timestamp: Date.now() - 2 + i, sessionId: 'chat-1' }))
    .join('\n')
  on('env.get', () => ({ value: '/home/me' }))
  on('session.id', () => ({ value: 'chat-1' }))
  on('fs.read', () => ({ value: history }))
  on('session.messages', (_, e) => ({
    value:
      e.as === 'api'
        ? [
            { role: 'user', content: [{ type: 'text', text: 'summary' }] },
            { role: 'user', content: [{ type: 'text', text: 'new' }] },
            { role: 'user', content: [{ type: 'tool_result', content: 'old' }] },
          ]
        : [
            { role: 'user', text: 'old', toolUses: [] },
            { role: 'user', text: 'new', toolUses: [] },
          ],
  }))

  const ui = await $.ui.mount({ plugin: 'margin', surface: 'terminal', component: 'Pane', props, requestId: 'margin' })
  await ui.press({ key: 'History' })
  await ui.redraw()

  expect((await ui.findAll({ type: 'Text', text: 'Compacted' })).length).toBe(1)
})

test('History hides slash commands and counts only the prompts it shows', async ($, on) => {
  on('clock.now', () => ({ value: 0 }))
  const history = ['/quit', 'kept', '/rewind', '/margin', '/resume', '/clear', '/exit', '/exited-not']
    .map((display, i) => JSON.stringify({ display, timestamp: i, sessionId: 'chat-1' }))
    .join('\n')
  on('env.get', () => ({ value: '/home/me' }))
  on('session.id', () => ({ value: 'chat-1' }))
  on('fs.read', () => ({ value: history }))

  const ui = await $.ui.mount({ plugin: 'margin', surface: 'terminal', component: 'Pane', props, requestId: 'margin' })
  await ui.press({ key: 'History' })
  await ui.redraw()

  expect((await ui.find({ key: 'jump:0' }))?.text).toContain('kept')
  expect(await ui.find({ key: 'jump:1' })).toBeUndefined()
  expect(await ui.find({ type: 'Text', text: /^1 prompt/ })).toBeDefined()
})

test("the search text finds a prompt's row in the chat file: escaped, pasted after, image beside", () => {
  const display = 'say "hi"\nthen go'
  const hits = (row: unknown) => needles(display).some(text => JSON.stringify(row).includes(text))
  const content = `${display}\n\n<pasted_content id="1">\nx\n</pasted_content id="1">`
  expect(hits({ type: 'user', message: { role: 'user', content } })).toBe(true)
  expect(hits({ type: 'user', message: { content: [{ type: 'text', text: display }, { type: 'image' }] } })).toBe(true)
  expect(hits({ display })).toBe(false)
})

test('a prompt sent with an image resolves to its row, text block beside the image', () => {
  const transcript = [
    JSON.stringify({ type: 'user', uuid: 'shot', timestamp: '2026-10-10T10:00:00Z', message: { content: [{ type: 'text', text: '[Image #1] look' }, { type: 'image' }] } }),
    JSON.stringify({ type: 'user', uuid: 'tool', timestamp: '2026-10-10T10:00:00Z', message: { content: [{ type: 'tool_result', content: '[Image #1] look' }] } }),
  ].join('\n')

  expect(nearestId(transcript, { display: '[Image #1] look', timestamp: Date.parse('2026-10-10T10:00:00Z') })).toBe('shot')
})

test('a ! shell command resolves to its bash-input row', () => {
  const row = { type: 'user', uuid: 'sh', timestamp: '2026-10-10T10:00:00Z', message: { role: 'user', content: '<bash-input> ls -a</bash-input>' } }
  expect(needles('! ls -a').some(text => JSON.stringify(row).includes(text))).toBe(true)
  expect(nearestId(JSON.stringify(row), { display: '! ls -a', timestamp: Date.parse('2026-10-10T10:00:00Z') })).toBe('sh')
})

test('a slash row is not listed, drawn in the chat or not', async ($, on) => {
  on('clock.now', () => ({ value: 0 }))
  const history = ['kept', '/compact keep']
    .map((display, i) => JSON.stringify({ display, timestamp: Date.now() - 2 + i, sessionId: 'chat-1' }))
    .join('\n')
  const command = '<command-name>/compact</command-name>\n  <command-message>compact</command-message>\n  <command-args>keep</command-args>'
  on('env.get', () => ({ value: '/home/me' }))
  on('session.id', () => ({ value: 'chat-1' }))
  on('fs.read', () => ({ value: history }))
  on('session.messages', (_, e) => ({
    value: e.as === 'api' ? [] : ['kept', command].map(text => ({ role: 'user', text, toolUses: [] })),
  }))

  const ui = await $.ui.mount({ plugin: 'margin', surface: 'terminal', component: 'Pane', props, requestId: 'margin' })
  await ui.press({ key: 'History' })
  await ui.redraw()

  expect(await ui.find({ type: 'Text', text: /^\/compact keep\s*$/ })).toBeUndefined()
  expect(await ui.find({ type: 'Text', text: /^kept\s*$/ })).toBeDefined()
})

test('a stored mid-turn note the chat lost to a compaction is not held live', async ($, on) => {
  on('clock.now', () => ({ value: 0 }))
  const history = ['old', 'note', 'new']
    .map((display, i) => JSON.stringify({ display, timestamp: Date.now() - 3 + i, sessionId: 'chat-1' }))
    .join('\n')
  on('env.get', () => ({ value: '/home/me' }))
  on('session.id', () => ({ value: 'chat-1' }))
  on('fs.read', () => ({ value: history }))
  mock.store(on, { 'midTurn:chat-1': ['note'] })
  on('session.messages', (_, e) => ({
    value:
      e.as === 'api'
        ? [{ role: 'user', content: [{ type: 'text', text: 'new' }] }]
        : [{ role: 'user', text: 'new', toolUses: [] }],
  }))

  const ui = await $.ui.mount({ plugin: 'margin', surface: 'terminal', component: 'Pane', props, requestId: 'margin' })
  await ui.press({ key: 'History' })
  await ui.redraw()

  expect((await ui.findAll({ type: 'Text', text: 'Compacted' })).length).toBe(1)
  expect((await ui.find({ type: 'Text', text: /^note\s*$/ }))?.props.color).toBe('#808080')
})

test('jumping to a prompt gone from the chat says so without searching', async ($, on) => {
  on('clock.now', () => ({ value: 0 }))
  const toasts: string[] = []
  const history = ['old', 'new']
    .map((display, i) => JSON.stringify({ display, timestamp: Date.now() - 2 + i, sessionId: 'chat-1' }))
    .join('\n')
  on('env.get', () => ({ value: '/home/me' }))
  on('session.id', () => ({ value: 'chat-1' }))
  on('fs.read', () => ({ value: history }))
  on('session.messages', (_, e) => ({ value: e.as === 'api' ? [] : [{ role: 'user', text: 'new', toolUses: [] }] }))
  on('ui.toast', (_, e) => {
    toasts.push(e.text)
    return { value: undefined }
  })

  const ui = await $.ui.mount({ plugin: 'margin', surface: 'terminal', component: 'Pane', props, requestId: 'margin' })
  await ui.press({ key: 'History' })
  await ui.redraw()
  await ui.press({ key: 'jump:1' })

  expect(toasts).toEqual(["Can't jump: rewound or compacted out of the chat. ↻\u00a0reuses it."])
})

test('a mid-turn prompt stays dim until its row is drawn in the chat', async ($, on) => {
  resetScrollState()
  const clock = mock.clock(on)
  const history = ['kept', 'sent mid-turn']
    .map((display, i) => JSON.stringify({ display, timestamp: Date.now() - 2 + i, sessionId: 'chat-1' }))
    .join('\n')
  on('ui.panes', () => ({ value: [{ id: 'margin', isPlaced: true }] }))
  on('env.get', () => ({ value: '/home/me' }))
  on('session.id', () => ({ value: 'chat-1' }))
  on('fs.read', () => ({ value: history }))
  on('session.messages', (_, e) => ({ value: e.as === 'api' ? [] : [{ role: 'user', text: 'kept', toolUses: [] }] }))
  mock.store(on, { 'midTurn:chat-1': ['sent mid-turn'] })
  // Stands for the engine's own drawing of the row.
  on('ui.render', { component: 'UserMessage' }, () => ({ type: 'Text' as const, children: ['sent mid-turn'] }))

  const ui = await $.ui.mount({ plugin: 'margin', surface: 'terminal', component: 'Pane', props, requestId: 'margin' })
  await ui.press({ key: 'History' })
  await ui.redraw()
  const color = async () => (await ui.find({ type: 'Text', text: /^sent mid-turn\s*$/ }))?.props.color
  expect(await color()).toBe('#808080')

  const row = { text: 'sent mid-turn', origin: { kind: 'composer' as const }, isExpanded: false }
  await $.ui.mount({ plugin: 'margin', surface: 'terminal', component: 'UserMessage', props: row, requestId: 'msg-1' })
  await clock.advance(100)

  expect(await color()).toBe('claude')
})

test('a slash command resolves to the output line of the run nearest its time', () => {
  const run = (uuid: string, at: string, name: string, args: string) => [
    JSON.stringify({ type: 'system', subtype: 'local_command', uuid, timestamp: at, content: `<command-name>${name}</command-name>\n <command-message>x</command-message>\n <command-args>${args}</command-args>` }),
    JSON.stringify({ type: 'system', subtype: 'local_command', uuid: `${uuid}-out`, parentUuid: uuid, timestamp: at, content: '<local-command-stdout>ok</local-command-stdout>' }),
  ]
  const transcript = [
    ...run('early', '2026-10-10T09:00:00Z', '/margin', ''),
    ...run('right', '2026-10-10T10:00:01Z', '/margin', ''),
    ...run('other', '2026-10-10T10:00:00Z', '/compact', 'keep this'),
  ].join('\n')
  const at = Date.parse('2026-10-10T10:00:00Z')

  expect(nearestCommandId(transcript, { display: '/margin', timestamp: at })).toBe('right-out')
  expect(nearestCommandId(transcript, { display: '/compact keep this', timestamp: at })).toBe('other-out')
  expect(nearestCommandId(transcript, { display: '/compact other', timestamp: at })).toBeUndefined()
})

test('a prompt sent mid-turn that landed as a normal message is not held dim', async ($, on) => {
  on('clock.now', () => ({ value: 0 }))
  const history = ['kept', 'landed normally']
    .map((display, i) => JSON.stringify({ display, timestamp: Date.now() - 2 + i, sessionId: 'chat-1' }))
    .join('\n')
  on('env.get', () => ({ value: '/home/me' }))
  on('session.id', () => ({ value: 'chat-1' }))
  on('fs.read', () => ({ value: history }))
  on('session.messages', (_, e) => ({
    value:
      e.as === 'api'
        ? []
        : [
            { role: 'user', text: 'kept', toolUses: [] },
            { role: 'user', text: 'landed normally', toolUses: [] },
          ],
  }))
  mock.store(on, { 'midTurn:chat-1': ['landed normally'] })

  const ui = await $.ui.mount({ plugin: 'margin', surface: 'terminal', component: 'Pane', props, requestId: 'margin' })
  await ui.press({ key: 'History' })
  await ui.redraw()

  expect((await ui.find({ type: 'Text', text: /^landed normally\s*$/ }))?.props.color).toBe('claude')
})

test('the count says 100+ when the chat holds more prompts than the list shows', async ($, on) => {
  on('clock.now', () => ({ value: 0 }))
  const history = Array.from({ length: 101 }, (_, i) => JSON.stringify({ display: `p${i}`, timestamp: i, sessionId: 'chat-1' }))
  on('env.get', () => ({ value: '/home/me' }))
  on('session.id', () => ({ value: 'chat-1' }))
  on('fs.read', () => ({ value: history.join('\n') }))

  const ui = await $.ui.mount({ plugin: 'margin', surface: 'terminal', component: 'Pane', props, requestId: 'margin' })
  await ui.press({ key: 'History' })
  await ui.redraw()

  expect(await ui.find({ type: 'Text', text: '100+ prompts' })).toBeDefined()
  expect(await ui.find({ key: 'jump:100' })).toBeUndefined()
})

test('the narrowest pane keeps both buttons and drops the count', async ($, on) => {
  on('clock.now', () => ({ value: 0 }))
  on('env.get', () => ({ value: '/home/me' }))
  on('session.id', () => ({ value: 'chat-1' }))
  on('fs.read', () => ({ value: JSON.stringify({ display: 'only', timestamp: 1, sessionId: 'chat-1' }) }))
  // A narrow pane, the width the terminal lets it be dragged to.
  const ui = await $.ui.mount({ plugin: 'margin', surface: 'terminal', component: 'Pane', props: { ...props, bodyColumns: 23 }, requestId: 'margin' })
  await ui.press({ key: 'History' })
  await ui.redraw()

  expect(await ui.find({ key: 'rewind' })).toBeDefined()
  expect(await ui.find({ key: 'latest' })).toBeDefined()
  expect(await ui.find({ type: 'Text', text: /prompt/ })).toBeUndefined()
})

test('one prompt is counted without the plural s; " this session" only where it fits', async ($, on) => {
  on('clock.now', () => ({ value: 0 }))
  on('env.get', () => ({ value: '/home/me' }))
  on('session.id', () => ({ value: 'chat-1' }))
  on('fs.read', () => ({ value: JSON.stringify({ display: 'only', timestamp: 1, sessionId: 'chat-1' }) }))

  // 40 columns hold only "1 prompt" (the 100+ test's); 60 hold " this session" too.
  const ui = await $.ui.mount({ plugin: 'margin', surface: 'terminal', component: 'Pane', props: { ...props, bodyColumns: 60 }, requestId: 'margin' })
  await ui.press({ key: 'History' })
  await ui.redraw()

  expect(await ui.find({ type: 'Text', text: '1 prompt this session' })).toBeDefined()
})

test('in view: one prompt, the newest whose turn is on screen', () => {
  // Newest first; the chat stamps a prompt's row ~0.1 s before history does.
  const prompts = [
    { display: 'c', timestamp: 30_000 },
    { display: 'b', timestamp: 20_000 },
    { display: 'a', timestamp: 10_000 },
  ]
  expect(inView(prompts, [])).toBe(0)
  expect(inView(prompts, [25_000, 26_000])).toBe(1)
  expect(inView(prompts, [29_900, 31_000])).toBe(0)
  // Several shown: the newest of them.
  expect(inView(prompts, [15_000, 25_000])).toBe(1)
  expect(inView(prompts, [5_000])).toBe(-1)
})

test('the stamp search finds a row by uuid either way round, a tool call by its id', () => {
  // Shapes from a real chat file: a user row, a command's output row, an assistant tool call.
  const lines = [
    '{"parentUuid":"p","type":"user","uuid":"u-1","timestamp":"2026-10-10T10:00:00.000Z","userType":"external"}',
    '{"type":"system","subtype":"local_command","content":"ok","level":"info","timestamp":"2026-10-10T10:00:01.000Z","uuid":"c-1","isMeta":false}',
    '{"message":{"content":[{"type":"tool_use","id":"toolu_1","name":"Bash"}]},"uuid":"a-1","timestamp":"2026-10-10T10:00:02.000Z"}',
  ]
  // grep -o prints what the pattern matched on each line.
  const pattern = new RegExp(stampPattern(['u-1', 'c-1', 'toolu_1']))
  const printed = lines.map(line => line.match(pattern)?.[0] ?? '').join('\n')

  expect(readStamps(printed)).toEqual(
    new Map([
      ['u-1', Date.parse('2026-10-10T10:00:00.000Z')],
      ['c-1', Date.parse('2026-10-10T10:00:01.000Z')],
      ['toolu_1', Date.parse('2026-10-10T10:00:02.000Z')],
    ]),
  )
})

test('History lights the prompt whose turn is on screen, not the newest', async ($, on) => {
  resetScrollState()
  const start = Date.now() - 60_000
  const history = ['a', 'b', 'c']
    .map((display, i) => JSON.stringify({ display, timestamp: start + i * 10_000, sessionId: 'chat-1' }))
    .join('\n')
  const runs: (readonly string[])[] = []
  const clock = mock.clock(on, { now: 1_000_000 })
  on('ui.panes', () => ({ value: [{ id: 'margin', isPlaced: true }] }))
  on('env.get', () => ({ value: '/home/me' }))
  on('session.id', () => ({ value: 'chat-1' }))
  on('session.root', () => ({ value: '/proj' }))
  on('fs.read', () => ({ value: history }))
  on('session.messages', (_, e) => ({ value: e.as === 'api' ? [] : [{ role: 'user', text: 'a', toolUses: [] }, { role: 'user', text: 'b', toolUses: [] }, { role: 'user', text: 'c', toolUses: [] }] }))
  on('process.run', (_, e) => {
    if (isHistoryGrep(e.argv)) return ran(history)
    runs.push(e.argv)
    const at = new Date(start + 15_000).toISOString()
    return { value: { exitCode: 0, stdout: `"uuid":"row-1","timestamp":"${at}"\n`, stderr: '', isStdoutTruncated: false, isStderrTruncated: false } }
  })
  // Stands for the engine's own drawing of the row.
  on('ui.render', { component: 'UserMessage' }, () => ({ type: 'Text' as const, children: ['reply'] }))
  const reply = { text: "a reply in b's turn", origin: { kind: 'composer' as const }, isExpanded: false }
  const row = await $.ui.mount({ plugin: 'margin', surface: 'terminal', component: 'UserMessage', requestId: 'row-1',
    props: { ...reply, onScreen: { first: 0, last: 2, of: 3 } } })
  const ui = await $.ui.mount({ plugin: 'margin', surface: 'terminal', component: 'Pane', props, requestId: 'margin' })
  await ui.press({ key: 'History' })
  const color = async (text: string) => (await ui.find({ type: 'Text', text: new RegExp(`^${text}\\s*$`) }))?.props.color

  expect(await color('b')).toBe('claude')
  expect(await color('c')).toBeUndefined()
  expect(runs.some(argv => argv.join(' ').includes('row-1'))).toBe(true)

  // Scrolled away, nothing on screen is known: the newest lights again.
  await row.redraw({ ...reply, onScreen: null })
  await clock.advance(100)
  expect(await color('c')).toBe('claude')
})

test('History rereads at most once a second while the chat scrolls', async ($, on) => {
  resetScrollState()
  const history = JSON.stringify({ display: 'a', timestamp: 1, sessionId: 'chat-1' })
  let greps = 0
  const clock = mock.clock(on, { now: 2_000_000 })
  on('ui.panes', () => ({ value: [{ id: 'margin', isPlaced: true }] }))
  on('env.get', () => ({ value: '/home/me' }))
  on('session.id', () => ({ value: 'chat-1' }))
  on('process.run', (_, e) => {
    if (isHistoryGrep(e.argv)) greps++
    return ran(isHistoryGrep(e.argv) ? history : '')
  })
  // Stands for the engine's own drawing of the row.
  on('ui.render', { component: 'UserMessage' }, () => ({ type: 'Text' as const, children: ['reply'] }))
  const reply = { text: 'a reply', origin: { kind: 'composer' as const }, isExpanded: false }

  const ui = await $.ui.mount({ plugin: 'margin', surface: 'terminal', component: 'Pane', props, requestId: 'margin' })
  await ui.press({ key: 'History' })
  const before = greps
  // A row coming on screen redraws the pane.
  const row = await $.ui.mount({ plugin: 'margin', surface: 'terminal', component: 'UserMessage', requestId: 'row-1',
    props: { ...reply, onScreen: { first: 0, last: 2, of: 3 } } })
  await clock.advance(100)
  expect(greps).toBe(before)

  await clock.advance(1_000)
  await row.redraw({ ...reply, onScreen: { first: 1, last: 3, of: 3 } })
  await clock.advance(100)
  expect(greps).toBe(before + 1)
  await row.redraw({ ...reply, onScreen: null })
})

const redrawSetup = (on: Parameters<TestBody>[1], midTurn?: string, panes?: () => unknown) => {
  const start = Date.now() - 60_000
  const history = ['a', 'b', 'c', ...(midTurn ? [midTurn] : [])]
    .map((display, i) => JSON.stringify({ display, timestamp: start + i * 10_000, sessionId: 'chat-1' }))
    .join('\n')
  const clock = mock.clock(on, { now: 1_000_000 })
  const count = { draws: 0, panes: 0 }
  on('ui.panes', () => {
    count.panes++
    return (panes?.() ?? { value: [{ id: 'margin', isPlaced: true }] }) as any
  })
  if (midTurn) mock.store(on, { 'midTurn:chat-1': [midTurn] })
  on('env.get', () => ({ value: '/home/me' }))
  on('session.id', () => ({ value: 'chat-1' }))
  on('session.root', () => ({ value: '/proj' }))
  on('fs.read', () => ({ value: history }))
  on('session.messages', (_, e) => ({ value: e.as === 'api' ? [] : ['a', 'b', 'c'].map(text => ({ role: 'user' as const, text, toolUses: [] })) }))
  on('process.run', (_, e) => {
    if (isHistoryGrep(e.argv)) return ran(history)
    const stamp = (id: string, ms: number) => (e.argv.join(' ').includes(id) ? `"uuid":"${id}","timestamp":"${new Date(start + ms).toISOString()}"\n` : '')
    const stdout = stamp('row-a', 5_000) + stamp('row-b', 25_000)
    return { value: { exitCode: 0, stdout, stderr: '', isStdoutTruncated: false, isStderrTruncated: false } }
  })
  // Stands for the engine's own drawing of the rows.
  on('ui.render', { component: 'UserMessage' }, () => {
    count.draws++
    return { type: 'Text' as const, children: ['reply'] }
  })
  return { clock, count }
}
const rowProps = { text: 'a reply', origin: { kind: 'composer' as const }, isExpanded: false }
const mountRows = async ($: Parameters<TestBody>[0]) => {
  const at = (requestId: string, first: number) =>
    $.ui.mount({ plugin: 'margin', surface: 'terminal', component: 'UserMessage', requestId,
      props: { ...rowProps, onScreen: { first, last: first + 2, of: 10 } } })
  return { a: await at('row-a', 0), b: await at('row-b', 3) }
}

test('a move with History current redraws only the pane, 100 ms later', async ($, on) => {
  resetScrollState()
  const { clock, count } = redrawSetup(on)
  const { a, b } = await mountRows($)
  const ui = await $.ui.mount({ plugin: 'margin', surface: 'terminal', component: 'Pane', props, requestId: 'margin' })
  await ui.press({ key: 'History' })
  await clock.advance(1_000)
  const color = async (text: string) => (await ui.find({ type: 'Text', text: new RegExp(`^${text}\\s*$`) }))?.props.color
  const before = count.draws
  const lit = [await color('a'), await color('b'), await color('c')]

  await b.redraw({ ...rowProps, onScreen: null })
  await clock.advance(100)

  expect(count.draws).toBe(before + 1)
  expect([await color('a'), await color('b'), await color('c')]).not.toEqual(lit)
  for (const row of [a, b]) await row.redraw({ ...rowProps, onScreen: null })
})

test('a move with Git current redraws no chat row', async ($, on) => {
  resetScrollState()
  const { clock, count } = redrawSetup(on)
  const { a, b } = await mountRows($)
  const ui = await $.ui.mount({ plugin: 'margin', surface: 'terminal', component: 'Pane', props, requestId: 'margin' })
  await ui.press({ key: 'Git' })
  await clock.advance(1_000)
  const before = count.draws
  const panes = count.panes

  await a.redraw({ ...rowProps, onScreen: { first: 1, last: 3, of: 10 } })
  await clock.advance(100)

  expect(count.draws).toBe(before + 1)
  expect(count.panes).toBe(panes)
  for (const row of [a, b]) await row.redraw({ ...rowProps, onScreen: null })
})

test('a row leaving the screen redraws the panel 100 ms later', async ($, on) => {
  resetScrollState()
  const { clock } = redrawSetup(on)
  const { a, b } = await mountRows($)
  const ui = await $.ui.mount({ plugin: 'margin', surface: 'terminal', component: 'Pane', props, requestId: 'margin' })
  await ui.press({ key: 'History' })
  await clock.advance(1_000)
  const color = async (text: string) => (await ui.find({ type: 'Text', text: new RegExp(`^${text}\\s*$`) }))?.props.color
  const lit = [await color('a'), await color('b'), await color('c')]

  await b.redraw({ ...rowProps, onScreen: null })
  expect([await color('a'), await color('b'), await color('c')]).toEqual(lit)
  await clock.advance(100)
  expect([await color('a'), await color('b'), await color('c')]).not.toEqual(lit)
  await a.redraw({ ...rowProps, onScreen: null })
})

test('a burst settles once, 300 ms after its last move', async ($, on) => {
  resetScrollState()
  const { clock, count } = redrawSetup(on)
  const { a, b } = await mountRows($)
  const ui = await $.ui.mount({ plugin: 'margin', surface: 'terminal', component: 'Pane', props, requestId: 'margin' })
  await ui.press({ key: 'History' })
  await clock.advance(1_000)

  for (const first of [1, 2, 3]) {
    await a.redraw({ ...rowProps, onScreen: { first, last: first + 2, of: 10 } })
    if (first < 3) await clock.advance(100)
  }
  const before = count.draws
  await clock.advance(299)
  expect(count.draws).toBe(before)
  await clock.advance(1)

  expect(count.draws).toBe(before + 2)
  for (const row of [a, b]) await row.redraw({ ...rowProps, onScreen: null })
})

test('a move 250 ms after another still settles 300 ms after the last', async ($, on) => {
  resetScrollState()
  const { clock, count } = redrawSetup(on)
  const { a, b } = await mountRows($)
  const ui = await $.ui.mount({ plugin: 'margin', surface: 'terminal', component: 'Pane', props, requestId: 'margin' })
  await ui.press({ key: 'History' })
  await clock.advance(1_000)

  await a.redraw({ ...rowProps, onScreen: { first: 1, last: 3, of: 10 } })
  await clock.advance(250)
  await a.redraw({ ...rowProps, onScreen: { first: 2, last: 4, of: 10 } })
  const before = count.draws
  await clock.advance(299)
  expect(count.draws).toBe(before)
  await clock.advance(1)

  expect(count.draws).toBe(before + 2)
  for (const row of [a, b]) await row.redraw({ ...rowProps, onScreen: null })
})

test('a settle after History was hidden draws nothing', async ($, on) => {
  resetScrollState()
  const { clock, count } = redrawSetup(on)
  const { a, b } = await mountRows($)
  const ui = await $.ui.mount({ plugin: 'margin', surface: 'terminal', component: 'Pane', props, requestId: 'margin' })
  await ui.press({ key: 'History' })
  await clock.advance(1_000)

  await a.redraw({ ...rowProps, onScreen: { first: 1, last: 3, of: 10 } })
  await clock.advance(50)
  await ui.press({ key: 'Git' })
  const before = count.draws
  await clock.advance(300)

  expect(count.draws).toBe(before)
  for (const row of [a, b]) await row.redraw({ ...rowProps, onScreen: null })
})

test('a learn redraw at 260 ms does not drop the settle at 350 ms', async ($, on) => {
  resetScrollState()
  const { clock, count } = redrawSetup(on, 'sent mid-turn')
  const { a, b } = await mountRows($)
  const ui = await $.ui.mount({ plugin: 'margin', surface: 'terminal', component: 'Pane', props, requestId: 'margin' })
  await ui.press({ key: 'History' })
  await clock.advance(1_000)

  await clock.advance(50)
  await a.redraw({ ...rowProps, onScreen: { first: 1, last: 3, of: 10 } })
  await clock.advance(210)
  await $.ui.mount({ plugin: 'margin', surface: 'terminal', component: 'UserMessage', requestId: 'msg-1',
    props: { text: 'sent mid-turn', origin: { kind: 'composer' as const }, isExpanded: false } })
  await clock.advance(80)
  const before = count.draws
  await clock.advance(15)

  expect(count.draws).toBe(before + 3)
  await clock.advance(1_000)
  for (const row of [a, b]) await row.redraw({ ...rowProps, onScreen: null })
})

test('the pane draws once more 100 ms after a settle', async ($, on) => {
  resetScrollState()
  const { clock, count } = redrawSetup(on)
  const { a, b } = await mountRows($)
  const ui = await $.ui.mount({ plugin: 'margin', surface: 'terminal', component: 'Pane', props, requestId: 'margin' })
  await ui.press({ key: 'History' })
  await clock.advance(1_000)

  await a.redraw({ ...rowProps, onScreen: { first: 1, last: 3, of: 10 } })
  await clock.advance(300)
  const settled = count.panes
  await clock.advance(100)

  expect(count.panes).toBe(settled + 1)
  for (const row of [a, b]) await row.redraw({ ...rowProps, onScreen: null })
})

test('picking History settles once; picking Git settles none', async ($, on) => {
  resetScrollState()
  const { clock, count } = redrawSetup(on)
  const { a, b } = await mountRows($)
  const ui = await $.ui.mount({ plugin: 'margin', surface: 'terminal', component: 'Pane', props, requestId: 'margin' })
  await ui.press({ key: 'Git' })
  await clock.advance(1_000)
  const before = count.draws
  await ui.press({ key: 'History' })
  await clock.advance(0)
  expect(count.draws).toBe(before + 2)

  await clock.advance(1_000)
  await ui.press({ key: 'Git' })
  const hidden = count.draws
  await clock.advance(300)
  expect(count.draws).toBe(hidden)
  await clock.advance(1_000)
  expect(count.draws).toBe(hidden)
  for (const row of [a, b]) await row.redraw({ ...rowProps, onScreen: null })
})

test('a row dropped while History was hidden does not light once it is shown', async ($, on) => {
  resetScrollState()
  const { clock } = redrawSetup(on)
  const { a, b } = await mountRows($)
  const ui = await $.ui.mount({ plugin: 'margin', surface: 'terminal', component: 'Pane', props, requestId: 'margin' })
  await ui.press({ key: 'Git' })
  await clock.advance(1_000)
  await b.unmount()
  await ui.press({ key: 'History' })
  await clock.advance(0)
  const color = async (text: string) => (await ui.find({ type: 'Text', text: new RegExp(`^${text}\\s*$`) }))?.props.color

  expect(await color('a')).toBe('claude')
  expect(await color('c')).toBeUndefined()
  await a.redraw({ ...rowProps, onScreen: null })
})

test('a settle before any row re-reports keeps the known rows lit', async ($, on) => {
  resetScrollState()
  const { clock } = redrawSetup(on)
  const a = await $.ui.mount({ plugin: 'margin', surface: 'terminal', component: 'UserMessage', requestId: 'row-a',
    props: { ...rowProps, onScreen: { first: 0, last: 2, of: 10 } } })
  const ui = await $.ui.mount({ plugin: 'margin', surface: 'terminal', component: 'Pane', props, requestId: 'margin' })
  await ui.press({ key: 'History' })
  await clock.advance(1_000)
  const color = async (text: string) => (await ui.find({ type: 'Text', text: new RegExp(`^${text}\\s*$`) }))?.props.color

  await a.redraw({ ...rowProps, onScreen: { first: 1, last: 3, of: 10 } })
  await a.unmount()
  await clock.advance(300)

  expect(await color('a')).toBe('claude')
  expect(await color('c')).toBeUndefined()
})

test('a pane reopened after a move while closed settles once', async ($, on) => {
  resetScrollState()
  const pane = { isOpen: true }
  const { clock, count } = redrawSetup(on, undefined, () => ({ value: pane.isOpen ? [{ id: 'margin', isPlaced: true }] : [] }))
  const { a, b } = await mountRows($)
  const ui = await $.ui.mount({ plugin: 'margin', surface: 'terminal', component: 'Pane', props, requestId: 'margin' })
  await ui.press({ key: 'History' })
  await clock.advance(1_000)
  pane.isOpen = false
  const closed = count.draws
  await a.redraw({ ...rowProps, onScreen: { first: 1, last: 3, of: 10 } })
  await clock.advance(100)
  expect(count.draws).toBe(closed + 1)
  pane.isOpen = true
  const before = count.draws
  await ui.unmount()
  await $.ui.mount({ plugin: 'margin', surface: 'terminal', component: 'Pane', props, requestId: 'margin' })
  await clock.advance(0)

  expect(count.draws).toBe(before + 2)
  for (const row of [a, b]) await row.redraw({ ...rowProps, onScreen: null })
})

test('a pane placed by a resize settles once', async ($, on) => {
  resetScrollState()
  let placed = false
  const { clock, count } = redrawSetup(on, undefined, () => ({ value: [{ id: 'margin', isPlaced: placed }] }))
  const { a, b } = await mountRows($)
  const ui = await $.ui.mount({ plugin: 'margin', surface: 'terminal', component: 'Pane', props, requestId: 'margin' })
  await ui.press({ key: 'History' })
  await clock.advance(1_000)
  const unplaced = count.draws
  await a.redraw({ ...rowProps, onScreen: { first: 1, last: 3, of: 10 } })
  await clock.advance(100)
  expect(count.draws).toBe(unplaced + 1)
  placed = true
  const before = count.draws
  await ui.redraw()
  await clock.advance(0)

  expect(count.draws).toBe(before + 2)
  for (const row of [a, b]) await row.redraw({ ...rowProps, onScreen: null })
})

test("a tool call's command and output rows, at different places, settle after one redraw", async ($, on) => {
  const clock = mock.clock(on, { now: 1_000_000 })
  on('env.get', () => ({ value: '/home/me' }))
  on('session.id', () => ({ value: 'chat-1' }))
  on('process.run', () => ran(''))
  let draws = 0
  // Stands for the engine's own drawing of the rows.
  on('ui.render', { component: ['ToolUse', 'ToolResult'] }, () => {
    draws++
    return { type: 'Text' as const, children: ['row'] }
  })
  const call = { tool: 'Bash', input: { command: 'ls' }, output: 'a', isRunning: false, isErrored: false, isInterrupted: false, isExpanded: false }
  // Both rows of one call carry its tool_use_id.
  await $.ui.mount({ plugin: 'margin', surface: 'terminal', component: 'ToolUse', requestId: 'toolu_1',
    props: { ...call, onScreen: { first: 0, last: 1, of: 2 } } })
  await $.ui.mount({ plugin: 'margin', surface: 'terminal', component: 'ToolResult', requestId: 'toolu_1',
    props: { ...call, onScreen: { first: 0, last: 11, of: 12 } } })
  await clock.advance(1_000)
  const settled = draws
  await clock.advance(1_000)
  expect(draws).toBe(settled)
})

test('chat moves redraw the panel once, 100 ms later', async ($, on) => {
  resetScrollState()
  const start = Date.now() - 60_000
  const history = ['a', 'b', 'c']
    .map((display, i) => JSON.stringify({ display, timestamp: start + i * 10_000, sessionId: 'chat-1' }))
    .join('\n')
  const clock = mock.clock(on, { now: 1_000_000 })
  on('ui.panes', () => ({ value: [{ id: 'margin', isPlaced: true }] }))
  on('env.get', () => ({ value: '/home/me' }))
  on('session.id', () => ({ value: 'chat-1' }))
  on('session.root', () => ({ value: '/proj' }))
  on('fs.read', () => ({ value: history }))
  on('session.messages', (_, e) => ({ value: e.as === 'api' ? [] : ['a', 'b', 'c'].map(text => ({ role: 'user' as const, text, toolUses: [] })) }))
  on('process.run', (_, e) =>
    ran(isHistoryGrep(e.argv) ? history : `"uuid":"b-row","timestamp":"${new Date(start + 15_000).toISOString()}"\n`),
  )
  // Stands for the engine's own drawing of the row.
  on('ui.render', { component: 'UserMessage' }, () => ({ type: 'Text' as const, children: ['reply'] }))
  const reply = { text: 'a reply', origin: { kind: 'composer' as const }, isExpanded: false }
  const row = await $.ui.mount({ plugin: 'margin', surface: 'terminal', component: 'UserMessage', requestId: 'b-row',
    props: { ...reply, onScreen: { first: 0, last: 2, of: 3 } } })
  const ui = await $.ui.mount({ plugin: 'margin', surface: 'terminal', component: 'Pane', props, requestId: 'margin' })
  await ui.press({ key: 'History' })
  const color = async (text: string) => (await ui.find({ type: 'Text', text: new RegExp(`^${text}\\s*$`) }))?.props.color
  expect(await color('b')).toBe('claude')

  // Two moves inside 100 ms: nothing redraws until the one redraw for both.
  await row.redraw({ ...reply, onScreen: { first: 1, last: 2, of: 3 } })
  await row.redraw({ ...reply, onScreen: null })
  expect(await color('b')).toBe('claude')
  await clock.advance(100)
  expect(await color('c')).toBe('claude')
})

test('History shows a prompt as soon as it is sent, inside the second', async ($, on) => {
  let history = JSON.stringify({ display: 'first', timestamp: 1, sessionId: 'chat-1' })
  on('clock.now', () => ({ value: 0 }))
  on('env.get', () => ({ value: '/home/me' }))
  on('session.id', () => ({ value: 'chat-1' }))
  on('process.run', (_, e) => ran(isHistoryGrep(e.argv) ? history : ''))
  on('prompt.submit', (_, e) => ({ text: e.text }) as any)

  const ui = await $.ui.mount({ plugin: 'margin', surface: 'terminal', component: 'Pane', props, requestId: 'margin' })
  await ui.press({ key: 'History' })
  expect((await ui.find({ key: 'jump:0' }))?.text).toContain('first')
  history += `\n${JSON.stringify({ display: 'second', timestamp: 2, sessionId: 'chat-1' })}`
  await $.prompt.submit({ text: 'second', wait: false, origin: { kind: 'composer' } })
  await ui.drawn()

  expect((await ui.find({ key: 'jump:0' }))?.text).toContain('second')
})

test('the History list shows the modal cues: ↑ N more under the header once scrolled, ↓ N more turns the page', async ($, on) => {
  const start = Date.now() - 120_000
  const history = Array.from({ length: 60 }, (_, i) => JSON.stringify({ display: `p${i}`, timestamp: start + i * 1000, sessionId: 'chat-1' })).join('\n')
  on('clock.now', () => ({ value: 0 }))
  on('env.get', () => ({ value: '/home/me' }))
  on('session.id', () => ({ value: 'chat-1' }))
  on('process.run', (_, e) => ran(isHistoryGrep(e.argv) ? history : ''))
  const ui = await $.ui.mount({ plugin: 'margin', surface: 'terminal', component: 'Pane', props, requestId: 'margin' })
  await ui.press({ key: 'History' })
  await ui.redraw()
  // The day line and 60 prompts in 17 rows: 16 and ↓ at the top.
  expect(await cueText(ui, 'history')).toEqual({ up: false, down: true })
  expect(await ui.find({ type: 'Text', text: ' 45 more' })).toBeDefined()
  await ui.press({ key: 'history:down' })
  // ↑, 15 rows from the 17th line (prompt 16, key jump:15), ↓.
  expect(await cueText(ui, 'history')).toEqual({ up: true, down: true })
  expect(await ui.find({ type: 'Text', text: ' 16 more ' })).toBeDefined()
  expect(await ui.find({ type: 'Text', text: ' 30 more' })).toBeDefined()
  expect(await ui.find({ key: 'jump:14' })).toBeUndefined()
  expect(await ui.find({ key: 'jump:15' })).toBeDefined()
  expect(await ui.find({ key: 'jump:30' })).toBeUndefined()
  // The header stays on the body's first row.
  expect(await ui.find({ key: 'rewind' })).toBeDefined()
  await wheelAt($, 1000, 10)
  expect(await cueText(ui, 'history')).toEqual({ up: true, down: false })
  await ui.press({ key: 'history:up' })
  expect(await ui.find({ type: 'Text', text: 'Today' })).toBeDefined()
  expect(await cueText(ui, 'history')).toEqual({ up: false, down: true })
})

test('the wheel scrolls the History list under a fixed header, up to its end; ↑ or a new prompt brings it back up', async ($, on) => {
  const start = Date.now() - 60_000
  let history = Array.from({ length: 30 }, (_, i) => JSON.stringify({ display: `p${i}`, timestamp: start + i * 1000, sessionId: 'chat-1' })).join('\n')
  on('clock.now', () => ({ value: 0 }))
  on('env.get', () => ({ value: '/home/me' }))
  on('session.id', () => ({ value: 'chat-1' }))
  on('process.run', (_, e) => ran(isHistoryGrep(e.argv) ? history : ''))
  on('prompt.submit', (_, e) => ({ text: e.text }) as any)
  const ui = await $.ui.mount({ plugin: 'margin', surface: 'terminal', component: 'Pane', props, requestId: 'margin' })
  await ui.press({ key: 'History' })
  await ui.redraw()
  // The day line and 30 prompts in the rows under the header; the cues take
  // one each.
  const wheel = (by: number) =>
    $.ui.scroll({ component: 'Pane', requestId: 'margin', offset: 0, by, bodyRows: 20, contentRows: 20, origin: { kind: 'person' }, pointer: { column: 0, row: 11 } })

  expect(await ui.find({ type: 'Button', key: 'history:up' })).toBeUndefined()
  await wheel(5)
  expect(await ui.find({ type: 'Text', text: 'Today' })).toBeUndefined()
  expect(await ui.find({ key: 'jump:3' })).toBeUndefined()
  expect((await ui.find({ key: 'jump:4' }))?.text).toContain('p25')
  expect(await ui.find({ key: 'jump:20' })).toBeUndefined()
  expect(await ui.find({ key: 'rewind' })).toBeDefined()
  expect(await ui.find({ type: 'Button', key: 'history:up' })).toBeDefined()

  await wheel(100)
  expect(await ui.find({ key: 'jump:13' })).toBeUndefined()
  expect((await ui.find({ key: 'jump:29' }))?.text).toContain('p0')

  await ui.press({ key: 'history:up' })
  expect(await ui.find({ type: 'Text', text: 'Today' })).toBeDefined()
  expect(await ui.find({ type: 'Button', key: 'history:up' })).toBeUndefined()

  await wheel(3)
  history += `\n${JSON.stringify({ display: 'new', timestamp: start + 40_000, sessionId: 'chat-1' })}`
  await $.prompt.submit({ text: 'new', wait: false, origin: { kind: 'composer' } })
  await ui.drawn()
  expect(await ui.find({ type: 'Text', text: 'Today' })).toBeDefined()
  expect((await ui.find({ key: 'jump:0' }))?.text).toContain('new')
})

test('after a long jump, rows left on the old screen no longer stretch the lit range', async ($, on) => {
  resetScrollState()
  const start = Date.now() - 60_000
  const history = ['a', 'b', 'c']
    .map((display, i) => JSON.stringify({ display, timestamp: start + i * 10_000, sessionId: 'chat-1' }))
    .join('\n')
  const stamped: Record<string, number> = { 'old-1': start + 25_000, 'new-1': start + 15_000 }
  const clock = mock.clock(on, { now: 1_000_000 })
  on('ui.panes', () => ({ value: [{ id: 'margin', isPlaced: true }] }))
  on('env.get', () => ({ value: '/home/me' }))
  on('session.id', () => ({ value: 'chat-1' }))
  on('session.root', () => ({ value: '/proj' }))
  on('fs.read', () => ({ value: history }))
  on('session.messages', (_, e) => ({ value: e.as === 'api' ? [] : ['a', 'b', 'c'].map(text => ({ role: 'user' as const, text, toolUses: [] })) }))
  on('process.run', (_, e) => {
    if (isHistoryGrep(e.argv)) return ran(history)
    const stdout = Object.entries(stamped)
      .filter(([id]) => e.argv.join(' ').includes(id))
      .map(([id, at]) => `"uuid":"${id}","timestamp":"${new Date(at).toISOString()}"\n`)
      .join('')
    return { value: { exitCode: 0, stdout, stderr: '', isStdoutTruncated: false, isStderrTruncated: false } }
  })
  // Stands for the engine's own drawing of the row.
  on('ui.render', { component: 'UserMessage' }, () => ({ type: 'Text' as const, children: ['reply'] }))
  const reply = { text: 'a reply', origin: { kind: 'composer' as const }, isExpanded: false }
  const onScreen = { first: 0, last: 2, of: 3 }
  const mount = (requestId: string) =>
    $.ui.mount({ plugin: 'margin', surface: 'terminal', component: 'UserMessage', requestId, props: { ...reply, onScreen } })

  // The old screen's row sits on the newest prompt; the jump unmounts it without a word.
  const old = await mount('old-1')
  const ui = await $.ui.mount({ plugin: 'margin', surface: 'terminal', component: 'Pane', props, requestId: 'margin' })
  await ui.press({ key: 'History' })
  const color = async (text: string) => (await ui.find({ type: 'Text', text: new RegExp(`^${text}\\s*$`) }))?.props.color
  await clock.advance(50)
  const fresh = await mount('new-1')
  await clock.advance(210)
  await old.redraw({ ...reply, onScreen })
  await clock.advance(10)
  old.unmount()
  await clock.advance(300)

  expect(await color('b')).toBe('claude')
  expect(await color('c')).toBeUndefined()
  expect(await color('a')).toBeUndefined()
  await fresh.redraw({ ...reply, onScreen: null })
})

test('a moved row the chat file does not hold (a tool group) leaves the highlight where it is', async ($, on) => {
  resetScrollState()
  const start = Date.now() - 60_000
  const history = ['a', 'b', 'c']
    .map((display, i) => JSON.stringify({ display, timestamp: start + i * 10_000, sessionId: 'chat-1' }))
    .join('\n')
  let now = 1_000_000
  on('clock.now', () => ({ value: now }))
  on('env.get', () => ({ value: '/home/me' }))
  on('session.id', () => ({ value: 'chat-1' }))
  on('session.root', () => ({ value: '/proj' }))
  on('fs.read', () => ({ value: history }))
  on('session.messages', (_, e) => ({ value: e.as === 'api' ? [] : ['a', 'b', 'c'].map(text => ({ role: 'user' as const, text, toolUses: [] })) }))
  on('process.run', (_, e) => {
    if (isHistoryGrep(e.argv)) return ran(history)
    const stdout = e.argv.join(' ').includes('b-row') ? `"uuid":"b-row","timestamp":"${new Date(start + 15_000).toISOString()}"\n` : ''
    return { value: { exitCode: 0, stdout, stderr: '', isStdoutTruncated: false, isStderrTruncated: false } }
  })
  // Stands for the engine's own drawing of the row.
  on('ui.render', { component: 'UserMessage' }, () => ({ type: 'Text' as const, children: ['reply'] }))
  const reply = { text: 'a reply', origin: { kind: 'composer' as const }, isExpanded: false }
  const mount = (requestId: string) =>
    $.ui.mount({ plugin: 'margin', surface: 'terminal', component: 'UserMessage', requestId,
      props: { ...reply, onScreen: { first: 0, last: 2, of: 3 } } })

  const rows = [await mount('b-row')]
  now += 5_000
  rows.push(await mount('collapse-1'))
  const ui = await $.ui.mount({ plugin: 'margin', surface: 'terminal', component: 'Pane', props, requestId: 'margin' })
  await ui.press({ key: 'History' })
  const color = async (text: string) => (await ui.find({ type: 'Text', text: new RegExp(`^${text}\\s*$`) }))?.props.color

  expect(await color('b')).toBe('claude')
  expect(await color('c')).toBeUndefined()
  for (const row of rows) await row.redraw({ ...reply, onScreen: null })
})

// Three prompts 10 s apart; `stamped` says when the chat file wrote each row (by uuid or tool call id).
const inViewSetup = (on: Parameters<TestBody>[1], stamped: (start: number) => Record<string, number>, aborts?: (argv: readonly string[]) => boolean) => {
  const start = Date.now() - 60_000
  const history = ['a', 'b', 'c']
    .map((display, i) => JSON.stringify({ display, timestamp: start + i * 10_000, sessionId: 'chat-1' }))
    .join('\n')
  const clock = mock.clock(on, { now: 1_000_000 })
  on('ui.panes', () => ({ value: [{ id: 'margin', isPlaced: true }] }))
  const runs: (readonly string[])[] = []
  on('env.get', () => ({ value: '/home/me' }))
  on('session.id', () => ({ value: 'chat-1' }))
  on('session.root', () => ({ value: '/proj' }))
  on('fs.read', () => ({ value: history }))
  on('session.messages', (_, e) => ({ value: e.as === 'api' ? [] : ['a', 'b', 'c'].map(text => ({ role: 'user' as const, text, toolUses: [] })) }))
  on('process.run', (_, e) => {
    runs.push(e.argv)
    if (isHistoryGrep(e.argv)) return ran(history)
    if (aborts?.(e.argv)) throw new Error('margin: $.process.run(grep) aborted')
    const stdout = Object.entries(stamped(start))
      .filter(([id]) => e.argv.join(' ').includes(id))
      .map(([id, at]) => (id.startsWith('toolu_') ? `"id":"${id}","name":"Bash"},"uuid":"x","timestamp":"` : `"uuid":"${id}","timestamp":"`) + `${new Date(at).toISOString()}"\n`)
      .join('')
    return { value: { exitCode: 0, stdout, stderr: '', isStdoutTruncated: false, isStderrTruncated: false } }
  })
  // Stand for the engine's own drawing of the rows.
  on('ui.render', { component: 'UserMessage' }, () => ({ type: 'Text' as const, children: ['reply'] }))
  on('ui.render', { component: 'ToolGroup' }, () => ({ type: 'Text' as const, children: ['tools'] }))
  // `advance` moves the clock, firing the History redraw a move leaves pending.
  return { runs, advance: (ms: number) => clock.advance(ms) }
}
const reply = { text: 'a reply', origin: { kind: 'composer' as const }, isExpanded: false }

test('a tool group at the bottom of the screen lights its turn, found by its first call', async ($, on) => {
  resetScrollState()
  inViewSetup(on, start => ({ 'b-row': start + 15_000, toolu_c1: start + 25_000 }))
  const top = await $.ui.mount({ plugin: 'margin', surface: 'terminal', component: 'UserMessage', requestId: 'b-row',
    props: { ...reply, onScreen: { first: 4, last: 9, of: 10 } } })
  const call = { tool_use_id: 'toolu_c1', tool: 'Bash', input: {}, isRunning: false, isErrored: false, isInterrupted: false }
  const group = { calls: [call], isActive: false, isExpanded: false }
  const tools = await $.ui.mount({ plugin: 'margin', surface: 'terminal', component: 'ToolGroup', requestId: 'collapsed-toolu_c1',
    props: { ...group, onScreen: { first: 0, last: 0, of: 2 } } })
  const ui = await $.ui.mount({ plugin: 'margin', surface: 'terminal', component: 'Pane', props, requestId: 'margin' })
  await ui.press({ key: 'History' })
  const color = async (text: string) => (await ui.find({ type: 'Text', text: new RegExp(`^${text}\\s*$`) }))?.props.color

  expect(await color('c')).toBe('claude')
  expect(await color('b')).toBeUndefined()
  await top.redraw({ ...reply, onScreen: null })
  await tools.redraw({ ...group, onScreen: null })
})

test('a row still on screen counts after a move; one that left without a report does not', async ($, on) => {
  resetScrollState()
  const clock = inViewSetup(on, start => ({ 'b-top': start + 15_000, 'c-mid': start + 25_000 }))
  const mount = (requestId: string, first: number) =>
    $.ui.mount({ plugin: 'margin', surface: 'terminal', component: 'UserMessage', requestId,
      props: { ...reply, onScreen: { first, last: 9, of: 10 } } })
  const mid = await mount('c-mid', 0)
  const top = await mount('b-top', 3)
  await clock.advance(5_000)
  const ui = await $.ui.mount({ plugin: 'margin', surface: 'terminal', component: 'Pane', props, requestId: 'margin' })
  await ui.press({ key: 'History' })
  const color = async (text: string) => (await ui.find({ type: 'Text', text: new RegExp(`^${text}\\s*$`) }))?.props.color
  // The middle row moves; the top one goes without a report.
  await mid.redraw({ ...reply, onScreen: { first: 1, last: 9, of: 10 } })
  top.unmount()
  await clock.advance(300)

  expect(await color('c')).toBe('claude')
  expect(await color('b')).toBeUndefined()
  await mid.redraw({ ...reply, onScreen: null })
})

test('a row is looked up in the chat file once, not on every redraw', async ($, on) => {
  resetScrollState()
  const setup = inViewSetup(on, start => ({ 'b-once': start + 15_000 }))
  const row = await $.ui.mount({ plugin: 'margin', surface: 'terminal', component: 'UserMessage', requestId: 'b-once',
    props: { ...reply, onScreen: { first: 0, last: 2, of: 3 } } })
  const ui = await $.ui.mount({ plugin: 'margin', surface: 'terminal', component: 'Pane', props, requestId: 'margin' })
  await ui.press({ key: 'History' })
  const renders = setup.runs.filter(isHistoryGrep).length
  await setup.advance(5_000)
  // A real move: the pane redraws.
  await row.redraw({ ...reply, onScreen: { first: 1, last: 2, of: 3 } })
  await setup.advance(100)

  expect(setup.runs.filter(isHistoryGrep).length).toBeGreaterThan(renders)
  expect(setup.runs.filter(argv => argv.join(' ').includes('b-once')).length).toBe(1)
  await row.redraw({ ...reply, onScreen: null })
})

test('a row the chat file does not hold yet is looked for at most once a second', async ($, on) => {
  resetScrollState()
  // Mid-turn: the reply streaming in is on screen before the chat file holds it.
  const setup = inViewSetup(on, start => ({ 'b-row': start + 15_000 }))
  const mount = (requestId: string, first: number) =>
    $.ui.mount({ plugin: 'margin', surface: 'terminal', component: 'UserMessage', requestId,
      props: { ...reply, onScreen: { first, last: 9, of: 10 } } })
  const streaming = await mount('not-yet', 0)
  const row = await mount('b-row', 3)
  const ui = await $.ui.mount({ plugin: 'margin', surface: 'terminal', component: 'Pane', props, requestId: 'margin' })
  await ui.press({ key: 'History' })
  const looks = () => setup.runs.filter(argv => argv.join(' ').includes('not-yet')).length
  const first = looks()

  await row.redraw({ ...reply, onScreen: { first: 4, last: 9, of: 10 } })
  await setup.advance(100)
  expect(looks()).toBe(first)

  await setup.advance(1_000)
  await row.redraw({ ...reply, onScreen: { first: 3, last: 9, of: 10 } })
  await setup.advance(100)
  expect(looks()).toBe(first + 1)
  for (const one of [streaming, row]) await one.redraw({ ...reply, onScreen: null })
})

test('a row look a newer draw aborted is retried on the next draw, not a second later', async ($, on) => {
  resetScrollState()
  let aborted = 0
  const setup = inViewSetup(on, start => ({ 'b-abort': start + 15_000 }), argv => argv.join(' ').includes('b-abort') && aborted++ === 0)
  const row = await $.ui.mount({ plugin: 'margin', surface: 'terminal', component: 'UserMessage', requestId: 'b-abort',
    props: { ...reply, onScreen: { first: 0, last: 2, of: 3 } } })
  const ui = await $.ui.mount({ plugin: 'margin', surface: 'terminal', component: 'Pane', props, requestId: 'margin' })
  await ui.press({ key: 'History' })
  const color = async (text: string) => (await ui.find({ type: 'Text', text: new RegExp(`^${text}\\s*$`) }))?.props.color
  expect(aborted).toBe(1)

  await row.redraw({ ...reply, onScreen: { first: 1, last: 2, of: 3 } })
  await setup.advance(100)
  expect(await color('b')).toBe('claude')
  await row.redraw({ ...reply, onScreen: null })
})

test('a row growing below the screen, as a reply streams in, redraws nothing', async ($, on) => {
  resetScrollState()
  const setup = inViewSetup(on, start => ({ 'c-grow': start + 25_000 }))
  const row = await $.ui.mount({ plugin: 'margin', surface: 'terminal', component: 'UserMessage', requestId: 'c-grow',
    props: { ...reply, onScreen: { first: 0, last: 9, of: 10 } } })
  const ui = await $.ui.mount({ plugin: 'margin', surface: 'terminal', component: 'Pane', props, requestId: 'margin' })
  await ui.press({ key: 'History' })
  const renders = setup.runs.filter(isHistoryGrep).length
  await setup.advance(5_000)
  await row.redraw({ ...reply, onScreen: { first: 0, last: 9, of: 30 } })
  await setup.advance(100)

  expect(setup.runs.filter(isHistoryGrep).length).toBe(renders)
  await row.redraw({ ...reply, onScreen: null })
})

test('rows a jump left behind without a word are forgotten past a cap, oldest first', () => {
  const rows = new Map<string, number>()
  for (const id of ['a', 'b', 'c']) keepNewest(rows, id, 0, 2)
  expect([...rows.keys()]).toEqual(['b', 'c'])
  // A row reporting again is the newest.
  keepNewest(rows, 'b', 1, 2)
  keepNewest(rows, 'd', 0, 2)
  expect([...rows]).toEqual([['b', 1], ['d', 0]])
})

test('a clicked prompt stays lit until a move after its jump settles', () => {
  const prompts = [
    { display: 'c', timestamp: 30_000 },
    { display: 'b', timestamp: 20_000 },
    { display: 'a', timestamp: 10_000 },
  ]
  // Pinned to a, though b's turn is in view.
  expect(litPrompt(prompts, [25_000], { timestamp: 10_000 })).toBe(2)
  // A pin to a prompt the list no longer holds, or none: the one in view.
  expect(litPrompt(prompts, [25_000], { timestamp: 5 })).toBe(1)
  expect(litPrompt(prompts, [25_000])).toBe(1)
  expect(pinHolds({ after: 1_300 }, 1_300)).toBe(true)
  expect(pinHolds({ after: 1_300 }, 1_301)).toBe(false)
  expect(pinHolds(undefined, 0)).toBe(false)
})

test("a pin holds while its jump's rows keep moving, up to a cap, and drops at the first move after a pause", () => {
  // Landed at 1_000. The jump's rows report 100 ms apart, past the first 300 ms.
  const landed = { timestamp: 1, after: 1_300, limit: 1_600 }
  let pin = keepPin(landed, 1_100)
  for (const at of [1_200, 1_300, 1_400]) pin = keepPin(pin, at)
  expect(pin).toEqual({ timestamp: 1, after: 1_600, limit: 1_600 })
  // The rows stopped: a move after that is the reader's.
  expect(keepPin(pin, 1_601)).toBeUndefined()

  // The reader wheels on without a pause: the pin still drops past its cap.
  pin = landed
  for (const at of [1_100, 1_200, 1_300, 1_400, 1_500, 1_600]) pin = keepPin(pin, at)
  expect(pin).toBeDefined()
  expect(keepPin(pin, 1_700)).toBeUndefined()
})

test('a jump that finds nothing drops its pin: the turn on screen stays lit', async ($, on) => {
  resetScrollState()
  inViewSetup(on, start => ({ 'b-stay': start + 15_000 }))
  on('ui.toast', () => ({ value: undefined }))
  const row = await $.ui.mount({ plugin: 'margin', surface: 'terminal', component: 'UserMessage', requestId: 'b-stay',
    props: { ...reply, onScreen: { first: 0, last: 2, of: 3 } } })
  const ui = await $.ui.mount({ plugin: 'margin', surface: 'terminal', component: 'Pane', props, requestId: 'margin' })
  await ui.press({ key: 'History' })
  const color = async (text: string) => (await ui.find({ type: 'Text', text: new RegExp(`^${text}\\s*$`) }))?.props.color
  await ui.press({ key: 'jump:2' })
  // A move inside the settle: a pin left behind would still hold.
  await row.redraw({ ...reply, onScreen: { first: 1, last: 2, of: 3 } })

  expect(await color('b')).toBe('claude')
  expect(await color('a')).toBeUndefined()
  await row.redraw({ ...reply, onScreen: null })
})

test('the chat file is found by session id, whatever its folder is named', async ($, on) => {
  // A root over 200 characters gets a cut, hashed folder name; /cd moves the root.
  const file = '/home/me/.claude/projects/-a-root-cut-at-200-1x2y3z/chat-find.jsonl'
  const greps: (readonly string[])[] = []
  on('clock.now', () => ({ value: 1_000_000 }))
  on('env.get', (_, e) => ({ value: e.name === 'HOME' ? '/home/me' : undefined }))
  on('session.id', () => ({ value: 'chat-find' }))
  on('session.root', () => ({ value: '/somewhere/else' }))
  on('process.run', (_, e) => {
    if (isHistoryGrep(e.argv)) return ran(JSON.stringify({ display: 'go', timestamp: 1, sessionId: 'chat-find' }))
    if (e.argv[0] === 'find') return ran(`${file}\n`)
    greps.push(e.argv)
    return ran('')
  })
  on('ui.toast', () => ({ value: undefined }))

  const ui = await $.ui.mount({ plugin: 'margin', surface: 'terminal', component: 'Pane', props, requestId: 'margin' })
  await ui.press({ key: 'History' })
  await ui.press({ key: 'jump:0' })

  expect(greps.at(-1)?.at(-1)).toBe(file)
})

test('gone runs: a capped chat read leaves prompts older than it live and unmarked', () => {
  // The read holds only the newest 4096 entries: P1 fell outside it, not out of the chat.
  expect(gone(asPrompts('P3', 'P2', 'P1'), ['P2', 'P3'], ['P2', 'P3'], [], { chat: true, model: true })).toEqual([
    { isLive: true },
    { isLive: true },
    { isLive: true },
  ])
  // A capped model read draws no Compacted line where it ends.
  expect(gone(asPrompts('P3', 'P2', 'P1'), ['P1', 'P2', 'P3'], ['P3'], [], { chat: false, model: true })).toEqual([
    { isLive: true },
    { isLive: true },
    { isLive: true },
  ])
})

test('a prompt older than the newest 4096 chat entries is not drawn as gone', async ($, on) => {
  on('clock.now', () => ({ value: 0 }))
  const history = ['old', 'new']
    .map((display, i) => JSON.stringify({ display, timestamp: Date.now() - 2 + i, sessionId: 'chat-1' }))
    .join('\n')
  const filler = Array.from({ length: 4095 }, () => ({ role: 'assistant' as const, text: 'ok', toolUses: [] }))
  on('env.get', (_, e) => ({ value: e.name === 'HOME' ? '/home/me' : undefined }))
  on('session.id', () => ({ value: 'chat-1' }))
  on('fs.read', () => ({ value: history }))
  on('session.messages', (_, e) => ({
    value: e.as === 'api' ? [] : [...filler, { role: 'user' as const, text: 'new', toolUses: [] }],
  }))

  const ui = await $.ui.mount({ plugin: 'margin', surface: 'terminal', component: 'Pane', props, requestId: 'margin' })
  await ui.press({ key: 'History' })

  expect((await ui.find({ type: 'Text', text: /^old\s*$/ }))?.props.color).toBeUndefined()
  expect(await ui.find({ type: 'Text', text: 'Compacted' })).toBeUndefined()
})

test('a new session drops all but the newest 50 sessions of mid-turn notes', async ($, on) => {
  const keys = ['other', ...Array.from({ length: 60 }, (_, i) => `midTurn:s${i}`)]
  const deleted: string[] = []
  on('store.keys', () => ({ value: keys }))
  on('store.delete', (_, e) => {
    deleted.push(e.key)
    return { value: undefined }
  })
  on('command.register', (_, e) => ({ value: { command: e.name } }))
  on('session.start', (_, e) => ({ cwd: e.cwd }))

  await $.session.start({ cwd: '/proj', surface: null, isInteractive: false })

  // Keys come back in the order they were first set: the oldest sessions go.
  expect(deleted).toEqual(Array.from({ length: 10 }, (_, i) => `midTurn:s${i}`))
})

test('/margin runs at once, even while Claude is working', async ($, on) => {
  const registered: { name: string; immediate?: true }[] = []
  on('store.keys', () => ({ value: [] }))
  on('command.register', (_, e) => {
    registered.push(e)
    return { value: { command: e.name } }
  })
  on('session.start', (_, e) => ({ cwd: e.cwd }))

  await $.session.start({ cwd: '/proj', surface: null, isInteractive: false })

  expect(registered.find(command => command.name === 'margin')?.immediate).toBe(true)
})

const INTENT = 'mcp__margin__intent'
const REPORT = { wants: 'a third tab', take: { stance: 'concern', label: 'clear', why: 'small and scoped' }, steps: [{ text: 'spec', status: 'in_progress' }, { text: 'plan', status: 'pending' }] }
// History empty, the pane mounted on the Overview tab.
const intentPane = async ($: Parameters<TestBody>[0], on: Parameters<TestBody>[1], now?: () => number) => {
  noHistory(on, now)
  on('session.end', (_, e) => ({ sessionId: e.sessionId }) as any)
  on('turn.complete', (_, e) => ({ text: e.answer }) as any)
  const ui = await $.ui.mount({ plugin: 'margin', surface: 'terminal', component: 'Pane', props, requestId: 'margin' })
  return ui
}
const turnEnd = ($: Parameters<TestBody>[0], agentId?: string, reason = 'answer') =>
  $.turn.complete({ answer: '', durationMs: 1, isAborted: reason === 'aborted', turnId: 't1', reason, category: null, explanation: null, agentId } as any)

test("a tab taller than the body is cut at the pane's bottom: the pane does not scroll", async ($, on) => {
  const ui = await intentPane($, on)
  const steps = Array.from({ length: 30 }, (_, i) => ({ text: `step ${i}`, status: 'pending' }))
  await $.tool.call({ tool: INTENT, ...REPORT, steps } as any)
  await ui.drawn()
  const body = await ui.find({ key: 'body' })
  expect(body?.props.height).toBe(props.scroll.bodyRows - BAR_ROWS)
  expect(body?.props.overflow).toBe('hidden')
})

test("Claude's intent report draws on the Overview tab", async ($, on) => {
  const ui = await intentPane($, on)
  expect(await $.tool.call({ tool: INTENT, ...REPORT } as any)).toMatchObject({ result: 'ok' })
  await ui.drawn()
  expect(await stateText(ui)).toBe('· working')
  expect(await countText(ui)).toBe('0/2 steps')
  expect(await ui.find({ type: 'Text', text: 'a third tab' })).toBeDefined()
  expect(await ui.find({ type: 'Text', text: 'clear' })).toBeDefined()
  expect(await ui.find({ type: 'Text', text: /^PLAN$/ })).toBeDefined()
  expect(await ui.find({ type: 'Text', text: /^ASK$/ })).toBeDefined()
  // No TOPICS read yet: no divider to tie the report to a topic.
  expect(await ui.find({ key: 'now' })).toBeUndefined()
  expect(await ui.find({ type: 'Text', text: /^● $/, in: 'row:o:step:0' })).toBeDefined()
  expect(await ui.find({ type: 'Text', text: /^○ $/, in: 'row:o:step:1' })).toBeDefined()
  expect(await ui.find({ type: 'Text', text: /^spec$/, in: 'row:o:step:0' })).toBeDefined()
})

test("a subagent's intent report is answered but not drawn", async ($, on) => {
  const ui = await intentPane($, on)
  expect(await $.tool.call({ tool: INTENT, ...REPORT, agentId: 'a1' } as any)).toMatchObject({ result: 'ok' })
  await ui.drawn()
  expect(await ui.find({ type: 'Text', text: 'Nothing here yet' })).toBeDefined()
})

test("a main turn's end marks the report ended; a subagent's does not", async ($, on) => {
  const ui = await intentPane($, on)
  await $.tool.call({ tool: INTENT, ...REPORT } as any)
  await turnEnd($, 'a1')
  await ui.drawn()
  expect(await stateText(ui)).toBe('· working')
  await turnEnd($)
  await ui.drawn()
  expect(await stateText(ui)).toBe('✓ done')
  expect(await countText(ui)).toBe('2/2 steps')
  // Claude skips a report only to close its last steps: the answer closes them all.
  expect(await ui.find({ type: 'Text', text: /^✓ $/, in: 'row:o:step:0' })).toBeDefined()
  expect(await ui.find({ type: 'Text', text: /^✓ $/, in: 'row:o:step:1' })).toBeDefined()
  expect(await ui.find({ type: 'Text', text: /^[●○] $/, in: 'row:o:step:0' })).toBeUndefined()
  expect(await ui.find({ type: 'Text', text: /^[●○] $/, in: 'row:o:step:1' })).toBeUndefined()
})

test('a main turn that ends on a background agent waits on it, the steps kept open', async ($, on) => {
  let status = 'running'
  on('agent.list', () => ({ value: [{ id: 'a1', description: 'sleep', type: 'general-purpose', status }] }) as any)
  const ui = await intentPane($, on)
  await $.tool.call({ tool: INTENT, ...REPORT } as any)
  await turnEnd($)
  await ui.drawn()
  expect(await stateColor(ui)).toBe('planMode')
  expect(await countText(ui)).toBe('0/2 steps')
  status = 'completed'
  await turnEnd($)
  await ui.drawn()
  expect(await countText(ui)).toBe('2/2 steps')
})

test("an answer closes the steps past agents the turn does not wait on: a subagent's, a plugin's, a teammate, an idle one", async ($, on) => {
  const agent = { description: 'sleep', type: 'general-purpose', status: 'running' }
  const agents = [
    { ...agent, id: 'a1', parentId: 'a0' },
    { ...agent, id: 'a2', spawnedBy: 'primer' },
    { ...agent, id: 'a3', teammateId: 'ann@team' },
    { ...agent, id: 'a4', status: 'idle' },
  ]
  on('agent.list', () => ({ value: agents }) as any)
  const ui = await intentPane($, on)
  await $.tool.call({ tool: INTENT, ...REPORT } as any)
  await turnEnd($)
  await ui.drawn()
  expect(await countText(ui)).toBe('2/2 steps')
})

test('a turn that ends on a running agent with no report drops the ASK, TAKE and PLAN placeholders', async ($, on) => {
  on('agent.list', () => ({ value: [{ id: 'a1', description: 'sleep', type: 'general-purpose', status: 'running' }] }) as any)
  on('prompt.submit', (_, e) => ({ text: e.text }) as any)
  const ui = await intentPane($, on)
  await $.prompt.submit({ text: 'first thing', wait: false, origin: { kind: 'composer' } })
  await ui.drawn()
  expect(await ui.find({ type: 'Text', text: 'parsing the ask…' })).toBeDefined()
  await turnEnd($)
  await ui.drawn()
  expect(await stateText(ui)).toBe('•∙∙ waiting')
  expect(await ui.find({ type: 'Text', text: 'parsing the ask…' })).toBeUndefined()
  expect(await ui.find({ type: 'Text', text: 'sketching a route…' })).toBeUndefined()
})

test("a message typed mid-turn shows a parsing row under ASK until Claude's next full report; a ping keeps it", async ($, on) => {
  on('prompt.submit', (_, e) => ({ text: e.text }) as any)
  const ui = await intentPane($, on)
  await $.tool.call({ tool: INTENT, ...REPORT } as any)
  await $.prompt.submit({ text: 'also this', wait: false, turnId: 't1', origin: { kind: 'composer' } } as any)
  await ui.drawn()
  expect(await ui.find({ type: 'Text', text: 'parsing the new message…' })).toBeDefined()
  await $.tool.call({ tool: INTENT, now: 2 } as any)
  await ui.drawn()
  expect(await ui.find({ type: 'Text', text: 'parsing the new message…' })).toBeDefined()
  await $.tool.call({ tool: INTENT, ...REPORT, wants: 'a third tab; also this' } as any)
  await ui.drawn()
  expect(await ui.find({ type: 'Text', text: 'parsing the new message…' })).toBeUndefined()
})

test('a turn that ends before Claude reports again drops the mid-turn parsing row', async ($, on) => {
  on('prompt.submit', (_, e) => ({ text: e.text }) as any)
  const ui = await intentPane($, on)
  await $.tool.call({ tool: INTENT, ...REPORT } as any)
  await $.prompt.submit({ text: 'also this', wait: false, turnId: 't1', origin: { kind: 'composer' } } as any)
  await turnEnd($)
  await ui.drawn()
  expect(await ui.find({ type: 'Text', text: 'parsing the new message…' })).toBeUndefined()
})

test('an agent already running at the prompt holds that prompt\'s answer open too', async ($, on) => {
  let status = 'running'
  on('agent.list', () => ({ value: [{ id: 'a1', description: 'sleep', type: 'general-purpose', status }] }) as any)
  on('prompt.submit', (_, e) => ({ text: e.text }) as any)
  const ui = await intentPane($, on)
  await $.prompt.submit({ text: 'meanwhile', wait: false, origin: { kind: 'composer' } })
  await $.tool.call({ tool: INTENT, ...REPORT } as any)
  await turnEnd($)
  await ui.drawn()
  expect(await stateText(ui)).toBe('•∙∙ waiting')
  expect(await countText(ui)).toBe('0/2 steps')
  status = 'completed'
  await turnEnd($)
  await ui.drawn()
  expect(await countText(ui)).toBe('2/2 steps')
})

test("waiting counts the agents; an agent's result or a new prompt is work again", async ($, on) => {
  const agent = { description: 'sleep', type: 'general-purpose', status: 'running' }
  on('agent.list', () => ({ value: [{ ...agent, id: 'a1' }, { ...agent, id: 'a2' }] }) as any)
  on('prompt.submit', (_, e) => ({ text: e.text }) as any)
  const ui = await intentPane($, on)
  await $.tool.call({ tool: INTENT, ...REPORT } as any)
  await turnEnd($)
  await ui.drawn()
  expect(await stateText(ui)).toBe('•∙∙ waiting')
  await $.prompt.submit({ text: '<task-notification>', wait: false, origin: { kind: 'task-notification' } })
  await ui.drawn()
  expect(await stateText(ui)).toBe('· working')
  await turnEnd($)
  await $.prompt.submit({ text: 'meanwhile', wait: false, origin: { kind: 'composer' } })
  await ui.drawn()
  expect(await ui.find({ type: 'Text', text: /^◌ / })).toBeUndefined()
})

test('a turn with no report that ends on an agent waits on it too, then is done', async ($, on) => {
  let status = 'running'
  on('agent.list', () => ({ value: [{ id: 'a1', description: 'sleep', type: 'general-purpose', status }] }) as any)
  on('prompt.submit', (_, e) => ({ text: e.text }) as any)
  const ui = await intentPane($, on)
  await $.prompt.submit({ text: 'sleep in the background', wait: false, origin: { kind: 'composer' } })
  await turnEnd($)
  await ui.drawn()
  expect(await stateColor(ui)).toBe('planMode')
  expect(await stateText(ui)).not.toBe('◐ planning')
  await $.prompt.submit({ text: '<task-notification>', wait: false, origin: { kind: 'task-notification' } })
  status = 'completed'
  await turnEnd($)
  await ui.drawn()
  expect(await stateText(ui)).toBe('✓ done')
})

test("waiting after an answered report shows none of that report's steps", async ($, on) => {
  let agents: unknown[] = []
  on('agent.list', () => ({ value: agents }) as any)
  on('prompt.submit', (_, e) => ({ text: e.text }) as any)
  const ui = await intentPane($, on)
  await $.tool.call({ tool: INTENT, ...REPORT } as any)
  await turnEnd($)
  await $.prompt.submit({ text: 'sleep in the background', wait: false, origin: { kind: 'composer' } })
  agents = [{ id: 'a1', description: 'sleep', type: 'general-purpose', status: 'running' }]
  await turnEnd($)
  await ui.drawn()
  expect(await stateText(ui)).toBe('•∙∙ waiting')
  expect(await countText(ui)).toBeUndefined()
  expect(await stateText(ui)).not.toBe('◐ planning')
  expect(await colorOf(ui, 'a third tab')).toBe('#808080')
})

test('a now ping while waiting on agents is work again', async ($, on) => {
  on('agent.list', () => ({ value: [{ id: 'a1', description: 'sleep', type: 'general-purpose', status: 'running' }] }) as any)
  const ui = await intentPane($, on)
  await $.tool.call({ tool: INTENT, ...REPORT } as any)
  await turnEnd($)
  await $.tool.call({ tool: INTENT, now: 2 } as any)
  await ui.drawn()
  expect(await stateText(ui)).toBe('· working')
})

test('done shows how long the turn took and the time it ended, not the time of the report', async ($, on) => {
  let at = 4_348_000
  on('prompt.submit', (_, e) => ({ text: e.text }) as any)
  const ui = await intentPane($, on, () => at)
  await $.prompt.submit({ text: 'hi', wait: false, origin: { kind: 'composer' } })
  await $.tool.call({ tool: INTENT, ...REPORT } as any)
  at = 4_600_000
  await turnEnd($)
  await ui.drawn()
  expect(await middle(ui)).toEqual({ lead: 'in', counter: '4m 12s', clock: clock(4_600_000), clockColor: '#8da6c2' })
})

test('stopped leads its counter with after', async ($, on) => {
  let at = 1_000_000
  on('prompt.submit', (_, e) => ({ text: e.text }) as any)
  const ui = await intentPane($, on, () => at)
  await $.prompt.submit({ text: 'hi', wait: false, origin: { kind: 'composer' } })
  await $.tool.call({ tool: INTENT, ...REPORT } as any)
  at = 1_130_000
  await turnEnd($, undefined, 'aborted')
  await ui.drawn()
  expect(await middle(ui)).toMatchObject({ lead: 'after', counter: '2m 10s', clock: clock(1_130_000) })
})

test('a restored report that ended before this turn began has no middle group', async ($, on) => {
  let at = 1_000_000
  on('prompt.submit', (_, e) => ({ text: e.text }) as any)
  const ui = await intentPane($, on, () => at)
  await $.tool.call({ tool: INTENT, ...REPORT } as any)
  await turnEnd($)
  at = 2_000_000
  await $.prompt.submit({ text: 'hi', wait: false, origin: { kind: 'composer' } })
  await turnEnd($, undefined, 'aborted')
  await ui.drawn()
  expect(await stateText(ui)).toBe('✓ done')
  expect(await middle(ui)).toBeUndefined()
})

test('a live counter reads the turn from the typed prompt, a background result does not restart it', async ($, on) => {
  let at = 1_000_000
  on('prompt.submit', (_, e) => ({ text: e.text }) as any)
  const ui = await intentPane($, on, () => at)
  await $.prompt.submit({ text: 'hi', wait: false, origin: { kind: 'composer' } })
  await $.tool.call({ tool: INTENT, ...REPORT } as any)
  at = 1_083_000
  await $.prompt.submit({ text: '<task-notification>', wait: false, origin: { kind: 'task-notification' } })
  await ui.drawn()
  expect(await middle(ui)).toEqual({ lead: 'for', counter: '1m 23s' })
})

test('a turn a skill command starts counts from its own submit', async ($, on) => {
  let at = 1_000_000
  on('prompt.submit', (_, e) => ({ text: e.text }) as any)
  const ui = await intentPane($, on, () => at)
  await $.prompt.submit({ text: 'hi', wait: false, origin: { kind: 'composer' } })
  await $.tool.call({ tool: INTENT, ...REPORT } as any)
  await turnEnd($)
  at = 2_000_000
  await $.prompt.submit({ text: '/review', wait: false, origin: { kind: 'composer' }, command: { name: 'review', args: '' } } as any)
  await $.tool.call({ tool: INTENT, ...REPORT } as any)
  at = 2_004_000
  await ui.drawn()
  expect(await middle(ui)).toEqual({ lead: 'for', counter: '4s' })
})

test('the footer glyph steps a frame each tick', async ($, on) => {
  on('prompt.submit', (_, e) => ({ text: e.text }) as any)
  const ui = await intentPane($, on)
  await $.prompt.submit({ text: 'hi', wait: false, origin: { kind: 'composer' } })
  await ui.drawn()
  await ui.resize({ columns: 44, rows: 1, in: 'footer-row' })
  expect(await stateText(ui)).toBe('◐ planning')
  await ui.advance(120)
  expect(await stateText(ui)).toBe('◓ planning')
  await ui.advance(240)
  expect(await stateText(ui)).toBe('◒ planning')
})

test('the footer counter keeps counting on its own between redraws', async ($, on) => {
  let at = 1_000_000
  on('prompt.submit', (_, e) => ({ text: e.text }) as any)
  const ui = await intentPane($, on, () => at)
  await $.prompt.submit({ text: 'hi', wait: false, origin: { kind: 'composer' } })
  await $.tool.call({ tool: INTENT, ...REPORT } as any)
  await ui.drawn()
  expect((await middle(ui))?.counter).toBe('0s')
  await ui.advance(5040)
  expect((await middle(ui))?.counter).toBe('5s')
  at = 1_065_000
  await $.prompt.submit({ text: '<task-notification>', wait: false, origin: { kind: 'task-notification' } })
  await ui.drawn()
  expect((await middle(ui))?.counter).toBe('1m 5s')
})

test('the middle group is left out when it would touch the left or right text', async ($, on) => {
  let at = 1_000_000
  on('prompt.submit', (_, e) => ({ text: e.text }) as any)
  const ui = await intentPane($, on, () => at)
  await $.prompt.submit({ text: 'hi', wait: false, origin: { kind: 'composer' } })
  await $.tool.call({ tool: INTENT, ...REPORT } as any)
  await ui.drawn()
  expect(await middle(ui, 44)).toBeDefined()
  expect(await middle(ui, 24)).toBeUndefined()
})

test('duration reads compact units, seconds kept', () => {
  expect([0, 4_000, 83_000, 3_599_000, 3_600_000, 4_512_000].map(duration)).toEqual(['0s', '4s', '1m 23s', '59m 59s', '1h 0m 0s', '1h 15m 12s'])
})

test('an interrupted turn keeps the steps as Claude left them', async ($, on) => {
  const ui = await intentPane($, on)
  await $.tool.call({ tool: INTENT, ...REPORT } as any)
  await turnEnd($, undefined, 'aborted')
  await ui.drawn()
  expect(await stateText(ui)).toBe('■ stopped')
  expect(await ui.find({ type: 'Text', text: /^● $/, in: 'row:o:step:0' })).toBeDefined()
})

test('/clear empties the report', async ($, on) => {
  const ui = await intentPane($, on)
  await $.tool.call({ tool: INTENT, ...REPORT } as any)
  await $.session.end({ reason: 'clear', sessionId: 'chat-1' } as any)
  await ui.drawn()
  expect(await ui.find({ type: 'Text', text: 'Nothing here yet' })).toBeDefined()
})

test("the next prompt swaps an answered report for placeholders, not a stopped one", async ($, on) => {
  mock.clock(on)
  on('env.get', () => ({ value: '/home/me' }))
  on('session.id', () => ({ value: 'chat-1' }))
  on('fs.read', () => ({ value: '' }))
  on('turn.complete', (_, e) => ({ text: e.answer }) as any)
  on('prompt.submit', (_, e) => ({ text: e.text }) as any)
  const ui = await $.ui.mount({ plugin: 'margin', surface: 'terminal', component: 'Pane', props, requestId: 'margin' })
  await $.tool.call({ tool: INTENT, ...REPORT } as any)
  await turnEnd($, undefined, 'aborted')
  await $.prompt.submit({ text: 'go on', wait: false, origin: { kind: 'composer' } })
  await ui.drawn()
  expect(await stateText(ui)).toBe('■ stopped')
  await turnEnd($)
  await $.prompt.submit({ text: 'next', wait: false, origin: { kind: 'composer' } })
  await ui.drawn()
  expect(await stateText(ui)).toBe('◐ planning')
  expect((await footerTexts(ui)).some(t => t.text === '░/░ steps')).toBe(true)
  for (const text of ['parsing the ask…', 'forming an opinion…', 'sketching a route…']) expect(await ui.find({ type: 'Text', text })).toBeDefined()
  expect(await ui.find({ type: 'Text', text: 'a third tab' })).toBeUndefined()
  expect(await ui.find({ key: 'o:step:0' })).toBeUndefined()
})

test("placeholders wait for Claude's next report: a ping leaves them, an answer without a report drops them", async ($, on) => {
  on('prompt.submit', (_, e) => ({ text: e.text }) as any)
  const ui = await intentPane($, on)
  await $.tool.call({ tool: INTENT, ...REPORT } as any)
  await turnEnd($)
  await $.prompt.submit({ text: 'next', wait: false, origin: { kind: 'composer' } })
  await $.tool.call({ tool: INTENT, now: 2 } as any)
  await ui.drawn()
  expect((await footerTexts(ui)).some(t => t.text === '░/░ steps')).toBe(true)
  expect(await ui.find({ type: 'Text', text: 'sketching a route…' })).toBeDefined()
  await turnEnd($)
  await ui.drawn()
  expect(await stateText(ui)).toBe('✓ done')
  expect(await ui.find({ type: 'Text', text: 'a third tab' })).toBeUndefined()
  await $.prompt.submit({ text: 'again', wait: false, origin: { kind: 'composer' } })
  await $.tool.call({ tool: INTENT, ...REPORT, wants: 'a fourth tab' } as any)
  await ui.drawn()
  expect((await footerTexts(ui)).some(t => t.text === '░/░ steps')).toBe(false)
  expect(await colorOf(ui, 'a fourth tab')).toBeUndefined()
})

test('a prompt shows planning… until Claude reports', async ($, on) => {
  on('prompt.submit', (_, e) => ({ text: e.text }) as any)
  const ui = await intentPane($, on)
  await $.prompt.submit({ text: 'hi', wait: false, origin: { kind: 'composer' } })
  await ui.drawn()
  expect(await stateText(ui)).toBe('◐ planning')
  expect((await footerTexts(ui)).some(t => t.text === '░/░ steps')).toBe(true)
  await $.tool.call({ tool: INTENT, ...REPORT } as any)
  await ui.drawn()
  expect(await stateText(ui)).toBe('· working')
  expect((await footerTexts(ui)).some(t => t.text === '░/░ steps')).toBe(false)
  expect(await countText(ui)).toBe('0/2 steps')
})

test("waiting holds USED with taking stock…, shows ◐ planning… and ░/░ steps, and swaps when the report lands", async ($, on) => {
  on('prompt.submit', (_, e) => ({ text: e.text }) as any)
  on('tool.call', () => ({ result: {} }) as any)
  const ui = await intentPane($, on)
  await $.tool.call({ tool: INTENT, ...REPORT } as any)
  await $.tool.call({ tool: 'Read', file_path: '/proj/old.ts' } as any)
  await turnEnd($)
  await $.prompt.submit({ text: 'next', wait: false, origin: { kind: 'composer' } })
  await $.tool.call({ tool: 'Read', file_path: '/proj/new.ts' } as any)
  await ui.drawn()
  expect(await stateColor(ui)).toBe('claude')
  expect((await footerTexts(ui)).find(t => t.text === '░/░ steps' && t.props.color)?.props.color).toBe('#808080')
  expect(await stateText(ui)).not.toBe('· working')
  expect(await usedPiece(ui, 'files', /old\.ts/)).toBeUndefined()
  expect(await colorOf(ui, /^USED/)).toBe('#9d7cd8')
  expect(await colorOf(ui, 'taking stock…')).toBe('#808080')
  expect(await inFooter(ui, '░░░░░')).toBeUndefined()
  expect(await usedPiece(ui, 'files', /new\.ts/)).toBeUndefined()
  await $.tool.call({ tool: INTENT, ...REPORT, wants: 'a fourth tab' } as any)
  await ui.drawn()
  expect(await usedPiece(ui, 'files', /old\.ts/)).toBeUndefined()
  expect(await usedPiece(ui, 'files', /^new\.ts$/)).toBeDefined()
  expect(await ui.find({ type: 'Text', text: 'taking stock…' })).toBeUndefined()
})
// A Text inside the footer Client, which a plain find in the body does not reach.
const inFooter = async (ui: any, text: string) => {
  await ui.resize({ columns: 53, rows: 2, in: 'footer-row' })
  return ui.find({ type: 'Text', text, in: 'footer-row' })
}
test("with Bursar on, waiting holds the meter row with its skeleton, the report swaps in the meters, and a stop before the next report brings last turn's meters back", async ($, on) => {
  let t = 60_000
  let total = '0.40'
  paletteHost(on, JSON.stringify({ experimental: { bursar: true } }), '', () => t)
  on('process.run', (_, e) => ran(e.argv.some(a => a.endsWith('cost-trace.mjs')) ? `total list $${total}` : ''))
  on('prompt.submit', (_, e) => ({ text: e.text }) as any)
  on('tool.call', () => ({ result: {} }) as any)
  on('turn.complete', (_, e) => ({ text: e.answer }) as any)
  await paletteStart($)
  const ui = await $.ui.mount({ plugin: 'margin', surface: 'terminal', component: 'Pane', props, requestId: 'margin' })
  await $.tool.call({ tool: INTENT, ...REPORT } as any)
  await turnEnd($)
  await $.prompt.submit({ text: 'next', wait: false, origin: { kind: 'composer' } })
  await ui.drawn()
  expect((await inFooter(ui, '░░░░░'))?.props.color).toBe('#808080')
  t = 120_000
  await $.tool.call({ tool: INTENT, ...REPORT, wants: 'a fourth tab', estimate: { usd: 1, min: 5 } } as any)
  await ui.drawn()
  expect([await inFooter(ui, '░░░░░'), !!(await inFooter(ui, 'time '))]).toEqual([undefined, true])
  await turnEnd($)
  t = 180_000
  total = '0.90'
  await $.prompt.submit({ text: 'again', wait: false, origin: { kind: 'composer' } })
  await turnEnd($, undefined, 'aborted')
  await ui.drawn()
  // Last turn ran from 60 s to 120 s and cost $0.40, not the stopped turn's $0.90 or a negative time.
  expect([!!(await inFooter(ui, '1m 00s')), !!(await inFooter(ui, '$0.40'))]).toEqual([true, true])
})
test('with Bursar on, no draw between the writes of a submit or a stop before the report drops the stacked footer', async ($, on) => {
  let t = 60_000
  let watch = false
  const plain: string[] = []
  const now: { intent?: any; turnStart?: number } = {}
  paletteHost(on, JSON.stringify({ experimental: { bursar: true } }), '', () => t)
  on('process.run', (_, e) => ran(e.argv.some(a => a.endsWith('cost-trace.mjs')) ? 'total list $0.40' : ''))
  on('prompt.submit', (_, e) => ({ text: e.text }) as any)
  on('tool.call', () => ({ result: {} }) as any)
  on('turn.complete', (_, e) => ({ text: e.answer }) as any)
  // The engine redraws after each write a draw read; the draw drops the meters for a report that ended before the turn began (tab-overview.tsx:471).
  on('state.set', (_, e, next) => {
    if (e.key === 'intent' || e.key === 'turnStart') now[e.key] = e.value as any
    if (watch && now.intent?.ended && now.intent.estimate && now.intent.at < now.turnStart!) plain.push(e.key)
    return next(e)
  })
  await paletteStart($)
  await $.ui.mount({ plugin: 'margin', surface: 'terminal', component: 'Pane', props, requestId: 'margin' })
  await $.prompt.submit({ text: 'next', wait: false, origin: { kind: 'composer' } })
  await $.tool.call({ tool: INTENT, ...REPORT, estimate: { usd: 1, min: 5 } } as any)
  await turnEnd($)
  t = 120_000
  watch = true
  await $.prompt.submit({ text: 'again', wait: false, origin: { kind: 'composer' } })
  await turnEnd($, undefined, 'aborted')
  watch = false
  expect(plain).toEqual([])
})
test("a spend refresh still running when a stop restores last turn's spend leaves it standing", async ($, on) => {
  const clock = mock.clock(on, { now: 60_000 })
  let release: (() => void) | null | undefined
  // paletteHost without its clock.now, which the mock clock answers.
  on('env.get', () => ({ value: '/home/me' }))
  on('session.id', () => ({ value: 'chat-1' }))
  on('fs.read', (_, e) => ({ value: e.path === '/home/me/claudzilla.json' ? JSON.stringify({ experimental: { bursar: true } }) : '' }))
  on('store.keys', () => ({ value: [] }))
  on('command.register', (_, e) => ({ value: { command: e.name } }))
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('ui.toast', () => ({ value: undefined }))
  on('process.run', (_, e) => {
    if (!e.argv.some(a => a.endsWith('cost-trace.mjs'))) return ran('')
    // Held: the 30 s refresh during the stopped turn answers only after the stop.
    return release === null ? new Promise(done => (release = () => done(ran('total list $0.90')))) : ran('total list $0.40')
  })
  on('prompt.submit', (_, e) => ({ text: e.text }) as any)
  on('tool.call', () => ({ result: {} }) as any)
  on('turn.complete', (_, e) => ({ text: e.answer }) as any)
  await paletteStart($)
  const ui = await $.ui.mount({ plugin: 'margin', surface: 'terminal', component: 'Pane', props, requestId: 'margin' })
  await $.prompt.submit({ text: 'next', wait: false, origin: { kind: 'composer' } })
  await $.tool.call({ tool: INTENT, ...REPORT, estimate: { usd: 1, min: 5 } } as any)
  await turnEnd($)
  await clock.advance(5_000)
  await $.prompt.submit({ text: 'again', wait: false, origin: { kind: 'composer' } })
  release = null
  await clock.advance(30_000)
  await turnEnd($, undefined, 'aborted')
  release!()
  await clock.settle()
  await ui.drawn()
  expect(!!(await inFooter(ui, '$0.40'))).toBe(true)
})
test('Bursar off at session start but on by the next prompt holds the meter row with its skeleton', async ($, on) => {
  let config = '{}'
  on('clock.now', () => ({ value: 0 }))
  on('env.get', () => ({ value: '/home/me' }))
  on('session.id', () => ({ value: 'chat-1' }))
  on('fs.read', (_, e) => ({ value: e.path === '/home/me/claudzilla.json' ? config : '' }))
  on('store.keys', () => ({ value: [] }))
  on('command.register', (_, e) => ({ value: { command: e.name } }))
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('prompt.submit', (_, e) => ({ text: e.text }) as any)
  await paletteStart($)
  const ui = await $.ui.mount({ plugin: 'margin', surface: 'terminal', component: 'Pane', props, requestId: 'margin' })
  config = JSON.stringify({ experimental: { bursar: true } })
  await $.prompt.submit({ text: 'hi', wait: false, origin: { kind: 'composer' } })
  await ui.drawn()
  expect((await inFooter(ui, '░░░░░'))?.props.color).toBe('#808080')
})
const stackedSteps = (done: number, total: number) => Array.from({ length: total }, (_, i) => ({ text: `step ${i}`, status: i < done ? 'completed' : 'pending' }))
const stackedReport = { ...REPORT, steps: stackedSteps(3, 5), estimate: { usd: 14, min: 240 } }
// A 4 minute estimate, for the tests that read the time figure in seconds.
const quickReport = { ...stackedReport, estimate: { usd: 14, min: 4 } }
const sendPrompt = ($: Parameters<TestBody>[0]) => $.prompt.submit({ text: 'hi', wait: false, origin: { kind: 'composer' } } as any)
// Bursar on, the clock `now()`, and the cost-trace run answering `spend` (readSpend, register.tsx:331).
const bursarPane = async ($: Parameters<TestBody>[0], on: Parameters<TestBody>[1], now: () => number, spend = 'total list $10.08', paneProps: any = props) => {
  paletteHost(on, JSON.stringify({ experimental: { bursar: true } }), '', now)
  on('prompt.submit', (_, e) => ({ text: e.text }) as any)
  on('tool.call', () => ({ result: {} }) as any)
  on('turn.complete', (_, e) => ({ text: e.answer }) as any)
  on('process.run', (_, e) => ran(e.argv.some(a => a.endsWith('cost-trace.mjs')) ? spend : ''))
  await paletteStart($)
  return $.ui.mount({ plugin: 'margin', surface: 'terminal', component: 'Pane', props: paneProps, requestId: 'margin' })
}
const leaves = (n: any): string[] => (n.children ?? []).flatMap((c: any) => (typeof c === 'string' ? [c] : leaves(c)))
// The rule drawn over the footer; the pane's own top rule and the hidden wide rail hold a ┬ too.
const footerRule = async (ui: any) => {
  return leaves(await ui.find({ key: 'footer' }))[0] as string
}
// One string per footer row; row i is the Box keyed `footer-row-i` (Step 3).
const footerRows = async (ui: any, columns = 53, rows = 2) => {
  await ui.resize({ columns, rows, in: 'footer-row' })
  const out: string[] = []
  const boxes = await ui.findAll({ type: 'Box', in: 'footer-row' })
  // `in` takes a Client key only, so a row is the keyed Box inside the one Client.
  for (let i = 0; i < rows; i++) out.push(leaves(boxes.find((b: any) => b.props.key === `footer-row-${i}`)).join(''))
  return out
}

test('with Bursar on, the footer stacks: state and steps left, cost and time bars right', async ($, on) => {
  let at = 1_000_000
  const ui = await bursarPane($, on, () => at)
  await sendPrompt($)
  at += 178 * 60_000
  await $.tool.call({ tool: INTENT, ...stackedReport } as any)
  await ui.drawn()
  const [a, b] = await footerRows(ui)
  expect([a.length, b.length]).toEqual([53, 53])
  expect(a).toMatch(/^. working │ cost  ▰{15}▱{6}  \$10\.08 \/ \$14$/)
  expect(b).toMatch(/^3\/5 steps │ time  ▰{16}▱{5}  2h 58m \/ 4h $/)
  expect(`${a}${b}`).not.toMatch(/~|due|over/)
})
test('the stacked time figure ticks while the turn runs, then freezes at the turn end with no clock', async ($, on) => {
  let at = 1_000_000
  const ui = await bursarPane($, on, () => at)
  await sendPrompt($)
  at += 42_000
  await $.tool.call({ tool: INTENT, ...quickReport } as any)
  await ui.drawn()
  expect((await footerRows(ui))[1]).toContain('42.0s / 4m')
  await ui.advance(2400)
  expect((await footerRows(ui))[1]).toMatch(/44\.\ds \/ 4m/)
  at += 8_000
  await turnEnd($)
  await ui.drawn()
  await ui.advance(5000)
  const ended = await footerRows(ui)
  expect(ended[1]).toContain('50.0s / 4m')
  expect(ended.join('')).not.toMatch(/ at /)
})
test("the rule's ┬ sits over the divider, also with a two-digit step count", async ($, on) => {
  const ui = await bursarPane($, on, () => 1_000_000)
  await sendPrompt($)
  await $.tool.call({ tool: INTENT, ...stackedReport } as any)
  await ui.drawn()
  const rule = () => footerRule(ui)
  const [, b] = await footerRows(ui)
  expect([(await rule()).indexOf('┬'), b.indexOf('│')]).toEqual([11, 10]) // 3/5 steps: left column 9 wide
  await $.tool.call({ tool: INTENT, ...stackedReport, steps: stackedSteps(10, 12) } as any)
  await ui.drawn()
  const [, c] = await footerRows(ui)
  expect([(await rule()).indexOf('┬'), c.indexOf('│')]).toEqual([13, 12]) // 10/12 steps: left column 11 wide
})
test('an estimate with no turn start keeps one footer row and no ┬; the turn start brings two rows back', async ($, on) => {
  const ui = await bursarPane($, on, () => 1_000_000)
  await $.tool.call({ tool: INTENT, ...stackedReport } as any)
  await ui.drawn()
  expect(await footerRule(ui)).not.toContain('┬')
  await sendPrompt($)
  await $.tool.call({ tool: INTENT, ...stackedReport } as any)
  await ui.drawn()
  expect(await footerRule(ui)).toContain('┬')
})
test('waiting with no estimate yet: skeleton meters right, ░/░ steps left, faint', async ($, on) => {
  const ui = await bursarPane($, on, () => 1_000_000)
  await sendPrompt($)
  await ui.drawn()
  const [a, b] = await footerRows(ui)
  expect(a.trimEnd()).toMatch(/^◐ planning │ cost  ▱+  ░░░░░ \/ ░░░$/)
  expect(b.trimEnd()).toMatch(/^░\/░ steps  │ time  ▱+  ░░░░░ \/ ░░░$/)
  for (const text of ['cost  ', '▱', '░░░░░', ' / ░░░']) expect((await ui.find({ type: 'Text', text, in: 'footer-row' }))?.props.color).toBe('#808080')
})
test('a short pane keeps both footer rows', async ($, on) => {
  const ui = await bursarPane($, on, () => 1_000_000, 'total list $10.08', { ...props, scroll: { offset: 0, bodyRows: 12 } })
  await sendPrompt($)
  await $.tool.call({ tool: INTENT, ...stackedReport } as any)
  await ui.drawn()
  expect((await footerRows(ui)).length).toBe(2)
})
test('waiting on a background agent: row two left is blank and the time bar keeps ticking', async ($, on) => {
  let at = 1_000_000
  on('agent.list', () => ({ value: [{ id: 'a1', description: 'sleep', type: 'general-purpose', status: 'running' }] }) as any)
  const ui = await bursarPane($, on, () => at)
  await sendPrompt($)
  at += 60_000
  await $.tool.call({ tool: INTENT, ...quickReport } as any)
  await turnEnd($)
  await ui.drawn()
  const [, b] = await footerRows(ui)
  expect([b.slice(0, 11).trim(), b.includes('1m 00s / 4m')]).toEqual(['', true])
  await ui.advance(2400)
  expect((await footerRows(ui))[1]).toContain('1m 02s / 4m')
})
test('a stacked pane narrower than the left column keeps its rule as wide as the pane', async ($, on) => {
  const ui = await bursarPane($, on, () => 1_000_000, 'total list $10.08', { ...props, bodyColumns: 14 })
  await sendPrompt($)
  await $.tool.call({ tool: INTENT, ...stackedReport } as any)
  await ui.drawn()
  expect((await footerRule(ui)).length).toBe(14)
})
test('no spend read: the cost row reads — / $14 with no bar, and the time bar keeps its length', async ($, on) => {
  let at = 1_000_000
  const ui = await bursarPane($, on, () => at, 'total list n/a')
  await sendPrompt($)
  at += 178 * 60_000
  await $.tool.call({ tool: INTENT, ...stackedReport } as any)
  await ui.drawn()
  const [a, b] = await footerRows(ui)
  expect([a.endsWith('— / $14'), a.includes('▰') || a.includes('▱'), /time  ▰{16}▱{5}  2h 58m \/ 4h $/.test(b)]).toEqual([true, false, true])
})

test('USED holds no placeholder on a first prompt or after a turn that used nothing', async ($, on) => {
  on('prompt.submit', (_, e) => ({ text: e.text }) as any)
  const ui = await intentPane($, on)
  await $.prompt.submit({ text: 'hi', wait: false, origin: { kind: 'composer' } })
  await ui.drawn()
  expect(await ui.find({ type: 'Text', text: 'sketching a route…' })).toBeDefined()
  expect(await ui.find({ type: 'Text', text: 'taking stock…' })).toBeUndefined()
  await $.tool.call({ tool: INTENT, ...REPORT } as any)
  await turnEnd($)
  await $.prompt.submit({ text: 'next', wait: false, origin: { kind: 'composer' } })
  await ui.drawn()
  expect(await ui.find({ type: 'Text', text: 'sketching a route…' })).toBeDefined()
  expect(await ui.find({ type: 'Text', text: 'taking stock…' })).toBeUndefined()
})

test('USED holds no placeholder in a pane too short for USED', async ($, on) => {
  on('prompt.submit', (_, e) => ({ text: e.text }) as any)
  on('tool.call', () => ({ result: {} }) as any)
  noHistory(on)
  on('turn.complete', (_, e) => ({ text: e.answer }) as any)
  const ui = await $.ui.mount({ plugin: 'margin', surface: 'terminal', component: 'Pane', props: { ...props, scroll: { offset: 0, bodyRows: 9 } }, requestId: 'margin' })
  await $.tool.call({ tool: INTENT, ...REPORT } as any)
  await $.tool.call({ tool: 'Read', file_path: '/proj/old.ts' } as any)
  await turnEnd($)
  await $.prompt.submit({ text: 'next', wait: false, origin: { kind: 'composer' } })
  await ui.drawn()
  expect(await ui.find({ type: 'Text', text: 'sketching a route…' })).toBeDefined()
  expect(await ui.find({ type: 'Text', text: 'taking stock…' })).toBeUndefined()
})

test("a stopped turn that used something keeps its own USED, not last turn's", async ($, on) => {
  on('prompt.submit', (_, e) => ({ text: e.text }) as any)
  on('tool.call', () => ({ result: {} }) as any)
  const ui = await intentPane($, on)
  await $.tool.call({ tool: INTENT, ...REPORT } as any)
  await $.tool.call({ tool: 'Read', file_path: '/proj/old.ts' } as any)
  await turnEnd($)
  await $.prompt.submit({ text: 'next', wait: false, origin: { kind: 'composer' } })
  await $.tool.call({ tool: 'Read', file_path: '/proj/new.ts' } as any)
  await turnEnd($, undefined, 'aborted')
  await ui.drawn()
  expect(await ui.find({ type: 'Text', text: 'a third tab' })).toBeDefined()
  expect(await usedPiece(ui, 'files', /^new\.ts$/)).toBeDefined()
  expect(await usedPiece(ui, 'files', /old\.ts/)).toBeUndefined()
})

test("a turn stopped before its report brings last turn's report and USED back", async ($, on) => {
  on('prompt.submit', (_, e) => ({ text: e.text }) as any)
  on('tool.call', () => ({ result: {} }) as any)
  const ui = await intentPane($, on)
  await $.tool.call({ tool: INTENT, ...REPORT } as any)
  await $.tool.call({ tool: 'Read', file_path: '/proj/old.ts' } as any)
  await turnEnd($)
  await $.prompt.submit({ text: 'next', wait: false, origin: { kind: 'composer' } })
  await ui.drawn()
  expect(await ui.find({ type: 'Text', text: 'a third tab' })).toBeUndefined()
  await turnEnd($, undefined, 'aborted')
  await ui.drawn()
  expect(await ui.find({ type: 'Text', text: 'a third tab' })).toBeDefined()
  expect(await stateText(ui)).toBe('✓ done')
  expect(await usedPiece(ui, 'files', /^old\.ts$/)).toBeDefined()
  expect(await ui.find({ type: 'Text', text: 'parsing the ask…' })).toBeUndefined()
})

test('a turn that ends without a report shows done', async ($, on) => {
  on('prompt.submit', (_, e) => ({ text: e.text }) as any)
  const ui = await intentPane($, on)
  await $.prompt.submit({ text: 'hi', wait: false, origin: { kind: 'composer' } })
  await turnEnd($)
  await ui.drawn()
  expect(await stateText(ui)).toBe('✓ done')
})

test('a turn interrupted before a report shows nothing', async ($, on) => {
  on('prompt.submit', (_, e) => ({ text: e.text }) as any)
  const ui = await intentPane($, on)
  await $.prompt.submit({ text: 'hi', wait: false, origin: { kind: 'composer' } })
  await turnEnd($, undefined, 'aborted')
  await ui.drawn()
  expect(await ui.find({ type: 'Text', text: 'Nothing here yet' })).toBeDefined()
})

test("a background task's result carries the report on: kept, its ping moves the steps", async ($, on) => {
  on('prompt.submit', (_, e) => ({ text: e.text }) as any)
  const ui = await intentPane($, on)
  await $.tool.call({ tool: INTENT, ...REPORT } as any)
  await turnEnd($)
  await $.prompt.submit({ text: '<task-notification>', wait: false, origin: { kind: 'task-notification' } })
  await $.tool.call({ tool: INTENT, now: 2 } as any)
  await ui.drawn()
  expect(await ui.find({ type: 'Text', text: 'a third tab' })).toBeDefined()
  expect(await stateText(ui)).toBe('· working')
  expect(await countText(ui)).toBe('1/2 steps')
  expect(await ui.find({ type: 'Text', text: /^● $/, in: 'row:o:step:1' })).toBeDefined()
})

// The tools the panel registers, and the rule the intent tool's description carries.
const registered = async ($: Parameters<TestBody>[0], on: Parameters<TestBody>[1]) => {
  const tools: string[] = []
  const described: string[] = []
  on('store.keys', () => ({ value: [] }))
  on('command.register', (_, e) => ({ value: { command: e.name } }))
  on('tool.register', (_, e) => {
    tools.push(e.name)
    described.push(e.description)
    return { value: { tool: `mcp__margin__${e.name}` } } as any
  })
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  await $.session.start({ cwd: '/proj', surface: null, isInteractive: false })
  return { tools, rule: described[0] }
}

test('the intent tool and its rule are in place by default', async ($, on) => {
  const { tools, rule } = await registered($, on)
  expect(tools).toEqual(['intent'])
  expect(rule).toContain(`Call the \`${INTENT}\` tool`)
  expect(rule).toContain('kebab-case')
})

test('intent off: no tool, no rule', { options: { intent: false } }, async ($, on) => {
  const { tools, rule } = await registered($, on)
  expect(tools).toEqual([])
  expect(rule).toBeUndefined()
})

test('intent off: a prompt shows no planning…, and its end no done', { options: { intent: false } }, async ($, on) => {
  on('prompt.submit', (_, e) => ({ text: e.text }) as any)
  const ui = await intentPane($, on)
  await $.prompt.submit({ text: 'next', wait: false, origin: { kind: 'composer' } })
  await ui.drawn()
  expect(await stateText(ui)).toBeUndefined()
  await turnEnd($)
  await ui.drawn()
  expect(await stateText(ui)).toBeUndefined()
})

const usedWrites = async ($: Parameters<TestBody>[0], on: Parameters<TestBody>[1]) => {
  let writes = 0
  on('state.set', (_, e, next) => {
    if (e.key === 'used') writes++
    return next(e)
  })
  on('tool.call', () => ({ result: {} }) as any)
  await $.tool.call({ tool: 'Read', file_path: '/r/a.ts' } as any)
  return writes
}

test('a Read call is recorded in USED', async ($, on) => {
  expect(await usedWrites($, on)).toBeGreaterThan(0)
})

test('intent off: USED records nothing, since it never draws', { options: { intent: false } }, async ($, on) => {
  expect(await usedWrites($, on)).toBe(0)
})

test("the intent tool's chat rows draw nothing", async ($, on) => {
  for (const component of ['ToolUse', 'ToolResult'] as const) {
    const ui = await $.ui.mount({ plugin: 'margin', surface: 'terminal', component, props: { tool_use_id: 'u1', tool: INTENT, input: REPORT, isRunning: false, isErrored: false, isInterrupted: false, output: 'ok' }, requestId: 'u1' } as any)
    expect(await ui.find({ type: 'Text' })).toBeUndefined()
  }
})


test('parseTopics: every bullet line, no cap', () => {
  expect(parseTopics('Here you go:\n- Intent tab\n• model choice\n* shipping\n- a\n- b')).toEqual(['Intent tab', 'model choice', 'shipping', 'a', 'b'])
  expect(parseTopics('no bullets')).toEqual([])
})

const TOPICS = '- Intent tab for the panel\n- shipping the branch'
// This chat's prompts in the history file, Opus answering `reply(n)`, the pane open.
// The hosts a TOPICS read needs, the pane open; `asks` records each Opus request.
const overviewHosts = (on: Parameters<TestBody>[1], reply: (n: number) => unknown = () => ({ isAnswered: true, text: TOPICS, usage: {} }), typed = ['add an intent tab', 'ship it'], isPlaced = true, sent: string[] = []) => {
  const clock = mock.clock(on)
  on('env.get', () => ({ value: '/home/me' }))
  const chat = { id: 'chat-1' }
  on('session.id', () => ({ value: chat.id }))
  on('fs.read', () => ({ value: '' }))
  // Read per call, so a test can push a prompt between reads.
  const lines = () => typed.map((display, i) => JSON.stringify({ display, timestamp: i + 1, sessionId: 'chat-1' }))
  const chatFile = '/home/me/.claude/projects/-proj/chat-1.jsonl'
  // projects/ as a link, as a second config dir sharing one has it: find without -H skips it.
  const found = (argv: readonly string[]) => (argv.includes('-H') ? `${chatFile}\n` : '')
  on('process.run', (_, e) =>
    ran(isHistoryGrep(e.argv) ? lines().join('\n') : e.argv[0] === 'find' ? found(e.argv) : e.argv.at(-1) === chatFile && e.argv.includes('"asUser":true') && e.argv.includes('"kind":"peer"') ? sent.join('\n') : ''),
  )
  const pane = { isOpen: true }
  on('ui.panes', () => ({ value: pane.isOpen ? [{ id: 'margin', isPlaced }] : [] }) as any)
  on('prompt.submit', (_, e) => ({ text: e.text }) as any)
  on('session.end', (_, e) => ({ sessionId: e.sessionId }) as any)
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('store.keys', () => ({ value: [] }))
  on('command.register', (_, e) => ({ value: { command: e.name } }))
  on('tool.register', (_, e) => ({ value: { tool: `mcp__margin__${e.name}` } }) as any)
  const asks: { model: string; prompt: string }[] = []
  on('model.complete', (_, e) => {
    const value = reply(asks.push(e as any))
    return (value instanceof Promise ? value.then(answer => ({ value: answer })) : { value }) as any
  })
  return { clock, asks, pane, chat }
}
// Mounted on History, so a test picks Overview when its read should start.
const overviewPane = async ($: Parameters<TestBody>[0], on: Parameters<TestBody>[1], reply?: (n: number) => unknown, typed?: string[]) => {
  const { clock, asks } = overviewHosts(on, reply, typed)
  const ui = await $.ui.mount({ plugin: 'margin', surface: 'terminal', component: 'Pane', props, requestId: 'margin' })
  await ui.press({ key: 'History' })
  return { ui, clock, asks }
}
const send = ($: Parameters<TestBody>[0], text: string) => $.prompt.submit({ text, wait: false, origin: { kind: 'composer' } })

test('a session starting with the pane open reads TOPICS on the default tab', async ($, on) => {
  const { clock, asks } = overviewHosts(on)
  const ui = await $.ui.mount({ plugin: 'margin', surface: 'terminal', component: 'Pane', props, requestId: 'margin' })
  await $.session.start({ source: 'startup', cwd: '/home/me' } as any)
  await clock.settle()
  await ui.drawn()
  expect(asks).toHaveLength(1)
  expect(await ui.find({ type: 'Text', text: 'shipping the branch' })).toBeDefined()
})

// An in-session /resume ends the old chat but starts no session: the resumed chat's TOPICS read once its id is in.
test('a /resume in the session reads TOPICS once the resumed id is in', async ($, on) => {
  const { clock, asks, chat } = overviewHosts(on)
  chat.id = 'chat-0'
  await $.ui.mount({ plugin: 'margin', surface: 'terminal', component: 'Pane', props, requestId: 'margin' })
  await $.session.end({ reason: 'resume', sessionId: 'chat-0' } as any)
  await clock.advance(1000)
  expect(asks).toHaveLength(0)
  chat.id = 'chat-1'
  await clock.advance(100)
  await clock.settle()
  expect(asks).toHaveLength(1)
})

// The session's own open places the pane: a read before it found none and never ran.
test('a session opening the pane itself reads TOPICS', async ($, on) => {
  const { clock, asks, pane } = overviewHosts(on)
  pane.isOpen = false
  on('ui.open', () => {
    pane.isOpen = true
    return { value: { isPlaced: true } } as any
  })
  // Live, the start's timers fire while it waits on the engine.
  on('store.get', async () => (await clock.settle(), { value: undefined }))
  await $.ui.mount({ plugin: 'margin', surface: 'terminal', component: 'Pane', props, requestId: 'margin' })
  await $.session.start({ source: 'resume', cwd: '/home/me', surface: 'terminal', isInteractive: true } as any)
  await clock.settle()
  expect(pane.isOpen).toBe(true)
  expect(asks).toHaveLength(1)
})

// Opened at start on a narrow terminal, the pane waits undrawn: nobody sees TOPICS, so no Opus request.
test('a pane waiting for room reads no TOPICS', async ($, on) => {
  const { clock, asks } = overviewHosts(on, undefined, undefined, false)
  await $.ui.mount({ plugin: 'margin', surface: 'terminal', component: 'Pane', props, requestId: 'margin' })
  await $.session.start({ source: 'startup', cwd: '/home/me' } as any)
  await send($, 'ship it')
  await clock.settle()
  expect(asks).toHaveLength(0)
})

test('TOPIC shows the newest topic only; show all lists every topic, newest lit', async ($, on) => {
  const { ui, clock, asks } = await overviewPane($, on)
  await ui.press({ key: 'Overview' })
  await clock.settle()
  await ui.drawn()
  expect(asks).toHaveLength(1)
  expect(asks[0]!.model).toBe('opus')
  expect((asks[0] as any).maxTokens).toBeGreaterThanOrEqual(2000)
  expect(asks[0]!.prompt.indexOf('add an intent tab')).toBeLessThan(asks[0]!.prompt.indexOf('ship it'))
  expect(await ui.find({ type: 'Text', text: 'TOPIC' })).toBeDefined()
  expect(await colorOf(ui, 'shipping the branch')).toBeUndefined()
  expect(await ui.find({ type: 'Text', text: 'Intent tab for the panel' })).toBeUndefined()
  expect(await colorOf(ui, 'show all')).toBe('claude')
  await ui.press({ key: 'o:topics:all' })
  expect(await ui.find({ type: 'Text', text: 'TOPICS' })).toBeDefined()
  expect(await ui.find({ type: 'Text', text: '2 total' })).toBeDefined()
  expect((await textsUnder(ui, 'modal')).filter(t => /^(Intent tab for the panel|shipping the branch)$/.test(t.text)).map(t => [t.text, t.color])).toEqual([['shipping the branch', 'claude'], ['Intent tab for the panel', undefined]])
})

test('wrapLines packs words as Text wraps them, a long word split', () => {
  expect(wrapLines('aa bb cc', 5)).toEqual(['aa bb', 'cc'])
  expect(wrapLines('abcdefghij', 4)).toEqual(['abcd', 'efgh', 'ij'])
  expect(wrapLines('a\nb', 10)).toEqual(['a', 'b'])
})

test('one topic hides show all', async ($, on) => {
  const { ui, clock } = await overviewPane($, on, () => ({ isAnswered: true, text: '- only one', usage: {} }))
  await ui.press({ key: 'Overview' })
  await clock.settle()
  await ui.drawn()
  expect(await ui.find({ type: 'Text', text: 'only one' })).toBeDefined()
  expect(await ui.find({ key: 'o:topics:all' })).toBeUndefined()
})

test('a long topic wraps in the modal, │ down its later lines', async ($, on) => {
  const long = 'wrapping words '.repeat(6).trim()
  const { ui, clock } = await overviewPane($, on, () => ({ isAnswered: true, text: `- short one\n- ${long}`, usage: {} }))
  await ui.press({ key: 'Overview' })
  await clock.settle()
  await ui.press({ key: 'o:topics:all' })
  expect(await colorOf(ui, /^ ├ $/)).toBe('promptBorder')
  expect(await colorOf(ui, /^ │ $/)).toBe('promptBorder')
  expect(await colorOf(ui, /^ └ $/)).toBe('promptBorder')
  expect((await textsUnder(ui, 'modal')).filter(t => /^wrapping/.test(t.text)).length).toBeGreaterThan(1)
})

test('a topics read shows its words on the SESSION and TOPIC headers; SESSION and the topic stay lit', async ($, on) => {
  let answer: (value: unknown) => void = () => undefined
  const { ui, clock } = await overviewPane($, on, n => (n === 1 ? { isAnswered: true, text: SUMMED, usage: {} } : new Promise(resolve => (answer = resolve))))
  await ui.press({ key: 'Overview' })
  await clock.settle()
  await send($, 'next thing')
  await clock.advance(0)
  await ui.drawn()
  expect((await textsUnder(ui, 'sessionHead')).map(t => t.text)).toEqual(['SESSION', 'skimming the story so far…'])
  expect((await textsUnder(ui, 'topicHead')).map(t => t.text)).toEqual(['TOPIC', 'naming the thread…'])
  expect(await colorOf(ui, 'Built the intent tab, then shipped it.')).toBeUndefined()
  expect(await colorOf(ui, 'shipping the branch')).toBeUndefined()
  answer({ isAnswered: false, reason: 'api-error', usage: {} })
  await clock.settle()
  await ui.drawn()
  expect(await colorOf(ui, 'update failed')).toBe('#808080')
  expect((await textsUnder(ui, 'sessionHead')).map(t => t.text)).toEqual(['SESSION', 'update failed'])
  expect(await colorOf(ui, 'shipping the branch')).toBeUndefined()
})

test('a report under TOPIC sits below a plain rule', async ($, on) => {
  const { ui, clock } = await overviewPane($, on)
  await ui.press({ key: 'Overview' })
  await clock.settle()
  await $.tool.call({ tool: INTENT, ...REPORT } as any)
  await ui.drawn()
  expect(await ui.find({ key: 'now' })).toBeUndefined()
  expect(await ui.find({ key: 'topicRule' })).toBeDefined()
  expect(await ui.find({ type: 'Text', text: 'a third tab' })).toBeDefined()
})

test('TOPICS re-reads after a prompt only while the Overview tab shows', async ($, on) => {
  const { ui, clock, asks } = await overviewPane($, on)
  await send($, 'next thing')
  await clock.settle()
  expect(asks).toHaveLength(0)
  await ui.press({ key: 'Overview' })
  await clock.settle()
  expect(asks).toHaveLength(1)
  await send($, 'another thing')
  await clock.settle()
  expect(asks).toHaveLength(2)
  await $.prompt.submit({ text: '/compact', wait: false, origin: { kind: 'composer' }, command: { name: 'compact', args: '' } } as any)
  await clock.settle()
  expect(asks).toHaveLength(2)
  await $.prompt.submit({ text: '<task-notification>', wait: false, origin: { kind: 'task-notification' } })
  await clock.settle()
  expect(asks).toHaveLength(2)
})

test('TOPICS reads a prompt that starts with a path, not a command', async ($, on) => {
  const { ui, clock, asks } = await overviewPane($, on, undefined, ['/tmp/shot.png why is this cut', '/compact'])
  await ui.press({ key: 'Overview' })
  await clock.settle()
  expect(asks[0]!.prompt).toContain('/tmp/shot.png why is this cut')
  expect(asks[0]!.prompt).not.toContain('/compact')
})

test('TOPICS reads a slash command that carries an ask, and re-reads on its submit', async ($, on) => {
  const { ui, clock, asks } = await overviewPane($, on, undefined, ['/blueprint add CSV export', '/compact'])
  await ui.press({ key: 'Overview' })
  await clock.settle()
  expect(asks[0]!.prompt).toContain('- /blueprint add CSV export')
  expect(asks[0]!.prompt).not.toContain('/compact')
  await $.prompt.submit({ text: '/blueprint add a dark theme', wait: false, origin: { kind: 'composer' }, command: { name: 'blueprint', args: 'add a dark theme' } } as any)
  await clock.settle()
  expect(asks).toHaveLength(2)
  // /resume moves to another chat: a read on its submit would find the old one.
  await $.prompt.submit({ text: '/resume other', wait: false, origin: { kind: 'composer' }, command: { name: 'resume', args: 'other' } } as any)
  await clock.settle()
  expect(asks).toHaveLength(2)
})

// A mod's prompt sent as the user (primer's handoff) lands in the chat file only, not in the history file.
test('TOPICS reads a prompt a mod sent as the user from the chat file', async ($, on) => {
  const handoff = `# Handoff from chat-0\n\nWritten 2026-11-16. Its transcript: ${'x'.repeat(300)}\n\n## Where we were\n\nWatch CI on PR #321\n\n${'y'.repeat(4000)}\n\n## User's ask\n\nadd a dark theme`
  const rows = [
    { type: 'user', isMeta: true, origin: { kind: 'plugin', name: 'primer' }, timestamp: '2026-11-16T08:45:51Z', message: { content: '<command-name>/clear</command-name>' } },
    { type: 'user', origin: { kind: 'plugin', name: 'primer', asUser: true }, timestamp: '2026-11-16T08:45:52Z', message: { content: handoff } },
  ].map(row => JSON.stringify(row))
  const { clock, asks } = overviewHosts(on, undefined, ['add an intent tab'], true, rows)
  const ui = await $.ui.mount({ plugin: 'margin', surface: 'terminal', component: 'Pane', props, requestId: 'margin' })
  await ui.press({ key: 'History' })
  await ui.press({ key: 'Overview' })
  await clock.settle()
  expect(asks).toHaveLength(1)
  // Typed and sent prompts in time order; the ask moved ahead of the note, inside the cap.
  expect(asks[0]!.prompt).toMatch(/- add an intent tab\n- add a dark theme # Handoff from chat-0 .*Watch CI on PR #321/)
  expect(asks[0]!.prompt).not.toContain('/clear')
})

// The submit hook runs before the chat file holds the row: a sent-only chat (primer's handoff) found nothing and never read again.
test('TOPICS rereads a submitted prompt that reaches the chat file late', async ($, on) => {
  const sent: string[] = []
  const { clock, asks } = overviewHosts(on, undefined, [], true, sent)
  const ui = await $.ui.mount({ plugin: 'margin', surface: 'terminal', component: 'Pane', props, requestId: 'margin' })
  await ui.press({ key: 'History' })
  await ui.press({ key: 'Overview' })
  await send($, 'add a dark theme')
  await clock.advance(10)
  expect(asks).toHaveLength(0)
  sent.push(JSON.stringify({ type: 'user', origin: { kind: 'plugin', name: 'primer', asUser: true }, timestamp: '2026-11-16T08:45:52Z', message: { content: 'add a dark theme' } }))
  await clock.advance(1000)
  await clock.settle()
  expect(asks).toHaveLength(1)
  expect(asks[0]!.prompt).toContain('- add a dark theme')
})

// A session another session drives holds no typed prompt: its tasks come in as peer messages.
test('TOPICS reads a peer message by its body', async ($, on) => {
  const sent: string[] = []
  const { clock, asks } = overviewHosts(on, undefined, [], true, sent)
  const ui = await $.ui.mount({ plugin: 'margin', surface: 'terminal', component: 'Pane', props, requestId: 'margin' })
  await ui.press({ key: 'History' })
  await ui.press({ key: 'Overview' })
  const origin = { kind: 'peer', name: 'claudzilla-0a', body: 'carry out the guide plan' }
  await $.prompt.submit({ text: 'Another Claude session sent a message: carry out the guide plan', wait: false, isMeta: true, origin } as any)
  await clock.advance(10)
  expect(asks).toHaveLength(0)
  sent.push(JSON.stringify({ type: 'user', isMeta: true, origin, timestamp: '2026-11-22T07:10:52Z', message: { content: 'Another Claude session sent a message: carry out the guide plan' } }))
  await clock.advance(1000)
  await clock.settle()
  expect(asks).toHaveLength(1)
  expect(asks[0]!.prompt).toContain('- carry out the guide plan')
  expect(asks[0]!.prompt).not.toContain('Another Claude session')
})

// A session with prompts of its own gets peer messages as reports back: they start no read and stay out of TOPICS.
test('TOPICS skips peer messages in a session with its own prompts', async ($, on) => {
  const peer = (body: string, extra = {}) => JSON.stringify({ type: 'user', isMeta: true, origin: { kind: 'peer', name: 'claudzilla-0a', body, ...extra }, timestamp: '2026-11-22T07:10:52Z', message: { content: body } })
  const sent = [peer('please rebase onto release/1.9')]
  const { clock, asks } = overviewHosts(on, undefined, ['add an intent tab'], true, sent)
  const ui = await $.ui.mount({ plugin: 'margin', surface: 'terminal', component: 'Pane', props, requestId: 'margin' })
  await ui.press({ key: 'History' })
  await ui.press({ key: 'Overview' })
  await clock.settle()
  expect(asks).toHaveLength(1)
  await $.prompt.submit({ text: 'done, PR #5 merged', wait: false, isMeta: true, origin: { kind: 'peer', name: 'claudzilla-0a', body: 'done, PR #5 merged' } } as any)
  await clock.advance(1000)
  await clock.settle()
  expect(asks).toHaveLength(1)
  expect(asks[0]!.prompt).not.toContain('rebase onto')
})

test('TOPICS skips a subagent report and cuts a long peer message as a typed prompt', async ($, on) => {
  const peer = (body: string, extra = {}) => JSON.stringify({ type: 'user', isMeta: true, origin: { kind: 'peer', name: 'claudzilla-0a', body, ...extra }, timestamp: '2026-11-22T07:10:52Z', message: { content: body } })
  const { clock, asks } = overviewHosts(on, undefined, [], true, [peer('group 1 report', { senderTaskId: 'a1' }), peer(`ship it ${'z'.repeat(500)}`)])
  const ui = await $.ui.mount({ plugin: 'margin', surface: 'terminal', component: 'Pane', props, requestId: 'margin' })
  await ui.press({ key: 'History' })
  await ui.press({ key: 'Overview' })
  await clock.settle()
  expect(asks).toHaveLength(1)
  expect(asks[0]!.prompt).not.toContain('group 1 report')
  expect(asks[0]!.prompt).toContain(`- ship it ${'z'.repeat(292)}`)
  expect(asks[0]!.prompt).not.toContain('z'.repeat(293))
})

test('TOPICS reads a handoff through a symlinked projects folder', async ($, on) => {
  const handoff = JSON.stringify({ type: 'user', origin: { kind: 'plugin', name: 'primer', asUser: true }, timestamp: '2026-11-22T05:18:42Z', message: { content: 'review both branches' } })
  const { clock, asks } = overviewHosts(on, undefined, [], true, [handoff])
  const ui = await $.ui.mount({ plugin: 'margin', surface: 'terminal', component: 'Pane', props, requestId: 'margin' })
  await ui.press({ key: 'History' })
  await ui.press({ key: 'Overview' })
  await clock.settle()
  expect(asks).toHaveLength(1)
  expect(asks[0]!.prompt).toContain('- review both branches')
})

test('a failed TOPICS read keeps the topics and says why', async ($, on) => {
  const { ui, clock, asks } = await overviewPane($, on, n => (n === 1 ? { isAnswered: true, text: TOPICS, usage: {} } : { isAnswered: false, reason: 'api-error', usage: {} }))
  await ui.press({ key: 'Overview' })
  await clock.settle()
  await send($, 'next thing')
  await clock.settle()
  await ui.drawn()
  // Only a timeout retries.
  expect(asks).toHaveLength(2)
  expect(await ui.find({ type: 'Text', text: 'update failed' })).toBeDefined()
  expect(await ui.find({ type: 'Text', text: 'shipping the branch' })).toBeDefined()
})

test('a timed-out TOPICS read retries once', async ($, on) => {
  const aborted = { isAnswered: false, reason: 'aborted', usage: {} }
  const { ui, clock, asks } = await overviewPane($, on, n => (n === 1 ? aborted : { isAnswered: true, text: TOPICS, usage: {} }))
  await ui.press({ key: 'Overview' })
  await clock.settle()
  await ui.drawn()
  expect(asks).toHaveLength(2)
  expect(await ui.find({ type: 'Text', text: 'shipping the branch' })).toBeDefined()
})

test('a TOPICS read that times out twice stops', async ($, on) => {
  const { ui, clock, asks } = await overviewPane($, on, () => ({ isAnswered: false, reason: 'aborted', usage: {} }))
  await ui.press({ key: 'Overview' })
  await clock.settle()
  expect(asks).toHaveLength(2)
})

test('a timed-out TOPICS read that a newer read replaced does not retry', async ($, on) => {
  let abort: (value: unknown) => void = () => undefined
  const { ui, clock, asks } = await overviewPane($, on, n => (n === 1 ? new Promise(resolve => (abort = resolve)) : { isAnswered: true, text: TOPICS, usage: {} }))
  await ui.press({ key: 'Overview' })
  await clock.advance(0)
  await send($, 'next thing')
  await clock.settle()
  expect(asks).toHaveLength(2)
  abort({ isAnswered: false, reason: 'aborted', usage: {} })
  await clock.settle()
  expect(asks).toHaveLength(2)
})

test('the first topics read holds SESSION and TOPIC rows with faint words', async ($, on) => {
  let answer: (value: unknown) => void = () => undefined
  const { ui, clock } = await overviewPane($, on, () => new Promise(resolve => (answer = resolve)))
  await ui.press({ key: 'Overview' })
  await clock.advance(0)
  await ui.drawn()
  expect((await textsUnder(ui, 'sessionHead')).map(t => t.text)).toEqual(['SESSION'])
  expect(await ui.find({ type: 'Text', text: 'skimming the story so far…' })).toBeDefined()
  expect(await ui.find({ type: 'Text', text: 'naming the thread…' })).toBeDefined()
  expect(await ui.find({ type: 'Text', text: 'Nothing here yet' })).toBeUndefined()
  answer({ isAnswered: true, text: SUMMED, usage: {} })
  await clock.settle()
  await ui.drawn()
  expect(await ui.find({ type: 'Text', text: 'skimming the story so far…' })).toBeUndefined()
  expect(await ui.find({ type: 'Text', text: 'naming the thread…' })).toBeUndefined()
  expect(await ui.find({ type: 'Text', text: 'shipping the branch' })).toBeDefined()
})

test('a first prompt with no report holds ASK, TAKE and PLAN under SESSION and TOPIC, while they still load', async ($, on) => {
  const { ui, clock } = await overviewPane($, on, () => new Promise(() => undefined))
  await ui.press({ key: 'Overview' })
  await clock.advance(0)
  await send($, 'first thing')
  await clock.advance(0)
  await ui.drawn()
  expect(await ui.find({ type: 'Text', text: 'skimming the story so far…' })).toBeDefined()
  expect(await ui.find({ type: 'Text', text: 'parsing the ask…' })).toBeDefined()
  expect(await ui.find({ type: 'Text', text: 'forming an opinion…' })).toBeDefined()
  expect(await ui.find({ type: 'Text', text: 'sketching a route…' })).toBeDefined()
  await $.tool.call({ tool: INTENT, ...REPORT } as any)
  await ui.drawn()
  expect(await ui.find({ type: 'Text', text: 'parsing the ask…' })).toBeUndefined()
  expect(await ui.find({ type: 'Text', text: 'forming an opinion…' })).toBeUndefined()
  expect(await ui.find({ type: 'Text', text: 'sketching a route…' })).toBeUndefined()
})

test('/clear empties TOPICS', async ($, on) => {
  const { ui, clock } = await overviewPane($, on)
  await ui.press({ key: 'Overview' })
  await clock.settle()
  await $.session.end({ reason: 'clear', sessionId: 'chat-1' } as any)
  await ui.drawn()
  expect(await ui.find({ type: 'Text', text: 'Nothing here yet' })).toBeDefined()
})

test('/clear with TOPICS open closes it: the rows act again and the next read brings no modal back', async ($, on) => {
  on('tool.call', () => ({ result: {} }) as any)
  const { ui, clock } = await overviewPane($, on)
  await ui.press({ key: 'Overview' })
  await clock.settle()
  await ui.press({ key: 'o:topics:all' })
  await $.session.end({ reason: 'clear', sessionId: 'chat-1' } as any)
  await clock.settle()
  await $.tool.call({ tool: INTENT, ...REPORT } as any)
  await ui.drawn()
  expect(await ui.find({ type: 'Box', key: 'modal' })).toBeUndefined()
  expect(await cardBox(ui, 'o:step:0')).toBeDefined()
  await send($, 'next thing')
  await clock.settle()
  await ui.drawn()
  expect(await ui.find({ type: 'Text', text: 'shipping the branch' })).toBeDefined()
  expect(await ui.find({ type: 'Box', key: 'modal' })).toBeUndefined()
})

test('a reload with the Overview tab open reads TOPICS without waiting for a prompt', async ($, on) => {
  const { ui, clock, asks } = await overviewPane($, on, () => new Promise(() => undefined))
  await ui.press({ key: 'Overview' })
  await clock.settle()
  expect(asks).toHaveLength(1)
  await $.session.start({ source: 'startup', cwd: '/home/me' } as any)
  await clock.settle()
  expect(asks).toHaveLength(2)
})

test('TOPICS asks for the user\'s language', async ($, on) => {
  const { ui, clock, asks } = await overviewPane($, on)
  await ui.press({ key: 'Overview' })
  await clock.settle()
  expect(asks[0]!.prompt).toContain('language the user writes in')
})

test('parseSummary: the first "> " line, or none', () => {
  expect(parseSummary('> Built the tab, then shipped it.\n- a\n> later')).toBe('Built the tab, then shipped it.')
  expect(parseSummary('- a\n- b')).toBeUndefined()
  // An empty summary line never takes the next line.
  expect(parseSummary('> \n- a')).toBeUndefined()
  expect(parseSummary('>\n- a')).toBeUndefined()
})

const SUMMED = `> Built the intent tab, then shipped it.\n${TOPICS}`

test('SESSION: the summary from the TOPICS read draws in its own section above TOPIC', async ($, on) => {
  const { ui, clock, asks } = await overviewPane($, on, () => ({ isAnswered: true, text: SUMMED, usage: {} }))
  await ui.press({ key: 'Overview' })
  await clock.settle()
  await ui.drawn()
  expect(asks).toHaveLength(1)
  expect(asks[0]!.prompt).toContain('"> "')
  expect((await ui.findAll({ type: 'Text', text: /^(SESSION|TOPIC)$/ })).map(found => found.props.text ?? found.text)).toEqual(['SESSION', 'TOPIC'])
  expect((await ui.find({ type: 'Text', text: 'Built the intent tab, then shipped it.' }))?.props.color).toBeUndefined()
  expect(await ui.find({ type: 'Box', key: 'sessionRule' })).toBeDefined()
  // The summary line is no topic.
  expect(await ui.find({ key: 'o:topics:all' })).toBeDefined()
})

test('SESSION keeps its wording: later reads send the current summary back, unless the last read added a topic', async ($, on) => {
  const { ui, clock, asks } = await overviewPane($, on, () => ({ isAnswered: true, text: SUMMED, usage: {} }))
  await ui.press({ key: 'Overview' })
  await clock.settle()
  expect(asks[0]!.prompt).toContain('the one goal all its topics serve')
  expect(asks[0]!.prompt).not.toContain('Current session line')
  // The first read added both topics, so the next writes the line fresh.
  await send($, 'next thing')
  await clock.settle()
  expect(asks[1]!.prompt).not.toContain('Current session line')
  await send($, 'another thing')
  await clock.settle()
  expect(asks[2]!.prompt).toContain('Current session line')
  expect(asks[2]!.prompt).toContain('> Built the intent tab, then shipped it.')
})

test('SESSION is written fresh once the prompt count passes 4, 8, 16, 32 or 64', async ($, on) => {
  const typed = ['add an intent tab', 'ship it']
  const { ui, clock, asks } = await overviewPane($, on, () => ({ isAnswered: true, text: SUMMED, usage: {} }), typed)
  await ui.press({ key: 'Overview' })
  await clock.settle()
  await send($, 'next thing')
  await clock.settle()
  typed.push('third')
  await send($, 'third')
  await clock.settle()
  expect(asks[2]!.prompt).toContain('Current session line')
  // 3 to 5 prompts passes 4.
  typed.push('fourth', 'fifth')
  await send($, 'fifth')
  await clock.settle()
  expect(asks[3]!.prompt).not.toContain('Current session line')
  typed.push('sixth')
  await send($, 'sixth')
  await clock.settle()
  expect(asks[4]!.prompt).toContain('Current session line')
})

test('a read with no summary line keeps the last summary; no summary yet, no SESSION', async ($, on) => {
  const { ui, clock } = await overviewPane($, on, n => ({ isAnswered: true, text: n === 1 ? TOPICS : n === 2 ? SUMMED : TOPICS, usage: {} }))
  await ui.press({ key: 'Overview' })
  await clock.settle()
  await ui.drawn()
  expect(await ui.find({ type: 'Text', text: 'SESSION' })).toBeUndefined()
  await send($, 'next thing')
  await clock.settle()
  await send($, 'another thing')
  await clock.settle()
  await ui.drawn()
  expect(await ui.find({ type: 'Text', text: 'Built the intent tab, then shipped it.' })).toBeDefined()
})

test('TOPICS keeps its wording: later reads see the current topics', async ($, on) => {
  const { ui, clock, asks } = await overviewPane($, on)
  await ui.press({ key: 'Overview' })
  await clock.settle()
  expect(asks[0]!.prompt).not.toContain('word for word')
  await send($, 'next thing')
  await clock.settle()
  expect(asks[1]!.prompt).toContain('word for word')
  // No cap: the ask never limits how many topics.
  expect(asks[1]!.prompt).not.toMatch(/1-4|with 4 already/)
  expect(asks[1]!.prompt).toContain('- Intent tab for the panel\n- shipping the branch')
  expect(asks[1]!.prompt).toContain('all but the last stay as they are')
})

// Later reads: Opus sends back only the last topic, or it and a new one; the code keeps the rest.
test('TOPICS: a one-line reply rewords the last topic and keeps the rest', async ($, on) => {
  const { ui, clock } = await overviewPane($, on, n => ({ isAnswered: true, text: n === 1 ? TOPICS : '- shipping and merging', usage: {} }))
  await ui.press({ key: 'Overview' })
  await clock.settle()
  await send($, 'next thing')
  await clock.settle()
  await ui.drawn()
  await ui.press({ key: 'o:topics:all' })
  const inModal = (await textsUnder(ui, 'modal')).map(t => t.text)
  expect(inModal).toContain('Intent tab for the panel')
  expect(inModal).toContain('shipping and merging')
  expect(await ui.find({ type: 'Text', text: 'shipping the branch' })).toBeUndefined()
  expect(await ui.find({ type: 'Text', text: '2 total' })).toBeDefined()
})

test('TOPICS: a two-line reply keeps the last topic and adds a new one', async ($, on) => {
  const { ui, clock } = await overviewPane($, on, n => ({ isAnswered: true, text: n === 1 ? TOPICS : '- shipping the branch\n- TOPICS latest only', usage: {} }))
  await ui.press({ key: 'Overview' })
  await clock.settle()
  await send($, 'next thing')
  await clock.settle()
  await ui.drawn()
  await ui.press({ key: 'o:topics:all' })
  expect(await ui.find({ type: 'Text', text: '3 total' })).toBeDefined()
  expect((await textsUnder(ui, 'modal')).find(t => t.text === 'TOPICS latest only')?.color).toBe('claude')
})

test('TOPICS: a reply echoing kept topics adds no copies', async ($, on) => {
  const { ui, clock } = await overviewPane($, on)
  await ui.press({ key: 'Overview' })
  await clock.settle()
  await send($, 'next thing')
  await clock.settle()
  await ui.drawn()
  await ui.press({ key: 'o:topics:all' })
  expect(await ui.find({ type: 'Text', text: '2 total' })).toBeDefined()
})

test('TOPICS: an echoed list with an earlier topic reworded is refused, not added as copies', async ($, on) => {
  const three = '- Intent tab for the panel\n- model choice\n- shipping the branch'
  const { ui, clock } = await overviewPane($, on, n => ({ isAnswered: true, text: n === 1 ? three : '- Intent tab for the panel.\n- model choice\n- shipping the branch', usage: {} }))
  await ui.press({ key: 'Overview' })
  await clock.settle()
  await send($, 'next thing')
  await clock.settle()
  await ui.drawn()
  expect(await ui.find({ type: 'Text', text: 'update failed' })).toBeDefined()
  expect(await ui.find({ type: 'Text', text: 'Intent tab for the panel.' })).toBeUndefined()
})

test('TOPICS: a reply naming its new topic twice adds it once', async ($, on) => {
  const { ui, clock } = await overviewPane($, on, n => ({ isAnswered: true, text: n === 1 ? TOPICS : '- review fixes\n- review fixes', usage: {} }))
  await ui.press({ key: 'Overview' })
  await clock.settle()
  await send($, 'next thing')
  await clock.settle()
  await ui.drawn()
  await ui.press({ key: 'o:topics:all' })
  expect(await ui.find({ type: 'Text', text: '2 total' })).toBeDefined()
})

test('TOPICS: a later reply with more than two topics is refused and the list stays', async ($, on) => {
  const { ui, clock } = await overviewPane($, on, n => ({ isAnswered: true, text: n === 1 ? TOPICS : '- a\n- b\n- c', usage: {} }))
  await ui.press({ key: 'Overview' })
  await clock.settle()
  await send($, 'next thing')
  await clock.settle()
  await ui.drawn()
  expect(await ui.find({ type: 'Text', text: 'update failed' })).toBeDefined()
  expect(await ui.find({ type: 'Text', text: 'shipping the branch' })).toBeDefined()
  expect(await ui.find({ type: 'Text', text: /^a$/ })).toBeUndefined()
})

test('TOPICS at the cap: the merge read still sends back the whole list', async ($, on) => {
  const full = Array.from({ length: 30 }, (_, i) => `- topic ${i}`).join('\n')
  const { ui, clock, asks } = await overviewPane($, on, n => ({ isAnswered: true, text: n === 1 ? full : '- merged early work\n- topic 26\n- topic 27\n- topic 28\n- topic 29', usage: {} }))
  await ui.press({ key: 'Overview' })
  await clock.settle()
  await send($, 'next thing')
  await clock.settle()
  await ui.drawn()
  expect(asks[1]!.prompt).toContain('combine the most closely related')
  // At the cap, "at most 30" already holds: Opus sent all 30 back unmerged (replayed 2026-11-09).
  expect(asks[1]!.prompt).toContain('at most 20 lines')
  expect(asks[1]!.prompt).not.toContain('all but the last stay as they are')
  await ui.press({ key: 'o:topics:all' })
  expect(await ui.find({ type: 'Text', text: '5 total' })).toBeDefined()
})

test('TOPICS at the cap: a merge reply past 20 lines is refused', async ($, on) => {
  const full = Array.from({ length: 30 }, (_, i) => `- topic ${i}`).join('\n')
  const { ui, clock } = await overviewPane($, on, () => ({ isAnswered: true, text: full, usage: {} }))
  await ui.press({ key: 'Overview' })
  await clock.settle()
  await send($, 'next thing')
  await clock.settle()
  await ui.drawn()
  expect(await ui.find({ type: 'Text', text: 'update failed' })).toBeDefined()
})

test('a rule from the text column sets TAKE and STEPS apart', async ($, on) => {
  const ui = await intentPane($, on)
  await $.tool.call({ tool: INTENT, ...REPORT, steps: [] } as any)
  await ui.drawn()
  expect(await ui.find({ key: 'rule:TAKE' })).toBeDefined()
  // No steps, no STEPS block, no rule for it.
  expect(await ui.find({ key: 'rule:STEPS' })).toBeUndefined()
  await $.tool.call({ tool: INTENT, ...REPORT } as any)
  await ui.drawn()
  expect(await ui.find({ key: 'rule:STEPS' })).toBeDefined()
})

const colorOf = async (ui: { find: (q: any) => Promise<any> }, text: string | RegExp, row?: string) => (await ui.find({ type: 'Text', text, ...(row && { in: `row:${row}` }) }))?.props.color
test('the status row is colored by state: working, done, stopped', async ($, on) => {
  const ui = await intentPane($, on)
  await $.tool.call({ tool: INTENT, ...REPORT } as any)
  await ui.drawn()
  expect(await stateColor(ui)).toBe('claude')
  await turnEnd($, undefined, 'aborted')
  await ui.drawn()
  expect(await stateColor(ui)).toBe('inactive')
  await $.tool.call({ tool: INTENT, ...REPORT } as any)
  await turnEnd($)
  await ui.drawn()
  expect(await stateColor(ui)).toBe('success')
})

test("a step's mark is colored apart from its text", async ($, on) => {
  const ui = await intentPane($, on)
  await $.tool.call({ tool: INTENT, ...REPORT, steps: [{ text: 'spec', status: 'completed' }, { text: 'plan', status: 'in_progress' }, { text: 'ship', status: 'pending' }] } as any)
  await ui.drawn()
  expect(await colorOf(ui, /^✓ $/, 'o:step:0')).toBe('success')
  expect(await colorOf(ui, /^spec$/, 'o:step:0')).toBe('#808286')
  expect(await colorOf(ui, /^● $/, 'o:step:1')).toBe('claude')
  expect(await colorOf(ui, /^plan$/, 'o:step:1')).toBe('claude')
  expect(await colorOf(ui, /^○ $/, 'o:step:2')).toBe('#808080')
})

// 20 body rows: the status row, its rule, ASK, TAKE's rule, TAKE and STEPS' rule leave 12 for steps.
test('steps past the body end in the ↓ N more cue; steps that fit get none', async ($, on) => {
  const ui = await intentPane($, on)
  const steps = Array.from({ length: 25 }, (_, i) => ({ text: `step ${i + 1}`, status: 'pending' }))
  await $.tool.call({ tool: INTENT, ...REPORT, steps } as any)
  await ui.drawn()
  expect(await rowText(ui, / step 11$/)).toBeDefined()
  expect(await rowText(ui, / step 12$/)).toBeUndefined()
  expect(await colorOf(ui, ' 14 more')).toBe('#808080')
  expect(await ui.find({ type: 'Button', key: 'steps:down' })).toBeDefined()
  // An ASK wrapping to 3 rows at the 29-column text width takes 2 of them.
  await $.tool.call({ tool: INTENT, ...REPORT, wants: Array(7).fill('abcdefghi').join(' '), steps } as any)
  await ui.drawn()
  expect(await rowText(ui, / step 9$/)).toBeDefined()
  expect(await rowText(ui, / step 10$/)).toBeUndefined()
  expect(await ui.find({ type: 'Text', text: ' 16 more' })).toBeDefined()
  await $.tool.call({ tool: INTENT, ...REPORT } as any)
  await ui.drawn()
  expect(await ui.find({ type: 'Button', key: 'steps:down' })).toBeUndefined()
})

test('USED lists each kind used this turn under STEPS', async ($, on) => {
  on('tool.call', () => ({ result: {} }) as any)
  const ui = await intentPane($, on)
  await $.tool.call({ tool: INTENT, ...REPORT } as any)
  await $.tool.call({ tool: 'Read', file_path: '/proj/hooks/register.tsx' } as any)
  await $.tool.call({ tool: 'Skill', skill: 'caveman:cavecrew' } as any)
  await ui.drawn()
  expect(await ui.find({ type: 'Text', text: /^USED/ })).toBeDefined()
  expect(await usedPiece(ui, 'files', /register\.tsx/)).toBeDefined()
  expect(await usedPiece(ui, 'skills', /caveman:cavecrew/)).toBeDefined()
  expect(await pieces(ui, 'o:used:web')).toBeUndefined()
})

test('a USED name with control characters draws on its one row as spaces', async ($, on) => {
  on('tool.call', () => ({ result: {} }) as any)
  const ui = await intentPane($, on)
  await $.tool.call({ tool: INTENT, ...REPORT } as any)
  await $.tool.call({ tool: 'Grep', pattern: 'a\nb\x1bc' } as any)
  await ui.drawn()
  expect(await usedPiece(ui, 'other', /^a b c$/)).toBeDefined()
})

test('USED lists the files a Bash search reaches under files, source bash; folders and patterns none', async ($, on) => {
  on('tool.call', () => ({ result: {} }) as any)
  on('session.cwd', () => ({ value: '/proj' }) as any)
  on('fs.stat', (_: any, e: any) => {
    if (e.path === '/proj/a.ts') return { value: { kind: 'file', size: 1, mtimeMs: 0 } } as any
    if (e.path === '/proj/src') return { value: { kind: 'dir', size: 0, mtimeMs: 0 } } as any
    throw new Error('ENOENT')
  })
  const ui = await intentPane($, on)
  await $.tool.call({ tool: INTENT, ...REPORT } as any)
  await $.tool.call({ tool: 'Bash', command: 'grep -n x a.ts src && ls src' } as any)
  await ui.drawn()
  expect(await usedPiece(ui, 'files', /a\.ts/)).toBeDefined()
  expect(await pieces(ui, 'o:used:other')).toBeUndefined()
})

test('a denied Bash call records no file', async ($, on) => {
  on('tool.call', () => ({ deny: 'no' }) as any)
  on('session.cwd', () => ({ value: '/proj' }) as any)
  on('fs.stat', () => ({ value: { kind: 'file', size: 1, mtimeMs: 0 } }) as any)
  const ui = await intentPane($, on)
  await $.tool.call({ tool: INTENT, ...REPORT } as any)
  await $.tool.call({ tool: 'Bash', command: 'cat a.ts' } as any)
  await ui.drawn()
  expect(await pieces(ui, 'o:used:files')).toBeUndefined()
})

test('USED kinds pad to the longest shown plus 2 spaces', async ($, on) => {
  on('tool.call', () => ({ result: {} }) as any)
  const ui = await intentPane($, on)
  await $.tool.call({ tool: INTENT, ...REPORT } as any)
  await $.tool.call({ tool: 'Read', file_path: '/proj/a.ts' } as any)
  await $.tool.call({ tool: 'Skill', skill: 'caveman:cavecrew' } as any)
  await ui.drawn()
  expect((await pieces(ui, 'o:used:skills'))?.[0]?.text).toBe('skills  ')
  expect((await pieces(ui, 'o:used:files'))?.[0]?.text).toBe('files   ')
})

test('agent calls show as a dim +N', async ($, on) => {
  on('tool.call', () => ({ result: {} }) as any)
  const ui = await intentPane($, on)
  await $.tool.call({ tool: INTENT, ...REPORT } as any)
  await $.tool.call({ tool: 'Read', file_path: '/proj/a.ts', agentId: 'a1' } as any)
  await ui.drawn()
  expect(((await pieces(ui, 'o:used:files')) ?? []).find(t => /\+1/.test(t.text))?.color).toBe('#808080')
})

test('a name only agents used is dim; one Claude used too is not', async ($, on) => {
  on('tool.call', () => ({ result: {} }) as any)
  const ui = await intentPane($, on)
  await $.tool.call({ tool: INTENT, ...REPORT } as any)
  await $.tool.call({ tool: 'Read', file_path: '/proj/a.ts', agentId: 'a1' } as any)
  await $.tool.call({ tool: 'Read', file_path: '/proj/b.ts', agentId: 'a1' } as any)
  await $.tool.call({ tool: 'Read', file_path: '/proj/b.ts' } as any)
  await ui.drawn()
  const color = async (name: RegExp) => ((await pieces(ui, 'o:used:files')) ?? []).find(t => name.test(t.text))?.color
  expect(await color(/a\.ts/)).toBe('#808080')
  expect(await color(/b\.ts/)).not.toBe('#808080')
})

test("Claude's names come before names only agents used", async ($, on) => {
  on('tool.call', () => ({ result: {} }) as any)
  const ui = await intentPane($, on)
  await $.tool.call({ tool: INTENT, ...REPORT } as any)
  await $.tool.call({ tool: 'Read', file_path: '/proj/b.ts' } as any)
  await $.tool.call({ tool: 'Read', file_path: '/proj/a.ts', agentId: 'a1' } as any)
  const all = ((await pieces(ui, 'o:used:files')) ?? []).map(x => x.text).join('')
  expect(all.indexOf('b.ts')).toBeGreaterThan(-1)
  expect(all.indexOf('b.ts')).toBeLessThan(all.indexOf('a.ts'))
})

test('a turn with only the intent report draws no USED', async ($, on) => {
  on('tool.call', () => ({ result: {} }) as any)
  const ui = await intentPane($, on)
  await $.tool.call({ tool: INTENT, ...REPORT } as any)
  await ui.drawn()
  expect(await ui.find({ type: 'Text', text: /^USED/ })).toBeUndefined()
})

test('a long URL is cut, not wrapped, in a 40-column pane', async ($, on) => {
  on('tool.call', () => ({ result: {} }) as any)
  const ui = await intentPane($, on)
  await $.tool.call({ tool: INTENT, ...REPORT } as any)
  await ui.drawn()
  const before = (await ui.find({ key: 'report' }))?.children?.length
  await $.tool.call({ tool: 'WebSearch', query: 'https://example.com/' + 'a'.repeat(80) } as any)
  await ui.drawn()
  expect(await usedPiece(ui, 'web', /…$/)).toBeDefined()
  expect((await ui.find({ key: 'report' }))?.children?.length).toBe((before ?? 0) + 2)
})

test('USED hides when STEPS would keep fewer than 3 rows', async ($, on) => {
  on('tool.call', () => ({ result: {} }) as any)
  noHistory(on)
  on('session.end', (_, e) => ({ sessionId: e.sessionId }) as any)
  const ui = await $.ui.mount({ plugin: 'margin', surface: 'terminal', component: 'Pane', props: { ...props, scroll: { offset: 0, bodyRows: 11 } }, requestId: 'margin' })
  const steps = Array.from({ length: 30 }, (_, i) => ({ text: `step ${i + 1}`, status: 'pending' }))
  await $.tool.call({ tool: INTENT, ...REPORT, steps } as any)
  await ui.drawn()
  const rows = async () => (await ui.find({ type: 'Button', key: 'steps:down' }))?.props
  const before = await rows()
  await $.tool.call({ tool: 'Read', file_path: '/proj/a.ts' } as any)
  await ui.drawn()
  expect(await ui.find({ type: 'Text', text: /^USED/ })).toBeUndefined()
  expect(await rows()).toEqual(before)
})

// 14 body rows: STEPS gets 6, from row 6, under ASK, TAKE's rule, TAKE and STEPS' rule,
// over the footer's rule and status row.
const stepsPane = async ($: Parameters<TestBody>[0], on: Parameters<TestBody>[1], doing: number, ownClock = false) => {
  noHistory(on, ownClock ? null : undefined)
  on('session.end', (_, e) => ({ sessionId: e.sessionId }) as any)
  on('prompt.submit', (_, e) => ({ text: e.text }) as any)
  on('ui.scroll', () => ({}) as any)
  const ui = await $.ui.mount({ plugin: 'margin', surface: 'terminal', component: 'Pane', props: { ...props, scroll: { offset: 0, bodyRows: 14 } }, requestId: 'margin' })
  const steps = Array.from({ length: 12 }, (_, i) => ({ text: `step ${i + 1}`, status: i < doing - 1 ? 'completed' : i === doing - 1 ? 'in_progress' : 'pending' }))
  await $.tool.call({ tool: INTENT, ...REPORT, steps } as any)
  await ui.drawn()
  const wheel = (by: number, row = 4) =>
    $.ui.scroll({ component: 'Pane', requestId: 'margin', offset: 0, by, bodyRows: 14, contentRows: 14 - 2, origin: { kind: 'person' }, pointer: { column: 0, row: row + BAR_ROWS } })
  const shown = async (n: number) => (await rowText(ui, new RegExp(` step ${n}$`))) !== undefined
  return { ui, wheel, shown }
}

test('USED takes rows from STEPS: the wheel hits the shorter zone, not the USED rows', async ($, on) => {
  on('tool.call', () => ({ result: {} }) as any)
  const { ui, wheel, shown } = await stepsPane($, on, 9)
  await $.tool.call({ tool: 'Read', file_path: '/proj/a.ts' } as any)
  await ui.drawn()
  // 6 rows less USED's 2: ↑, steps 7 to 9, ↓.
  expect(await shown(9)).toBe(true)
  expect(await shown(6)).toBe(false)
  await wheel(-2, 8)
  expect(await shown(9)).toBe(true)
  await wheel(-2, 4)
  expect(await shown(9)).toBe(false)
})

test('STEPS follow the step in progress near the top, one row of the step before it above', async ($, on) => {
  const { ui, shown } = await stepsPane($, on, 9)
  // ↑, steps 8 to 12: the list's end, so no ↓.
  expect(await shown(7)).toBe(false)
  expect(await shown(8)).toBe(true)
  expect(await shown(9)).toBe(true)
  expect(await shown(12)).toBe(true)
  expect(await ui.find({ type: 'Text', text: ' 7 more' })).toBeDefined()
  expect(await ui.find({ type: 'Button', key: 'steps:down' })).toBeUndefined()
})

test('STEPS follow a step mid-list with one row above and a cue below', async ($, on) => {
  const { ui, shown } = await stepsPane($, on, 4)
  // ↑, steps 3 to 6, ↓.
  expect(await shown(2)).toBe(false)
  expect(await shown(3)).toBe(true)
  expect(await shown(4)).toBe(true)
  expect(await shown(6)).toBe(true)
  expect(await shown(7)).toBe(false)
  expect(await ui.find({ type: 'Text', text: ' 6 more' })).toBeDefined()
})

test('a step change inside 5 s of the wheel waits for them to pass, then STEPS follow again', async ($, on) => {
  const clock = mock.clock(on, { now: 1_000_000 })
  const { ui, wheel, shown } = await stepsPane($, on, 9, true)
  await wheel(-4)
  expect(await shown(4)).toBe(true)
  await clock.advance(2000)
  await $.tool.call({ tool: INTENT, now: 6 } as any)
  await ui.drawn()
  expect(await shown(4)).toBe(true)
  await clock.advance(2999)
  await ui.drawn()
  expect(await shown(4)).toBe(true)
  await clock.advance(1)
  await ui.drawn()
  // ↑, steps 5 to 8, ↓.
  expect(await shown(4)).toBe(false)
  expect(await shown(5)).toBe(true)
  expect(await shown(6)).toBe(true)
})

test('a step change 5 s after the wheel follows at once; the wheel alone never moves STEPS back', async ($, on) => {
  const clock = mock.clock(on, { now: 1_000_000 })
  const { ui, wheel, shown } = await stepsPane($, on, 9, true)
  await wheel(-4)
  await clock.advance(60_000)
  await ui.drawn()
  expect(await shown(4)).toBe(true)
  await $.tool.call({ tool: INTENT, now: 6 } as any)
  await ui.drawn()
  expect(await shown(4)).toBe(false)
  expect(await shown(5)).toBe(true)
})

test('wheel steps faster than the redraw all move STEPS, the first from the row followed', async ($, on) => {
  const { wheel, shown } = await stepsPane($, on, 9)
  await Promise.all([wheel(-2), wheel(-2)])
  expect(await shown(4)).toBe(true)
  expect(await shown(9)).toBe(false)
})

test('the wheel over STEPS stops following until the step changes or the next prompt', async ($, on) => {
  const { ui, wheel, shown } = await stepsPane($, on, 9)
  await wheel(-4)
  expect(await shown(4)).toBe(true)
  expect(await shown(9)).toBe(false)
  await $.tool.call({ tool: INTENT, now: 11 } as any)
  await ui.drawn()
  expect(await shown(4)).toBe(true)
  expect(await shown(11)).toBe(false)

  await send($, 'next thing')
  await $.tool.call({ tool: INTENT, now: 11 } as any)
  await ui.drawn()
  expect(await shown(11)).toBe(true)
  expect(await shown(4)).toBe(false)
})

test('STEPS keep their window when the run ends; the next prompt starts at the top', async ($, on) => {
  const { ui, shown } = await stepsPane($, on, 10)
  expect(await shown(10)).toBe(true)
  await $.tool.call({ tool: INTENT, ...REPORT, steps: Array.from({ length: 12 }, (_, i) => ({ text: `step ${i + 1}`, status: 'completed' })) } as any)
  await ui.drawn()
  expect(await shown(10)).toBe(true)
  expect(await shown(2)).toBe(false)
  expect(await ui.find({ type: 'Button', key: 'steps:up' })).toBeDefined()

  await send($, 'next thing')
  await ui.drawn()
  expect(await shown(2)).toBe(true)
  expect(await shown(10)).toBe(false)
})

test('a zone with negative room shows no rows', () => {
  expect(zoneWindow(10, 0, -4)).toMatchObject({ top: 0, shown: 0 })
  expect(zoneWindow(10, 0, 0)).toMatchObject({ top: 0, shown: 0 })
})

test("STEPS follow to the last row of the step in progress: its agents show", async ($, on) => {
  const ui = await intentPane($, on)
  const steps = Array.from({ length: 14 }, (_, i) => ({ text: `step ${i + 1}`, status: i < 9 ? 'completed' : i === 9 ? 'in_progress' : 'pending', ...(i === 9 && { agents: ['agent a', 'agent b'] }) }))
  await $.tool.call({ tool: INTENT, ...REPORT, steps } as any)
  await ui.drawn()
  expect(await pieces(ui, 'o:agent:9:0')).toBeDefined()
  expect(await pieces(ui, 'o:agent:9:1')).toBeDefined()
})

test('a step taller than the zone keeps its first row in view when followed', async ($, on) => {
  const ui = await intentPane($, on)
  const steps = Array.from({ length: 8 }, (_, i) => ({ text: `step ${i + 1}`, status: i < 6 ? 'completed' : i === 6 ? 'in_progress' : 'pending', ...(i === 6 && { agents: ['a', 'b', 'c'] }) }))
  await $.tool.call({ tool: INTENT, ...REPORT, wants: Array(15).fill('abcdefghi').join(' '), steps } as any)
  await ui.drawn()
  expect(await rowText(ui, / step 7$/)).toBeDefined()
})

test('a press on a STEPS cue stops following; the wheel keeps within the steps', async ($, on) => {
  const { ui, wheel, shown } = await stepsPane($, on, 9)
  await ui.press({ key: 'steps:up' })
  expect(await shown(1)).toBe(true)
  expect(await shown(9)).toBe(false)
  await $.tool.call({ tool: INTENT, now: 10 } as any)
  await ui.drawn()
  expect(await shown(1)).toBe(true)
  expect(await shown(10)).toBe(false)

  // Past the end: ↑ and the last 5, no ↓.
  await wheel(100)
  expect(await shown(8)).toBe(true)
  expect(await shown(7)).toBe(false)
  expect(await ui.find({ type: 'Button', key: 'steps:down' })).toBeUndefined()
  // Back past the top: no ↑.
  await wheel(-100)
  expect(await shown(1)).toBe(true)
  expect(await ui.find({ type: 'Button', key: 'steps:up' })).toBeUndefined()
  // Over ASK, not STEPS: the engine's own scroll, the steps stay.
  await wheel(3, 2)
  expect(await shown(1)).toBe(true)
})

const THREE = { ...REPORT, steps: [{ text: 'spec', status: 'in_progress' }, { text: 'plan', status: 'pending' }, { text: 'ship', status: 'pending' }] }
test('a now ping marks the steps before it done and its own in progress', async ($, on) => {
  const ui = await intentPane($, on)
  await $.tool.call({ tool: INTENT, ...THREE } as any)
  expect(await $.tool.call({ tool: INTENT, now: 2 } as any)).toMatchObject({ result: 'ok' })
  await ui.drawn()
  expect(await countText(ui)).toBe('1/3 steps')
  expect(await ui.find({ type: 'Text', text: /^○ $/, in: 'row:o:step:2' })).toBeDefined()
  await $.tool.call({ tool: INTENT, now: 3 } as any)
  await ui.drawn()
  expect(await countText(ui)).toBe('2/3 steps')
  expect(await ui.find({ type: 'Text', text: /^○ $/, in: 'row:o:step:2' })).toBeUndefined()
  expect(await ui.find({ type: 'Text', text: /^● $/, in: 'row:o:step:2' })).toBeDefined()
  // The report's own words stay.
  expect(await ui.find({ type: 'Text', text: 'a third tab' })).toBeDefined()
})

// 12 one-line topics and a report.
const twelveTopics = async ($: Parameters<TestBody>[0], on: Parameters<TestBody>[1]) => {
  const text = Array.from({ length: 12 }, (_, i) => `- topic ${i}`).join('\n')
  const { ui, clock } = await overviewPane($, on, () => ({ isAnswered: true, text, usage: {} }))
  await ui.press({ key: 'Overview' })
  await clock.settle()
  await $.tool.call({ tool: INTENT, ...REPORT } as any)
  await ui.drawn()
  return ui
}
test('a report past the footer is cut at the bottom, never squeezed', async ($, on) => {
  const ui = await twelveTopics($, on)
  const report = await ui.find({ type: 'Box', key: 'report' })
  expect(report?.props.flexShrink).toBe(0)
})

test('the status row is the footer, under TOPIC and the report, with or without topics', async ($, on) => {
  const ui = await twelveTopics($, on)
  // Draw order: each Text's string, each row Client's left pieces joined.
  const order = async () => {
    const out: string[] = []
    const walk = (n: any) => {
      if (!n || typeof n !== 'object') return
      if (Array.isArray(n)) return n.forEach(walk)
      if (n.props?.props?.state) out.push(`footer:${n.props.props.state}`)
      else if (Array.isArray(n.props?.props?.left)) out.push(n.props.props.left.map((x: any) => x.text).join(''))
      else if (n.type === 'Text') {
        const own = [n.children ?? n.props?.children].flat().filter((c: unknown) => typeof c === 'string')
        if (own.length) out.push(own.join(''))
      }
      walk([n.children, n.props?.children])
    }
    walk(await ui.drawn())
    return out
  }
  let all = await order()
  expect(all.indexOf('topic 11')).toBeLessThan(all.indexOf('a third tab'))
  expect(all.indexOf('○ plan')).toBeGreaterThan(-1)
  expect(all.indexOf('○ plan')).toBeLessThan(all.indexOf('footer:working'))
  expect(await ui.find({ type: 'Box', key: 'footer' })).toBeDefined()
  await $.session.end({ reason: 'clear', sessionId: 'chat-1' } as any)
  await $.tool.call({ tool: INTENT, ...REPORT } as any)
  all = await order()
  expect(all.includes('TOPIC')).toBe(false)
  expect(all.indexOf('○ plan')).toBeGreaterThan(-1)
  expect(all.indexOf('○ plan')).toBeLessThan(all.indexOf('footer:working'))
})

test('a report missing ASK or TAKE keeps the last ones', async ($, on) => {
  const ui = await intentPane($, on)
  await $.tool.call({ tool: INTENT, ...REPORT } as any)
  await $.tool.call({ tool: INTENT, steps: THREE.steps } as any)
  await ui.drawn()
  expect(await ui.find({ type: 'Text', text: 'a third tab' })).toBeDefined()
  expect(await ui.find({ type: 'Text', text: 'clear' })).toBeDefined()
  expect(await countText(ui)).toBe('0/3 steps')
})

test('TAKE shows a stance mark, the label and the why', async ($, on) => {
  const ui = await intentPane($, on)
  await $.tool.call({ tool: INTENT, ...REPORT, take: { stance: 'against', label: 'data loss', why: 'x' } } as any)
  await ui.drawn()
  expect(await ui.find({ type: 'Text', text: 'TAKE' })).toBeDefined()
  expect(await colorOf(ui, /^✗ $/)).toBe('#e06c75')
  expect(await ui.find({ type: 'Text', text: 'data loss' })).toBeDefined()
  expect(await ui.find({ type: 'Text', text: ', x' })).toBeDefined()
})

test('TAKE without a why has no colon', async ($, on) => {
  const ui = await intentPane($, on)
  await $.tool.call({ tool: INTENT, ...REPORT, take: { stance: 'concern', label: 'risky' } } as any)
  await ui.drawn()
  expect(await ui.find({ type: 'Text', text: 'risky' })).toBeDefined()
  expect(await ui.find({ type: 'Text', text: /^: / })).toBeUndefined()
})

test('a report without a take, or with an invalid one, keeps the last take', async ($, on) => {
  const ui = await intentPane($, on)
  await $.tool.call({ tool: INTENT, ...REPORT, take: { stance: 'unsure', label: 'needs repro' } } as any)
  await $.tool.call({ tool: INTENT, wants: 'again', steps: [] } as any)
  await ui.drawn()
  expect(await ui.find({ type: 'Text', text: 'needs repro' })).toBeDefined()
  await $.tool.call({ tool: INTENT, wants: 'again', take: { stance: 'happy', label: 'yay' }, steps: [] } as any)
  await $.tool.call({ tool: INTENT, wants: 'again', take: { stance: 'fine', label: '' }, steps: [] } as any)
  await ui.drawn()
  expect(await ui.find({ type: 'Text', text: 'needs repro' })).toBeDefined()
  expect(await ui.find({ type: 'Text', text: 'yay' })).toBeUndefined()
})

test('a report without a take on a new prompt does not keep last turn\'s take', async ($, on) => {
  on('prompt.submit', (_, e) => ({ text: e.text }) as any)
  const ui = await intentPane($, on)
  await $.tool.call({ tool: INTENT, ...REPORT, take: { stance: 'unsure', label: 'needs repro' } } as any)
  await turnEnd($)
  await $.prompt.submit({ text: 'next', wait: false, origin: { kind: 'composer' } } as any)
  await $.tool.call({ tool: INTENT, wants: 'again', steps: [] } as any)
  await ui.drawn()
  expect(await ui.find({ type: 'Text', text: 'needs repro' })).toBeUndefined()
})

test('a long TAKE label shows whole', async ($, on) => {
  const ui = await intentPane($, on)
  await $.tool.call({ tool: INTENT, ...REPORT, take: { stance: 'fine', label: 'abcdefghijklmnopqrst' } } as any)
  await ui.drawn()
  expect(await ui.find({ type: 'Text', text: 'abcdefghijklmnopqrst' })).toBeDefined()
})

test('a now ping with no report this turn is ignored', async ($, on) => {
  const ui = await intentPane($, on)
  await $.tool.call({ tool: INTENT, now: 2 } as any)
  await ui.drawn()
  expect(await ui.find({ type: 'Text', text: 'Nothing here yet' })).toBeDefined()
  await $.tool.call({ tool: INTENT, ...THREE } as any)
  await turnEnd($)
  await $.tool.call({ tool: INTENT, now: 1 } as any)
  await ui.drawn()
  expect(await countText(ui)).toBe('3/3 steps')
})

test('the rule asks for a now ping only on a new step', async ($, on) => {
  const { rule } = await registered($, on)
  expect(rule).toContain('{"now": n}')
  expect(rule).toContain('starts a new step, and only then')
})

test('the rule asks for the report in the user\'s language', async ($, on) => {
  const { rule } = await registered($, on)
  expect(rule).toContain('language the user writes in')
})

test('with a report, a topics read shows on the TOPIC header and the footer keeps the step count', async ($, on) => {
  let answer: (value: unknown) => void = () => undefined
  const { ui, clock } = await overviewPane($, on, n => (n === 1 ? { isAnswered: true, text: TOPICS, usage: {} } : n === 2 ? new Promise(resolve => (answer = resolve)) : new Promise(() => undefined)))
  await ui.press({ key: 'Overview' })
  await clock.settle()
  await $.tool.call({ tool: INTENT, ...REPORT } as any)
  await send($, 'next thing')
  await clock.advance(0)
  await ui.drawn()
  const right = async () => (await ui.findAll({ type: 'Text', text: /^(naming the thread…|update failed|show all)$/ })).map(found => found.props.text ?? found.text)
  expect(await right()).toEqual(['naming the thread…'])
  expect(await countText(ui)).toBe('0/2 steps')
  answer({ isAnswered: false, reason: 'api-error', usage: {} })
  await clock.settle()
  await ui.drawn()
  expect(await right()).toEqual(['update failed', 'show all'])
  await send($, 'another thing')
  await clock.advance(0)
  await ui.drawn()
  expect(await right()).toEqual(['naming the thread…'])
})

test('the first TOPICS read, with a report, holds TOPIC with faint words', async ($, on) => {
  const { ui, clock } = await overviewPane($, on, () => new Promise(() => undefined))
  await $.tool.call({ tool: INTENT, ...REPORT } as any)
  await ui.press({ key: 'Overview' })
  await clock.advance(0)
  await ui.drawn()
  expect(await ui.find({ type: 'Text', text: 'TOPIC' })).toBeDefined()
  expect(await ui.find({ type: 'Text', text: 'naming the thread…' })).toBeDefined()
})

test('a failed first TOPICS read draws no TOPIC row', async ($, on) => {
  const { ui, clock } = await overviewPane($, on, () => ({ isAnswered: false, reason: 'api-error', usage: {} }))
  await $.tool.call({ tool: INTENT, ...REPORT } as any)
  await ui.press({ key: 'Overview' })
  await clock.settle()
  await ui.drawn()
  expect(await ui.find({ type: 'Text', text: 'update failed' })).toBeUndefined()
  expect(await ui.find({ type: 'Text', text: 'TOPIC' })).toBeUndefined()
})

test('a now ping after an interrupt picks the stopped report back up', async ($, on) => {
  const ui = await intentPane($, on)
  await $.tool.call({ tool: INTENT, ...THREE } as any)
  await turnEnd($, undefined, 'aborted')
  await $.tool.call({ tool: INTENT, now: 2 } as any)
  await ui.drawn()
  expect(await stateText(ui)).toBe('· working')
  expect(await countText(ui)).toBe('1/3 steps')
})

// The tracer writes through fs.write; the harness has no fs, so these answer beneath the mod and keep what it writes.
function sink(on: any, part: string) {
  const files = new Map<string, string>()
  on('env.get', (_: any, e: any) => ({ value: ({ CLAUDE_CONFIG_DIR: '/cfg', HOME: '/home/u' } as Record<string, string>)[e.name] }))
  on('session.id', () => ({ value: 's1' }))
  on('fs.read', (_: any, e: any) => (e.path.endsWith('.off') ? { deny: 'no marker' } : { value: '' }))
  on('fs.write', (_: any, e: any) => { files.set(e.path, e.text); return { value: undefined } })
  on('session.end', () => ({ sessionId: 's1' }))
  return (): any[] => (files.get(`/cfg/claudzilla-trace/s1.${part}.jsonl`) ?? '').trim().split('\n').filter(Boolean).map(l => JSON.parse(l))
}

test('traces the pane draw', async ($, on) => {
  on('clock.now', () => ({ value: 0 }))
  on('process.run', () => ran(''))
  const rows = sink(on, 'margin')
  await $.ui.mount({ plugin: 'margin', surface: 'terminal', component: 'Pane', props, requestId: 'margin' })
  await $.session.end({ reason: 'other' })
  expect(rows().find(r => r.event === 'pane.draw')?.data).toMatchObject({ tab: 'Overview', zones: 'empty' })
})

test('scrolling the History list alone writes no new pane.draw entry', async ($, on) => {
  const start = Date.now() - 60_000
  const history = Array.from({ length: 30 }, (_, i) => JSON.stringify({ display: `p${i}`, timestamp: start + i * 1000, sessionId: 's1' })).join('\n')
  on('clock.now', () => ({ value: 0 }))
  on('process.run', (_, e) => ran(isHistoryGrep(e.argv) ? history : ''))
  const rows = sink(on, 'margin')
  const ui = await $.ui.mount({ plugin: 'margin', surface: 'terminal', component: 'Pane', props, requestId: 'margin' })
  await ui.press({ key: 'History' })
  await ui.redraw()
  const draws = async () => {
    await $.session.end({ reason: 'other' })
    return rows().filter(r => r.event === 'pane.draw' && r.data.tab === 'History')
  }
  const before = (await draws()).length
  expect(before).toBeGreaterThan(0)
  for (const by of [2, 3]) await $.ui.scroll({ component: 'Pane', requestId: 'margin', offset: 0, by, bodyRows: 20, contentRows: 20, origin: { kind: 'person' }, pointer: { column: 0, row: 11 } })
  expect(await ui.find({ type: 'Button', key: 'history:up' })).toBeDefined()
  const after = await draws()
  expect(after.length).toBe(before)
})

const S = (text: string, status: Step['status'], agents?: string[]): Step => ({ text, status, agents })
const sp = (id: string, description: string, step: string, turn: number, status: AgentStatus = 'running'): Spawn => ({ id, description, step, turn, status })

test('hang: listed agents go under their step; unspawned are planned', () => {
  const rows = hang([S('a', 'completed', ['Read x']), S('b', 'in_progress', ['Draw y', 'Draw z'])], [sp('1', 'read X ', 'a', 2, 'completed'), sp('2', 'Draw y', 'b', 2)], 2)
  expect(rows).toEqual([[{ id: '1', description: 'read X ', status: 'completed' }], [{ id: '2', description: 'Draw y', status: 'running' }, { description: 'Draw z', status: 'planned' }]])
})

test('hang: one listed entry per agent; a repeated description lists twice', () => {
  const rows = hang([S('a', 'in_progress', ['Review', 'Review'])], [sp('1', 'Review', 'a', 1), sp('2', 'Review', 'a', 1, 'completed')], 1)
  expect(rows[0].map(r => r.status)).toEqual(['running', 'completed'])
})

test('hang: an unlisted agent falls back to its step by text, else the step in progress, else the last', () => {
  const steps = [S('renamed', 'completed'), S('now', 'in_progress'), S('later', 'pending')]
  expect(hang(steps, [sp('1', 'x', 'now', 1)], 1)[1]).toHaveLength(1)
  expect(hang(steps, [sp('1', 'x', 'gone', 1)], 1)[1]).toHaveLength(1)
  expect(hang([S('a', 'completed'), S('b', 'completed')], [sp('1', 'x', 'gone', 1)], 1)[1]).toHaveLength(1)
})

test("hang: an earlier turn's finished agent never fills a listed entry; a working one does", () => {
  const steps = [S('a', 'in_progress', ['Review bugs'])]
  expect(hang(steps, [sp('1', 'Review bugs', 'a', 1, 'completed')], 2)[0]).toEqual([{ description: 'Review bugs', status: 'planned' }])
  expect(hang(steps, [sp('1', 'Review bugs', 'a', 1, 'idle')], 2)[0]).toEqual([{ description: 'Review bugs', status: 'planned' }])
  expect(hang(steps, [sp('1', 'Review bugs', 'a', 1)], 2)[0][0].status).toBe('running')
  expect(hang([S('a', 'in_progress')], [sp('1', 'old', 'a', 1)], 2)[0]).toEqual([])
})

test("hang: an agent spawned before this turn's report hangs under its in-progress step", () => {
  expect(hang([S('b', 'in_progress')], [sp('1', 'x', 'old step', 3)], 3)[0]).toHaveLength(1)
})

test("hang: a listed name matches the spawn's name before its description", () => {
  const spawns = [{ ...sp('1', 'Read code', 'a', 1), name: 'sleepy-lynx' }]
  expect(hang([S('a', 'in_progress', ['sleepy-lynx'])], spawns, 1)[0]).toEqual([{ id: '1', name: 'sleepy-lynx', description: 'Read code', status: 'running' }])
})

test("hang: a listed name fills from an earlier turn once finished, as a resumed agent's record keeps its turn", () => {
  const spawns = [{ ...sp('1', 'Probe', 'a', 1, 'idle'), name: 'pixel-marmot' }]
  expect(hang([S('a', 'completed', ['pixel-marmot'])], spawns, 2)[0][0].status).toBe('idle')
  expect(hang([S('a', 'completed', ['Probe'])], spawns, 2)[0]).toEqual([{ description: 'Probe', status: 'planned' }])
})

test('hang: a name match beats an earlier spawn\'s description match', () => {
  const spawns = [sp('1', 'Read code', 'a', 1), { ...sp('2', 'Other', 'a', 1), name: 'Read code' }]
  expect(hang([S('a', 'in_progress', ['Read code'])], spawns, 1)[0][0].id).toBe('2')
})

test('hang: a listed description still matches a named spawn', () => {
  const spawns = [{ ...sp('1', 'Read code', 'a', 1), name: 'sleepy-lynx' }]
  expect(hang([S('a', 'in_progress', ['Read code'])], spawns, 1)[0]).toEqual([{ id: '1', name: 'sleepy-lynx', description: 'Read code', status: 'running' }])
})

// An agent row's text takes its agent's colour: a test spawn has no type, so it shows `agent`, which hashes to indigo.
const AGENT_TONE = '#8a8fe0'
const AGENTS_REPORT = { ...REPORT, steps: [{ text: 'spec', status: 'in_progress', agents: ['Read code'] }, { text: 'plan', status: 'pending', agents: ['Check API'] }] }
// Core's spawn answers ids a1, a2, ...; the list answers each id's status from `status`.
const agentsPane = async ($: Parameters<TestBody>[0], on: Parameters<TestBody>[1], status: Record<string, string>, extra: Record<string, object> = {}) => {
  let n = 0
  on('agent.spawn', () => ({ model: 'm', agentId: `a${++n}` }) as any)
  on('agent.list', () => ({ value: Object.entries(status).map(([id, s]) => ({ id, description: id, type: 'Explore', status: s, ...extra[id] })) }) as any)
  return intentPane($, on)
}
const spawn = ($: Parameters<TestBody>[0], description: string, extra = {}) => $.agent.spawn({ prompt: 'p', description, ...extra } as any)
// Agent `agentId`'s model request at `effort`, answered from below as core would.
const stepAs = async ($: Parameters<TestBody>[0], agentId: string, effort: string) => {
  for await (const _ of $.turn.step({ turnId: 't', index: 0, model: 'm', effort, messageCount: 1, agentId } as any));
}
const texts = (node: any): any[] => (node?.type === 'Text' ? [node] : (node?.children ?? []).flatMap(texts))
// An Overview row Client's left pieces, by its row key.
const flat = (n: any): string => (typeof n === 'string' ? n : !n || typeof n !== 'object' ? '' : [n.children, n.props?.children].flat().map(flat).join(''))
// A row that switches the view is a Button (kit.tsx row `press`): its Texts, flattened with their styles.
const pieces = async (ui: { find: (q: any) => Promise<any> }, key: string) => {
  const client = await ui.find({ key: `row:${key}` })
  if (client) return client.props?.props?.left as { text: string; color?: string; bold?: boolean; inverse?: boolean }[] | undefined
  const button = await ui.find({ key: `git:${key}` })
  return button && (texts(button).map(t => ({ ...t.props, hover: t.hover, text: flat(t) })).filter(x => x.text.trim()) as { text: string; color?: string; bold?: boolean; inverse?: boolean }[])
}
// A USED row's first piece matching `re`.
const usedPiece = async (ui: { find: (q: any) => Promise<any> }, kind: string, re: RegExp) => ((await pieces(ui, `o:used:${kind}`)) ?? []).find(x => re.test(x.text))
const agentRow = async (ui: { find: (q: any) => Promise<any> }, step: number, n: number) => {
  const p = await pieces(ui, `o:agent:${step}:${n}`)
  return p && { text: p.map(x => x.text).join(''), glyph: p[1]?.color, color: p[2]?.color }
}
const tapRow = async (ui: any, key: string) => {
  if (await ui.find({ key: `git:${key}` })) return ui.press({ key: `git:${key}` })
  await ui.resize({ columns: 30, rows: 1, in: `row:${key}` })
  await ui.pointer({ type: 'down', x: 0, y: 0, button: 'left', in: `row:${key}` })
  await ui.pointer({ type: 'up', x: 0, y: 0, button: 'left', in: `row:${key}` })
}
const hoverRow = (ui: any, key: string) => ui.pointer({ type: 'enter', x: 0, y: 0, in: `row:${key}` })
// The drawn tree's nodes passing `test`; the hover card Box scoped `card:<key>` (git-top.test.ts:1653).
const findIn = (node: any, test: (n: any) => boolean): any[] =>
  !node || typeof node !== 'object' ? [] : Array.isArray(node) ? node.flatMap(n => findIn(n, test)) : [...(test(node) ? [node] : []), ...findIn([node.props?.children, node.children], test)]
const cardBox = async (ui: { drawn: () => Promise<unknown> }, key: string) =>
  findIn(await ui.drawn(), n => n.hover?.scope === `card:${key}` && n.props?.position === 'absolute')[0]
// Its Texts: each own string and its color.
const cardTexts = async (ui: { drawn: () => Promise<unknown> }, key: string) => {
  const own = (n: any) => [n.children ?? n.props?.children].flat().filter((c: unknown) => typeof c === 'string').join('')
  return findIn(await cardBox(ui, key), n => n.type === 'Text').map(n => [own(n), n.props?.color] as const).filter(([t]) => t.trim())
}

test('a step card names its status in its mark color', async ($, on) => {
  const ui = await intentPane($, on)
  await $.tool.call({ tool: INTENT, ...REPORT, steps: [{ text: 'spec', status: 'completed' }, { text: 'plan', status: 'in_progress' }, { text: 'ship', status: 'pending' }] } as any)
  await ui.drawn()
  for (const [i, word, color] of [[0, 'done', 'success'], [1, 'working', 'claude'], [2, 'not started', '#808080']] as const) {
    await hoverRow(ui, `o:step:${i}`)
    expect(await cardTexts(ui, `o:step:${i}`)).toEqual([['status  ', '#808080'], [word, color]])
  }
})

test('an agent card names its status in its mark color', async ($, on) => {
  const ui = await agentsPane($, on, { a1: 'completed', a2: 'pending', a3: 'killed', a4: 'failed', a5: 'running', a6: 'idle' })
  await $.tool.call({ tool: INTENT, ...REPORT, steps: [{ text: 'spec', status: 'in_progress', agents: ['c', 'p', 'k', 'f', 'r', 'i', 'x'] }] } as any)
  for (const one of ['c', 'p', 'k', 'f', 'r', 'i']) await spawn($, one)
  await tapRow(ui, 'o:more:0')
  await ui.drawn()
  // A named agent idles once done, waiting on a SendMessage that may never come.
  const words = [['done', 'success'], ['not started', '#808080'], ['stopped', 'inactive'], ['failed', '#e06c75'], ['running', 'claude'], ['done', 'success'], ['not started', '#808080']]
  for (const [n, [word, color]] of words.entries()) expect((await cardTexts(ui, `o:agent:0:${n}`))[1]).toEqual([word, color])
})

test('an agent card adds its type in its colour, model as name and version, and effort; empty values hide', async ($, on) => {
  on('tool.call', () => ({ result: {} }) as any)
  let n = 0
  on('agent.spawn', () => ({ model: ['claude-haiku-5-5', 'opus'][n], agentId: `a${++n}` }) as any)
  on('turn.step', async function* (_: any, e: any) { return { turnId: e.turnId, index: e.index, answer: '', toolUses: [] } } as any)
  on('agent.list', () => ({ value: ['a1', 'a2'].map(id => ({ id, description: id, type: 'x', status: 'running' })) }) as any)
  const ui = await intentPane($, on)
  await $.tool.call({ tool: INTENT, ...REPORT, steps: [{ text: 'spec', status: 'in_progress', agents: ['r', 'g'] }] } as any)
  await spawn($, 'r', { subagentType: 'caveman:cavecrew-investigator' })
  await spawn($, 'g')
  await stepAs($, 'a1', 'low')
  await ui.drawn()
  expect(await cardTexts(ui, 'o:agent:0:0')).toEqual([
    ['status       ', '#808080'], ['running', 'claude'],
    ['description  ', '#808080'], ['r', undefined],
    ['type         ', '#808080'], ['cavecrew-investigator', '#b3c46a'],
    ['model        ', '#808080'], ['haiku 5.5', undefined],
    ['effort       ', '#808080'], ['low', undefined],
  ])
  expect((await cardTexts(ui, 'o:agent:0:1')).map(([t]) => t.trim())).toEqual(['status', 'running', 'description', 'g', 'model', 'opus'])
})

test('an agent card wraps a long description under its label', async ($, on) => {
  const long = Array.from({ length: 40 }, (_, i) => `word${i}`).join(' ')
  const ui = await agentsPane($, on, { a1: 'running' })
  await $.tool.call({ tool: INTENT, ...REPORT, steps: [{ text: 'spec', status: 'in_progress', agents: [long] }] } as any)
  await spawn($, long)
  await ui.drawn()
  const got = (await cardTexts(ui, 'o:agent:0:0')).map(([t]) => t.trim())
  const lines = got.slice(got.indexOf('description') + 1).filter(t => t.startsWith('word'))
  expect(lines.length).toBeGreaterThan(1)
  expect(lines.join(' ')).toBe(long)
})

test('modelName: a full id reads as name and version; anything else as given', () => {
  expect(modelName('claude-haiku-5-5')).toBe('haiku 5.5')
  expect(modelName('claude-opus-5-5[1m]')).toBe('opus 5.5')
  expect(modelName('sonnet')).toBe('sonnet')
})

// A Button row posts no enter, so a card it overlaps would stay undrawn once a Client row is left.
test("a live agent row's card shows after the pointer leaves the step row above it", async ($, on) => {
  const clock = mock.clock(on)
  on('tool.call', () => ({ result: {} }) as any)
  on('env.get', () => ({ value: '/home/me' }))
  on('session.id', () => ({ value: 'chat-1' }))
  on('fs.read', () => ({ value: '' }))
  on('agent.spawn', () => ({ model: 'm', agentId: 'a1' }) as any)
  on('agent.list', () => ({ value: [{ id: 'a1', description: 'a1', type: 'Explore', status: 'running' }] }) as any)
  const ui = await $.ui.mount({ plugin: 'margin', surface: 'terminal', component: 'Pane', props, requestId: 'margin' })
  await $.tool.call({ tool: INTENT, ...AGENTS_REPORT } as any)
  await spawn($, 'Read code')
  await ui.drawn()
  await hoverRow(ui, 'o:step:0')
  await ui.pointer({ type: 'leave', x: 0, y: 0, in: 'row:o:step:0' })
  await clock.advance(30)
  expect(!!(await cardBox(ui, 'o:agent:0:0'))).toBe(true)
})

// A Button row is in the line hover groups as a row Client is: the step above dims it, and it dims the row under it.
test('a live agent row dims under the step above and heats its own line for the row under it', async ($, on) => {
  const ui = await agentsPane($, on, { a1: 'running' })
  await $.tool.call({ tool: INTENT, ...AGENTS_REPORT } as any)
  await spawn($, 'Read code')
  const tree = await ui.drawn()
  expect((await pieces(ui, 'o:agent:0:0'))?.map(x => (x as any).hover?.scope)).toEqual(['line:0', 'line:0', 'line:0'])
  const line = findIn(tree, n => n.type === 'Box' && (n.hover ?? n.props?.hover)?.scope === 'line:1')
  expect(line.some(box => findIn(box, n => n.props?.key === 'git:o:agent:0:0').length > 0)).toBe(true)
})

// 14 body rows: steps 1 to 5 shown on tab rows 4 to 8 over a ↓ cue; 8 + 4 + 1 passes the 12 tab rows.
test('a card on the last STEPS row opens upward', async ($, on) => {
  const { ui } = await stepsPane($, on, 1)
  expect((await cardBox(ui, 'o:step:4'))?.props.top).toBeLessThan((await cardBox(ui, 'o:step:0'))?.props.top)
})

const LABEL_CARD = {
  SESSION: 'What this chat is about, summed up from your prompts',
  TOPIC: 'What your latest prompts are about; show all lists every topic',
  ASK: "What you asked this turn, in Claude's words",
  TAKE: "Claude's view of the ask before working",
  PLAN: 'The steps Claude set for this turn, and their progress',
  USED: 'What Claude read this turn; press a row to list it',
}
const labelled = async ($: Parameters<TestBody>[0], on: Parameters<TestBody>[1]) => {
  on('tool.call', () => ({ result: {} }) as any)
  const { ui, clock } = await overviewPane($, on, () => ({ isAnswered: true, text: SUMMED, usage: {} }))
  await ui.press({ key: 'Overview' })
  await clock.settle()
  await $.tool.call({ tool: INTENT, ...REPORT } as any)
  await $.tool.call({ tool: 'Read', file_path: '/proj/a.ts' } as any)
  await ui.drawn()
  return ui
}

// A taller Box makes the card's hover area a column under the word.
test('each section label carries its card and never lights', async ($, on) => {
  const ui = await labelled($, on)
  for (const [label, text] of Object.entries(LABEL_CARD)) {
    const word = findIn(await ui.drawn(), n => n.props?.key === `o:label:${label}`)[0]
    expect(word?.props.width).toBe(label.length)
    expect(word?.props.height).toBe(1)
    expect(word?.hover).toEqual({ scope: `card:o:label:${label}` })
    expect((await cardTexts(ui, `o:label:${label}`)).map(([t]) => t).join(' ')).toBe(text)
  }
})

test('a label card dims the line under it; behind a modal it does not show', async ($, on) => {
  const ui = await labelled($, on)
  const rule = findIn(await ui.drawn(), n => n.props?.key === 'rule:TAKE')[0]
  expect(findIn(rule, n => n.type === 'Text' && n.hover)[0]?.hover).toEqual({ scope: 'card:o:label:ASK', color: '#3a424a' })
  await ui.press({ key: 'o:topics:all' })
  expect(await cardTexts(ui, 'o:label:ASK')).toEqual([])
})

// A card opens at the row two under its label, or upward: label row - card lines - 3 (kit card).
// The pointer leaves a step row for the label column, which has no row Client: the step stays the row left.
test('a label card shows after the pointer leaves a step row whose card it overlaps', async ($, on) => {
  const clock = mock.clock(on)
  on('tool.call', () => ({ result: {} }) as any)
  on('env.get', () => ({ value: '/home/me' }))
  on('session.id', () => ({ value: 'chat-1' }))
  on('fs.read', () => ({ value: '' }))
  const ui = await $.ui.mount({ plugin: 'margin', surface: 'terminal', component: 'Pane', props, requestId: 'margin' })
  await $.tool.call({ tool: INTENT, ...REPORT } as any)
  await $.tool.call({ tool: 'Read', file_path: '/proj/a.ts' } as any)
  await hoverRow(ui, 'o:step:0')
  await ui.pointer({ type: 'leave', x: 0, y: 0, in: 'row:o:step:0' })
  await clock.advance(30)
  for (const label of ['TAKE', 'PLAN', 'USED']) expect([label, !!(await cardBox(ui, `o:label:${label}`))]).toEqual([label, true])
})

// On the terminal only a Text nested in a Text follows a hover group without heating it.
test('only the label word heats its card: every line it dims is a nested Text', async ($, on) => {
  const ui = await labelled($, on)
  await $.tool.call({ tool: INTENT, ...REPORT, wants: 'a third tab '.repeat(4) } as any)
  await $.tool.call({ tool: 'Grep', pattern: 'x' } as any)
  // Tall enough for both USED rows: the second is the line under USED.
  await ui.redraw({ ...props, scroll: { offset: 0, bodyRows: 40 } })
  const heats: string[] = []
  const follows = new Set<string>()
  const walk = (n: any, inText: boolean) => {
    if (!n || typeof n !== 'object') return
    if (Array.isArray(n)) return n.forEach(x => walk(x, inText))
    const scope: string | undefined = n.hover?.scope
    if (scope?.startsWith('card:o:label:') && n.props?.position !== 'absolute' && !n.props?.key?.startsWith('o:label:') && !(n.type === 'Text' && inText)) heats.push(`${n.type} ${scope}`)
    else if (scope?.startsWith('card:o:label:') && n.type === 'Text') follows.add(scope.slice(13))
    walk([n.children, n.props?.children].flat(), inText || n.type === 'Text')
  }
  walk(await ui.drawn(), false)
  expect(heats).toEqual([])
  // PLAN's and USED's lines are row Clients': their pieces sit in the row Client's Text.
  expect([...follows].sort()).toEqual(['ASK', 'SESSION', 'TAKE', 'TOPIC'])
})

test('each label card opens at its own row', async ($, on) => {
  const ui = await labelled($, on)
  const tops = { SESSION: 2, TOPIC: 6, ASK: 9, TAKE: 11, PLAN: 13, USED: 8 }
  for (const [label, top] of Object.entries(tops)) expect((await cardBox(ui, `o:label:${label}`))?.props.top).toBe(top)
})

test('with no TAKE and no steps, USED sits under ASK and its card has a row', async ($, on) => {
  on('tool.call', () => ({ result: {} }) as any)
  const { ui, clock } = await overviewPane($, on, () => ({ isAnswered: true, text: SUMMED, usage: {} }))
  await ui.press({ key: 'Overview' })
  await clock.settle()
  await $.tool.call({ tool: INTENT, wants: 'a third tab', steps: [] } as any)
  await $.tool.call({ tool: 'Read', file_path: '/proj/a.ts' } as any)
  await ui.drawn()
  expect((await cardBox(ui, 'o:label:USED'))?.props.top).toBe(11)
  const rule = findIn(await ui.drawn(), n => n.props?.key === 'rule:USED')[0]
  expect(findIn(rule, n => n.type === 'Text' && n.hover)[0]?.hover).toEqual({ scope: 'card:o:label:ASK', color: '#3a424a' })
})

test('with no TAKE, the rule above PLAN carries ASK\'s dim', async ($, on) => {
  on('tool.call', () => ({ result: {} }) as any)
  const { ui, clock } = await overviewPane($, on, () => ({ isAnswered: true, text: SUMMED, usage: {} }))
  await ui.press({ key: 'Overview' })
  await clock.settle()
  await $.tool.call({ tool: INTENT, wants: 'a third tab', steps: REPORT.steps } as any)
  await ui.drawn()
  const rule = findIn(await ui.drawn(), n => n.props?.key === 'rule:STEPS')[0]
  expect(findIn(rule, n => n.type === 'Text' && n.hover)[0]?.hover).toEqual({ scope: 'card:o:label:ASK', color: '#3a424a' })
})

test('each tab keeps its own row hover state', () => {
  expect(hoverOf('o:step:0')).toBe(rowHovers.Overview)
  expect(hoverOf('o:agent:0:0')).toBe(rowHovers.Overview)
  expect(hoverOf('branch')).toBe(rowHovers.Git)
  expect(rowHovers.Git).not.toBe(rowHovers.Overview)
})

test('a listed agent shows planned, then live under its step', async ($, on) => {
  const status = { a1: 'running' }
  const ui = await agentsPane($, on, status)
  await $.tool.call({ tool: INTENT, ...AGENTS_REPORT } as any)
  await ui.drawn()
  expect(await agentRow(ui, 0, 0)).toEqual({ text: '  └ ○ Read code', glyph: '#808080', color: '#808080' })
  expect((await agentRow(ui, 1, 0))?.text).toBe('  └ ○ Check API')
  await spawn($, 'Read code')
  await ui.drawn()
  expect(await agentRow(ui, 0, 0)).toEqual({ text: '  └ ◌ Read code', glyph: 'claude', color: AGENT_TONE })
  status.a1 = 'failed'
  await turnEnd($, 'a1')
  await ui.drawn()
  expect((await agentRow(ui, 0, 0))?.text).toBe('  └ ✗ Read code')
})

test('a named row shows its name, an unnamed row its description', async ($, on) => {
  const ui = await agentsPane($, on, { a1: 'running', a2: 'running' })
  await $.tool.call({ tool: INTENT, ...REPORT, steps: [{ text: 'spec', status: 'in_progress', agents: ['Read code', 'Check API'] }] } as any)
  await spawn($, 'Read code', { name: 'sleepy-lynx' })
  await spawn($, 'Check API')
  await ui.drawn()
  expect((await agentRow(ui, 0, 0))?.text).toBe('  ├ ◌ sleepy-lynx  Read code')
  expect((await agentRow(ui, 0, 1))?.text).toBe('  └ ◌ Check API')
  expect((await pieces(ui, 'o:agent:0:0'))?.[3]?.color).toBe('#808080')
})

test("a named row's description starts 2 columns past the longest name shown, and goes first on a narrow pane", async ($, on) => {
  const ui = await agentsPane($, on, { a1: 'running', a2: 'running' })
  await $.tool.call({ tool: INTENT, ...REPORT, steps: [{ text: 'spec', status: 'in_progress', agents: ['ab', 'longer-name'] }] } as any)
  await spawn($, 'Read code', { name: 'ab' })
  await spawn($, 'Check API', { name: 'longer-name' })
  await ui.drawn()
  expect((await agentRow(ui, 0, 0))?.text).toBe(`  ├ ◌ ab${' '.repeat(11)}Read code`)
  expect((await agentRow(ui, 0, 1))?.text).toBe('  └ ◌ longer-name  Check API')
})

test("an unnamed row's text does not push the description column", async ($, on) => {
  const ui = await agentsPane($, on, { a1: 'running' })
  await $.tool.call({ tool: INTENT, ...REPORT, steps: [{ text: 'spec', status: 'in_progress', agents: ['ab', 'a very long listed entry'] }] } as any)
  await spawn($, 'Read code', { name: 'ab' })
  await ui.drawn()
  expect((await agentRow(ui, 0, 0))?.text).toBe('  ├ ◌ ab  Read code')
})

test('a description is cut to the room left, and dropped when under 4 columns remain', async ($, on) => {
  const ui = await agentsPane($, on, { a1: 'running', a2: 'running' })
  await $.tool.call({ tool: INTENT, ...REPORT, steps: [{ text: 'spec', status: 'in_progress', agents: ['mid-name'] }] } as any)
  await spawn($, 'Count every hook file', { name: 'mid-name' })
  await ui.drawn()
  // 31 columns past LABEL: tree and mark 6, name 8, gap 2, so 15 left for the description.
  expect((await agentRow(ui, 0, 0))?.text).toBe('  └ ◌ mid-name  Count every ho…')
  await spawn($, 'Check API', { name: 'twenty-char-name-xyz' })
  await ui.drawn()
  expect((await agentRow(ui, 0, 1))?.text).toBe('  └ ◌ twenty-char-name-xyz')
})

test('agents of one type keep one colour whatever their names', async ($, on) => {
  const ui = await agentsPane($, on, { a1: 'running', a2: 'running' })
  await $.tool.call({ tool: INTENT, ...REPORT, steps: [{ text: 'spec', status: 'in_progress', agents: ['x', 'y'] }] } as any)
  await spawn($, 'x', { name: 'a', subagentType: 'Explore' })
  await spawn($, 'y', { name: 'b', subagentType: 'Explore' })
  await ui.drawn()
  const [one, two] = await Promise.all([0, 1].map(n => agentRow(ui, 0, n)))
  expect(one?.color).toBeDefined()
  expect(one?.color).toBe(two?.color)
})

test('each agent status draws its glyph and color, in the order Claude listed them', async ($, on) => {
  const ui = await agentsPane($, on, { a1: 'completed', a2: 'pending', a3: 'killed', a4: 'failed', a5: 'running' })
  await $.tool.call({ tool: INTENT, ...REPORT, steps: [{ text: 'spec', status: 'in_progress', agents: ['c', 'p', 'k', 'f', 'r'] }] } as any)
  for (const one of ['c', 'p', 'k', 'f', 'r']) await spawn($, one)
  await tapRow(ui, 'o:more:0')
  await ui.drawn()
  const rows = await Promise.all([0, 1, 2, 3, 4].map(n => agentRow(ui, 0, n)))
  expect(rows).toEqual([
    { text: '  ├ ✓ c', glyph: 'success', color: AGENT_TONE },
    { text: '  ├ ◌ p', glyph: '#808080', color: AGENT_TONE },
    { text: '  ├ ■ k', glyph: 'inactive', color: AGENT_TONE },
    { text: '  ├ ✗ f', glyph: '#e06c75', color: AGENT_TONE },
    { text: '  └ ◌ r', glyph: 'claude', color: AGENT_TONE },
  ])
})

test('an unlisted agent hangs under the step in progress at spawn, and stays there across a redraft', async ($, on) => {
  const ui = await agentsPane($, on, { a1: 'running' })
  await $.tool.call({ tool: INTENT, ...REPORT } as any)
  await spawn($, 'extra')
  await ui.drawn()
  expect((await agentRow(ui, 0, 0))?.text).toBe('  └ ◌ extra')
  await $.tool.call({ tool: INTENT, ...REPORT, steps: [{ text: 'plan', status: 'pending' }, { text: 'spec', status: 'in_progress' }] } as any)
  await ui.drawn()
  expect((await agentRow(ui, 1, 0))?.text).toBe('  └ ◌ extra')
  // Its step renamed away: the step now in progress takes it.
  await $.tool.call({ tool: INTENT, ...REPORT, steps: [{ text: 'plan', status: 'completed' }, { text: 'spec, take 2', status: 'in_progress' }] } as any)
  await ui.drawn()
  expect((await agentRow(ui, 1, 0))?.text).toBe('  └ ◌ extra')
})

test("a new turn's report drops last turn's unlisted agents; a still-running one is counted, not drawn", async ($, on) => {
  on('prompt.submit', (_, e) => ({ text: e.text }) as any)
  const ui = await agentsPane($, on, { a1: 'completed', a2: 'running' })
  await $.tool.call({ tool: INTENT, ...REPORT } as any)
  await spawn($, 'zzold')
  await spawn($, 'zzbg')
  await turnEnd($)
  await $.prompt.submit({ text: 'next', wait: false, origin: { kind: 'composer' } })
  await $.tool.call({ tool: INTENT, ...REPORT } as any)
  await turnEnd($)
  await ui.drawn()
  expect(await ui.find({ type: 'Text', text: 'zzold' })).toBeUndefined()
  expect(await ui.find({ type: 'Text', text: 'zzbg' })).toBeUndefined()
  expect(await stateText(ui)).toBe('•∙∙ waiting')
})

test('agents a subagent, a plugin or a team started get no row', async ($, on) => {
  const ui = await agentsPane($, on, { a1: 'running', a2: 'running', a3: 'running' }, { a3: { spawnedBy: 'other' } })
  await $.tool.call({ tool: INTENT, ...REPORT } as any)
  await spawn($, 'nested', { parentAgentId: 'x' })
  await spawn($, 'mate', { isTeammate: true })
  await spawn($, 'plugin')
  await ui.drawn()
  expect(await ui.find({ key: 'agent:0:0' })).toBeUndefined()
})

test('an answer closes the steps but agent rows keep their own marks', async ($, on) => {
  const ui = await agentsPane($, on, { a1: 'killed' })
  await $.tool.call({ tool: INTENT, ...AGENTS_REPORT } as any)
  await spawn($, 'Read code')
  await turnEnd($)
  await ui.drawn()
  expect(await countText(ui)).toBe('2/2 steps')
  expect(await agentRow(ui, 0, 0)).toEqual({ text: '  └ ■ Read code', glyph: 'inactive', color: AGENT_TONE })
})

test('a long agent description is fitted to the pane', async ($, on) => {
  const ui = await agentsPane($, on, { a1: 'running' })
  await $.tool.call({ tool: INTENT, ...REPORT } as any)
  await spawn($, 'x'.repeat(80))
  await ui.drawn()
  expect((await agentRow(ui, 0, 0))?.text).toBe(`  └ ◌ ${'x'.repeat(24)}…`)
})

test("a new prompt hides last turn's agent rows", async ($, on) => {
  on('prompt.submit', (_, e) => ({ text: e.text }) as any)
  const ui = await agentsPane($, on, { a1: 'completed' })
  await $.tool.call({ tool: INTENT, ...AGENTS_REPORT } as any)
  await spawn($, 'Read code')
  await turnEnd($)
  await $.prompt.submit({ text: 'next', wait: false, origin: { kind: 'composer' } })
  await ui.drawn()
  expect(await agentRow(ui, 0, 0)).toBeUndefined()
})

// Step 'spec' lists 5 agents (b1–b4 spawned, b5 not); 'plan' lists 4 none spawned.
const crowded = async ($: Parameters<TestBody>[0], on: Parameters<TestBody>[1]) => {
  const ui = await agentsPane($, on, { a1: 'completed', a2: 'completed', a3: 'running', a4: 'failed' })
  await $.tool.call({ tool: INTENT, ...REPORT, steps: [{ text: 'spec', status: 'in_progress', agents: ['b1', 'b2', 'b3', 'b4', 'b5'] }, { text: 'plan', status: 'pending', agents: ['c1', 'c2', 'c3', 'c4'] }] } as any)
  for (const one of ['b1', 'b2', 'b3', 'b4']) await spawn($, one)
  await ui.drawn()
  return ui
}
const textOf = async (ui: { find: (q: any) => Promise<any> }, key: string) => (await pieces(ui, key))?.map(x => x.text).join('')

test('a step with 5 agents shows a count of the earlier ones under it, then the 2 newest', async ($, on) => {
  const ui = await crowded($, on)
  expect(await Promise.all([0, 1, 2, 3, 4].map(n => agentRow(ui, 0, n).then(row => row?.text)))).toEqual([undefined, undefined, undefined, '  ├ ✗ b4', '  └ ○ b5'])
  expect(await textOf(ui, 'o:more:0')).toBe('  ├ … 3 earlier  1 ◌ 2 ✓')
  expect(await textOf(ui, 'o:more:1')).toBe('  ├ … 2 earlier  2 ○')
})

test('a fold row draws each count in claude and its glyph in the mark colour', async ($, on) => {
  const ui = await crowded($, on)
  expect((await pieces(ui, 'o:more:0'))?.slice(2).map(x => [x.text, x.color])).toEqual([[' 1', 'claude'], [' ◌', 'claude'], [' 2', 'claude'], [' ✓', 'success']])
})

test('a fold row has no card, so the row under it does not dim when it is hovered', async ($, on) => {
  const ui = await crowded($, on)
  const scopes = ((await pieces(ui, 'o:agent:0:3')) ?? []).map(x => (x as { hover?: { scope?: string } }).hover?.scope)
  expect(scopes.length).toBeGreaterThan(0)
  expect(scopes.filter(scope => scope?.startsWith('line:'))).toEqual([])
})

test('pressing more shows every agent of that step, less folds them, one step open at a time', async ($, on) => {
  const ui = await crowded($, on)
  await tapRow(ui, 'o:more:0')
  await ui.drawn()
  expect((await agentRow(ui, 0, 0))?.text).toBe('  ├ ✓ b1')
  expect((await agentRow(ui, 0, 4))?.text).toBe('  └ ○ b5')
  expect(await textOf(ui, 'o:less')).toBe('  ├ … less')
  await tapRow(ui, 'o:more:1')
  await ui.drawn()
  expect(await textOf(ui, 'o:more:0')).toBeDefined()
  expect((await agentRow(ui, 1, 0))?.text).toBe('  ├ ○ c1')
  expect((await agentRow(ui, 1, 3))?.text).toBe('  └ ○ c4')
  await tapRow(ui, 'o:less')
  await ui.drawn()
  expect(await textOf(ui, 'o:less')).toBeUndefined()
  expect(await textOf(ui, 'o:more:1')).toBeDefined()
})

test("Claude's next full report folds an open step", async ($, on) => {
  const ui = await crowded($, on)
  await tapRow(ui, 'o:more:0')
  await $.tool.call({ tool: INTENT, ...REPORT, steps: [{ text: 'spec', status: 'in_progress', agents: ['b1', 'b2', 'b3', 'b4', 'b5'] }] } as any)
  await ui.drawn()
  expect(await textOf(ui, 'o:more:0')).toBe('  ├ … 3 earlier  1 ◌ 2 ✓')
})

test('a prompt typed mid-turn keeps the turn: agents spawned after it still hang', async ($, on) => {
  on('prompt.submit', (_, e) => ({ text: e.text }) as any)
  const ui = await agentsPane($, on, { a1: 'running' })
  await $.tool.call({ tool: INTENT, ...REPORT } as any)
  await $.prompt.submit({ text: 'also this', wait: false, turnId: 't1', origin: { kind: 'composer' } } as any)
  await spawn($, 'late')
  await ui.drawn()
  expect((await agentRow(ui, 0, 0))?.text).toBe('  └ ◌ late')
})

test("a workflow's agents get no row: the list never names them, so they would stick at not started", async ($, on) => {
  const ui = await agentsPane($, on, {})
  await $.tool.call({ tool: INTENT, ...REPORT } as any)
  await spawn($, 'wf', { workflow: { runId: 'r1', agentIndex: 0 } })
  await ui.drawn()
  expect(await ui.find({ key: 'agent:0:0' })).toBeUndefined()
})

test("clicking a live agent row opens its transcript, its whole row lit while in view; clicking it again goes back", async ($, on) => {
  const views: (string | undefined)[] = []
  on('ui.view', (_, e) => {
    views.push(e.agentId)
    return { value: {} }
  })
  const ui = await agentsPane($, on, { a1: 'running' })
  await $.tool.call({ tool: INTENT, ...AGENTS_REPORT } as any)
  await spawn($, 'Read code')
  await ui.drawn()
  // A Button: $.ui.view runs only from the person's own press, and a row Client's post is code.
  expect(await ui.find({ key: 'git:o:agent:0:0' })).toBeDefined()
  // Padded to the row's end, so the pointer's invert covers the whole row as the lit one does.
  expect(flat(await ui.find({ key: 'git:o:agent:0:0' }))).toHaveLength(40 - 2 - 7)
  // The planned 'Check API' has no agent to open.
  await tapRow(ui, 'o:agent:1:0')
  expect(views).toEqual([])
  await tapRow(ui, 'o:agent:0:0')
  await ui.redraw({ ...props, view: { agentId: 'a1' } })
  // Lit as the shown tab is: the whole row, padded to the pane's edge.
  expect((await pieces(ui, 'o:agent:0:0'))?.[0]).toMatchObject({ text: `  └ ◌ Read code${' '.repeat(40 - 2 - 7 - 13 - 2)}`, bold: true, inverse: true, color: 'claude' })
  await tapRow(ui, 'o:agent:0:0')
  expect(views).toEqual(['a1', undefined])
})

test('an agent the engine will not show says why', async ($, on) => {
  const toasts: string[] = []
  on('ui.view', () => ({ value: { deny: 'no such agent' } }))
  on('ui.toast', (_, e) => {
    toasts.push(e.text)
    return { value: undefined }
  })
  const ui = await agentsPane($, on, { a1: 'completed' })
  await $.tool.call({ tool: INTENT, ...AGENTS_REPORT } as any)
  await spawn($, 'Read code')
  await ui.drawn()
  await tapRow(ui, 'o:agent:0:0')
  expect(toasts).toEqual(['no such agent'])
})

// Behind a modal fadeTree swaps every Button for a Text (kit.tsx), so an agent row neither inverts nor presses.
test('behind an open modal a live agent row is no Button', async ($, on) => {
  on('tool.call', () => ({ result: {} }) as any)
  const ui = await agentsPane($, on, { a1: 'running' })
  await $.tool.call({ tool: INTENT, ...AGENTS_REPORT } as any)
  await spawn($, 'Read code')
  await $.tool.call({ tool: 'Read', file_path: '/proj/a.ts' } as any)
  await ui.drawn()
  expect(await ui.find({ key: 'git:o:agent:0:0' })).toBeDefined()
  await tapRow(ui, 'o:used:files')
  expect(await ui.find({ key: 'git:o:agent:0:0' })).toBeUndefined()
})

test("a step row never switches the view, in an agent's transcript too", async ($, on) => {
  const views: (string | undefined)[] = []
  on('ui.view', (_, e) => {
    views.push(e.agentId)
    return { value: {} }
  })
  const ui = await agentsPane($, on, { a1: 'running' })
  await $.tool.call({ tool: INTENT, ...AGENTS_REPORT } as any)
  await spawn($, 'Read code')
  await ui.drawn()
  await tapRow(ui, 'o:step:0')
  await ui.redraw({ ...props, view: { agentId: 'a1' } })
  expect(await ui.find({ key: 'git:o:step:0' })).toBeUndefined()
  await tapRow(ui, 'o:step:0')
  expect(views).toEqual([])
})

// The store a session keeps across sessions, `/margin` and the pane's opens and closes, each open placed or waiting; `opened`, `closed` and `registered` record the calls.
const openHost = (on: Parameters<TestBody>[1], store: Record<string, unknown> = {}, isPlaced = true) => {
  const seen = { opened: [] as unknown[], closed: [] as unknown[], registered: [] as [string, unknown][], clock: mock.clock(on) }
  on('store.keys', () => ({ value: Object.keys(store) }))
  on('store.get', (_, e) => ({ value: store[e.key] }) as any)
  on('store.set', (_, e) => {
    store[e.key] = e.value
    return { value: undefined }
  })
  on('command.register', (_, e) => {
    seen.registered.push([e.name, e.immediate])
    return { value: { command: e.name } }
  })
  on('tool.register', (_, e) => ({ value: { tool: `mcp__margin__${e.name}` } }) as any)
  on('ui.open', (_, e) => {
    seen.opened.push(e)
    return { value: { isPlaced } } as any
  })
  on('ui.panes', () => ({ value: seen.opened.length > seen.closed.length ? [{ id: 'margin', isPlaced }] : [] }) as any)
  on('ui.close', (_, e) => {
    seen.closed.push(e)
    return { value: undefined } as any
  })
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  return seen
}
// The margin's own calls among the icon panes' (opened before it, closed after it).
const marginOnly = (calls: unknown[]) => calls.filter(c => (c as { id?: string }).id === 'margin')
const startHere = { cwd: '/proj', surface: 'terminal' as const, isInteractive: true }
const toggle = ($: Parameters<TestBody>[0]) => $.command.run({ command: 'margin', args: '', origin: { kind: 'composer' } } as any)

test('first session opens the pane', async ($, on) => {
  const seen = openHost(on)
  await $.session.start(startHere)
  expect(marginOnly(seen.opened)).toHaveLength(1)
})

test('a session after the pane was closed leaves it closed', async ($, on) => {
  const seen = openHost(on, { open: false })
  await $.session.start(startHere)
  expect(seen.opened).toHaveLength(0)
})

test('a non-interactive session never opens the pane', async ($, on) => {
  const seen = openHost(on)
  await $.session.start({ ...startHere, isInteractive: false })
  expect(seen.opened).toHaveLength(0)
})

test('/margin remembers whether it left the pane open', async ($, on) => {
  const store: Record<string, unknown> = {}
  openHost(on, store)
  await $.session.start(startHere)
  await toggle($)
  expect(store.open).toBe(false)
  await toggle($)
  expect(store.open).toBe(true)
})

test('closing the pane any way but an unload is remembered', { plugins: [closer] }, async ($, on) => {
  const store: Record<string, unknown> = {}
  openHost(on, store)
  await $.session.start(startHere)
  await $.command.run({ command: 'close-panel', args: '', origin: { kind: 'composer' } } as any)
  expect(store.open).toBe(false)
})

test('/margin shows a pane waiting for room, not closes it', async ($, on) => {
  const store: Record<string, unknown> = {}
  const seen = openHost(on, store, false)
  await $.session.start(startHere)
  await toggle($)
  expect(seen.closed).toHaveLength(0)
  expect(store.open).toBe(true)
})

// The shown tab as the plugin leaves it: the test's `$` cannot read an atom, so `tab` is answered here.
const shownTab = (on: Parameters<TestBody>[1], initial?: string) => {
  const shown = { tab: initial, version: 1 }
  on('state.get', (_$, e, next) => (e.key === 'tab' && shown.tab !== undefined ? { value: { value: shown.tab, version: shown.version } } : next(e)) as any)
  on('state.set', (_$, e, next) => {
    if (e.key !== 'tab') return next(e)
    shown.tab = e.value as string
    return { value: { isSet: true, version: ++shown.version } } as any
  })
  return shown
}
const tabKey = ($: Parameters<TestBody>[0], name: string) => $.command.run({ command: `margin-${name}`, args: '', origin: { kind: 'composer' } } as any)

test('session start registers the tab commands', async ($, on) => {
  const seen = openHost(on)
  await $.session.start(startHere)
  for (const name of ['overview', 'history', 'git']) expect(seen.registered).toContainEqual([`margin-${name}`, true])
})

test('tab commands are hidden', async ($, on) => {
  openHost(on)
  on('command.describe', (_, e) => ({ description: e.description, isHidden: e.isHidden }))
  const describe = (command: string) => $.command.describe({ command, description: '', isHidden: false, immediate: true, provider: { plugin: 'margin', tier: 'user' } } as any)
  expect((await describe('margin-git')).isHidden).toBe(true)
  expect((await describe('margin')).isHidden).toBe(false)
})

test('tab key on a closed pane opens it on that tab', async ($, on) => {
  const store: Record<string, unknown> = { open: false }
  const seen = openHost(on, store)
  const shown = shownTab(on)
  await $.session.start(startHere)
  await tabKey($, 'git')
  expect(marginOnly(seen.opened)).toHaveLength(1)
  expect(shown.tab).toBe('Git')
  expect(store.open).toBe(true)
})

test('tab key on another tab switches, no close', async ($, on) => {
  const seen = openHost(on)
  const shown = shownTab(on, 'Overview')
  await $.session.start(startHere)
  await tabKey($, 'history')
  expect(seen.closed).toHaveLength(0)
  expect(shown.tab).toBe('History')
})

test('tab key on its own tab closes the pane', async ($, on) => {
  const store: Record<string, unknown> = {}
  const seen = openHost(on, store)
  shownTab(on, 'Git')
  await $.session.start(startHere)
  await tabKey($, 'git')
  expect(marginOnly(seen.closed)).toHaveLength(1)
  expect(store.open).toBe(false)
})

test('tab key on a pane waiting for room opens it', async ($, on) => {
  const seen = openHost(on, {}, false)
  const shown = shownTab(on)
  await $.session.start(startHere)
  const before = seen.opened.length
  await tabKey($, 'git')
  expect(seen.closed).toHaveLength(0)
  expect(seen.opened.length).toBeGreaterThan(before)
  expect(shown.tab).toBe('Git')
})

test('alt+o on an open pane with a stale tab closes it', async ($, on) => {
  const seen = openHost(on)
  shownTab(on, 'Nope')
  await $.session.start(startHere)
  await tabKey($, 'overview')
  expect(marginOnly(seen.closed)).toHaveLength(1)
})

test('alt+o on a closed pane reads TOPICS once', async ($, on) => {
  const { clock } = openHost(on, { open: false })
  shownTab(on, 'History')
  on('env.get', () => ({ value: '/home/me' }))
  on('session.id', () => ({ value: 'chat-1' }))
  on('fs.read', () => ({ value: '' }))
  const lines = ['add an intent tab'].map((display, i) => JSON.stringify({ display, timestamp: i + 1, sessionId: 'chat-1' }))
  on('process.run', (_, e) => ran(isHistoryGrep(e.argv) ? lines.join('\n') : ''))
  let asks = 0
  on('model.complete', () => ((asks += 1), { value: { isAnswered: true, text: TOPICS, usage: {} } }) as any)
  await $.session.start(startHere)
  await clock.settle()
  await tabKey($, 'overview')
  await clock.settle()
  expect(asks).toBe(1)
})

// History and claudzilla.json answers from /home/me, a session.start host; the returned array gathers the toasts.
const paletteHost = (on: Parameters<TestBody>[1], config: string, history = '', now = () => 0) => {
  const toasts: string[] = []
  on('clock.now', () => ({ value: now() }))
  on('env.get', () => ({ value: '/home/me' }))
  on('session.id', () => ({ value: 'chat-1' }))
  on('fs.read', (_, e) => ({ value: e.path === '/home/me/claudzilla.json' ? config : history }))
  on('store.keys', () => ({ value: [] }))
  on('command.register', (_, e) => ({ value: { command: e.name } }))
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('ui.toast', (_, e) => {
    toasts.push(e.text)
    return { value: undefined }
  })
  return toasts
}
const paletteStart = ($: Parameters<TestBody>[0]) => $.session.start({ cwd: '/proj', surface: null, isInteractive: false })
const GIT_REPO = {
  status: '## main...origin/main [ahead 1, behind 2]\n M hooks/register.tsx\nA  new.ts\n?? notes.md\n',
  log: 'abc1234ffff abc1234 feat: add thing\nghi9012ffff ghi9012 chore(ci): tidy\njkl3456ffff jkl3456 wip: try\ndef5678ffff def5678 fix(core): old bug\n',
  diff: '80\t4\thooks/register.tsx\0' + '6\t2\tnew.ts\0',
  '--remotes': 'abc1234ffff\nghi9012ffff\njkl3456ffff\n',
  '--count': '142\n',
}
const paletteGitTab = async ($: Parameters<TestBody>[0], on: Parameters<TestBody>[1]) => {
  on('process.run', (_, e) => ran(git(GIT_REPO)(e.argv) ?? ''))
  await paletteStart($)
  const ui = await $.ui.mount({ plugin: 'margin', surface: 'terminal', component: 'Pane', props, requestId: 'margin' })
  await ui.press({ key: 'Git' })
  return ui
}

test('a palette recolours the Git tab; chore follows shared.label', async ($, on) => {
  const config = { palette: { shared: { faint: '#112233', label: '#445566' }, margin: { ahead: '#778899', types: { feat: '#aabbcc' } } } }
  const toasts = paletteHost(on, JSON.stringify(config))
  const ui = await paletteGitTab($, on)
  expect((await ui.find({ type: 'Text', text: '3 files' }))?.props.color).toBe('#112233')
  expect((await ui.find({ type: 'Text', text: '↑3' }))?.props.color).toBe('#778899')
  expect((await ui.find({ type: 'Text', text: /^feat$/, in: 'row:c:abc1234ffff' }))?.props.color).toBe('#aabbcc')
  expect((await ui.find({ type: 'Text', text: /^chore$/, in: 'row:c:ghi9012ffff' }))?.props.color).toBe('#445566')
  expect(toasts).toEqual([])
})

test('a palette label dims the History day line at 60%', async ($, on) => {
  const day = 24 * 60 * 60 * 1000
  const history = [Date.now() - 3 * day, Date.now()].map((timestamp, i) => JSON.stringify({ display: `p${i}`, timestamp, sessionId: 'chat-1' })).join('\n')
  paletteHost(on, JSON.stringify({ palette: { shared: { label: '#ffffff' } } }), history)
  await paletteStart($)
  const ui = await $.ui.mount({ plugin: 'margin', surface: 'terminal', component: 'Pane', props, requestId: 'margin' })
  await ui.press({ key: 'History' })
  await ui.redraw()
  expect((await ui.find({ type: 'Text', text: 'Today' }))?.props.color).toBe('#ffffff')
  const [left] = await ui.findAll({ type: 'Text', text: /^─+ $/ })
  expect(left?.props.color).toBe('#999999')
})

test('bad palette entries: one toast names each, defaults kept', async ($, on) => {
  const config = { palette: { shared: { lable: '#112233' }, margin: { label: '#112233', ahead: 'gold' }, hud: { rampHot: '#ffaa5' } } }
  const toasts = paletteHost(on, JSON.stringify(config))
  const ui = await paletteGitTab($, on)
  expect(toasts).toEqual(['claudzilla.json: ignored palette.shared.lable, palette.margin.label, palette.margin.ahead, palette.hud.rampHot'])
  expect((await ui.find({ type: 'Text', text: '↑3' }))?.props.color).toBe('#d4b860')
  expect((await ui.find({ type: 'Text', text: /^chore$/, in: 'row:c:ghi9012ffff' }))?.props.color).toBe('#9d7cd8')
})

test('an ignored key with control characters shows in the toast without them', async ($, on) => {
  const toasts = paletteHost(on, JSON.stringify({ palette: { shared: { 'bad\u001b[31mkey': '#112233' } } }))
  await paletteStart($)
  expect(toasts).toEqual(['claudzilla.json: ignored palette.shared.bad[31mkey'])
})

test('more than 5 ignored paths: toast names 5, then +N more, cut by code point', async ($, on) => {
  const long = '😀'.repeat(30)
  const toasts = paletteHost(on, JSON.stringify({ palette: { shared: { a: 1, b: 1, c: 1, d: 1, [long]: 1, f: 1, g: 1 } } }))
  await paletteStart($)
  const p = 'palette.shared.'
  expect(toasts).toEqual([`claudzilla.json: ignored ${p}a, ${p}b, ${p}c, ${p}d, ${p}${'😀'.repeat(24)}… +2 more`])
})

test('no palette key: no toast', async ($, on) => {
  const toasts = paletteHost(on, '{}')
  await paletteStart($)
  expect(toasts).toEqual([])
})

test('a broken claudzilla.json: no toast', async ($, on) => {
  const toasts = paletteHost(on, '{ nope')
  await paletteStart($)
  expect(toasts).toEqual([])
})

// A notch with no pointer: a key, or a wheel the terminal reports with no row. Each tab's fallback zone takes it.
const notch = ($: Parameters<TestBody>[0], by: number) =>
  $.ui.scroll({ component: 'Pane', requestId: 'margin', offset: 0, by, bodyRows: 20, contentRows: 20, origin: { kind: 'person' } })

test('a notch with no pointer scrolls the History list', async ($, on) => {
  const start = Date.now() - 60_000
  const history = Array.from({ length: 30 }, (_, i) => JSON.stringify({ display: `p${i}`, timestamp: start + i * 1000, sessionId: 'chat-1' })).join('\n')
  on('clock.now', () => ({ value: 0 }))
  on('env.get', () => ({ value: '/home/me' }))
  on('session.id', () => ({ value: 'chat-1' }))
  on('process.run', (_, e) => ran(isHistoryGrep(e.argv) ? history : ''))
  const ui = await $.ui.mount({ plugin: 'margin', surface: 'terminal', component: 'Pane', props, requestId: 'margin' })
  await ui.press({ key: 'History' })
  await ui.redraw()
  await notch($, 5)
  expect(await ui.find({ key: 'jump:3' })).toBeUndefined()
  expect((await ui.find({ key: 'jump:4' }))?.text).toContain('p25')
  expect(await ui.find({ type: 'Button', key: 'history:up' })).toBeDefined()
})

test('a notch with no pointer scrolls COMMITS and leaves CHANGES', async ($, on) => {
  noHistory(on)
  const files = Array.from({ length: 30 }, (_, i) => ` M file${i}.ts`).join('\n')
  const log = Array.from({ length: 60 }, (_, i) => `c${i}ffff c${i} commit ${i}`).join('\n')
  on('process.run', (_, e) => ran(git({ status: `## main\n${files}\n`, '--count': '60\n', log: `${log}\n` })(e.argv) ?? ''))
  const ui = await $.ui.mount({ plugin: 'margin', surface: 'terminal', component: 'Pane', props, requestId: 'margin' })
  await ui.press({ key: 'Git' })
  await notch($, 5)
  expect(await cueText(ui, 'commits')).toEqual({ up: true, down: true })
  expect(await rowText(ui, /commit 0$/)).toBeUndefined()
  expect(await cueText(ui, 'changes')).toEqual({ up: false, down: true })
  expect(await rowText(ui, /file0\.ts/)).toBeDefined()
})

// Behind the modal the tab's own Texts stay, faded: modal checks look inside it.
const modalTexts = async (ui: { drawn: () => Promise<unknown> }) => textsUnder(ui, 'modal')
const inModal = async (ui: { drawn: () => Promise<unknown> }, text: string | RegExp) =>
  (await modalTexts(ui)).find(t => (typeof text === 'string' ? t.text === text : text.test(t.text)))?.color
const hasInModal = async (ui: { drawn: () => Promise<unknown> }, text: string | RegExp) =>
  (await modalTexts(ui)).some(t => (typeof text === 'string' ? t.text === text : text.test(t.text)))
// A USED modal file row's drawn text and hint, by its place in the list.
const usedRow = async (ui: { find: (q: any) => Promise<any> }, i: number) => {
  const row = (await ui.find({ key: `row:o:m:use:${i}` }))?.props?.props
  return { text: ((row?.left ?? []) as { text: string }[]).map(x => x.text).join(''), hint: ((row?.right ?? []) as { text: string; color?: string }[]) }
}
const usedPane = async ($: Parameters<TestBody>[0], on: Parameters<TestBody>[1]) => {
  on('tool.call', () => ({ result: {} }) as any)
  on('session.cwd', () => ({ value: '/proj' }))
  on('ui.panes', () => ({ value: [{ id: 'margin', isPlaced: true }] }) as any)
  const ui = await agentsPane($, on, {})
  await $.tool.call({ tool: INTENT, ...REPORT } as any)
  return ui
}

test('a USED row is a row Client; a tap opens its modal', async ($, on) => {
  const ui = await usedPane($, on)
  await $.tool.call({ tool: 'Read', file_path: '/proj/a.ts' } as any)
  expect(await pieces(ui, 'o:used:files')).toBeDefined()
  await tapRow(ui, 'o:used:files')
  expect(await ui.find({ type: 'Text', text: 'FILES' })).toBeDefined()
})

test('a USED row taps without steps drawn', async ($, on) => {
  const ui = await usedPane($, on)
  await $.tool.call({ tool: INTENT, ...REPORT, steps: [] } as any)
  await $.tool.call({ tool: 'Read', file_path: '/proj/a.ts' } as any)
  await tapRow(ui, 'o:used:files')
  expect(await ui.find({ type: 'Text', text: 'FILES' })).toBeDefined()
})

test("a USED row press opens that kind's modal; ✕ and a tab change close it", async ($, on) => {
  const ui = await usedPane($, on)
  await $.tool.call({ tool: 'Read', file_path: '/proj/hooks/kit.tsx' } as any)
  await $.tool.call({ tool: 'Read', file_path: '/proj/a.ts' } as any)
  await $.tool.call({ tool: 'Grep', pattern: 'x' } as any)
  await tapRow(ui, 'o:used:files')
  expect(await ui.find({ type: 'Text', text: 'FILES' })).toBeDefined()
  expect(await ui.find({ type: 'Text', text: '2 total' })).toBeDefined()
  expect(await hasInModal(ui, 'x')).toBe(false)
  const row = (await pieces(ui, 'o:m:use:1'))!
  expect(row.find(x => x.text === 'hooks')?.color).toBe('#808286')
  expect(row.find(x => x.text === '/')?.color).toBe('promptBorder')
  expect(row.find(x => x.text === '   └ ')?.color).toBe('promptBorder')
  await ui.press({ key: 'm:x' })
  expect(await ui.find({ type: 'Box', key: 'modal' })).toBeUndefined()
  await tapRow(ui, 'o:used:files')
  // The lit row behind the fade closes it too.
  await tapRow(ui, 'o:used:files')
  expect(await ui.find({ type: 'Box', key: 'modal' })).toBeUndefined()
  await tapRow(ui, 'o:used:files')
  await ui.press({ key: 'History' })
  await ui.press({ key: 'Overview' })
  expect(await ui.find({ type: 'Box', key: 'modal' })).toBeUndefined()
})

// A row press while a draw waits on its reads (a USED modal's cwd) acts on the rows the last draw drew.
test('a row press while a draw waits on its reads still acts', async ($, on) => {
  let held: Promise<unknown> | undefined
  const views: (string | undefined)[] = []
  let viewed!: () => void
  const viewing = new Promise<void>(done => (viewed = done))
  let reached!: () => void
  const reading = new Promise<void>(done => (reached = done))
  on('ui.view', (_, e) => {
    views.push(e.agentId)
    viewed()
    return { value: {} }
  })
  on('tool.call', () => ({ result: {} }) as any)
  on('session.cwd', () => {
    const now = held
    held = undefined
    if (now) reached()
    return (now ?? { value: '/proj' }) as any
  })
  on('ui.panes', () => ({ value: [{ id: 'margin', isPlaced: true }] }) as any)
  const ui = await agentsPane($, on, { a1: 'running' })
  await $.tool.call({ tool: INTENT, ...AGENTS_REPORT } as any)
  await spawn($, 'Read code')
  await $.tool.call({ tool: 'Read', file_path: '/proj/a.ts' } as any)
  await ui.drawn()
  held = new Promise(() => undefined)
  // The press settles only with every draw, the held one too: not awaited.
  tapRow(ui, 'o:used:files').catch(() => {})
  await reading
  void ui.press({ key: 'git:o:agent:0:0' })
  await viewing
  expect(views).toEqual(['a1'])
})

test('a FILES modal row is a row Client', async ($, on) => {
  const ui = await usedPane($, on)
  await $.tool.call({ tool: 'Read', file_path: '/proj/a.ts' } as any)
  await tapRow(ui, 'o:used:files')
  expect(await pieces(ui, 'o:m:use:0')).toBeDefined()
})

for (const [name, key] of [['a pending step row', 'o:step:1'], ['a planned agent row', 'o:agent:1:0']] as const)
  test(`${name} lights on hover and a tap does nothing`, async ($, on) => {
    const views: unknown[] = []
    on('ui.view', (_, e) => (views.push(e), { value: {} }))
    const ui = await agentsPane($, on, {})
    await $.tool.call({ tool: INTENT, ...AGENTS_REPORT } as any)
    const lit = findIn(await ui.drawn(), n => n.hover?.backgroundColor === '#0f1c28' && findIn(n, c => c.props?.key === `row:${key}`).length > 0)
    expect(lit.length).toBeGreaterThan(0)
    await tapRow(ui, key)
    expect(views).toEqual([])
  })

test('web rows: a page links in parts, a search says search; other rows name their source', async ($, on) => {
  const ui = await usedPane($, on)
  await $.tool.call({ tool: 'WebSearch', query: 'ink overlay' } as any)
  await $.tool.call({ tool: 'WebFetch', url: 'https://github.com/vadimdemedes/ink?tab=api#position' } as any)
  await $.tool.call({ tool: 'mcp__claude_ai_slack__slack_send_message' } as any)
  // Wide enough that the page is not cut.
  await ui.redraw({ ...props, bodyColumns: 80 })
  await tapRow(ui, 'o:used:web')
  expect((await ui.find({ type: 'Link' }))?.props.href).toBe('https://github.com/vadimdemedes/ink?tab=api#position')
  expect(await hasInModal(ui, 'github.com')).toBe(true)
  expect(await inModal(ui, 'github.com')).toBeUndefined()
  expect(await inModal(ui, 'vadimdemedes')).toBe('#808286')
  expect(await inModal(ui, /^\?tab=api#position$/)).toBe('#808080')
  expect(await inModal(ui, 'search')).toBe('#808080')
  await ui.press({ key: 'm:x' })
  await tapRow(ui, 'o:used:other')
  expect(await hasInModal(ui, 'slack_send_message')).toBe(true)
  expect(await inModal(ui, 'slack_send_message')).toBeUndefined()
  expect(await inModal(ui, 'slack')).toBe('#808080')
})

test('a web page too wide for the modal ends in …', async ($, on) => {
  const ui = await usedPane($, on)
  await $.tool.call({ tool: 'WebFetch', url: 'https://example.com/' + 'a'.repeat(300) } as any)
  await tapRow(ui, 'o:used:web')
  expect(await hasInModal(ui, /…$/)).toBe(true)
})

test('each FILES reader has its colour: Claude the accent, common types their own, any other name one of the set, an unknown agent faint', async ($, on) => {
  const ui = await usedPane($, on)
  await spawn($, 'one', { subagentType: 'general-purpose' })
  await spawn($, 'two', { subagentType: 'caveman:cavecrew-reviewer' })
  await spawn($, 'three', { subagentType: 'caveman:cavecrew-investigator' })
  await spawn($, 'four', { subagentType: 'caveman:cavecrew-builder' })
  await spawn($, 'five', { name: 'scout' })
  // A launch name keeps its type's colour: this reviewer shows as critic, in the reviewer's colour.
  await spawn($, 'six', { name: 'critic', subagentType: 'caveman:cavecrew-reviewer' })
  await $.tool.call({ tool: 'Read', file_path: '/proj/m.ts' } as any)
  for (const n of [1, 2, 3, 4, 5, 6]) await $.tool.call({ tool: 'Read', file_path: `/proj/${n}.ts`, agentId: `a${n}` } as any)
  await $.tool.call({ tool: 'Read', file_path: '/proj/z.ts', agentId: 'zz' } as any)
  // Tall enough for all 8 readers and their files, wide enough for each name beside its total.
  await ui.redraw({ ...props, bodyColumns: 60, scroll: { offset: 0, bodyRows: 40 } })
  await tapRow(ui, 'o:used:files')
  const colour = new Map((await modalTexts(ui)).map(t => [t.text, t.color]))
  expect(['Claude', 'general-purpose', 'cavecrew-reviewer', 'cavecrew-investigator', 'cavecrew-builder', 'critic', 'agent'].map(n => colour.get(n))).toEqual(['claude', '#e8927c', '#d17fcf', '#b3c46a', '#c8b08a', '#d17fcf', '#808080'])
  // Any other name takes a colour no common type has.
  expect(['#7f9cb0', '#8a8fe0']).toContain(colour.get('scout'))
})

test('the FILES branch name: launch name, else type without the plugin, else agent', async ($, on) => {
  const ui = await usedPane($, on)
  await spawn($, 'one', { name: 'scout' })
  await spawn($, 'two', { subagentType: 'caveman:cavecrew-investigator' })
  await $.tool.call({ tool: 'Read', file_path: '/proj/a.ts', agentId: 'a1' } as any)
  await $.tool.call({ tool: 'Read', file_path: '/proj/b.ts', agentId: 'a2' } as any)
  await $.tool.call({ tool: 'Read', file_path: '/proj/c.ts', agentId: 'zz' } as any)
  // Wide enough for each name beside its total.
  await ui.redraw({ ...props, bodyColumns: 60 })
  await tapRow(ui, 'o:used:files')
  const texts = (await modalTexts(ui)).map(t => t.text)
  // Latest reader first.
  expect(texts.filter(t => ['scout', 'cavecrew-investigator', 'agent'].includes(t))).toEqual(['agent', 'cavecrew-investigator', 'scout'])
  expect((await usedRow(ui, 0)).hint).toEqual([])
})

test('the FILES modal: Claude first, a file under two readers shows twice, a re-read shows ×N faint, the total counts calls', async ($, on) => {
  const ui = await usedPane($, on)
  await spawn($, 'one', { name: 'scout' })
  await $.tool.call({ tool: 'Read', file_path: '/proj/a.ts', agentId: 'a1' } as any)
  await $.tool.call({ tool: 'Read', file_path: '/proj/a.ts', agentId: 'a1' } as any)
  await $.tool.call({ tool: 'Read', file_path: '/proj/a.ts' } as any)
  await $.tool.call({ tool: 'Read', file_path: '/proj/b.ts' } as any)
  await $.tool.call({ tool: 'Read', file_path: '/proj/c.ts', agentId: 'a1' } as any)
  await $.tool.call({ tool: 'Read', file_path: '/proj/d.ts', agentId: 'a1' } as any)
  await $.tool.call({ tool: 'Read', file_path: '/proj/e.ts', agentId: 'a1' } as any)
  await tapRow(ui, 'o:used:files')
  expect(await ui.find({ type: 'Text', text: '7 total' })).toBeDefined()
  const texts = (await modalTexts(ui)).map(t => t.text)
  expect(texts.indexOf('Claude')).toBeLessThan(texts.indexOf('scout'))
  expect(texts.filter(t => t === 'FILES')).toHaveLength(1)
  const rows = await Promise.all([0, 1, 2, 3, 4, 5].map(i => usedRow(ui, i)))
  expect(rows.map(r => r.text.replace(/^[ │├└]+/, ''))).toEqual(['b.ts', 'a.ts', 'e.ts', 'd.ts', 'c.ts', 'a.ts'])
  expect(rows.map(r => r.hint)).toEqual([[], [], [], [], [], [{ text: '×2', color: '#808080' }]])
  expect(rows[0]!.text).toMatch(/^ │ ├ /)
  expect(rows[1]!.text).toMatch(/^ │ └ /)
  expect(rows[5]!.text).toMatch(/^   └ /)
})

test('FILES branch names cut at one column, 2 before the widest total', async ($, on) => {
  const ui = await usedPane($, on)
  await spawn($, 'one', { name: `scout-${'a'.repeat(40)}` })
  await spawn($, 'two', { name: `scout-${'b'.repeat(40)}` })
  await $.tool.call({ tool: 'Read', file_path: '/proj/a.ts', agentId: 'a1' } as any)
  for (let i = 0; i < 10; i++) await $.tool.call({ tool: 'Read', file_path: `/proj/b${i}.ts`, agentId: 'a2' } as any)
  await tapRow(ui, 'o:used:files')
  const texts = (await modalTexts(ui)).map(t => t.text)
  expect(texts).toContain('1 total')
  expect(texts).toContain('10 total')
  const a = texts.find(t => /^scout-a+…$/.test(t))
  const b = texts.find(t => /^scout-b+…$/.test(t))
  expect(a).toBeDefined()
  expect(b?.length).toBe(a?.length)
})

test('a FILES path with no hint stops 2 before the totals column', async ($, on) => {
  const ui = await usedPane($, on)
  await $.tool.call({ tool: 'Read', file_path: '/proj/claude/rules/response-format.md' } as any)
  await tapRow(ui, 'o:used:files')
  const modal = await ui.find({ type: 'Box', key: 'modal' })
  const row = await usedRow(ui, 0)
  expect(row.hint).toEqual([])
  expect(row.text.length + 2 + '1 total'.length).toBeLessThanOrEqual(modal!.props.width - 4)
})

test('a USED modal reader shows its 3 newest and its total; show all opens the whole list stacked', async ($, on) => {
  const ui = await usedPane($, on)
  await spawn($, 'one', { name: 'scout' })
  await $.tool.call({ tool: 'Read', file_path: '/proj/mine.ts' } as any)
  for (let i = 0; i < 60; i++) await $.tool.call({ tool: 'Read', file_path: `/proj/f${i}.ts`, agentId: 'a1' } as any)
  await $.tool.call({ tool: 'Read', file_path: '/proj/f0.ts', agentId: 'a1' } as any)
  await tapRow(ui, 'o:used:files')
  expect(await ui.find({ type: 'Text', text: '62 total' })).toBeDefined()
  expect(await hasInModal(ui, '1 total')).toBe(true)
  expect(await hasInModal(ui, '61 total')).toBe(true)
  const rows = await Promise.all([0, 1, 2, 3, 4].map(i => usedRow(ui, i)))
  expect(rows.map(r => r.text)).toEqual([' │ └ mine.ts', '   ├ f0.ts', '   ├ f59.ts', '   └ f58.ts', ''])
  // One column further in than the names, which start at column 5.
  const texts = (await modalTexts(ui)).map(t => t.text)
  expect(texts[texts.indexOf('show all') - 1]).toBe('      ')
  await ui.press({ key: 'm:all:a1' })
  const stack = await textsUnder(ui, 'stack')
  expect(stack.some(t => t.text === 'scout')).toBe(true)
  expect(stack.some(t => t.text === '61 total')).toBe(true)
  expect((await ui.find({ key: 'row:o:s:use:0' }))?.props?.props.left.map((x: { text: string }) => x.text).join('')).toBe(' ├ f0.ts')
  expect(stack.some(t => t.text.includes('more'))).toBe(true)
  await ui.press({ key: 's:x' })
  expect(await ui.find({ type: 'Box', key: 'stack' })).toBeUndefined()
  expect(await ui.find({ type: 'Box', key: 'modal' })).toBeDefined()
})

test('a web reader caps its pages too: a search with many pages shows 3 rows, then show all', async ($, on) => {
  const ui = await usedPane($, on)
  await spawn($, 'one', { name: 'scout' })
  await $.tool.call({ tool: 'WebSearch', query: 'ink overlay', agentId: 'a1' } as any)
  for (let i = 0; i < 6; i++) await $.tool.call({ tool: 'WebFetch', url: `https://e.com/p${i}`, agentId: 'a1' } as any)
  await tapRow(ui, 'o:used:web')
  const links = findIn(await ui.drawn(), n => n.type === 'Link' && findIn(n, () => true).length >= 0).map(n => n.props.href)
  expect(links).toHaveLength(2)
  expect(await ui.find({ key: 'm:all:a1' })).toBeDefined()
  const glyphs = (await modalTexts(ui)).map(t => t.text).filter(t => /^ [ │├└ ]+$/.test(t) && t.trim() !== '')
  expect(glyphs).toEqual([' └ ', '   └', '     ├', '     └'])
})

test('under a show all stack the USED modal fades, and each layer is as wide as its own rows', async ($, on) => {
  const ui = await usedPane($, on)
  await spawn($, 'one', { name: 'scout' })
  await ui.redraw({ ...props, bodyColumns: 80 })
  // Long paths first, so they sit behind "show all"; the 3 newest are short.
  for (const n of ['a', 'b', 'c']) await $.tool.call({ tool: 'Read', file_path: `/proj/${'deep/'.repeat(6)}${n}.ts`, agentId: 'a1' } as any)
  for (const n of ['x', 'y', 'z']) await $.tool.call({ tool: 'Read', file_path: `/proj/${n}.ts`, agentId: 'a1' } as any)
  await tapRow(ui, 'o:used:files')
  const before = (await ui.find({ type: 'Box', key: 'modal' }))!.props.width
  await ui.press({ key: 'm:all:a1' })
  expect((await ui.find({ type: 'Box', key: 'modal' }))!.props.width).toBe(before)
  expect((await ui.find({ type: 'Box', key: 'stack' }))!.props.width).toBeGreaterThan(before)
  expect((await modalTexts(ui)).find(t => t.text === 'FILES')?.color).toBe(DIMMED)
  expect((await textsUnder(ui, 'stack')).find(t => t.text === 'scout')?.color).not.toBe(DIMMED)
})

// A modal row's drawn text without its glyphs, from Clients (pages are Links, so also from Texts).
const treeRows = async (ui: { drawn: () => Promise<unknown> }) =>
  (await modalTexts(ui)).map(t => t.text)

test('the WEB modal: pages sit under their search, an unparented page under the reader, ×N and search at the right', async ($, on) => {
  const ui = await usedPane($, on)
  await spawn($, 'one', { name: 'scout' })
  const call = (tool: string, arg: Record<string, string>, agentId?: string) => $.tool.call({ tool, ...arg, ...(agentId && { agentId }) } as any)
  await call('WebFetch', { url: 'https://code.claude.com/docs/en/hooks' })
  await call('WebFetch', { url: 'https://docs.anthropic.com/claude-code' }, 'a1')
  await call('WebSearch', { query: 'ink absolute position overlay' }, 'a1')
  await call('WebFetch', { url: 'https://github.com/vadimdemedes/ink?tab=api' }, 'a1')
  await call('WebFetch', { url: 'https://github.com/vadimdemedes/ink?tab=api' }, 'a1')
  await call('WebFetch', { url: 'https://npmjs.com/package/ink' }, 'a1')
  await call('WebSearch', { query: 'ink box hover scope' }, 'a1')
  await call('WebFetch', { url: 'https://github.com/vadimdemedes/ink/issues/12' }, 'a1')
  await tapRow(ui, 'o:used:web')
  expect(await ui.find({ type: 'Text', text: '8 total' })).toBeDefined()
  // The modal shows scout's first 3 rows, its pages counted; show all has the rest.
  const links = findIn(await ui.drawn(), n => n.type === 'Link').map(n => n.props.href)
  expect(links).toEqual(['https://code.claude.com/docs/en/hooks', 'https://github.com/vadimdemedes/ink/issues/12'])
  const texts = await treeRows(ui)
  expect(texts.indexOf('Claude')).toBeLessThan(texts.indexOf('scout'))
  expect(texts.indexOf('ink box hover scope')).toBeLessThan(texts.indexOf('ink absolute position overlay'))
  expect(await inModal(ui, 'ink box hover scope')).toBeUndefined()
  expect(texts.filter(t => t === '    search')).toHaveLength(2)
  expect(await inModal(ui, '    search')).toBe('#808080')
  const glyphs = (await modalTexts(ui)).map(t => t.text).filter(t => /^ [ │├└ ]+$/.test(t) && t.trim() !== '')
  expect(glyphs).toEqual([' ├ ', ' │ └', ' └ ', '   ├', '   │ └', '   └'])
  await ui.press({ key: 'm:all:a1' })
  const stack = (await ui.find({ type: 'Box', key: 'stack' }))!
  expect(findIn(stack, n => n.type === 'Link').map(n => n.props.href)).toEqual([
    'https://github.com/vadimdemedes/ink/issues/12',
    'https://npmjs.com/package/ink',
    'https://github.com/vadimdemedes/ink?tab=api',
    'https://docs.anthropic.com/claude-code',
  ])
  const inStack = await textsUnder(ui, 'stack')
  expect(inStack.find(t => t.text === '×2        ')?.color).toBe('#808080')
  expect(inStack.map(t => t.text).filter(t => /^ [ │├└ ]+$/.test(t) && t.trim() !== '')).toEqual([' ├', ' │ └', ' ├', ' │ ├', ' │ └', ' └'])
})

test('the other modal: an agent Grep sits under its agent with grep at the right and no agent name there', async ($, on) => {
  const ui = await usedPane($, on)
  await spawn($, 'one', { name: 'scout' })
  await $.tool.call({ tool: 'Grep', pattern: 'rowHover', agentId: 'a1' } as any)
  await $.tool.call({ tool: 'Grep', pattern: 'rowHover', agentId: 'a1' } as any)
  await $.tool.call({ tool: 'Grep', pattern: 'x' } as any)
  await tapRow(ui, 'o:used:other')
  expect(await ui.find({ type: 'Text', text: '3 total' })).toBeDefined()
  const texts = await treeRows(ui)
  expect(texts.indexOf('Claude')).toBeLessThan(texts.indexOf('scout'))
  expect(texts.indexOf('scout')).toBeLessThan(texts.indexOf('rowHover'))
  expect(texts.filter(t => t === 'scout')).toHaveLength(1)
  expect(await inModal(ui, '    grep')).toBe('#808080')
  expect(await inModal(ui, '×2  grep')).toBe('#808080')
})

test('a USED modal pads the count to the widest and the source after it, and narrows to its rows', async ($, on) => {
  const ui = await usedPane($, on)
  for (let n = 0; n < 12; n++) await $.tool.call({ tool: 'Grep', pattern: 'a' } as any)
  await $.tool.call({ tool: 'Grep', pattern: 'b' } as any)
  await $.tool.call({ tool: 'Grep', pattern: 'b' } as any)
  await $.tool.call({ tool: 'mcp__context7__query-docs', query: 'c' } as any)
  await tapRow(ui, 'o:used:other')
  expect(await hasInModal(ui, '×12  grep    ')).toBe(true)
  expect(await hasInModal(ui, ' ×2  grep    ')).toBe(true)
  expect(await hasInModal(ui, '     context7')).toBe(true)
  const modal = await ui.find({ type: 'Box', key: 'modal' })
  expect(modal?.props.width).toBeLessThan(props.bodyColumns - 4)
})

test('the memory and skills modals count calls and show the reader tree', async ($, on) => {
  const ui = await usedPane($, on)
  await $.tool.call({ tool: 'Read', file_path: '/home/u/.claude/projects/p/memory/a.md' } as any)
  await $.tool.call({ tool: 'Read', file_path: '/home/u/.claude/projects/p/memory/a.md' } as any)
  await $.tool.call({ tool: 'Skill', skill: 'init' } as any)
  await tapRow(ui, 'o:used:memory')
  expect(await ui.find({ type: 'Text', text: '2 total' })).toBeDefined()
  expect(await hasInModal(ui, 'Claude')).toBe(true)
  expect((await usedRow(ui, 0)).hint).toEqual([{ text: '×2', color: '#808080' }])
  await ui.press({ key: 'm:x' })
  await tapRow(ui, 'o:used:skills')
  expect(await hasInModal(ui, 'Claude')).toBe(true)
})

test('a USED modal draws a stored entry without byReader', async ($, on) => {
  on('state.set', (_, e, next) => {
    if (e.key === 'used') {
      const { byReader, parentOf, ...old } = (e.value as any).kinds.files ?? {}
      return next({ ...e, value: { ...(e.value as any), kinds: { files: old } } } as any)
    }
    return next(e)
  })
  const ui = await usedPane($, on)
  await $.tool.call({ tool: 'Read', file_path: '/proj/a.ts' } as any)
  await $.tool.call({ tool: 'Read', file_path: '/proj/b.ts' } as any)
  await $.tool.call({ tool: 'Read', file_path: '/proj/c.ts' } as any)
  await tapRow(ui, 'o:used:files')
  expect((await Promise.all([0, 1, 2].map(i => usedRow(ui, i)))).map(r => r.text.replace(/^[ │├└]+/, ''))).toEqual(['c.ts', 'b.ts', 'a.ts'])
  expect(await hasInModal(ui, 'Claude')).toBe(true)
})

test('a skill named __proto__ draws with no source hint', async ($, on) => {
  const ui = await usedPane($, on)
  await $.tool.call({ tool: 'Skill', skill: '__proto__' } as any)
  await tapRow(ui, 'o:used:skills')
  expect(await hasInModal(ui, '__proto__')).toBe(true)
  expect(await hasInModal(ui, /object Object/)).toBe(false)
})

test('readersOf: a byReader stored as an object by an earlier build reads as missing', () => {
  const old = { main: 1, agents: 0, names: ['/r/a.ts'], fromAgents: [], byReader: { main: { '/r/a.ts': 1 } } } as any
  expect(readersOf(old)).toEqual([['main', [['/r/a.ts', 1]]]])
  expect(recordUse({ kinds: { files: old }, stale: [], seen: [] }, { tool: 'Read', file_path: '/r/b.ts' }).kinds.files!.byReader).toEqual([['main', [['/r/b.ts', 1], ['/r/a.ts', 1]]]])
})

test('while waiting, USED holds no row to press', async ($, on) => {
  on('prompt.submit', (_, e) => ({ text: e.text }) as any)
  const ui = await usedPane($, on)
  await $.tool.call({ tool: 'Read', file_path: '/proj/old.ts' } as any)
  await turnEnd($)
  await $.prompt.submit({ text: 'next', wait: false, origin: { kind: 'composer' } })
  await $.tool.call({ tool: 'Read', file_path: '/proj/new.ts' } as any)
  await ui.drawn()
  expect(await ui.find({ key: 'o:used:files' })).toBeUndefined()
  expect(await ui.find({ type: 'Text', text: 'taking stock…' })).toBeDefined()
})

test('a long path is cut from the left, the file name whole; a name with control characters draws as spaces', async ($, on) => {
  const ui = await usedPane($, on)
  await $.tool.call({ tool: 'Read', file_path: `/proj/${'deep/'.repeat(12)}kit.tsx` } as any)
  await $.tool.call({ tool: 'Grep', pattern: 'a\nb\tc' } as any)
  await tapRow(ui, 'o:used:files')
  expect((await usedRow(ui, 0)).text).toMatch(/^   [├└] …/)
  expect((await usedRow(ui, 0)).text).toMatch(/kit\.tsx$/)
  await ui.press({ key: 'm:x' })
  await tapRow(ui, 'o:used:other')
  expect(await hasInModal(ui, 'a b c')).toBe(true)
})

test('a USED modal row without a hint draws no right side, so its gap takes no room', async ($, on) => {
  const ui = await usedPane($, on)
  await $.tool.call({ tool: 'WebFetch', url: 'https://example.com/a' } as any)
  await tapRow(ui, 'o:used:web')
  const rows: number[] = []
  const walk = (n: any, inside: boolean) => {
    if (!n || typeof n !== 'object') return
    if (Array.isArray(n)) return n.forEach(x => walk(x, inside))
    const here = inside || n.props?.key === 'modal'
    const kids = [n.children, n.props?.children].flat().filter(x => x !== undefined && x !== null && x !== '' && x !== false)
    if (here && n.type === 'Box' && n.props?.gap === 2 && n.props?.justifyContent === 'space-between') rows.push(kids.length)
    walk(kids, here)
  }
  walk(await ui.drawn(), false)
  // The heading and the reader keep their right text; the one row has none.
  expect(rows).toEqual([2, 2, 1])
})

test('numbers in ASK, TAKE and PLAN are counted; ids, versions and times are not', async ($, on) => {
  const ui = await intentPane($, on)
  await $.tool.call({ tool: INTENT, ...REPORT, wants: 'fix 67 tests in v1.8 #235 by 11h', take: { stance: 'fine', label: 'clear', why: 'only 3 files' }, steps: [{ text: 'run 4 checks', status: 'pending' }] } as any)
  await ui.drawn()
  const claude = async (key: string) => (await textsUnder(ui, key)).filter(t => t.color === 'claude').map(t => t.text)
  expect(await claude('ASK')).toEqual(['67'])
  expect(await claude('TAKE')).toEqual(['3'])
  expect((await pieces(ui, 'o:step:0'))?.find(x => x.text === '4')?.color).toBe('claude')
})

test('the footer count: numbers claude, / and steps faint', async ($, on) => {
  const ui = await intentPane($, on)
  await $.tool.call({ tool: INTENT, ...REPORT } as any)
  await ui.drawn()
  expect(await countText(ui)).toBe('0/2 steps')
  expect((await footerTexts(ui)).find(t => /steps$/.test(t.text) && t.children.length > 1)?.children.map((c: any) => [c.children[0], c.props.color])).toEqual([['0', 'claude'], ['/', '#808080'], ['2', 'claude'], [' steps', '#808080']])
})

test('tree glyphs take the border color', async ($, on) => {
  const ui = await agentsPane($, on, { a1: 'running' })
  await $.tool.call({ tool: INTENT, ...AGENTS_REPORT } as any)
  await spawn($, 'Read code')
  await ui.drawn()
  expect((await pieces(ui, 'o:agent:0:0'))?.[0]).toMatchObject({ text: '  └ ', color: 'promptBorder' })
})

test("STEPS' top cue is a blank row; a Git modal keeps its ruled cue", async ($, on) => {
  const { ui, wheel } = await stepsPane($, on, 1)
  await wheel(3)
  expect(await ui.find({ type: 'Button', key: 'steps:up' })).toBeDefined()
  expect((await textsUnder(ui, 'steps:up-row')).filter(t => /─/.test(t.text))).toEqual([])
})

// The test's `$` cannot write an atom, so `notices` is answered on read.
const flag = (on: Parameters<TestBody>[1], value: string[]) =>
  on('state.get', (_$, e, next) => (e.key === 'notices' ? { value: { value, version: 1 } } : next(e)) as any)

test('a flagged tab name is warning', async ($, on) => {
  noHistory(on)
  flag(on, ['History'])
  const ui = await $.ui.mount({ plugin: 'margin', surface: 'terminal', component: 'Pane', props: wideProps, requestId: 'margin' })
  expect((await ui.find({ type: 'Text', text: 'History' }))?.props.color).toBe('warning')
})

test('basic glyphs: a flagged key letter is warning', async ($, on) => {
  noHistory(on)
  on('fs.exists', (_, e) => ({ value: String((e as any).path ?? '').endsWith('.claudzilla-basic-glyphs') }))
  flag(on, ['Git'])
  const ui = await $.ui.mount({ plugin: 'margin', surface: 'terminal', component: 'Pane', props: { ...props, bodyColumns: 26 }, requestId: 'margin' })
  expect((await textsUnder(ui, 'tab:Git')).find(t => t.text.trim() === 'g')?.color).toBe('warning')
})

test('a flagged shown tab keeps the accent', async ($, on) => {
  noHistory(on)
  flag(on, ['Overview'])
  const ui = await $.ui.mount({ plugin: 'margin', surface: 'terminal', component: 'Pane', props: wideProps, requestId: 'margin' })
  expect((await ui.find({ type: 'Text', text: 'Overview' }))?.props).toMatchObject({ color: 'claude', bold: true })
})

test('every Overview rule spans the body, and no narrower cut clips it', async ($, on) => {
  const ui = await intentPane($, on)
  await $.tool.call({ tool: INTENT, ...REPORT } as any)
  await ui.drawn()
  const rules: { len: number; cuts: any[] }[] = []
  const walk = (n: any, cuts: any[]) => {
    if (!n || typeof n !== 'object') return
    if (Array.isArray(n)) return n.forEach(x => walk(x, cuts))
    const kids = [n.children, n.props?.children].flat().filter(x => x !== undefined && x !== null)
    if (n.type === 'Text' && kids.length && kids.every(x => typeof x === 'string') && /^─+$/.test(kids.join(''))) rules.push({ len: kids.join('').length, cuts })
    if (n.type === 'Box' && n.props?.key === 'tabs-base') return
    walk(kids, n.type === 'Box' && n.props?.overflow === 'hidden' ? [...cuts, n.props] : cuts)
  }
  walk(await ui.drawn(), [])
  // TAKE's and STEPS' from the text column to the body's edge; the footer's from the body's first column to the panel's edge.
  expect(rules.map(r => r.len)).toEqual([props.bodyColumns - 7, props.bodyColumns - 7, props.bodyColumns])
  // A cut around a rule reaches out over the margins, or it trims the rule's ends.
  expect(rules.flatMap(r => r.cuts).filter(c => c.height === undefined && c.marginX !== -1)).toEqual([])
})

const MAP_JSON = JSON.stringify({ map: { '6': { min: 3.1, notice: true }, '4': { min: 1.8, notice: false } } })
const mapHost = async ($: Parameters<TestBody>[0], on: Parameters<TestBody>[1], map = MAP_JSON, bursarOn = true) => {
  let stored: any
  paletteHost(on, JSON.stringify({ experimental: { bursar: bursarOn } }), map, () => 60_000)
  on('process.run', () => ran(''))
  on('turn.complete', (_, e) => ({ text: e.answer }) as any)
  on('prompt.submit', (_, e) => ({ text: e.text }) as any)
  on('state.set', (_, e, next) => {
    if (e.key === 'intent') stored = e.value
    return next(e)
  })
  await paletteStart($)
  await $.ui.mount({ plugin: 'margin', surface: 'terminal', component: 'Pane', props, requestId: 'margin' })
  await $.prompt.submit({ text: 'go', wait: false, origin: { kind: 'composer' } })
  const send = async (estimate: unknown) => {
    const out = await $.tool.call({ tool: INTENT, ...REPORT, estimate } as any)
    await turnEnd($)
    return out
  }
  const next = () => $.prompt.submit({ text: 'again', wait: false, origin: { kind: 'composer' } })
  return { send, next, stored: () => stored?.estimate }
}

test('intent: a mapped first report returns the mapped line and stores mapped minutes', async ($, on) => {
  const h = await mapHost($, on)
  expect(await h.send({ usd: 2.5, min: 6 })).toMatchObject({ result: 'bursar: Mapped: ~3.1 min, notice.' })
  expect(h.stored()).toEqual({ usd: 2.5, min: 3.1 })
})

test('intent: a 4-minute guess with a no-notice entry returns the no-notice line', async ($, on) => {
  const h = await mapHost($, on)
  expect(await h.send({ usd: 2.5, min: 4 })).toMatchObject({ result: 'bursar: Mapped: ~1.8 min, no time notice.' })
  expect(h.stored()).toEqual({ usd: 2.5, min: 1.8 })
})

test('intent: a second turn maps its first report again', async ($, on) => {
  const h = await mapHost($, on)
  expect(await h.send({ usd: 2.5, min: 6 })).toMatchObject({ result: 'bursar: Mapped: ~3.1 min, notice.' })
  expect(h.stored()).toEqual({ usd: 2.5, min: 3.1 })
  await h.next()
  expect(await h.send({ usd: 2.5, min: 6 })).toMatchObject({ result: 'bursar: Mapped: ~3.1 min, notice.' })
  expect(h.stored()).toEqual({ usd: 2.5, min: 3.1 })
})

test('intent: a second report in the turn is raw', async ($, on) => {
  const h = await mapHost($, on)
  await h.send({ usd: 2.5, min: 6 })
  expect(await h.send({ usd: 2.5, min: 6 })).toMatchObject({ result: 'ok' })
  expect(h.stored()).toEqual({ usd: 2.5, min: 6 })
})

test("intent: an unmapped first report makes the turn's later reports raw", async ($, on) => {
  const h = await mapHost($, on)
  expect(await h.send({ usd: 2.5, min: 13 })).toMatchObject({ result: 'ok' })
  expect(await h.send({ usd: 2.5, min: 6 })).toMatchObject({ result: 'ok' })
  expect(h.stored()).toEqual({ usd: 2.5, min: 6 })
})

test('intent: no entry gives ok and raw minutes', async ($, on) => {
  const h = await mapHost($, on)
  expect(await h.send({ usd: 2.5, min: 13 })).toMatchObject({ result: 'ok' })
  expect(h.stored()).toEqual({ usd: 2.5, min: 13 })
})

test('intent: Bursar off gives ok and raw minutes', async ($, on) => {
  const h = await mapHost($, on, MAP_JSON, false)
  expect(await h.send({ usd: 2.5, min: 6 })).toMatchObject({ result: 'ok' })
  expect(h.stored()).toEqual({ usd: 2.5, min: 6 })
})

for (const [name, map] of [['missing', ''], ['malformed', 'not json']]) {
  test(`intent: a ${name} map gives ok and raw minutes`, async ($, on) => {
    const h = await mapHost($, on, map)
    expect(await h.send({ usd: 2.5, min: 6 })).toMatchObject({ result: 'ok' })
    expect(h.stored()).toEqual({ usd: 2.5, min: 6 })
  })
}

for (const estimate of [{ usd: 0, min: 6 }, { usd: 2.5, min: -1 }, { usd: 2.5, min: NaN }, { usd: 2.5, min: '6' }]) {
  test(`intent: invalid first estimate ${JSON.stringify(estimate)} gives ok, then a valid one maps`, async ($, on) => {
    const h = await mapHost($, on)
    expect(await h.send(estimate)).toMatchObject({ result: 'ok' })
    expect(h.stored()).toBeUndefined()
    expect(await h.send({ usd: 2.5, min: 6 })).toMatchObject({ result: 'bursar: Mapped: ~3.1 min, notice.' })
    expect(h.stored()).toEqual({ usd: 2.5, min: 3.1 })
  })
}

test('intent: a ping and a subagent report return ok', async ($, on) => {
  const h = await mapHost($, on)
  expect(await $.tool.call({ tool: INTENT, now: 2 } as any)).toMatchObject({ result: 'ok' })
  expect(await $.tool.call({ tool: INTENT, ...REPORT, agentId: 'a1', estimate: { usd: 2.5, min: 6 } } as any)).toMatchObject({ result: 'ok' })
  expect(h.stored()).toBeUndefined()
})
