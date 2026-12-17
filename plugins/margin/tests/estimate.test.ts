import { expect, test } from 'claude-code/testing'
import { ESTIMATE_SCHEMA, barColours, bursarOn, costFigure, figureColour, keepEstimate, keepSpend, leftPad, mapMinutes, mappedLine, meterEstimate, readEstimate, readSpend, stackedRows, timeFigure } from '../hooks/meters'
import { footerParts, leftColumn } from '../hooks/footer'
import { DEFAULTS } from '../hooks/palette'

const C = { label: DEFAULTS.shared.label, note: DEFAULTS.hud.note, track: DEFAULTS.hud.track, rampLow: DEFAULTS.hud.rampLow, rampHigh: DEFAULTS.hud.rampHigh, rampHot: DEFAULTS.hud.rampHot, fix: DEFAULTS.margin.types.fix }
test('readEstimate keeps usd and min above zero, drops the rest', () => {
  expect(readEstimate({ usd: 2.5, min: 12 })).toEqual({ usd: 2.5, min: 12 })
  for (const bad of [{ usd: 0, min: 12 }, { usd: -1, min: 12 }, { usd: NaN, min: 12 }, { usd: '2', min: 12 }, { usd: 2.5 }]) expect(readEstimate(bad)).toBeUndefined()
})
test('ESTIMATE_SCHEMA requires usd and min', () => expect(ESTIMATE_SCHEMA.required).toEqual(['usd', 'min']))
test('keepEstimate: newer valid replaces, missing keeps within the turn, new turn drops', () => {
  const old = { usd: 2.5, min: 12 }
  expect([keepEstimate({ usd: 4, min: 9 }, old, true), keepEstimate(undefined, old, true), keepEstimate(undefined, old, false)]).toEqual([{ usd: 4, min: 9 }, old, undefined])
})
test('readSpend reads the total line; keepSpend keeps spend on a missing total', () => {
  expect([readSpend('main $0.10\ntotal list $6.10'), readSpend('total list n/a'), readSpend('no total')]).toEqual([6.1, null, undefined])
  expect([keepSpend(undefined, { turn: 3, usd: 1.2 }, 3), keepSpend(null, { turn: 3, usd: 1.2 }, 3), keepSpend(undefined, { turn: 2, usd: 1.2 }, 3)]).toEqual([1.2, null, null])
})
test('bursarOn reads experimental.bursar only when true', () => {
  expect([bursarOn({ experimental: { bursar: true } }), bursarOn({ experimental: { bursar: false } }), bursarOn({})]).toEqual([true, false, false])
})
test('meterEstimate: estimate with Bursar off draws no meters', () => expect(meterEstimate({ estimate: { usd: 2.5, min: 12 } }, false)).toBeUndefined())
test('meterEstimate: Bursar on draws; waiting with no agents draws nothing', () => {
  expect([meterEstimate({ estimate: { usd: 2.5, min: 12 } }, true), meterEstimate({ estimate: { usd: 2.5, min: 12 }, waiting: true }, true)]).toEqual([{ usd: 2.5, min: 12 }, undefined])
})
test('barColours 0.6x lights 8 of 14 cells, none fix', () => {
  const c = barColours(0.6, 14, C)
  expect([c.slice(8).every(x => x === C.track), c.slice(0, 8).includes(C.fix)]).toEqual([true, false])
})
test('barColours 1x last cell is rampHigh: no orange within the estimate', () => expect(barColours(1, 14, C)[13]).toBe(C.rampHigh))
test('barColours 1.2x last cell is between rampHigh and rampHot; 1.5x is rampHot', () => {
  expect([[C.rampHigh, C.rampHot].includes(barColours(1.2, 14, C)[13]), barColours(1.5, 14, C)[13]]).toEqual([false, C.rampHot])
})
test('barColours 2x last cell differs from first', () => expect(barColours(2, 14, C)[13] !== barColours(2, 14, C)[0]).toBe(true))
test('barColours 3x every cell fix; 40x gives 14 hex cells', () => {
  expect([barColours(3, 14, C).every(x => x === C.fix), barColours(40, 14, C).every(x => /^#[0-9a-f]{6}$/i.test(x))]).toEqual([true, true])
})
test('figureColour clamps at 57 percent of the ramp', () => expect(figureColour(0.1, C)).toBe(figureColour(0.2, C)))

const T = 1_000_000_000_000
const right = [{ text: '2' }, { text: '/10' }, { text: ' steps' }]
const base = { state: 'working' as const, color: '', since: T, now: T, right, faint: '', clockColor: '' }
test('footer: ended keeps for and at', () => {
  const p = footerParts({ ...base, now: T + 600000, at: T + 540000, end: '14:29' }, 0, T + 600000, 80)
  expect([p.mid?.lead, p.mid?.clock]).toEqual(['for', '14:29'])
})
test('footer: 31 cols without a finish time keeps the step count', () => {
  const p = footerParts({ ...base, since: T - 9 * 60000 }, 0, T, 31)
  expect(!!p.mid).toBe(true)
})

const plain = (row: { text: string }[]) => row.map(p => p.text).join('')
const barCount = (row: { text: string }[]) => (plain(row).match(/[▰▱]/g) ?? []).length
const TIME = { spent: 10_680_000, est: 14_400_000 }
test('costFigure: spent keeps two decimals, the estimate drops trailing zeros, dash for unknown spend', () => {
  expect([costFigure(10.08, 14), costFigure(0.4, 0.8), costFigure(0.02, 0.01), costFigure(null, 0.01)]).toEqual(['$10.08 / $14', '$0.40 / $0.8', '$0.02 / $0.01', '— / $0.01'])
})
test('timeFigure: spent shows tenths under a minute and drops partial units above; a space between units', () => {
  expect([timeFigure(6_190, 50_000), timeFigure(42_000, 240_000), timeFigure(245_000, 720_000), timeFigure(10_714_000, 14_400_000)]).toEqual(['6.1s / 50s', '42.0s / 4m', '4m 05s / 12m', '2h 58m / 4h'])
})
test('timeFigure: the estimate rounds to the unit it shows', () => {
  expect([timeFigure(0, 7.3333 * 60_000), timeFigure(0, 59.9999 * 60_000)]).toEqual(['0.0s / 7m 20s', '0.0s / 1h'])
})
test('the estimate keeps a non-zero last unit or decimal', () => {
  expect([timeFigure(0, 12.5 * 60_000), timeFigure(0, 65 * 60_000), costFigure(0.4, 1.25)]).toEqual(['0.0s / 12m 30s', '0.0s / 1h 05m', '$0.40 / $1.25'])
})
test('leftPad: the odd cell goes right', () => expect([leftPad(10, 7), leftPad(9, 8), leftPad(9, 9)]).toEqual([1, 0, 0]))
test('leftColumn: as wide as the wider row, widest frame counted', () => {
  expect([leftColumn('working', 9), leftColumn('working', 11), leftColumn('waiting', 0), leftColumn('planning', 7)]).toEqual([9, 11, 11, 10])
})
test('stackedRows: one bar length, both slashes in one column', () => {
  const [a, b] = stackedRows(41, { spent: 10.08, est: 14 }, TIME, C)
  expect([plain(a).length, plain(b).length, barCount(a), barCount(b), /^cost  [▰▱]+  \$10\.08 \/ \$14$/.test(plain(a)), /^time  [▰▱]+  2h 58m \/ 4h $/.test(plain(b)), plain(a).indexOf(' / ')]).toEqual([41, 41, 21, 21, true, true, plain(b).indexOf(' / ')])
})
test('stackedRows: a spend one digit wider shortens the bar by a cell and keeps two spaces before the figure', () => {
  const [a] = stackedRows(41, { spent: 10.2, est: 9.5 }, { spent: 42_000, est: 50_000 }, C)
  const [ref] = stackedRows(41, { spent: 9.5, est: 9.5 }, { spent: 42_000, est: 50_000 }, C)
  expect([/[▰▱]  \$10\.20 \/ \$9\.5$/.test(plain(a)), plain(a).length, barCount(ref) - barCount(a)]).toEqual([true, 41, 1])
})
test('stackedRows: a spend 10x the estimate shows the full figure and a shorter bar', () => {
  const [a, b] = stackedRows(41, { spent: 1400, est: 14 }, TIME, C)
  expect([plain(a).endsWith('$1400.00 / $14'), plain(a).length, barCount(a), barCount(b)]).toEqual([true, 41, 19, 19])
})
test('stackedRows: unknown spend reads the dash with no cost bar; the time bar keeps its length', () => {
  const [a, b] = stackedRows(41, { spent: null, est: 14 }, TIME, C)
  expect([plain(a), barCount(a), barCount(b)]).toEqual([`cost ${' '.repeat(29)}— / $14`, 0, 21])
})
test('stackedRows: with no room for one bar cell the bars drop', () => {
  const [a, b] = stackedRows(20, { spent: 10.08, est: 14 }, TIME, C)
  expect([plain(a), plain(b), barCount(a) + barCount(b)]).toEqual(['cost $10.08 / $14', 'time 2h 58m / 4h ', 0])
})
test('stackedRows: with no bars the figure follows the label; narrower, the estimate, the label, then the side go', () => {
  const rows = (room: number) => stackedRows(room, { spent: 0.07, est: 0.05 }, { spent: 26_400, est: 30_000 }, C).map(plain)
  expect([rows(22)[0], rows(20), rows(14), rows(8), rows(4)]).toEqual(['cost  ▰  $0.07 / $0.05', ['cost $0.07 / $0.05', 'time 26.4s / 30s  '], ['cost $0.07', 'time 26.4s'], ['$0.07', '26.4s'], ['', '']])
})
test('stackedRows: no estimate yet keeps the shape with ░ figures and empty bars, shrinking the same way', () => {
  const rows = (room: number) => stackedRows(room, null, null, C).map(plain)
  expect([rows(41), rows(18)[0], rows(8), rows(4)]).toEqual([[`cost  ${'▱'.repeat(22)}  ░░░░░ / ░░░`, `time  ${'▱'.repeat(22)}  ░░░░░ / ░░░`], 'cost ░░░░░ / ░░░', ['░░░░░', '░░░░░'], ['', '']])
})
test('stackedRows: the skeleton draws only label, note and track colours, never the ramp', () => {
  const colours = new Set(stackedRows(41, null, null, C).flat().map(p => p.color))
  expect([...colours].every(c => [C.label, C.note, C.track].includes(c))).toBe(true)
})
test('mapMinutes: exact raw minutes only; no map, no entry', () => {
  const map = { '6': { min: 3.1, notice: true } }
  expect([mapMinutes({ usd: 2.5, min: 6 }, map), mapMinutes({ usd: 2.5, min: 4 }, map), mapMinutes({ usd: 2.5, min: 6 }, undefined)]).toEqual([{ min: 3.1, notice: true }, undefined, undefined])
})
test('mapMinutes: half minutes key as their number string', () => expect(mapMinutes({ usd: 1, min: 3.5 }, { '3.5': { min: 2.2, notice: false } })).toEqual({ min: 2.2, notice: false }))
test('mapMinutes: an entry needs a positive min and a boolean notice', () => expect([mapMinutes({ usd: 1, min: 6 }, { '6': { min: 0, notice: true } }), mapMinutes({ usd: 1, min: 6 }, { '6': { min: 3.1, notice: 'yes' as any } })]).toEqual([undefined, undefined]))
test('mappedLine: one decimal; notice or no time notice', () => expect([mappedLine({ min: 3.1, notice: true }), mappedLine({ min: 1.8, notice: false }), mappedLine({ min: 3, notice: true })]).toEqual(['bursar: Mapped: ~3.1 min, notice.', 'bursar: Mapped: ~1.8 min, no time notice.', 'bursar: Mapped: ~3.0 min, notice.']))
