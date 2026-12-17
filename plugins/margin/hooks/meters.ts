export type Estimate = { usd: number; min: number }
export type MeterColours = { label: string; note: string; track: string; rampLow: string; rampHigh: string; rampHot: string; fix: string }
type Piece = { text: string; color: string }

export const ESTIMATE_SCHEMA = { type: 'object', properties: { usd: { type: 'number' }, min: { type: 'number' } }, required: ['usd', 'min'] }

const pos = (n: unknown): n is number => typeof n === 'number' && Number.isFinite(n) && n > 0

export function readEstimate(raw: unknown): Estimate | undefined {
  const r = raw as { usd?: unknown; min?: unknown } | null
  return r && pos(r.usd) && pos(r.min) ? { usd: r.usd, min: r.min } : undefined
}

export const keepEstimate = (raw: unknown, prev: Estimate | undefined, sameTurn: boolean): Estimate | undefined =>
  readEstimate(raw) ?? (sameTurn ? prev : undefined)

export type MapEntry = { min: number; notice: boolean }
export type GuessMap = Record<string, MapEntry>

export function mapMinutes(est: Estimate, map: GuessMap | undefined): MapEntry | undefined {
  const e = map?.[String(est.min)]
  return e && pos(e.min) && typeof e.notice === 'boolean' ? e : undefined
}

export const mappedLine = (e: MapEntry): string => `bursar: Mapped: ~${e.min.toFixed(1)} min, ${e.notice ? 'notice' : 'no time notice'}.`

export function readSpend(text: string): number | null | undefined {
  const m = /total list (?:\$(\d+(?:\.\d+)?)|n\/a)/.exec(text)
  return m ? (m[1] === undefined ? null : Number(m[1])) : undefined
}

export const keepSpend = (read: number | null | undefined, prev: { turn: number; usd: number | null }, turn: number): number | null =>
  read !== undefined ? read : prev.turn === turn ? prev.usd : null

export const bursarOn = (config: unknown): boolean => (config as { experimental?: { bursar?: unknown } } | null)?.experimental?.bursar === true

export const meterEstimate = (i: { estimate?: Estimate; waiting?: boolean; agents?: number }, bursar: boolean): Estimate | undefined =>
  bursar && i.estimate && (!i.waiting || i.agents) ? i.estimate : undefined

const hex = (c: string): number[] => [1, 3, 5].map(k => parseInt(c.slice(k, k + 2), 16))
const toHex = (v: number[]): string => '#' + v.map(x => Math.round(x).toString(16).padStart(2, '0')).join('')
const mix = (a: number[], b: number[], t: number): number[] => a.map((x, k) => x + (b[k] - x) * t)

const ramp = (x: number, c: MeterColours): string => toHex(mix(hex(c.rampLow), hex(c.rampHigh), x))

// Orange only past the estimate, so a job within it never reads as hot.
function colourAt(v: number, c: MeterColours): string {
  if (v <= 1) return ramp(v ** 0.85, c)
  const hot = hex(c.rampHot)
  return toHex(v <= 1.5 ? mix(hex(c.rampHigh), hot, (v - 1) / 0.5) : mix(hot, hex(c.fix), Math.min(1, v - 1.5)))
}

export function barColours(ratio: number, n: number, c: MeterColours): string[] {
  const cells = Array.from({ length: n }, (_, i) => (i + 1) / n)
  if (ratio <= 1) {
    const lit = Math.round(ratio * n)
    return cells.map((p, i) => (i < lit ? colourAt(p, c) : c.track))
  }
  return cells.map(p => colourAt(ratio * p ** (1 / ratio ** 3), c))
}

export const figureColour = (ratio: number, c: MeterColours): string =>
  ratio <= 1 ? ramp(Math.max(0.57, ratio ** 0.85), c) : colourAt(ratio, c)

const MIN_BAR = 1

const costSide = (v: number | null): string => (v === null ? '—' : `$${v.toFixed(2)}`)

// The estimate drops trailing zeros ($0.8, $14); the spent side keeps two decimals while it ticks.
export const costFigure = (spent: number | null, est: number): string => `${costSide(spent)} / $${+est.toFixed(2)}`

const clock = (s: number): string => {
  const two = (n: number) => String(n).padStart(2, '0')
  return s < 60 ? `${s}s` : s < 3600 ? `${Math.floor(s / 60)}m ${two(s % 60)}s` : `${Math.floor(s / 3600)}h ${two(Math.floor(s / 60) % 60)}m`
}

// Tenths of a second under a minute, so the counter visibly runs.
const timeSpentText = (ms: number): string => (ms < 60_000 ? `${(Math.floor(Math.max(0, ms) / 100) / 10).toFixed(1)}s` : clock(Math.floor(ms / 1000)))

// The estimate rounds to the unit it shows: whole seconds under an hour, whole minutes from it; a zero last unit goes (12m, 4h).
const timeEstText = (ms: number): string => {
  const s = ms / 1000
  return clock(s < 3599.5 ? Math.round(s) : Math.round(s / 60) * 60).replace(/ 00[sm]$/, '')
}

export const timeFigure = (spentMs: number, estMs: number): string => `${timeSpentText(spentMs)} / ${timeEstText(estMs)}`

export const leftPad = (width: number, len: number): number => Math.floor((width - len) / 2)

const SKELETON = ['░░░░░', '░░░']

// No estimate yet (null cost and time): ░ figures and empty bars keep the rows' shape, as the Usage tab does while it loads.
export function stackedRows(room: number, cost: { spent: number | null; est: number } | null, time: { spent: number; est: number } | null, c: MeterColours): [Piece[], Piece[]] {
  // Spent figures right-align before the slash and estimates left-align after it, so both slashes share a column.
  const [costFig, timeFig] = cost && time ? [costFigure(cost.spent, cost.est), timeFigure(time.spent, time.est)].map(f => f.split(' / ')) : [SKELETON, SKELETON]
  const fit = Math.max(costFig[0].length, timeFig[0].length)
  const right = 3 + Math.max(costFig[1].length, timeFig[1].length)
  // Two spaces each side of the bar, so a spent figure that widens shortens both bars by a cell.
  const left = fit
  const n = room - 8 - left - right
  const bars = n >= MIN_BAR
  // No bars: the figure follows the label. Narrower, the estimate goes, then the label, then the whole side, so a row never overflows.
  const whole = bars || room >= 5 + left + right
  const label = room >= 5 + left
  const row = (title: string, [spent, est]: string[], ratio: number | null): Piece[] => {
    if (room < left) return []
    const head: Piece = { text: label ? `${title}${bars ? '  ' : ' '}` : '', color: c.label }
    const figure: Piece[] = [{ text: spent.padStart(left), color: ratio === null || !cost ? c.note : figureColour(ratio, c) }, ...(whole ? [{ text: ` / ${est}`.padEnd(right), color: c.note }] : [])]
    const showBar = bars && ratio !== null
    const pad = { text: ' '.repeat(bars ? room - head.text.length - (showBar ? n : 0) - left - right : 0), color: c.note }
    if (!showBar) return [head, pad, ...figure]
    const lit = Math.round(Math.min(ratio, 1) * n)
    const cells = barColours(ratio, n, c).map((color, i) => ({ text: ratio > 1 || i < lit ? '▰' : '▱', color }))
    return [head, ...cells, pad, ...figure]
  }
  if (!cost || !time) return [row('cost', costFig, 0), row('time', timeFig, 0)]
  return [row('cost', costFig, cost.spent === null ? null : cost.spent / cost.est), row('time', timeFig, time.spent / time.est)]
}
