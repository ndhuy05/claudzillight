import { expect, test } from 'claude-code/testing'
import { ESTIMATE_SCHEMA, barColours, bursarOn, figureColour, keepEstimate, keepSpend, meterEstimate, meterPieces, readEstimate, readSpend } from '../hooks/meters'
import { footerParts } from '../hooks/footer'
import { DEFAULTS } from '../hooks/palette'

const C = { label: DEFAULTS.shared.label, note: DEFAULTS.hud.note, track: DEFAULTS.hud.track, border: 'promptBorder', rampLow: DEFAULTS.hud.rampLow, rampHigh: DEFAULTS.hud.rampHigh, rampHot: DEFAULTS.hud.rampHot, fix: DEFAULTS.margin.types.fix }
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
test('meterPieces at 80 cols: two halves, cost left, time right, centre mark', () => {
  const s = meterPieces(80, { spent: 0.4, est: 2.5 }, { spent: 2, est: 12 }, C).map(p => p.text).join('')
  expect([s.length, s.startsWith('cost'), s.endsWith('2.0/12m'), s.includes(' ╎ ')]).toEqual([80, true, true, true])
})
test('meterPieces at 80 cols: both bars the same length and no gap, so the mark moves off centre', () => {
  const s = meterPieces(80, { spent: 0.4, est: 2.5 }, { spent: 2, est: 12 }, C).map(p => p.text).join('')
  const [l, r] = s.split(' ╎ ')
  const cells = (h: string) => (h.match(/[▰▱]/g) ?? []).length
  expect([cells(l) === cells(r), l.endsWith('▱ $0.40/2.50'), r.endsWith('▱ 2.0/12m'), s.indexOf(' ╎ ')]).toEqual([true, true, true, 40])
})
test('meterPieces at 81 cols: the odd column goes to the time bar, gap stays one space', () => {
  const [l, r] = meterPieces(81, { spent: 0.4, est: 2.5 }, { spent: 2, est: 12 }, C).map(p => p.text).join('').split(' ╎ ')
  const cells = (h: string) => (h.match(/[▰▱]/g) ?? []).length
  expect([cells(r) - cells(l), r.endsWith('▱ 2.0/12m')]).toEqual([1, true])
})
test('meterPieces unpriced: cost — with no bar, time drawn, mark centred', () => {
  const s = meterPieces(80, { spent: null, est: 2.5 }, { spent: 2, est: 12 }, C).map(p => p.text).join('')
  expect([s.includes('cost —'), s.includes('time'), s.indexOf(' ╎ ')]).toEqual([true, true, 38])
})
test('meterPieces at 34 cols: time half dropped, cost keeps its bar', () => {
  const s = meterPieces(34, { spent: 0.4, est: 2.5 }, { spent: 2, est: 12 }, C).map(p => p.text).join('')
  expect([s.includes('time'), s.length <= 34, s.includes('▰')]).toEqual([false, true, true])
})

const T = 1_000_000_000_000
const right = [{ text: '2' }, { text: '/10' }, { text: ' steps' }]
const base = { state: 'working' as const, color: '', since: T, now: T, right, faint: '', clockColor: '', over: '#e06c75' }
test('footer: working with a finish time reads done ~14:32', () => {
  const p = footerParts({ ...base, now: T + 1000, due: { at: T + 12 * 60000, label: '14:32' } }, 0, T + 1000, 80)
  expect([p.mid?.lead, p.mid?.counter]).toEqual(['done', '~14:32'])
})
test('footer: past the finish time reads due and 3m over', () => {
  const now = T + 14 * 60000 + 30000
  const p = footerParts({ ...base, now, due: { at: T + 12 * 60000, label: '14:32' } }, 0, now, 80)
  expect([p.mid?.lead, p.mid?.counter, p.mid?.over]).toEqual(['due', '14:32,', '3m over'])
})
test('footer: ended keeps for and at', () => {
  const p = footerParts({ ...base, now: T + 600000, at: T + 540000, end: '14:29' }, 0, T + 600000, 80)
  expect([p.mid?.lead, p.mid?.clock]).toEqual(['for', '14:29'])
})
test('footer: 31 cols with a finish time drops the step count, keeps the centre', () => {
  const p = footerParts({ ...base, now: T + 1000, due: { at: T + 12 * 60000, label: '14:32' } }, 0, T + 1000, 31)
  expect([!!p.mid, p.showRight]).toEqual([true, false])
})
test('footer: 31 cols without a finish time keeps the step count', () => {
  const p = footerParts({ ...base, since: T - 9 * 60000 }, 0, T, 31)
  expect([!!p.mid, p.showRight]).toEqual([true, true])
})
test('meterPieces rounds the time estimate: 7.3333 reads 7.3m, 12.4 reads 12m', () => {
  const text = (min: number) => meterPieces(80, { spent: 0.4, est: 2.5 }, { spent: 2, est: min }, C).map(p => p.text).join('')
  expect(text(7.3333)).toContain('/7.3m')
  expect(text(12.4)).toContain('/12m')
})
test('meterPieces shows time spent with one decimal under 10 min: 0.25 reads 0.3, 2 reads 2.0, 12.4 reads 12', () => {
  const text = (spent: number) => meterPieces(80, { spent: 0.4, est: 2.5 }, { spent, est: 15 }, C).map(p => p.text).join('')
  expect([text(0.25), text(2), text(12.4)].map(s => s.slice(s.lastIndexOf(' ') + 1))).toEqual(['0.3/15m', '2.0/15m', '12/15m'])
})
