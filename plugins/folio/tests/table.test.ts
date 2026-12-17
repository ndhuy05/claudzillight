import { expect, test } from 'claude-code/testing'

import { split } from '../hooks/register'

// Tables stay text, so Claude Code draws its own boxed grid with every column bar.
test('a top-level table stays text', () => {
  expect(split('Intro\n\n| a | b |\n|---|---|\n| 1 | 2 |')).toEqual([{ text: 'Intro\n\n| a | b |\n|---|---|\n| 1 | 2 |' }])
})

test('a table inside a fence stays code', () => {
  expect(split('```md\n| a |\n|---|\n```')).toEqual([{ code: { lang: 'md', body: '| a |\n|---|' } }])
})

test('a fence line right under a table ends it', () => {
  expect(split('| a |\n|---|\n| 1 |\n```ts | x\nlet a\n```')).toEqual([{ text: '| a |\n|---|\n| 1 |' }, { code: { lang: 'ts', body: 'let a' } }])
})

test("a reply holding only a table reaches Claude Code's own drawing whole", async ($, on) => {
  const seen: string[] = []
  on('ui.render', { component: 'AssistantMessage' }, (_$: any, e: any) => (seen.push(e.props.text), { type: 'Text' as const, children: [e.props.text] }))
  const text = '| a | b |\n|---|---|\n| 1 | 2 |'
  await $.ui.mount({ plugin: 'folio', surface: 'terminal', component: 'AssistantMessage', requestId: 't1', props: { text, isFirstOfReply: true }, viewport: { columns: 44, rows: 20 } })
  expect(seen).toEqual([text])
})
