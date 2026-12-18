import { expect, test } from 'claude-code/testing'
import { barCells, categories, causeRows, dayShort, fmtK, foldRows, gridCounts, pickSplit, splitMenu, windowLabel } from '../hooks/usage-math'

test('grid counts sum to 100 and round by largest remainder', () => {
  expect(gridCounts([18400, 6000, 3100, 9200, 2000, 50300, 81000, 30000])).toEqual([9, 3, 2, 5, 1, 25, 40, 15])
  expect(gridCounts([1, 1, 1])).toEqual([34, 33, 33])
})
test('a category under 0.5% of the window gets no cells', () => {
  expect(gridCounts([1, 999999])[0]).toBe(0)
})
test('tokens format with one decimal, whole thousands bare', () => {
  expect([fmtK(18400), fmtK(200000), fmtK(0), fmtK(18040)]).toEqual(['18.4k', '200k', '0k', '18.0k'])
})
test('a window of a million or more reads 1M', () => {
  expect([windowLabel(200000), windowLabel(1000000)]).toEqual(['200k', '1M'])
})
test('mcp_instructions folds into MCP tools and deferred rows are left out', () => {
  const cats = categories([
    { id: 'mcp_tools', kind: 'used', tokens: 6000 },
    { id: 'mcp_instructions', kind: 'used', tokens: 2000 },
    { id: 'mcp_tools_deferred', kind: 'deferred', tokens: 5000 },
  ])
  expect(cats.find(c => c.colorKey === 'mcpTools')?.tokens).toBe(8000)
  expect(cats.reduce((n, c) => n + c.tokens, 0)).toBe(8000)
})
test('a row with an unknown id goes by its kind, so the window still adds up', () => {
  const cats = categories([{ id: 'future_row', kind: 'used', tokens: 700 }, { id: 'free_space', kind: 'free', tokens: 300 }])
  expect(cats.reduce((n, c) => n + c.tokens, 0)).toBe(1000)
})

test('a bar is at least one cell, and none when the largest is 0', () => {
  expect([barCells(0.01, 10, 20), barCells(0, 0, 20)]).toEqual([1, 0])
})
test('a cause with no rows is hidden, chat always shows', () => {
  expect(causeRows([{ cause: 'chat', usd: 2 }, { cause: 'agents', usd: 0 }]).map(r => r.cause)).toEqual(['chat'])
  expect(causeRows([{ cause: 'chat', usd: 0 }]).map(r => r.cause)).toEqual(['chat'])
})
test('a missed cache is one row with its warn note', () => {
  const rows = causeRows([{ cause: 'chat', usd: 2 }, { cause: 'cacheReread', usd: 0.4, note: '2 missed' }])
  expect(rows[1]).toMatchObject({ cause: 'cacheReread', note: '2 missed', warn: true })
})
test('a day key reads as weekday, month/day with no zero pad', () => {
  expect(dayShort('2025-12-04')).toBe('Thu 12/4')
})

test('the split menu lists what the span has', () => {
  expect(splitMenu('session')).toEqual(['model', 'agent'])
  expect(splitMenu('today')).toEqual(['model', 'agent', 'session'])
  expect(splitMenu('week')).toEqual(['model', 'agent', 'session', 'day'])
  expect(splitMenu('month')).toEqual(['model', 'agent', 'session', 'day'])
})
test('more than 3 rows fold past the top 2 into +N more', () => {
  const rows = [{ label: 'a', usd: 5 }, { label: 'b', usd: 4 }, { label: 'c', usd: 3 }, { label: 'd', usd: 2 }]
  expect(foldRows(rows, 2)).toEqual([{ label: 'a', usd: 5 }, { label: 'b', usd: 4 }, { label: '+2 more', usd: 5, note: '' }])
  expect(foldRows(rows.slice(0, 3), 2)).toHaveLength(3)
})
test('a split the span does not list falls back to model', () => {
  expect(pickSplit('agent', ['model', 'session'])).toBe('model')
})
