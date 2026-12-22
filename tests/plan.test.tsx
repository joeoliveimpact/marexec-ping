import { expect, test } from 'claude-code/testing'

// The Start work tab: urgent items (0.2.6) first, in red, with their kind's buttons;
// a plan with no urgent items looks exactly as before.
const PANE = {
  plugin: 'marexec-ping',
  component: 'Pane',
  requestId: 'marexec',
  props: {
    title: 'MAREXEC',
    isFocused: false,
    bodyColumns: 60,
    placement: 'dock',
    scroll: { offset: 0, bodyRows: 60 },
    view: {},
  },
} as const

const PLAN = 'mcp__marexec-ping__marexec_plan'

async function boot($: any, on: any) {
  on('command.register', () => ({ value: {} }))
  on('tool.register', () => ({ value: {} }))
  on('ui.open', () => ({ value: { isPlaced: true } }))
  on('store.get', (_: any, e: any) => ({ value: e.key === 'side' ? "Marco's Team" : undefined }))
  on('session.start', (_: any, e: any) => ({ cwd: e.cwd }))
  on('clock.now', () => ({ value: 1_000_000 }))
  on('tool.call', () => ({ result: {} }))
  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
}

async function workTab($: any, surface: 'terminal' | 'desktop') {
  const ui = await $.ui.mount({ ...PANE, surface })
  // 0.4.0: the Work tab's items are on Mine.
  await ui.press({ key: 'tab-mine' })
  return ui
}

// The headings and cards in drawing order, as one string per element.
async function order(ui: any) {
  const texts = await ui.findAll({ type: 'Text' })
  // 0.4.0 headings: "Needs you: decisions, keys, money", "Claude is on it".
  return texts.map((t: any) => t.text).filter((s: string) => /^(Urgent \(|Needs you:|Claude is on it)|^MAREXEC-\d+$/.test(s))
}

for (const surface of ['terminal', 'desktop'] as const) {
  test(`${surface}: a plan with no urgent items shows as before`, async ($, on) => {
    await boot($, on)
    await $.tool.call({ tool: PLAN, items: [
      { issue: 'MAREXEC-1', title: 'Claude job', who: 'claude', why: 'will fix' },
      { issue: 'MAREXEC-2', title: 'Your job', who: 'you', why: 'needs your click' },
    ] } as any)
    const ui = await workTab($, surface)
    expect(await ui.find({ type: 'Text', text: /^Urgent/ })).toBeUndefined()
    const seen = await order(ui)
    // 0.4.0: the approved demo's order, Needs you before Claude is on it.
    expect(seen[0]).toMatch(/^Needs you:/)
    expect(seen.findIndex((s: string) => /^Claude is on it/.test(s))).toBeGreaterThan(0)
    expect(await ui.find({ type: 'Button', text: 'Work on it together' })).toBeDefined()
    expect(await ui.find({ type: 'Button', text: 'Do it' })).toBeDefined()
    // 0.3.1 rows (the mockup): Done it and Not now sit in the row opened by its title (0.4.0: by its row).
    await ui.press({ key: 'row-MAREXEC-2' })
    expect(await ui.find({ type: 'Button', text: 'Done it' })).toBeDefined()
    await ui.press({ key: 'row-MAREXEC-1' })
    // 0.4.0: renamed Skip for now (Not now folds a card).
    expect(await ui.find({ type: 'Button', text: 'Skip for now' })).toBeDefined()
    await ui.unmount()
  })

  test(`${surface}: urgent items come first, in red, with their kind's buttons`, async ($, on) => {
    await boot($, on)
    await $.tool.call({ tool: PLAN, items: [
      { issue: 'MAREXEC-3', title: 'Hot for you', who: 'you', why: 'needs your yes now', urgent: true },
      { issue: 'MAREXEC-4', title: 'Hot for Claude', who: 'claude', why: 'will fix now', urgent: true },
      { issue: 'MAREXEC-5', title: 'Normal you', who: 'you', why: 'needs a click' },
      { issue: 'MAREXEC-6', title: 'Normal Claude', who: 'claude', why: 'will check' },
    ] } as any)
    const ui = await workTab($, surface)
    const heading = await ui.find({ type: 'Text', text: /^Urgent \(2\)/ })
    expect(heading?.props.color).toBe('error')
    const seen = await order(ui)
    expect(seen[0]).toMatch(/^Urgent \(2\)/)
    const at = (re: RegExp) => seen.findIndex((s: string) => re.test(s))
    expect(at(/MAREXEC-3/)).toBeLessThan(at(/^Needs you/))
    expect(at(/MAREXEC-4/)).toBeLessThan(at(/^Needs you/))
    expect(at(/MAREXEC-3/)).toBeGreaterThan(0)
    // 0.4.0: the demo's order, Needs you before Claude is on it.
    expect(at(/^Needs you:/)).toBeLessThan(at(/^Claude is on it/))
    // 0.3.1 rows (the mockup): urgent titles are red; the others are plain.
    expect((await ui.find({ type: 'Text', text: 'Hot for you' }))?.props.color).toBe('error')
    expect((await ui.find({ type: 'Text', text: 'Hot for Claude' }))?.props.color).toBe('error')
    expect((await ui.find({ type: 'Text', text: 'Normal you' }))?.props.color).toBeUndefined()
    expect((await ui.find({ type: 'Text', text: 'Normal Claude' }))?.props.color).toBeUndefined()
    // Two "you" cards (one urgent) each have both buttons; two "claude" cards each have theirs.
    expect(await ui.findAll({ type: 'Button', text: 'Work on it together' })).toHaveLength(2)
    expect(await ui.findAll({ type: 'Button', text: 'Do it' })).toHaveLength(2)
    // The why line of an urgent card is red (0.4.0: in the opened row, under What happens next).
    await ui.press({ key: 'row-MAREXEC-3' })
    expect((await ui.find({ type: 'Text', text: 'needs your yes now' }))?.props.color).toBe('error')
    await ui.press({ key: 'row-MAREXEC-4' })
    expect((await ui.find({ type: 'Text', text: 'will fix now' }))?.props.color).toBe('error')
    await ui.unmount()
  })
}

// A plan saved by 0.2.5 has no `urgent` key at all: it must still show as before.
test('a plan stored by 0.2.5 shows as before', async ($, on) => {
  on('state.get', (_: any, e: any, next: any) => (e.key === 'plan'
    ? { value: { value: { shape: 'plan-1', value: { at: 1_000_000, items: [
      { issue: 'MAREXEC-7', title: 'Old you', who: 'you', why: 'old click', state: 'todo', note: '', rank: 1 },
      { issue: 'MAREXEC-8', title: 'Old Claude', who: 'claude', why: 'old fix', state: 'todo', note: '', rank: 2 },
    ] } }, version: 1 } }
    : next(e)))
  await boot($, on)
  const ui = await workTab($, 'desktop')
  expect(await ui.find({ type: 'Text', text: /^Urgent/ })).toBeUndefined()
  // 0.4.0 headings (no counts in them).
  expect(await ui.find({ type: 'Text', text: /^Needs you:/ })).toBeDefined()
  expect(await ui.find({ type: 'Text', text: /^Claude is on it/ })).toBeDefined()
  expect(await ui.find({ key: 'tog-MAREXEC-7' })).toBeDefined()
  expect(await ui.find({ key: 'do-MAREXEC-8' })).toBeDefined()
  await ui.unmount()
})
