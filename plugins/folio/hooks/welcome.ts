import type { EngineInterface } from 'claude-code'

import { cells, tidy } from './prompt'

// The engine's own logo: each row's start, its body over the eyes' colour, and its end.
export const LOGO = [[' ▐', '▛███▛█', ''], ['▝▜', '█████', '█▀'], [' ▝▝   ▝▝', '', '']] as const

export type Ask = { text: string; at: number }
export type Start = { version: string; ask?: Ask }

const ASK_MIN = 12
// shortcut: an ask older than the last 256 KB of history is not found, so the folder shows; read further back if users miss it.
const TAIL = 256 * 1024

// The version as primer's FIND prints it: the last v* tag, or the tag CI cuts next when ahead.
const VERSION = `f=$(readlink -f "\${CLAUDE_CONFIG_DIR:-$HOME/.claude}/hooks/claudzilla-update.sh") && [ -f "$f" ] && r=$(git -C "\${f%/*}" rev-parse --show-toplevel) || exit 1
last=$(git -C "$r" describe --tags --abbrev=0 --match 'v[0-9]*' 2>/dev/null)
next=$([ -n "$last" ] && git -C "$r" log --format='%s%n%b' "$last..HEAD" | sh "$r/.github/next-version.sh" "$last")
printf '%s\\n' "\${next:-$last}"`

// The newest ask typed in `cwd` that says what the work was: a command, a `!` line, a lone paste or a short reply such as "go" does not.
export function lastAsk(history: string, cwd: string, skip: Set<string>): Ask | undefined {
  for (const line of history.split('\n').reverse()) {
    try {
      const row = JSON.parse(line)
      if (row.project !== cwd || skip.has(row.sessionId)) continue
      const text = tidy(row.display).replace(/\[(Pasted text|Image) #[^\]]*\]/g, '').replace(/\s+/g, ' ').trim()
      if (!/^(!|\/[\w:-]+(\s|$))/.test(text) && cells(text) >= ASK_MIN) return { text, at: Number(row.timestamp) }
    } catch {}
  }
  return undefined
}

export const ago = (ms: number) => {
  const m = Math.floor(ms / 60_000)
  return m < 1 ? 'just now' : m < 60 ? `${m}m ago` : m < 1440 ? `${Math.floor(m / 60)}h ago` : `${Math.floor(m / 1440)}d ago`
}

export async function readStart($: EngineInterface, hideAsk = false): Promise<Start> {
  const dir = (await $.env.get('CLAUDE_CONFIG_DIR').catch(() => undefined)) || `${(await $.env.get('HOME').catch(() => undefined)) ?? ''}/.claude`
  const version = $.process.run(['sh', '-c', VERSION], { timeoutMs: 5000 }).then(r => (r.exitCode === 0 ? r.stdout.trim().replace(/^v/, '') : ''), () => '')
  if (hideAsk) return { version: await version }
  // Sessions still running, this one included: their asks are not where you left off.
  const running = new Set<string>([await $.session.id()])
  const files = (await $.fs.list(`${dir}/sessions`).catch(() => [])).filter(f => f.name.endsWith('.json'))
  await Promise.all(files.map(async f => {
    const id = await $.fs.read(`${dir}/sessions/${f.name}`).then(text => JSON.parse(text as string)?.sessionId).catch(() => undefined)
    if (id) running.add(id)
  }))
  const file = `${dir}/history.jsonl`
  const history = await $.fs.stat(file).then(({ size }) => $.fs.read(file, { offset: Math.max(0, size - TAIL), length: TAIL }) as Promise<string>).catch(() => '')
  return { version: await version, ask: lastAsk(history, await $.session.root(), running) }
}
