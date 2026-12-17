import { expect, test } from 'claude-code/testing'

import { DESCRIBE, EXPERIMENTAL } from './settings-fixtures'
import { block, CARD, cardPlacement, cardWidth, choiceAt, clampSplit, detailRows, entries, FOOTER, footer, header, rowLayout, scrollReveal, valueColOf } from '../hooks/settings-layout'
import type { View } from '../hooks/settings-layout'
import { rowsFrom } from '../hooks/settings-model'
import type { Row } from '../hooks/settings-model'

const rows = rowsFrom(DESCRIBE, EXPERIMENTAL)
const COL = valueColOf(rows)
const row = (path: string) => {
  const r = rows.find(x => x.path === path)
  if (!r) throw new Error(path)
  return r as Row
}
const st = (value: unknown, o: Partial<{ start: unknown; selected: boolean; pending: boolean }> = {}) => ({ value, start: value, selected: false, pending: false, ...o })
const view = (o: Partial<View> = {}): View => ({ value: undefined, from: 'default', start: undefined, writes: '~/.claude/claudzilla.json', link: 'file:///x#L1', ...o })
const style = (l: ReturnType<typeof rowLayout>, text: string) => l.spans.find(s => s.text === text)?.style

test('bool row: name at column 2, on and off', () => {
  const l = rowLayout(row('folio.hideEditDiff'), st(true), 65, COL)
  expect(l.text.startsWith('  hideEditDiff')).toBe(true)
  expect(l.text).toContain('on     off')
})
test('choice row: 5 spaces apart', () => {
  const l = rowLayout(row('rulesGuard.rules.forcePush'), st('ask'), 65, COL)
  expect(l.text).toContain('ask     deny     remind     off')
  expect(l.spans.find(s => s.text === 'ask')).toEqual({ text: 'ask', col: l.text.indexOf('ask'), style: 'text', bold: true, choice: 0 })
})
test('a narrow row cuts its name with … so its value still shows', () => {
  const r = row('rulesGuard.rules.commitSubject')
  const l = rowLayout(r, st(r.default, { selected: true }), 22, COL)
  const [name, ...values] = l.spans
  expect(name!.text.endsWith('…')).toBe(true)
  expect(values.length).toBeGreaterThan(0)
  expect(l.text.length).toBeLessThanOrEqual(22)
  const n = row('rulesGuard.compactNudge')
  expect(rowLayout(n, st(1000000, { selected: true }), 22, COL).text).toContain('‹ 1000000 ›')
})
test('selected row marks the current choice claude', () => {
  expect(style(rowLayout(row('rulesGuard.rules.forcePush'), st('deny', { selected: true }), 65, COL), 'deny')).toBe('claude')
})
test('every value span sits between the value column and column 62', () => {
  for (const r of rows) {
    for (const v of [r.default, r.kind === 'choice' ? r.choices?.[1] : r.default]) {
      for (const selected of [false, true]) {
        const l = rowLayout(r, st(v, { start: r.default, selected }), 65, COL)
        for (const s of l.spans.slice(1)) {
          expect(s.col >= COL).toBe(true)
          expect(s.col + s.text.length <= 63).toBe(true)
        }
      }
    }
  }
})
test('a row shrinks its choice gaps to 2 before it shows only the current value', () => {
  const at = (w: number) => rowLayout(row('rulesGuard.rules.forcePush'), st('remind'), w, COL).text
  expect(at(54)).toContain('ask     deny     remind     off')
  expect(at(44)).toContain('ask   deny   remind   off')
  expect(at(42)).toContain('ask  deny  remind  off')
  expect(at(36)).toContain('remind')
  expect(at(36)).not.toContain('deny')
})
test('number row: value with blank ‹ › cells, 2 spaces, range', () => {
  const l = rowLayout(row('rulesGuard.subjectMax'), st(50), 65, COL)
  expect(l.text).toContain('  50    1 to 200')
  expect(style(l, '1 to 200')).toBe('faint')
})
test('selected number sits between ‹ ›, click returns 0', () => {
  const l = rowLayout(row('rulesGuard.subjectMax'), st(50, { selected: true }), 65, COL)
  expect(l.text).toContain('‹ 50 ›')
  expect(choiceAt(l, l.text.indexOf('50'))).toBe(0)
})
test('list shows a faint edit file', () => {
  const l = rowLayout(row('rulesGuard.commitTypes'), st(['feat']), 65, COL)
  expect(l.text).toContain('edit file')
  expect(style(l, 'edit file')).toBe('faint')
})
test('changed row shows its start value in muted, pending in warning', () => {
  const l = rowLayout(row('rulesGuard.rules.forcePush'), st('deny', { start: 'ask' }), 65, COL)
  expect(style(l, 'ask')).toBe('muted')
  expect(style(l, 'remind')).toBe('faint')
  const p = rowLayout(row('folio.hideEditDiff'), st(false, { start: true, pending: true }), 65, COL)
  expect(style(p, 'off')).toBe('warning')
  const n = rowLayout(row('rulesGuard.subjectMax'), st(60, { start: 50 }), 65, COL)
  expect(style(n, '50')).toBe('muted')
})
test('choiceAt: span column gives the index, a gap gives undefined', () => {
  const l = rowLayout(row('rulesGuard.rules.forcePush'), st('ask'), 65, COL)
  const x = l.text.indexOf('deny')
  expect(choiceAt(l, x)).toBe(1)
  expect(choiceAt(l, x + 3)).toBe(1)
  expect(choiceAt(l, x - 1)).toBe(undefined)
  expect(choiceAt(l, 0)).toBe(undefined)
})
test("block fills the pane less 1 cell each side, as margin's pad", () => {
  expect(block(85)).toEqual({ left: 1, width: 83 })
  expect(block(40)).toEqual({ left: 1, width: 38 })
  expect(block(1)).toEqual({ left: 1, width: 0 })
})
test('entries: gap, rule, title before every section but the first', () => {
  const e = entries(rows)
  expect(e[0]).toEqual({ kind: 'title', section: 'STATUS LINE' })
  const titles = e.map((x, i) => (x.kind === 'title' ? i : -1)).filter(i => i > 0)
  expect(titles).toHaveLength(3)
  for (const i of titles) {
    expect(e[i - 2]).toEqual({ kind: 'gap' })
    expect(e[i - 1]).toEqual({ kind: 'rule' })
  }
  expect(e.filter(x => x.kind === 'row')).toHaveLength(rows.length)
})
test('footer and cards are exact', () => {
  expect(FOOTER).toBe('↑↓ move  ←→ change  ⏎ toggle  esc close')
  expect(Object.keys(CARD)).toEqual(['STATUS LINE', 'EXPERIMENTAL', 'FOLIO', 'RULES GUARD'])
  expect(CARD['STATUS LINE']).toBe('The rows under the prompt box: model, context, usage limits, git and the session.')
  expect(CARD.EXPERIMENTAL).toBe('Features still being tried out. Each row turns one on or off.')
  expect(CARD.FOLIO).toBe('How tool calls and edits are drawn in the chat.')
  expect(CARD['RULES GUARD']).toBe("Checks on Claude's git commands, commits and replies, and how firmly each one acts.")
})
test('cardWidth caps at 75% of the block, cardPlacement flips above', () => {
  expect(cardWidth(['short'], 65)).toBe(9)
  expect(cardWidth(['x'.repeat(80)], 65)).toBe(48)
  expect(cardPlacement(0, 2, 20)).toBe('below')
  expect(cardPlacement(18, 2, 20)).toBe('above')
})
test('detail: range, words with +N more, notes', () => {
  const nudge = detailRows(row('rulesGuard.compactNudge'), view({ value: 0 }), 65)
  expect(nudge.find(d => d.label === 'range')?.text).toBe('0 to 1000000, step 10000')
  expect(nudge.find(d => d.label === 'writes')).toEqual({ label: 'writes', text: '~/.claude/claudzilla.json', link: 'file:///x#L1' })
  expect(nudge.find(d => d.label === 'default')).toBeTruthy()
  expect(nudge.find(d => d.label === 'applies')?.text).toBe('next session')
  const many = detailRows(row('rulesGuard.commitTypes'), view({ value: ['feat', 'fix', 'docs', 'test', 'chore', 'refactor'] }), 30)
  const words = many.find(d => d.label === 'words')
  expect(words?.text).toMatch(/\+\d+ more$/)
  expect(many.some(d => d.label === 'default')).toBe(false)
  expect(many.some(d => d.label === 'edit in')).toBe(true)
  const kw = detailRows(row('rulesGuard.keywords.debug'), view({ value: ['a'] }), 65)
  expect(kw.some(d => d.label === 'phrases')).toBe(true)
  expect(kw.some(d => d.text.includes('copy every phrase'))).toBe(true)
  expect(many.some(d => d.text.includes('copy every word'))).toBe(true)
  expect(detailRows(row('rulesGuard.subjectMax'), view({ from: 'shared', value: 50 }), 65).some(d => d.text.includes('local file'))).toBe(true)
  expect(detailRows(row('experimental.steward'), view({ value: true }), 65).some(d => d.text.includes('~/.claude/claudzilla.json'))).toBe(true)
})
test('clampSplit', () => {
  expect(clampSplit(-3, 20)).toBe(0)
  expect(clampSplit(25, 20)).toBe(20)
})
test('no row text crosses the border at 40 cells', () => {
  for (const r of rows) {
    for (const selected of [false, true]) {
      for (const pending of [false, true]) {
        const l = rowLayout(r, st(r.kind === 'list' ? ['a'] : r.default, { start: 'zz', selected, pending }), 40, COL)
        expect(l.text.length <= 40).toBe(true)
      }
    }
  }
})
test('header fits any width', () => {
  for (const w of [10, 22, 30, 41, 42, 43, 50, 65]) {
    const h = header(w, 'v1.11.0', true)
    const end = h.notice ? h.col + h.notice.length : h.title.length
    expect(end <= w).toBe(true)
    expect(!h.notice || h.col > h.title.length).toBe(true)
    expect(!h.version || end + 1 + h.version.length <= w).toBe(true)
  }
  expect(header(65, 'v1.11.0', true)).toEqual({ title: 'Settings', notice: 'applies next session', col: 22, version: 'v1.11.0' })
  expect(header(28, 'v1.11.0', true).notice).toBe('')
})
test('header centres the notice on the row', () => {
  expect(header(100, 'v1.11.0', true).col).toBe(40)
  expect(header(80, 'v1.11.0', true).col).toBe(30)
  // Too narrow to centre: one space after `Settings`.
  expect(header(30, 'v1.11.0', true)).toMatchObject({ notice: 'applies next session', col: 9, version: '' })
})
test('footer fits any width', () => {
  for (const w of [5, 20, 39, 40, 47, 48, 65]) expect(footer(w, FOOTER).length <= w).toBe(true)
  expect(footer(65, FOOTER)).toBe(FOOTER)
  expect(footer(30, FOOTER)).toHaveLength(30)
})

test('scrollReveal keeps a section title above its first row in view', () => {
  const all = entries(rowsFrom(DESCRIBE, EXPERIMENTAL))
  const i = all.findIndex((e, n) => e.kind === 'row' && all[n - 1]?.kind === 'title' && n > 5)
  expect(scrollReveal(all, i + 3, i, 4)).toBe(i - 1)
  expect(scrollReveal(all, i, i, 4)).toBe(i)
  expect(scrollReveal(all, i - 3, i + 1, 4)).toBe(i - 2)
})
test('a number row below 55 columns keeps its range shown or hidden through an edit', () => {
  // 21: the value column of the real rows, which include experiment stage words.
  const has = (w: number, s: ReturnType<typeof st>) => rowLayout(row('rulesGuard.subjectMax'), s, w, 21).text.includes('1 to 200')
  for (const w of [42, 46]) expect(has(w, st(50))).toBe(has(w, st(51, { start: 50 })))
  expect(has(46, st(51, { start: 50 }))).toBe(true)
})
test('a number keeps its range in place when selected', () => {
  const plain = rowLayout(row('rulesGuard.subjectMax'), st(50), 65, COL)
  const picked = rowLayout(row('rulesGuard.subjectMax'), st(50, { selected: true }), 65, COL)
  expect(plain.text.indexOf('1 to 200')).toBe(picked.text.indexOf('1 to 200'))
})

const staged = rowsFrom(DESCRIBE, EXPERIMENTAL, 'v1.11.0')
const SCOL = valueColOf(staged)
const srow = (id: string) => staged.find(r => r.path === `experimental.${id}`) as Row
test('experiment row: stage word between the name and the choices, in its role colour', () => {
  const l = rowLayout(srow('baton'), st(true), 65, SCOL)
  expect(l.text.startsWith('  baton      trial')).toBe(true)
  expect(style(l, 'trial')).toBe('warning')
  expect(style(rowLayout(srow('bursar'), st(true), 65, SCOL), 'new')).toBe('fix')
  expect(style(rowLayout(srow('steward'), st(true), 65, SCOL), 'proven')).toBe('success')
  expect(rowLayout(srow('chancery'), st(true), 65, SCOL).text.startsWith('  chancery   trial')).toBe(true)
})
test('experiment row width does not change on select, and a narrow row drops the stage', () => {
  for (const id of ['baton', 'bursar', 'steward']) {
    const a = rowLayout(srow(id), st(true), 65, SCOL)
    const b = rowLayout(srow(id), st(true, { selected: true, start: false }), 65, SCOL)
    expect(a.text.length).toBe(b.text.length)
    expect(a.spans.find(s => s.choice === 0)?.col).toBe(b.spans.find(s => s.choice === 0)?.col)
  }
  expect(rowLayout(srow('baton'), st(true), 22, SCOL).text).not.toContain('trial')
})
test('a 43-column pane shows every choice, sliding left of the value column when it leaves too little room', () => {
  const { width } = block(43)
  for (const r of staged.filter(x => x.kind === 'choice')) {
    expect(rowLayout(r, st(r.default), width, SCOL).spans.filter(s => s.choice !== undefined).length).toBe(r.choices!.length)
  }
  expect(rowLayout(row('rulesGuard.rules.forcePush'), st('ask'), width, SCOL).text).toBe('  forcePush      ask  deny  remind  off')
})
test('the value column sits 2 cells past the longest name, or past an experiment row\'s stage word', () => {
  expect(valueColOf(rows)).toBe(17)
  expect(valueColOf(staged)).toBe(21)
})
test('a pane under 47 columns hides the stage words, so every choice row lines up at the names-only column', () => {
  const col = (pane: number) => valueColOf(staged, block(pane).width)
  expect(col(47)).toBe(21)
  expect(col(45)).toBe(17)
  const { width } = block(45)
  expect(rowLayout(row('hud.layout'), st('full'), width, col(45)).text).toBe('  layout          full     compact')
  expect(rowLayout(srow('baton'), st(true), width, col(45)).text).not.toContain('trial')
})
test('a row that misses the value column keeps 2-cell gaps and slides left only as far as it must', () => {
  const at = (path: string, value: unknown) => {
    const { width } = block(42)
    return rowLayout(row(path), st(value), width, valueColOf(staged, width)).text
  }
  expect(at('hud.layout', 'full')).toBe('  layout         full     compact')
  expect(at('rulesGuard.rules.forcePush', 'ask')).toBe('  forcePush     ask  deny  remind  off')
})
test('detail: stage line for an experiment', () => {
  const text = (id: string) => detailRows(srow(id), view({ value: true }), 65).find(d => d.label === 'stage')?.text
  expect(text('steward')).toBe('proven: since v1.8, on by default since v1.9')
  expect(text('baton')).toBe('trial: since v1.10, off by default')
  expect(text('bursar')).toBe('new: since v1.11, off by default')
  expect(text('chancery')).toBe('trial: since v1.10, on by default since v1.11')
  expect(detailRows(row('folio.hideEditDiff'), view({ value: true }), 65).some(d => d.label === 'stage')).toBe(false)
})
