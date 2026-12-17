import { expect, test } from 'claude-code/testing'

const props = {
  title: 'Panel',
  isFocused: false,
  bodyColumns: 44,
  placement: 'dock' as const,
  scroll: { offset: 0, bodyRows: 20 - 1 },
  view: {},
}

// Each engine read is a round trip, and a busy engine stalls one now and then: read one by one, a draw pays every stall.
test('the Overview draw sends its state reads together, not one after another', async ($, on) => {
  on('clock.now', () => ({ value: 0 }))
  let counting = false, live = 0, most = 0
  on('state.get', async ($, e, next) => {
    if (!counting) return next(e)
    most = Math.max(most, ++live)
    // Held a tick, so reads sent together are seen in flight at once.
    await new Promise(r => setTimeout(r, 1))
    try { return await next(e) } finally { live-- }
  })
  const ui = await $.ui.mount({ plugin: 'margin', surface: 'terminal', component: 'Pane', props, requestId: 'margin' })
  await ui.drawn()
  counting = true
  await ui.redraw({ ...props, bodyColumns: 45 })
  counting = false
  expect(most).toBeGreaterThan(1)
})
