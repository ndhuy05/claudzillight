const graphemes = new Intl.Segmenter()
const pieces = (text: string) => [...graphemes.segment(text)].map(s => s.segment)

// eslint-disable-next-line no-control-regex
const CONTROLS = /[\x00-\x08\x0b-\x1f\x7f-\x9f]/g

export const cells = (text: string) =>
  pieces(text).reduce((sum, g) =>
    sum + (/\p{Emoji_Presentation}|[ᄀ-ᅟ⺀-꓏가-힣豈-﫿＀-｠￠-￦\u{1F000}-\u{1FAFF}\u{20000}-\u{3FFFF}\uFE0F]/u.test(g) ? 2 : 1), 0)

// The prompt as typed: paste tag lines are the engine's, not the user's, and so is the line break before a closing one.
export const unpaste = (text: string) =>
  text.replace(/^<pasted_content id="[^"]*">$\n?/gm, '').replace(/\n?^<\/pasted_content id="[^"]*">$/gm, '')

// Display only: the sent text keeps its tabs, controls, blank lines and paste tags.
export const tidy = (text: string) =>
  unpaste(text).replace(/\t/g, ' ').replace(CONTROLS, '')
    .replace(/^(?:[ \t]*\n)+/, '').replace(/(?:\n[ \t]*)+$/, '').replace(/\n(?:[ \t]*\n){2,}/g, '\n\n')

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

// The turn line's `done 3:12 am`, in the engine's own 12-hour form.
export const doneAt = (ms: number) => {
  const d = new Date(ms)
  return `${d.getHours() % 12 || 12}:${String(d.getMinutes()).padStart(2, '0')} ${d.getHours() < 12 ? 'am' : 'pm'}`
}

export type ReadText = (path: string, offset: number, length: number) => Promise<string>
// `rows`: per prompt id prefix, the text of each attachment row the engine draws under its card; `last` is the prompt still collecting them.
// `calls`: the same per tool call id, for a tool hook's rows; `results`: calls whose result was read, so their rows are all in.
// `drawn`: per tool call id, the rows the engine draws right under the call's own row, chained from its result; `callOf`: per result or attachment uuid, the call it chains from.
// `stops`: per reply id prefix or tool call id right after stop hook rows, the text of each row the engine draws there ('' for the `∷ Ran N stop hooks` row); `stopChain`: the summary or reply block the next reply block chains from, with the texts it takes; `hidden` when that block is a call that draws no row.
// `owner`: per prompt or attachment uuid, the prompt id prefix whose card the rows chained from it draw under.
// `answers`: per turn line id prefix, the text of the turn's last reply block; `turnOf` maps that block's id prefix back to the turn.
// `lastText` and `lastTextRow`: the newest reply block read.
export type Scan = { answers: Map<string, string>; turnOf: Map<string, string>; lastText: string; lastTextRow: string; offset: number; times: Map<string, number>; rows: Map<string, string[]>; calls: Map<string, string[]>; drawn: Map<string, string[]>; callOf: Map<string, string>; results: Set<string>; owner: Map<string, string>; stops: Map<string, string[]>; stopChain: { last: string; texts: string[]; hidden?: boolean }; last: string; run: Promise<unknown>; skipping: boolean }
export const newScan = (): Scan => ({ answers: new Map(), turnOf: new Map(), lastText: '', lastTextRow: '', offset: 0, times: new Map(), rows: new Map(), calls: new Map(), drawn: new Map(), callOf: new Map(), results: new Set(), owner: new Map(), stops: new Map(), stopChain: { last: '', texts: [] }, last: '', run: Promise.resolve(), skipping: false })

// Attachment types the engine's renderer draws as one `⎿` row; any other type renders null (Claude Code 2.1.335).
const DRAWN = new Set(['file', 'directory', 'at_mention_reference', 'compact_file_reference', 'nested_memory', 'dynamic_skill', 'hook_system_message', 'skill_listing', 'agent_listing_delta', 'hook_blocking_error'])
const draws = (a: { type?: string; isInitial?: boolean; hookEvent?: string; addedTypes?: string[]; builtInPluginTypes?: string[] }) =>
  a.type === 'skill_listing' ? !a.isInitial
    : a.type === 'agent_listing_delta' ? !a.isInitial && (a.addedTypes ?? []).some(t => !(a.builtInPluginTypes ?? []).includes(t))
    : a.type === 'hook_blocking_error' ? a.hookEvent !== 'Stop' && a.hookEvent !== 'SubagentStop'
      : DRAWN.has(a.type ?? '')
const ATTACHMENT = /"attachment":\{"type":"(\w+)"/
// Margin's intent report: its row draws nothing, so it must not break a run of edits.
export const INTENT_TOOL = 'mcp__margin__intent'
// Tools drawn as an empty row, by another plugin or the engine: folio never folds, counts or joins them.
export const HIDDEN_TOOLS = new Set(['mcp__primer__compact_draft', 'ListAgents'])
// The uuid of the tool result row that answers `parent`, else ''.
const resultOf = (line: string, parent: string) => {
  if (!line.includes('"tool_result"')) return ''
  try {
    const row = JSON.parse(line)
    return row.parentUuid === parent && typeof row.uuid === 'string' ? row.uuid : ''
  } catch { return '' }
}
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
          // So do attachments from a call's result, such as a folder's CLAUDE.md that a Read loaded.
          const call = scan.callOf.get(row.parentUuid)
          if (call && typeof row.uuid === 'string') scan.callOf.set(row.uuid, call)
          const a = row.attachment
          if (!DRAWN.has(a?.type) || !draws(a)) continue
          if (typeof a.toolUseID === 'string' && TOOL_HOOKS.has(a.hookEvent)) add(scan.calls, a.toolUseID, rowText(a))
          else if (owner) add(scan.rows, owner, rowText(a))
          else if (call) add(scan.drawn, call, rowText(a))
        } catch {}
        continue
      }
      // Log rows such as api-request-blob carry no parentUuid and draw nothing; an escaped one in their text can't match.
      if (!line.includes('"parentUuid":')) continue
      // Any other row, such as the reply, ends the run of attachments under the card.
      scan.last = ''
      // Every reply block chained from a summary with context sits under its rows, whichever block draws first.
      const stop = line.includes('"subtype":"stop_hook_summary"')
      if (stop || line.includes('"type":"assistant"')) {
        try {
          const row = JSON.parse(line)
          const chain = scan.stopChain
          // A tool row is keyed by its call id, not by its block's uuid.
          const blocks: any[] = Array.isArray(row.message?.content) ? row.message.content : []
          const uses = blocks.filter(c => c?.type === 'tool_use' && typeof c.id === 'string')
          const said = blocks.filter(c => c?.type === 'text').map(c => String(c.text ?? '')).join('\n\n')
          if (row.type === 'assistant' && said.trim()) { scan.lastText = said; scan.lastTextRow = String(row.uuid ?? '').slice(0, ID_PREFIX) }
          const calls: string[] = uses.map((c: any) => c.id)
          if (stop) {
            const ctx = (Array.isArray(row.hookAdditionalContext) ? row.hookAdditionalContext : []).filter((c: unknown) => typeof c === 'string' && c)
            scan.stopChain = { last: row.uuid, texts: ctx.length ? ['', ...ctx.map((c: string) => `Stop hook says: ${c}`)] : [] }
          } else if (chain.texts.length && row.parentUuid === chain.last && typeof row.uuid === 'string') {
            scan.stops.set(row.uuid.slice(0, ID_PREFIX), chain.texts)
            for (const id of calls) scan.stops.set(id, chain.texts)
            chain.last = row.uuid
            // A call that draws no row passes the stop rows on to the row after its result.
            chain.hidden = uses.length > 0 && uses.every((c: any) => c.name === INTENT_TOOL || HIDDEN_TOOLS.has(c.name))
            // A reply's text takes the stop rows: a call after it sits under the reply, not under them.
            if (blocks.some(c => c?.type === 'text' && String(c.text ?? '').trim())) chain.texts = []
          } else {
            chain.texts = []
            // A known empty entry stops the next draws reading again for a reply with no stop rows.
            if (typeof row.uuid === 'string') scan.stops.set(row.uuid.slice(0, ID_PREFIX), [])
            for (const id of calls) scan.stops.set(id, [])
          }
        } catch {}
        continue
      }
      const after = scan.stopChain.hidden ? resultOf(line, scan.stopChain.last) : ''
      if (after) scan.stopChain = { last: after, texts: scan.stopChain.texts }
      else scan.stopChain.texts = []
      // A turn line's done time is its turn_duration row's.
      if (line.includes('"subtype":"turn_duration"')) {
        try {
          const row = JSON.parse(line)
          const ms = Date.parse(row.timestamp)
          if (typeof row.uuid === 'string') {
            const id = row.uuid.slice(0, ID_PREFIX)
            if (Number.isFinite(ms)) scan.times.set(id, ms)
            if (scan.lastText) scan.answers.set(id, scan.lastText)
            if (scan.lastTextRow) scan.turnOf.set(scan.lastTextRow, id)
          }
        } catch {}
        // The next turn's reply starts fresh, so a turn with no text has no Copy.
        scan.lastText = scan.lastTextRow = ''
        continue
      }
      if (!line.includes('"type":"user"') && !line.includes('"queued_command"')) continue
      try {
        const row = JSON.parse(line)
        const ms = Date.parse(row.timestamp)
        const sent = row.type === 'user' || (row.type === 'attachment' && row.attachment?.type === 'queued_command')
        if (sent && typeof row.uuid === 'string' && Number.isFinite(ms)) scan.times.set(row.uuid.slice(0, ID_PREFIX), ms)
        const results = Array.isArray(row.message?.content) ? row.message.content.filter((c: { type?: string }) => c?.type === 'tool_result') : []
        for (const c of results) if (typeof c.tool_use_id === 'string') scan.results.add(c.tool_use_id)
        const id = results[results.length - 1]?.tool_use_id
        if (typeof id === 'string' && typeof row.uuid === 'string') scan.callOf.set(row.uuid, id)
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

// Reads until the reply's stop hook rows are in or the file ends.
export function stopsSeen(read: ReadText, path: string, scan: Scan, key: string, chunk = 4 * 1024 * 1024): Promise<unknown> {
  if (!path) return Promise.resolve()
  scan.run = scan.run.then(() => scanMore(read, path, scan, () => scan.stops.has(key), chunk)).catch(() => {})
  return scan.run
}
