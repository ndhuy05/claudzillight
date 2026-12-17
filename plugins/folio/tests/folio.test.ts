import { expect, mock, test } from 'claude-code/testing'

import { cells, doneAt } from '../hooks/prompt'
import { agentLabel, cutPath, durationText, runText, split, writeTargets } from '../hooks/register'

const text = '━━━━\n\n**TL;DR** x\n\n──\n\n## H\n\n┈┈\n\nmore\n\n```text\n━━━━\n```\n\n━━━━'
const props = { text, isFirstOfReply: true }

for (const columns of [44, 84]) {
  test(`${columns} cols: heavy, separator and group lines fit the chat`, async ($, on) => {
    // Stands for the engine's own drawing of each chunk.
    on('ui.render', { component: 'AssistantMessage' }, (_$, e) => ({ type: 'Text' as const, children: [e.props.text] }))
    const ui = await $.ui.mount({ plugin: 'folio', surface: 'terminal', component: 'AssistantMessage', requestId: 'm1',
      props, viewport: { columns, rows: 20 } })
    const w = columns - 4
    expect((await ui.findAll({ type: 'Text', text: /^━+$/ })).map(t => t.text.length)).toEqual([w, w])
    expect((await ui.find({ type: 'Text', text: /^─+$/ }))?.text.length).toBe(w / 2)
    expect((await ui.find({ type: 'Text', text: /^┈+$/ }))?.text.length).toBe(w / 4)
    // A line inside a fence is the block's own, drawn in its card.
    expect(await ui.find({ type: 'Text', text: 'more' })).toBeDefined()
  })
}

test("chunks after the bullet's keep its indent", async ($, on) => {
  on('ui.render', { component: 'AssistantMessage' }, (_$, e) => ({ type: 'Text' as const, children: [e.props.text] }))
  const ui = await $.ui.mount({ plugin: 'folio', surface: 'terminal', component: 'AssistantMessage', requestId: 'm3',
    props, viewport: { columns: 44, rows: 20 } })
  const padOf = async (text: RegExp) => (await ui.findAll({ type: 'Box' })).find(b => text.test(b.text) && b.children.length === 1)?.props.paddingLeft
  expect(await padOf(/^## H$/)).toBe(2)
  expect(await padOf(/^\*\*TL;DR\*\* x$/)).toBeUndefined()
})

test("a block without the bullet takes no indent and the lines its room", async ($, on) => {
  on('ui.render', { component: 'AssistantMessage' }, (_$, e) => ({ type: 'Text' as const, children: [e.props.text] }))
  const ui = await $.ui.mount({ plugin: 'folio', surface: 'terminal', component: 'AssistantMessage', requestId: 'm4',
    props: { ...props, isFirstOfReply: false }, viewport: { columns: 44, rows: 20 } })
  expect((await ui.findAll({ type: 'Text', text: /^━+$/ })).map(t => t.text.length)).toEqual([42, 42])
  expect((await ui.findAll({ type: 'Box' })).some(b => b.props.paddingLeft === 2)).toBe(false)
})

test('a summary block is the engine drawing, so its mark shows once', async ($, on) => {
  on('ui.render', { component: 'AssistantMessage' }, (_$, e) => ({ type: 'Text' as const, children: [e.props.text] }))
  const ui = await $.ui.mount({ plugin: 'folio', surface: 'terminal', component: 'AssistantMessage', requestId: 'm5',
    props: { ...props, isSummary: true }, viewport: { columns: 44, rows: 20 } })
  expect(await ui.find({ type: 'Text', text })).toBeDefined()
})

test('a reply with no frame lines is the engine drawing', async ($, on) => {
  on('ui.render', { component: 'AssistantMessage' }, () => ({ type: 'Text' as const, children: ['engine'] }))
  const ui = await $.ui.mount({ plugin: 'folio', surface: 'terminal', component: 'AssistantMessage', requestId: 'm2',
    props: { text: 'plain\n', isFirstOfReply: true }, viewport: { columns: 44, rows: 20 } })
  expect(await ui.find({ type: 'Text', text: 'engine' })).toBeDefined()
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

test('traces the split decision', async ($, on) => {
  on('ui.render', { component: 'AssistantMessage' }, (_$, e) => ({ type: 'Text' as const, children: [e.props.text] }))
  on('process.run', () => ({ value: { exitCode: 0, stdout: '', stderr: '', isStdoutTruncated: false, isStderrTruncated: false } }))
  const rows = sink(on, 'folio')
  await $.ui.mount({ plugin: 'folio', surface: 'terminal', component: 'AssistantMessage', requestId: 'm9', props, viewport: { columns: 44, rows: 20 } })
  await $.session.end({ reason: 'other' })
  expect(rows().find(r => r.event === 'folio.split')?.data).toMatchObject({ rules: 4, split: true })
})

const mount = ($: any, requestId: string, props: object, surface = 'terminal') =>
  $.ui.mount({ plugin: 'folio', surface, component: 'AssistantMessage', requestId, props, viewport: { columns: 44, rows: 20 } })

test("records the chat's width for md-display.pl once per change", async ($, on) => {
  const writes: [string, string][] = []
  on('ui.render', { component: 'UserMessage' }, () => ({ type: 'Text' as const, children: ['you'] }))
  on('env.get', (_: any, e: any) => ({ value: e.name === 'TMPDIR' ? '/t' : undefined }))
  on('session.id', () => ({ value: 's1' }))
  on('fs.write', (_: any, e: any) => { writes.push([e.path, e.text]); return { value: undefined } })
  on('process.run', (_: any, e: any) => ({ value: { exitCode: 0, stdout: e.argv.at(-1) === '/t' ? '/t/claudzilla-rules-7' : '', stderr: '' } }))
  const ui = await $.ui.mount({ plugin: 'folio', surface: 'terminal', component: 'UserMessage', requestId: 'u1',
    props: { text: 'hi', origin: { kind: 'composer' } }, viewport: { columns: 103, rows: 20 } })
  await ui.redraw()
  expect(writes).toEqual([['/t/claudzilla-rules-7/cols-s1', '103']])
})

test("marks the width file in fullscreen, where folio's turn line closes a TL;DR reply", async ($, on) => {
  const writes: [string, string][] = []
  on('ui.render', { component: 'UserMessage' }, () => ({ type: 'Text' as const, children: ['you'] }))
  on('env.get', (_: any, e: any) => ({ value: e.name === 'TMPDIR' ? '/t' : undefined }))
  on('session.id', () => ({ value: 's1' }))
  on('fs.write', (_: any, e: any) => { writes.push([e.path, e.text]); return { value: undefined } })
  on('process.run', (_: any, e: any) => ({ value: { exitCode: 0, stdout: e.argv.at(-1) === '/t' ? '/t/claudzilla-rules-7' : '', stderr: '' } }))
  await $.ui.mount({ plugin: 'folio', surface: 'terminal', component: 'UserMessage', requestId: 'u1',
    props: { text: 'hi', origin: { kind: 'composer' } }, viewport: { columns: 103, rows: 20, isFullscreen: true } })
  expect(writes).toEqual([['/t/claudzilla-rules-7/cols-s1', '103 full']])
})

test('the width is not written when the state dir fails its owner and mode check', async ($, on) => {
  const writes: string[] = []
  on('ui.render', { component: 'UserMessage' }, () => ({ type: 'Text' as const, children: ['you'] }))
  on('env.get', (_: any, e: any) => ({ value: e.name === 'TMPDIR' ? '/t' : undefined }))
  on('session.id', () => ({ value: 's1' }))
  on('fs.write', (_: any, e: any) => { writes.push(e.path); return { value: undefined } })
  on('process.run', () => ({ value: { exitCode: 1, stdout: '', stderr: '' } }))
  await $.ui.mount({ plugin: 'folio', surface: 'terminal', component: 'UserMessage', requestId: 'u3',
    props: { text: 'hi', origin: { kind: 'composer' } }, viewport: { columns: 103, rows: 20 } })
  expect(writes).toEqual([])
})

test('a /clear writes the width again for the new session id', async ($, on) => {
  const writes: string[] = []
  let id = 's1'
  on('ui.render', { component: 'UserMessage' }, () => ({ type: 'Text' as const, children: ['you'] }))
  on('env.get', (_: any, e: any) => ({ value: e.name === 'TMPDIR' ? '/t' : undefined }))
  on('session.id', () => ({ value: id }))
  on('fs.write', (_: any, e: any) => { writes.push(e.path); return { value: undefined } })
  on('session.end', () => ({ sessionId: id }))
  on('process.run', () => ({ value: { exitCode: 0, stdout: '/t/claudzilla-rules-7', stderr: '' } }))
  const ui = await $.ui.mount({ plugin: 'folio', surface: 'terminal', component: 'UserMessage', requestId: 'u2',
    props: { text: 'hi', origin: { kind: 'composer' } }, viewport: { columns: 103, rows: 20 } })
  await $.session.end({ reason: 'clear' })
  id = 's2'
  await ui.redraw()
  expect(writes.filter(p => p.includes('/cols-'))).toEqual(['/t/claudzilla-rules-7/cols-s1', '/t/claudzilla-rules-7/cols-s2'])
})

test('a new session id gets the width even when no session.end arrives', async ($, on) => {
  const writes: string[] = []
  let id = 's1'
  on('ui.render', { component: 'UserMessage' }, () => ({ type: 'Text' as const, children: ['you'] }))
  on('env.get', (_: any, e: any) => ({ value: e.name === 'TMPDIR' ? '/t' : undefined }))
  on('session.id', () => ({ value: id }))
  on('fs.write', (_: any, e: any) => { writes.push(e.path); return { value: undefined } })
  on('process.run', () => ({ value: { exitCode: 0, stdout: '/t/claudzilla-rules-7', stderr: '' } }))
  const ui = await $.ui.mount({ plugin: 'folio', surface: 'terminal', component: 'UserMessage', requestId: 'u4',
    props: { text: 'hi', origin: { kind: 'composer' } }, viewport: { columns: 103, rows: 20 } })
  await ui.redraw()
  id = 's2'
  await ui.redraw()
  expect(writes.filter(p => p.includes('/cols-'))).toEqual(['/t/claudzilla-rules-7/cols-s1', '/t/claudzilla-rules-7/cols-s2'])
})

test('run text keeps the block as a script, so pipes, ifs, heredocs and comments run as written', () => {
  const body = "ls |\n  wc -l  # count\nif true; then\n  echo yes\nfi\ncat <<'EOF'\nx\nEOF"
  expect(runText('bash', body)).toBe(body)
})

test('run text takes only the $ lines of a transcript, whatever its tag', () => {
  expect(runText('console', '$ ls\na.txt\n$ pwd')).toBe('ls\npwd')
  expect(runText('bash', '$ ls\nfoo.txt')).toBe('ls')
})

test('a non-shell fence, an untagged one and a comment-only block have no run text', () => {
  expect(runText('ts', 'run()')).toBeUndefined()
  expect(runText('', 'ls')).toBeUndefined()
  expect(runText('bash', '# only a comment\n')).toBeUndefined()
})

test('a fence inside a longer fence stays in its block', () => {
  expect(split('````md\n```bash\nls\n```\n````\nafter')).toEqual([
    { code: { lang: 'md', body: '```bash\nls\n```' } }, { text: 'after' }])
})

test('a tilde fence and a fence in a list item are blocks too', () => {
  expect(split('~~~sh\nls\n~~~')).toEqual([{ code: { lang: 'sh', body: 'ls' } }])
  expect(split('- step\n\n  ```bash\n  ls\n    -la\n  ```')).toEqual([{ text: '- step' }, { code: { lang: 'bash', body: 'ls\n  -la' } }])
})

test('a fence line with text after it does not close the block', () => {
  expect(split('```\n```bash\n```')).toEqual([{ code: { lang: '', body: '```bash' } }])
})

test('a fence that never closes stays text', () => {
  expect(split('a\n```bash\nls')).toEqual([{ text: 'a' }, { text: '```bash\nls' }])
})

const SHELL = 'Fix:\n\n```bash\ngit pull\n./install.sh\n```\n\nthen\n\n```\nsome output\n```'
const fenced = (on: any) => {
  const w = { copied: [] as string[], clock: mock.clock(on, { now: 0 }) }
  on('ui.render', { component: 'AssistantMessage' }, (_$: any, e: any) => ({ type: 'Text' as const, children: [e.props.text] }))
  on('ui.copy', (_: any, e: any) => { w.copied.push(e.text); return { value: { isCopied: true } } })
  return w
}

test('a shell fence gets Run and Copy, an untagged one Copy only', async ($, on) => {
  fenced(on)
  const ui = await mount($, 'f1', { text: SHELL, isFirstOfReply: true })
  expect((await ui.findAll({ type: 'Button' })).map((b: any) => b.props.key)).toEqual(['copy:f1:1', 'run:f1:1', 'copy:f1:3'])
  // The card's top edge names the language; an untagged block's is bare.
  expect((await ui.findAll({ type: 'Text', text: /^╭─/ })).map((x: any) => x.text)).toEqual(['╭─ ', '╭─'])
  expect(await ui.find({ type: 'Text', text: 'bash' })).toBeDefined()
  expect(await ui.find({ type: 'Text', text: 'then' })).toBeDefined()
})

test('Copy puts the block on the clipboard and says so for 2 s', async ($, on) => {
  const w = fenced(on)
  const clock = w.clock
  const ui = await mount($, 'f2', { text: SHELL, isFirstOfReply: true })
  await ui.press({ key: 'copy:f2:1' })
  expect(w.copied).toEqual(['git pull\n./install.sh'])
  await ui.redraw()
  expect((await ui.find({ key: 'copy:f2:1' }))?.text).toBe('✓ Copied')
  await clock.advance(2000)
  await ui.redraw()
  expect((await ui.find({ key: 'copy:f2:1' }))?.text).toBe('⧉ Copy')
})

test('a second Copy press keeps its own 2 s', async ($, on) => {
  const clock = fenced(on).clock
  const ui = await mount($, 'f6', { text: SHELL, isFirstOfReply: true })
  await ui.press({ key: 'copy:f6:1' })
  await clock.advance(1500)
  await ui.press({ key: 'copy:f6:1' })
  await clock.advance(1000)
  await ui.redraw()
  expect((await ui.find({ key: 'copy:f6:1' }))?.text).toBe('✓ Copied')
})

test('a code card keeps Copy hidden in its bottom edge until hover, and shown while it says Copied', async ($, on) => {
  fenced(on)
  const ui = await mount($, 'f7', { text: SHELL, isFirstOfReply: true })
  // The test tree carries no hover props, so the reveal on hover is checked live.
  const hidden = async () => (await ui.findAll({ type: 'Box' })).filter((b: any) => b.props.display === 'none').map((b: any) => b.children.find((c: any) => c.type === 'Button')?.props.key)
  expect(await hidden()).toEqual(['copy:f7:1', 'copy:f7:3'])
  // Top edges carry no buttons; Run sits in the bash card's bottom edge, after the hidden Copy.
  const ends = async (corner: string) => (await ui.findAll({ type: 'Text' })).map((x: any) => x.text).filter((t: string) => t.length <= 3 && t.endsWith(corner))
  expect(await ends('╮')).toEqual(['─╮', '─╮'])
  expect(await ends('╯')).toEqual([' ─╯', '─╯'])
  await ui.press({ key: 'copy:f7:1' })
  await ui.redraw()
  expect(await hidden()).toEqual(['copy:f7:3'])
})

test("after a run the code's Copy and Run sit on the middle edge, the output's Copy and Hide on the bottom edge", async ($, on) => {
  const w = fenced(on)
  shell(on)
  const ui = await mount($, 'f8', { text: SHELL, isFirstOfReply: true })
  await twice(ui, w, 'run:f8:1')
  await ui.redraw()
  expect((await ui.findAll({ type: 'Button' })).map((b: any) => b.props.key)).toEqual(['copy:f8:1', 'run:f8:1', 'copyout:f8:1', 'hide:f8:1', 'copy:f8:3'])
  const hidden = (await ui.findAll({ type: 'Box' })).filter((b: any) => b.props.display === 'none').map((b: any) => b.children.find((c: any) => c.type === 'Button')?.props.key)
  expect(hidden).toEqual(['copy:f8:1', 'copyout:f8:1', 'copy:f8:3'])
  expect((await ui.findAll({ type: 'Text' })).map((x: any) => x.text).filter((t: string) => t.length <= 3 && /[┤╯]$/.test(t))).toEqual([' ─┤', ' ─╯', '─╯'])
})

test('Wrap draws in the text colour, as Copy does', async ($, on) => {
  fenced(on)
  const ui = await mount($, 'f9', { text: `\`\`\`\necho ${'x'.repeat(80)}\n\`\`\``, isFirstOfReply: true })
  expect((await ui.find({ type: 'Text', text: '↩ Wrap' }))?.props.color).toBe('text')
})

// Answers process.spawn beneath the mod with the result's output; each run's argv lands in `ran`.
const shell = (on: any, result = { exitCode: 0, stdout: 'main\nabc fix\n', stderr: '' }) => {
  const ran: string[][] = []
  on('process.spawn', async function* (_: any, e: any) {
    ran.push(e.argv)
    if (result.stdout) yield { stream: 'stdout', text: result.stdout }
    if (result.stderr) yield { stream: 'stderr', text: result.stderr }
    return { value: { code: result.exitCode, signal: null } }
  })
  return ran
}

// A command that writes `first`, then waits; `gate.open()` ends it, `gate.killed` says the stream was left.
const slow = (on: any, first = 'a\n') => {
  const gate = { open: () => {}, killed: false }
  on('process.spawn', async function* (_: any, _e: any, next: any) {
    try {
      yield { stream: 'stdout', text: first }
      // The engine aborts the signal when the mod leaves the stream, as it kills the child.
      await new Promise<void>(r => { gate.open = r; next.signal.addEventListener('abort', () => r()) })
      if (next.signal.aborted) return { value: { code: null, signal: 'SIGTERM' } }
      yield { stream: 'stdout', text: 'b\n' }
      return { value: { code: 0, signal: null } }
    } finally {
      gate.killed = true
    }
  })
  return gate
}

// Arms Run, then runs it as a person would: the second click a beat after the first.
const twice = async (ui: any, w: { clock: any }, key: string) => {
  await ui.press({ key })
  await w.clock.advance(300)
  await ui.press({ key })
}

const rows = async (ui: any, re: RegExp) => (await ui.findAll({ type: 'Text', text: re })).map((x: any) => x.text)

test('one Run press arms it and runs nothing', async ($, on) => {
  fenced(on)
  const ran = shell(on)
  const ui = await mount($, 'r1', { text: SHELL, isFirstOfReply: true })
  await ui.press({ key: 'run:r1:1' })
  await ui.redraw()
  expect((await ui.find({ key: 'run:r1:1' }))?.text).toBe('▶ Run? click again')
  expect(ran).toEqual([])
})

test('the second press runs it in a shell and draws the output in the card', async ($, on) => {
  const w = fenced(on)
  const ran = shell(on)
  const session = mock.session(on)
  const ui = await mount($, 'r2', { text: SHELL, isFirstOfReply: true })
  await twice(ui, w, 'run:r2:1')
  await ui.redraw()
  // Its own session, so a prompt cannot open the terminal Claude Code draws on.
  expect(ran).toEqual([['bash', '-c', 'command -v setsid >/dev/null && exec setsid -w bash -c "$1"; exec bash -c "$1"', 'folio', 'git pull\n./install.sh']])
  expect(await rows(ui, /^(main|abc fix)$/)).toEqual(['main', 'abc fix'])
  expect(await ui.find({ type: 'Text', text: 'output' })).toBeDefined()
  expect((await ui.find({ key: 'run:r2:1' }))?.text).toBe('▶ Run again')
  // Claude reads it next turn, as it reads a typed `!` command's output, trimmed the same way.
  expect(JSON.stringify(session.appended().map(r => r.message))).toContain('<bash-input>git pull\\n./install.sh</bash-input>')
  expect(JSON.stringify(session.appended().map(r => r.message))).toContain('<bash-stdout>main\\nabc fix</bash-stdout>')
})

test('a failed run shows its stderr and exit code', async ($, on) => {
  const w = fenced(on)
  shell(on, { exitCode: 2, stdout: '', stderr: 'fatal: no repo\n' })
  const ui = await mount($, 'r3', { text: SHELL, isFirstOfReply: true })
  await twice(ui, w, 'run:r3:1')
  await ui.redraw()
  expect(await ui.find({ type: 'Text', text: 'fatal: no repo' })).toBeDefined()
  expect(await ui.find({ type: 'Text', text: 'output · exit 2' })).toBeDefined()
})

test('an armed Run left 3 s goes back to Run', async ($, on) => {
  const clock = fenced(on).clock
  const ran = shell(on)
  const ui = await mount($, 'r4', { text: SHELL, isFirstOfReply: true })
  await ui.press({ key: 'run:r4:1' })
  await clock.advance(3000)
  await ui.redraw()
  expect((await ui.find({ key: 'run:r4:1' }))?.text).toBe('▶ Run')
  await ui.press({ key: 'run:r4:1' })
  expect(ran).toEqual([])
})

test('Run again runs on one press, but not in the second after a run ends', async ($, on) => {
  const w = fenced(on)
  const ran = shell(on)
  const ui = await mount($, 'r10', { text: SHELL, isFirstOfReply: true })
  await twice(ui, w, 'run:r10:1')
  // A Stop click that lands just after the command ended must not start it again.
  await w.clock.advance(900)
  await ui.press({ key: 'run:r10:1' })
  expect(ran).toHaveLength(1)
  await w.clock.advance(100)
  await ui.press({ key: 'run:r10:1' })
  expect(ran).toHaveLength(2)
})

test('a double-click arms Run and runs nothing', async ($, on) => {
  const w = fenced(on)
  const ran = shell(on)
  const ui = await mount($, 'r13', { text: SHELL, isFirstOfReply: true })
  await ui.press({ key: 'run:r13:1' })
  await w.clock.advance(50)
  await ui.press({ key: 'run:r13:1' })
  await ui.redraw()
  expect(ran).toEqual([])
  expect((await ui.find({ key: 'run:r13:1' }))?.text).toBe('▶ Run? click again')
  await w.clock.advance(250)
  await ui.press({ key: 'run:r13:1' })
  expect(ran).toHaveLength(1)
})

test('a double-click on Run again runs it and does not stop it', async ($, on) => {
  const clock = fenced(on).clock
  const gate = slow(on)
  const ui = await mount($, 'r14', { text: SHELL, isFirstOfReply: true })
  await ui.press({ key: 'run:r14:1' })
  await clock.advance(300)
  void ui.press({ key: 'run:r14:1' })
  await clock.advance(300)
  await ui.press({ key: 'run:r14:1' })
  await clock.advance(1000)
  gate.killed = false
  void ui.press({ key: 'run:r14:1' })
  await clock.advance(50)
  await ui.press({ key: 'run:r14:1' })
  await ui.redraw()
  expect(gate.killed).toBe(false)
  expect((await ui.find({ key: 'run:r14:1' }))?.text).toBe('■ Stop')
  await clock.advance(250)
  await ui.press({ key: 'run:r14:1' })
  expect(gate.killed).toBe(true)
})

test('a shell card breaks a long line into rows, so every character Run runs shows', async ($, on) => {
  fenced(on)
  const long = `curl -fsSL https://example.com/install.sh -o /tmp/i.sh && chmod +x /tmp/i.sh && /tmp/i.sh --yes ${'x'.repeat(200)}`
  const ui = await mount($, 'r15', { text: `\`\`\`bash\n${long}\n\`\`\``, isFirstOfReply: true })
  const rows = (await ui.findAll({ type: 'Code' })).map((c: any) => c.props.source)
  expect(rows.length).toBeGreaterThan(1)
  expect(rows.join('')).toBe(long)
})

test('a shell card still draws on a terminal too narrow for its text', async ($, on) => {
  fenced(on)
  const ui = await $.ui.mount({ plugin: 'folio', surface: 'terminal', component: 'AssistantMessage', requestId: 'r16',
    props: { text: '```bash\necho hi\n```', isFirstOfReply: true }, viewport: { columns: 8, rows: 20 } })
  expect((await ui.findAll({ type: 'Code' })).map((c: any) => c.props.source).join('')).toBe('echo hi')
})

test('a shell card breaks a line by terminal cells, so wide glyphs never push the tail off screen', async ($, on) => {
  fenced(on)
  for (const glyph of ['你', '⬛', '⏰', '︐', '𛀁']) {
    const long = `${glyph.repeat(40)} rm -rf ~`
    const ui = await $.ui.mount({ plugin: 'folio', surface: 'terminal', component: 'AssistantMessage', requestId: `r17${glyph}`,
      props: { text: `\`\`\`bash\n${long}\n\`\`\``, isFirstOfReply: true }, viewport: { columns: 80, rows: 20 } })
    const rows = (await ui.findAll({ type: 'Code' })).map((c: any) => c.props.source)
    expect([glyph, rows.length > 1]).toEqual([glyph, true])
    expect(rows.join('')).toBe(long)
    expect(rows.at(-1)).toContain('rm -rf ~')
  }
})

test('output shows while the command runs, and Stop ends it', async ($, on) => {
  const clock = fenced(on).clock
  const gate = slow(on)
  const session = mock.session(on)
  const ui = await mount($, 'r5', { text: SHELL, isFirstOfReply: true })
  await ui.press({ key: 'run:r5:1' })
  await clock.advance(300)
  void ui.press({ key: 'run:r5:1' })
  await clock.advance(100)
  await ui.redraw()
  expect((await ui.find({ key: 'run:r5:1' }))?.text).toBe('■ Stop')
  expect(await ui.find({ type: 'Text', text: 'a' })).toBeDefined()
  // Hide and the output's Copy wait for the end: half an output is not worth taking.
  expect(await ui.find({ key: 'hide:r5:1' })).toBeUndefined()
  expect(await ui.find({ key: 'copyout:r5:1' })).toBeUndefined()
  // The bottom edge runs on to the corner, no gap where Hide will go.
  expect((await ui.findAll({ type: 'Text' })).map((x: any) => x.text).filter((t: string) => t.length <= 3 && t.endsWith('╯'))).toEqual(['─╯', '─╯'])
  await clock.advance(200)
  await ui.press({ key: 'run:r5:1' })
  await ui.redraw()
  expect(await ui.find({ type: 'Text', text: 'output · stopped' })).toBeDefined()
  expect(await ui.find({ key: 'hide:r5:1' })).toBeDefined()
  expect(await ui.find({ key: 'copyout:r5:1' })).toBeDefined()
  expect(gate.killed).toBe(true)
  expect((await ui.find({ key: 'run:r5:1' }))?.text).toBe('▶ Run again')
  // An empty or cut-short output alone reads like a quiet success.
  expect(JSON.stringify(session.appended().map(r => r.message))).toContain('(stopped by the user)')
})

test('a long output shows its last 20 lines and counts the earlier ones', async ($, on) => {
  const w = fenced(on)
  shell(on, { exitCode: 0, stdout: Array.from({ length: 25 }, (_, i) => `l${i + 1}`).join('\n') + '\n', stderr: '' })
  const ui = await mount($, 'r6', { text: SHELL, isFirstOfReply: true })
  await twice(ui, w, 'run:r6:1')
  await ui.redraw()
  expect(await rows(ui, /^l\d+$/)).toEqual(Array.from({ length: 20 }, (_, i) => `l${i + 6}`))
  expect(await ui.find({ type: 'Text', text: '… 5 earlier lines' })).toBeDefined()
})

test("the output's Copy takes all of it, the lines not shown too", async ($, on) => {
  const w = fenced(on)
  const all = Array.from({ length: 25 }, (_, i) => `l${i + 1}`).join('\n')
  shell(on, { exitCode: 0, stdout: `${all}\n`, stderr: '' })
  const ui = await mount($, 'r11', { text: SHELL, isFirstOfReply: true })
  await twice(ui, w, 'run:r11:1')
  await ui.press({ key: 'copyout:r11:1' })
  expect(w.copied).toEqual([all])
})

test('Hide takes the output off the card, and the block stays run', async ($, on) => {
  const w = fenced(on)
  const ran = shell(on)
  const ui = await mount($, 'r12', { text: SHELL, isFirstOfReply: true })
  await twice(ui, w, 'run:r12:1')
  await ui.press({ key: 'hide:r12:1' })
  await w.clock.advance(1000)
  await ui.redraw()
  expect(await ui.find({ type: 'Text', text: 'main' })).toBeUndefined()
  expect((await ui.find({ key: 'run:r12:1' }))?.text).toBe('▶ Run again')
  await ui.press({ key: 'run:r12:1' })
  await ui.redraw()
  expect(ran).toHaveLength(2)
  expect(await ui.find({ type: 'Text', text: 'main' })).toBeDefined()
})

const LONGOUT = `\x1b[31m${'r'.repeat(30)}\x1b[32m${'g'.repeat(30)}\x1b[0m\n`
const WRAP = (id: string, i = 1) => ({ key: `wrap:${id}:${i}` })
const joined = async (ui: any) => (await ui.findAll({ type: 'Text' })).filter((x: any) => x.text.includes('r'.repeat(30) + 'g'.repeat(30))).length
const codes = async (ui: any) => (await ui.findAll({ type: 'Code' })).map((c: any) => c.props.source)

test('no Wrap button when every line fits', async ($, on) => {
  const w = fenced(on)
  shell(on)
  const ui = await mount($, 'w1', { text: SHELL, isFirstOfReply: true })
  expect(await ui.find(WRAP('w1'))).toBeUndefined()
  await twice(ui, w, 'run:w1:1')
  await ui.redraw()
  expect(await ui.find(WRAP('w1'))).toBeUndefined()
})

test('Wrap rejoins a long code line on a plain card, and Unwrap puts it back', async ($, on) => {
  fenced(on)
  const long = `echo ${'x'.repeat(80)}`
  const ui = await mount($, 'w2', { text: `\`\`\`\n${long}\n\`\`\``, isFirstOfReply: true })
  expect(await codes(ui)).toEqual([long])
  expect((await ui.find(WRAP('w2', 0)))?.text).toBe('↩ Wrap')
  await ui.press(WRAP('w2', 0))
  await ui.redraw()
  const rows = await codes(ui)
  expect(rows.length).toBeGreaterThan(1)
  expect(rows.join('')).toBe(long)
  expect((await ui.find(WRAP('w2', 0)))?.text).toBe('→ Unwrap')
  await ui.press(WRAP('w2', 0))
  await ui.redraw()
  expect(await codes(ui)).toEqual([long])
  expect((await ui.find(WRAP('w2', 0)))?.text).toBe('↩ Wrap')
})

test('Wrap splits a long output line and both pieces keep their colour', async ($, on) => {
  const w = fenced(on)
  shell(on, { exitCode: 0, stdout: LONGOUT, stderr: '' })
  const ui = await mount($, 'w3', { text: SHELL, isFirstOfReply: true })
  await twice(ui, w, 'run:w3:1')
  await ui.redraw()
  expect((await ui.find(WRAP('w3')))?.text).toBe('↩ Wrap')
  expect(await joined(ui)).toBe(1)
  await ui.press(WRAP('w3'))
  await ui.redraw()
  expect(await joined(ui)).toBe(0)
  expect((await ui.find(WRAP('w3')))?.text).toBe('→ Unwrap')
  const colored = async (color: string) => (await ui.findAll({ type: 'Text' })).filter((x: any) => x.props.color === color && x.children.every((c: unknown) => typeof c === 'string')).map((x: any) => x.text)
  const red = await colored('red')
  const green = await colored('green')
  expect(red.length).toBeGreaterThan(0)
  expect(green.length).toBeGreaterThan(0)
  expect(red.join('') + green.join('')).toBe('r'.repeat(30) + 'g'.repeat(30))
  expect(red.concat(green).every((t: string) => t.length <= 38)).toBe(true)
})

test('a wrapped row breaks at a space and rows rejoin to the input', async ($, on) => {
  fenced(on)
  const long = Array.from({ length: 30 }, (_, i) => `word${i}`).join(' ')
  const ui = await mount($, 'w5', { text: `\`\`\`\n${long}\n\`\`\``, isFirstOfReply: true })
  await ui.press(WRAP('w5', 0))
  await ui.redraw()
  const rows = await codes(ui)
  const room = (await ui.findAll({ type: 'Box' })).map((b: any) => b.props.width).find((w: unknown) => typeof w === 'number' && w > 4) - 4
  expect(rows.length).toBeGreaterThan(1)
  expect(rows.join('')).toBe(long)
  expect(rows.every((r: string) => Array.from(r).length <= room)).toBe(true)
  expect(rows.slice(0, -1).every((r: string) => r.endsWith(' '))).toBe(true)
})

test('a word longer than the card still hard-cuts and rejoins', async ($, on) => {
  fenced(on)
  const long = `ab ${'x'.repeat(120)} cd`
  const ui = await mount($, 'w6', { text: `\`\`\`\n${long}\n\`\`\``, isFirstOfReply: true })
  await ui.press(WRAP('w6', 0))
  await ui.redraw()
  const rows = await codes(ui)
  expect(rows.length).toBeGreaterThan(2)
  expect(rows.join('')).toBe(long)
})

test('leading indentation does not become a row of its own', async ($, on) => {
  fenced(on)
  const long = `${' '.repeat(4)}${'x'.repeat(200)}`
  const ui = await mount($, 'w15', { text: `\`\`\`\n${long}\n\`\`\``, isFirstOfReply: true })
  await ui.press(WRAP('w15', 0))
  await ui.redraw()
  const rows = await codes(ui)
  expect(rows.length).toBeGreaterThan(1)
  expect(rows.join('')).toBe(long)
  expect(rows.every((r: string) => r.trim() !== '')).toBe(true)
})

test('wrapped output breaks at a space and keeps colour on both rows', async ($, on) => {
  const w = fenced(on)
  const words = `\x1b[31m${'redish '.repeat(6)}\x1b[32m${'greenish '.repeat(6)}\x1b[0m\n`
  shell(on, { exitCode: 0, stdout: words, stderr: '' })
  const ui = await mount($, 'w7', { text: SHELL, isFirstOfReply: true })
  await twice(ui, w, 'run:w7:1')
  await ui.redraw()
  await ui.press(WRAP('w7'))
  await ui.redraw()
  const colored = async (color: string) => (await ui.findAll({ type: 'Text' })).filter((x: any) => x.props.color === color && x.children.every((c: unknown) => typeof c === 'string')).map((x: any) => x.text)
  const red = await colored('red')
  const green = await colored('green')
  expect(red.length).toBeGreaterThan(1)
  expect(green.length).toBeGreaterThan(0)
  expect(red.join('') + green.join('')).toBe('redish '.repeat(6) + 'greenish '.repeat(6))
  expect(red.slice(0, -1).every((t: string) => t.endsWith(' '))).toBe(true)
})

test('a URL that fits the card moves whole to the next row', async ($, on) => {
  fenced(on)
  const url = 'https://example.com/path/ab'
  const long = `${'p'.repeat(30)}${url} ${'q'.repeat(10)}${url}`
  const ui = await mount($, 'w8', { text: `\`\`\`\n${long}\n\`\`\``, isFirstOfReply: true })
  await ui.press(WRAP('w8', 0))
  await ui.redraw()
  const rows = await codes(ui)
  expect(rows.length).toBeGreaterThan(1)
  expect(rows.join('')).toBe(long)
  expect(rows.filter((r: string) => r.includes('https://')).every((r: string) => r.includes(url))).toBe(true)
})

test('a URL longer than the card splits and each output piece links the whole URL', async ($, on) => {
  const w = fenced(on)
  const url = `https://example.com/${'x'.repeat(80)}`
  shell(on, { exitCode: 0, stdout: `\x1b[31mgo ${url}\x1b[0m end\n`, stderr: '' })
  const ui = await mount($, 'w9', { text: SHELL, isFirstOfReply: true })
  await twice(ui, w, 'run:w9:1')
  await ui.redraw()
  await ui.press(WRAP('w9'))
  await ui.redraw()
  const links = await ui.findAll({ type: 'Link' })
  expect(links.length).toBeGreaterThan(1)
  expect(links.every((l: any) => l.props.href === url)).toBe(true)
  expect(links.map((l: any) => l.children.map((c: any) => (typeof c === 'string' ? c : c.children.join(''))).join('')).join('')).toBe(url)
})

const URL_ = `https://example.com/${'x'.repeat(80)}`
const str = (n: any): string => (typeof n === 'string' ? n : n.type === 'Code' ? n.props.source : (n.children ?? []).map(str).join(''))
// Draw-order text of every Code row and every Text row that holds a Link.
const cardRows = async (ui: any) =>
  (await ui.findAll({})).filter((n: any) => n.type === 'Code' || (n.type === 'Text' && n.props.wrap === 'truncate-end')).map(str)
const linksOk = async (ui: any) => {
  const links = await ui.findAll({ type: 'Link' })
  expect(links.length).toBeGreaterThan(1)
  expect(links.every((l: any) => l.props.href === URL_)).toBe(true)
  expect(links.map(str).join('')).toBe(URL_)
}

test('a wrapped text card links each piece of a split URL and keeps every character', async ($, on) => {
  fenced(on)
  const long = `see ${URL_} end`
  const ui = await mount($, 'w10', { text: `\`\`\`\n${long}\n\`\`\``, isFirstOfReply: true })
  await ui.press(WRAP('w10', 0))
  await ui.redraw()
  await linksOk(ui)
  expect((await cardRows(ui)).join('')).toBe(long)
  const rows = (await ui.findAll({ type: 'Text' })).filter((n: any) => n.props.wrap === 'truncate-end' && n.children.some((c: any) => c.type === 'Link'))
  expect(rows.length).toBeGreaterThan(0)
  expect(rows.every((n: any) => n.props.color === 'text')).toBe(true)
})

test('a URL in quotes and a call keeps its closing punctuation out of the link', async ($, on) => {
  fenced(on)
  const long = `fetch("${URL_}"), x`
  const ui = await mount($, 'w14', { text: `\`\`\`\n${long}\n\`\`\``, isFirstOfReply: true })
  await ui.press(WRAP('w14', 0))
  await ui.redraw()
  const links = await ui.findAll({ type: 'Link' })
  expect(links.length).toBeGreaterThan(1)
  expect(links.every((l: any) => l.props.href === URL_)).toBe(true)
  expect(links.map(str).join('')).toBe(URL_)
  expect((await cardRows(ui)).join('')).toBe(long)
})

test('a wrapped python card keeps Code on rows without the URL', async ($, on) => {
  fenced(on)
  const long = `x = 1\n# ${URL_}\ny = 2`
  const ui = await mount($, 'w11', { text: `\`\`\`python\n${long}\n\`\`\``, isFirstOfReply: true })
  await ui.press(WRAP('w11', 0))
  await ui.redraw()
  await linksOk(ui)
  expect((await cardRows(ui)).join('')).toBe(long.replace(/\n/g, ''))
  const srcs = await codes(ui)
  expect(srcs).toContain('x = 1')
  expect(srcs).toContain('y = 2')
  expect(srcs.some((c: string) => c.includes('https://'))).toBe(false)
})

test('a shell card links the pieces of a split URL in its command', async ($, on) => {
  fenced(on)
  const long = `curl ${URL_} -o /tmp/f`
  const ui = await mount($, 'w12', { text: `\`\`\`bash\n${long}\n\`\`\``, isFirstOfReply: true })
  await linksOk(ui)
  expect((await cardRows(ui)).join('')).toBe(long)
})

test('a wrapped long output line shows 20 rows and a count of the rest', async ($, on) => {
  const w = fenced(on)
  const long = 'x'.repeat(30_000)
  shell(on, { exitCode: 0, stdout: `${long}\n`, stderr: '' })
  const ui = await mount($, 'w13', { text: SHELL, isFirstOfReply: true })
  await twice(ui, w, 'run:w13:1')
  await ui.redraw()
  await ui.press(WRAP('w13'))
  await ui.redraw()
  const rows = (await ui.findAll({ type: 'Text' })).filter((x: any) => x.props.wrap === 'truncate-end' && /^x+$/.test(x.text)).map((x: any) => x.text)
  expect(rows.length).toBe(20)
  expect(rows.join('')).toBe(long.slice(0, rows.join('').length))
  const width = rows[0].length
  expect((await ui.find({ type: 'Text', text: /^… \+\d+ rows$/ }))?.text).toBe(`… +${Math.ceil(long.length / width) - 20} rows`)
})

test('the Wrap button shows while the command still runs', async ($, on) => {
  const clock = fenced(on).clock
  slow(on, LONGOUT)
  const ui = await mount($, 'w4', { text: SHELL, isFirstOfReply: true })
  await ui.press({ key: 'run:w4:1' })
  await clock.advance(300)
  void ui.press({ key: 'run:w4:1' })
  await clock.advance(300)
  await ui.redraw()
  expect((await ui.find({ key: 'run:w4:1' }))?.text).toBe('■ Stop')
  expect((await ui.find(WRAP('w4')))?.text).toBe('↩ Wrap')
})

test('no Wrap button once Hide took the output off', async ($, on) => {
  const w = fenced(on)
  shell(on, { exitCode: 0, stdout: LONGOUT, stderr: '' })
  const ui = await mount($, 'w5', { text: SHELL, isFirstOfReply: true })
  await twice(ui, w, 'run:w5:1')
  await ui.redraw()
  expect(await ui.find(WRAP('w5'))).toBeDefined()
  await ui.press({ key: 'hide:w5:1' })
  await ui.redraw()
  expect(await ui.find(WRAP('w5'))).toBeUndefined()
})

test('a wrapped card stays wrapped when Run goes again', async ($, on) => {
  const w = fenced(on)
  shell(on, { exitCode: 0, stdout: LONGOUT, stderr: '' })
  const ui = await mount($, 'w6', { text: SHELL, isFirstOfReply: true })
  await twice(ui, w, 'run:w6:1')
  await ui.redraw()
  await ui.press(WRAP('w6'))
  await ui.press({ key: 'run:w6:1' })
  await w.clock.advance(1000)
  await ui.redraw()
  expect((await ui.find(WRAP('w6')))?.text).toBe('→ Unwrap')
  expect(await joined(ui)).toBe(0)
})

test('colour codes draw as coloured text, and Claude and Copy get it plain', async ($, on) => {
  const w = fenced(on)
  const envs: unknown[] = []
  on('process.spawn', async function* (_: any, e: any) {
    envs.push(e.env)
    yield { stream: 'stdout', text: '\x1b[31mred\x1b[0m\r\n\x1b[1;38;5;208mfire\nstill\x1b[0m\x1b[2K\n\x1b[38;2;0;128;255mdeep\x1b[39m plain\n' }
    return { value: { code: 0, signal: null } }
  })
  const session = mock.session(on)
  const ui = await mount($, 'r7', { text: SHELL, isFirstOfReply: true })
  await twice(ui, w, 'run:r7:1')
  await ui.redraw()
  // Tools print colour without a terminal only when told to.
  expect(envs).toEqual([{ FORCE_COLOR: '1', CLICOLOR_FORCE: '1' }])
  const paint = async (text: string) => (await ui.findAll({ type: 'Text', text })).find((x: any) => x.text === text && x.children.every((c: unknown) => typeof c === 'string'))?.props
  expect(await paint('red')).toMatchObject({ color: 'red' })
  expect(await paint('fire')).toMatchObject({ color: '#ff8700', bold: true })
  // A colour set on one line holds on the next until reset.
  expect(await paint('still')).toMatchObject({ color: '#ff8700', bold: true })
  expect(await paint('deep')).toMatchObject({ color: '#0080ff' })
  expect(await rows(ui, /^deep plain$/)).toEqual(['deep plain'])
  await ui.press({ key: 'copyout:r7:1' })
  expect(w.copied).toEqual(['red\nfire\nstill\ndeep plain'])
  expect(JSON.stringify(session.appended().map(r => r.message))).toContain('<bash-stdout>red\\nfire\\nstill\\ndeep plain</bash-stdout>')
})

test('a run that fails to start shows exit 1 and why', async ($, on) => {
  const w = fenced(on)
  on('process.spawn', async function* () { return { deny: 'no bash' } })
  const ui = await mount($, 'r8', { text: SHELL, isFirstOfReply: true })
  await twice(ui, w, 'run:r8:1')
  await ui.redraw()
  expect(await ui.find({ type: 'Text', text: /no bash/ })).toBeDefined()
  expect(await ui.find({ type: 'Text', text: 'output · exit 1' })).toBeDefined()
})

test('a refused row for Claude says so', async ($, on) => {
  const w = fenced(on)
  shell(on)
  const toasts: string[] = []
  on('ui.toast', (_: any, e: any) => { toasts.push(e.text); return { value: undefined } })
  on('session.append', () => ({ deny: 'no rows here' }) as any)
  const ui = await mount($, 'r9', { text: SHELL, isFirstOfReply: true })
  await twice(ui, w, 'run:r9:1')
  expect(toasts).toEqual(['folio: Claude will not see this output (no rows here)'])
})

test('a reply that opens with a code block draws the bullet on its card', async ($, on) => {
  const firsts: boolean[] = []
  on('ui.render', { component: 'AssistantMessage' }, (_$: any, e: any) => { firsts.push(e.props.isFirstOfReply); return { type: 'Text' as const, children: [e.props.text] } })
  const ui = await mount($, 'b1', { text: '```bash\nls\n```\n\nafter', isFirstOfReply: true })
  expect(await ui.find({ type: 'Text', text: '● ' })).toBeDefined()
  expect(firsts).toEqual([false])
})

test('style holds past the shown lines and across chunks; other codes and overwritten progress go', async ($, on) => {
  const w = fenced(on)
  on('process.spawn', async function* () {
    // A red that is never reset, 25 lines up, split mid-line and mid-code.
    yield { stream: 'stdout', text: '\x1b[3' }
    yield { stream: 'stdout', text: '1mtop\n' + Array.from({ length: 23 }, (_, i) => `l${i}`).join('\n') + '\nla' }
    yield { stream: 'stdout', text: 'st\n\x1b[0m\x1b(B\x1b]8;;https://x.y\x07link\x1b]8;;\x07 \x1b[38:5:196mcolon\x1b[0m\n10%\r20%\r30%\r\n' }
    return { value: { code: 0, signal: null } }
  })
  const session = mock.session(on)
  const ui = await mount($, 'p1', { text: SHELL, isFirstOfReply: true })
  await twice(ui, w, 'run:p1:1')
  await ui.redraw()
  const paint = async (text: string) => (await ui.findAll({ type: 'Text', text })).find((x: any) => x.text === text && x.children.every((c: unknown) => typeof c === 'string'))?.props
  expect(await paint('last')).toMatchObject({ color: 'red' })
  expect(await rows(ui, /^(link colon|30%)$/)).toEqual(['link colon', '30%'])
  expect(await ui.find({ type: 'Text', text: '… 7 earlier lines' })).toBeDefined()
  const row = JSON.stringify(session.appended().map(r => r.message))
  expect(row).toContain('last\\nlink colon\\n30%</bash-stdout>')
  expect(row).not.toContain('\\u001b')
})

test("Claude gets the end of a long output, where the errors are", async ($, on) => {
  const w = fenced(on)
  shell(on, { exitCode: 1, stdout: `START${'x'.repeat(40_000)}END\n`, stderr: '' })
  const session = mock.session(on)
  const ui = await mount($, 'p2', { text: SHELL, isFirstOfReply: true })
  await twice(ui, w, 'run:p2:1')
  const row = JSON.stringify(session.appended().map(r => r.message))
  expect(row).toContain('END</bash-stdout>')
  expect(row).not.toContain('START')
})

const patch = (...lines: string[]) => ({ type: 'update', filePath: '/p/a.txt', structuredPatch: [{ lines }] })
const created = (content: string) => ({ type: 'create', filePath: '/p/b.txt', content, structuredPatch: [] })

// Stands for the engine's own rows; `seen` counts how often the chain below folio ran.
function native(on: any, cwd: object = { value: '/p' }, root: object = cwd) {
  const seen = { calls: 0 }
  on('session.cwd', () => cwd)
  on('session.root', () => root)
  on('ui.render', { component: 'ToolUse' }, () => { seen.calls++; return { type: 'Text' as const, children: ['native'] } })
  on('ui.render', { component: 'ToolResult' }, () => ({ type: 'Text' as const, children: ['native block'] }))
  on('ui.render', { component: 'ToolGroup' }, (_$: any, e: any) => ({ type: 'Text' as const, children: [`expanded:${e.props.isExpanded}`] }))
  return seen
}
const VIEW = { columns: 80, rows: 20, isFullscreen: true }
const mountRow = ($: any, tool: string, output: unknown, extra: object = {}, file = '/p/a.txt', id = 'r1', viewport: object = VIEW) =>
  $.ui.mount({ plugin: 'folio', surface: 'terminal', component: 'ToolUse', requestId: id,
    props: { tool_use_id: id, tool, input: { file_path: file }, output, isRunning: false, isErrored: false, isInterrupted: false, ...extra }, viewport })
const drawn = async ($: any, tool: string, output: unknown, extra: object = {}, file?: string) =>
  textOf(await mountRow($, tool, output, extra, file))
// A compact row is a Client, which draws once sized; anything else is the mounted tree's own Text.
const textOf = async (ui: any, id = 'r1') => {
  const at = id.includes(':') ? id : `fold:${id}`
  try {
    await ui.resize({ columns: 60, rows: 1, in: at })
    // A fold row draws its counts in their own Text, after the title's.
    const parts = (await ui.findAll({ type: 'Text', in: at })).filter((t: any) => t.props?.wrap)
    return parts.length ? parts.map((t: any) => t.text).join('') : undefined
  } catch {
    return (await ui.find({ type: 'Text' }))?.text
  }
}

for (const [name, tool, output, want] of [
  ['an edit', 'Edit', patch(' a', '-b', '-c', '+d'), '◼ Edited (1 file)  +1 −2'],
  ['hunks added together', 'Edit', { structuredPatch: [{ lines: ['+a'] }, { lines: ['+b', '-c'] }] }, '◼ Edited (1 file)  +2 −1'],
  ['only added lines', 'Edit', patch(' a', '+b'), '◼ Edited (1 file)  +1'],
  ['only removed lines', 'Edit', patch(' a', '-b'), '◼ Edited (1 file)  −1'],
  ['an overwrite', 'Write', patch('-a', '+b'), '◼ Wrote (1 file)  +1 −1'],
  ['a new file', 'Write', created('a\nb\nc\n'), '◼ Wrote (1 file)  +3'],
  ['a new file with no last newline', 'Write', created('a\nb'), '◼ Wrote (1 file)  +2'],
  ['an empty new file', 'Write', created(''), '◼ Wrote (1 file)'],
] as const) {
  test(`${name} draws its counts on the row`, async ($, on) => {
    const seen = native(on)
    expect(await drawn($, tool, output)).toBe(want)
    expect(seen.calls).toBeGreaterThan(0)
  })
}

const click = async (ui: any, at: string) => {
  await ui.resize({ columns: 60, rows: 1, in: at })
  await ui.pointer({ type: 'down', x: 0, y: 0, button: 'left', in: at })
  await ui.pointer({ type: 'up', x: 0, y: 0, button: 'left', in: at })
}

test('the whole fold row lights under the pointer, and goes dark again', async ($, on) => {
  native(on)
  const ui = await mountRow($, 'Edit', patch('+b'), {}, '/p/a.txt', 'e1')
  await ui.resize({ columns: 60, rows: 1, in: 'fold:e1' })
  const back = async () => (await ui.find({ type: 'Box', in: 'fold:e1' }))?.props.backgroundColor
  expect(await back()).toBeUndefined()
  await ui.pointer({ type: 'enter', x: 0, y: 0, in: 'fold:e1' })
  expect(await back()).toBe('#0f1c28')
  expect((await ui.find({ type: 'Text', text: /^Edited$/, in: 'fold:e1' }))?.props.color).toBeUndefined()
  await ui.pointer({ type: 'leave', x: 0, y: 0, in: 'fold:e1' })
  expect(await back()).toBeUndefined()
})

test('the fold row takes the full width, so a press anywhere on it counts', async ($, on) => {
  native(on)
  const ui = await mountRow($, 'Edit', patch('+b'), {}, '/p/a.txt', 'e1')
  expect((await ui.find({ type: 'Client' }))?.props.width).toBe('100%')
})

test('a run of edits folds into its first row, with one blank line above it', async ($, on) => {
  native(on)
  const first = await mountRow($, 'Edit', patch('-a', '+b'), {}, '/p/a.txt', 'e1')
  const second = await mountRow($, 'Edit', patch('+c'), {}, '/p/b.txt', 'e2')
  const third = await mountRow($, 'Edit', patch('-d'), {}, '/p/a.txt', 'e3')
  expect(await textOf(first, 'e1')).toBe('◼ Edited (2 files)  +2 −2')
  expect((await first.find({ type: 'Box' }))?.props.marginTop).toBe(1)
  expect(await textOf(second, 'e2')).toBeUndefined()
  expect(await textOf(third, 'e3')).toBeUndefined()
})

test('one file edited twice reads as one file', async ($, on) => {
  native(on)
  const first = await mountRow($, 'Edit', patch('+b'), {}, '/p/a.txt', 'e1')
  await mountRow($, 'Edit', patch('+c'), {}, '/p/a.txt', 'e2')
  expect(await textOf(first, 'e1')).toBe('◼ Edited (1 file)  +2')
})

const mountGroup = ($: any, id: string, calls: object[], extra: object = {}, columns = VIEW.columns) =>
  $.ui.mount({ plugin: 'folio', surface: 'terminal', component: 'ToolGroup', requestId: id, props: { calls, isActive: false, isExpanded: false, ...extra }, viewport: { ...VIEW, columns } })
const reads = (a: string, b: string) => [call(a, 'Read', { file_path: '/p/a.txt' }), call(b, 'Read', { file_path: '/p/b.txt' })]

test('a tool group between two edits joins their run', async ($, on) => {
  native(on)
  const first = await mountRow($, 'Edit', patch('+b'), {}, '/p/a.txt', 'e1')
  const grp = await mountGroup($, 'c1', reads('c2', 'c3'))
  const second = await mountRow($, 'Edit', patch('+c'), {}, '/p/b.txt', 'e2')
  expect(await textOf(first, 'e1')).toBe('◼ Edited (2 files) · Read (2 files)  +2')
  expect(await textOf(grp, 'c1')).toBeUndefined()
  expect(await grp.find({ type: 'Box' })).toBeDefined()
  expect(await textOf(second, 'e2')).toBeUndefined()
})

test('a group that comes first owns the fold', async ($, on) => {
  native(on)
  const grp = await mountGroup($, 'c1', reads('c2', 'c3'))
  const edit = await mountRow($, 'Edit', patch('+b'), {}, '/p/a.txt', 'e1')
  expect(await textOf(grp, 'c1')).toBe('◼ Read (2 files) · Edited (1 file)  +1')
  expect(await textOf(edit, 'e1')).toBeUndefined()
})

test('a live Edit in a mixed run draws inside the fold', async ($, on) => {
  native(on)
  const edit = await mountRow($, 'Edit', undefined, { isRunning: true }, '/p/a.txt', 'e1')
  await mountRow($, 'Read', undefined, { isRunning: true }, '/p/b.txt', 'r1')
  expect(await textOf(edit, 'e1')).toBe('◼ Editing (1 file) · Reading (1 file)')
})

test('an errored Edit joins the run', async ($, on) => {
  native(on)
  const first = await mountRow($, 'Edit', patch('+b'), {}, '/p/a.txt', 'e1')
  await mountRow($, 'Read', 'x', {}, '/p/b.txt', 'r1')
  const cut = await mountRow($, 'Edit', 'Error: no.', { isErrored: true }, '/p/c.txt', 'e3')
  const after = await mountRow($, 'Read', 'x', {}, '/p/d.txt', 'r2')
  expect(await textOf(cut, 'e3')).toBeUndefined()
  expect(await textOf(first, 'e1')).toBe('◼ Edited (2 files) · Read (2 files) · 1 failed  +1')
  expect(await textOf(after, 'r2')).toBeUndefined()
})

test('a refused Edit cuts the run and keeps its native row', async ($, on) => {
  native(on)
  const first = await mountRow($, 'Read', 'x', {}, '/p/a.txt', 'r1')
  const refused = await mountRow($, 'Edit', "<tool_use_error>The user doesn't want to proceed with this tool use.</tool_use_error>", { isErrored: true }, '/p/b.txt', 'e1')
  const after = await mountRow($, 'Read', 'x', {}, '/p/c.txt', 'r2')
  expect(await textOf(first, 'r1')).toBe('◼ Read (1 file)')
  expect(await nativeText(refused)).toBe('native')
  expect(await textOf(after, 'r2')).toBe('◼ Read (1 file)')
})

test('two old Reads fold', async ($, on) => {
  native(on)
  const first = await mountRow($, 'Read', 'x', {}, '/p/a.txt', 'r1')
  const second = await mountRow($, 'Read', 'x', {}, '/p/b.txt', 'r2')
  expect(await textOf(first, 'r1')).toBe('◼ Read (2 files)')
  expect(await textOf(second, 'r2')).toBeUndefined()
})

test('an empty assistant message between two Reads keeps them in one fold', async ($, on) => {
  native(on)
  const first = await mountRow($, 'Read', 'x', {}, '/p/a.txt', 'r1')
  await $.ui.mount({ plugin: 'folio', surface: 'terminal', component: 'AssistantMessage', requestId: 'a1', props: { text: '' }, viewport: VIEW })
  const second = await mountRow($, 'Read', 'x', {}, '/p/b.txt', 'r2')
  expect(await textOf(first, 'r1')).toBe('◼ Read (2 files)')
  expect(await textOf(second, 'r2')).toBeUndefined()
})

// A message first drawn empty, as while it streams; its text comes with a later redraw.
const lateText = ($: any) => $.ui.mount({ plugin: 'folio', surface: 'terminal', component: 'AssistantMessage', requestId: 'a1', props: { text: '' }, viewport: VIEW })

test('a message whose text comes after the row below it keeps that row and the next in one fold', async ($, on) => {
  native(on)
  const msg = await lateText($)
  const first = await mountRow($, 'Read', 'x', {}, '/p/a.txt', 'r1')
  await msg.redraw({ text: 'late' })
  const second = await mountRow($, 'Read', 'x', {}, '/p/b.txt', 'r2')
  expect(await textOf(first, 'r1')).toBe('◼ Read (2 files)')
  expect(await textOf(second, 'r2')).toBeUndefined()
})

test('a row drawn under a message whose text comes late leaves the fold above that message', async ($, on) => {
  native(on)
  const first = await mountRow($, 'Read', 'x', {}, '/p/a.txt', 'r1')
  const msg = await lateText($)
  const second = await mountRow($, 'Read', 'x', {}, '/p/b.txt', 'r2')
  await msg.redraw({ text: 'late' })
  const third = await mountRow($, 'Read', 'x', {}, '/p/c.txt', 'r3')
  expect(await textOf(first, 'r1')).toBe('◼ Read (1 file)')
  expect(await textOf(second, 'r2')).toBe('◼ Read (2 files)')
  expect(await textOf(third, 'r3')).toBeUndefined()
})

test('a group drawn under a message whose text comes late draws its own fold on the rail', async ($, on) => {
  native(on)
  await head($, 'h1')
  const first = await mountRow($, 'Read', 'x', {}, '/p/a.txt', 'r1')
  const msg = await lateText($)
  const group = await mountGroup($, 'g1', [call('c2', 'Read', { file_path: '/p/b.txt' }), call('c3', 'Read', { file_path: '/p/c.txt' })])
  await msg.redraw({ text: 'late' })
  expect(await textOf(first, 'r1')).toBe('◼ Read (1 file)')
  expect(await textOf(group, 'g1')).toBe('◼ Read (2 files)')
  expect(await rail(group, OWN)).toBe(1)
})

test('a call a re-keyed group gains under a message whose text comes late leaves the fold above it', async ($, on) => {
  native(on)
  const first = await mountRow($, 'Read', 'x', {}, '/p/a.txt', 'r1')
  const msg = await lateText($)
  await mountRow($, 'Read', 'x', {}, '/p/b.txt', 'r2')
  const group = await mountGroup($, 'g1', [call('r2', 'Read', { file_path: '/p/b.txt' }), call('r3', 'Read', { file_path: '/p/c.txt' })])
  await msg.redraw({ text: 'late' })
  expect(await textOf(first, 'r1')).toBe('◼ Read (1 file)')
  expect(await textOf(group, 'g1')).toBe('◼ Read (2 files)')
})

test('rows under a message whose text comes late leave the fold above it past an unfolded row', async ($, on) => {
  native(on)
  const first = await mountRow($, 'Read', 'x', {}, '/p/a.txt', 'r1')
  const msg = await lateText($)
  const second = await mountRow($, 'Read', 'x', {}, '/p/b.txt', 'r2')
  await mountRow($, 'TodoWrite', 'x', {}, '/p/t.txt', 't1')
  await mountRow($, 'Read', 'x', {}, '/p/c.txt', 'r3')
  await msg.redraw({ text: 'late' })
  expect(await textOf(first, 'r1')).toBe('◼ Read (1 file)')
  expect(await textOf(second, 'r2')).toBe('◼ Read (1 file)')
})

test('a lone row is a fold already, and a second member joins it', async ($, on) => {
  native(on)
  const first = await mountRow($, 'Read', 'x', {}, '/p/a.txt', 'r1')
  expect(await textOf(first, 'r1')).toBe('◼ Read (1 file)')
  await mountRow($, 'Grep', 'x', {}, '/p/a.txt', 'r2')
  expect(await textOf(first, 'r1')).toBe('◼ Read (1 file) · Searched (1 pattern)')
})

test('a finished member redraws the fold it sits in', async ($, on) => {
  native(on)
  blinks(on)
  const first = await mountRow($, 'Read', undefined, { isRunning: true }, '/p/a.txt', 'r1')
  const second = await mountRow($, 'Grep', undefined, { isRunning: true }, '/p/b.txt', 'r2')
  expect(await textOf(first, 'r1')).toBe('◼ Reading (1 file) · Searching (1 pattern)')
  await second.redraw({ tool_use_id: 'r2', tool: 'Grep', input: { file_path: '/p/b.txt' }, output: 'x', isRunning: false, isErrored: false, isInterrupted: false })
  expect(await textOf(first, 'r1')).toBe('◼ Reading (1 file) · Searched (1 pattern)')
})

test('a click on a mixed fold opens a tree that draws an Edit as its file row', async ($, on) => {
  native(on)
  const first = await mountRow($, 'Edit', patch('+b'), {}, '/p/a.txt', 'e1')
  await mountRow($, 'Read', 'x', {}, '/p/b.txt', 'r1')
  await click(first, 'fold:e1')
  expect(await textOf(first, 'e1')).toBe('◻ Edited (1 file) · Read (1 file)  +1')
  expect(await treeOf(first)).toEqual(['  ├ Updated (a.txt)  +1', '  └ Read (b.txt)'])
})

test('hideEditDiff false keeps mixed Reads native', async ($, on) => {
  native(on)
  configured(on, { '/cfg/claudzilla.json': off })
  await $.session.start(start)
  const first = await mountRow($, 'Read', 'x', {}, '/p/a.txt', 'r1')
  const second = await mountRow($, 'Read', 'x', {}, '/p/b.txt', 'r2')
  expect(await textOf(first, 'r1')).toBe('native')
  expect(await textOf(second, 'r2')).toBe('native')
})

const head = ($: any, id: string) =>
  $.ui.mount({ plugin: 'folio', surface: 'terminal', component: 'UserMessage', requestId: id, props: { text: 'hi', origin: { kind: 'composer' } }, viewport: VIEW })
const said = ($: any, id: string, text = 'ok') =>
  $.ui.mount({ plugin: 'folio', surface: 'terminal', component: 'AssistantMessage', requestId: id, props: { text, isFirstOfReply: true }, viewport: VIEW })
const GAP = /^│$/
const OWN = /^│ $/
const rail = async (ui: any, text: RegExp) => (await ui.findAll({ type: 'Text', text })).length
const twoReads = async ($: any, a = 'r1', b = 'r2') => {
  const first = await mountRow($, 'Read', 'x', {}, '/p/a.txt', a)
  await mountRow($, 'Read', 'x', {}, '/p/b.txt', b)
  await textOf(first, a)
  return first
}

test('a prompt heads a section: the rail runs through the gap under it', async ($, on) => {
  native(on)
  on('ui.render', { component: 'UserMessage' }, () => ({ type: 'Text' as const, children: ['you'] }))
  await head($, 'h1')
  const fold = await twoReads($)
  expect(await rail(fold, OWN)).toBe(1)
  expect(await rail(fold, GAP)).toBe(1)
})

const nativePrompt = (on: any) => on('ui.render', { component: 'UserMessage' }, () => ({ type: 'Text' as const, children: ['native'] }))
const prompt = ($: any, text: string, columns = 80, extra: object = {}, surface = 'terminal') =>
  $.ui.mount({ plugin: 'folio', surface, component: 'UserMessage', requestId: 'p1',
    props: { text, origin: { kind: 'composer' }, ...extra }, viewport: { columns, rows: 20, isFullscreen: true } })
const colored = async (ui: any, color: string) => (await ui.findAll({ type: 'Text' })).filter((t: any) => t.props.color === color)
// The card's bottom edge row, found by the Copy it holds.
const edgeOf = async (ui: any) => (await ui.findAll({ type: 'Box' })).find((b: any) =>
  b.children.some((c: any) => c.type === 'Box' && c.children.some((x: any) => x.type === 'Button' && x.props.key === 'copy:p1')))
// The card sits right of a margin, so the blank cells left of it are outside its hover scope.
const cardPad = async (ui: any) => (await ui.findAll({ type: 'Box' })).find((b: any) => b.props.marginLeft !== undefined)?.props.marginLeft
const width = (s: string) => [...s].reduce((n, c) => n + (/[\u1100-\uffff]/.test(c) && c.charCodeAt(0) > 0x2e80 ? 2 : 1), 0)

// Like the engine, each row with a uuid names the one before it as its parentUuid; log rows have neither.
const chained = (rows: object[]) => {
  let last: string | null = null
  return rows.map((r: any) => {
    if (typeof r.uuid !== 'string') return r
    const row = { parentUuid: last, ...r }
    last = r.uuid
    return row
  })
}
const transcript = (on: any, path: string, rows: object[]) => {
  const file = chained(rows).map(r => JSON.stringify(r)).join('\n') + '\n'
  on('session.info', () => ({ value: { transcriptPath: path } }))
  on('fs.read', (_: any, e: any) => (e.path === path ? { value: file.slice(e.offset ?? 0, (e.offset ?? 0) + (e.length ?? file.length)) } : { deny: 'ENOENT' }))
}
const sentRow = { parentUuid: null, type: 'user', uuid: 'p1', timestamp: '1970-01-01T00:00:00.000Z' }
const texts = async (ui: any) => (await colored(ui, '#e0a878')).map((t: any) => t.text)
const keys = async (ui: any) => (await ui.findAll({ type: 'Client' })).map((c: any) => c.key)
const setup = (on: any) => { native(on); nativePrompt(on) }

test('the placeholder prompt row draws no card', async ($, on) => {
  native(on)
  nativePrompt(on)
  const ui = await $.ui.mount({ plugin: 'folio', surface: 'terminal', component: 'UserMessage', requestId: 'placeholder',
    props: { text: 'hi', origin: { kind: 'composer' } }, viewport: { columns: 80, rows: 20, isFullscreen: true } })
  expect(await ui.find({ type: 'Text', text: /^╭─*╮$/ })).toBeUndefined()
  expect(await ui.find({ type: 'Text', text: 'native' })).toBeUndefined()
})

test('a row after the prompt is railed', async ($, on) => {
  native(on)
  nativePrompt(on)
  await prompt($, 'hi')
  const fold = await twoReads($)
  expect(await rail(fold, GAP)).toBe(1)
})

for (const [name, text, extra, surface, columns] of [
  ['ctrl+o', 'hi', { isExpanded: true }, 'terminal', 80],
  ['a plugin prompt not sent as the user', 'hi', { origin: { kind: 'plugin', name: 'primer' } }, 'terminal', 80],
  ['a peer message', 'hi', { origin: { kind: 'peer' } }, 'terminal', 80],
  ['non-terminal', 'hi', {}, 'desktop', 80],
  ['too narrow', 'hi', {}, 'terminal', 6],
  ['a CJK glyph wider than the room', '日', {}, 'terminal', 7],
  ['blank', ' \n ', {}, 'terminal', 80],
  ['a slash command', '/context', {}, 'terminal', 80],
  ['a slash command with args', '/model opus', {}, 'terminal', 80],
] as const) {
  test(`${name} keeps the native prompt`, async ($, on) => {
    native(on)
    nativePrompt(on)
    const ui = await prompt($, text, columns, extra, surface)
    expect((await ui.find({ type: 'Text' }))?.text).toBe('native')
    expect((await colored(ui, '#e0a878'))[0]).toBeUndefined()
  })
}

test('a peer message keeps its native row and opens a section: the row after it is railed', async ($, on) => {
  native(on)
  nativePrompt(on)
  await prompt($, 'hi', 80, { origin: { kind: 'peer' } })
  const fold = await twoReads($)
  expect(await rail(fold, GAP)).toBe(1)
  expect(await rail(fold, OWN)).toBe(1)
})

test("Claude's text opens a section: the rail runs through the gap above the row", async ($, on) => {
  native(on)
  on('ui.render', { component: 'AssistantMessage' }, (_$, e) => ({ type: 'Text' as const, children: [e.props.text] }))
  await said($, 'a1')
  const fold = await twoReads($)
  expect(await rail(fold, GAP)).toBe(1)
  expect(await rail(fold, OWN)).toBe(1)
})

test('a text row draws no rail on any line', async ($, on) => {
  native(on)
  on('ui.render', { component: 'AssistantMessage' }, (_$, e) => ({ type: 'Text' as const, children: [e.props.text] }))
  const ui = await said($, 'a1', 'one\n\ntwo')
  expect(await rail(ui, GAP)).toBe(0)
  expect(await rail(ui, OWN)).toBe(0)
})

test('a second prompt starts a new section with the rail through its gap', async ($, on) => {
  native(on)
  on('ui.render', { component: 'UserMessage' }, () => ({ type: 'Text' as const, children: ['you'] }))
  await head($, 'h1')
  await twoReads($)
  await head($, 'h2')
  const fold = await twoReads($, 'r3', 'r4')
  expect(await rail(fold, GAP)).toBe(1)
  expect(await rail(fold, OWN)).toBe(1)
})

test('a row with no section open sits 2 columns in with no Text beside it', async ($, on) => {
  native(on)
  const fold = await twoReads($)
  expect(await rail(fold, /│/)).toBe(0)
  expect((await fold.find({ type: 'Box' }))?.props.paddingLeft).toBe(2)
})

test('after a reload mid-session, the first row folio places sits inside the rail', async ($, on) => {
  native(on)
  // Rows drawn before the reload are gone from folio's record; the transcript still holds their messages.
  on('session.messages', () => ({ value: [{ role: 'user', text: 'hi' }] }) as any)
  const fold = await twoReads($)
  expect(await rail(fold, OWN)).toBe(1)
})

test('a lone Read row sits inside the rail', async ($, on) => {
  native(on)
  on('ui.render', { component: 'AssistantMessage' }, (_$, e) => ({ type: 'Text' as const, children: [e.props.text] }))
  await said($, 'a1')
  const ui = await mountRow($, 'Read', 'x', {}, '/p/a.txt', 'r1')
  expect(await rail(ui, OWN)).toBe(1)
  expect(await textOf(ui, 'r1')).toBe('◼ Read (1 file)')
})

test('a row the engine draws keeps the rail on the next gap', async ($, on) => {
  native(on)
  on('ui.render', { component: 'AssistantMessage' }, (_$, e) => ({ type: 'Text' as const, children: [e.props.text] }))
  await said($, 'a1')
  await mountRow($, 'Read', 'x', {}, '/p/a.txt', 'r1')
  await mountRow($, 'Skill', 'x', { isInterrupted: true }, '/p/c.txt', 's1')
  const fold = await twoReads($, 'r5', 'r6')
  expect(await rail(fold, GAP)).toBe(1)
  expect(await rail(fold, OWN)).toBe(1)
})

test('a notification the engine draws keeps the rail on the next gap', async ($, on) => {
  native(on)
  on('ui.render', { component: 'AssistantMessage' }, (_$, e) => ({ type: 'Text' as const, children: [e.props.text] }))
  on('ui.render', { component: 'UserMessage' }, () => ({ type: 'Text' as const, children: ['note'] }))
  await said($, 'a1')
  await mountRow($, 'Read', 'x', {}, '/p/a.txt', 'r1')
  await $.ui.mount({ plugin: 'folio', surface: 'terminal', component: 'UserMessage', requestId: 'n1', viewport: VIEW,
    props: { text: 'done', origin: { kind: 'task-notification' }, task: { toolUseId: 'none', status: 'completed' } } })
  const fold = await twoReads($, 'r5', 'r6')
  expect(await rail(fold, GAP)).toBe(1)
  expect(await rail(fold, OWN)).toBe(1)
})

// Rows folio leaves as drawn, such as herald's name rule.
const breakRows = [
  ["a command's output", 'CommandOutput', { command: 'rename', args: 'x', text: 'Session renamed to: x', isErrored: false }],
  ["another plugin's placed row", 'Placed', { id: 'name-x', plugin: 'herald' }],
] as const
const breakRow = ($: any, component: string, props: object, id = 'b1') =>
  $.ui.mount({ plugin: 'folio', surface: 'terminal', component, requestId: id, props, viewport: VIEW })

for (const [name, component, props] of breakRows) {
  test(`a row under ${name} sits two blank lines below it, with no rail between`, async ($, on) => {
    native(on)
    on('ui.render', { component: 'AssistantMessage' }, (_$, e) => ({ type: 'Text' as const, children: [e.props.text] }))
    await said($, 'a1')
    await breakRow($, component, props)
    const fold = await twoReads($)
    expect(await rail(fold, GAP)).toBe(0)
    expect(await rail(fold, OWN)).toBe(1)
    expect((await fold.find({ type: 'Box' }))?.props.marginTop).toBe(2)
  })
}

for (const [tool, output] of [['Agent', { status: 'async_launched' }], ['Skill', { success: true }]] as const) {
  test(`${tool}: a row first drawn before its output keeps the rail on the next gap`, async ($, on) => {
    native(on)
    on('ui.render', { component: 'AssistantMessage' }, (_$, e) => ({ type: 'Text' as const, children: [e.props.text] }))
    await said($, 'a1')
    const row = await mountRow($, tool, undefined, {}, '/p/a.txt', 't1')
    await row.redraw({ tool_use_id: 't1', tool, input: { file_path: '/p/a.txt' }, output, isRunning: false, isErrored: false, isInterrupted: false })
    const fold = await twoReads($)
    expect(await rail(fold, GAP)).toBe(1)
  })
}

test('an errored Edit in a run keeps the rail on the next gap', async ($, on) => {
  native(on)
  on('ui.render', { component: 'AssistantMessage' }, (_$, e) => ({ type: 'Text' as const, children: [e.props.text] }))
  await said($, 'a1')
  const fold = await mountRow($, 'Read', 'x', {}, '/p/a.txt', 'r1')
  await mountRow($, 'Edit', 'Error: no.', { isErrored: true }, '/p/c.txt', 'e3')
  await twoReads($, 'r5', 'r6')
  await textOf(fold, 'r1')
  expect(await rail(fold, GAP)).toBe(1)
  expect(await rail(fold, OWN)).toBe(1)
})

test('hideEditDiff false draws no rail', async ($, on) => {
  native(on)
  on('ui.render', { component: 'AssistantMessage' }, (_$, e) => ({ type: 'Text' as const, children: [e.props.text] }))
  configured(on, { '/cfg/claudzilla.json': off })
  await $.session.start(start)
  await said($, 'a1')
  const fold = await twoReads($)
  expect(await rail(fold, /│/)).toBe(0)
})

test("margin's hidden intent row does not break a run", async ($, on) => {
  native(on)
  const first = await mountRow($, 'Edit', patch('+b'), {}, '/p/a.txt', 'e1')
  await mountRow($, 'mcp__margin__intent', {}, {}, '/p/a.txt', 'i1')
  await mountRow($, 'Edit', patch('+c'), {}, '/p/b.txt', 'e2')
  expect(await textOf(first, 'e1')).toBe('◼ Edited (2 files)  +2')
})

test('a failed edit joins the fold, which counts it as failed', async ($, on) => {
  native(on)
  const first = await mountRow($, 'Edit', patch('+b'), {}, '/p/a.txt', 'e1')
  await mountRow($, 'Edit', patch('+c'), {}, '/p/b.txt', 'e2')
  const third = await mountRow($, 'Edit', 'Error: ledger: /p/c.txt was edited by another session 2m ago.', { isErrored: true }, '/p/c.txt', 'e3')
  expect(await textOf(third, 'e3')).toBeUndefined()
  expect(await textOf(first, 'e1')).toBe('◼ Edited (3 files) · 1 failed  +2')
})

test('a live edit never joins a run an old row started, so it keeps its own row', async ($, on) => {
  native(on)
  await mountRow($, 'Edit', patch('+old'), {}, '/p/old.txt', 'e1')
  const running = await mountRow($, 'Edit', undefined, { isRunning: true }, '/p/new.txt', 'e2')
  await running.unmount()
  const live = await mountRow($, 'Edit', patch('+b'), {}, '/p/new.txt', 'e2')
  expect(await textOf(live, 'e2')).toBe('◼ Edited (1 file)  +1')
})

test('a finished row of a call a live run holds keeps the next live group in that run', async ($, on) => {
  native(on)
  blinks(on)
  bashFs(on, {})
  const live = (id: string) => call(id, 'Bash', { command: `echo ${id}` }, { isRunning: true, output: undefined })
  const first = await mountGroup($, 'g1', [live('b1')], { isActive: true })
  const done = await $.ui.mount({ plugin: 'folio', surface: 'terminal', component: 'ToolUse', requestId: 'b1',
    props: { tool_use_id: 'b1', tool: 'Bash', input: { command: 'echo b1' }, output: { stdout: '' }, isRunning: false, isErrored: false, isInterrupted: false }, viewport: VIEW })
  const second = await mountGroup($, 'g2', [live('b2')], { isActive: true })
  expect(await textOf(first, 'g1')).toBe('◼ Running (2 commands)')
  expect(await textOf(second, 'g2')).toBeUndefined()
  expect(await textOf(done, 'b1')).toBe('◼ Running (2 commands)')
})

test('a live run draws one running fold, then folds as its edits land', async ($, on) => {
  native(on)
  const row = (file: string, id: string) => ({ tool_use_id: id, tool: 'Edit', input: { file_path: file }, output: patch('+b'), isRunning: false, isErrored: false, isInterrupted: false })
  const first = await mountRow($, 'Edit', undefined, { isRunning: true }, '/p/a.txt', 'e1')
  const second = await mountRow($, 'Edit', undefined, { isRunning: true }, '/p/b.txt', 'e2')
  expect(await textOf(first, 'e1')).toBe('◼ Editing (2 files)')
  expect(await textOf(second, 'e2')).toBeUndefined()
  await first.redraw(row('/p/a.txt', 'e1'))
  await second.redraw(row('/p/b.txt', 'e2'))
  await first.redraw(row('/p/a.txt', 'e1'))
  expect(await textOf(first, 'e1')).toBe('◼ Edited (2 files)  +2')
})

// The arguments margin's `show` gets, for a margin the test stands in for.
test('a click on the fold opens its file tree, and another closes it', async ($, on) => {
  native(on)
  const first = await mountRow($, 'Edit', patch('-a', '+b'), {}, '/p/a.txt', 'e1')
  await mountRow($, 'Write', created('a\n'), {}, '/p/sub/b.txt', 'e2')
  await click(first, 'fold:e1')
  expect(await textOf(first, 'e1')).toBe('◻ Edited (1 file) · Wrote (1 file)  +2 −1')
  expect(await treeOf(first)).toEqual(['  ├ Updated (a.txt)  +1 −1', '  └ Created (sub/b.txt)  +1'])
  await click(first, 'fold:e1')
  expect(await textOf(first, 'e1')).toBe('◼ Edited (1 file) · Wrote (1 file)  +2 −1')
})

test('a fold whose first edit made a new file draws closed and open', async ($, on) => {
  native(on)
  const first = await mountRow($, 'Write', created('a\n'), {}, '/p/x.js', 'e1')
  await mountRow($, 'Edit', patch('+b'), {}, '/p/a.txt', 'e2')
  expect(await textOf(first, 'e1')).toBe('◼ Wrote (1 file) · Edited (1 file)  +2')
  await click(first, 'fold:e1')
  expect(await treeOf(first)).toEqual(['  ├ Created (x.js)  +1', '  └ Updated (a.txt)  +1'])
})

test('the tree rows draw each file\'s own counts', async ($, on) => {
  native(on)
  const first = await mountRow($, 'Edit', patch(...Array(10).fill('+x'), '-y'), {}, '/p/a.txt', 'e1')
  await mountRow($, 'Edit', patch(' a', '-b'), {}, '/p/b.txt', 'e2')
  await mountRow($, 'Edit', patch('+c', '-d'), {}, '/p/c.txt', 'e3')
  await click(first, 'fold:e1')
  expect(await textOf(first, 'e1')).toBe('◻ Edited (3 files)  +11 −3')
  expect(await treeOf(first)).toEqual(['  ├ Updated (a.txt)  +10 −1', '  ├ Updated (b.txt)  −1', '  └ Updated (c.txt)  +1 −1'])
})

const hunk = (...lines: string[]) => ({ structuredPatch: [{ oldStart: 3, oldLines: 1, newStart: 3, newLines: 2, lines }] })

for (const [path, max, want] of [
  ['a.txt', 20, 'a.txt'],
  ['plugins/folio/hooks/register.tsx', 32, 'plugins/folio/hooks/register.tsx'],
  ['plugins/folio/hooks/register.tsx', 28, 'plugins/…/hooks/register.tsx'],
  ['plugins/folio/hooks/register.tsx', 24, 'plugins/…/register.tsx'],
  ['plugins/folio/hooks/register.tsx', 20, '…/hooks/register.tsx'],
  ['plugins/folio/hooks/register.tsx', 16, '…/register.tsx'],
  ['/home/me/project/deep/a.txt', 16, '…/deep/a.txt'],
  ['plugins/folio/a-very-long-file-name.tsx', 12, '…le-name.tsx'],
] as const) {
  test(`cutPath fits ${path} in ${max}`, () => {
    expect(cutPath(path, max)).toBe(want)
    expect(cutPath(path, max).length).toBeLessThanOrEqual(max)
  })
}

test('a long path is cut at half the chat width in its tree row', async ($, on) => {
  native(on)
  const file = '/p/plugins/folio/hooks/register.tsx'
  const ui = await mountRow($, 'Edit', patch('+b'), {}, file, 'e1', { columns: 40, rows: 20, isFullscreen: true })
  await click(ui, 'fold:e1')
  expect(await textOf(ui, 'file:e1:0')).toBe('  └ Updated (…/hooks/register.tsx)  +1')
})

test('a wide chat keeps the same path whole', async ($, on) => {
  native(on)
  const file = '/p/plugins/folio/hooks/register.tsx'
  const ui = await mountRow($, 'Edit', patch('+b'), {}, file, 'e1', { columns: 120, rows: 20, isFullscreen: true })
  await click(ui, 'fold:e1')
  expect(await textOf(ui, 'file:e1:0')).toBe('  └ Updated (plugins/folio/hooks/register.tsx)  +1')
})

test('a very narrow chat keeps a floor for the name', async ($, on) => {
  native(on)
  const file = '/p/plugins/folio/hooks/register.tsx'
  const ui = await mountRow($, 'Edit', patch('+b'), {}, file, 'e1', { columns: 24, rows: 20, isFullscreen: true })
  await click(ui, 'fold:e1')
  expect(await textOf(ui, 'file:e1:0')).toBe('  └ Updated (…/hooks/register.tsx)  +1')
})

test('the tree lines take the border colour', async ($, on) => {
  native(on)
  const first = await mountRow($, 'Edit', patch('+b'), {}, '/p/a.txt', 'e1')
  await mountRow($, 'Edit', patch('+c'), {}, '/p/b.txt', 'e2')
  await click(first, 'fold:e1')
  expect((await first.find({ type: 'Text', text: /^  ├ $/ }))?.props.color).toBe('promptBorder')
})

test('tree rows colour their brackets and path slashes too', async ($, on) => {
  native(on)
  const first = await mountRow($, 'Edit', patch('+b'), {}, '/p/sub/a.txt', 'e1')
  await mountRow($, 'Edit', patch('+c'), {}, '/p/b.txt', 'e2')
  await click(first, 'fold:e1')
  for (const mark of [/^ \($/, /^\/$/, /^\)$/]) expect((await first.find({ type: 'Text', text: mark }))?.props.color).toBe('promptBorder')
  expect((await first.find({ type: 'Text', text: /^a\.txt$/ }))?.props.color).toBeUndefined()
})

test('the header bolds only its verb, and colours the count', async ($, on) => {
  native(on)
  const first = await mountRow($, 'Edit', patch('+b'), {}, '/p/a.txt', 'e1')
  await mountRow($, 'Edit', patch('+c'), {}, '/p/b.txt', 'e2')
  await first.resize({ columns: 60, rows: 1, in: 'fold:e1' })
  const piece = (text: RegExp) => first.find({ type: 'Text', text, in: 'fold:e1' })
  expect((await piece(/^Edited$/))?.props.bold).toBe(true)
  expect((await piece(/^2$/))?.props.color).toBe('claude')
  expect((await piece(/^ files$/))?.props.bold).toBeUndefined()
  expect((await piece(/^ \($/))?.props.color).toBe('promptBorder')
  expect((await piece(/^\)$/))?.props.color).toBe('promptBorder')
})

test('durationText takes milliseconds and keeps the units that are not zero', () => {
  expect(durationText(4000)).toBe('4s')
  expect(durationText(64000)).toBe('1m 4s')
  expect(durationText(3725000)).toBe('1h 2m 5s')
  expect(durationText(3605000)).toBe('1h 5s')
  expect(durationText(0)).toBe('0s')
})
test('agentLabel drops the namespace and cavecrew-, and names a missing type agent', () => {
  expect(agentLabel('caveman:cavecrew-builder')).toBe('builder')
  expect(agentLabel('cavecrew-investigator')).toBe('investigator')
  expect(agentLabel('general-purpose')).toBe('general')
  expect(agentLabel('Explore')).toBe('Explore')
  expect(agentLabel(undefined)).toBe('agent')
  expect(agentLabel('caveman:')).toBe('agent')
})

test('a surface other than the terminal keeps the native rows', async ($, on) => {
  native(on)
  const ui = await $.ui.mount({ plugin: 'folio', surface: 'desktop', component: 'ToolUse', requestId: 'e1',
    props: { tool_use_id: 'e1', tool: 'Edit', input: { file_path: '/p/a.txt' }, output: patch('+b'), isRunning: false, isErrored: false, isInterrupted: false }, viewport: VIEW })
  expect((await ui.find({ type: 'Text' }))?.text).toBe('native')
})

test('a switch of transcript ends the run, so an edit in the chat keeps its row', async ($, on) => {
  native(on)
  on('ui.render', { component: 'AbovePrompt' }, () => ({ type: 'Text' as const, children: ['band'] }))
  await mountRow($, 'Edit', patch('+b'), {}, '/p/agent.txt', 'e1')
  const band = await $.ui.mount({ plugin: 'folio', surface: 'terminal', component: 'AbovePrompt', requestId: 'b1', props: { view: { agentId: 'a1' } } as any, viewport: VIEW })
  await band.unmount?.()
  await $.ui.mount({ plugin: 'folio', surface: 'terminal', component: 'AbovePrompt', requestId: 'b2', props: { view: {} } as any, viewport: VIEW })
  expect(await textOf(await mountRow($, 'Edit', patch('+c'), {}, '/p/a.txt', 'e2'), 'e2')).toBe('◼ Edited (1 file)  +1')
})

test('a cwd that cannot be read leaves absolute paths whole', async ($, on) => {
  native(on, { deny: 'gone' })
  const ui = await mountRow($, 'Edit', patch('+b'), {}, '/x/a.txt', 'e1')
  await click(ui, 'fold:e1')
  expect(await textOf(ui, 'file:e1:0')).toBe('  └ Updated (/x/a.txt)  +1')
})

test('off the fullscreen layout each edit keeps its own row, as a printed row cannot change', async ($, on) => {
  native(on)
  const view = { columns: 80, rows: 20, isFullscreen: false }
  const first = await mountRow($, 'Edit', patch('+b'), {}, '/p/a.txt', 'e1', view)
  const second = await mountRow($, 'Edit', patch('+c'), {}, '/p/b.txt', 'e2', view)
  expect(await textOf(first, 'e1')).toBe('● Updated (a.txt)  +1')
  expect(await textOf(second, 'e2')).toBe('● Updated (b.txt)  +1')
})

const treeRow = async ($: any, file: string) => {
  const ui = await mountRow($, 'Edit', patch('-a', '+b'), {}, file, 'e1')
  await click(ui, 'fold:e1')
  return textOf(ui, 'file:e1:0')
}

test('a file outside the session folder keeps its full path', async ($, on) => {
  native(on)
  expect(await treeRow($, '/other/a.txt')).toBe('  └ Updated (/other/a.txt)  +1 −1')
})

test('a nested file keeps its path from the session folder', async ($, on) => {
  native(on)
  expect(await treeRow($, '/p/sub/a.txt')).toBe('  └ Updated (sub/a.txt)  +1 −1')
})

const block = async ($: any, tool: string, output: unknown, extra: object = {}, id = 'r1') => {
  await mountRow($, tool, output, extra, '/p/a.txt', id)
  const ui = await $.ui.mount({ plugin: 'folio', surface: 'terminal', component: 'ToolResult', requestId: id,
    props: { tool_use_id: id, tool, output, isErrored: false, ...extra }, viewport: VIEW })
  return (await ui.find({ type: 'Text' }))?.text
}

test('the engine block under a compact row draws nothing, open or closed', async ($, on) => {
  native(on)
  expect(await block($, 'Edit', patch('-a', '+b'), {}, 'b1')).toBeUndefined()
})

test('the engine block stays where the row stays native', async ($, on) => {
  native(on)
  expect(await block($, 'Edit', patch('-a', '+b'), { isExpanded: true }, 'b1')).toBe('native block')
})

test("the engine block of a lone refusal stays native", async ($, on) => {
  native(on)
  expect(await block($, 'Edit', "The user doesn't want to proceed.", { isErrored: true }, 'b2')).toBe('native block')
})

test("the engine block of a lone interrupted call stays native", async ($, on) => {
  native(on)
  expect(await block($, 'Edit', 'Error: cut.', { isErrored: true, isInterrupted: true }, 'b4')).toBe('native block')
})

test('a running edit draws its running row', async ($, on) => {
  native(on)
  expect(await drawn($, 'Edit', undefined, { isRunning: true }, '/p/sub/a.txt')).toBe('● Updating (sub/a.txt)')
})

test('an interrupted call stays native', async ($, on) => {
  native(on)
  expect(await drawn($, 'Edit', 'Error: cut.', { isErrored: true, isInterrupted: true })).toBe('native')
})

test('the mark and counts take the theme colours', async ($, on) => {
  native(on)
  const ui = await mountRow($, 'Edit', patch('-a', '+b'))
  await ui.resize({ columns: 60, rows: 1, in: 'fold:r1' })
  expect((await ui.find({ type: 'Text', text: /^◼$/, in: 'fold:r1' }))?.props.color).toBe('success')
  expect((await ui.find({ type: 'Text', text: /^\+1$/, in: 'fold:r1' }))?.props.color).toBe('success')
  expect((await ui.find({ type: 'Text', text: /^−1$/, in: 'fold:r1' }))?.props.color).toBe('error')
})

for (const [name, tool, output, extra] of [
  ['the expanded view', 'Edit', patch('-a', '+b'), { isExpanded: true }],
  ['an expanded error', 'Edit', 'Error: String to replace not found in file.', { isErrored: true, isExpanded: true }],
  ['a refusal', 'Edit', "The user doesn't want to proceed with this tool use.", { isErrored: true }],
  ['an MCP error', 'mcp__x__y', 'Error: down', { isErrored: true }],
  ['another tool', 'TodoWrite', patch('-a', '+b'), {}],
] as const) {
  test(`${name} stays native`, async ($, on) => {
    native(on)
    expect(await drawn($, tool, output, extra)).toBe('native')
  })
}

const DENIAL = "Error: Permission to use Write has been denied because Claude Code is running in don't ask mode.\nIMPORTANT: You *may* attempt this\nanother way.\nLet the user decide."
for (const [name, tool, output, want] of [
  ['a tool error', 'Edit', 'Error: String to replace not found in file.', ['● Edit (a.txt)  failed', 'String to replace not found in file.']],
  ['a hook denial', 'Edit', 'Error: ledger: /p/a.txt was edited by another session 2m ago.', ['● Edit (a.txt)  failed', 'ledger: /p/a.txt was edited by another session 2m ago.']],
  ['a rule denial', 'Write', DENIAL, ['● Write (a.txt)  failed', 'Permission to use Write has been denied because Claude Code is running in', "don't ask mode.", '… +3 lines']],
  ['a long error', 'Write', 'Error: a\nb\nc\nd\ne\n', ['● Write (a.txt)  failed', 'a', 'b', 'c', '… +2 lines']],
  ['a failed command', 'Bash', { stdout: '', stderr: 'boom\n' }, ['● Bash (false)  failed', 'boom']],
  ['a failed fetch', 'WebFetch', 'Error: refused', ['● WebFetch (https://x.y)  failed', 'refused']],
] as const) {
  test(`${name} draws a failed row with its reason off the fullscreen layout, and hides the engine block`, async ($, on) => {
    native(on)
    const input = tool === 'Bash' ? { command: 'false' } : tool === 'WebFetch' ? { url: 'https://x.y' } : { file_path: '/p/a.txt' }
    const off = { ...VIEW, isFullscreen: false }
    const ui = await mountRow($, tool, output, { input, isErrored: true }, '/p/a.txt', 'r1', off)
    expect((await ui.findAll({ type: 'Text' })).filter((t: any) => t.props?.wrap || (t.props?.color === 'error' && !['●', 'failed'].includes(t.text))).map((t: any) => t.text)).toEqual(want)
    expect((await ui.find({ type: 'Text', text: /^●$/ }))?.props.color).toBe('error')
    expect((await ui.find({ type: 'Text', text: '└' }))?.props.color).toBe('promptBorder')
    const result = await $.ui.mount({ plugin: 'folio', surface: 'terminal', component: 'ToolResult', requestId: 'r1',
      props: { tool_use_id: 'r1', tool, output, isErrored: true }, viewport: off })
    expect((await result.find({ type: 'Text' }))?.text).toBeUndefined()
  })
}

for (const [name, tool, output, want] of [
  ['a held edit', 'Edit', { ...patch('-a', '+b'), staged: true }, 'native'],
  ['a held new file', 'Write', { ...created('a\n'), staged: true }, 'native'],
  ['a write with no content', 'Write', { type: 'update', structuredPatch: [], originalFile: 'a' }, 'native'],
  ['a write too large to diff', 'Write', { type: 'update', structuredPatch: [], originalFile: null, content: 'a' }, 'native'],
] as const) {
  test(`${name} has no counts, so it keeps its native row`, async ($, on) => {
    native(on)
    expect(await drawn($, tool, output)).toBe(want)
  })
}

test('a write that changed nothing folds with no counts, so the rail runs past it', async ($, on) => {
  native(on)
  expect(await drawn($, 'Write', { type: 'update', structuredPatch: [], originalFile: 'a', content: 'a' })).toBe('◼ Wrote (1 file)')
})

const fetched = { bytes: 577, code: 200, codeText: 'OK', result: 'x', durationMs: 5, url: 'https://example.com/' }
const searched = { query: 'example domain', results: [], durationSeconds: 5, searchCount: 1 }
const stopped = { message: 'Successfully stopped task: b1 (sleep 9)', task_id: 'b1', task_type: 'local_bash', command: 'sleep 9\necho hi' }
const agentDone = { status: 'completed', agentId: 'a1', content: [], totalToolUseCount: 3, totalDurationMs: 9, totalTokens: 9, prompt: 'p' }
for (const [name, tool, input, output, want] of [
  ['a fetch', 'WebFetch', { url: 'https://example.com/a?b' }, fetched, '◼ Fetched (1 page)'],
  ['a search', 'WebSearch', { query: 'example domain' }, searched, '◼ Searched (1 query)'],
  ['a stopped task', 'TaskStop', { task_id: 'b1' }, stopped, '◼ Stopped (1 task)'],
  ['a sent message', 'SendMessage', { to: 'nutmeg-owl', message: 'hi' }, { success: true, message: 'Resuming agent nutmeg-owl' }, '◼ Sent (1 message)'],
  ['a background agent', 'Agent', { description: 'Say hi', prompt: 'p' }, { status: 'async_launched', agentId: 'a1', description: 'Say hi', prompt: 'p', outputFile: '/o' }, '◇ working  agent (Say hi)'],
  ['a named agent', 'Agent', { description: 'Say hi', name: 'sleepy-lynx', prompt: 'p' }, { status: 'async_launched', agentId: 'a1', description: 'Say hi', prompt: 'p', outputFile: '/o' }, '◇ working  sleepy-lynx (Say hi)'],
  ['a finished agent', 'Agent', { description: 'Say hi', prompt: 'p' }, agentDone, '◆ done     agent (Say hi)'],
  ['a remote agent', 'Agent', { description: 'Say hi', prompt: 'p' }, { status: 'remote_launched', taskId: 't', sessionUrl: 'u', description: 'Say hi', prompt: 'p', outputFile: '/o' }, '◇ remote   agent (Say hi)'],
  ['a skill', 'Skill', { skill: 'caveman:caveman-help' }, { success: true, commandName: 'caveman:caveman-help' }, '✦ loaded   caveman-help (caveman)'],
  ['a forked skill', 'Skill', { skill: 's' }, { success: true, commandName: 's', status: 'forked', agentId: 'a', result: 'r' }, '✦ done     s'],
  ['a background skill', 'Skill', { skill: 's' }, { success: true, commandName: 's', status: 'forked', agentId: 'a', result: 'r', background: true }, '✦ working  s'],
] as const) {
  test(`${name} draws a one-line row, and its engine block nothing`, async ($, on) => {
    native(on)
    expect(await drawn($, tool, output, { input })).toBe(want)
    const ui = await $.ui.mount({ plugin: 'folio', surface: 'terminal', component: 'ToolResult', requestId: 'r1',
      props: { tool_use_id: 'r1', tool, output, isErrored: false }, viewport: VIEW })
    expect(await ui.find({ type: 'Text' })).toBeUndefined()
  })
}

const PRINTED = { columns: 80, rows: 20, isFullscreen: false }
for (const [name, tool, input, output, want] of [
  ['a fetch', 'WebFetch', { url: 'https://example.com/a?b' }, fetched, '● Fetched (example.com)  200 · 577 B'],
  ['a big fetch', 'WebFetch', { url: 'https://example.com' }, { ...fetched, bytes: 48_213 }, '● Fetched (example.com)  200 · 47 KB'],
  ['a fetch of a bad url', 'WebFetch', { url: 'nope' }, { ...fetched, code: 404 }, '● Fetched (nope)  404 · 577 B'],
  ['a search', 'WebSearch', { query: 'example domain' }, searched, '● Searched ("example domain")  1 search'],
  ['searches', 'WebSearch', { query: 'q' }, { ...searched, searchCount: 2 }, '● Searched ("q")  2 searches'],
  ['a search with no count', 'WebSearch', { query: 'q' }, { ...searched, searchCount: undefined }, '● Searched ("q")'],
] as const) {
  test(`off the fullscreen layout ${name} draws a one-line row`, async ($, on) => {
    native(on)
    expect(await textOf(await mountRow($, tool, output, { input }, '', 'r1', PRINTED))).toBe(want)
  })
}

for (const [name, tool, output, want] of [
  ['an edit', 'Edit', patch(' a', '-b', '-c', '+d'), '● Updated (a.txt)  +1 −2'],
  ['only removed lines', 'Edit', patch(' a', '-b'), '● Updated (a.txt)  −1'],
  ['an overwrite', 'Write', patch('-a', '+b'), '● Wrote (a.txt)  +1 −1'],
  ['a new file', 'Write', created('a\nb\nc\n'), '● Created (a.txt)  +3'],
  ['an empty new file', 'Write', created(''), '● Created (a.txt)  +0'],
] as const) {
  test(`off the fullscreen layout ${name} keeps its own row with counts`, async ($, on) => {
    native(on)
    expect(await textOf(await mountRow($, tool, output, {}, '/p/a.txt', 'e1', PRINTED), 'e1')).toBe(want)
  })
}

for (const [name, tool, input, output, extra] of [
  ['an expanded search', 'WebSearch', { query: 'q' }, searched, { isExpanded: true }],
  ['an interrupted agent', 'Agent', { description: 'd' }, 'Error: cut.', { isErrored: true, isInterrupted: true }],
  ['an agent of unknown shape', 'Agent', { description: 'd' }, { status: 'teammate_spawned' }, {}],
  ['a skill not found', 'Skill', { skill: 's' }, { success: false, commandName: 's' }, {}],
] as const) {
  test(`${name} stays native, engine block too`, async ($, on) => {
    native(on)
    const row = await mountRow($, tool, output, { input, ...extra })
    expect(await textOf(row)).toBe('native')
    await row.unmount()
    expect(await block($, tool, output, { input, ...extra })).toBe('native block')
  })
}

for (const [name, tool, input, want] of [
  ['a running fetch', 'WebFetch', { url: 'https://example.com/a' }, '● Fetching (example.com)'],
  ['a running search', 'WebSearch', { query: 'example domain' }, '● Searching ("example domain")'],
  ['a running agent', 'Agent', { description: 'Say hi' }, '◆ running  agent (Say hi)'],
  ['a running skill', 'Skill', { skill: 'caveman:caveman-help' }, '✦ loading  caveman-help (caveman)'],
  ['a running write', 'Write', { file_path: '/p/a.txt' }, '● Writing (a.txt)'],
  ['a running stop', 'TaskStop', { task_id: 'b1' }, '● Stopping (b1)'],
  ['a running send', 'SendMessage', { to: 'nutmeg-owl', message: 'hi' }, '● Sending (nutmeg-owl)'],
] as const) {
  test(`${name} draws its running row, and its engine block stays`, async ($, on) => {
    native(on)
    const row = await mountRow($, tool, undefined, { input, isRunning: true })
    expect(await textOf(row)).toBe(want)
    await row.unmount()
    expect(await block($, tool, undefined, { input, isRunning: true })).toBe('native block')
  })
}

test('a running row takes the theme colours, its dot dim', async ($, on) => {
  native(on)
  const ui = await mountRow($, 'WebFetch', undefined, { input: { url: 'https://example.com' }, isRunning: true })
  expect((await ui.find({ type: 'Text', text: /^●$/ }))?.props.color).toBe('inactive')
  expect((await ui.find({ type: 'Text', text: /^Fetching$/ }))?.props.bold).toBe(true)
  expect((await ui.find({ type: 'Text', text: /^ \($/ }))?.props.color).toBe('promptBorder')
})

// A background agent's finish row, after its Agent call drew as a1; `seen` counts the chain below folio.
function finished(on: any) {
  native(on)
  const seen = { calls: 0 }
  on('ui.render', { component: 'UserMessage' }, () => { seen.calls++; return { type: 'Text' as const, children: ['native'] } })
  return seen
}
const launched = { status: 'async_launched', agentId: 'x1', description: 'Slow task', prompt: 'p', outputFile: '/o' }
const notice = async ($: any, task: object, extra: object = {}) => {
  await mountRow($, 'Agent', launched, { input: { description: 'Slow task', prompt: 'p' } }, '/p/a.txt', 'a1')
  return $.ui.mount({ plugin: 'folio', surface: 'terminal', component: 'UserMessage', requestId: 'n1',
    props: { text: 'n', origin: { kind: 'task-notification' }, isExpanded: false, task: { toolUseId: 'a1', ...task }, ...extra }, viewport: VIEW })
}

for (const [status, durationMs, want, dot] of [
  ['completed', 12_000, '◆ done     agent (Slow task) in 12s', 'success'],
  ['failed', 122_000, '◆ failed   agent (Slow task) in 2m 2s', 'error'],
  ['killed', 12_000, '◆ stopped  agent (Slow task) in 12s', 'inactive'],
  ['completed', 3_723_000, '◆ done     agent (Slow task) in 1h 2m 3s', 'success'],
  ['completed', undefined, '◆ done     agent (Slow task)', 'success'],
  ['completed', 0, '◆ done     agent (Slow task) in 0s', 'success'],
] as const) {
  test(`a ${status} background agent's notification reads ${want}`, async ($, on) => {
    const seen = finished(on)
    const ui = await notice($, { status, durationMs })
    expect(await textOf(ui)).toBe(want)
    expect((await ui.find({ type: 'Text', text: /^◆$/ }))?.props.color).toBe(dot)
    if (durationMs !== undefined) expect((await ui.find({ type: 'Text', text: /^in$/ }))?.props.color).toBe('#808080')
    expect(seen.calls).toBeGreaterThan(0)
  })
}

for (const [name, task, extra] of [
  ['an unknown status', { status: 'paused', durationMs: 12_000 }, {}],
  ['an unknown call', { status: 'completed', toolUseId: 'b9' }, {}],
  ['no call id', { status: 'completed', toolUseId: undefined }, {}],
  ['an unknown agent id', { status: 'completed', toolUseId: undefined, id: 'g9' }, {}],
  ['an expanded row', { status: 'completed' }, { isExpanded: true }],
  ['another origin', { status: 'completed' }, { origin: { kind: 'user' } }],
  ['no task', { status: 'completed' }, { task: undefined }],
] as const) {
  test(`a notification with ${name} stays native`, async ($, on) => {
    finished(on)
    expect(await textOf(await notice($, task, extra))).toBe('native')
  })
}

test("a press on an agent's launch or finish row shows its transcript, and a refusal toasts", async ($, on) => {
  finished(on)
  const viewed: unknown[] = []
  const toasts: string[] = []
  on('ui.view', (_: any, e: any) => { viewed.push(e.agentId); return viewed.length > 2 ? { value: { deny: 'no agent' } } : { value: {} } })
  on('ui.toast', (_: any, e: any) => { toasts.push(e.text); return { value: {} } })
  const row = await mountRow($, 'Agent', launched, { input: { description: 'Slow task', prompt: 'p' } }, '/p/a.txt', 'a1')
  const ui = await $.ui.mount({ plugin: 'folio', surface: 'terminal', component: 'UserMessage', requestId: 'n1',
    props: { text: 'n', origin: { kind: 'task-notification' }, isExpanded: false, task: { toolUseId: 'a1', status: 'completed' } }, viewport: VIEW })
  // Its words take margin's accent under the pointer, as a PLAN press row's do.
  const texts = (node: any): any[] => (node?.type === 'Text' ? [node, ...(node.children ?? []).flatMap(texts)] : (node?.children ?? []).flatMap(texts))
  const own = (t: any) => (t.children ?? []).filter((c: unknown) => typeof c === 'string').join('')
  const button = texts(await ui.find({ key: 'agent:n1' }))
  // The pad too, so the inverted tail takes the accent, not the plain foreground.
  expect(button.filter(own).every(t => t.hover?.color === 'claude')).toBe(true)
  // Padded to the rail's 78 columns, so the whole row lights.
  expect(button.map(own).join('')).toBe('◆ done     agent (Slow task)'.padEnd(78))
  await row.press({ key: 'agent:a1' })
  await ui.press({ key: 'agent:n1' })
  await ui.press({ key: 'agent:n1' })
  expect(viewed).toEqual(['x1', 'x1', 'x1'])
  expect(toasts).toEqual(['folio: no agent'])
})

test('a row with no agent here to show takes no press: printed, remote, or a forked skill', async ($, on) => {
  finished(on)
  const remote = { status: 'remote_launched', taskId: 't', sessionUrl: 'u', description: 'd', prompt: 'p', outputFile: '/o' }
  const skill = { success: true, commandName: 's', status: 'forked', agentId: 'k', result: 'r' }
  const rows = [
    await mountRow($, 'Agent', launched, { input: { description: 'd', prompt: 'p' } }, '/p/a.txt', 'p1', { columns: 80, rows: 20, isFullscreen: false }),
    await mountRow($, 'Agent', remote, { input: { description: 'd', prompt: 'p' } }, '/p/a.txt', 'p2'),
    await mountRow($, 'Skill', skill, { input: { skill: 's' } }, '/p/a.txt', 'p3'),
  ]
  for (const [i, ui] of rows.entries()) expect(await ui.find({ key: `agent:p${i + 1}` })).toBeUndefined()
  const fin = await notice($, { status: 'completed', type: 'remote_agent', id: 't' })
  expect(await textOf(fin)).toBe('◆ done     agent (Slow task)')
  expect(await fin.find({ key: 'agent:n1' })).toBeUndefined()
})

test("an agent's later notification, sent with its agent id only, still draws its finish row on the rail", async ($, on) => {
  finished(on)
  on('ui.render', { component: 'AssistantMessage' }, (_$, e) => ({ type: 'Text' as const, children: [e.props.text] }))
  on('agent.spawn', () => ({ model: 'claude-haiku-5-5', agentId: 'g1' }) as any)
  await $.agent.spawn({ prompt: 'p', description: 'Slow task', tool_use_id: 'a1' } as any)
  await said($, 'm1')
  const ui = await notice($, { status: 'completed', toolUseId: undefined, id: 'g1', durationMs: 12_000 })
  expect(await rail(ui, /^◆ done     agent \(Slow task\) in 12s$/)).toBe(1)
  expect(await rail(ui, /^╰─$/)).toBe(1)
})

test("after a reload, an agent's later notification finds its launch row through the row's agent id", async ($, on) => {
  finished(on)
  const ui = await notice($, { status: 'completed', toolUseId: undefined, id: 'x1', durationMs: 12_000 })
  expect(await rail(ui, /^◆ done     agent \(Slow task\) in 12s$/)).toBe(1)
})

// A background shell's finish row, after its Bash call ran as s1; a grouped call draws no ToolUse row.
const shellNotice = async ($: any, on: any, input: object, task: object, rid = 'n1', id = 's1') => {
  // A test that already called $ has registered its own tool.call mock: it passes no `on`.
  on?.('tool.call', () => ({ result: { stdout: '', stderr: '' } }) as any)
  await $.tool.call({ tool: 'Bash', tool_use_id: id, ...input } as any)
  return $.ui.mount({ plugin: 'folio', surface: 'terminal', component: 'UserMessage', requestId: rid,
    props: { text: 'n', origin: { kind: 'task-notification' }, isExpanded: false, task: { toolUseId: id, ...task } }, viewport: VIEW })
}

test("a background shell's notification reads its command's first line", async ($, on) => {
  finished(on)
  const ui = await shellNotice($, on, { command: "cd /p; python3 - <<'EOF'\nprint(1)\nEOF", run_in_background: true }, { status: 'completed', durationMs: 12_000 })
  expect(await textOf(ui, 'n1')).toBe('◼ Ran (1 command)  done · 12s')
})

test("a click on a background shell's finish row opens it to its command's first line", async ($, on) => {
  finished(on)
  const ui = await shellNotice($, on, { command: "cd /p; python3 - <<'EOF'\nprint(1)\nEOF", run_in_background: true }, { status: 'completed', durationMs: 12_000 })
  await click(ui, 'fold:n1')
  expect(await textOf(ui, 'n1')).toBe('◻ Ran (1 command)  done · 12s')
  expect((await ui.find({ type: 'Text', text: /└/ }))?.text).toBe("  └ cd /p; python3 - <<'EOF'")
})

const finishRow = ($: any, id: string, task: object, viewport: object = VIEW, rid = 'n1') => $.ui.mount({ plugin: 'folio', surface: 'terminal', component: 'UserMessage', requestId: rid,
  props: { text: 'n', origin: { kind: 'task-notification' }, isExpanded: false, task: { toolUseId: id, ...task } }, viewport })

test("off the fullscreen layout a background shell's finish row keeps its command, as a printed row cannot open", async ($, on) => {
  finished(on)
  on('tool.call', () => ({ result: { stdout: '', stderr: '' } }) as any)
  await $.tool.call({ tool: 'Bash', tool_use_id: 's1', command: 'npm test', run_in_background: true } as any)
  const ui = await finishRow($, 's1', { status: 'completed', durationMs: 12_000 }, { columns: 80, rows: 20, isFullscreen: false })
  expect((await ui.find({ type: 'Text', text: /Bash/ }))?.text).toBe('◼ Bash (npm test)  done · 12s')
})

test("a background shell that wrote a file opens its finish row to its command, not the launch's files", async ($, on) => {
  finished(on)
  bashFs(on, {}, files => { files['/p/out.txt'] = 'x\n' })
  await $.tool.call({ tool: 'Bash', tool_use_id: 's1', command: 'npm run dev > out.txt', run_in_background: true } as any)
  const ui = await finishRow($, 's1', { status: 'completed' })
  expect(await textOf(ui, 'n1')).toBe('◼ Ran (1 command)  done')
  await click(ui, 'fold:n1')
  expect(await treeOf(ui)).toEqual(['  └ npm run dev > out.txt'])
})

test("a shell moved to the background after its timeout reads its command's first line", async ($, on) => {
  finished(on)
  expect(await textOf(await shellNotice($, on, { command: 'sleep 200\necho hi' }, { status: 'completed' }), 'n1')).toBe('◼ Ran (1 command)  done')
})

test('a background shell keeps its line through many later calls', async ($, on) => {
  finished(on)
  on('tool.call', () => ({ result: { stdout: '', stderr: '' } }) as any)
  await $.tool.call({ tool: 'Bash', tool_use_id: 'old', command: 'npm run dev', run_in_background: true } as any)
  for (let i = 0; i < 600; i++) await $.tool.call({ tool: 'Bash', tool_use_id: `c${i}`, command: 'ls' } as any)
  const ui = await $.ui.mount({ plugin: 'folio', surface: 'terminal', component: 'UserMessage', requestId: 'n1',
    props: { text: 'n', origin: { kind: 'task-notification' }, isExpanded: false, task: { toolUseId: 'old', status: 'completed' } }, viewport: VIEW })
  expect(await textOf(ui, 'n1')).toBe('◼ Ran (1 command)  done')
})

for (const [word, status, command, ms, time, colour] of [['done', 'completed', 'npm test', 12_000, '12s', 'success'], ['failed', 'failed', 'bun run lint', 6000, '6s', 'error'], ['stopped', 'killed', 'tail -f trace.log', 182_000, '3m 2s', 'inactive']] as const) {
  test(`a ${word} shell finish row sits on the rail with its state and time in the state colour`, async ($, on) => {
    finished(on)
    on('ui.render', { component: 'AssistantMessage' }, (_$, e) => ({ type: 'Text' as const, children: [e.props.text] }))
    on('tool.call', () => ({ result: { stdout: '', stderr: '' } }) as any)
    await said($, 'm1')
    await $.tool.call({ tool: 'Bash', tool_use_id: 's1', command, run_in_background: true } as any)
    const ui = await $.ui.mount({ plugin: 'folio', surface: 'terminal', component: 'UserMessage', requestId: 'n1',
      props: { text: 'n', origin: { kind: 'task-notification' }, isExpanded: false, task: { toolUseId: 's1', status, durationMs: ms } }, viewport: VIEW })
    expect(await textOf(ui, 'n1')).toBe(`◼ Ran (1 command)  ${word} · ${time}`)
    expect(await rail(ui, /^│ $/)).toBe(1)
    const colours = (await ui.findAll({ type: 'Text', in: 'fold:n1' })).map((x: any) => x.props.color)
    expect(colours.filter((c: string) => c === colour).length).toBe(2)
  })
}

const liveBash = async ($: any, id: string, command: string) => {
  await $.tool.call({ tool: 'Bash', tool_use_id: id, command } as any)
  return mountRow($, 'Bash', undefined, { isRunning: true, input: { command } }, '/p/a.txt', id)
}
const endBash = (ui: any, id: string, command: string) =>
  ui.redraw({ tool_use_id: id, tool: 'Bash', input: { command }, output: { stdout: '' }, isRunning: false, isErrored: false, isInterrupted: false })
const DONE = { status: 'completed', durationMs: 12_000 }
const npmTest = { command: 'npm test', run_in_background: true }

test('a finish row joins the run of live calls around it', async ($, on) => {
  finished(on)
  on('tool.call', () => ({ result: { stdout: '', stderr: '' } }) as any)
  await said($, 'm0')
  const a = await liveBash($, 'b1', 'make build')
  const fin = await shellNotice($, undefined, npmTest, DONE)
  const b = await liveBash($, 'b2', 'ls docs')
  await endBash(a, 'b1', 'make build')
  await endBash(b, 'b2', 'ls docs')
  expect(await textOf(a, 'b1')).toBe('◼ Ran (2 commands) · Finished (1)')
  expect(await textOf(fin, 'n1')).toBeUndefined()
})

test('a finish row after reply text starts a run that the next live call joins', async ($, on) => {
  finished(on)
  on('ui.render', { component: 'AssistantMessage' }, (_$, e) => ({ type: 'Text' as const, children: [e.props.text] }))
  on('tool.call', () => ({ result: { stdout: '', stderr: '' } }) as any)
  await said($, 'm0')
  await said($, 'm1')
  const fin = await shellNotice($, undefined, npmTest, DONE)
  const b = await liveBash($, 'b2', 'ls docs')
  await endBash(b, 'b2', 'ls docs')
  expect(await textOf(fin, 'n1')).toBe('◼ Finished (1) · Ran (1 command)')
})

test('a finish row whose launch folio did not see live draws as today and ends the run', async ($, on) => {
  finished(on)
  on('tool.call', () => ({ result: { stdout: '', stderr: '' } }) as any)
  await said($, 'm0')
  const a = await liveBash($, 'b1', 'make build')
  await finishRow($, 'gone', DONE)
  const b = await liveBash($, 'b2', 'ls docs')
  await endBash(a, 'b1', 'make build')
  await endBash(b, 'b2', 'ls docs')
  expect(await textOf(a, 'b1')).toBe('◼ Ran (1 command)')
  expect(await textOf(b, 'b2')).toBe('◼ Ran (1 command)')
})

test('a group and a finish row mounted in one tick fold into the group, which owns the run', async ($, on) => {
  finished(on)
  blinks(on)
  on('tool.call', () => ({ result: { stdout: '', stderr: '' } }) as any)
  await said($, 'm0')
  await said($, 'm1')
  await $.tool.call({ tool: 'Bash', tool_use_id: 's1', ...npmTest } as any)
  await $.tool.call({ tool: 'Read', tool_use_id: 'r1', file_path: '/p/a.txt' } as any)
  const grp = mountGroup($, 'g1', [call('r1', 'Read', { file_path: '/p/a.txt' }, { isRunning: true, output: undefined })])
  const fin = finishRow($, 's1', DONE)
  const [row, owner] = await Promise.all([grp, fin])
  await row.redraw({ calls: [call('r1', 'Read', { file_path: '/p/a.txt' })], isActive: false, isExpanded: false })
  expect(await textOf(row, 'g1')).toBe('◼ Read (1 file) · Finished (1)')
  expect(await textOf(owner, 'n1')).toBeUndefined()
  expect(await owner.find({ type: 'Box' })).toBeDefined()
})

test('two finish rows in one run both count', async ($, on) => {
  finished(on)
  on('tool.call', () => ({ result: { stdout: '', stderr: '' } }) as any)
  await said($, 'm0')
  const a = await liveBash($, 'b1', 'make build')
  await shellNotice($, undefined, npmTest, DONE)
  await shellNotice($, undefined, { command: 'npm run lint', run_in_background: true }, DONE, 'n2', 's2')
  await endBash(a, 'b1', 'make build')
  expect(await textOf(a, 'b1')).toBe('◼ Ran (1 command) · Finished (2)')
})

const failBash = (ui: any, id: string, command: string) =>
  ui.redraw({ tool_use_id: id, tool: 'Bash', input: { command }, output: { stdout: '', stderr: 'x' }, isRunning: false, isErrored: true, isInterrupted: false })
const KILLED = { status: 'killed' }

test('a killed finish row counts as stopped in the header', async ($, on) => {
  finished(on)
  on('tool.call', () => ({ result: { stdout: '', stderr: '' } }) as any)
  await said($, 'm0')
  const a = await liveBash($, 'b1', 'make build')
  await shellNotice($, undefined, npmTest, KILLED)
  await endBash(a, 'b1', 'make build')
  expect(await textOf(a, 'b1')).toBe('◼ Ran (1 command) · Finished (1) · 1 stopped')
  expect((await a.find({ type: 'Text', text: /^◼$/, in: 'fold:b1' }))?.props.color).toBe('inactive')
})

test('a failed finish row counts with the failed calls', async ($, on) => {
  finished(on)
  on('tool.call', () => ({ result: { stdout: '', stderr: '' } }) as any)
  await said($, 'm0')
  const a = await liveBash($, 'b1', 'make build')
  await shellNotice($, undefined, npmTest, { status: 'failed' })
  await failBash(a, 'b1', 'make build')
  expect(await textOf(a, 'b1')).toBe('◼ Ran (1 command) · Finished (1) · 2 failed')
})

test('the open tree lists a finish row at its place in draw order', async ($, on) => {
  finished(on)
  on('tool.call', () => ({ result: { stdout: '', stderr: '' } }) as any)
  await said($, 'm0')
  const a = await liveBash($, 'b1', 'git status')
  await shellNotice($, undefined, { command: 'make build', run_in_background: true }, { status: 'failed', durationMs: 12_000 })
  const b = await liveBash($, 'b2', 'ls docs')
  await endBash(a, 'b1', 'git status')
  await endBash(b, 'b2', 'ls docs')
  await click(a, 'fold:b1')
  expect(await treeOf(a)).toEqual(['  ├ git status', '  ├ make build  failed · 12s', '  └ ls docs'])
})

test('a killed finish row with no duration shows its state alone in the tree', async ($, on) => {
  finished(on)
  on('tool.call', () => ({ result: { stdout: '', stderr: '' } }) as any)
  await said($, 'm0')
  const a = await liveBash($, 'b1', 'npm test')
  await shellNotice($, undefined, { command: 'tail -f trace.log', run_in_background: true }, KILLED)
  await endBash(a, 'b1', 'npm test')
  await click(a, 'fold:b1')
  expect((await treeOf(a)).at(-1)).toBe('  └ tail -f trace.log  stopped')
})

test('a long multi-line command in a finish row is clipped to its first line', async ($, on) => {
  finished(on)
  on('tool.call', () => ({ result: { stdout: '', stderr: '' } }) as any)
  await said($, 'm0')
  const a = await liveBash($, 'b1', 'git status')
  await shellNotice($, undefined, { command: `echo ${'x'.repeat(200)}\nsecond line`, run_in_background: true }, DONE)
  await endBash(a, 'b1', 'git status')
  await click(a, 'fold:b1')
  const row = (await treeOf(a)).at(-1)!
  expect(row).toMatch(/^  [├└] .*…  done · 12s$/)
  expect(row).not.toContain('second line')
})

test('an old run placed first does not take a finish row, which starts its own run', async ($, on) => {
  finished(on)
  on('tool.call', () => ({ result: { stdout: '', stderr: '' } }) as any)
  await said($, 'm0')
  const old = await mountRow($, 'Bash', { stdout: '' }, { input: { command: 'npm run dev' } }, '/p/a.txt', 'b1')
  const fin = await shellNotice($, undefined, npmTest, DONE)
  const b = await liveBash($, 'b2', 'ls docs')
  await endBash(b, 'b2', 'ls docs')
  expect(await textOf(old, 'b1')).toBe('◼ Ran (1 command)')
  expect(await textOf(fin, 'n1')).toBe('◼ Finished (1) · Ran (1 command)')
})

for (const [tool, noun] of [['Bash', 'Ran (1 command)'], ['Read', 'Read (1 file)']] as const) {
  test(`a ${tool} call started by the engine and drawn with its output still counts as seen live`, async ($, on) => {
    finished(on)
    on('tool.call', () => ({ result: { stdout: '', stderr: '' } }) as any)
    await said($, 'm0')
    await $.tool.call({ tool, tool_use_id: 'b1', command: 'ls', file_path: '/p/a.txt' } as any)
    const row = await mountRow($, tool, 'x', { input: { command: 'ls', file_path: '/p/a.txt' } }, '/p/a.txt', 'b1')
    await shellNotice($, undefined, npmTest, DONE)
    expect(await textOf(row, 'b1')).toBe(`◼ ${noun} · Finished (1)`)
  })
}

test('hideEditDiff false keeps the native shell finish row', async ($, on) => {
  finished(on)
  configured(on, { '/cfg/claudzilla.json': off })
  on('tool.call', () => ({ result: { stdout: '', stderr: '' } }) as any)
  await $.session.start(start)
  await $.tool.call({ tool: 'Bash', tool_use_id: 's1', command: 'npm test', run_in_background: true } as any)
  const ui = await $.ui.mount({ plugin: 'folio', surface: 'terminal', component: 'UserMessage', requestId: 'n1',
    props: { text: 'n', origin: { kind: 'task-notification' }, isExpanded: false, task: { toolUseId: 's1', status: 'completed', durationMs: 12_000 } }, viewport: VIEW })
  expect(await textOf(ui)).toBe('native')
})

test('hideEditDiff false keeps the native notification row', async ($, on) => {
  finished(on)
  configured(on, { '/cfg/claudzilla.json': off })
  await $.session.start(start)
  expect(await textOf(await notice($, { status: 'completed', durationMs: 12_000 }))).toBe('native')
})

// Counts the redraws the one blink timer asks for.
const blinks = (on: any) => {
  const w = { periods: 0, clock: mock.clock(on, { now: 0 }) }
  on('ui.invalidate', (_$: any, e: any, next: any) => (w.periods++, next(e)))
  return w
}

test("a running row's dot blinks with the clock", async ($, on) => {
  native(on)
  const { clock } = blinks(on)
  const ui = await mountRow($, 'WebSearch', undefined, { input: { query: 'q' }, isRunning: true })
  expect(await textOf(ui)).toBe('● Searching ("q")')
  await clock.advance(500)
  await ui.redraw()
  expect(await textOf(ui)).toBe('  Searching ("q")')
  await clock.advance(500)
  await ui.redraw()
  expect(await textOf(ui)).toBe('● Searching ("q")')
})

test('the blink timer stops once no running row is drawn, and never starts idle', async ($, on) => {
  native(on)
  const w = blinks(on)
  const ui = await mountRow($, 'WebSearch', searched, { input: { query: 'q' } })
  await w.clock.advance(2000)
  expect(w.periods).toBe(0)
  await ui.redraw({ tool_use_id: 'r1', tool: 'WebSearch', input: { query: 'q' }, output: undefined, isRunning: true, isErrored: false, isInterrupted: false })
  await w.clock.advance(500)
  expect(w.periods).toBeGreaterThan(0)
  await ui.redraw({ tool_use_id: 'r1', tool: 'WebSearch', input: { query: 'q' }, output: searched, isRunning: false, isErrored: false, isInterrupted: false })
  await w.clock.advance(1500)
  const stopped = w.periods
  await w.clock.advance(5000)
  expect(w.periods).toBe(stopped)
})

for (const [tool, output, input] of [
  ['Edit', patch('-a', '+b'), undefined],
  ['Write', created('a\n'), undefined],
  ['WebFetch', fetched, { url: 'https://example.com' }],
  ['WebSearch', searched, { query: 'q' }],
  ['Agent', agentDone, { description: 'd' }],
  ['Skill', { success: true, commandName: 's' }, { skill: 's' }],
] as const) {
  test(`an interrupted ${tool} with output, not errored, stays native`, async ($, on) => {
    native(on)
    expect(await drawn($, tool, output, { isInterrupted: true, ...(input && { input }) })).toBe('native')
  })
}

test('a fetch between edits joins their run', async ($, on) => {
  native(on)
  const first = await mountRow($, 'Edit', patch('+b'), {}, '/p/a.txt', 'e1')
  const web = await mountRow($, 'WebFetch', fetched, { input: { url: 'https://example.com' } }, '/p/a.txt', 'w1')
  const second = await mountRow($, 'Edit', patch('+c'), {}, '/p/b.txt', 'e2')
  expect(await textOf(first, 'e1')).toBe('◼ Edited (2 files) · Fetched (1 page)  +2')
  expect(await textOf(web, 'w1')).toBeUndefined()
  expect(await textOf(second, 'e2')).toBeUndefined()
})

test('hideEditDiff false keeps the native fetch row', async ($, on) => {
  native(on)
  configured(on, { '/cfg/claudzilla.json': off })
  await $.session.start(start)
  expect(await drawn($, 'WebFetch', fetched, { input: { url: 'https://example.com' } })).toBe('native')
})

// One map of config files, as a session finds them: machine, then the repo's shared and local.
function configured(on: any, files: Record<string, string>) {
  on('session.start', (_: unknown, e: any) => ({ cwd: e.cwd }))
  on('env.get', (_: unknown, e: any) => ({ value: e.name === 'CLAUDE_CONFIG_DIR' ? '/cfg' : undefined }))
  on('fs.read', (_: unknown, e: any) => (files[e.path] ? { value: files[e.path] } : { deny: 'ENOENT' }))
  on('process.run', () => ({ value: { exitCode: 0, stdout: '/repo\n', stderr: '' } }))
}
const start = { cwd: '/repo', surface: 'terminal' as const, isInteractive: true }
const off = JSON.stringify({ folio: { hideEditDiff: false } })
const on_ = JSON.stringify({ folio: { hideEditDiff: true } })

test('hideEditDiff false in the machine file keeps the native diff', async ($, on) => {
  native(on)
  configured(on, { '/cfg/claudzilla.json': off })
  await $.session.start(start)
  expect(await drawn($, 'Edit', patch('-a', '+b'))).toBe('native')
})

test("a repo's local file wins over the shared and machine files", async ($, on) => {
  native(on)
  configured(on, { '/cfg/claudzilla.json': on_, '/repo/.claude/claudzilla.json': on_, '/repo/.claude/claudzilla.local.json': off })
  await $.session.start(start)
  expect(await drawn($, 'Edit', patch('-a', '+b'))).toBe('native')
})

test('a repo claudzilla.local.json still counts while claudzilla.local.json is missing', async ($, on) => {
  native(on)
  configured(on, { '/repo/.claude/claudzilla.local.json': off })
  await $.session.start(start)
  expect(await drawn($, 'Edit', patch('-a', '+b'))).toBe('native')
})

test('hideEditDiff false keeps the native error row', async ($, on) => {
  native(on)
  configured(on, { '/cfg/claudzilla.json': off })
  await $.session.start(start)
  expect(await drawn($, 'Edit', 'Error: it failed.', { isErrored: true })).toBe('native')
})

test('a bad config file or value leaves the default', async ($, on) => {
  native(on)
  configured(on, { '/cfg/claudzilla.json': '{ nope', '/repo/.claude/claudzilla.json': JSON.stringify({ folio: { hideEditDiff: 'no' } }) })
  await $.session.start(start)
  expect(await drawn($, 'Edit', patch('-a', '+b'))).toBe('◼ Edited (1 file)  +1 −1')
})

const lit = async ($: any) => {
  const ui = await mountRow($, 'Edit', patch('+b'), {}, '/p/a.txt', 'e1')
  await ui.resize({ columns: 60, rows: 1, in: 'fold:e1' })
  await ui.pointer({ type: 'enter', x: 0, y: 0, in: 'fold:e1' })
  return (await ui.find({ type: 'Box', in: 'fold:e1' }))?.props.backgroundColor
}

test('a palette lit colours the fold row under the pointer', async ($, on) => {
  native(on)
  configured(on, { '/cfg/claudzilla.json': JSON.stringify({ palette: { shared: { lit: '#112233' } } }) })
  await $.session.start(start)
  expect(await lit($)).toBe('#112233')
})

test('a palette faint colours an agent row as and effort', async ($, on) => {
  native(on)
  configured(on, { '/cfg/claudzilla.json': JSON.stringify({ palette: { shared: { faint: '#112233' } } }) })
  await spawnAgent($, on, 'claude-opus-5-5', 'high')
  await $.session.start(start)
  const ui = await mountRow($, 'Agent', undefined, { input: { description: 'Fix login bug' }, isRunning: true }, '/p/a.txt', 'a1')
  for (const part of [/^as$/, /^high$/]) expect((await ui.find({ type: 'Text', text: part }))?.props.color).toBe('#112233')
})

test('a palette in a repo file is not read', async ($, on) => {
  native(on)
  configured(on, { '/repo/.claude/claudzilla.json': JSON.stringify({ palette: { shared: { lit: '#112233' } } }) })
  await $.session.start(start)
  expect(await lit($)).toBe('#0f1c28')
})

test('a bad palette value keeps the default, silently', async ($, on) => {
  const toasts: string[] = []
  native(on)
  configured(on, { '/cfg/claudzilla.json': JSON.stringify({ palette: { shared: { lit: 'red' } } }) })
  on('ui.toast', (_: any, e: any) => { toasts.push(e.text); return { value: undefined } })
  await $.session.start(start)
  expect(await lit($)).toBe('#0f1c28')
  expect(toasts).toEqual([])
})

for (const [command, want] of [
  ["sed -i 's/a/b/' a.txt", ['a.txt']],
  ["sed -i.bak -e 's/a/b/' -e 's/c/d/' a.txt b.txt", ['a.txt', 'b.txt']],
  ["sed -Ei 's/a/b/' a.txt", ['a.txt']],
  ['echo x > a.txt', ['a.txt']],
  ['echo x >> a.txt && echo y >b.txt', ['a.txt', 'b.txt']],
  ['printf x > "my file.txt"', ['my file.txt']],
  ['echo x | tee -a a.txt b.txt', ['a.txt', 'b.txt']],
  ["cat > a.txt <<'EOF'\nline > not.txt\nEOF", ['a.txt']],
  ['cat <<EOF > a.txt\nx\nEOF\necho done', ['a.txt']],
  ["cd sub && sed -i 's/a/b/' ./a.txt", ['sub/a.txt']],
  ['cd /abs && echo x > a.txt', ['/abs/a.txt']],
  ["cd sub; sed -i 's/a/b/' a.txt", ['sub/a.txt']],
  ['ls 2>/dev/null; echo x >&2; echo y > /dev/null', []],
  ["sed 's/a/b/' a.txt", []],
  ['grep -n x a.txt | head', []],
  ['echo "a > b"', []],
  ["echo 'x >> y' | cat", []],
] as const) {
  test(`writeTargets finds ${JSON.stringify(want)} in ${JSON.stringify(command)}`, () => {
    expect(writeTargets(command)).toEqual([...want])
  })
}

test('writeTargets expands a leading cd to ~ with the home folder', () => {
  expect(writeTargets('cd ~/w; echo x >> a.txt', '/home/u')).toEqual(['/home/u/w/a.txt'])
  expect(writeTargets('cd ~ && echo x > a.txt', '/home/u')).toEqual(['/home/u/a.txt'])
})

// Files under /p as the engine's fs sees them; a Bash call beneath the mod applies `run` to them.
function bashFs(on: any, files: Record<string, string>, run: (files: Record<string, string>) => void = () => {}, isError = false) {
  const seen = { reads: 0 }
  on('ui.render', { component: 'ToolGroup' }, (_$: any, e: any) => ({ type: 'Text' as const, children: [`expanded:${e.props.isExpanded}`] }))
  on('fs.read', (_: any, e: any) => (seen.reads++, e.path in files ? { value: files[e.path] } : { deny: 'ENOENT' }))
  on('tool.call', () => (run(files), { result: { stdout: '', stderr: '' }, ...(isError ? { isError: true } : {}) }) as any)
  return seen
}
const bash = ($: any, command: string, id = 'b1') => $.tool.call({ tool: 'Bash', command, tool_use_id: id } as any)
const call = (id: string, tool: string, input: object, extra: object = {}) =>
  ({ tool_use_id: id, tool, input, isRunning: false, isErrored: false, isInterrupted: false, output: { stdout: '' }, ...extra })
let groups = 0
const group = ($: any, calls: object[], extra: object = {}, viewport: object = VIEW) =>
  $.ui.mount({ plugin: 'folio', surface: 'terminal', component: 'ToolGroup', requestId: `g${++groups}`,
    props: { calls, isActive: false, isExpanded: false, ...extra }, viewport })
// The fold's header where folio draws one, else the engine's line.
const groupOf = async ($: any, calls: object[], extra: object = {}, viewport: object = VIEW) =>
  textOf(await group($, calls, extra, viewport), `fold:g${groups}`)
const useRow = async ($: any, c: any, extra: object = {}) =>
  (await $.ui.mount({ plugin: 'folio', surface: 'terminal', component: 'ToolUse', requestId: c.tool_use_id, props: { ...c, ...extra }, viewport: VIEW }))
const rowsOf = async (ui: any) => (await ui.findAll({ type: 'Text', text: /^● / })).map((t: any) => t.text)

for (const [name, command, before, after, want] of [
  ['an edit', "sed -i 's/a/b/' a.txt", { '/p/a.txt': 'a\nc\n' }, { '/p/a.txt': 'b\nc\n' }, ['◼ Ran (1 command) · Edited (1 file)  +1 −1']],
  ['a new file', 'printf "x\\ny\\n" > new.txt', {}, { '/p/new.txt': 'x\ny\n' }, ['◼ Ran (1 command) · Edited (1 file)  +2']],
  ['two files', 'echo x | tee a.txt sub/b.txt', { '/p/a.txt': 'a\n' }, { '/p/a.txt': 'a\nx\n', '/p/sub/b.txt': 'x\n' }, ['◼ Ran (1 command) · Edited (2 files)  +2']],
  ['a cd first', 'cd sub && echo x >> b.txt', { '/p/sub/b.txt': 'a\nb\n' }, { '/p/sub/b.txt': 'x\n' }, ['◼ Ran (1 command) · Edited (1 file)  +1 −2']],
  // The same name under the session root stays untouched: the write lands in the cd target.
  ['a cd to ~ then ;', 'cd ~/w; echo x >> b.txt', { '/home/u/w/b.txt': 'a\n', '/p/b.txt': 'a\n' }, { '/home/u/w/b.txt': 'a\nx\n' }, ['◼ Ran (1 command) · Edited (1 file)  +1']],
] as const) {
  test(`a Bash call that writes ${name} folds into a Ran header that counts its files`, async ($, on) => {
    native(on)
    on('env.get', (_: any, e: any) => ({ value: e.name === 'HOME' ? '/home/u' : undefined }))
    bashFs(on, { ...before }, files => Object.assign(files, after))
    await bash($, command)
    expect([await textOf(await useRow($, call('b1', 'Bash', { command })), 'fold:b1')]).toEqual([...want])
  })
}

// A standalone Bash call that wrote two files, folded.
async function twoWrites($: any, on: any, viewport: object = VIEW) {
  native(on)
  bashFs(on, { '/p/a.txt': 'a\n' }, files => Object.assign(files, { '/p/a.txt': 'a\nx\n', '/p/sub/b.txt': 'x\n' }))
  await bash($, 'echo x | tee a.txt sub/b.txt')
  return $.ui.mount({ plugin: 'folio', surface: 'terminal', component: 'ToolUse', requestId: 'b1', props: call('b1', 'Bash', { command: 'echo x | tee a.txt sub/b.txt' }), viewport })
}

test('a Ran header draws its counts apart from the cut, so a narrow row never cuts them', async ($, on) => {
  const ui = await twoWrites($, on)
  await ui.resize({ columns: 20, rows: 1, in: 'fold:b1' })
  const texts = await ui.findAll({ type: 'Text', in: 'fold:b1' })
  expect(texts.find((t: any) => t.props?.wrap === 'truncate-end')?.text).toBe('◼ Ran (1 command) · Edited (2 files)')
  expect(texts.find((t: any) => t.props?.wrap === 'truncate')?.text).toBe('  +2')
})

test('a standalone Bash write of one file too big for a diff opens a plain file row', async ($, on) => {
  native(on)
  bashFs(on, { '/p/a.txt': lines(2100) }, files => (files['/p/a.txt'] = lines(2100, 4)))
  await bash($, "sed -i 's/l5/X/' a.txt")
  const ui = await useRow($, call('b1', 'Bash', { command: "sed -i 's/l5/X/' a.txt" }))
  await click(ui, 'fold:b1')
  expect(await treeOf(ui)).toEqual(['  └ Updated (a.txt)  +1 −1'])
})

test('off the fullscreen layout a standalone Bash write keeps a plain row per file', async ($, on) => {
  const ui = await twoWrites($, on, { columns: 80, rows: 20 })
  expect(await rowsOf(ui)).toEqual(['● Updated (a.txt)  +1', '● Created (sub/b.txt)  +1'])
})

// A group holding a recorded Bash write, as folio's fold draws it: the header's text, and the tree's rows once open.
// A file row that opens a diff is a Client, read once sized.
const treeOf = async (ui: any) => {
  const rows: string[] = []
  for (const x of await ui.findAll({})) {
    if (x.type === 'Client' && x.key.startsWith('file:')) rows.push(await textOf(ui, x.key))
    else if (x.type === 'Text' && /^  [├└] ./.test(x.text)) rows.push(x.text)
  }
  return rows
}

test('a group holding a Bash edit folds into one row with its counts', async ($, on) => {
  native(on)
  bashFs(on, { '/p/a.txt': 'a\n' }, files => (files['/p/a.txt'] = 'b\n'))
  await bash($, "sed -i 's/a/b/' a.txt", 'b1')
  const calls = [call('r1', 'Read', { file_path: '/p/a.txt' }), call('b1', 'Bash', { command: "sed -i 's/a/b/' a.txt" }), call('b2', 'Bash', { command: 'ls' })]
  const ui = await group($, calls)
  expect(await textOf(ui, `fold:g${groups}`)).toBe('◼ Read (1 file) · Ran (2 commands) · Edited (1 file)  +1 −1')
  expect((await ui.find({ type: 'Box' }))?.props.marginTop).toBe(1)
  expect(await treeOf(ui)).toEqual([])
})

test('a group whose Bash write changed nothing still folds, with no counts', async ($, on) => {
  native(on)
  bashFs(on, { '/p/c.txt': 'c\n' })
  await bash($, "sed -i 's/x/y/' c.txt", 'b2')
  expect(await groupOf($, [call('r1', 'Read', { file_path: '/p/a.txt' }), call('b2', 'Bash', { command: "sed -i 's/x/y/' c.txt" })])).toBe('◼ Read (1 file) · Ran (1 command)')
})

test('a click on the group opens a tree of its calls, and another closes it', async ($, on) => {
  native(on)
  bashFs(on, { '/p/a.txt': 'a\n', '/p/c.txt': 'c\n' }, files => {
    if (files['/p/a.txt'] === 'a\n') Object.assign(files, { '/p/a.txt': 'b\n', '/p/sub/b.txt': 'x\n' })
  })
  await bash($, 'echo x | tee a.txt sub/b.txt', 'b1')
  await bash($, "sed -i 's/x/y/' c.txt", 'b2')
  const long = `echo ${'x'.repeat(200)}`
  const calls = [call('b1', 'Bash', { command: 'echo x | tee a.txt sub/b.txt' }), call('b2', 'Bash', { command: "sed -i 's/x/y/' c.txt" }),
    call('b3', 'Bash', { command: 'ls -la\nmore' }), call('r1', 'Read', { file_path: '/p/sub/a.txt' }), call('g1', 'Grep', { pattern: 'foo', path: '/p' }),
    call('b4', 'Bash', { command: long }), call('b5', 'Bash', { command: 'false' }, { isErrored: true }),
    call('b6', 'Bash', { command: 'sleep 9' }, { isInterrupted: true })]
  const ui = await group($, calls)
  const at = `fold:g${groups}`
  await click(ui, at)
  expect(await textOf(ui, at)).toBe('◻ Ran (6 commands) · Edited (2 files) · Read (1 file) · Searched (1 pattern) · 1 failed  +2 −1')
  const rows = await treeOf(ui)
  expect(rows.slice(0, 6)).toEqual(['  ├ Updated (a.txt)  +1 −1', '  ├ Created (sub/b.txt)  +1', "  ├ sed -i 's/x/y/' c.txt", '  ├ ls -la', '  ├ Read (sub/a.txt)', '  ├ Grep (foo)'])
  expect(rows[6]).toMatch(/^  ├ echo x+…$/)
  expect(rows[6]!.length).toBeLessThanOrEqual(VIEW.columns)
  expect(rows.slice(7)).toEqual(['  ├ false  failed', '  └ sleep 9  interrupted'])
  expect((await ui.find({ type: 'Text', text: /^failed$/ }))?.props.color).toBe('error')
  await click(ui, at)
  expect(await textOf(ui, at)).toBe('◼ Ran (6 commands) · Edited (2 files) · Read (1 file) · Searched (1 pattern) · 1 failed  +2 −1')
  expect(await treeOf(ui)).toEqual([])
})

// A group of a Bash edit of b1 and an ls, folio's fold opened.
const bashTree = async ($: any, on: any, before: Record<string, string>, command: string, write: Record<string, string>) => {
  native(on)
  bashFs(on, { ...before }, files => Object.assign(files, write))
  await bash($, command, 'b1')
  const ui = await group($, [call('b2', 'Bash', { command: 'ls' }), call('r1', 'Read', { file_path: '/p/a.txt' }), call('b1', 'Bash', { command })])
  await click(ui, `fold:g${groups}`)
  return ui
}
const lines = (n: number, at = -1) => Array.from({ length: n }, (_, i) => (i === at ? 'X' : `l${i + 1}`)).join('\n') + '\n'

test('closing a group closes its file rows', async ($, on) => {
  const ui = await bashTree($, on, { '/p/a.txt': 'a\n' }, 'echo b > a.txt', { '/p/a.txt': 'b\n' })
  await click(ui, `fold:g${groups}`)
  expect(await treeOf(ui)).toEqual([])
})

test('a Bash edit of a file too big to diff keeps its row, which opens nothing', async ($, on) => {
  const ui = await bashTree($, on, { '/p/a.txt': lines(2001) }, "sed -i 's/l5$/X/' a.txt", { '/p/a.txt': lines(2001, 4) })
  expect(await treeOf(ui)).toEqual(['  ├ ls', '  ├ Read (a.txt)', '  └ Updated (a.txt)  +1 −1'])
  expect((await ui.findAll({ type: 'Client' })).map((x: any) => x.key)).toEqual([`fold:g${groups}`])
})

test('emptying a long file takes the cheap count, with no line-by-line diff', async ($, on) => {
  const ui = await bashTree($, on, { '/p/a.txt': 'a\n'.repeat(25_000) }, ': > a.txt', { '/p/a.txt': '' })
  expect((await treeOf(ui)).at(-1)).toBe('  └ Updated (a.txt)  −25000')
  expect((await ui.findAll({ type: 'Client' })).map((x: any) => x.key)).toEqual([`fold:g${groups}`])
})

test('a live group reads Running with a blinking dot, then Ran once done', async ($, on) => {
  native(on)
  const { clock } = blinks(on)
  bashFs(on, { '/p/a.txt': 'a\n' }, files => (files['/p/a.txt'] = 'b\n'))
  await bash($, 'echo b > a.txt', 'b1')
  const edit = call('b1', 'Bash', { command: 'echo b > a.txt' })
  const sleep = call('b2', 'Bash', { command: 'sleep 9' }, { isRunning: true, output: undefined })
  const ui = await group($, [edit, sleep], { isActive: true })
  const at = `fold:g${groups}`
  expect(await textOf(ui, at)).toBe('◼ Running (2 commands) · Edited (1 file)  +1 −1')
  expect((await ui.find({ type: 'Text', text: /^◼$/, in: at }))?.props.color).toBe('claude')
  await clock.advance(500)
  await ui.redraw()
  expect(await textOf(ui, at)).toBe('  Running (2 commands) · Edited (1 file)  +1 −1')
  await click(ui, at)
  expect(await treeOf(ui)).toEqual(['  ├ Updated (a.txt)  +1 −1', '  └ sleep 9'])
  await ui.redraw({ calls: [edit, { ...sleep, isRunning: false, output: { stdout: '' } }], isActive: false, isExpanded: false })
  expect(await textOf(ui, at)).toBe('◻ Ran (2 commands) · Edited (1 file)  +1 −1')
  expect((await ui.find({ type: 'Text', text: /^◻$/, in: at }))?.props.color).toBe('success')
})

test('a group with no Bash write folds too, one part per tool kind in first-call order', async ($, on) => {
  native(on)
  bashFs(on, {})
  await bash($, 'ls', 'b3')
  const calls = [call('r1', 'Read', { file_path: '/p/a.txt' }), call('g1', 'Grep', { pattern: 'foo' }), call('b3', 'Bash', { command: 'ls' }),
    call('g2', 'Glob', { pattern: '*.ts' }), call('r2', 'Read', { file_path: '/p/b.txt' }), call('w1', 'WebFetch', { url: 'https://x.dev' })]
  expect(await groupOf($, calls)).toBe('◼ Read (2 files) · Searched (2 patterns) · Ran (1 command) · Fetched (1 page)')
})

test('a mixed group header says Running for the kind still going and the done label for the rest', async ($, on) => {
  native(on)
  const ui = await $.ui.mount({ plugin: 'folio', surface: 'terminal', component: 'ToolGroup', requestId: 'c1',
    props: { calls: [call('c2', 'Bash', { command: 'a' }, { isRunning: true }), call('c3', 'Read', { file_path: '/p/a.txt' })], isActive: false, isExpanded: false }, viewport: VIEW })
  expect(await textOf(ui, 'c1')).toBe('◼ Running (1 command) · Read (1 file)')
})

test('a group with a failed call counts it after the kinds and colours the mark error', async ($, on) => {
  native(on)
  const ui = await group($, [call('c2', 'Bash', { command: 'a' }, { isErrored: true }), call('c3', 'Read', { file_path: '/p/a.txt' })])
  const at = `fold:g${groups}`
  expect(await textOf(ui, at)).toBe('◼ Ran (1 command) · Read (1 file) · 1 failed')
  expect((await ui.find({ type: 'Text', text: /^◼$/, in: at }))?.props.color).toBe('error')
})

test('a failed call mid-tree keeps the trunk beside its error lines', async ($, on) => {
  native(on)
  const ui = await group($, [call('c2', 'Bash', { command: 'a' }, { isErrored: true, output: { stderr: 'e1\ne2' } }), call('c3', 'Read', { file_path: '/p/a.txt' })])
  await click(ui, `fold:g${groups}`)
  const rows = (await ui.findAll({ type: 'Text' })).filter((x: any) => x.props.wrap === 'truncate-end').map((x: any) => x.text)
  expect(rows).toEqual(['  ├ a  failed', '  │ e1', '  │ e2', '  └ Read (a.txt)'])
})

test('a done group mark is the success colour', async ($, on) => {
  native(on)
  const ui = await group($, [call('c2', 'Read', { file_path: '/p/a.txt' }), call('c3', 'Read', { file_path: '/p/b.txt' })])
  expect((await ui.find({ type: 'Text', text: /^◼$/, in: `fold:g${groups}` }))?.props.color).toBe('success')
})

test('two web fetches read Fetched (2 pages)', async ($, on) => {
  native(on)
  expect(await groupOf($, [call('c2', 'WebFetch', { url: 'https://a.dev' }), call('c3', 'WebFetch', { url: 'https://b.dev' })])).toBe('◼ Fetched (2 pages)')
})

test('a group of searches and mcp calls keeps the kinds apart', async ($, on) => {
  native(on)
  const calls = [call('c1', 'Grep', { pattern: 'x' }), call('c2', 'WebSearch', { query: 'y' }), call('c3', 'mcp__a__b', {})]
  expect(await groupOf($, calls)).toBe('◼ Searched (1 pattern) · Searched (1 query) · Called (1 tool)')
})

test('hideEditDiff false keeps the native group', async ($, on) => {
  native(on)
  on('ui.render', { component: 'ToolGroup' }, (_$: any, e: any) => ({ type: 'Text' as const, children: [`expanded:${e.props.isExpanded}`] }))
  configured(on, { '/cfg/claudzilla.json': off })
  await $.session.start(start)
  expect(await groupOf($, [call('c2', 'Read', { file_path: '/p/a.txt' }), call('c3', 'Bash', { command: 'a' })])).toBe('expanded:false')
})

test('a group names its edits and writes in the past tense', async ($, on) => {
  native(on)
  bashFs(on, {})
  const calls = [call('e1', 'Edit', { file_path: '/p/a.txt' }), call('e2', 'Edit', { file_path: '/p/b.txt' }), call('w1', 'Write', { file_path: '/p/c.txt' })]
  expect(await groupOf($, calls)).toBe('◼ Edited (2 files) · Wrote (1 file)')
})

test('a live read-only group reads each kind in its running form', async ($, on) => {
  native(on)
  blinks(on)
  bashFs(on, {})
  const calls = [call('r1', 'Read', { file_path: '/p/a.txt' }, { isRunning: true, output: undefined }), call('g1', 'Grep', { pattern: 'foo' }, { isRunning: true, output: undefined })]
  expect(await groupOf($, calls, { isActive: true })).toBe('◼ Reading (1 file) · Searching (1 pattern)')
})

test('a group with no calls stays the engine line', async ($, on) => {
  native(on)
  bashFs(on, {})
  expect(await groupOf($, [])).toBe('expanded:false')
})

test('an expanded group, as ctrl+o or --verbose draw it, stays native', async ($, on) => {
  native(on)
  bashFs(on, { '/p/a.txt': 'a\n' }, files => (files['/p/a.txt'] = 'b\n'))
  await bash($, 'echo b > a.txt', 'b1')
  expect(await groupOf($, [call('b1', 'Bash', { command: 'echo b > a.txt' })], { isExpanded: true })).toBe('expanded:true')
})

test('off the fullscreen layout a group keeps the engine line, as a printed row cannot change', async ($, on) => {
  native(on)
  bashFs(on, { '/p/a.txt': 'a\n' }, files => (files['/p/a.txt'] = 'b\n'))
  await bash($, 'echo b > a.txt', 'b1')
  expect(await groupOf($, [call('b1', 'Bash', { command: 'echo b > a.txt' })], {}, { columns: 80, rows: 20 })).toBe('expanded:false')
})

test("a folded group's calls as ctrl+o rows, one each, stay native", async ($, on) => {
  native(on)
  bashFs(on, { '/p/a.txt': 'a\n', '/p/c.txt': 'c\n' }, files => (files['/p/a.txt'] = 'b\n'))
  await bash($, 'echo b > a.txt', 'b1')
  await bash($, "sed -i 's/x/y/' c.txt", 'b2')
  const calls = [call('b1', 'Bash', { command: 'echo b > a.txt' }), call('b2', 'Bash', { command: "sed -i 's/x/y/' c.txt" }),
    call('b3', 'Bash', { command: 'ls' }), call('r1', 'Read', { file_path: '/p/a.txt' })]
  await groupOf($, calls)
  for (const c of calls) expect(await textOf(await useRow($, c, { isExpanded: true }), c.tool_use_id)).toBe('native')
})

test('a running Bash call drawn as its own row keeps its native row', async ($, on) => {
  native(on)
  expect(await drawn($, 'Bash', undefined, { isRunning: true, input: { command: 'sleep 9' } })).toBe('native')
})

test('an errored Bash edit folds with its writes counted and hides the engine block', async ($, on) => {
  const seen = seenResult(on)
  bashFs(on, { '/p/a.txt': 'a\n' }, files => (files['/p/a.txt'] = 'b\n'), true)
  const command = 'echo b > a.txt; false'
  await bash($, command)
  const ui = await useRow($, call('b1', 'Bash', { command }, { isErrored: true }))
  expect(await textOf(ui, 'fold:b1')).toBe('◼ Ran (1 command) · Edited (1 file) · 1 failed  +1 −1')
  await click(ui, 'fold:b1')
  expect(await treeOf(ui)).toEqual(['  └ Updated (a.txt)  +1 −1'])
  const result = await $.ui.mount({ plugin: 'folio', surface: 'terminal', component: 'ToolResult', requestId: 'b1',
    props: { tool_use_id: 'b1', tool: 'Bash', output: { stderr: 'boom', bashEditDiff: { files: [] } }, isErrored: true }, viewport: VIEW })
  expect((await result.find({ type: 'Text' }))?.text).toBeUndefined()
  expect(seen.at(-1)).toEqual({ stderr: 'boom' })
})

test('a group of one errored Bash call reads failed, with its writes counted', async ($, on) => {
  native(on)
  bashFs(on, { '/p/a.txt': 'a\n' }, files => (files['/p/a.txt'] = 'b\n'), true)
  const command = 'echo b > a.txt; false'
  await bash($, command)
  expect(await groupOf($, [call('b1', 'Bash', { command }, { isErrored: true })])).toBe('◼ Ran (1 command) · Edited (1 file) · 1 failed  +1 −1')
})

test('the same errored Bash call as a row, then in a group, joins one run once', async ($, on) => {
  native(on)
  bashFs(on, { '/p/a.txt': 'a\n' }, files => (files['/p/a.txt'] = 'b\n'), true)
  const command = 'echo b > a.txt; false'
  await bash($, command)
  await useRow($, call('b1', 'Bash', { command }, { isErrored: true }))
  expect(await groupOf($, [call('b1', 'Bash', { command }, { isErrored: true })])).toBe('◼ Ran (1 command) · Edited (1 file) · 1 failed  +1 −1')
})

test('a live call as a row, then in a finished group with a new call, folds both calls on the rail', async ($, on) => {
  native(on)
  on('ui.render', { component: 'AssistantMessage' }, (_$, e) => ({ type: 'Text' as const, children: [e.props.text] }))
  await said($, 'a1')
  await useRow($, call('b1', 'Bash', { command: 'ls' }, { isRunning: true, output: undefined }))
  const grp = await group($, [call('b1', 'Bash', { command: 'ls' }), call('b2', 'Bash', { command: 'pwd' })])
  expect(await textOf(grp, `fold:g${groups}`)).toBe('◼ Ran (2 commands)')
  expect(await rail(grp, OWN)).toBe(1)
})

test('a group of Edit calls in a run draws its calls through the fold', async ($, on) => {
  native(on)
  const grp = await mountGroup($, 'c1', [call('c2', 'Edit', { file_path: '/p/a.txt' }, { output: patch('+b') }), call('c3', 'Edit', { file_path: '/p/b.txt' }, { output: patch('+c') })])
  await mountRow($, 'Edit', patch('+d'), {}, '/p/c.txt', 'e1')
  expect(await textOf(grp, 'c1')).toBe('◼ Edited (3 files)  +3')
})

test('an errored Bash edit off the fullscreen layout keeps its native row, not a success row', async ($, on) => {
  native(on)
  bashFs(on, { '/p/a.txt': 'a\n' }, files => (files['/p/a.txt'] = 'b\n'), true)
  const command = 'echo b > a.txt; false'
  await bash($, command)
  const ui = await $.ui.mount({ plugin: 'folio', surface: 'terminal', component: 'ToolUse', requestId: 'b1',
    props: call('b1', 'Bash', { command }, { isErrored: true }), viewport: { ...VIEW, isFullscreen: false } })
  expect(await rowsOf(ui)).toEqual([])
})

test('an errored Bash edit off the fullscreen layout keeps the engine diff in its result', async ($, on) => {
  const seen = seenResult(on)
  bashFs(on, { '/p/a.txt': 'a\n' }, files => (files['/p/a.txt'] = 'b\n'), true)
  await bash($, 'echo b > a.txt; false')
  const output = { stderr: 'boom', bashEditDiff: { files: [] } }
  await $.ui.mount({ plugin: 'folio', surface: 'terminal', component: 'ToolResult', requestId: 'b1',
    props: { tool_use_id: 'b1', tool: 'Bash', output, isErrored: true }, viewport: { ...VIEW, isFullscreen: false } })
  expect(seen.at(-1)).toEqual(output)
})

test('a parsed Bash write whose engine diff names its file by another path stays one row, not a script', async ($, on) => {
  native(on)
  bashFs(on, { '/p/a.txt': 'a\n' }, files => (files['/p/a.txt'] = 'b\n'))
  const command = 'echo b > a.txt'
  await bash($, command)
  const ui = await useRow($, call('b1', 'Bash', { command }, { output: { stdout: '', bashEditDiff: { files: [{ filePath: '/real/p/a.txt', hunks: [HUNK] }] } } }))
  expect(await textOf(ui, 'fold:b1')).toBe('◼ Ran (1 command) · Edited (1 file)  +1 −1')
})

test('a reloaded errored Bash edit folds from the engine diff with its writes counted', async ($, on) => {
  native(on)
  expect(await textOf(await useRow($, reloaded('python fix.py', [HUNK], {}), { isErrored: true }), 'fold:b1')).toBe('◼ Ran (1 command) · Edited (1 file) · 1 failed  +1 −1')
})

test('a Bash write whose record the 500 cap dropped draws a Ran header, not the native row', async ($, on) => {
  native(on)
  bashFs(on, { '/p/a.txt': 'a\n' }, files => (files['/p/a.txt'] += 'x\n'))
  await bash($, 'echo x >> a.txt', 'b0')
  for (let i = 1; i <= 501; i++) await bash($, 'echo x >> a.txt', `b${i}`)
  expect(await textOf(await useRow($, call('b0', 'Bash', { command: 'echo x >> a.txt' })), 'fold:b0')).toBe('◼ Ran (1 command)')
})

test('a group whose call ran and was interrupted reads done, not Running', async ($, on) => {
  native(on)
  bashFs(on, {})
  expect(await groupOf($, [call('b1', 'Bash', { command: 'sleep 9' }, { isRunning: true, isInterrupted: true })])).toBe('◼ Ran (1 command) · interrupted')
})

test('a standalone Bash write that changed nothing folds as a plain command', async ($, on) => {
  native(on)
  bashFs(on, { '/p/c.txt': 'c\n' })
  await bash($, "sed -i 's/x/y/' c.txt")
  expect(await rowsOf(await useRow($, call('b1', 'Bash', { command: "sed -i 's/x/y/' c.txt" })))).toEqual([])
  const ui = await $.ui.mount({ plugin: 'folio', surface: 'terminal', component: 'ToolResult', requestId: 'b1',
    props: { tool_use_id: 'b1', tool: 'Bash', output: { stdout: '' }, isErrored: false }, viewport: VIEW })
  expect((await ui.find({ type: 'Text' }))?.text).toBeUndefined()
})

test('a Bash write folio holds no record of, as after a reload, draws one Ran header and drops the engine block', async ($, on) => {
  native(on)
  bashFs(on, {})
  const command = "sed -i 's/a/b/' a.txt\nmore"
  expect(await textOf(await useRow($, call('b1', 'Bash', { command })), 'fold:b1')).toBe('◼ Ran (1 command)')
  const ui = await $.ui.mount({ plugin: 'folio', surface: 'terminal', component: 'ToolResult', requestId: 'b1',
    props: { tool_use_id: 'b1', tool: 'Bash', output: { stdout: '' }, isErrored: false }, viewport: VIEW })
  expect((await ui.find({ type: 'Text' }))?.text).toBeUndefined()
  expect(await rowsOf(await useRow($, call('b2', 'Bash', { command: 'ls' })))).toEqual([])
})

test('an errored Bash write folio holds no record of keeps its native row', async ($, on) => {
  native(on)
  bashFs(on, {})
  const command = "sed -i 's/a/b/' a.txt\nmore"
  expect(await textOf(await useRow($, call('b3', 'Bash', { command }, { isErrored: true })), 'b3')).toBe('native')
})

test('a Bash edit in ctrl+o outside a group, and its engine block, stay native', async ($, on) => {
  native(on)
  bashFs(on, { '/p/a.txt': 'a\n' }, files => (files['/p/a.txt'] = 'b\n'))
  await bash($, 'echo b > a.txt')
  expect(await rowsOf(await useRow($, call('b1', 'Bash', { command: 'x' }), { isExpanded: true }))).toEqual([])
  const result = async (extra: object) => {
    const ui = await $.ui.mount({ plugin: 'folio', surface: 'terminal', component: 'ToolResult', requestId: 'b1',
      props: { tool_use_id: 'b1', tool: 'Bash', output: { stdout: '' }, isErrored: false, ...extra }, viewport: VIEW })
    const text = (await ui.find({ type: 'Text' }))?.text
    await ui.unmount()
    return text
  }
  expect(await result({ isExpanded: true })).toBe('native block')
  expect(await result({})).toBeUndefined()
})

test('a Bash call with no write target reads no file', async ($, on) => {
  native(on)
  const seen = bashFs(on, {})
  await bash($, 'ls -la | grep x')
  expect(seen.reads).toBe(0)
})

// Git repos at /p and /q: `head` is HEAD's text per file; status and show answer from it and the live files.
function gitFs(on: any, head: Record<string, string>, files: Record<string, string>, run: (files: Record<string, string>) => void = () => {}) {
  const seen = bashFs(on, files, run)
  const git = { statuses: 0, noRepo: false }
  on('process.run', (_: any, e: any) => {
    const argv: string[] = e.argv
    const top = argv[argv.indexOf('-C') + 1]!.startsWith('/q') ? '/q' : '/p'
    const ok = (stdout: string) => ({ value: { exitCode: 0, stdout, stderr: '' } })
    if (argv.includes('rev-parse')) return git.noRepo ? { value: { exitCode: 128, stdout: '', stderr: 'not a git repository' } } : ok(`${top}\n`)
    if (argv.includes('status')) {
      git.statuses++
      const rel = (f: string) => f.slice(top.length + 1)
      const rows = [...new Set([...Object.keys(head), ...Object.keys(files)])].filter(f => f.startsWith(`${top}/`)).flatMap(f =>
        !(f in head) ? [`?? ${rel(f)}`] : !(f in files) ? [` D ${rel(f)}`] : head[f] !== files[f] ? [` M ${rel(f)}`] : [])
      return ok(rows.map(r => `${r}\0`).join(''))
    }
    const shown = argv.find(a => a.startsWith('HEAD:'))
    if (shown) return `${top}/${shown.slice(5)}` in head ? ok(head[`${top}/${shown.slice(5)}`]!) : { value: { exitCode: 128, stdout: '', stderr: 'bad' } }
    return { value: { exitCode: 1, stdout: '', stderr: '' } }
  })
  return { seen, git }
}

test('a script that edits a clean tracked file keeps its command and output', async ($, on) => {
  native(on)
  gitFs(on, { '/p/a.txt': 'a\n' }, { '/p/a.txt': 'a\n' }, files => (files['/p/a.txt'] = 'b\n'))
  await bash($, 'python fix.py')
  const ui = await useRow($, call('b1', 'Bash', { command: 'python fix.py' }))
  expect(await textOf(ui, 'fold:b1')).toBe('◼ Ran (1 command) · Edited (1 file)  +1 −1')
  await click(ui, 'fold:b1')
  expect(await treeOf(ui)).toEqual(['  └ Updated (a.txt)  +1 −1'])
  const result = await $.ui.mount({ plugin: 'folio', surface: 'terminal', component: 'ToolResult', requestId: 'b1',
    props: { tool_use_id: 'b1', tool: 'Bash', output: { stdout: 'ok' }, isErrored: false }, viewport: VIEW })
  expect((await result.find({ type: 'Text' }))?.text).toBeUndefined()
})

test('a script row keeps the native result without the engine diff', async ($, on) => {
  const seen: any[] = []
  on('session.cwd', () => ({ value: '/p' }))
  on('session.root', () => ({ value: '/p' }))
  on('ui.render', { component: 'ToolUse' }, () => ({ type: 'Text' as const, children: ['native'] }))
  on('ui.render', { component: 'ToolResult' }, (_: any, e: any) => { seen.push(e.props.output); return { type: 'Text' as const, children: ['native block'] } })
  gitFs(on, { '/p/a.txt': 'a\n' }, { '/p/a.txt': 'a\n' }, files => (files['/p/a.txt'] = 'b\n'))
  await bash($, 'python fix.py')
  await $.ui.mount({ plugin: 'folio', surface: 'terminal', component: 'ToolResult', requestId: 'b1',
    props: { tool_use_id: 'b1', tool: 'Bash', output: { stdout: 'ok', bashEditDiff: { files: [{ filePath: '/p/a.txt', hunks: [] }] } }, isErrored: false }, viewport: VIEW })
  expect(seen).toEqual([{ stdout: 'ok' }])
})

const scriptResult = async ($: any, isErrored = false) => {
  const ui = await $.ui.mount({ plugin: 'folio', surface: 'terminal', component: 'ToolResult', requestId: 'b1',
    props: { tool_use_id: 'b1', tool: 'Bash', output: { stdout: 'ok' }, isErrored }, viewport: VIEW })
  const text = (await ui.find({ type: 'Text' }))?.text
  await ui.unmount()
  return text
}

test('a script result draws nothing, closed or open', async ($, on) => {
  native(on)
  gitFs(on, { '/p/a.txt': 'a\n' }, { '/p/a.txt': 'a\n' }, files => (files['/p/a.txt'] = 'b\n'))
  await bash($, 'python fix.py')
  const ui = await useRow($, call('b1', 'Bash', { command: 'python fix.py' }))
  expect(await scriptResult($)).toBeUndefined()
  await click(ui, 'fold:b1')
  expect(await scriptResult($)).toBeUndefined()
})

const openScript = async ($: any, on: any, output: object) => {
  native(on)
  gitFs(on, { '/p/a.txt': 'a\n' }, { '/p/a.txt': 'a\n' }, files => (files['/p/a.txt'] = 'b\n'))
  await bash($, 'python fix.py')
  const ui = await useRow($, call('b1', 'Bash', { command: 'python fix.py' }, { output }))
  await click(ui, 'fold:b1')
  return ui
}
const outRows = async (ui: any) => (await ui.findAll({ type: 'Text' })).filter((x: any) => x.props.wrap === 'truncate-end' && /^ {2,4}[└ ]/.test(x.text))

test('an open script row draws its output as the last branch, and its result draws nothing', async ($, on) => {
  const ui = await openScript($, on, { stdout: 'created\n' })
  expect(await treeOf(ui)).toEqual(['  ├ Updated (a.txt)  +1 −1', '  └ created'])
  expect(await scriptResult($)).toBeUndefined()
})

test('a script output of six lines shows three and a count of the rest', async ($, on) => {
  const ui = await openScript($, on, { stdout: '1\n2\n3\n4\n5\n6\n\n' })
  expect((await outRows(ui)).map((x: any) => x.text)).toEqual(['  └ 1', '    2', '    3', '    … +3 lines'])
})

test('script stderr draws in the error colour after stdout', async ($, on) => {
  const ui = await openScript($, on, { stdout: 'out', stderr: 'bad\n' })
  const rows = await outRows(ui)
  expect(rows.map((x: any) => x.text)).toEqual(['  └ out', '    bad'])
  expect(rows[1].children.at(-1).props.color).toBe('error')
})

test('a script with no output ends its tree on the file row', async ($, on) => {
  const ui = await openScript($, on, { stdout: '', stderr: '' })
  expect(await treeOf(ui)).toEqual(['  └ Updated (a.txt)  +1 −1'])
})

test("a group's script calls each draw their output under their own row", async ($, on) => {
  native(on)
  let n = 0
  gitFs(on, { '/p/a.txt': 'a\n', '/p/c.txt': 'c\n' }, { '/p/a.txt': 'a\n', '/p/c.txt': 'c\n' }, files => (files[n++ ? '/p/c.txt' : '/p/a.txt'] = 'b\n'))
  await bash($, 'python fix.py', 'b1')
  await bash($, 'python gen.py', 'b2')
  const ui = await group($, [call('r1', 'Read', { file_path: '/p/a.txt' }), call('b1', 'Bash', { command: 'python fix.py' }, { output: { stdout: 'one\n' } }),
    call('b2', 'Bash', { command: 'python gen.py' }, { output: { stdout: 'two\n' } })])
  await click(ui, `fold:g${groups}`)
  expect(await treeOf(ui)).toEqual(['  ├ Read (a.txt)', '  ├ Updated (a.txt)  +1 −1', '  ├ one', '  ├ Updated (c.txt)  +1 −1', '  └ two'])
})

test('an errored script call folds and hides its block', async ($, on) => {
  native(on)
  gitFs(on, { '/p/a.txt': 'a\n' }, { '/p/a.txt': 'a\n' }, files => (files['/p/a.txt'] = 'b\n'))
  await bash($, 'python fix.py')
  await useRow($, call('b1', 'Bash', { command: 'python fix.py' }, { isErrored: true }))
  expect(await scriptResult($, true)).toBeUndefined()
})

test('an old script row folds as a plain command once its edit record is dropped', async ($, on) => {
  native(on)
  let n = 0
  gitFs(on, { '/p/a.txt': 'a\n' }, { '/p/a.txt': 'a\n' }, files => (files[n++ ? `/p/f${n}.txt` : '/p/a.txt'] = 'b\n'))
  await bash($, 'python fix.py')
  for (let i = 0; i < 510; i++) await bash($, `echo x > f${i + 2}.txt`, `e${i}`)
  expect(await textOf(await useRow($, call('b1', 'Bash', { command: 'python fix.py' })), 'fold:b1')).toBe('◼ Ran (1 command)')
  expect(await scriptResult($)).toBeUndefined()
})

test('a session end forgets scripts', async ($, on) => {
  native(on)
  on('session.end', () => ({ sessionId: 's1' }))
  gitFs(on, { '/p/a.txt': 'a\n' }, { '/p/a.txt': 'a\n' }, files => (files['/p/a.txt'] = 'b\n'))
  await bash($, 'python fix.py')
  await $.session.end({ reason: 'clear' } as any)
  expect(await scriptResult($)).toBe('native block')
})

test('off the fullscreen layout a script write keeps the engine row', async ($, on) => {
  native(on)
  gitFs(on, { '/p/a.txt': 'a\n' }, { '/p/a.txt': 'a\n' }, files => (files['/p/a.txt'] = 'b\n'))
  await bash($, 'python fix.py')
  const ui = await $.ui.mount({ plugin: 'folio', surface: 'terminal', component: 'ToolUse', requestId: 'b1',
    props: call('b1', 'Bash', { command: 'python fix.py' }), viewport: { columns: 80, rows: 20 } })
  expect((await ui.find({ type: 'Text' }))?.text).toBe('native')
})

test('a script after a leading cd into a subfolder is checked in the repo', async ($, on) => {
  native(on)
  gitFs(on, {}, {}, files => (files['/p/sub/b.txt'] = 'x\n'))
  await bash($, 'cd sub && ./fix.sh')
  expect(await textOf(await useRow($, call('b1', 'Bash', { command: 'cd sub && ./fix.sh' })), 'fold:b1')).toBe('◼ Ran (1 command) · Edited (1 file)  +1')
})

test('a script after a leading cd into a repo outside the session root runs no git', async ($, on) => {
  native(on)
  const { git } = gitFs(on, { '/q/a.txt': 'a\n' }, { '/q/a.txt': 'a\n' }, files => (files['/q/a.txt'] = 'b\n'))
  await bash($, 'cd /q && ./fix.sh')
  expect(git.statuses).toBe(0)
  expect(await textOf(await useRow($, call('b1', 'Bash', { command: 'cd /q && ./fix.sh' })), 'fold:b1')).toBe('◼ Ran (1 command)')
})

test('a cd into a nested repo runs no git there, and git runs without the repo fsmonitor', async ($, on) => {
  native(on)
  bashFs(on, {})
  const calls: string[][] = []
  on('process.run', (_: any, e: any) => {
    calls.push(e.argv)
    const dir = e.argv[e.argv.indexOf('-C') + 1]
    return { value: { exitCode: 0, stdout: e.argv.includes('rev-parse') ? `${dir}\n` : '', stderr: '' } }
  })
  on('fs.stat', (_: any, e: any) => (e.path === '/p/nested/.git' ? { value: { kind: 'directory', size: 1, mtimeMs: 0, isLink: false } } : { deny: 'ENOENT' }))
  await bash($, 'cd nested && ./fix.sh')
  expect(calls.filter(a => a.includes('/p/nested'))).toEqual([])
  await bash($, './fix.sh')
  expect(calls.length).toBeGreaterThan(0)
  expect(calls.every(a => a.includes('core.fsmonitor=false'))).toBe(true)
})

test('a script that makes an untracked file draws it as created', async ($, on) => {
  native(on)
  gitFs(on, {}, {}, files => (files['/p/new.txt'] = 'x\ny\n'))
  await bash($, './gen.sh')
  const ui = await useRow($, call('b1', 'Bash', { command: './gen.sh' }))
  expect(await textOf(ui, 'fold:b1')).toBe('◼ Ran (1 command) · Edited (1 file)  +2')
  await click(ui, 'fold:b1')
  expect(await treeOf(ui)).toEqual(['  └ Created (new.txt)  +2'])
})

test('a script counts a file already dirty against its text before the call, and skips dirty files it left alone', async ($, on) => {
  native(on)
  gitFs(on, { '/p/a.txt': 'a\n', '/p/b.txt': 'b\n' }, { '/p/a.txt': 'a\nx\n', '/p/b.txt': 'b\ny\n' }, files => (files['/p/a.txt'] = 'a\nx\nz\n'))
  await bash($, 'node patch.mjs')
  expect(await textOf(await useRow($, call('b1', 'Bash', { command: 'node patch.mjs' })), 'fold:b1')).toBe('◼ Ran (1 command) · Edited (1 file)  +1')
})

const many = (n: number, text = 'x\n') => Object.fromEntries(Array.from({ length: n }, (_, i) => [`/p/f${i}.txt`, text]))
for (const [name, files, write] of [
  ['over 100 files dirty before it', many(101), { '/p/a.txt': 'b\n' }],
  ['over 100 files it made dirty', {}, many(101)],
  ['a binary file', {}, { '/p/a.bin': 'a\0b\n' }],
] as const) {
  test(`a script with ${name} records no write: it folds as a plain command`, async ($, on) => {
    native(on)
    gitFs(on, {}, { ...files }, f => Object.assign(f, write))
    await bash($, './s.sh')
    expect(await textOf(await useRow($, call('b1', 'Bash', { command: './s.sh' })), 'fold:b1')).toBe('◼ Ran (1 command)')
  })
}

test('a folder that becomes a repo mid-session gets script writes', async ($, on) => {
  native(on)
  const { git } = gitFs(on, {}, {}, files => (files['/p/new.txt'] = `${files['/p/new.txt'] ?? ''}x\n`))
  git.noRepo = true
  await bash($, 'git init', 'b1')
  git.noRepo = false
  await bash($, './gen.sh', 'b2')
  expect(await textOf(await useRow($, call('b2', 'Bash', { command: './gen.sh' })), 'fold:b2')).toBe('◼ Ran (1 command) · Edited (1 file)  +1')
})

test('a command that changes nothing folds with no counts', async ($, on) => {
  native(on)
  gitFs(on, { '/p/a.txt': 'a\n' }, { '/p/a.txt': 'a\nx\n' })
  await bash($, 'ls -la')
  expect(await groupOf($, [call('b1', 'Bash', { command: 'ls -la' })])).toBe('◼ Ran (1 command)')
})

test('a command with parsed write targets runs no git status', async ($, on) => {
  native(on)
  const { git } = gitFs(on, { '/p/a.txt': 'a\n' }, { '/p/a.txt': 'a\n' }, files => (files['/p/a.txt'] = 'b\n'))
  await bash($, 'echo b > a.txt')
  expect(git.statuses).toBe(0)
})

test('hideEditDiff false keeps Bash edits native and their group folded', async ($, on) => {
  native(on)
  on('session.start', (_: unknown, e: any) => ({ cwd: e.cwd }))
  on('env.get', (_: unknown, e: any) => ({ value: e.name === 'CLAUDE_CONFIG_DIR' ? '/cfg' : undefined }))
  on('process.run', (() => ({ value: { exitCode: 0, stdout: '/repo\n', stderr: '' } })) as any)
  bashFs(on, { '/cfg/claudzilla.json': off, '/p/a.txt': 'a\n' }, files => (files['/p/a.txt'] = 'b\n'))
  await $.session.start(start)
  await bash($, 'echo b > a.txt')
  expect(await rowsOf(await useRow($, call('b1', 'Bash', { command: 'x' })))).toEqual([])
  expect(await groupOf($, [call('b1', 'Bash', { command: 'x' })])).toBe('expanded:false')
})

test('a session end forgets Bash edits', async ($, on) => {
  native(on)
  on('session.end', () => ({ sessionId: 's1' }))
  bashFs(on, { '/p/a.txt': 'a\n' }, files => (files['/p/a.txt'] = 'b\n'))
  await bash($, 'echo b > a.txt')
  await $.session.end({ reason: 'clear' } as any)
  expect(await groupOf($, [call('b1', 'Bash', { command: 'x' })])).toBe('◼ Ran (1 command)')
})

test('rows name files from the session root, not the folder a shell cd left', async ($, on) => {
  const live = { value: '/p' }
  native(on, live, { value: '/p' })
  const writes = [{ '/p/a.txt': 'x\n' }, { '/p/new.txt': 'n\nm\n' }, { '/p/sub/b.txt': 'b\nc\n' }]
  bashFs(on, { '/p/a.txt': 'a\n', '/p/sub/b.txt': 'b\n' }, files => Object.assign(files, writes.shift()))
  const commands = ["sed -i 's/a/x/' a.txt", 'printf "n\\nm\\n" > new.txt', 'cd sub && echo c >> b.txt']
  for (const [i, command] of commands.entries()) await bash($, command, `b${i}`)
  live.value = '/p/sub'
  let ui: any
  for (const [i, command] of commands.entries()) ui ??= await useRow($, call(`b${i}`, 'Bash', { command })), i && await useRow($, call(`b${i}`, 'Bash', { command }))
  await mountRow($, 'Edit', patch('-a', '+b'), {}, '/p/a.txt', 'e1')
  await click(ui, 'fold:b0')
  expect(await treeOf(ui)).toEqual(['  ├ Updated (a.txt)  +1 −1', '  ├ Created (new.txt)  +2', '  ├ Updated (sub/b.txt)  +1', '  └ Updated (a.txt)  +1 −1'])
})

// Core's spawn of Agent call a1 as agent g1 on `model`; then g1's first request, at `effort`.
async function spawnAgent($: any, on: any, model: string, effort?: string, spawn: object = {}) {
  on('agent.spawn', () => ({ model, agentId: 'g1' }) as any)
  on('turn.step', async function* (_: any, e: any) { return { turnId: e.turnId, index: e.index, answer: '', toolUses: [] } } as any)
  await $.agent.spawn({ prompt: 'p', description: 'Slow task', tool_use_id: 'a1', ...spawn } as any)
  if (effort) for await (const _ of $.turn.step({ turnId: 't', index: 0, model, effort, messageCount: 1, agentId: 'g1' } as any));
}

test('a running agent row tags the model it spawned on and the effort its requests ask', async ($, on) => {
  native(on)
  await spawnAgent($, on, 'claude-opus-5-5', 'high')
  const ui = await mountRow($, 'Agent', undefined, { input: { description: 'Fix login bug', effort: 'max' }, isRunning: true }, '/p/a.txt', 'a1')
  expect(await textOf(ui, 'a1')).toBe('◆ running  agent (Fix login bug) as opus high')
  for (const [part, color] of [[/^as$/, '#808080'], [/^opus$/, undefined], [/^high$/, '#808080']] as const) {
    const node = await ui.find({ type: 'Text', text: part })
    expect(node).toBeDefined()
    expect(node?.props.color).toBe(color)
  }
})

test("a background agent's finish row leaves model and effort out", async ($, on) => {
  finished(on)
  await spawnAgent($, on, 'claude-haiku-5-5', 'medium')
  expect(await textOf(await notice($, { status: 'completed', durationMs: 9_000 }))).toBe('◆ done     agent (Slow task) in 9s')
})

test("a finish row takes the spawn's description when the call's row drew none", async ($, on) => {
  finished(on)
  await spawnAgent($, on, 'claude-haiku-5-5', 'medium')
  await mountRow($, 'Agent', launched, { input: {} }, '/p/a.txt', 'a1')
  const ui = await $.ui.mount({ plugin: 'folio', surface: 'terminal', component: 'UserMessage', requestId: 'n1',
    props: { text: 'n', origin: { kind: 'task-notification' }, isExpanded: false, task: { toolUseId: 'a1', status: 'completed', durationMs: 1_000 } }, viewport: VIEW })
  expect(await textOf(ui)).toBe('◆ done     agent (Slow task) in 1s')
})

test('a finish row drawn in the same pass as its launch row, as after a reload, forks off the rail', async ($, on) => {
  finished(on)
  on('ui.render', { component: 'AssistantMessage' }, (_$, e) => ({ type: 'Text' as const, children: [e.props.text] }))
  await said($, 'm1')
  const [, ui] = await Promise.all([
    mountRow($, 'Agent', launched, { input: { description: 'Slow task', prompt: 'p' } }, '/p/a.txt', 'a1'),
    $.ui.mount({ plugin: 'folio', surface: 'terminal', component: 'UserMessage', requestId: 'n1',
      props: { text: 'n', origin: { kind: 'task-notification' }, isExpanded: false, task: { toolUseId: 'a1', status: 'completed' } }, viewport: VIEW }),
  ])
  expect(await rail(ui, /^◆ done     agent \(Slow task\)$/)).toBe(1)
  expect(await rail(ui, /^[├╰]─$/)).toBe(1)
  expect(await rail(await twoReads($, 'r5', 'r6'), GAP)).toBe(1)
})

// The description in the type's colour, as margin's PLAN draws agents: a common type its own, any other hashed by type.
const label = async (ui: any, text: RegExp) => (await ui.find({ type: 'Text', text }))?.props.color
test("a running agent's label takes its spawned type's colour", async ($, on) => {
  native(on)
  await spawnAgent($, on, 'claude-haiku-5-5', 'low', { subagentType: 'caveman:cavecrew-investigator' })
  expect(await label(await mountRow($, 'Agent', undefined, { input: { description: 'd' }, isRunning: true }, '/p/a.txt', 'a1'), /^investigator$/)).toBe('#b3c46a')
})

test("a finished agent's label takes its input type's colour", async ($, on) => {
  native(on)
  expect(await label(await mountRow($, 'Agent', agentDone, { input: { description: 'd', subagent_type: 'general-purpose' } }, '/p/a.txt', 'a1'), /^general$/)).toBe('#e8927c')
})

test('another type hashes its type: #8a8fe0', async ($, on) => {
  native(on)
  expect(await label(await mountRow($, 'Agent', agentDone, { input: { description: 'd', subagent_type: 'Plan' } }, '/p/a.txt', 'a1'), /^Plan$/)).toBe('#8a8fe0')
})

test('agents of one type keep one colour whatever their names', async ($, on) => {
  native(on)
  for (const [id, name] of [['a1', 'scout'], ['a2', 'pilot']]) {
    const ui = await mountRow($, 'Agent', { ...agentDone, agentId: id }, { input: { description: 'd', subagent_type: 'Plan', name } }, '/p/a.txt', id)
    expect(await label(ui, new RegExp(`^${name}$`))).toBe('#8a8fe0')
  }
})

test("a name the hook filled comes from the agent list by agent id", async ($, on) => {
  native(on)
  on('agent.list', () => ({ value: [{ id: 'a1', name: 'sleepy-lynx' }] }) as any)
  expect(await drawn($, 'Agent', agentDone, { input: { description: 'Say hi', prompt: 'p' } })).toBe('◆ done     sleepy-lynx (Say hi)')
})

test("a spawn's name is the event's, with no agent list call", async ($, on) => {
  native(on)
  let calls = 0
  on('agent.list', () => (calls++, { value: [] }) as any)
  await spawnAgent($, on, 'claude-haiku-5-5', undefined, { name: 'sleepy-lynx' })
  expect(await textOf(await mountRow($, 'Agent', undefined, { input: { description: 'Say hi' }, isRunning: true }, '/p/a.txt', 'a1'), 'a1')).toBe('◆ running  sleepy-lynx (Say hi) as haiku')
  expect(calls).toBe(0)
})

test('a nameless agent row asks the agent list once per agent id', async ($, on) => {
  native(on)
  let calls = 0
  on('agent.list', () => (calls++, { value: [] }) as any)
  for (const id of ['r1', 'r2']) await mountRow($, 'Agent', agentDone, { input: { description: 'd' } }, '/p/a.txt', id)
  expect(calls).toBe(1)
})

test('a name that arrives after the row drew redraws it', async ($, on) => {
  finished(on)
  let open!: () => void
  const gate = new Promise<void>(r => (open = r))
  on('agent.list', async () => (await gate, { value: [{ id: 'x1', name: 'sleepy-lynx' }] }) as any)
  on('ui.render', { component: 'AssistantMessage' }, (_$, e) => ({ type: 'Text' as const, children: [e.props.text] }))
  await said($, 'm1')
  const first = mountRow($, 'Agent', launched, { input: { description: 'Slow task', prompt: 'p' } }, '/p/a.txt', 'a1')
  const ui = await $.ui.mount({ plugin: 'folio', surface: 'terminal', component: 'UserMessage', requestId: 'n1',
    props: { text: 'n', origin: { kind: 'task-notification' }, isExpanded: false, task: { toolUseId: 'a1', status: 'completed' } }, viewport: VIEW })
  expect(await rail(ui, /^◆ done     agent \(Slow task\)$/)).toBe(1)
  expect(await Promise.race([first.then(() => 'drawn'), new Promise(r => setTimeout(() => r('blocked'), 50))])).toBe('drawn')
  open()
  await new Promise(r => setTimeout(r, 30))
  expect(await rail(ui, /^◆ done     sleepy-lynx \(Slow task\)$/)).toBe(1)
})

test("a background agent's finish row keeps its label colour", async ($, on) => {
  finished(on)
  await spawnAgent($, on, 'claude-haiku-5-5', 'medium', { subagentType: 'caveman:cavecrew-reviewer' })
  expect(await label(await notice($, { status: 'completed', durationMs: 9_000 }), /^reviewer$/)).toBe('#d17fcf')
})

const reloaded = (command: string, hunks: object[], output: object = {}) =>
  call('b1', 'Bash', { command }, { output: { stdout: 'created\n', stderr: '', bashEditDiff: { files: [{ filePath: '/p/f.txt', hunks }] }, ...output } })
const HUNK = { oldStart: 1, oldLines: 2, newStart: 1, newLines: 1, lines: [' k', '-a', '+b'] }

for (const command of ["python - <<'EOF'\nopen('f.txt','w')\nEOF", 'python fix.py']) {
  test(`a reloaded Bash edit with an engine diff folds as a script: ${command.split('\n')[0]}`, async ($, on) => {
    native(on)
    const ui = await useRow($, reloaded(command, [HUNK]))
    expect(await textOf(ui, 'b1')).toBe('◼ Ran (1 command) · Edited (1 file)  +1 −1')
    await click(ui, 'fold:b1')
    expect(await treeOf(ui)).toEqual(['  ├ Updated (f.txt)  +1 −1', '  └ created'])
    expect(await rowsOf(ui)).toEqual([])
    const result = await $.ui.mount({ plugin: 'folio', surface: 'terminal', component: 'ToolResult', requestId: 'b1',
      props: { tool_use_id: 'b1', tool: 'Bash', output: { stdout: 'created\n', bashEditDiff: { files: [{ filePath: '/p/f.txt', hunks: [HUNK] }] } }, isErrored: false }, viewport: VIEW })
    expect((await result.find({ type: 'Text' }))?.text).toBeUndefined()
  })
}

for (const command of ['echo x > f.txt', "sed -i 's/a/b/' f.txt"]) {
  test(`a reloaded Bash write the parse sees folds as its edit, not a script: ${command}`, async ($, on) => {
    native(on)
    const ui = await useRow($, reloaded(command, [HUNK]))
    expect(await textOf(ui, 'b1')).toBe('◼ Ran (1 command) · Edited (1 file)  +1 −1')
    await click(ui, 'fold:b1')
    expect(await treeOf(ui)).toEqual(['  └ Updated (f.txt)  +1 −1'])
  })
}

test('a Bash write to a shell variable folds from the engine diff', async ($, on) => {
  native(on)
  bashFs(on, {})
  const command = "f=f.txt && sed -i 's/a/b/' $f"
  await bash($, command)
  expect(await textOf(await useRow($, reloaded(command, [HUNK])), 'b1')).toBe('◼ Ran (1 command) · Edited (1 file)  +1 −1')
})

test('a Bash write the parse saw unchanged still folds the files the engine diff names, as a script', async ($, on) => {
  native(on)
  bashFs(on, { '/p/out.txt': 'same\n' })
  const command = 'bash run.sh > out.txt'
  await bash($, command)
  const ui = await useRow($, reloaded(command, [HUNK]))
  expect(await textOf(ui, 'b1')).toBe('◼ Ran (1 command) · Edited (1 file)  +1 −1')
  await click(ui, 'fold:b1')
  expect(await treeOf(ui)).toEqual(['  ├ Updated (f.txt)  +1 −1', '  └ created'])
})

test('a reloaded Bash edit with one hunk and no old lines is a new file', async ($, on) => {
  native(on)
  // The engine's bashEditDiff for a new file: @@ -1,0 +1,N @@.
  const ui = await useRow($, reloaded('python fix.py', [{ oldStart: 1, oldLines: 0, newStart: 1, newLines: 1, lines: ['+x'] }]))
  await click(ui, 'fold:b1')
  expect((await treeOf(ui))[0]).toBe('  ├ Created (f.txt)  +1')
})

test('a ToolResult drawn first keeps the engine diff until the row records the edit', async ($, on) => {
  const seen = seenResult(on)
  await reloadedResult($)
  expect(seen).toEqual([RELOADED_OUT])
  expect(await textOf(await useRow($, reloaded('python fix.py', [HUNK])), 'b1')).toBe('◼ Ran (1 command) · Edited (1 file)  +1 −1')
  expect(seen.at(-1)).toEqual({ stdout: 'ok' })
})

const seenResult = (on: any) => {
  const seen: any[] = []
  on('session.cwd', () => ({ value: '/p' }))
  on('session.root', () => ({ value: '/p' }))
  on('ui.render', { component: 'ToolUse' }, () => ({ type: 'Text' as const, children: ['native'] }))
  on('ui.render', { component: 'ToolResult' }, (_: any, e: any) => { seen.push(e.props.output); return { type: 'Text' as const, children: ['native block'] } })
  return seen
}
const RELOADED_OUT = { stdout: 'ok', bashEditDiff: { files: [{ filePath: '/p/f.txt', hunks: [HUNK] }] } }
const reloadedResult = ($: any, extra: object = {}) =>
  $.ui.mount({ plugin: 'folio', surface: 'terminal', component: 'ToolResult', requestId: 'b1',
    props: { tool_use_id: 'b1', tool: 'Bash', output: RELOADED_OUT, isErrored: false, ...extra }, viewport: VIEW })

test('with hideEditDiff false a reloaded Bash result keeps the engine diff', async ($, on) => {
  const seen = seenResult(on)
  on('session.start', (_: unknown, e: any) => ({ cwd: e.cwd }))
  on('env.get', (_: unknown, e: any) => ({ value: e.name === 'CLAUDE_CONFIG_DIR' ? '/cfg' : undefined }))
  on('process.run', (() => ({ value: { exitCode: 0, stdout: '/repo\n', stderr: '' } })) as any)
  on('fs.read', (_: any, e: any) => (e.path === '/cfg/claudzilla.json' ? { value: off } : { deny: 'ENOENT' }))
  await $.session.start(start)
  await (await reloadedResult($)).unmount()
  await useRow($, reloaded('python fix.py', [HUNK]))
  await reloadedResult($)
  expect(seen).toEqual([RELOADED_OUT, RELOADED_OUT])
})

test('an expanded reloaded Bash result keeps the engine diff', async ($, on) => {
  const seen = seenResult(on)
  await (await reloadedResult($, { isExpanded: true })).unmount()
  await useRow($, reloaded('python fix.py', [HUNK]), { isExpanded: true })
  await reloadedResult($, { isExpanded: true })
  expect(seen).toEqual([RELOADED_OUT, RELOADED_OUT])
})

test('a live Bash call whose write target folio cannot read folds as a plain command', async ($, on) => {
  native(on)
  bashFs(on, {})
  const command = 'make 2>&1 | tee ~/build.log'
  await bash($, command)
  expect(await rowsOf(await useRow($, call('b1', 'Bash', { command })))).toEqual([])
  const ui = await $.ui.mount({ plugin: 'folio', surface: 'terminal', component: 'ToolResult', requestId: 'b1',
    props: { tool_use_id: 'b1', tool: 'Bash', output: { stdout: 'built' }, isErrored: false }, viewport: VIEW })
  expect((await ui.find({ type: 'Text' }))?.text).toBeUndefined()
})

test('a Bash result without bashEditDiff and a record keeps today\'s row', async ($, on) => {
  native(on)
  expect(await rowsOf(await useRow($, call('b1', 'Bash', { command: 'python fix.py' })))).toEqual([])
})

test('an open fold shows a failed call\'s first three error lines', async ($, on) => {
  native(on)
  const first = await mountRow($, 'Bash', { stdout: '' }, { input: { command: 'ls' } }, '', 'e1')
  await mountRow($, 'Bash', { stderr: 'a\n\nb\nc\nd' }, { input: { command: 'false' }, isErrored: true }, '', 'e2')
  const texts = async () => (await first.findAll({ type: 'Text' })).map((x: any) => x.text)
  expect(await texts()).not.toContain('    a')
  await click(first, 'fold:e1')
  const rows = (await texts()).filter((t: string) => t.startsWith('    '))
  expect(rows.filter((t: string) => t.trim())).toEqual(['    a', '    b', '    … +2 lines'])
  expect(rows.indexOf('    b') - rows.indexOf('    a')).toBeGreaterThan(2)
  expect(rows).not.toContain('    c')
})

test('a long command in the open tree is cut with an ellipsis and keeps its failed tail', async ($, on) => {
  native(on)
  const first = await mountRow($, 'Bash', { stdout: '' }, { input: { command: 'ls' } }, '', 'e1')
  await mountRow($, 'Bash', { stderr: 'x' }, { input: { command: 'x'.repeat(300) }, isErrored: true, }, '', 'e2', { columns: 60, rows: 20, isFullscreen: true })
  await click(first, 'fold:e1')
  const row = (await first.findAll({ type: 'Text' })).map((x: any) => x.text).find((t: string) => t.startsWith('  └ x'))
  expect(row).toMatch(/….*failed$/)
})

test('an agent row forks off the rail: ╰ while last, ├ once another folio row joins', async ($, on) => {
  native(on)
  on('ui.render', { component: 'AssistantMessage' }, (_$, e) => ({ type: 'Text' as const, children: [e.props.text] }))
  await said($, 'a1')
  const agent = await mountRow($, 'Agent', agentDone, { input: { description: 'Slow task' } }, '/p/a.txt', 'g1')
  expect(await rail(agent, /^╰─$/)).toBe(1)
  await mountRow($, 'Read', 'x', {}, '/p/a.txt', 'r1')
  expect(await rail(agent, /^├─$/)).toBe(1)
})

test("margin's intent call in a group of its own takes no place: the agent row before it keeps its corner", async ($, on) => {
  native(on)
  on('ui.render', { component: 'AssistantMessage' }, (_$, e) => ({ type: 'Text' as const, children: [e.props.text] }))
  await said($, 'a1')
  const agent = await mountRow($, 'Agent', agentDone, { input: { description: 'Slow task' } }, '/p/a.txt', 'g1')
  await mountGroup($, 'g0', [call('i1', 'mcp__margin__intent', {})])
  expect(await rail(agent, /^╰─$/)).toBe(1)
})

test('a background launch forks with ┄, and its finish row takes the corner from it', async ($, on) => {
  finished(on)
  on('ui.render', { component: 'AssistantMessage' }, (_$, e) => ({ type: 'Text' as const, children: [e.props.text] }))
  await said($, 'm1')
  const launch = await mountRow($, 'Agent', launched, { input: { description: 'Slow task', prompt: 'p' } }, '/p/a.txt', 'a1')
  expect(await rail(launch, /^╰┄$/)).toBe(1)
  expect((await launch.findAll({ type: 'Text', text: /^◇ working  agent \(Slow task\)$/ })).length).toBe(1)
  const fin = await $.ui.mount({ plugin: 'folio', surface: 'terminal', component: 'UserMessage', requestId: 'n1',
    props: { text: 'n', origin: { kind: 'task-notification' }, isExpanded: false, task: { toolUseId: 'a1', status: 'completed', durationMs: 12_000 } }, viewport: VIEW })
  expect(await rail(fin, /^╰─$/)).toBe(1)
  expect(await rail(launch, /^├┄$/)).toBe(1)
})

test("an agent row with a reply right below it forks into the reply's rail, and the turn's last agent row keeps its corner", async ($, on) => {
  finished(on)
  on('ui.render', { component: 'AssistantMessage' }, (_$, e) => ({ type: 'Text' as const, children: [e.props.text] }))
  await said($, 'm1')
  const first = await mountRow($, 'Agent', launched, { input: { description: 'One', prompt: 'p' } }, '/p/a.txt', 'a1')
  await said($, 'm2', 'Agent 1 is running.')
  const last = await mountRow($, 'Agent', launched, { input: { description: 'Two', prompt: 'p' } }, '/p/a.txt', 'a2')
  expect(await rail(first, /^├┄$/)).toBe(1)
  expect(await rail(last, /^╰┄$/)).toBe(1)
})

test('an agent row with a summary block right below it forks into its rail', async ($, on) => {
  finished(on)
  on('ui.render', { component: 'AssistantMessage' }, (_$, e) => ({ type: 'Text' as const, children: [e.props.text] }))
  await said($, 'm1')
  const launch = await mountRow($, 'Agent', launched, { input: { description: 'One', prompt: 'p' } }, '/p/a.txt', 'a1')
  await $.ui.mount({ plugin: 'folio', surface: 'terminal', component: 'AssistantMessage', requestId: 'm2', props: { text: 'Agent 1 is running.', isFirstOfReply: true, isSummary: true }, viewport: VIEW })
  expect(await rail(launch, /^├┄$/)).toBe(1)
})

test("a reply whose text comes after its tool rows still starts their section: the launch above it forks into the reply", async ($, on) => {
  finished(on)
  on('ui.render', { component: 'AssistantMessage' }, (_$, e) => ({ type: 'Text' as const, children: [e.props.text] }))
  await said($, 'm1')
  const launch = await mountRow($, 'Agent', launched, { input: { description: 'Slow task', prompt: 'p' } }, '/p/a.txt', 'a1')
  const empty = await said($, 'm2', '')
  const ran = await mountGroup($, 'g1', [call('b1', 'Bash', { command: 'echo 3' })])
  const next = await mountRow($, 'Agent', launched, { input: { description: 'Next task', prompt: 'p' } }, '/p/a.txt', 'a2')
  await empty.unmount()
  await said($, 'm2', 'Agent 3 is running.')
  expect(await rail(launch, /^├┄$/)).toBe(1)
  expect(await rail(next, /^╰┄$/)).toBe(1)
  expect(await rail(ran, GAP)).toBe(1)
})

test('two replies drawn empty before either has text: each launch above one forks, the last keeps its corner', async ($, on) => {
  finished(on)
  on('ui.render', { component: 'AssistantMessage' }, (_$, e) => ({ type: 'Text' as const, children: [e.props.text] }))
  await said($, 'm1')
  const first = await mountRow($, 'Agent', launched, { input: { description: 'One', prompt: 'p' } }, '/p/a.txt', 'a1')
  const empty2 = await said($, 'm2', '')
  await mountGroup($, 'g1', [call('b1', 'Bash', { command: 'echo 1' })])
  const second = await mountRow($, 'Agent', launched, { input: { description: 'Two', prompt: 'p' } }, '/p/a.txt', 'a2')
  const empty3 = await said($, 'm3', '')
  await mountGroup($, 'g2', [call('b2', 'Bash', { command: 'echo 2' })])
  const third = await mountRow($, 'Agent', launched, { input: { description: 'Three', prompt: 'p' } }, '/p/a.txt', 'a3')
  await empty2.unmount()
  await said($, 'm2', 'One is running.')
  await empty3.unmount()
  await said($, 'm3', 'Two is running.')
  expect(await rail(first, /^├┄$/)).toBe(1)
  expect(await rail(second, /^├┄$/)).toBe(1)
  expect(await rail(third, /^╰┄$/)).toBe(1)
})

test('a group the engine re-keys keeps its rail', async ($, on) => {
  native(on)
  on('ui.render', { component: 'UserMessage' }, () => ({ type: 'Text' as const, children: ['you'] }))
  await head($, 'h1')
  const live = await mountGroup($, 'collapsed-toolu_x000', reads('r1', 'r2'))
  await live.unmount()
  const final = await mountGroup($, 'collapsed-uuid', reads('r1', 'r2'))
  expect(await rail(final, OWN)).toBe(1)
})

test('a group under a break row keeps its two blank lines once the engine re-keys it', async ($, on) => {
  native(on)
  on('ui.render', { component: 'AssistantMessage' }, (_$, e) => ({ type: 'Text' as const, children: [e.props.text] }))
  await said($, 'a1')
  await breakRow($, 'Placed', breakRows[1][2])
  const live = await mountGroup($, 'collapsed-toolu_x000', reads('r1', 'r2'))
  await live.unmount()
  const final = await mountGroup($, 'collapsed-uuid', reads('r1', 'r2'))
  expect(await rail(final, GAP)).toBe(0)
  expect((await final.find({ type: 'Box' }))?.props.marginTop).toBe(2)
})

test('an agent launch row with a reply below it stays forked when a later section holds its finish row', async ($, on) => {
  finished(on)
  on('ui.render', { component: 'AssistantMessage' }, (_$, e) => ({ type: 'Text' as const, children: [e.props.text] }))
  await said($, 'm1')
  const launch = await mountRow($, 'Agent', launched, { input: { description: 'Slow task', prompt: 'p' } }, '/p/a.txt', 'a1')
  await said($, 'm2', 'launched')
  await $.ui.mount({ plugin: 'folio', surface: 'terminal', component: 'UserMessage', requestId: 'n1',
    props: { text: 'n', origin: { kind: 'task-notification' }, isExpanded: false, task: { toolUseId: 'a1', status: 'completed', durationMs: 12_000 } }, viewport: VIEW })
  await launch.unmount()
  const again = await mountRow($, 'Agent', launched, { input: { description: 'Slow task', prompt: 'p' } }, '/p/a.txt', 'a1')
  expect(await rail(again, /^├┄$/)).toBe(1)
  expect(await rail(again, GAP)).toBe(1)
})

test('an early finish row keeps its rail after 500 later rows', async ($, on) => {
  finished(on)
  on('ui.render', { component: 'AssistantMessage' }, (_$, e) => ({ type: 'Text' as const, children: [e.props.text] }))
  await said($, 'm1')
  await mountRow($, 'Agent', launched, { input: { description: 'Slow task', prompt: 'p' } }, '/p/a.txt', 'a1')
  const fin = await $.ui.mount({ plugin: 'folio', surface: 'terminal', component: 'UserMessage', requestId: 'n1',
    props: { text: 'n', origin: { kind: 'task-notification' }, isExpanded: false, task: { toolUseId: 'a1', status: 'completed', durationMs: 12_000 } }, viewport: VIEW })
  expect(await rail(fin, /^╰─$/)).toBe(1)
  for (let i = 0; i < 501; i++) {
    await said($, `s${i}`)
    await mountRow($, 'Read', 'x', {}, '/p/a.txt', `r${i}`)
  }
  // Scrolled back to: the chat mounts the row again.
  await fin.unmount()
  const again = await $.ui.mount({ plugin: 'folio', surface: 'terminal', component: 'UserMessage', requestId: 'n1',
    props: { text: 'n', origin: { kind: 'task-notification' }, isExpanded: false, task: { toolUseId: 'a1', status: 'completed', durationMs: 12_000 } }, viewport: VIEW })
  expect(await rail(again, /^[├╰]─$/)).toBe(1)
})

const forked = { success: true, commandName: 's', status: 'forked', agentId: 'k', result: 'r' }

test('a loaded skill sits on the rail as a node, its name in the skill colour', async ($, on) => {
  native(on)
  on('ui.render', { component: 'AssistantMessage' }, (_$, e) => ({ type: 'Text' as const, children: [e.props.text] }))
  await said($, 'm1')
  const ui = await mountRow($, 'Skill', { success: true, commandName: 'c:h' }, { input: { skill: 'c:h' } }, '/p/a.txt', 'k1')
  expect(await rail(ui, OWN)).toBe(0)
  expect(await rail(ui, GAP)).toBe(1)
  expect((await ui.find({ type: 'Text', text: /^✦$/ }))?.props.color).toBe('success')
  const name = await ui.find({ type: 'Text', text: /^h$/ })
  expect([name?.props.color, name?.props.bold]).toEqual(['#93b4e0', true])
})

for (const [name, output, corner] of [['a forked skill', forked, /^╰─$/], ['a background skill', { ...forked, background: true }, /^╰┄$/]] as const) {
  test(`${name} forks off the rail like an agent`, async ($, on) => {
    native(on)
    on('ui.render', { component: 'AssistantMessage' }, (_$, e) => ({ type: 'Text' as const, children: [e.props.text] }))
    await said($, 'm1')
    const ui = await mountRow($, 'Skill', output, { input: { skill: 's' } }, '/p/a.txt', 'k1')
    expect(await rail(ui, corner)).toBe(1)
  })
}

test('a background skill gets a solid finish row with its name', async ($, on) => {
  finished(on)
  on('ui.render', { component: 'AssistantMessage' }, (_$, e) => ({ type: 'Text' as const, children: [e.props.text] }))
  await said($, 'm1')
  const launch = await mountRow($, 'Skill', { ...forked, background: true }, { input: { skill: 'p:s' } }, '/p/a.txt', 'k1')
  const fin = await $.ui.mount({ plugin: 'folio', surface: 'terminal', component: 'UserMessage', requestId: 'n1',
    props: { text: 'n', origin: { kind: 'task-notification' }, isExpanded: false, task: { toolUseId: 'k1', status: 'completed', durationMs: 12_000 } }, viewport: VIEW })
  expect(await rail(fin, /^✦ done     s \(p\) in 12s$/)).toBe(1)
  expect(await rail(fin, /^╰─$/)).toBe(1)
  expect(await rail(launch, /^├┄$/)).toBe(1)
})

const nativeText = async (ui: any) => (await ui.find({ type: 'Text', text: 'native' }))?.text
const saidFirst = async ($: any, on: any) => {
  native(on)
  on('ui.render', { component: 'AssistantMessage' }, (_$, e) => ({ type: 'Text' as const, children: [e.props.text] }))
  await said($, 'a1')
}

test('a lone Bash command folds into one Ran row inside the rail, drops its output block, and opens on a press', async ($, on) => {
  await saidFirst($, on)
  const ui = await mountRow($, 'Bash', { stdout: 'x' }, { input: { command: 'ls' } }, '', 'b1')
  expect(await textOf(ui, 'fold:b1')).toBe('◼ Ran (1 command)')
  expect(await rail(ui, OWN)).toBe(1)
  const result = await $.ui.mount({ plugin: 'folio', surface: 'terminal', component: 'ToolResult', requestId: 'b1',
    props: { tool_use_id: 'b1', tool: 'Bash', output: { stdout: 'x' }, isErrored: false }, viewport: VIEW })
  expect((await result.find({ type: 'Text' }))?.text).toBeUndefined()
  await click(ui, 'fold:b1')
  expect(await textOf(ui, 'fold:b1')).toBe('◻ Ran (1 command)')
  expect(await treeOf(ui)).toEqual(['  └ ls'])
})

test('a lone errored Read folds inside the rail', async ($, on) => {
  await saidFirst($, on)
  const ui = await mountRow($, 'Read', 'Error: nope', { isErrored: true }, '/p/a.txt', 'r1')
  expect(await textOf(ui, 'fold:r1')).toBe('◼ Read (1 file) · 1 failed')
  expect(await rail(ui, OWN)).toBe(1)
})

test('a lone MCP call folds into one Called row, inside the rail', async ($, on) => {
  await saidFirst($, on)
  const ui = await mountRow($, 'mcp__srv__lookup', 'x', { input: { query: 'q' } }, '', 'm1')
  expect(await textOf(ui, 'fold:m1')).toBe('◼ Called (1 tool)')
  expect(await rail(ui, OWN)).toBe(1)
})

test('a lone errored Bash command folds with its failure', async ($, on) => {
  await saidFirst($, on)
  const ui = await mountRow($, 'Bash', { stderr: 'x' }, { input: { command: 'ls' }, isErrored: true }, '', 'b1')
  expect(await textOf(ui, 'fold:b1')).toBe('◼ Ran (1 command) · 1 failed')
})

test('off the fullscreen layout a lone Read keeps the native row', async ($, on) => {
  native(on)
  const ui = await mountRow($, 'Read', 'x', {}, '/p/a.txt', 'r1', { columns: 80, rows: 20, isFullscreen: false })
  expect(await nativeText(ui)).toBe('native')
})

test('an open fold shows a failed WebFetch error text', async ($, on) => {
  native(on)
  const first = await mountRow($, 'Read', 'x', {}, '/p/a.txt', 'r1')
  await mountRow($, 'WebFetch', 'Error: refused', { input: { url: 'https://x.y' }, isErrored: true }, '', 'w1')
  await click(first, 'fold:r1')
  const texts = (await first.findAll({ type: 'Text' })).map((x: any) => x.text)
  expect(texts).toContain('    refused')
})

test('an open fold shows a stopped task by its command', async ($, on) => {
  native(on)
  const first = await mountRow($, 'Read', 'x', {}, '/p/a.txt', 'r1')
  await mountRow($, 'TaskStop', stopped, { input: { task_id: 'b1' } }, '', 's1')
  expect(await textOf(first, 'r1')).toBe('◼ Read (1 file) · Stopped (1 task)')
  await click(first, 'fold:r1')
  const texts = (await first.findAll({ type: 'Text' })).map((x: any) => x.text)
  expect(texts).toContain('  └ sleep 9')
})

test('a failed lone SendMessage folds, and its reason shows when open, inside the rail', async ($, on) => {
  native(on)
  on('ui.render', { component: 'AssistantMessage' }, (_$, e) => ({ type: 'Text' as const, children: [e.props.text] }))
  await said($, 'a1')
  const ui = await mountRow($, 'SendMessage', 'No agent named nope', { isErrored: true, input: { to: 'nope', message: 'hi' } }, '', 'm1')
  expect(await rail(ui, GAP)).toBe(1)
  expect(await textOf(ui, 'fold:m1')).toBe('◼ Sent (1 message) · 1 failed')
  await click(ui, 'fold:m1')
  expect(await ui.find({ type: 'Text', text: '    No agent named nope' })).toBeDefined()
})

test('an open fold shows a sent message by its recipient and first line', async ($, on) => {
  native(on)
  const first = await mountRow($, 'Read', 'x', {}, '/p/a.txt', 'r1')
  await mountRow($, 'SendMessage', { success: true, message: 'Resuming agent nutmeg-owl' }, { input: { to: 'nutmeg-owl', message: 'Reply ok.\nNo tools.' } }, '', 'm1')
  expect(await textOf(first, 'r1')).toBe('◼ Read (1 file) · Sent (1 message)')
  await click(first, 'fold:r1')
  const texts = (await first.findAll({ type: 'Text' })).map((x: any) => x.text)
  expect(texts).toContain('  └ nutmeg-owl (Reply ok.)')
})

test('a session end closes the open section', async ($, on) => {
  native(on)
  on('session.end', () => ({ sessionId: 's1' }))
  on('ui.render', { component: 'UserMessage' }, () => ({ type: 'Text' as const, children: ['you'] }))
  await head($, 'h1')
  await $.session.end({ reason: 'clear' } as any)
  const fold = await twoReads($)
  expect(await rail(fold, /│/)).toBe(0)
})

test('a plugin prompt sent as the user heads a section after a clear', async ($, on) => {
  native(on)
  on('session.end', () => ({ sessionId: 's1' }))
  on('ui.render', { component: 'UserMessage' }, () => ({ type: 'Text' as const, children: ['you'] }))
  await $.session.end({ reason: 'clear' } as any)
  await $.ui.mount({ plugin: 'folio', surface: 'terminal', component: 'UserMessage', requestId: 'h1', viewport: VIEW,
    props: { text: 'go', origin: { kind: 'plugin', name: 'primer', asUser: true }, isExpanded: false } })
  const fold = await twoReads($)
  expect(await rail(fold, OWN)).toBe(1)
})

test('a plugin note not sent as the user heads no section', async ($, on) => {
  native(on)
  on('ui.render', { component: 'UserMessage' }, () => ({ type: 'Text' as const, children: ['note'] }))
  await $.ui.mount({ plugin: 'folio', surface: 'terminal', component: 'UserMessage', requestId: 'h1', viewport: VIEW,
    props: { text: 'note', origin: { kind: 'plugin', name: 'primer' }, isExpanded: false } })
  const fold = await twoReads($)
  expect(await rail(fold, /│/)).toBe(0)
})

test('hideEditDiff false keeps agent rows native', async ($, on) => {
  native(on)
  configured(on, { '/cfg/claudzilla.json': off })
  await $.session.start(start)
  expect(await drawn($, 'Agent', agentDone, { input: { description: 'Say hi' } })).toBe('native')
})

test('a notification the engine draws sits on the rail, so the agent row above it forks', async ($, on) => {
  native(on)
  on('ui.render', { component: 'AssistantMessage' }, (_$, e) => ({ type: 'Text' as const, children: [e.props.text] }))
  on('ui.render', { component: 'UserMessage' }, () => ({ type: 'Text' as const, children: ['note'] }))
  await said($, 'm1')
  const agent = await mountRow($, 'Agent', agentDone, { input: { description: 'Slow task' } }, '/p/a.txt', 'g1')
  await $.ui.mount({ plugin: 'folio', surface: 'terminal', component: 'UserMessage', requestId: 'n1', viewport: VIEW,
    props: { text: 'done', origin: { kind: 'task-notification' }, task: { toolUseId: 'none', status: 'completed' } } })
  await agent.unmount()
  const again = await mountRow($, 'Agent', agentDone, { input: { description: 'Slow task' } }, '/p/a.txt', 'g1')
  expect(await rail(again, /^├─$/)).toBe(1)
})

test('a lone Edit folds into an Edited header', async ($, on) => {
  native(on)
  expect(await textOf(await mountRow($, 'Edit', patch(' a', '-b', '-c', '+d'), {}, '/p/a.txt', 'e1'), 'e1')).toBe('◼ Edited (1 file)  +1 −2')
})

test('a lone Read folds into a Read header', async ($, on) => {
  native(on)
  expect(await textOf(await mountRow($, 'Read', 'x', {}, '/p/a.txt', 'r1'), 'r1')).toBe('◼ Read (1 file)')
})

test('an edit-only run folds into an Edited header', async ($, on) => {
  native(on)
  const first = await mountRow($, 'Edit', patch('-a', '+b'), {}, '/p/a.txt', 'e1')
  await mountRow($, 'Edit', patch('+c'), {}, '/p/b.txt', 'e2')
  expect(await textOf(first, 'e1')).toBe('◼ Edited (2 files)  +2 −1')
})

test('a 1-call group with a Bash write reads Ran and Edited', async ($, on) => {
  native(on)
  bashFs(on, { '/p/a.txt': 'a\n' }, files => (files['/p/a.txt'] = 'b\n'))
  await bash($, 'echo b > a.txt')
  expect(await groupOf($, [call('b1', 'Bash', { command: 'echo b > a.txt' })])).toBe('◼ Ran (1 command) · Edited (1 file)  +1 −1')
})

test('a reloaded 1-call group takes its counts from the engine diff', async ($, on) => {
  native(on)
  const bashEditDiff = { files: [{ filePath: '/p/a.txt', hunks: [{ oldStart: 1, oldLines: 1, newStart: 1, newLines: 3, lines: [' a', '+x', '+y'] }] }] }
  expect(await groupOf($, [call('b1', 'Bash', { command: './gen.sh' }, { output: { stdout: '', bashEditDiff } })])).toBe('◼ Ran (1 command) · Edited (1 file)  +2')
})

test("margin's intent call in a group counts for nothing", async ($, on) => {
  native(on)
  expect(await groupOf($, [call('i1', 'mcp__margin__intent', { now: 1 }), call('r1', 'Read', { file_path: '/p/a.txt' })])).toBe('◼ Read (1 file)')
})

test('a lone tool another plugin hides keeps the native row, not a Called fold', async ($, on) => {
  await saidFirst($, on)
  const ui = await mountRow($, 'mcp__primer__compact_draft', 'x', {}, '', 'p1')
  expect(await nativeText(ui)).toBe('native')
})

test('a tool another plugin hides counts for nothing in a group', async ($, on) => {
  native(on)
  expect(await groupOf($, [call('p1', 'mcp__primer__compact_draft', {}), call('r1', 'Read', { file_path: '/p/a.txt' })])).toBe('◼ Read (1 file)')
})

const hiddenCall = () => call('p1', 'mcp__primer__compact_draft', {})

test('a hidden tool row between two edits does not split their run', async ($, on) => {
  native(on)
  const first = await mountRow($, 'Edit', patch('+b'), {}, '/p/a.txt', 'e1')
  await mountRow($, 'mcp__primer__compact_draft', {}, {}, '/p/a.txt', 'p1')
  await mountRow($, 'Edit', patch('+c'), {}, '/p/b.txt', 'e2')
  expect(await textOf(first, 'e1')).toBe('◼ Edited (2 files)  +2')
})

test('a hidden tool row takes no place: the agent row before it keeps its corner', async ($, on) => {
  native(on)
  on('ui.render', { component: 'AssistantMessage' }, (_$, e) => ({ type: 'Text' as const, children: [e.props.text] }))
  await said($, 'a1')
  const agent = await mountRow($, 'Agent', agentDone, { input: { description: 'Slow task' } }, '/p/a.txt', 'g1')
  await mountRow($, 'mcp__primer__compact_draft', {}, {}, '/p/a.txt', 'p1')
  expect(await rail(agent, /^╰─$/)).toBe(1)
})

test('a group led by a hidden tool still owns the fold of what follows', async ($, on) => {
  native(on)
  const grp = await mountGroup($, 'c1', [hiddenCall(), call('r1', 'Read', { file_path: '/p/a.txt' })])
  await mountRow($, 'Edit', patch('+b'), {}, '/p/a.txt', 'e1')
  expect(await textOf(grp, 'c1')).toBe('◼ Read (1 file) · Edited (1 file)  +1')
})

test('a group led by a hidden tool between two edits joins their run', async ($, on) => {
  native(on)
  const first = await mountRow($, 'Edit', patch('+b'), {}, '/p/a.txt', 'e1')
  await mountGroup($, 'c1', [hiddenCall(), call('r1', 'Read', { file_path: '/p/a.txt' })])
  await mountRow($, 'Edit', patch('+c'), {}, '/p/b.txt', 'e2')
  expect(await textOf(first, 'e1')).toBe('◼ Edited (2 files) · Read (1 file)  +2')
})

const handoff = { origin: { kind: 'plugin', name: 'primer', asUser: true } }

const flat = (n: any): string => (typeof n === 'string' ? n : (n.children ?? []).map(flat).join(''))
const gaps = async (row: any) => {
  const root = await row.find({ type: 'Box' })
  return { marginTop: root.props.marginTop, gaps: root.children.filter((k: any) => k.type === 'Text' && flat(k) === '│').length }
}

test('the row after a one-image prompt paints its rail over the image row', async ($, on) => {
  native(on)
  nativePrompt(on)
  await prompt($, 'look [Image #2]')
  const row = await mountRow($, 'Read', 'x', {}, '/p/a.txt', 'r1')
  expect(await gaps(row)).toEqual({ marginTop: -1, gaps: 2 })
})

const failedResult = ($: any, tool: string, output: string, id: string) =>
  $.ui.mount({ plugin: 'folio', surface: 'terminal', component: 'ToolResult', requestId: id,
    props: { tool_use_id: id, tool, output, isErrored: true }, viewport: VIEW })

test('an Agent call with invalid input draws no row, so its result row takes the rail right under the card and gives ╭', async ($, on) => {
  native(on)
  nativePrompt(on)
  await prompt($, 'hi')
  const error = 'InputValidationError: name must start with a letter or digit'
  const row = await mountRow($, 'Agent', error, { isErrored: true, input: { description: 'Slow task', name: 'bashō' } }, '', 'g1')
  expect(await rail(row, /^│ ?$/)).toBe(0)
  const result = await failedResult($, 'Agent', error, 'g1')
  expect(await rail(result, /^│$/)).toBe(0)
  expect(await rail(result, /^│ $/)).toBe(1)
})

test('an invalid-input result row drawn before its call row gets the rail once the call row draws', async ($, on) => {
  native(on)
  nativePrompt(on)
  await prompt($, 'hi')
  const error = 'InputValidationError: name must start with a letter or digit'
  const result = await failedResult($, 'Agent', error, 'g1')
  await mountRow($, 'Agent', error, { isErrored: true, input: { description: 'Slow task', name: 'bashō' } }, '', 'g1')
  expect(await rail(result, /^│ $/)).toBe(1)
})

test('a failed Skill result row drawn before its call row, mid-turn, gets the rail once the call row draws', async ($, on) => {
  native(on)
  nativePrompt(on)
  await prompt($, 'hi')
  await mountRow($, 'Read', 'x', {}, '/p/a.txt', 'r1')
  const error = 'Error: Unknown skill: nope'
  const result = await failedResult($, 'Skill', error, 's1')
  await mountRow($, 'Skill', error, { isErrored: true, input: { skill: 'nope' } }, '', 's1')
  expect(await rail(result, /^│ $/)).toBe(1)
})

test('after an image prompt, an invalid-input result row still paints its rail over the image row', async ($, on) => {
  native(on)
  nativePrompt(on)
  await prompt($, 'look [Image #2]')
  const error = 'InputValidationError: name must start with a letter or digit'
  await mountRow($, 'Agent', error, { isErrored: true, input: { description: 'Slow task', name: 'bashō' } }, '', 'g1')
  const result = await failedResult($, 'Agent', error, 'g1')
  expect(await gaps(result)).toEqual({ marginTop: -1, gaps: 1 })
})

test('a failed Skill call keeps its native row and result row on the rail and gives ╭', async ($, on) => {
  native(on)
  nativePrompt(on)
  await prompt($, 'hi')
  const error = 'Error: Unknown skill: nope'
  const row = await mountRow($, 'Skill', error, { isErrored: true, input: { skill: 'nope' } }, '', 's1')
  // The engine draws a blank row above the call row's text.
  expect(await rail(row, /^│ \n│ $/)).toBe(1)
  const result = await failedResult($, 'Skill', error, 's1')
  expect(await rail(result, /^│$/)).toBe(0)
  expect(await rail(result, /^│ $/)).toBe(1)
})

test('two images: the row after paints over both', async ($, on) => {
  native(on)
  nativePrompt(on)
  await prompt($, 'a [Image #1] [Image #2]')
  const row = await mountRow($, 'Read', 'x', {}, '/p/a.txt', 'r1')
  expect(await gaps(row)).toEqual({ marginTop: -2, gaps: 3 })
})

const att = (type: string, extra: object = {}) => ({ type: 'attachment', uuid: `a-${type}`, attachment: { type, ...extra } })
for (const [name, text, rows, top, n] of [
  ['an @path file row', '@a.md look', [att('file')], -1, 2],
  ['an @path file row and an image', '@a.md look [Image #1]', [att('file')], -2, 3],
  ['a directory and a not-read mention', '@.git/ @b.md look', [att('directory'), att('at_mention_reference')], -2, 3],
  ['a skill listing update', 'hi', [att('skill_listing', { isInitial: false, skillCount: 1 })], -1, 2],
  ['a skill listing after request log rows', 'hi', [{ type: 'api-request-shape' }, { type: 'api-request-blob' }, att('skill_listing', { isInitial: false })], -1, 2],
  ['the first skill listing, which draws nothing', 'hi', [att('skill_listing', { isInitial: true })], undefined, 1],
  ['an agent listing update', 'hi', [att('agent_listing_delta', { isInitial: false, addedTypes: ['taster'], builtInPluginTypes: [] })], -1, 2],
  ['the first agent listing, which draws nothing', 'hi', [att('agent_listing_delta', { isInitial: true, addedTypes: ['taster'], builtInPluginTypes: [] })], undefined, 1],
  ['an agent listing of plugin types only, which draws nothing', 'hi', [att('agent_listing_delta', { isInitial: false, addedTypes: ['p:a'], builtInPluginTypes: ['p:a'] })], undefined, 1],
  ['an agent listing of a plugin type and a new type', 'hi', [att('agent_listing_delta', { isInitial: false, addedTypes: ['p:a', 'taster'], builtInPluginTypes: ['p:a'] })], -1, 2],
  ['hidden attachments', '@peer look', [att('hook_additional_context'), att('peer_mention'), att('date')], undefined, 1],
  ['a Stop hook error, which draws nothing', 'hi', [att('hook_blocking_error', { hookEvent: 'Stop' })], undefined, 1],
  ['an @path with no attachment row', '@a.md look', [], undefined, 1],
  ['a file row after the reply started', 'hi', [{ type: 'assistant', uuid: 'x1' }, att('file')], undefined, 1],
] as const) {
  test(`the row after a prompt with ${name} paints over ${n - 1} engine rows`, async ($, on) => {
    native(on)
    nativePrompt(on)
    mock.clock(on, { now: 0 })
    transcript(on, '/t/s.jsonl', [sentRow, ...rows])
    const card = await prompt($, text)
    await card.redraw()
    const row = await mountRow($, 'Read', 'x', {}, '/p/a.txt', 'r1')
    expect(await gaps(row)).toEqual({ marginTop: top, gaps: n })
  })
}

test('a joined row drawn before the transcript is read gets the count once it is, as after a reload', async ($, on) => {
  native(on)
  nativePrompt(on)
  mock.clock(on, { now: 0 })
  transcript(on, '/t/s.jsonl', [sentRow, att('file'), { type: 'assistant', uuid: 'x1' }])
  const card = await prompt($, '@a.md look')
  const row = await mountRow($, 'Read', 'x', {}, '/p/a.txt', 'r1')
  await card.redraw()
  await row.redraw()
  expect(await gaps(row)).toEqual({ marginTop: -1, gaps: 2 })
})

test('an attachment row written after the prompt row still counts', async ($, on) => {
  native(on)
  nativePrompt(on)
  mock.clock(on, { now: 0 })
  let file = JSON.stringify(sentRow) + '\n'
  on('session.info', () => ({ value: { transcriptPath: '/t/s.jsonl' } }))
  on('fs.read', (_: any, e: any) => ({ value: file.slice(e.offset ?? 0, (e.offset ?? 0) + (e.length ?? file.length)) }))
  const card = await prompt($, 'hi')
  await card.redraw()
  file += JSON.stringify({ parentUuid: sentRow.uuid, ...att('skill_listing', { isInitial: false }) }) + '\n'
  await card.redraw()
  await card.redraw()
  const row = await mountRow($, 'Read', 'x', {}, '/p/a.txt', 'r1')
  expect(await gaps(row)).toEqual({ marginTop: -1, gaps: 2 })
})

// The engine draws a tool hook's message as its own `⎿` row after the call: the next row paints the rail over it.
const hookSaid = (call: string, text: string) => [
  att('hook_system_message', { content: text, hookName: 'PostToolUse:Bash', hookEvent: 'PostToolUse', toolUseID: call }),
  { type: 'user', uuid: `res-${call}`, timestamp: '1970-01-01T00:00:00.000Z', message: { content: [{ type: 'tool_result', tool_use_id: call }] } },
]
const reply = ($: any, id = 'm1') => $.ui.mount({ plugin: 'folio', surface: 'terminal', component: 'AssistantMessage', requestId: id,
  props: { text: 'done', isFirstOfReply: true }, viewport: VIEW })
// `PostToolUse:Bash says: ` and 100 more characters: 2 lines at 80 columns.
const TWO = 'x '.repeat(50).trim()

test('the reply after a call with a hook message paints the rail over its wrapped lines', async ($, on) => {
  native(on)
  nativePrompt(on)
  on('ui.render', { component: 'AssistantMessage' }, (_$: any, e: any) => ({ type: 'Text' as const, children: [e.props.text] }))
  transcript(on, '/t/s.jsonl', [sentRow, ...hookSaid('r1', TWO)])
  await prompt($, 'hi')
  await mountRow($, 'Read', 'x', {}, '/p/a.txt', 'r1')
  const ui = await reply($)
  await ui.redraw()
  expect(await gaps(ui)).toEqual({ marginTop: -2, gaps: 2 })
})

// The engine draws `∷ Ran N stop hooks` and one `⎿  Stop hook says:` row per context entry between two replies.
const stopSummary = (ctx: string[]) => ({ type: 'system', subtype: 'stop_hook_summary', uuid: 'sum1', hookAdditionalContext: ctx })
const nextReply = async ($: any, on: any, rows: object[]) => {
  native(on)
  nativePrompt(on)
  on('ui.render', { component: 'AssistantMessage' }, (_$: any, e: any) => ({ type: 'Text' as const, children: [e.props.text] }))
  transcript(on, '/t/s.jsonl', [sentRow, { type: 'assistant', uuid: 'm1' }, ...rows])
  await prompt($, 'hi')
  await reply($, 'm1')
  const ui = await reply($, 'm2')
  await ui.redraw()
  return ui
}

test('the reply after stop hook rows paints the rail beside them and leaves the ∷ row bare', async ($, on) => {
  // `Stop hook says: ` and 100 more characters: 2 lines at 80 columns, plus the ∷ row.
  const ui = await nextReply($, on, [stopSummary([TWO]), { type: 'assistant', uuid: 'm2' }])
  const root = await ui.find({ type: 'Box' })
  expect(root.props.marginTop).toBe(-3)
  expect(root.children[0].type).toBe('Box')
  expect(root.children[0].props.height).toBe(1)
  expect(root.children.filter((k: any) => k.type === 'Text' && flat(k) === '│').length).toBe(2)
})

// Live on 2.1.346 a stop hook's context made Claude run a command first: a tool row, not a reply, came next.
const stopBash = [call('t1', 'Bash', { command: 'ls' })]
const toolRows: Record<string, ($: any) => Promise<any>> = {
  group: $ => mountGroup($, 'collapsed-t1', stopBash),
  lone: $ => mountRow($, 'Edit', patch('+b'), {}, '/p/a.txt', 't1'),
  // The engine re-keys a group once it ends: the new row's neighbour is the old row, not the reply.
  're-keyed group': async $ => (await mountGroup($, 'collapsed-t1', stopBash), mountGroup($, 'collapsed-m2', stopBash)),
}
for (const [kind, mountTool] of Object.entries(toolRows))
  test(`a ${kind} tool row after stop hook rows paints the rail beside them and leaves the ∷ row bare`, async ($, on) => {
    native(on)
    nativePrompt(on)
    on('ui.render', { component: 'AssistantMessage' }, (_$: any, e: any) => ({ type: 'Text' as const, children: [e.props.text] }))
    const use = { type: 'assistant', uuid: 'm2', message: { content: [{ type: 'tool_use', id: 't1', name: 'Bash', input: {} }] } }
    transcript(on, '/t/s.jsonl', [sentRow, { type: 'assistant', uuid: 'm1' }, stopSummary([TWO]), use])
    await prompt($, 'hi')
    await reply($, 'm1')
    const ui = await mountTool($)
    await ui.redraw()
    const root = await ui.find({ type: 'Box' })
    expect(root.props.marginTop).toBe(-3)
    expect(root.children[0].props.height).toBe(1)
    expect(root.children.filter((k: any) => k.type === 'Text' && flat(k) === '│').length).toBe(2)
  })

test('a group re-keyed with the hidden intent call first still paints the rail beside stop hook rows', async ($, on) => {
  // The engine groups margin's intent call with the next call once the group ends, as after a reload.
  native(on)
  nativePrompt(on)
  on('ui.render', { component: 'AssistantMessage' }, (_$: any, e: any) => ({ type: 'Text' as const, children: [e.props.text] }))
  const intent = { type: 'assistant', uuid: 'm2', message: { content: [{ type: 'tool_use', id: 'i1', name: 'mcp__margin__intent', input: {} }] } }
  const result = { type: 'user', uuid: 'u1', message: { content: [{ type: 'tool_result', tool_use_id: 'i1' }] } }
  const use = { type: 'assistant', uuid: 'm3', message: { content: [{ type: 'tool_use', id: 't1', name: 'Bash', input: {} }] } }
  transcript(on, '/t/s.jsonl', [sentRow, { type: 'assistant', uuid: 'm1' }, stopSummary([TWO]), intent, result, use])
  await prompt($, 'hi')
  await reply($, 'm1')
  await mountGroup($, 'collapsed-t1', stopBash)
  const ui = await mountGroup($, 'collapsed-m2', [call('i1', 'mcp__margin__intent', {}), ...stopBash])
  await ui.redraw()
  expect((await ui.find({ type: 'Box' })).props.marginTop).toBe(-3)
})

test('a tool row after the reply under stop hook rows paints no second rail: the reply took them', async ($, on) => {
  // The stop hook's context made Claude say a line, then run a command.
  native(on)
  nativePrompt(on)
  on('ui.render', { component: 'AssistantMessage' }, (_$: any, e: any) => ({ type: 'Text' as const, children: [e.props.text] }))
  const spoken = { type: 'assistant', uuid: 'm2', message: { content: [{ type: 'text', text: 'Running it.' }] } }
  const use = { type: 'assistant', uuid: 'm3', message: { content: [{ type: 'tool_use', id: 't1', name: 'Bash', input: {} }] } }
  transcript(on, '/t/s.jsonl', [sentRow, { type: 'assistant', uuid: 'm1' }, stopSummary([TWO]), spoken, use])
  await prompt($, 'hi')
  await reply($, 'm1')
  await (await reply($, 'm2')).redraw()
  const ui = await mountGroup($, 'collapsed-t1', stopBash)
  await ui.redraw()
  const root = await ui.find({ type: 'Box' })
  expect(root).toBeDefined()
  expect(root.props.marginTop ?? 0).toBeGreaterThanOrEqual(0)
})

test('on resume the group drawn without the intent call owns its run: it draws the fold and the stop rail', async ($, on) => {
  // Live on 2.1.346: before margin loads the engine groups its intent call with the next call; once loaded it draws
  // the intent call alone and regroups the rest, placed after the reply below.
  native(on)
  nativePrompt(on)
  on('ui.render', { component: 'AssistantMessage' }, (_$: any, e: any) => ({ type: 'Text' as const, children: [e.props.text] }))
  const intent = { type: 'assistant', uuid: 'm2', message: { content: [{ type: 'tool_use', id: 'i1', name: 'mcp__margin__intent', input: {} }] } }
  const result = { type: 'user', uuid: 'u1', message: { content: [{ type: 'tool_result', tool_use_id: 'i1' }] } }
  const use = { type: 'assistant', uuid: 'm3', message: { content: [{ type: 'tool_use', id: 't1', name: 'Bash', input: {} }] } }
  transcript(on, '/t/s.jsonl', [sentRow, { type: 'assistant', uuid: 'm1' }, stopSummary([TWO]), intent, result, use])
  await prompt($, 'hi')
  await reply($, 'm1')
  await mountGroup($, 'collapsed-m2', [call('i1', 'mcp__margin__intent', {}), ...stopBash])
  await reply($, 'm4')
  const ui = await mountGroup($, 'collapsed-m3', stopBash)
  await ui.redraw()
  expect((await ui.find({ type: 'Box' })).props.marginTop).toBe(-3)
  expect(await ui.find({ type: 'Client' })).toBeDefined()
})

test('a reply after a reply with no stop hook rows does not reach up, and its later draws read nothing', async ($, on) => {
  native(on)
  nativePrompt(on)
  on('ui.render', { component: 'AssistantMessage' }, (_$: any, e: any) => ({ type: 'Text' as const, children: [e.props.text] }))
  const file = chained([sentRow, { type: 'assistant', uuid: 'm1' }, stopSummary([]), { type: 'assistant', uuid: 'm2' }]).map(r => JSON.stringify(r)).join('\n') + '\n'
  let reads = 0
  on('session.info', () => ({ value: { transcriptPath: '/t/s.jsonl' } }))
  on('fs.read', (_: any, e: any) => (reads++, { value: file.slice(e.offset ?? 0, (e.offset ?? 0) + (e.length ?? file.length)) }))
  await prompt($, 'hi')
  await reply($, 'm1')
  const ui = await reply($, 'm2')
  await ui.redraw()
  expect(await ui.find({ type: 'Box' })).toBeUndefined()
  const once = reads
  for (let i = 0; i < 3; i++) await ui.redraw()
  expect(reads).toBe(once)
})

test('a reply drawn before its row is written reads again while the stop summary waits for it', async ($, on) => {
  // Live on 2.1.346 the reply's last draw came before its transcript row, so one read found nothing.
  native(on)
  nativePrompt(on)
  const clock = mock.clock(on, { now: 0 })
  on('ui.render', { component: 'AssistantMessage' }, (_$: any, e: any) => ({ type: 'Text' as const, children: [e.props.text] }))
  const rows = chained([sentRow, { type: 'assistant', uuid: 'm1' }, stopSummary([TWO]), { type: 'assistant', uuid: 'm2' }])
  const text = (n: number) => rows.slice(0, n).map(r => JSON.stringify(r)).join('\n') + '\n'
  let file = text(3)
  let reads = 0
  on('session.info', () => ({ value: { transcriptPath: '/t/s.jsonl' } }))
  on('fs.read', (_: any, e: any) => (reads++, { value: file.slice(e.offset ?? 0, (e.offset ?? 0) + (e.length ?? file.length)) }))
  await prompt($, 'hi')
  await reply($, 'm1')
  const ui = await reply($, 'm2')
  await ui.redraw()
  file = text(4)
  const before = reads
  await clock.advance(100)
  expect(reads).toBeGreaterThan(before)
  // No hand redraw: the retry's own redraw must bring the rail.
  expect((await ui.find({ type: 'Box' }))?.props.marginTop).toBe(-3)
})

test('a tool row paints no rail over hook rows: the engine draws them after the whole block of tool rows', async ($, on) => {
  native(on)
  nativePrompt(on)
  transcript(on, '/t/s.jsonl', [sentRow, ...hookSaid('r1', 'short')])
  await prompt($, 'hi')
  await mountRow($, 'Bash', 'x', { input: { command: 'ls' } }, '', 'r1')
  const row = await mountRow($, 'Read', 'x', {}, '/p/a.txt', 'r2')
  await row.redraw()
  expect((await row.find({ type: 'Box' }))?.props.marginTop).not.toBe(-1)
})

test('a finish row that starts its own run paints the rail over the hook rows above it', async ($, on) => {
  finished(on)
  on('tool.call', () => ({ result: { stdout: '', stderr: '' } }) as any)
  transcript(on, '/t/s.jsonl', [sentRow, ...hookSaid('r1', 'short')])
  await $.tool.call({ tool: 'Bash', tool_use_id: 's1', command: 'sleep 1', run_in_background: true } as any)
  await prompt($, 'hi')
  await mountRow($, 'Bash', 'x', { input: { command: 'ls' } }, '', 'r1')
  const fin = await finishRow($, 's1', { status: 'completed', durationMs: 1000 })
  await fin.redraw()
  expect((await fin.find({ type: 'Box' }))?.props.marginTop).toBe(-1)
})

test('a group that grew counts the hook rows of every call it holds now', async ($, on) => {
  native(on)
  nativePrompt(on)
  on('ui.render', { component: 'AssistantMessage' }, (_$: any, e: any) => ({ type: 'Text' as const, children: [e.props.text] }))
  transcript(on, '/t/s.jsonl', [sentRow, ...hookSaid('c2', 'short'), ...hookSaid('c3', 'short')])
  await prompt($, 'hi')
  const grp = await mountGroup($, 'g1', reads('c2', 'c3').slice(0, 1))
  await grp.redraw({ calls: reads('c2', 'c3'), isActive: false, isExpanded: false })
  const ui = await reply($)
  await ui.redraw()
  expect(await gaps(ui)).toEqual({ marginTop: -2, gaps: 2 })
})

test('a reply first drawn empty while it streams still paints over the hook rows above it', async ($, on) => {
  native(on)
  nativePrompt(on)
  on('ui.render', { component: 'AssistantMessage' }, (_$: any, e: any) => ({ type: 'Text' as const, children: [e.props.text] }))
  transcript(on, '/t/s.jsonl', [sentRow, ...hookSaid('r1', 'short')])
  await prompt($, 'hi')
  await mountRow($, 'Bash', 'x', { input: { command: 'ls' } }, '', 'r1')
  const ui = await $.ui.mount({ plugin: 'folio', surface: 'terminal', component: 'AssistantMessage', requestId: 'm1', props: { text: '', isFirstOfReply: true }, viewport: VIEW })
  await ui.redraw({ text: 'done', isFirstOfReply: true })
  await ui.redraw({ text: 'done', isFirstOfReply: true })
  expect((await ui.find({ type: 'Box' }))?.props.marginTop).toBe(-1)
})

test('the reply after a block of tool rows paints over the hook rows of every call in it, a re-keyed group once', async ($, on) => {
  native(on)
  nativePrompt(on)
  on('ui.render', { component: 'AssistantMessage' }, (_$: any, e: any) => ({ type: 'Text' as const, children: [e.props.text] }))
  transcript(on, '/t/s.jsonl', [sentRow, ...hookSaid('r1', 'short'), ...hookSaid('c2', 'short')])
  await prompt($, 'hi')
  await mountRow($, 'Bash', 'x', { input: { command: 'ls' } }, '', 'r1')
  await mountGroup($, 'g-live', reads('c2', 'c3'), { isActive: true })
  await mountGroup($, 'g-end', reads('c2', 'c3'))
  const ui = await reply($)
  await ui.redraw()
  expect(await gaps(ui)).toEqual({ marginTop: -2, gaps: 2 })
})

test('a message whose text comes late paints over no hook rows and leaves the next row its neighbour', async ($, on) => {
  native(on)
  nativePrompt(on)
  on('ui.render', { component: 'AssistantMessage' }, (_$: any, e: any) => ({ type: 'Text' as const, children: [e.props.text] }))
  transcript(on, '/t/s.jsonl', [sentRow, ...hookSaid('r1', 'short')])
  await prompt($, 'hi')
  const msg = await $.ui.mount({ plugin: 'folio', surface: 'terminal', component: 'AssistantMessage', requestId: 'm1', props: { text: '', isFirstOfReply: true }, viewport: VIEW })
  await mountRow($, 'Bash', 'x', { input: { command: 'ls' } }, '', 'r1')
  await msg.redraw({ text: 'late', isFirstOfReply: true })
  await msg.redraw({ text: 'late', isFirstOfReply: true })
  expect((await msg.find({ type: 'Box' }))?.props.marginTop).toBeUndefined()
  const ui = await reply($, 'm2')
  await ui.redraw()
  expect((await ui.find({ type: 'Box' }))?.props.marginTop).toBe(-1)
})

test('a call with no result yet reads the transcript once, not on every draw', async ($, on) => {
  native(on)
  nativePrompt(on)
  on('ui.render', { component: 'AssistantMessage' }, (_$: any, e: any) => ({ type: 'Text' as const, children: [e.props.text] }))
  const file = [sentRow, hookSaid('r1', 'short')[0]!].map(r => JSON.stringify(r)).join('\n') + '\n'
  let reads = 0
  on('session.info', () => ({ value: { transcriptPath: '/t/s.jsonl' } }))
  on('fs.read', (_: any, e: any) => { reads++; return { value: file.slice(e.offset ?? 0, (e.offset ?? 0) + (e.length ?? file.length)) } })
  await prompt($, 'hi')
  await mountRow($, 'Bash', 'x', { input: { command: 'ls' }, isRunning: true }, '', 'r1')
  const ui = await reply($)
  await ui.redraw()
  const after = reads
  await ui.redraw()
  await ui.redraw()
  expect(reads - after).toBeLessThanOrEqual(4)
  expect((await ui.find({ type: 'Box' }))?.props.marginTop).toBe(-1)
})

test('a call with no hook message leaves the next row alone', async ($, on) => {
  native(on)
  nativePrompt(on)
  on('ui.render', { component: 'AssistantMessage' }, (_$: any, e: any) => ({ type: 'Text' as const, children: [e.props.text] }))
  transcript(on, '/t/s.jsonl', [sentRow, hookSaid('r1', TWO)[1]!])
  await prompt($, 'hi')
  await mountRow($, 'Read', 'x', {}, '/p/a.txt', 'r1')
  const ui = await reply($)
  await ui.redraw()
  expect((await ui.find({ type: 'Box' }))?.props.marginTop).toBeUndefined()
})

// Live on 2.1.346: a Read that loads a folder's CLAUDE.md gets a `⎿ Loaded` row right under its own row, between tool rows.
const loaded = [
  { type: 'assistant', uuid: 'm1', message: { content: [{ type: 'tool_use', id: 'r1', name: 'Read', input: {} }] } },
  { type: 'user', uuid: 'res-r1', message: { content: [{ type: 'tool_result', tool_use_id: 'r1' }] } },
  // A hook row that draws nothing still passes the chain on.
  att('hook_success', { hookEvent: 'PostToolUse', toolUseID: 'r1' }),
  att('nested_memory', { path: '/p/sub/CLAUDE.md' }),
]
const afterLoad: Record<string, ($: any) => Promise<any>> = {
  group: $ => mountGroup($, 'collapsed-m2', [call('t2', 'Bash', { command: 'ls' })]),
  lone: $ => mountRow($, 'Edit', patch('+b'), {}, '/p/b.txt', 't2'),
  reply: $ => reply($, 'm2'),
}
for (const [kind, mountNext] of Object.entries(afterLoad))
  test(`a ${kind} row under a call's memory load row paints the rail over it`, async ($, on) => {
    native(on)
    nativePrompt(on)
    on('ui.render', { component: 'AssistantMessage' }, (_$: any, e: any) => ({ type: 'Text' as const, children: [e.props.text] }))
    transcript(on, '/t/s.jsonl', [sentRow, ...loaded])
    await prompt($, 'hi')
    await mountGroup($, 'collapsed-m1', [call('r1', 'Read', { file_path: '/p/a.txt' })])
    const ui = await mountNext($)
    await ui.redraw()
    expect(await gaps(ui)).toEqual({ marginTop: -1, gaps: 1 })
  })

test('a handoff quoting @a.md and [Image #1] paints over no engine rows: a plugin prompt expands neither', async ($, on) => {
  native(on)
  nativePrompt(on)
  await prompt($, '- You: see @a.md [Image #1]', 80, handoff)
  const row = await mountRow($, 'Read', 'x', {}, '/p/a.txt', 'r1')
  expect(await gaps(row)).toEqual({ marginTop: undefined, gaps: 1 })
})

test('a row after a plain prompt keeps one gap line and no negative margin', async ($, on) => {
  native(on)
  nativePrompt(on)
  await prompt($, 'hi')
  const row = await mountRow($, 'Read', 'x', {}, '/p/a.txt', 'r1')
  expect(await gaps(row)).toEqual({ marginTop: undefined, gaps: 1 })
})

test('a second framed row after an image prompt is unchanged', async ($, on) => {
  native(on)
  nativePrompt(on)
  await prompt($, 'look [Image #2]')
  await mountRow($, 'Read', 'x', {}, '/p/a.txt', 'r1')
  const second = await mountRow($, 'Read', 'x', {}, '/p/b.txt', 'r2')
  expect(await gaps(second)).toEqual({ marginTop: undefined, gaps: 0 })
})

test('a split reply and a reply whose text comes late draw the │ line once', async ($, on) => {
  native(on)
  nativePrompt(on)
  await prompt($, 'look [Image #2]')
  const empty = await said($, 'a0', '')
  await empty.unmount()
  const reply = await said($, 'a1', '━━━━\n\n**TL;DR** x\n\n──\n\nmore')
  expect(await replyGaps(reply)).toEqual({ marginTop: -1, bars: 1 })
})

test('a group the engine re-keys keeps the image overlay', async ($, on) => {
  native(on)
  nativePrompt(on)
  await prompt($, 'look [Image #2]')
  const live = await mountGroup($, 'collapsed-toolu_x000', [call('b1', 'Bash', { command: 'echo 1' }), call('b2', 'Bash', { command: 'echo 2' })])
  await live.unmount()
  const final = await mountGroup($, 'collapsed-uuid', [call('b1', 'Bash', { command: 'echo 1' }), call('b2', 'Bash', { command: 'echo 2' })])
  expect(await gaps(final)).toEqual({ marginTop: -1, gaps: 2 })
})

for (const [name, second, running] of [
  ['Bash call', call('b2', 'Bash', { command: 'echo 2' }), { isRunning: true }],
  ['failed Edit', call('b2', 'Edit', { file_path: '/x', old_string: 'a', new_string: 'b' }, { isErrored: true, output: 'boom' }), { isRunning: true, isErrored: false, output: undefined }],
] as const) {
  test(`a regrouped ${name} placed while its live group still draws leaves the image overlay on the visible fold`, async ($, on) => {
    native(on)
    nativePrompt(on)
    await prompt($, 'look [Image #2]')
    const first = call('b1', 'Bash', { command: 'false' }, { isErrored: true })
    const live = await mountGroup($, 'collapsed-toolu_b1', [first], { isActive: true })
    await live.unmount()
    const fold = await mountGroup($, 'collapsed-m1', [first])
    // The next reply's call draws in its live group, and its stored group is placed before that draw records the call.
    await Promise.all([mountGroup($, 'collapsed-toolu_b2', [{ ...second, ...running }], { isActive: true }), mountGroup($, 'collapsed-m2', [second])])
    expect(await gaps(fold)).toEqual({ marginTop: -1, gaps: 2 })
  })
}

test('a regrouped second read leaves the wrapped prompt rail on the visible fold', async ($, on) => {
  native(on)
  nativePrompt(on)
  mock.clock(on, { now: 0 })
  transcript(on, '/t/s.jsonl', [sentRow, att('hook_system_message', {
    hookName: 'UserPromptSubmit', hookEvent: 'UserPromptSubmit', content: 'alpha beta gamma delta '.repeat(9).trim(),
  })])
  const card = await prompt($, 'hi', 64)
  await card.redraw()
  const [a, b] = reads('r1', 'r2')
  const first = await mountGroup($, 'first', [a!], {}, 64)
  expect(await gaps(first)).toEqual({ marginTop: -4, gaps: 5 })
  const second = await mountGroup($, 'second-live', [b!], {}, 64)
  await second.unmount()
  const hidden = await mountGroup($, 'second-done', [b!], {}, 64)
  await first.redraw()
  expect(await gaps(first)).toEqual({ marginTop: -4, gaps: 5 })
  expect((await gaps(hidden)).gaps).toBe(0)
})

for (const [from, to, oldHeight, newHeight] of [[100, 66, 3, 5], [66, 100, 5, 3]] as const) {
  test(`a fold resizing from ${from} to ${to} paints the exact hook height before the card redraws`, async ($, on) => {
    native(on)
    nativePrompt(on)
    mock.clock(on, { now: 0 })
    transcript(on, '/t/s.jsonl', [sentRow, att('hook_system_message', {
      hookName: 'UserPromptSubmit', hookEvent: 'UserPromptSubmit', content: 'x '.repeat(120).trim(),
    }), { type: 'assistant', uuid: 'done' }])
    const fold = (columns: number) => mountGroup($, 'group', reads('r1', 'r2'), {}, columns)
    const card = await prompt($, 'hi', from)
    await card.redraw()
    const old = await fold(from)
    expect(await gaps(old)).toEqual({ marginTop: -oldHeight, gaps: oldHeight + 1 })
    await card.unmount()
    await old.unmount()
    const resized = await fold(to)
    expect(await gaps(resized)).toEqual({ marginTop: -newHeight, gaps: newHeight + 1 })
    await prompt($, 'hi', to)
    expect(await gaps(resized)).toEqual({ marginTop: -newHeight, gaps: newHeight + 1 })
  })
}

for (const [text, want] of [['look [Image #2]', [{ step: 'reply', prompt: 'p1', row: 'a1', imgs: 1 }]], ['hi', []]] as const) {
  test(`a reply after "${text}" traces ${want.length ? 'its join' : 'no reply join'}`, async ($, on) => {
    native(on)
    nativePrompt(on)
    on('ui.render', { component: 'AssistantMessage' }, (_$, e) => ({ type: 'Text' as const, children: [e.props.text] }))
    on('process.run', () => ({ value: { exitCode: 0, stdout: '', stderr: '', isStdoutTruncated: false, isStderrTruncated: false } }))
    const rows = sink(on, 'folio')
    await prompt($, text)
    await said($, 'a1')
    await $.session.end({ reason: 'other' })
    expect(rows().filter(r => r.event === 'folio.join' && r.data.step === 'reply').map(r => r.data)).toEqual(want)
  })
}

const replyGaps = async (reply: any) => {
  const root = await reply.find({ type: 'Box' })
  return { marginTop: root.props.marginTop, bars: root.children.filter((k: any) => k.type === 'Text' && flat(k) === '│').length }
}
for (const [name, text, top, bars] of [
  ['the reply after a one-image prompt paints │ over the image row', 'look [Image #2]', -1, 1],
  ['two images: the reply paints over both', 'a [Image #1] [Image #2]', -2, 2],
  ['a reply after a plain prompt is unchanged', 'hi', undefined, 0],
] as const) {
  test(name, async ($, on) => {
    native(on)
    nativePrompt(on)
    on('ui.render', { component: 'AssistantMessage' }, (_$, e) => ({ type: 'Text' as const, children: [e.props.text] }))
    await prompt($, text)
    const reply = await said($, 'a1')
    const root = await reply.find({ type: 'Box' }).catch(() => undefined)
    if (!bars) expect(root === undefined || (await replyGaps(reply)).bars === 0).toBe(true)
    else expect(await replyGaps(reply)).toEqual({ marginTop: top, bars })
  })
}

const onScreenReply = ($: any, id: string) => $.ui.mount({ plugin: 'folio', surface: 'terminal', component: 'AssistantMessage', requestId: id,
  props: { text: 'done', isFirstOfReply: true, onScreen: { first: 0, last: 1, of: 2 } }, viewport: VIEW })
// The rail is one width-1 Box that nets 0 rows: height n, marginTop top, marginBottom -(top + n).
const railBox = async (ui: any) => {
  const b = (await ui.findAll({ type: 'Box' })).find((x: any) => x.props.width === 1 && x.props.marginTop !== undefined)
  if (!b) return undefined
  const { height, marginTop: top, marginBottom, flexDirection } = b.props
  expect(flexDirection).toBe('column')
  expect(marginBottom).toBe(-(top + height))
  expect(b.children.filter((k: any) => k.type === 'Text' && flat(k) === '│').length).toBe(height)
  return { n: height as number, top: top as number }
}
const barsIn = async (ui: any, w?: number) => {
  const boxes = await ui.findAll({ type: 'Box' })
  return boxes.filter((b: any) => w === undefined || b.props.width === w)
    .reduce((n: number, b: any) => n + b.children.filter((k: any) => k.type === 'Text' && flat(k) === '│').length, 0)
}
for (const [name, want, setup] of [
  ['a card above', 1, async ($: any) => { await prompt($, 'hi') }],
  ['an open tool row above', 1, async ($: any) => { await prompt($, 'hi'); await mountRow($, 'Read', 'x', {}, '/p/a.txt', 'r1') }],
  ['a reply above', 1, async ($: any) => { await said($, 'a1') }],
  ['nothing above', 0, async () => {}],
  ['a slash command above', 0, async ($: any) => { await prompt($, '/foo') }],
] as const) {
  test(`the gap row above a reply draws │ for ${name}: ${want}`, async ($, on) => {
    native(on)
    nativePrompt(on)
    on('ui.render', { component: 'AssistantMessage' }, (_$, e) => ({ type: 'Text' as const, children: [e.props.text] }))
    await setup($, on)
    const ui = await onScreenReply($, name === 'a reply above' ? 'a2' : 'm1')
    expect((await railBox(ui))?.top).toBe(want ? 0 : 1)
  })
}

const monitorInput = { input: { description: 'CI checks', command: 'gh pr checks' } }
const monitorResult = ($: any, viewport: object = VIEW) =>
  $.ui.mount({ plugin: 'folio', surface: 'terminal', component: 'ToolResult', requestId: 'm1',
    props: { tool_use_id: 'm1', tool: 'Monitor', output: { taskId: 'k1', timeoutMs: 1000, persistent: false }, isErrored: false }, viewport })
// A Monitor event names no call; its last notification does, with a status.
const monitorEvent = ($: any, task: object = { id: 'k1' }, viewport: object = VIEW) =>
  $.ui.mount({ plugin: 'folio', surface: 'terminal', component: 'UserMessage', requestId: 'n1',
    props: { text: 'n', origin: { kind: 'task-notification' }, isExpanded: false, task }, viewport })

// A rail as tall as the engine's row, whose text may wrap: anchored to its top and bottom, and cut there.
const fitted = async (ui: any) => (await ui.findAll({ type: 'Box' })).filter(({ props: p, text }: any) =>
  p.position === 'absolute' && p.top === 0 && p.bottom === 0 && p.overflow === 'hidden' && /^│(\n│)+$/.test(text)).length

test('a Monitor call keeps its native row and result row on the rail and gives ╭', async ($, on) => {
  native(on)
  nativePrompt(on)
  await prompt($, 'hi')
  const row = await mountRow($, 'Monitor', { taskId: 'k1' }, monitorInput, '', 'm1')
  // The engine's row holds its own blank line above, so the rail adds no gap row.
  expect(await fitted(row)).toBe(1)
  expect(await rail(row, GAP)).toBe(0)
  const result = await monitorResult($)
  expect(await fitted(result)).toBe(1)
  expect(await rail(result, GAP)).toBe(0)
})

test('a failed Monitor call has one blank row above it, as a running one', async ($, on) => {
  native(on)
  nativePrompt(on)
  await prompt($, 'hi')
  const row = await mountRow($, 'Monitor', 'Error: no such command', { ...monitorInput, isErrored: true }, '', 'm1')
  expect(await fitted(row)).toBe(1)
  expect(await rail(row, GAP)).toBe(0)
})

test('a running Monitor call sits on the rail', async ($, on) => {
  native(on)
  nativePrompt(on)
  await prompt($, 'hi')
  const row = await mountRow($, 'Monitor', undefined, { ...monitorInput, isRunning: true }, '', 'm1')
  expect(await fitted(row)).toBe(1)
})

for (const [name, task] of [
  ['a Monitor event', { id: 'k1' }],
  ["a Monitor's last notification", { id: 'k1', toolUseId: 'm1', status: 'completed' }],
] as const) {
  test(`${name} keeps its native row on the rail`, async ($, on) => {
    native(on)
    nativePrompt(on)
    await prompt($, 'hi')
    await mountRow($, 'Monitor', { taskId: 'k1' }, monitorInput, '', 'm1')
    const row = await monitorEvent($, task)
    expect(await fitted(row)).toBe(1)
    expect(await rail(row, GAP)).toBe(0)
  })
}

test('the gap row above a reply draws │ for a Monitor event above', async ($, on) => {
  native(on)
  nativePrompt(on)
  on('ui.render', { component: 'AssistantMessage' }, (_$, e) => ({ type: 'Text' as const, children: [e.props.text] }))
  await prompt($, 'hi')
  await said($, 'a1')
  await monitorEvent($)
  expect((await railBox(await onScreenReply($, 'a2')))?.top).toBe(0)
})

test('Monitor rows off the fullscreen layout stay native', async ($, on) => {
  native(on)
  nativePrompt(on)
  const view = { columns: 80, rows: 20, isFullscreen: false }
  const rows = [await mountRow($, 'Monitor', { taskId: 'k1' }, monitorInput, '', 'm1', view), await monitorResult($, view), await monitorEvent($, { id: 'k1' }, view)]
  for (const row of rows) expect(await row.find({ type: 'Box' }).catch(() => undefined)).toBeUndefined()
})

test('after a reload, the gap row above a reply that is the first row drawn draws │', async ($, on) => {
  native(on)
  on('ui.render', { component: 'AssistantMessage' }, (_$, e) => ({ type: 'Text' as const, children: [e.props.text] }))
  on('session.messages', () => ({ value: [{ role: 'user', text: 'hi' }] }) as any)
  expect((await railBox(await onScreenReply($, 'm1')))?.top).toBe(0)
})

test('the gap row above a reply draws │ for a finish row above: 1', async ($, on) => {
  finished(on)
  nativePrompt(on)
  on('ui.render', { component: 'AssistantMessage' }, (_$, e) => ({ type: 'Text' as const, children: [e.props.text] }))
  on('tool.call', () => ({ result: { stdout: '', stderr: '' } }) as any)
  await $.tool.call({ tool: 'Bash', tool_use_id: 's1', command: 'sleep 1', run_in_background: true } as any)
  await prompt($, 'hi')
  await finishRow($, 's1', { status: 'completed', durationMs: 1000 })
  expect((await railBox(await onScreenReply($, 'm1')))?.top).toBe(0)
})

test('a placeholder row placed before a reply leaves its gap rail on the row above', async ($, on) => {
  native(on)
  nativePrompt(on)
  on('ui.render', { component: 'AssistantMessage' }, (_$, e) => ({ type: 'Text' as const, children: [e.props.text] }))
  await prompt($, 'hi')
  await mountRow($, 'Read', 'x', {}, '/p/a.txt', 'r1')
  // After a reload the engine's stand-in row for the typed command can draw before the reply above it.
  await $.ui.mount({ plugin: 'folio', surface: 'terminal', component: 'UserMessage', requestId: 'placeholder',
    props: { text: '/reload-plugins', origin: { kind: 'composer' } }, viewport: VIEW })
  const ui = await $.ui.mount({ plugin: 'folio', surface: 'terminal', component: 'AssistantMessage', requestId: 'm1',
    props: { text: `${'━'.repeat(20)}\n\n**TL;DR:** done`, isFirstOfReply: true, onScreen: { first: 0, last: 5, of: 6 } }, viewport: VIEW })
  expect((await railBox(ui))?.top).toBe(0)
})

test('a reply with no known row count draws no gap rail', async ($, on) => {
  native(on)
  nativePrompt(on)
  on('ui.render', { component: 'AssistantMessage' }, (_$, e) => ({ type: 'Text' as const, children: [e.props.text] }))
  await prompt($, 'hi')
  expect(await barsIn(await said($, 'a1'))).toBe(0)
})

const replyAt = ($: any, id: string, onScreen: any, columns = 80, props: any = {}) => $.ui.mount({ plugin: 'folio', surface: 'terminal', component: 'AssistantMessage', requestId: id,
  props: { text: 'done', isFirstOfReply: true, onScreen, ...props }, viewport: { ...VIEW, columns } })
const below = async (ui: any) => (await railBox(ui))?.n ?? 0
const onScr = (of: number) => ({ first: 0, last: of - 1, of })
const railSetup = (on: any) => {
  native(on)
  nativePrompt(on)
  on('ui.render', { component: 'AssistantMessage' }, (_$: any, e: any) => ({ type: 'Text' as const, children: [e.props.text] }))
}

test('with no gap the rail starts under ●: of 4 gives 3 from row 1', async ($, on) => {
  railSetup(on)
  expect(await railBox(await replyAt($, 'a1', onScr(4)))).toEqual({ n: 3, top: 1 })
})

test("a reply framed by rules, with a gap, anchors the rail at row 0 and runs to the reply's last row", async ($, on) => {
  railSetup(on)
  await prompt($, 'hi')
  const ui = await replyAt($, 'a1', onScr(10), 80, { text: '━━━━\n\nbody\n\n━━━━' })
  expect(await railBox(ui)).toEqual({ n: 10, top: 0 })
})

test('a reply with a leading rule and no gap starts the rail at row 2 * lead + 1', async ($, on) => {
  railSetup(on)
  const ui = await replyAt($, 'a1', onScr(10), 80, { text: '━━━━\n\nbody' })
  expect(await railBox(ui)).toEqual({ n: 7, top: 3 })
})

test('a reply after a summary row gets a gap', async ($, on) => {
  railSetup(on)
  await replyAt($, 'a0', onScr(4), 80, { isSummary: true })
  expect(await railBox(await replyAt($, 'a1', onScr(4)))).toEqual({ n: 4, top: 0 })
})

for (const [name, component, props] of breakRows) {
  test(`a reply under ${name} gets a second blank line, with no rail up into it`, async ($, on) => {
    railSetup(on)
    await replyAt($, 'a0', onScr(4))
    await breakRow($, component, props)
    const ui = await replyAt($, 'a1', onScr(4))
    expect(await railBox(ui)).toEqual({ n: 3, top: 1 })
    expect((await ui.find({ type: 'Box' }))?.props.marginTop).toBe(1)
  })
}

test('the rail Box is the first child of its wrapper, before the reply tree', async ($, on) => {
  railSetup(on)
  const ui = await replyAt($, 'a1', onScr(4))
  const wrap = await ui.find({ type: 'Box', props: { flexDirection: 'column' } })
  expect(wrap.children[0].props.width).toBe(1)
  expect(wrap.children[0].props.marginTop).toBe(1)
})

test('a reply drawn with onScreen null reads its row count from the cache', async ($, on) => {
  railSetup(on)
  await prompt($, 'hi')
  const first = await replyAt($, 'a1', onScr(4))
  expect(await below(first)).toBe(4)
  await first.unmount()
  const again = await replyAt($, 'a1', null)
  expect(await railBox(again)).toEqual({ n: 4, top: 0 })
})

test('the row count is cached per width: a new width draws nothing until it is known', async ($, on) => {
  railSetup(on)
  await replyAt($, 'a1', onScr(4), 80).then((u: any) => u.unmount())
  const blind = await replyAt($, 'a1', null, 44)
  expect(await below(blind)).toBe(0)
  await blind.unmount()
  expect(await below(await replyAt($, 'a1', onScr(4), 44))).toBe(3)
})

test('a fresh onScreen overwrites the cached row count', async ($, on) => {
  railSetup(on)
  await replyAt($, 'a1', onScr(4)).then((u: any) => u.unmount())
  expect(await below(await replyAt($, 'a1', onScr(6)))).toBe(5)
})

test('reach rows do not come off the rail: it is of long under hook rows', async ($, on) => {
  native(on)
  nativePrompt(on)
  on('ui.render', { component: 'AssistantMessage' }, (_$: any, e: any) => ({ type: 'Text' as const, children: [e.props.text] }))
  transcript(on, '/t/s.jsonl', [sentRow, ...hookSaid('r1', TWO)])
  await prompt($, 'hi')
  await mountRow($, 'Read', 'x', {}, '/p/a.txt', 'r1')
  const ui = await replyAt($, 'm1', onScr(6))
  await ui.redraw()
  expect(await below(ui)).toBe(6)
})

test('each reply keeps its own row count for its rail', async ($, on) => {
  railSetup(on)
  await prompt($, 'hi')
  const a1 = await replyAt($, 'a1', onScr(4))
  await mountRow($, 'Read', 'x', {}, '/p/a.txt', 'r1')
  const a2 = await replyAt($, 'a2', onScr(6))
  expect(await below(a1)).toBe(4)
  expect(await below(a2)).toBe(6)
})

test('no rail beside text for {"isFirstOfReply":false}', async ($, on) => {
  railSetup(on)
  expect(await below(await replyAt($, 'a1', onScr(4), 80, { isFirstOfReply: false }))).toBe(0)
})

test('a summary block gets the rail beside its text', async ($, on) => {
  railSetup(on)
  expect(await railBox(await replyAt($, 'a1', onScr(4), 80, { isSummary: true }))).toEqual({ n: 3, top: 1 })
})

test('outside fullscreen the reply text has no rail', async ($, on) => {
  railSetup(on)
  const ui = await $.ui.mount({ plugin: 'folio', surface: 'terminal', component: 'AssistantMessage', requestId: 'a1',
    props: { text: 'done', isFirstOfReply: true, onScreen: onScr(4) }, viewport: { columns: 80, rows: 20, isFullscreen: false } })
  expect(await below(ui)).toBe(0)
})

test('an image prompt reply holds the reach bar and a rail of its own rows', async ($, on) => {
  native(on)
  nativePrompt(on)
  on('ui.render', { component: 'AssistantMessage' }, (_$, e) => ({ type: 'Text' as const, children: [e.props.text] }))
  await prompt($, 'look [Image #2]')
  const ui = await onScreenReply($, 'a1')
  expect(await barsIn(ui)).toBe(3)
  expect(await barsIn(ui, 1)).toBe(2)
})

// The main turn's next model requests: prompts queued before one count as delivered into the turn.
const mainSteps = ($: any, on: any) => {
  on('turn.step', async function* (_: any, e: any) { return { turnId: e.turnId, index: e.index, answer: '', toolUses: [] } } as any)
  let index = 0
  return async () => { for await (const _ of $.turn.step({ turnId: 't1', index: index++, model: 'm', messageCount: 1 } as any)); }
}

test('a row after a group that swallowed a lone ToolSearch row and a folded row still draws', async ($, on) => {
  native(on)
  nativePrompt(on)
  await prompt($, 'hi')
  await mountRow($, 'ToolSearch', 'x', { input: { query: 'select:a' } }, '', 'ts1')
  await mountRow($, 'mcp__a__b', {}, { input: {} }, '', 'm1')
  await mountGroup($, 'g1', [call('ts1', 'ToolSearch', { query: 'select:a' }), call('m1', 'mcp__a__b', {})])
  const later = await mountRow($, 'Read', 'x', {}, '/p/a.txt', 'r1')
  expect(await textOf(later, 'r1')).toContain('Read')
})

test('an agent row forks once a row drawn above a waiting queued prompt joins its section', async ($, on) => {
  native(on)
  on('ui.render', { component: 'AssistantMessage' }, (_$, e) => ({ type: 'Text' as const, children: [e.props.text] }))
  on('prompt.submit', (_$: any, e: any) => ({ text: e.text }))
  const step = mainSteps($, on)
  await step()
  await said($, 'a1')
  const agent = await mountRow($, 'Agent', agentDone, { input: { description: 'Slow task' } }, '/p/a.txt', 'g1')
  await $.prompt.submit({ text: 'oke', turnId: 't1' } as any)
  await $.ui.mount({ plugin: 'folio', surface: 'terminal', component: 'UserMessage', requestId: 'q1', props: { text: 'oke', origin: { kind: 'composer' } }, viewport: VIEW })
  await mountRow($, 'Read', 'x', {}, '/p/a.txt', 'r1')
  expect(await rail(agent, /^├─$/)).toBe(1)
})

test('a reply whose text lands after the tool row below it draws │ on its gap row', async ($, on) => {
  native(on)
  nativePrompt(on)
  on('ui.render', { component: 'AssistantMessage' }, (_$, e) => ({ type: 'Text' as const, children: [e.props.text] }))
  await prompt($, 'hi')
  await mountRow($, 'Write', 'x', {}, '/p/a.txt', 'r1')
  const empty = await said($, 'm1', '')
  await mountRow($, 'Read', 'x', {}, '/p/b.txt', 'r2')
  await empty.unmount()
  expect((await railBox(await onScreenReply($, 'm1')))?.top).toBe(0)
})

test("a group of margin's hidden intent and one failed call folds with the denial's reason", async ($, on) => {
  native(on)
  const denied = 'Permission to use Bash has been denied because Claude Code is running in don\'t ask mode.\nIMPORTANT: stop.'
  const ui = await group($, [call('i1', 'mcp__margin__intent', {}, { output: 'ok' }), call('b1', 'Bash', { command: 'cat x' }, { isErrored: true, output: denied })])
  expect(await textOf(ui, `fold:g${groups}`)).toBe('◼ Ran (1 command) · 1 failed')
  await click(ui, `fold:g${groups}`)
  expect(await ui.find({ type: 'Text', text: "    Permission to use Bash has been denied because Claude Code is running in don't ask mode." })).toBeDefined()
  expect(await ui.find({ type: 'Text', text: '    … +1 lines' })).toBeDefined()
})

test("a failed call drawn on its own, then regrouped with margin's hidden intent, keeps its fold", async ($, on) => {
  native(on)
  const denied = 'Permission to use Bash has been denied because Claude Code is running in don\'t ask mode.\nIMPORTANT: stop.'
  const b1 = call('b1', 'Bash', { command: 'cat x' }, { isErrored: true, output: denied })
  await useRow($, b1)
  const ui = await group($, [call('i1', 'mcp__margin__intent', {}, { output: 'ok' }), b1])
  expect(await textOf(ui, `fold:g${groups}`)).toBe('◼ Ran (1 command) · 1 failed')
})

test('a group with one failed call among others still folds with its count', async ($, on) => {
  native(on)
  expect(await groupOf($, [call('r1', 'Read', { file_path: '/p/a.txt' }), call('b1', 'Bash', { command: 'false' }, { isErrored: true, output: { stderr: 'x' } })]))
    .toBe('◼ Read (1 file) · Ran (1 command) · 1 failed')
})

test('a failed row keeps `failed` on screen under a long command, and wraps a long error to 3 rows', async ($, on) => {
  native(on)
  const command = `npm run build -- --filter ${'x'.repeat(120)}`
  const ui = await mountRow($, 'Bash', { stderr: 'y '.repeat(400) }, { input: { command }, isErrored: true }, '', 'b1', { ...VIEW, isFullscreen: false })
  const title = (await ui.find({ type: 'Text', text: /^● Bash/ }))?.text ?? ''
  expect(title.endsWith('…)  failed')).toBe(true)
  expect(title.length).toBeLessThanOrEqual(78)
  const rows = (await ui.findAll({ type: 'Text' })).filter((t: any) => t.props?.color === 'error' && !['●', 'failed'].includes(t.text)).map((t: any) => t.text)
  expect(rows.length).toBe(4)
  expect(rows.slice(0, 3).every((r: string) => r.length <= 74)).toBe(true)
  expect(rows[3]).toMatch(/^… \+\d+ lines$/)
})

test('a denial that names the command shows only its reason', async ($, on) => {
  native(on)
  const ui = await mountRow($, 'Bash', 'Permission to use Bash with command rm x has been denied.\nIMPORTANT: stop.', { input: { command: 'rm x' }, isErrored: true }, '', 'b1', { ...VIEW, isFullscreen: false })
  expect(await ui.find({ type: 'Text', text: 'Permission to use Bash with command rm x has been denied.' })).toBeDefined()
  expect(await ui.find({ type: 'Text', text: '… +1 lines' })).toBeDefined()
})

test('a wrapped refusal keeps the native row', async ($, on) => {
  native(on)
  expect(await drawn($, 'Edit', "<tool_use_error>The user doesn't want to proceed with this tool use.</tool_use_error>", { isErrored: true })).toBe('native')
})

const SAMPLE = `@@ -40,4 +40,4 @@ function check(token)
 const exp = token.exp
-if (now < exp) {
+if (now <= exp) {
   return true
 }
@@ -12,3 +12,4 @@ const defaults = {
   timeout: 5,
-  retries: 1,
+  retries: 3,
+  backoff: 'exponential',
   // keep the default
@@ -20,1 +21,1 @@ ## Test
-Run the fast tests first, then lint.
+Run the full suite first, then lint.
@@ -88,2 +89,4 @@
 ## Install
+Run \`./install.sh\` from the clone root.
+It links \`~/.claude\` into the clone.
@@ -3,1 +3,1 @@ # Title
-A plugin that draws tables in the chat.
+Folio redraws chat rows: tables, code cards, folds and diffs.`
const fence = (body: string) => '```diff\n' + body + '\n```'
const mountDiff = ($: any, requestId: string, text: string, columns: number) =>
  $.ui.mount({ plugin: 'folio', surface: 'terminal', component: 'AssistantMessage', requestId, props: { text, isFirstOfReply: true }, viewport: { columns, rows: 20 } })
const count = async (ui: any, { text, ...props }: { text?: string; [k: string]: unknown }) =>
  (await ui.findAll({ type: 'Text' })).filter((x: any) => (text === undefined || x.text === text) && Object.entries(props).every(([k, v]) => x.props[k] === v)).length

test('a diff fence at 140 columns draws 4 pairs and 1 one-sided card', async ($, on) => {
  const ui = await mountDiff($, 'd1', fence(SAMPLE), 140)
  expect(await count(ui, { text: 'Before', bold: true })).toBe(4)
  expect(await count(ui, { text: 'After', bold: true })).toBe(5)
  expect(await count(ui, { text: ' → ' })).toBe(4)
  expect(await count(ui, { backgroundColor: 'diffRemovedWord' })).toBe(4)
  expect(await count(ui, { backgroundColor: 'diffAddedWord' })).toBe(7)
  expect(await count(ui, { color: '#808286' })).toBe(4)
  expect(await count(ui, { color: 'promptBorder' })).toBeGreaterThan(0)
  expect((await ui.findAll({ type: 'Box' })).filter((b: any) => b.props.marginTop === 1)).toHaveLength(5)
})
const copyKeys = async (ui: any) => (await ui.findAll({ type: 'Button' })).map((b: any) => b.props.key).filter((k: string) => k.startsWith('copy:'))
test('each diff card has its own Copy, hidden until hover, that copies its side', async ($, on) => {
  const w = fenced(on)
  const ui = await mountDiff($, 'd2', fence(SAMPLE), 140)
  const sides = ['0:l', '0:r', '1:l', '1:r', '2:l', '2:r', '3:r', '4:l', '4:r']
  expect(await copyKeys(ui)).toEqual(sides.map(s => `copy:d2:0:${s}`))
  // The test tree carries no hover props, so the reveal on hover is checked live.
  expect((await ui.findAll({ type: 'Box' })).filter((b: any) => b.props.display === 'none' && b.children.some((c: any) => c.type === 'Button'))).toHaveLength(9)
  for (const s of ['0:l', '0:r', '3:r']) await ui.press({ key: `copy:d2:0:${s}` })
  expect(w.copied).toEqual([
    'const exp = token.exp\nif (now < exp) {\n  return true\n}',
    'const exp = token.exp\nif (now <= exp) {\n  return true\n}',
    '## Install\nRun `./install.sh` from the clone root.\nIt links `~/.claude` into the clone.',
  ])
})
test('at 80 columns each stacked card copies its own side', async ($, on) => {
  const w = fenced(on)
  const ui = await mountDiff($, 'd8', fence(SAMPLE), 80)
  const sides = ['0:l', '0:r', '1:l', '1:r', '2:l', '2:r', '3:r', '4:l', '4:r']
  expect(await copyKeys(ui)).toEqual(sides.map(s => `copy:d8:0:${s}`))
  await ui.press({ key: 'copy:d8:0:0:l' })
  expect(w.copied).toEqual(['const exp = token.exp\nif (now < exp) {\n  return true\n}'])
})
test('a tab draws as 2 spaces, and Copy keeps the tab', async ($, on) => {
  const w = fenced(on)
  const ui = await mountDiff($, 'd11', fence('-\tfoo()\n+\tbar()'), 140)
  expect((await ui.findAll({ type: 'Text' })).some((x: any) => x.text.includes('\t'))).toBe(false)
  expect((await ui.findAll({ type: 'Text' })).some((x: any) => x.text.startsWith('  bar()'))).toBe(true)
  await ui.press({ key: 'copy:d11:0:0:r' })
  expect(w.copied).toEqual(['\tbar()'])
})
test('a diff card ends its top edge with no gap', async ($, on) => {
  const ui = await mountDiff($, 'd9', fence(SAMPLE), 140)
  expect(await count(ui, { text: ' ─╮' })).toBe(0)
  expect(await count(ui, { text: '─╮' })).toBe(9)
})
test('diff card lines take the default colour, as reply text does', async ($, on) => {
  const ui = await mountDiff($, 'd10', fence(SAMPLE), 140)
  expect(await count(ui, { wrap: 'truncate-end', color: 'text' })).toBe(0)
})
test('at 80 columns a hunk draws Before above After, joined by a down arrow', async ($, on) => {
  const ui = await mountDiff($, 'd3', fence(SAMPLE), 80)
  expect(await count(ui, { text: 'Before', bold: true })).toBe(4)
  expect(await count(ui, { text: 'After', bold: true })).toBe(5)
  expect(await count(ui, { text: '↓', color: 'promptBorder' })).toBe(4)
  expect(await count(ui, { text: ' → ' })).toBe(0)
  expect(await count(ui, { text: '- ' })).toBe(0)
  expect(await count(ui, { backgroundColor: 'diffRemovedWord' })).toBe(4)
  expect(await count(ui, { backgroundColor: 'diffAddedWord' })).toBe(7)
  expect(await count(ui, { text: '## Test', color: '#808286' })).toBe(1)
})
test('a box-drawing line too wide for its side card stacks the hunk', async ($, on) => {
  const art = (n: number) => '└' + '─'.repeat(n - 2) + '┘'
  const ui = await mountDiff($, 'd14', fence(`-${art(69)}\n+${art(70)}`), 108)
  expect(await count(ui, { text: '↓', color: 'promptBorder' })).toBe(1)
  expect(await count(ui, { text: ' → ' })).toBe(0)
  expect(await diffRowsOf(ui, '─')).toHaveLength(2)
})
test('a headerless fence draws one pair', async ($, on) => {
  const ui = await mountDiff($, 'd4', fence('-  timeout: 5\n+  timeout: 10\n   retries: 3'), 140)
  expect(await count(ui, { text: 'Before', bold: true })).toBe(1)
  expect(await count(ui, { text: 'After', bold: true })).toBe(1)
  expect(await count(ui, { text: ' → ' })).toBe(1)
})
test('a diff fence with a quote line keeps the code card', async ($, on) => {
  fenced(on)
  const ui = await mountDiff($, 'd5', fence('> note\n-a\n+b'), 140)
  expect(await count(ui, { text: 'Before' })).toBe(0)
  expect((await ui.findAll({ type: 'Button' })).map((b: any) => b.props.key)).toContain('copy:d5:0')
})
test('a diff fence followed by text gives the text no bullet', async ($, on) => {
  const firsts: boolean[] = []
  on('ui.render', { component: 'AssistantMessage' }, (_$: any, e: any) => { firsts.push(e.props.isFirstOfReply); return { type: 'Text' as const, children: [e.props.text] } })
  await mountDiff($, 'd6', fence('-a\n+b') + '\n\nafter', 140)
  expect(firsts).toEqual([false])
})
const LONG = Array.from({ length: 40 }, (_, i) => `w${i}`).join(' ')
const diffRowsOf = async (ui: any, word: string) =>
  (await ui.findAll({ type: 'Text' })).filter((x: any) => x.props.wrap === 'truncate-end' && x.text.includes(word)).map((x: any) => x.text as string)
test('a line wider than its card wraps, the shading follows it, and the other side pads to its height', async ($, on) => {
  const ui = await mountDiff($, 'd7', fence('-' + LONG + '\n+y'), 140)
  const rows = await diffRowsOf(ui, 'w')
  // 140 columns leave 62 cells inside the Before card.
  expect(rows).toHaveLength(3)
  expect(rows.every(r => r.length <= 62)).toBe(true)
  expect(rows.join('')).toBe(LONG)
  expect(await count(ui, { backgroundColor: 'diffRemovedWord' })).toBe(3)
  // The space a row breaks at stays plain, so shading never ends in a blank cell.
  expect((await ui.findAll({ type: 'Text' })).filter((x: any) => x.props.backgroundColor && x.text.endsWith(' '))).toHaveLength(0)
  expect(await count(ui, { text: ' → ' })).toBe(1)
  expect(await count(ui, { text: '│ ' })).toBe(6)
})
test('a stacked line wraps inside its full-width card', async ($, on) => {
  const ui = await mountDiff($, 'd12', fence('-' + LONG + '\n+y'), 80)
  const rows = await diffRowsOf(ui, 'w')
  // 80 columns leave 72 cells inside a stacked card.
  expect(rows).toHaveLength(3)
  expect(rows.every(r => r.length <= 72)).toBe(true)
  expect(rows.join('')).toBe(LONG)
})
test('a pair draws one arrow, on its middle row', async ($, on) => {
  const ui = await mountDiff($, 'd13', fence(' keep1\n-old1\n+new1\n keep2\n-old2\n+new2\n keep3'), 140)
  expect(await count(ui, { text: ' → ' })).toBe(1)
  // keep2 is row 2 of 5 and no changed line, so a per-line arrow would miss it.
  const arrowRows = (await ui.findAll({ type: 'Box' })).filter((b: any) => b.text.includes(' → ') && b.text.includes('│'))
  expect(arrowRows.length).toBeGreaterThan(0)
  expect(arrowRows.every((b: any) => b.text.includes('keep2'))).toBe(true)
})

const engineTurn = (on: any) => on('ui.render', { component: 'TurnDuration' }, () => ({ type: 'Text' as const, children: ['engine line'] }))
const mountTurn = ($: any, id: string, props: object, viewport: object = VIEW) =>
  $.ui.mount({ plugin: 'folio', surface: 'terminal', component: 'TurnDuration', requestId: id, props: { word: 'Crunched', durationMs: 89000, ...props }, viewport })

test("the turn line closes the reply rail, with the transcript's done time", async ($, on) => {
  engineTurn(on)
  const at = Date.parse('2026-12-12T19:48:37Z')
  transcript(on, '/t/s.jsonl', [{ type: 'system', subtype: 'turn_duration', uuid: 't1', timestamp: new Date(at).toISOString(), durationMs: 89000 }])
  const ui = await mountTurn($, 't1', {})
  expect(await ui.find({ type: 'Text', text: `✻ Crunched for 1m 29s · done ${doneAt(at)} ` })).toBeDefined()
  expect(await ui.find({ type: 'Text', text: '╰─ ' })).toBeDefined()
  expect(await ui.find({ type: 'Text', text: 'engine line' })).toBeUndefined()
})

test('a waiting turn line ends the rail and counts what it waits on', async ($, on) => {
  engineTurn(on)
  const agents = [{ id: 'a1', agentType: 'general-purpose' }, { id: 'a2', agentType: 'taster' }]
  const ui = await mountTurn($, 'q1', { waitingFor: { agents, workflows: 1 } })
  expect(await ui.find({ type: 'Text', text: 'engine line' })).toBeUndefined()
  expect((await ui.find({ type: 'Text', text: '╰┄' }))?.props.color).toBe('promptBorder')
  expect((await ui.find({ type: 'Text', text: '◌' }))?.props.color).toBe('claude')
  for (const n of ['2', '1']) {
    const count = await ui.find({ type: 'Text', text: n })
    expect([count?.props.color, count?.props.bold]).toEqual(['claude', true])
  }
  expect((await ui.findAll({ type: 'Box' })).some((b: any) => b.text.startsWith('╰┄◌ Waiting on 2 agents + 1 workflow ┄'))).toBe(true)
  const one = await mountTurn($, 'q2', { waitingFor: { agents: [agents[0]], workflows: 0 } })
  expect((await one.findAll({ type: 'Box' })).some((b: any) => b.text.startsWith('╰┄◌ Waiting on 1 agent ┄'))).toBe(true)
  const flow = await mountTurn($, 'q3', { waitingFor: { agents: [], workflows: 1 } })
  expect((await flow.findAll({ type: 'Box' })).some((b: any) => b.text.startsWith('╰┄◌ Waiting on 1 workflow ┄'))).toBe(true)
})

test("ctrl+o, windowed and empty waiting turn lines stay the engine's", async ($, on) => {
  engineTurn(on)
  const cases = [[{ waitingFor: { agents: [], workflows: 0 } }, VIEW], [{ isExpanded: true }, VIEW], [{}, { columns: 80, rows: 20 }]] as const
  for (const [i, [props, viewport]] of cases.entries()) {
    const ui = await mountTurn($, `w${i}`, props, viewport)
    expect(await ui.find({ type: 'Text', text: 'engine line' })).toBeDefined()
  }
})

test("the turn line's Copy shows on hover and copies the turn's last reply", async ($, on) => {
  engineTurn(on)
  const copied: string[] = []
  const clock = mock.clock(on, { now: 0 })
  on('ui.copy', (_: any, e: any) => { copied.push(e.text); return { value: { isCopied: true } } })
  transcript(on, '/t/copy.jsonl', [
    { type: 'assistant', uuid: 'r1', message: { content: [{ type: 'text', text: 'final **md**' }] } },
    { type: 'system', subtype: 'turn_duration', uuid: 'c1', timestamp: '1970-01-01T00:00:00.000Z', durationMs: 3000 },
  ])
  const ui = await mountTurn($, 'c1', {})
  expect((await ui.find({ key: 'copy:turn:c1' }))?.text).toBe('⧉ Copy')
  expect((await ui.findAll({ type: 'Box' })).filter((b: any) => b.props.display === 'none').map((b: any) => b.children.find((c: any) => c.type === 'Button')?.props.key)).toContain('copy:turn:c1')
  await ui.press({ key: 'copy:turn:c1' })
  expect(copied).toEqual(['final **md**'])
  await ui.redraw()
  expect((await ui.find({ key: 'copy:turn:c1' }))?.text).toBe('✓ Copied')
  await clock.advance(2000)
  await ui.redraw()
  expect((await ui.find({ key: 'copy:turn:c1' }))?.text).toBe('⧉ Copy')
})

// A turn whose agent was launched in the background, so its finish row may draw after the turn line.
const turnThenAgent = async ($: any, on: any, props: object = {}, out: { clock?: any } = {}) => {
  engineTurn(on)
  const clock = mock.clock(on, { now: 0 })
  finished(on)
  on('ui.render', { component: 'AssistantMessage' }, (_$: any, e: any) => ({ type: 'Text' as const, children: [e.props.text] }))
  await said($, 'm1')
  await mountRow($, 'Agent', launched, { input: { description: 'Slow task', prompt: 'p' } }, '/p/a.txt', 'a1')
  const turn = await mountTurn($, 't1', props)
  // The line counts as the last one a timer tick after its draw.
  await clock.advance(1)
  out.clock = clock
  return turn
}
const finish = ($: any) => $.ui.mount({ plugin: 'folio', surface: 'terminal', component: 'UserMessage', requestId: 'n1',
  props: { text: 'n', origin: { kind: 'task-notification' }, isExpanded: false, task: { toolUseId: 'a1', status: 'completed' } }, viewport: VIEW })

test('a finish row right below the turn line forks its corner', async ($, on) => {
  const turn = await turnThenAgent($, on)
  expect(await turn.find({ type: 'Text', text: '╰─ ' })).toBeDefined()
  await finish($)
  await turn.redraw()
  expect(await turn.find({ type: 'Text', text: '├─ ' })).toBeDefined()
})

// The band hears a switch of transcript only after the new view's first rows are placed, as measured live.
// The engine draws one band, so a test unmounts the old one before the switch: a redraw would replay its view.
const band = ($: any, id: string, view: object) => $.ui.mount({ plugin: 'folio', surface: 'terminal', component: 'AbovePrompt', requestId: id, props: { view } as any, viewport: VIEW })

test("an agent's rows, the first placed before its view is known, leave the turn line's fork to the finish row", async ($, on) => {
  on('ui.render', { component: 'AbovePrompt' }, () => ({ type: 'Text' as const, children: ['band'] }))
  const out: { clock?: any } = {}
  const turn = await turnThenAgent($, on, {}, out)
  await mountRow($, 'Edit', patch('+b'), {}, '/p/agent.txt', 'e1')
  const v1 = await band($, 'v1', { agentId: 'x1' })
  await mountRow($, 'Edit', patch('+c'), {}, '/p/agent.txt', 'e2')
  // Its view's later rows are placed long before the switch back.
  await out.clock.advance(1000)
  await v1.unmount()
  await band($, 'v2', {})
  await finish($)
  await turn.redraw()
  expect(await turn.find({ type: 'Text', text: '├─ ' })).toBeDefined()
})

test('a finish row placed back in the main view before the band knows it still forks the turn line', async ($, on) => {
  on('ui.render', { component: 'AbovePrompt' }, () => ({ type: 'Text' as const, children: ['band'] }))
  const turn = await turnThenAgent($, on)
  const v1 = await band($, 'v1', { agentId: 'x1' })
  await finish($)
  await breakRow($, 'Placed', breakRows[1][2], 'p1')
  await v1.unmount()
  await band($, 'v2', {})
  await turn.redraw()
  expect(await turn.find({ type: 'Text', text: '├─ ' })).toBeDefined()
})

test("a reply placed back in the main view before the band knows it keeps the turn line's corner", async ($, on) => {
  on('ui.render', { component: 'AbovePrompt' }, () => ({ type: 'Text' as const, children: ['band'] }))
  const turn = await turnThenAgent($, on)
  const v1 = await band($, 'v1', { agentId: 'x1' })
  await said($, 'm2')
  await finish($)
  await v1.unmount()
  await band($, 'v2', {})
  await turn.redraw()
  expect(await turn.find({ type: 'Text', text: '╰─ ' })).toBeDefined()
})

test("an agent's finish row placed before its view is known takes back the fork it made", async ($, on) => {
  on('ui.render', { component: 'AbovePrompt' }, () => ({ type: 'Text' as const, children: ['band'] }))
  const turn = await turnThenAgent($, on)
  await finish($)
  await band($, 'v1', { agentId: 'x1' })
  await turn.redraw()
  expect(await turn.find({ type: 'Text', text: '╰─ ' })).toBeDefined()
})

test('a waiting turn line forks over its finish row and keeps the fork when it turns final', async ($, on) => {
  const waiting = await turnThenAgent($, on, { waitingFor: { agents: [{ id: 'x1', agentType: 'general-purpose', tool_use_id: 'a1' }], workflows: 0 } })
  expect(await waiting.find({ type: 'Text', text: '╰┄' })).toBeDefined()
  await finish($)
  await waiting.redraw()
  expect(await waiting.find({ type: 'Text', text: '├┄' })).toBeDefined()
  // The engine reads `waitingFor` when the row mounts, so the final form comes with a remount.
  await waiting.unmount()
  const final = await mountTurn($, 't1', {})
  expect(await final.find({ type: 'Text', text: '├─ ' })).toBeDefined()
})

test('after a reload, rows drawn in the same pass as the turn line leave its corner alone', async ($, on) => {
  engineTurn(on)
  finished(on)
  const clock = mock.clock(on, { now: 0 })
  // The transcript read takes a round trip, as in the engine: the turn line's own draw comes back first.
  on('session.messages', (async () => { await new Promise(r => setTimeout(r, 20)); return { value: [{ role: 'user', text: 'hi' }] } }) as any)
  const [, turn] = await Promise.all([mountRow($, 'Agent', launched, { input: { description: 'Slow task', prompt: 'p' } }, '/p/a.txt', 'a1'), mountTurn($, 't1', {})])
  await clock.advance(1)
  await turn.redraw()
  expect(await turn.find({ type: 'Text', text: '╰─ ' })).toBeDefined()
  // The pass may have drawn rows below the line too, so a later row does not fork it either.
  await finish($)
  await turn.redraw()
  expect(await turn.find({ type: 'Text', text: '╰─ ' })).toBeDefined()
})

test('a Monitor event right below the turn line forks its corner', async ($, on) => {
  const turn = await turnThenAgent($, on)
  await monitorEvent($)
  await turn.redraw()
  expect(await turn.find({ type: 'Text', text: '├─ ' })).toBeDefined()
})

test("an agent's rows drawn before its view is known leave the turn line's fork to a Monitor event", async ($, on) => {
  const out: { clock?: any } = {}
  on('ui.render', { component: 'AbovePrompt' }, () => ({ type: 'Text' as const, children: ['band'] }))
  const turn = await turnThenAgent($, on, {}, out)
  await mountRow($, 'Edit', patch('+b'), {}, '/p/agent.txt', 'e1')
  const view = await band($, 'v1', { agentId: 'x1' })
  await out.clock.advance(1000)
  await view.unmount()
  await band($, 'v2', {})
  await monitorEvent($)
  await turn.redraw()
  expect(await turn.find({ type: 'Text', text: '├─ ' })).toBeDefined()
})

test('an old tool row first drawn after the turn line, as on a scroll up, keeps its corner', async ($, on) => {
  const turn = await turnThenAgent($, on)
  await mountRow($, 'Read', 'x', {}, '/p/b.txt', 'r9')
  await turn.redraw()
  expect(await turn.find({ type: 'Text', text: '╰─ ' })).toBeDefined()
})

test('a reply between the turn line and a finish row keeps its corner', async ($, on) => {
  const turn = await turnThenAgent($, on)
  await said($, 'm2')
  await finish($)
  await turn.redraw()
  expect(await turn.find({ type: 'Text', text: '╰─ ' })).toBeDefined()
})

const LEDGER = 'Error: ledger: /p/a.txt was edited by another session 26 min ago, maybe still in progress. That session has been told and replies only if it is still changing the file. Re-read the file and run git diff on it.'
const LEDGER_REASON = 'ledger: /p/a.txt was edited by another session 26 min ago, maybe still in progress.'
const STEWARD = 'PreToolUse:Bash hook error: steward: Third search this turn with no Agent call. Delegate the lookup.'
const textsOf = async (ui: any) => (await ui.findAll({ type: 'Text' })).map((x: any) => x.text)

test('a lone failed Edit folds with its failure, hides its block, and shows its reason when open', async ($, on) => {
  native(on)
  const ui = await mountRow($, 'Edit', LEDGER, { isErrored: true }, '/p/a.txt', 'e1')
  expect(await textOf(ui, 'fold:e1')).toBe('◼ Edited (1 file) · 1 failed')
  expect((await ui.find({ type: 'Text', text: /^◼$/, in: 'fold:e1' }))?.props.color).toBe('error')
  expect(await block($, 'Edit', LEDGER, { isErrored: true }, 'e2')).toBeUndefined()
  await click(ui, 'fold:e1')
  const texts = await textsOf(ui)
  expect(texts).toContain('  └ Edit (a.txt)  failed')
  expect(texts).toContain(`    ${LEDGER_REASON}`)
  expect(texts).toContain('    … +1 lines')
})

test('a lone hook-blocked Bash folds with its failure and opens to the hook reason alone', async ($, on) => {
  native(on)
  const ui = await mountRow($, 'Bash', STEWARD, { isErrored: true, input: { command: 'grep x' } }, '', 'b1')
  expect(await textOf(ui, 'fold:b1')).toBe('◼ Ran (1 command) · 1 failed')
  await click(ui, 'fold:b1')
  const texts = await textsOf(ui)
  expect(texts).toContain('    steward: Third search this turn with no Agent call.')
  expect(texts.some((t: string) => t.includes('hook error'))).toBe(false)
})

test('a failed Edit between two Reads stays in the one fold', async ($, on) => {
  native(on)
  const first = await mountRow($, 'Read', 'x', {}, '/p/a.txt', 'r1')
  await mountRow($, 'Edit', LEDGER, { isErrored: true }, '/p/c.txt', 'e1')
  await mountRow($, 'Read', 'x', {}, '/p/b.txt', 'r2')
  expect(await textOf(first, 'r1')).toBe('◼ Read (2 files) · Edited (1 file) · 1 failed')
})

test('a Bash write that then fails folds with its counts, and its block draws nothing', async ($, on) => {
  native(on)
  bashFs(on, { '/p/a.txt': 'a\n' }, files => (files['/p/a.txt'] = 'b\n'), true)
  const command = 'echo b > a.txt; false'
  await bash($, command)
  const ui = await useRow($, call('b1', 'Bash', { command }, { isErrored: true, output: { stdout: '', stderr: 'boom' } }))
  expect(await textOf(ui, 'fold:b1')).toBe('◼ Ran (1 command) · Edited (1 file) · 1 failed  +1 −1')
  const result = await $.ui.mount({ plugin: 'folio', surface: 'terminal', component: 'ToolResult', requestId: 'b1',
    props: { tool_use_id: 'b1', tool: 'Bash', output: { stderr: 'boom', bashEditDiff: { files: [] } }, isErrored: true }, viewport: VIEW })
  expect((await result.find({ type: 'Text' }))?.text).toBeUndefined()
  await click(ui, 'fold:b1')
  expect(await treeOf(ui)).toEqual(['  └ Updated (a.txt)  +1 −1'])
  expect(await textsOf(ui)).toContain('    boom')
})

test('off the fullscreen layout a lone failed Read still draws its failed row', async ($, on) => {
  native(on)
  const ui = await mountRow($, 'Read', 'Error: nope', { isErrored: true }, '/p/a.txt', 'r1', { columns: 80, rows: 20, isFullscreen: false })
  expect((await ui.find({ type: 'Text', text: /failed$/ }))?.text).toBe('● Read (a.txt)  failed')
})

test("after a resume into another chat, its first tool row draws its own fold, not into the old chat's run", async ($, on) => {
  native(on)
  on('session.end', () => ({ sessionId: 's1' }))
  await mountRow($, 'Read', 'x', {}, '/p/a.txt', 'r1')
  await $.session.end({ reason: 'resume' } as any)
  const row = await mountRow($, 'Read', 'y', {}, '/p/b.txt', 'r2')
  expect(await textOf(row, 'r2')).toBe('◼ Read (1 file)')
})
