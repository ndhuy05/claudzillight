import type { EngineInterface } from 'claude-code'

// Fixed accent colours; claudzilla.json's palette key overrides them. Copied byte for byte into margin, folio,
// primer (each plugin is cached on its own).
export const DEFAULTS = {
  shared: { label: '#9d7cd8', faint: '#808080', idle: '#808080', action: '#7fd88f', dirty: '#f5a742', churn: '#7fd88f', muted: '#808286', lit: '#0f1c28', prompt: '#e0a878', flash: '#2f6b45', tableLine: '#263240' },
  hud: {
    rampLow: '#0e2042', rampHigh: '#a8d6ff', rampHot: '#ffaa5a', track: '#1e2a3a', note: '#404750', cwdLow: '#4a6b8a', cwdHigh: '#93b4e0',
    profile: '#5f9ea8', version: '#9d6554', divider: '#263240', sweep: '#ffecc8', model: '#7fb6d9', skill: '#93b4e0', thinking: '#a98fd9',
    clock: '#8da6c2', session: null as string | null, remote: '#6cc28a',
  },
  margin: {
    compacted: '#f5a742', latest: '#fab283', ahead: '#d4b860', behind: '#b48ead', card: '#030507', hairline: '#3a424a', faded: '#555555',
    pill: { green: '#1d3a2a', gray: '#2a2e33', purple: '#2e2640', red: '#3a2030', yellow: '#3a3220', blue: '#1c2f44', cyan: '#173538' },
    types: { feat: '#98c379', fix: '#e06c75', refactor: '#61afef', perf: '#d19a66', docs: '#e5c07b', test: '#56b6c2' },
    status: { M: '#e5c07b', A: '#98c379', D: '#e06c75', U: '#e06c75', R: '#61afef', C: '#61afef', '?': '#56b6c2' },
    usage: { systemTools: '#c9a27e', skills: '#d9a441' },
  },
}
export type Palette = typeof DEFAULTS

const isTable = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v)

// Overlays raw on a copy of DEFAULTS; ignored names each path that has no default or a value other than #rrggbb.
export function mergePalette(raw: unknown): { palette: Palette; ignored: string[] } {
  const palette: Palette = JSON.parse(JSON.stringify(DEFAULTS))
  const ignored: string[] = []
  const walk = (into: Record<string, unknown>, from: unknown, path: string) => {
    if (!isTable(from)) return void ignored.push(path)
    for (const [key, value] of Object.entries(from)) {
      const at = `${path}.${key}`
      if (!Object.hasOwn(into, key)) ignored.push(at)
      else if (isTable(into[key])) walk(into[key] as Record<string, unknown>, value, at)
      else if (typeof value === 'string' && /^#[0-9a-f]{6}$/i.test(value)) into[key] = value
      else ignored.push(at)
    }
  }
  if (raw !== undefined) walk(palette, raw, 'palette')
  return { palette, ignored }
}

// User-level claudzilla.json only: a project file must not recolour the shared status line.
export async function readPalette($: EngineInterface): Promise<{ palette: Palette; ignored: string[] }> {
  const dir = (await $.env.get('CLAUDE_CONFIG_DIR').catch(() => undefined)) || `${(await $.env.get('HOME').catch(() => undefined)) ?? ''}/.claude`
  return mergePalette(await $.fs.read(`${dir}/claudzilla.json`).then(text => JSON.parse(text)?.palette).catch(() => undefined))
}
