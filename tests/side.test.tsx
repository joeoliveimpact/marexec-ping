import { expect, test } from 'claude-code/testing'

// 0.2.7: "Work on it together" opens a side session for that issue, and that session's pane
// shows the issue with all its buttons. The kit can't run the desktop app's start_session, so
// these tests answer it themselves; whether the app accepts a start from a press is live-only.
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
const FOCUS = 'mcp__marexec-ping__marexec_focus'
const DRAFT = 'mcp__marexec-ping__marexec_draft'
const START = 'mcp__ccd_session__start_session'
const ITEM = { issue: 'MAREXEC-3', title: 'Fix the quote form', who: 'you', why: 'needs your login' }

type Seen = { starts: any[]; submits: any[]; runs: string[][] }

// kv (0.4.1): a versioned store in memory, so a test can give the top session's heartbeat and read the inbox.
async function boot($: any, on: any, opts: { tools?: string[]; start?: any; check?: any; watching?: boolean; kv?: Record<string, any> } = {}) {
  const seen: Seen = { starts: [], submits: [], runs: [] }
  on('command.register', () => ({ value: {} }))
  on('tool.register', () => ({ value: {} }))
  on('ui.open', () => ({ value: { isPlaced: true } }))
  const kv = opts.kv
  if (kv) {
    const ver: Record<string, number> = {}
    on('store.get', (_: any, e: any) => (e.isVersioned ? { value: kv[e.key], version: ver[e.key] ?? 0 } : { value: kv[e.key] }))
    on('store.set', (_: any, e: any) => {
      const cur = ver[e.key] ?? 0
      if (e.ifVersion !== undefined && e.ifVersion !== cur) return { value: { isSet: false, version: cur } }
      kv[e.key] = JSON.parse(JSON.stringify(e.value))
      ver[e.key] = cur + 1
      return { value: e.ifVersion !== undefined ? { isSet: true, version: cur + 1 } : undefined }
    })
  } else on('store.get', (_: any, e: any) => ({ value: e.key === 'side' ? "Marco's Team" : undefined }))
  on('session.start', (_: any, e: any) => ({ cwd: e.cwd }))
  on('clock.now', () => ({ value: 1_000_000 }))
  on('tool.list', () => ({ value: (opts.tools ?? []).map(name => ({ name })) }))
  on('prompt.submit', (_: any, e: any) => { seen.submits.push(e); return { text: e.text } })
  on('process.run', (_: any, e: any) => {
    const args: string[] = e.argv ?? e.command ?? e.args ?? e
    seen.runs.push(args)
    const out = args.includes('--version') ? 'Python 3.12.0'
      // 0.4.0: the checker confirms a post with its comment id, and a move with the status Linear shows.
      : args.includes('--post') ? JSON.stringify({ ok: true, commentId: 'c-new' })
      : args.includes('--move') ? JSON.stringify({ ok: true, status: args[args.indexOf('--status') + 1], statusType: 'started' })
      : JSON.stringify(opts.check ?? { pings: [], issues: [], answered: {} })
    return { value: { exitCode: 0, stdout: out, stderr: '', isStdoutTruncated: false } }
  })
  on('clock.every', () => ({ value: undefined }))
  on('ui.status', () => ({ value: undefined }))
  if (opts.watching) {
    on('state.get', (_: any, e: any, next: any) => (e.key === 'watching' ? { value: { value: true, version: 1 } } : next(e)))
  }
  on('tool.call', (_: any, e: any) => {
    if (e.tool !== START) return { result: {} }
    seen.starts.push(e)
    return opts.start ?? { result: {}, text: 'Started session marexec-3 (local_abc).' }
  })
  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  return seen
}

async function workTab($: any, surface: 'terminal' | 'desktop') {
  const ui = await $.ui.mount({ ...PANE, surface })
  // 0.4.0: the Work tab's items are on Mine.
  await ui.press({ key: 'tab-mine' })
  return ui
}

const cardText = async (ui: any) => (await ui.findAll({ type: 'Text' })).map((t: any) => t.text).join(' | ')

for (const surface of ['terminal', 'desktop'] as const) {
  test(`${surface}: Work on it together opens a side session carrying the item`, async ($, on) => {
    const seen = await boot($, on, { tools: [START] })
    await $.tool.call({ tool: PLAN, items: [ITEM] } as any)
    const ui = await workTab($, surface)
    await ui.press({ key: 'tog-MAREXEC-3' })
    expect(seen.starts).toHaveLength(1)
    const s = seen.starts[0]
    expect(s.initiation).toBe('user_asked')
    expect(s.context).toBe('fresh')
    expect(s.title).toBe('MAREXEC-3: Fix the quote form')
    expect(s.background.length).toBeGreaterThanOrEqual(80)
    // The brief carries the pane item to the new session, word for word.
    expect(s.prompt).toContain(FOCUS)
    expect(s.prompt).toContain('"issue":"MAREXEC-3"')
    expect(s.prompt).toContain('"why":"needs your login"')
    expect(s.prompt).toContain('In a side session for one issue')
    expect(seen.submits).toHaveLength(0)
    // 0.4.0: the note is in the opened row (What happens next).
    await ui.press({ key: 'row-MAREXEC-3' })
    expect(await cardText(ui)).toContain('In its own session')
    // Handed over: no second session from this card, but Done it stays.
    expect(await ui.find({ type: 'Button', text: 'Work on it together' })).toBeUndefined()
    expect(await ui.find({ type: 'Button', text: 'Done it' })).toBeDefined()
    await ui.unmount()
  })
}

test('a refused start asks this session in chat, with the same brief', async ($, on) => {
  const seen = await boot($, on, { tools: [START], start: { result: {}, isError: true,
    text: "This session was started by another session, so it can't start sessions that way." } })
  await $.tool.call({ tool: PLAN, items: [ITEM] } as any)
  const ui = await workTab($, 'desktop')
  await ui.press({ key: 'tog-MAREXEC-3' })
  expect(seen.starts).toHaveLength(1)
  expect(seen.submits).toHaveLength(1)
  const text: string = seen.submits[0].text
  expect(text.startsWith('Open a side session for MAREXEC-3')).toBe(true)
  expect(text).toContain('When asked to open a side session')
  expect(text).toContain(seen.starts[0].prompt)
  // 0.4.0: the note is in the opened row (What happens next).
  await ui.press({ key: 'row-MAREXEC-3' })
  expect(await cardText(ui)).toContain('Asking this session to open it')
  await ui.unmount()
})

test('without a session tool (terminal, other apps) it works in this chat as before', async ($, on) => {
  const seen = await boot($, on, { tools: [] })
  await $.tool.call({ tool: PLAN, items: [ITEM] } as any)
  const ui = await workTab($, 'terminal')
  await ui.press({ key: 'tog-MAREXEC-3' })
  expect(seen.starts).toHaveLength(0)
  expect(seen.submits).toHaveLength(1)
  expect(seen.submits[0].text.startsWith("Let's work on MAREXEC-3 (Fix the quote form) together")).toBe(true)
  await ui.unmount()
})

const result = (r: any) => String(r?.result ?? r?.text ?? '')
const LINE = 'Working on MAREXEC-3. Results go to the top session.'

for (const surface of ['terminal', 'desktop'] as const) {
  // 0.4.1 (changed on purpose, plan Step 2): with a session watching the board, the side pane is one
  // line, with no board and no buttons, and its draft goes to the top session, never this pane.
  // Kept guards: no "Work on it together" inside its own session, and nothing posts from here.
  test(`${surface}: the side session's pane is one line, with no board and no buttons; its draft goes to the top session`, async ($, on) => {
    const kv: Record<string, any> = { side: "Marco's Team", top: { session: 'top-1', at: 1_000_000 - 60_000 } }
    const seen = await boot($, on, { tools: [START], kv })
    expect(result(await $.tool.call({ tool: FOCUS, ...ITEM } as any))).toContain("top session's MAREXEC pane")
    let ui = await $.ui.mount({ ...PANE, surface })
    expect(await cardText(ui)).toBe(LINE)
    expect(await ui.findAll({ type: 'Button' })).toHaveLength(0)
    await ui.unmount()
    const r = await $.tool.call({ tool: DRAFT, issue: 'MAREXEC-3', summary: 'Joe asked for the fix', reply: 'Fixed and tested.' } as any)
    expect(result(r)).toContain("sent to the top session's MAREXEC pane")
    expect(kv.inbox).toHaveLength(1)
    expect(kv.inbox[0]).toMatchObject({ issue: 'MAREXEC-3', at: 1_000_000, draft: { reply: 'Fixed and tested.', from: 'side', at: 1_000_000 } })
    ui = await $.ui.mount({ ...PANE, surface })
    expect(await cardText(ui)).toMatch(/^Working on MAREXEC-3\. Results go to the top session\. Last sent .+ (AM|PM)\. 1 waiting for the top session\.$/)
    expect(await ui.findAll({ type: 'Button' })).toHaveLength(0)
    expect(seen.runs.some(a => a.includes('--post'))).toBe(false)
    await ui.unmount()
  })

  // 0.4.1: the 0.4.0 test's checks, now for a side session with no session watching the board.
  test(`${surface}: with no session watching, the side pane says so and keeps the issue with all its buttons`, async ($, on) => {
    const seen = await boot($, on, { tools: [START] })
    await $.tool.call({ tool: FOCUS, ...ITEM } as any)
    let ui = await $.ui.mount({ ...PANE, surface })
    expect(await cardText(ui)).toContain(`${LINE} | No session is watching the board right now: results stay here.`)
    // 0.4.0: the why is in the opened row (What happens next).
    await ui.press({ key: 'row-MAREXEC-3' })
    expect(await cardText(ui)).toContain('needs your login')
    expect(await ui.find({ type: 'Button', text: 'Done it' })).toBeDefined()
    // This session IS the together session: no button to open yet another.
    expect(await ui.find({ type: 'Button', text: 'Work on it together' })).toBeUndefined()
    await ui.unmount()
    // A draft opens its card by itself, with Post, Edit and Skip, and Post really posts.
    const r = await $.tool.call({ tool: DRAFT, issue: 'MAREXEC-3', summary: 'Joe asked for the fix', reply: 'Fixed and tested.' } as any)
    expect(result(r)).toContain("stays in this session's MAREXEC pane, because no session is watching the board right now")
    ui = await $.ui.mount({ ...PANE, surface })
    // 0.4.0: the button says Post; the line under the reply says it hands the issue to Joe.
    expect(await ui.find({ type: 'Button', text: /^Post$/ })).toBeDefined()
    expect(await ui.find({ type: 'Button', text: 'Edit' })).toBeDefined()
    expect(await ui.find({ type: 'Button', text: 'Skip' })).toBeDefined()
    await ui.press({ key: 'ok-MAREXEC-3' })
    const post = seen.runs.find(a => a.includes('--post'))
    expect(post?.[post.indexOf('--post') + 1]).toBe('MAREXEC-3')
    const move = seen.runs.find(a => a.includes('--move'))
    expect(move?.[move.indexOf('--status') + 1]).toBe("Waiting on Joe's Team")
    await ui.unmount()
  })
}

test('the main pane drops a side-session item once its issue is answered', { timeoutMs: 15_000 }, async ($, on) => {
  const mine = "Waiting on Marco's Team"
  await boot($, on, {
    tools: [START], watching: true,
    check: {
      pings: [],
      issues: [
        { id: 'MAREXEC-3', title: 'Fix the quote form', status: mine, updatedAt: '' },
        { id: 'MAREXEC-4', title: 'Other', status: mine, updatedAt: '' },
        { id: 'MAREXEC-5', title: 'Plain', status: mine, updatedAt: '' },
      ],
      // Answered after the handover (the clock reads 1,000,000 when the buttons are pressed).
      answered: { 'MAREXEC-3': 1_100_000, 'MAREXEC-5': 1_100_000 },
    },
  })
  await $.tool.call({ tool: PLAN, items: [ITEM,
    { issue: 'MAREXEC-4', title: 'Other', who: 'you', why: 'needs a click' },
    { issue: 'MAREXEC-5', title: 'Plain', who: 'you', why: 'needs a yes' }] } as any)
  let ui = await workTab($, 'desktop')
  await ui.press({ key: 'tog-MAREXEC-3' })
  await ui.press({ key: 'tog-MAREXEC-4' })
  await ui.unmount()
  const ab = await $.ui.mount({ plugin: 'marexec-ping', component: 'AbovePrompt', surface: 'desktop', props: { hasSurvey: false } } as any)
  await ab.press({ key: 'check' })
  await ab.unmount()
  ui = await workTab($, 'desktop')
  expect(await ui.find({ key: 'w-MAREXEC-3' })).toBeUndefined()
  expect(await ui.find({ key: 'w-MAREXEC-4' })).toBeDefined()
  // An item never handed to a side session keeps 0.2.6's rules.
  expect(await ui.find({ key: 'w-MAREXEC-5' })).toBeDefined()
  await ui.unmount()
})
