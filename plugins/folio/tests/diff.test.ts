import { expect, test } from 'claude-code/testing'
import { layoutOf, pairWidths, parseDiff, type Span } from '../hooks/diff'

const text = (s?: Span[]) => s?.map(x => x.text).join('')

test('a fence not tagged diff, or with a quote line, is not a diff', () => {
  expect(parseDiff('bash', '-a\n+b')).toBeUndefined()
  expect(parseDiff('diff', '> note\n-a\n+b')).toBeUndefined()
})
test('a fence with only headers or @@ lines is not a diff', () => { // Review Focus 2
  expect(parseDiff('diff', '--- a/f\n+++ b/f')).toBeUndefined()
  expect(parseDiff('diff', '@@ -1 +1 @@')).toBeUndefined()
})
test('a fence with no removed or added line keeps the code card', () => {
  expect(parseDiff('diff', ' ctx\n more')).toBeUndefined()
  // A context-only hunk also keeps the code card, so no content goes missing (plan decision).
  expect(parseDiff('diff', '@@ -1 +1 @@\n-a\n+b\n@@ -9 +9 @@\n ctx')).toBeUndefined()
})
test('git header lines and a file header pair are skipped', () => {
  const hunks = parseDiff('diff', 'diff --git a/x b/x\nindex 1..2 100644\n--- a/x\n+++ b/x\n@@ -1 +1 @@\n-a\n+b\n\\ No newline at end of file')!
  expect(hunks[0]!.rows.map(r => [text(r.left), text(r.right)])).toEqual([['a', 'b']])
})
test('a lone --- line is a changed line', () => {
  expect(text(parseDiff('diff', '--- note\n ctx')![0]!.rows[0]!.left)).toBe('-- note')
})
test('a lone +++ line is a changed line', () => {
  const row = parseDiff('diff', '-a\n+++ note')![0]!.rows[0]!
  expect([text(row.left), text(row.right), row.block]).toEqual(['a', '++ note', 0])
})
test('a fence with no @@ line is one hunk with no label', () => {
  const hunks = parseDiff('diff', '-a\n+b')!
  expect(hunks).toHaveLength(1)
  expect(hunks[0]!.label).toBe('')
})
test('a label is the text after the closing @@, and a range-only @@ has none', () => {
  expect(parseDiff('diff', '@@ -40,4 +40,4 @@ function check(token)\n-a\n+b')![0]!.label).toBe('function check(token)')
  expect(parseDiff('diff', '@@ -88,2 +89,4 @@\n-a\n+b')![0]!.label).toBe('')
})
test('each @@ line starts its own hunk', () => {
  expect(parseDiff('diff', '@@ -1 +1 @@\n-a\n+b\n@@ -9 +9 @@\n-c\n+d')).toHaveLength(2)
})
test('a bare ... or … line starts its own hunk, and an indented one is context', () => {
  expect(parseDiff('diff', '-a\n+b\n...\n-c\n+d')).toHaveLength(2)
  expect(parseDiff('diff', '-a\n+b\n…\n-c\n+d')).toHaveLength(2)
  expect(parseDiff('diff', '-a\n+b\n ...\n-c\n+d')![0]!.rows.map(r => text(r.left))).toEqual(['a', '...', 'c'])
})
test('a # line starts its own hunk, labelled with its text, and an indented one is context', () => {
  const hunks = parseDiff('diff', '# CLAUDE.md\n+- a\n# rules.md (Overrides)\n+- b')!
  expect(hunks.map(h => h.label)).toEqual(['CLAUDE.md', 'rules.md (Overrides)'])
  expect(hunks.map(h => text(h.rows[0]!.right))).toEqual(['- a', '- b'])
  expect(parseDiff('diff', '-a\n+b\n # c')![0]!.rows.map(r => text(r.left))).toEqual(['a', '# c'])
})
test('a ---/+++ pair after a # line is a file header', () => {
  const rows = (s: string) => parseDiff('diff', s)!.map(h => h.rows.map(r => [text(r.left), text(r.right)]))
  expect(rows('# f\n--- a/f\n+++ b/f\n-x\n+y')).toEqual([[['x', 'y']]])
  expect(rows('# a\n-x\n+y\n# b\n--- a/b\n+++ b/b\n-p\n+q')).toEqual([[['x', 'y']], [['p', 'q']]])
})
test('a tab stays in the parsed text, so Copy keeps it', () => {
  expect(text(parseDiff('diff', '-\tfoo\n+x')![0]!.rows[0]!.left)).toBe('\tfoo')
})
test('SGR colour codes and control characters are dropped', () => { // Review Focus 5
  expect(text(parseDiff('diff', '-\x1b[31mred\x1b[0m\n+green')![0]!.rows[0]!.left)).toBe('red')
})
test('trailing blank lines are dropped', () => { // Review Focus 1
  expect(parseDiff('diff', '-a\n+b\n')![0]!.rows).toHaveLength(1)
})
test('a blank line is an empty context row, and it ends a change block', () => {
  const rows = parseDiff('diff', '-a\n\n+b')![0]!.rows
  expect(rows).toHaveLength(3)
  expect(rows[1]!.block).toBeUndefined()
  expect(rows[2]!.block).not.toBe(rows[0]!.block)
})
test('a context line shows on both sides and has no block', () => {
  const row = parseDiff('diff', ' ctx\n-a\n+b')![0]!.rows[0]!
  expect([text(row.left), text(row.right), row.block]).toEqual(['ctx', 'ctx', undefined])
})
test('removed lines pair with added lines by position, in one block', () => {
  const rows = parseDiff('diff', '-a\n-b\n+c')![0]!.rows
  expect(rows.map(r => [text(r.left), text(r.right), r.block])).toEqual([['a', 'c', 0], ['b', undefined, 0]])
})
test('a pair moves by position, not by matching text', () => {
  const rows = parseDiff('diff', '-a\n-b\n+b\n+a')![0]!.rows
  expect(rows.map(r => [text(r.left), text(r.right)])).toEqual([['a', 'b'], ['b', 'a']])
})
test('a second change block gets its own id', () => {
  const rows = parseDiff('diff', '-a\n+c\n-b')![0]!.rows
  expect([rows[0]!.block, rows[1]!.block]).toEqual([0, 1])
})
test('an unpaired line in a two-sided hunk is changed, its indentation is not', () => {
  const row = parseDiff('diff', '-x\n+y\n+    foo')![0]!.rows[1]!
  expect(row.right).toEqual([{ text: '    ', changed: false }, { text: 'foo', changed: true }])
  expect(row.left).toBeUndefined()
})
test('an unpaired line in a one-sided hunk is shaded after its indentation', () => {
  expect(parseDiff('diff', '+    foo')![0]!.rows[0]!.right).toEqual([{ text: '    ', changed: false }, { text: 'foo', changed: true }])
})
test('file headers before the first @@ add no hunk', () => {
  // The change lines are needed: a hunk with no change would keep the fence on the code card.
  const hunks = parseDiff('diff', '--- a/f\n+++ b/f\n@@ -1 +1 @@ x\n-a\n+b')!
  expect(hunks).toHaveLength(1)
  expect(hunks[0]!.label).toBe('x')
})
test('a ---/+++ pair inside a change block is two changed lines', () => {
  const rows = parseDiff('diff', '-a\n--- b\n+++ c')![0]!.rows
  expect(rows.map(r => [text(r.left), text(r.right)])).toEqual([['a', '++ c'], ['-- b', undefined]])
})
test('a second file header after a + run is still skipped', () => {
  const hunks = parseDiff('diff', '@@ -1 +1 @@\n-x\n+y\n--- a/g\n+++ b/g\n@@ -5 +5 @@\n-p\n+q')!
  expect(hunks).toHaveLength(2)
  expect(hunks[0]!.rows).toHaveLength(1)
})
test('a ---/+++ pair right after the first @@ is two changed lines', () => {
  const hunks = parseDiff('diff', '@@ -1 +1 @@\n--- x\n+++ y\n-a\n+b')!
  expect(hunks).toHaveLength(1)
  expect(hunks[0]!.rows.map(r => [text(r.left), text(r.right)])).toEqual([['-- x', '++ y'], ['a', 'b']])
})

const pair = (a: string, b: string) => parseDiff('diff', `-${a}\n+${b}`)![0]!.rows[0]!
const spans = (s?: Span[]) => s!.map(x => [x.text, x.changed])

test('only the changed operator is shaded', () => {
  const r = pair('if (now < exp) {', 'if (now <= exp) {')
  expect(spans(r.left)).toEqual([['if (now ', false], ['<', true], [' exp) {', false]])
  expect(spans(r.right)).toEqual([['if (now ', false], ['<=', true], [' exp) {', false]])
})
test('a space between two changed runs is shaded, so the edit reads as one block', () => {
  expect(spans(pair('Run the fast tests first, then lint.', 'Run the full suite first, then lint.').left))
    .toEqual([['Run the ', false], ['fast tests', true], [' first, then lint.', false]])
})
test('a space next to an unchanged run is not shaded', () => {
  expect(spans(pair('  retries: 1,', '  retries: 3,').left)).toEqual([['  retries: ', false], ['1', true], [',', false]])
})
test('a changed space that touches unchanged text is not shaded', () => {
  const r = pair('token expired")', 'token %s expired at %d", t.ID)')
  expect(spans(r.left)).toEqual([['token expired', false], ['")', true]])
  expect(spans(r.right)).toEqual([['token ', false], ['%s', true], [' expired ', false], ['at %d", t.ID)', true]])
})
test('a pair under 40% alike is changed whole', () => {
  expect(spans(pair('foo bar', 'xyz').left)).toEqual([['foo bar', true]])
})
test('a pair exactly 40% alike is not changed whole', () => {
  expect(spans(pair('ab.c', 'ab;def').left)).toEqual([['ab', false], ['.c', true]])
})
test('indentation is never shaded, even in a whole-line change', () => {
  expect(spans(pair('    foo', '  bar').left)).toEqual([['    ', false], ['foo', true]])
  expect(spans(pair('  return x', '  return y').left)).toEqual([['  return ', false], ['x', true]])
})
test('a combining mark stays in its word', () => {
  // Decomposed: the accent is its own code point.
  expect(spans(pair('to\u0301c', 'to\u0300c').left)).toEqual([['to\u0301c', true]])
})
test('a renumbered table cell shades only the changed number', () => {
  expect(spans(pair('| 2 | b |', '| 3 | b |').left)).toEqual([['| ', false], ['2', true], [' | b |', false]])
})
test('an identifier with underscores shades as one block', () => {
  const r = pair('suffix = ".dev.json" if apply_settings.dev_profile_applies(app_id) else ".json"',
    'suffix = ".dev.json" if stage_is_dev and dev_file_exists(app_id) else ".json"')
  expect(spans(r.left)).toEqual([['suffix = ".dev.json" if ', false], ['apply_settings.dev_profile_applies', true], ['(app_id) else ".json"', false]])
  expect(spans(r.right)).toEqual([['suffix = ".dev.json" if ', false], ['stage_is_dev and dev_file_exists', true], ['(app_id) else ".json"', false]])
})
test('two blank lines are not shaded', () => {
  expect(pair('', '').left).toEqual([])
  expect(pair('', '').right).toEqual([])
})
test('a long pair with a 300-plus-run middle shades the middle as one block', () => {
  const a = 'a-'.repeat(10000), b = 'b-'.repeat(10000)
  const r = pair(a, b)
  expect(text(r.left)).toBe(a)
  expect(text(r.right)).toBe(b)
  expect(r.left!.at(-1)).toEqual({ text: '-', changed: false })
  expect(spans(r.left)).toEqual([[a.slice(0, -1), true], ['-', false]])
  expect(spans(r.right)).toEqual([[b.slice(0, -1), true], ['-', false]])
})
test('a long pair with a short middle is trimmed, then compared', () => {
  const r = pair('a '.repeat(200) + '<', 'a '.repeat(200) + '<=')
  expect(spans(r.left)).toEqual([['a '.repeat(200), false], ['<', true]])
  expect(spans(r.right)).toEqual([['a '.repeat(200), false], ['<=', true]])
})

const hunk = (body: string) => parseDiff('diff', body)![0]!

test('below 90 columns a two-sided hunk stacks, and from 90 it pairs', () => {
  expect(layoutOf(hunk('-a\n+b'), 89, [40, 41], 100)).toBe('stack')
  expect(layoutOf(hunk('-a\n+b'), 90, [40, 41], 100)).toBe('pair')
})
test('a hunk with only removed or only added lines is one card', () => {
  expect(layoutOf(hunk('-a'), 140, [62, 63], 100)).toBe('before')
  expect(layoutOf(hunk('+b'), 140, [62, 63], 100)).toBe('after')
  expect(layoutOf(hunk('-a'), 89, [40, 41], 100)).toBe('before')
})
test('a pair stacks when a box-drawing line is wider than its card, since a wrap breaks the drawing', () => {
  const art = (n: number) => '└' + '─'.repeat(n - 2) + '┘'
  expect(layoutOf(hunk(`-${art(46)}\n+${art(47)}`), 108, [46, 47], 100)).toBe('pair')
  expect(layoutOf(hunk(`-${art(47)}\n+${art(47)}`), 108, [46, 47], 100)).toBe('stack')
  expect(layoutOf(hunk(`-${'word '.repeat(20)}\n+${'word '.repeat(20)}x`), 108, [46, 47], 100)).toBe('pair')
  // A tab draws 2 cells wide, so a 45-cell drawing after a tab overflows a 46-cell card.
  expect(layoutOf(hunk(`-\t${art(45)}\n+${art(45)}`), 108, [46, 47], 100)).toBe('stack')
  // Box art stacks even when it is too wide for a stacked card too.
  expect(layoutOf(hunk(`-${art(101)}\n+${art(101)}`), 108, [46, 47], 100)).toBe('stack')
})
test('a pair stacks when a line wraps in its card but fits a stacked one', () => {
  const line = 'x'.repeat(60)
  expect(layoutOf(hunk(`-${line}\n+${line}`), 108, [46, 47], 100)).toBe('stack')
  expect(layoutOf(hunk(` ${line}\n-a\n+b`), 108, [46, 47], 100)).toBe('stack')
  expect(layoutOf(hunk(`-${line}\n+${'x'.repeat(100)}`), 108, [46, 47], 100)).toBe('stack')
  // A line too wide for a stacked card wraps either way, so the pair keeps its side-by-side rows.
  expect(layoutOf(hunk(`-${line}\n+${'x'.repeat(101)}`), 108, [46, 47], 100)).toBe('pair')
})
test('the two cards split the room less the 3-column gap', () => {
  expect(pairWidths(136)).toEqual([66, 67])
})
test('git extended header lines are skipped', () => {
  const nf = parseDiff('diff', 'diff --git a/n b/n\nnew file mode 100644\nindex 0000000..e69de29\n--- /dev/null\n+++ b/n\n@@ -0,0 +1 @@\n+hi')!
  expect(nf.length).toBe(1)
  expect(nf[0]!.rows.length).toBe(1)
  expect(text(nf[0]!.rows[0]!.right)).toBe('hi')
  const rn = parseDiff('diff', 'diff --git a/a b/b\nsimilarity index 90%\nrename from a\nrename to b\n--- a/a\n+++ b/b\n@@ -1 +1 @@\n-x\n+y')!
  expect(rn.length).toBe(1)
  expect(rn[0]!.rows.length).toBe(1)
})
test('blank context rows at hunk edges are dropped', () => {
  expect(parseDiff('diff', '\n@@ -1 +1 @@\n-a\n+b')?.length).toBe(1)
  const two = parseDiff('diff', '@@ -1 +1 @@\n-a\n+b\n\n@@ -5 +5 @@\n-c\n+d')!
  expect(two.length).toBe(2)
  expect(two[0]!.rows.length).toBe(1)
  expect(parseDiff('diff', '-a\n+b\n\n-c\n+d')![0]!.rows.length).toBe(3)
  expect(parseDiff('diff', '-a\n-\n+b')![0]!.rows.length).toBe(2)
})
