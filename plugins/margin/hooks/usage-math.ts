import type { Cause, Span, Split } from './tab-usage'

export type Cat = { name: string; tokens: number; colorKey: 'systemTools' | 'mcpTools' | 'systemPrompt' | 'memory' | 'skills' | 'messages' | 'free' | 'buffer' }

// Load order, the legend's top to bottom.
const ORDER: Cat['colorKey'][] = ['systemTools', 'mcpTools', 'systemPrompt', 'memory', 'skills', 'messages', 'free', 'buffer']
const NAMES: Record<Cat['colorKey'], string> = {
  systemTools: 'system tools',
  mcpTools: 'MCP tools',
  systemPrompt: 'system prompt',
  memory: 'memory files',
  skills: 'skills, agents',
  messages: 'messages',
  free: 'free',
  buffer: 'autocompact buffer',
}
const BY_ID: Record<string, Cat['colorKey']> = {
  system_tools: 'systemTools',
  mcp_tools: 'mcpTools',
  mcp_instructions: 'mcpTools',
  system_prompt: 'systemPrompt',
  memory_files: 'memory',
  skills: 'skills',
  custom_agents: 'skills',
  messages: 'messages',
  free_space: 'free',
  autocompact_buffer: 'buffer',
  compact_buffer: 'buffer',
}

// A row with an absent or unknown id goes by its kind, so the categories still add up to the window.
export function categories(rows: { id?: string; kind: string; tokens: number }[]): Cat[] {
  const sums = Object.fromEntries(ORDER.map(k => [k, 0])) as Record<Cat['colorKey'], number>
  for (const r of rows) {
    if (r.kind === 'deferred') continue
    const key = (r.id && BY_ID[r.id]) || (r.kind === 'free' ? 'free' : r.kind === 'buffer' ? 'buffer' : 'systemPrompt')
    sums[key] += r.tokens
  }
  return ORDER.map(k => ({ name: NAMES[k], tokens: sums[k], colorKey: k }))
}

// Largest remainder over integers; a tie goes to the earlier category.
export function gridCounts(tokens: number[], cells = 100): number[] {
  const total = tokens.reduce((n, t) => n + t, 0)
  if (total <= 0) return tokens.map(() => 0)
  const out = tokens.map(t => Math.floor((t * cells) / total))
  const order = tokens.map((t, i) => [(t * cells) % total, i]).sort((a, b) => b[0] - a[0] || a[1] - b[1])
  for (let left = cells - out.reduce((n, c) => n + c, 0), i = 0; left > 0; left--, i++) out[order[i][1]]++
  return out
}

export const fmtK = (tokens: number): string => `${tokens % 1000 === 0 ? tokens / 1000 : (tokens / 1000).toFixed(1)}k`

export const windowLabel = (window: number): string => (window >= 1e6 ? `${(window / 1e6).toFixed(1).replace(/\.0$/, '')}M` : `${Math.round(window / 1000)}k`)

export const barCells = (usd: number, max: number, cells: number): number => (max === 0 ? 0 : Math.max(1, Math.round((usd / max) * cells)))

// Chat always shows; the other causes hide at 0.
export function causeRows(causes: Cause[]): (Cause & { warn?: true })[] {
  return causes
    .filter(c => c.cause === 'chat' || c.usd > 0)
    .sort((a, b) => b.usd - a.usd)
    .map(c => (c.cause === 'cacheReread' ? { ...c, warn: true as const } : c))
}

const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']
// Parsed by hand: new Date('YYYY-MM-DD') reads as UTC and can land on the day before.
export function dayShort(key: string): string {
  const [y, m, d] = key.split('-').map(Number)
  return `${WEEKDAYS[new Date(y, m - 1, d).getDay()]} ${m}/${d}`
}

// Session is the span itself, so it lists no session split; a day split needs a span of days.
export function splitMenu(span: Span): Split[] {
  return ['model', 'agent', ...(span !== 'session' ? ['session' as const] : []), ...(span === 'week' || span === 'month' ? ['day' as const] : [])]
}

export function foldRows<T extends { label: string; usd: number }>(rows: T[], keep: number): (T | { label: string; usd: number; note: '' })[] {
  if (rows.length <= keep + 1) return rows
  const rest = rows.slice(keep)
  return [...rows.slice(0, keep), { label: `+${rest.length} more`, usd: rest.reduce((n, r) => n + r.usd, 0), note: '' as const }]
}

export const pickSplit = (current: Split, menu: Split[]): Split => (menu.includes(current) ? current : 'model')
