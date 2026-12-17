// `(`, `)`, `#` and `?` survive encodeURI but would end the markdown link or start a fragment or query.
export const href = (path: string, line: number) =>
  `file://${encodeURI(path).replace(/[()#?]/g, c => `%${c.charCodeAt(0).toString(16).toUpperCase()}`)}#L${line}`
