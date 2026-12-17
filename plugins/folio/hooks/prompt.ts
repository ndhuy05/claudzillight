const graphemes = new Intl.Segmenter()
const pieces = (text: string) => [...graphemes.segment(text)].map(s => s.segment)

export const cells = (text: string) =>
  pieces(text).reduce((sum, g) =>
    sum + (/\p{Emoji_Presentation}|[ᄀ-ᅟ⺀-꓏가-힣豈-﫿＀-｠￠-￦\u{1F000}-\u{1FAFF}\u{20000}-\u{3FFFF}\uFE0F]/u.test(g) ? 2 : 1), 0)

// Word wrap to `room` cells, keeping indentation and space runs; a word longer than room is cut by grapheme, taking at least one per line.
export const wrap = (text: string, room: number) => text.split('\n').flatMap(para => {
  const out: string[] = []
  let line = ''
  for (const word of para.split(/(?<= )/)) {
    const next = line + word
    if (cells(next.trimEnd()) <= room) { line = next; continue }
    if (line) out.push(line.trimEnd())
    line = ''
    let width = 0
    for (const g of pieces(word)) {
      const gw = cells(g)
      if (line && width + gw > room) { out.push(line); line = ''; width = 0 }
      line += g
      width += gw
    }
  }
  if (line || !out.length) out.push(line.trimEnd())
  return out
})

export type ReadText = (path: string, offset: number, length: number) => Promise<string>
// `rows`: per prompt id prefix, the text of each attachment row the engine draws under its card; `last` is the prompt still collecting them.
// `calls`: the same per tool call id, for a tool hook's rows; `results`: calls whose result was read, so their rows are all in.
// `owner`: per prompt or attachment uuid, the prompt id prefix whose card the rows chained from it draw under.
export type Scan = { offset: number; times: Map<string, number>; rows: Map<string, string[]>; calls: Map<string, string[]>; results: Set<string>; owner: Map<string, string>; last: string; run: Promise<unknown>; skipping: boolean }
export const newScan = (): Scan => ({ offset: 0, times: new Map(), rows: new Map(), calls: new Map(), results: new Set(), owner: new Map(), last: '', run: Promise.resolve(), skipping: false })

// Attachment types the engine's renderer draws as one `⎿` row; any other type renders null (Claude Code 2.1.335).
const DRAWN = new Set(['file', 'directory', 'at_mention_reference', 'compact_file_reference', 'nested_memory', 'dynamic_skill', 'hook_system_message', 'skill_listing', 'agent_listing_delta', 'hook_blocking_error'])
const draws = (a: { type?: string; isInitial?: boolean; hookEvent?: string; addedTypes?: string[]; builtInPluginTypes?: string[] }) =>
  a.type === 'skill_listing' ? !a.isInitial
    : a.type === 'agent_listing_delta' ? !a.isInitial && (a.addedTypes ?? []).some(t => !(a.builtInPluginTypes ?? []).includes(t))
    : a.type === 'hook_blocking_error' ? a.hookEvent !== 'Stop' && a.hookEvent !== 'SubagentStop'
      : DRAWN.has(a.type ?? '')
const ATTACHMENT = /"attachment":\{"type":"(\w+)"/
// A tool hook's row follows its call, not the prompt.
const TOOL_HOOKS = new Set(['PreToolUse', 'PostToolUse', 'PostToolUseFailure'])
// Only a hook message is long enough to wrap; '' stands for a one-line row.
const rowText = (a: { type?: string; hookName?: string; content?: unknown }) =>
  a.type === 'hook_system_message' ? `${a.hookName} says: ${String(a.content ?? '')}` : ''
// The engine wraps a `  ⎿  ` row's text in what that 5-column prefix leaves (66 columns, 2.1.332).
export const rowLines = (texts: string[] | undefined, columns: number) =>
  (texts ?? []).reduce((sum, t) => sum + (t ? wrap(t, Math.max(columns - 5, 1)).length : 1), 0)
const add = (map: Map<string, string[]>, key: string, text: string) => map.set(key, [...(map.get(key) ?? []), text])

const bytes = (s: string) => new TextEncoder().encode(s).length

// Reads at least once, so a known prompt still collects attachment rows written after it.
const scanMore = async (read: ReadText, path: string, scan: Scan, found: () => boolean, chunk: number) => {
  for (let first = true; first || !found(); first = false) {
    let text = await read(path, scan.offset, chunk)
    if (!text) break
    const full = bytes(text) >= chunk
    let dropped = false
    if (scan.skipping) {
      const i = text.indexOf('\n')
      if (i < 0) { if (!full) break; scan.offset += chunk; continue }
      const head = text.slice(0, i)
      // a read that starts mid-character decodes each cut byte as one U+FFFD
      const cut = /^\uFFFD*/.exec(head)![0].length
      scan.offset += cut + bytes(head.slice(cut)) + 1
      text = text.slice(i + 1)
      scan.skipping = false
      dropped = true
    }
    const lines = text.split('\n')
    lines.pop()
    for (const line of lines) {
      scan.offset += bytes(line) + 1
      const kind = ATTACHMENT.exec(line)?.[1]
      // An attachment whose kind the regex missed is found by its row type.
      if (kind ? kind !== 'queued_command' : line.includes('"type":"attachment"') && !line.includes('"queued_command"')) {
        try {
          const row = JSON.parse(line)
          // Attachments chain from their prompt by parentUuid, so rows written between them don't break the run.
          const owner = scan.owner.get(row.parentUuid)
          if (owner && typeof row.uuid === 'string') scan.owner.set(row.uuid, owner)
          const a = row.attachment
          if (!DRAWN.has(a?.type) || !draws(a)) continue
          if (typeof a.toolUseID === 'string' && TOOL_HOOKS.has(a.hookEvent)) add(scan.calls, a.toolUseID, rowText(a))
          else if (owner) add(scan.rows, owner, rowText(a))
        } catch {}
        continue
      }
      // Log rows such as api-request-blob carry no parentUuid and draw nothing; an escaped one in their text can't match.
      if (!line.includes('"parentUuid":')) continue
      // Any other row, such as the reply, ends the run of attachments under the card.
      scan.last = ''
      if (!line.includes('"type":"user"') && !line.includes('"queued_command"')) continue
      try {
        const row = JSON.parse(line)
        const ms = Date.parse(row.timestamp)
        const sent = row.type === 'user' || (row.type === 'attachment' && row.attachment?.type === 'queued_command')
        if (sent && typeof row.uuid === 'string' && Number.isFinite(ms)) scan.times.set(row.uuid.slice(0, ID_PREFIX), ms)
        const results = Array.isArray(row.message?.content) ? row.message.content.filter((c: { type?: string }) => c?.type === 'tool_result') : []
        for (const c of results) if (typeof c.tool_use_id === 'string') scan.results.add(c.tool_use_id)
        const tool = results.length > 0
        if (sent && typeof row.uuid === 'string' && !tool) scan.owner.set(row.uuid, scan.last = row.uuid.slice(0, ID_PREFIX))
      } catch {}
    }
    if (!lines.length) {
      if (dropped) continue
      if (!full) break
      // shortcut: a prompt row longer than chunk gets no time, and an attachment that long breaks its prompt's chain,
      // so neither it nor the drawn attachments after it get a rail row; read on to its end if users paste or mention that much
      scan.offset += chunk
      scan.skipping = true
    }
  }
}

// The engine renames a multi-block message id by zeroing its last 12 characters, so rows match on the first 24.
export const ID_PREFIX = 24

export function sentAt(read: ReadText, path: string, scan: Scan, id: string, chunk = 4 * 1024 * 1024): Promise<number | undefined> {
  if (!path) return Promise.resolve(undefined)
  scan.run = scan.run.then(() => scanMore(read, path, scan, () => scan.times.has(id), chunk)).catch(() => {})
  return scan.run.then(() => scan.times.get(id.slice(0, ID_PREFIX)))
}

// Reads until every call's result is in, so `calls` holds all their hook rows.
export function callsSeen(read: ReadText, path: string, scan: Scan, ids: string[], chunk = 4 * 1024 * 1024): Promise<unknown> {
  if (!path) return Promise.resolve()
  scan.run = scan.run.then(() => scanMore(read, path, scan, () => ids.every(id => scan.results.has(id)), chunk)).catch(() => {})
  return scan.run
}
