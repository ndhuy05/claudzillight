export type Estimate = { usd: number; min: number }
export type MeterColours = { label: string; note: string; track: string; border: string; rampLow: string; rampHigh: string; rampHot: string; fix: string }
type Piece = { text: string; color: string }

export const ESTIMATE_SCHEMA = { type: 'object', properties: { usd: { type: 'number' }, min: { type: 'number' } }, required: ['usd', 'min'] }

const pos = (n: unknown): n is number => typeof n === 'number' && Number.isFinite(n) && n > 0

export function readEstimate(raw: unknown): Estimate | undefined {
  const r = raw as { usd?: unknown; min?: unknown } | null
  return r && pos(r.usd) && pos(r.min) ? { usd: r.usd, min: r.min } : undefined
}

export const keepEstimate = (raw: unknown, prev: Estimate | undefined, sameTurn: boolean): Estimate | undefined =>
  readEstimate(raw) ?? (sameTurn ? prev : undefined)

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

const MIN_BAR = 4

function half(title: string, spent: string, est: string, ratio: number | null, width: number, c: MeterColours, n: number): Piece[] {
  const head: Piece = { text: `${title} `, color: c.label }
  if (ratio === null) return [head, { text: spent, color: c.note }]
  const figure: Piece[] = [{ text: spent, color: figureColour(ratio, c) }, { text: `/${est}`, color: c.note }]
  if (n < 1) return [head, ...figure]
  const lit = Math.round(Math.min(ratio, 1) * n)
  const cols = barColours(ratio, n, c)
  const cells = cols.map((color, i) => ({ text: ratio > 1 || i < lit ? '▰' : '▱', color }))
  const gap = { text: ' '.repeat(Math.max(1, barRoom(title, spent, est, width) - n + 1)), color: c.note }
  return [head, ...cells, gap, ...figure]
}

const barRoom = (title: string, spent: string, est: string, width: number): number => width - `${title} `.length - 1 - spent.length - `/${est}`.length

export function meterPieces(width: number, cost: { spent: number | null; est: number }, time: { spent: number; est: number }, c: MeterColours): Piece[] {
  const costSpent = cost.spent === null ? '—' : `$${cost.spent.toFixed(2)}`
  const costEst = cost.est.toFixed(2)
  const costRatio = cost.spent === null ? null : cost.spent / cost.est
  // A fixed decimal under 10 min keeps the figure's width, so the bars don't jump at each whole minute.
  const timeSpent = time.spent < 9.95 ? time.spent.toFixed(1) : String(Math.round(time.spent))
  const timeEst = `${time.est >= 10 ? Math.round(time.est) : Math.round(time.est * 10) / 10}m`
  let left = Math.floor((width - 3) / 2)
  const costRoom = barRoom('cost', costSpent, costEst, left)
  const timeRoom = barRoom('time', timeSpent, timeEst, width - 3 - left)
  const n = costRatio === null ? timeRoom : Math.floor((costRoom + timeRoom) / 2)
  if (n >= MIN_BAR) {
    // Equal bars fill the row, so the mark moves off centre by half the figure-length difference; an odd column goes to the time bar.
    if (costRatio !== null) left += n - costRoom
    const l = half('cost', costSpent, costEst, costRatio, left, c, n)
    const pad = left - l.reduce((s, p) => s + p.text.length, 0)
    if (pad > 0) l.push({ text: ' '.repeat(pad), color: c.note })
    const right = width - 3 - left
    return [...l, { text: ' ╎ ', color: c.border }, ...half('time', timeSpent, timeEst, time.spent / time.est, right, c, barRoom('time', timeSpent, timeEst, right))]
  }
  const room = barRoom('cost', costSpent, costEst, width)
  return half('cost', costSpent, costEst, costRatio, width, c, room >= MIN_BAR ? room : 0)
}
