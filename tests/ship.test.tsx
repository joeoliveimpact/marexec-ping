import { expect, mock, test } from 'claude-code/testing'

// 0.3.0 Ship It / Ship All: one test per guard in the spec's section 6 table (G1..G9), plus the
// Done tab and the list that loads itself. The fixtures use the real MAREXEC shapes: agent-tagged
// comments, a description whose brackets Linear escaped, full 64-character sha256 values.
const PANE = {
  plugin: 'marexec-ping',
  component: 'Pane',
  requestId: 'marexec',
  props: { title: 'MAREXEC', isFocused: false, bodyColumns: 60, placement: 'dock', scroll: { offset: 0, bodyRows: 60 }, view: {} },
} as const
const BAND = { plugin: 'marexec-ping', component: 'AbovePrompt', surface: 'desktop', props: { hasSurvey: false } } as const

const PLAN = 'mcp__marexec-ping__marexec_plan'
const STATUS = 'mcp__marexec-ping__marexec_plan_status'
const DRAFT = 'mcp__marexec-ping__marexec_draft'
const CHECK = 'mcp__marexec-ping__marexec_ship_check'
const MINE = "Waiting on Joe's Team"
const THEIRS = "Waiting on Marco's Team"

// The live sha256 of the file each item changes; the before-post names its first 16 characters.
const live = (n: number) => `${n.toString(16)}f3c9a1b7e4d2c8a0b5e6f1d3c7a9b2e4f6d8c0a1b3e5f7d9c2a4b6e8f0d1c3a5`.slice(0, 64)
const before = (n: number) => `[Joe's agent] Before-change for MAREXEC-${n}: pin the lookup to list #1201.\n\n` +
  `What: one line in list-lookup.mjs.\n- /root/xe/list-lookup.mjs sha256 ${live(n).slice(0, 16)}\n` +
  'Check: three real rows come back from #1201.\nUndo: restore list-lookup.mjs.bak-121126.'

type World = { unanswered?: boolean; ready?: any; issues: any[]; bodies: Record<string, string>; titles: Record<string, string>; submits: any[]; runs: string[][]; toasts: string[] }

async function boot($: any, on: any, items: any[] = [], issues?: any[], savedTab?: string) {
  const w: World = {
    issues: issues ?? [1, 2, 3, 4].map(n => ({ id: `MAREXEC-${n}`, title: `Change ${n}`, status: MINE, updatedAt: '2026-12-11T10:00:00Z' })),
    bodies: Object.fromEntries([1, 2, 3, 4].map(n => [`c${n}`, before(n)])),
    titles: {}, submits: [], runs: [], toasts: [],
  }
  const clock = mock.clock(on, { now: 1_000_000 })
  on('command.register', () => ({ value: {} }))
  on('tool.register', () => ({ value: {} }))
  on('ui.open', () => ({ value: { isPlaced: true } }))
  on('ui.status', () => ({ value: undefined }))
  on('ui.toast', (_: any, e: any) => { w.toasts.push(String(e.text ?? e)); return { value: undefined } })
  on('ui.notify', () => ({ value: { isSent: true } }))
  on('store.get', (_: any, e: any) => ({ value: e.key === 'side' ? "Joe's Team" : undefined }))
  on('state.get', (_: any, e: any, next: any) => (e.key === 'watching' ? { value: { value: true, version: 1 } }
    : e.key === 'tab' && savedTab ? { value: { value: savedTab, version: 1 } } : next(e)))
  on('session.start', (_: any, e: any) => ({ cwd: e.cwd }))
  on('tool.list', () => ({ value: [] }))
  on('prompt.submit', (_: any, e: any) => { w.submits.push(e); return { text: e.text } })
  on('process.run', (_: any, e: any) => {
    const args: string[] = e.argv ?? e.command ?? e.args ?? e
    w.runs.push(args)
    const at = (flag: string) => args[args.indexOf(flag) + 1]!
    const ok = (out: string) => ({ value: { exitCode: 0, stdout: out, stderr: '', isStdoutTruncated: false } })
    if (args.includes('--version')) return ok('Python 3.12.0')
    if (args.includes('--comment')) {
      const body = w.bodies[at('--comment-id')]
      return body === undefined ? { value: { exitCode: 1, stdout: '', stderr: 'error: not found', isStdoutTruncated: false } }
        : ok(JSON.stringify({ id: at('--comment-id'), body, title: w.titles[at('--comment')] ?? '', answered: !w.unanswered }))
    }
    // 0.4.0: the checker confirms a post with its comment id, and a move with the status Linear shows.
    if (args.includes('--post')) return ok(JSON.stringify({ ok: true, commentId: 'c-new' }))
    if (args.includes('--move')) return ok(JSON.stringify({ ok: true, status: at('--status'), statusType: 'started' }))
    return ok(JSON.stringify({ pings: [], issues: w.issues, answered: {}, ready: w.ready ?? {} }))
  })
  on('tool.call', () => ({ result: {} }))
  on('turn.complete', (_: any, e: any) => ({ text: e.answer }))
  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  await clock.settle()
  if (items.length) await $.tool.call({ tool: PLAN, rank: rankOf(w), items } as any)
  return { w, clock }
}

// The rank number of the latest ranking the pane asked for; a list echoes it so it can ship.
const rankOf = (w: World) => [...w.submits].reverse().map(x => String(x.text).match(/rank: (\d+)/)).find(Boolean)?.[1]
const RANK = "Use the marexec-ping:start-work skill to pick the next MAREXEC tasks. side: Joe's Team, team: Marco - Exec"
const asked = (w: World) => w.submits.map(x => String(x.text).split(', rank:')[0])
const ready = (n: number, extra: any = {}) => ({ issue: `MAREXEC-${n}`, title: `Change ${n}`, who: 'claude',
  why: 'will build, check and apply', ship: true, approvedCommentId: `c${n}`, what: `change ${n}`, risky: false, ...extra })
const ships = (w: World) => w.submits.filter(s => /^Ship MAREXEC-/.test(s.text)).map(s => s.text.match(/^Ship (MAREXEC-\d+)/)![1])
// 0.4.0: Ship It and Ship All moved to the Build tab (Build it, Build all).
const pane = async ($: any, tab = 'build') => {
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  await ui.press({ key: `tab-${tab}` })
  return ui
}
// The end of the agent's turn, where Ship All starts its next item.
const endTurn = ($: any, extra: any = {}) => $.turn.complete({ answer: '', durationMs: 1, isAborted: false, turnId: 't', reason: 'answer', ...extra } as any)
const result = (r: any) => String(r?.result ?? r?.text ?? '')
// The agent's side of one clean ship: GO from the gate, the after-post on the card, done.
async function shipClean($: any, n: number) {
  const go = await $.tool.call({ tool: CHECK, issue: `MAREXEC-${n}`, files: [{ path: '/root/xe/list-lookup.mjs', sha256: live(n) }] } as any)
  expect(result(go)).toMatch(/^GO/)
  await $.tool.call({ tool: DRAFT, issue: `MAREXEC-${n}`, summary: 'Shipped', reply: `Done: change ${n}. Checked with 3 quotes. Undo: restore the .bak.` } as any)
  await $.tool.call({ tool: STATUS, issue: `MAREXEC-${n}`, state: 'done', note: 'Undo: restore list-lookup.mjs.bak-121126' } as any)
}

test('G1: only ship:true items get Ship It, and Ship All runs only those', async ($, on) => {
  const { w } = await boot($, on, [
    ready(1),
    // Has an approved comment id, but the skill did not judge it ready.
    { ...ready(2), ship: false },
    ready(3),
    { ...ready(4), approvedCommentId: undefined },
  ], [
    { id: 'MAREXEC-1', title: 'Change 1', status: MINE, updatedAt: '2026-12-11T10:00:00Z' },
    { id: 'MAREXEC-2', title: 'Change 2', status: MINE, updatedAt: '2026-12-11T10:00:00Z' },
    { id: 'MAREXEC-3', title: 'Change 3', status: THEIRS, updatedAt: '2026-12-11T10:00:00Z' },
    { id: 'MAREXEC-4', title: 'Change 4', status: MINE, updatedAt: '2026-12-11T10:00:00Z' },
  ])
  const ui = await pane($)
  expect(await ui.find({ key: 'ship-MAREXEC-1' })).toBeDefined()
  expect(await ui.find({ key: 'ship-MAREXEC-2' })).toBeUndefined()
  expect(await ui.find({ key: 'ship-MAREXEC-3' })).toBeUndefined()
  expect(await ui.find({ key: 'ship-MAREXEC-4' })).toBeUndefined()
  // 0.4.0: "Ship all (1)" is now Build all, its count in the pill.
  expect(await ui.find({ key: 'ship-all' })).toBeDefined()
  expect(await ui.find({ type: 'Text', text: '1 ready to build' })).toBeDefined()
  await ui.press({ key: 'ship-all' })
  expect(ships(w)).toEqual(['MAREXEC-1'])
  await ui.unmount()
})

test('G2: the approved text is frozen by hash; an edit after the press stops the Ship', async ($, on) => {
  const { w } = await boot($, on, [ready(1)])
  const ui = await pane($)
  await ui.press({ key: 'ship-MAREXEC-1' })
  expect(ships(w)).toEqual(['MAREXEC-1'])
  expect(w.submits.at(-1).text).toContain(before(1))
  w.bodies.c1 = before(1).replace('#1201', '#1202')
  const r = await $.tool.call({ tool: CHECK, issue: 'MAREXEC-1', files: [{ path: '/root/xe/list-lookup.mjs', sha256: live(1) }] } as any)
  expect(result(r)).toMatch(/^STOP: the approved text changed/)
  // The run is over and the item waits for the person; a later "done" does not count as shipped.
  await $.tool.call({ tool: STATUS, issue: 'MAREXEC-1', state: 'done', note: 'applied anyway' } as any)
  await ui.unmount()
  const done = await pane($, 'history')
  expect(await done.find({ type: 'Text', text: /^Shipped/ })).toBeUndefined()
  await done.unmount()
})

test('G3: a live file that drifted from its before-hash stops the build and asks for a rebuild', async ($, on) => {
  const { w } = await boot($, on, [ready(1)])
  const ui = await pane($)
  await ui.press({ key: 'ship-MAREXEC-1' })
  const r = await $.tool.call({ tool: CHECK, issue: 'MAREXEC-1', files: [{ path: '/root/xe/list-lookup.mjs', sha256: live(9) }] } as any)
  expect(result(r)).toMatch(/^STOP: drift/)
  expect(result(r)).toContain('new before-change')
  // A file not measured at all is drift too.
  await $.tool.call({ tool: PLAN, rank: rankOf(w), items: [ready(2)] } as any)
  await ui.press({ key: 'ship-MAREXEC-2' })
  expect(ships(w)).toEqual(['MAREXEC-1', 'MAREXEC-2'])
  expect(result(await $.tool.call({ tool: CHECK, issue: 'MAREXEC-2', files: [] } as any))).toMatch(/^STOP: drift/)
  await ui.unmount()
})

test('G4: Ship All runs one at a time; the next starts only after the last one is drafted and done', async ($, on) => {
  const { w } = await boot($, on, [ready(1), ready(2)])
  const ui = await pane($)
  await ui.press({ key: 'ship-all' })
  expect(ships(w)).toEqual(['MAREXEC-1'])
  // 0.4.0 fix pass: the second-press check is gone (a queued row has no button to press); the
  // run-claim test below presses a button still drawn during a run.
  expect(result(await $.tool.call({ tool: CHECK, issue: 'MAREXEC-1', files: [{ path: 'x', sha256: live(1) }] } as any))).toMatch(/^GO/)
  await $.tool.call({ tool: DRAFT, issue: 'MAREXEC-1', summary: 's', reply: 'Done: change 1. Undo: restore the .bak.' } as any)
  expect(ships(w)).toEqual(['MAREXEC-1'])
  await $.tool.call({ tool: STATUS, issue: 'MAREXEC-1', state: 'done', note: 'Undo: restore the .bak' } as any)
  expect(ships(w)).toEqual(['MAREXEC-1'])
  await endTurn($)
  expect(ships(w)).toEqual(['MAREXEC-1', 'MAREXEC-2'])
  await ui.unmount()
})

test('G4: "done" with no after-post drafted does not start the next item', async ($, on) => {
  const { w } = await boot($, on, [ready(1), ready(2)])
  const ui = await pane($)
  await ui.press({ key: 'ship-all' })
  await $.tool.call({ tool: CHECK, issue: 'MAREXEC-1', files: [{ path: 'x', sha256: live(1) }] } as any)
  await $.tool.call({ tool: STATUS, issue: 'MAREXEC-1', state: 'done', note: 'done' } as any)
  await endTurn($)
  expect(ships(w)).toEqual(['MAREXEC-1'])
  await ui.unmount()
})

// 0.4.0 follow-up: the G4 test's second press finds no button now, so the run claim is pressed here
// through a button still drawn during the run: a risky item's Build (asks first), which Build all left out.
test('G4: a Build button still drawn while a Ship runs starts no second Ship (the run claim)', async ($, on) => {
  const { w } = await boot($, on, [ready(1), ready(2, { risky: true })])
  const ui = await pane($)
  await ui.press({ key: 'ship-all' })
  expect(ships(w)).toEqual(['MAREXEC-1'])
  expect((await ui.find({ key: 'ship-MAREXEC-2' }))?.props.label).toBe('Build (asks first)')
  await ui.press({ key: 'ship-MAREXEC-2' })
  expect(ships(w)).toEqual(['MAREXEC-1'])
  expect(w.toasts).toContain('A Ship is already running: MAREXEC-1')
  // The running item has no button of its own to press twice.
  expect(await ui.find({ key: 'ship-MAREXEC-1' })).toBeUndefined()
  await ui.unmount()
})

test('G5: Ship All stops at the first failure; nothing behind it starts', async ($, on) => {
  const { w } = await boot($, on, [ready(1), ready(2), ready(3)])
  const ui = await pane($)
  await ui.press({ key: 'ship-all' })
  await shipClean($, 1)
  await endTurn($)
  expect(ships(w)).toEqual(['MAREXEC-1', 'MAREXEC-2'])
  await $.tool.call({ tool: STATUS, issue: 'MAREXEC-2', state: 'needs_you', note: 'needs your login' } as any)
  await endTurn($)
  expect(ships(w)).toEqual(['MAREXEC-1', 'MAREXEC-2'])
  expect(w.toasts.some(t => t.startsWith('Ship All stopped at MAREXEC-2') && t.includes('MAREXEC-3'))).toBe(true)
  await ui.unmount()
})

test('G6: Ship All skips risky items and lists them for a yes in chat', async ($, on) => {
  const { w } = await boot($, on, [
    ready(1, { risky: true }),
    ready(2, { risky: undefined }),
    ready(3, { title: 'Rotate the calendar login token' }),
    ready(4),
  ])
  const ui = await pane($)
  // 0.4.0: no "Needs your yes in chat" heading; Build all and the pill ("1 ready to build").
  expect(await ui.find({ key: 'ship-all' })).toBeDefined()
  // The pill counts what Ship all would run, as in the mockup; risky ones carry a "Your yes" tag.
  expect(await ui.find({ type: 'Text', text: '1 ready to build' })).toBeDefined()
  expect(await ui.findAll({ type: 'Text', text: 'Your yes' })).toHaveLength(3)
  await ui.press({ key: 'ship-all' })
  expect(ships(w)).toEqual(['MAREXEC-4'])
  expect(w.toasts.some(t => /skips MAREXEC-1, MAREXEC-2, MAREXEC-3/.test(t))).toBe(true)
  await ui.unmount()
})

test('G7: the watch flags ready items but never ships one', { timeoutMs: 15_000 }, async ($, on) => {
  const { w, clock } = await boot($, on)
  const rank = rankOf(w)
  w.submits.length = 0
  await $.tool.call({ tool: PLAN, rank, items: [ready(1), ready(2)] } as any)
  expect(w.toasts).toContain('2 ready to ship')
  // A tick with nothing changed on the board: no prompt at all.
  await clock.advance(10 * 60_000)
  expect(w.submits).toEqual([])
  const ui = await pane($)
  // 0.4.0: the Work tab's badge is now the pill.
  expect(await ui.find({ type: 'Text', text: '2 ready to build' })).toBeDefined()
  await ui.unmount()
  // A tick after the board changed: one re-rank, still no Ship.
  w.issues = w.issues.map(i => (i.id === 'MAREXEC-1' ? { ...i, updatedAt: '2026-12-11T11:00:00Z' } : i))
  await clock.advance(10 * 60_000)
  expect(asked(w)).toEqual([RANK])
  expect(ships(w)).toEqual([])
})

test("G8: an item Marco's agent builds shows Post my OK, never Ship It", async ($, on) => {
  const { w } = await boot($, on, [ready(1, { theyBuild: true })])
  let ui = await pane($)
  expect(await ui.find({ key: 'ship-MAREXEC-1' })).toBeUndefined()
  expect(await ui.find({ key: 'ship-all' })).toBeUndefined()
  // 0.4.0: Post my OK is a Needs you row on Mine (no "Approved, Marco's agent builds it" heading).
  await ui.press({ key: 'tab-mine' })
  expect(await ui.find({ key: 'okay-MAREXEC-1' })).toBeDefined()
  await ui.press({ key: 'okay-MAREXEC-1' })
  await ui.unmount()
  ui = await pane($, 'mine')
  expect(await ui.find({ type: 'Button', text: /^Post$/ })).toBeDefined()
  expect(w.runs.some(a => a.includes('--post'))).toBe(false)
  await ui.unmount()
})

test("G8: a Ship press on a before-change by Marco's agent is refused and turns into Post my OK", async ($, on) => {
  const { w } = await boot($, on, [ready(1, { approvedCommentId: 'description' })])
  w.bodies.description = "\\[Marco's agent\\] Before-change. Nothing on the box is changed.\n\nsha256 " + live(1).slice(0, 16)
  let ui = await pane($)
  await ui.press({ key: 'ship-MAREXEC-1' })
  expect(ships(w)).toEqual([])
  await ui.unmount()
  ui = await pane($, 'mine')
  expect(await ui.find({ key: 'okay-MAREXEC-1' })).toBeDefined()
  await ui.press({ key: 'tab-build' })
  expect(await ui.find({ key: 'ship-MAREXEC-1' })).toBeUndefined()
  await ui.unmount()
})

test('G9: during a Ship the agent cannot write to Linear; the result goes on a card the person posts', async ($, on) => {
  const { w } = await boot($, on, [ready(1)])
  const ui = await pane($)
  await ui.press({ key: 'ship-MAREXEC-1' })
  for (const tool of ['mcp__aperture__Linear_save_comment', 'mcp__aperture__Linearjoe_save_issue']) {
    const r: any = await $.tool.call({ tool, issueId: 'MAREXEC-1', body: 'Shipped it' } as any)
    expect(r.isError === true || r.deny !== undefined).toBe(true)
  }
  await shipClean($, 1)
  expect(w.runs.some(a => a.includes('--post') || a.includes('--move'))).toBe(false)
  await ui.unmount()
  const mine = await pane($, 'mine')
  await mine.press({ key: 'row-MAREXEC-1' })
  expect(await mine.find({ type: 'Button', text: /^Post$/ })).toBeDefined()
  await mine.unmount()
  const done = await pane($, 'history')
  expect(await done.find({ type: 'Text', text: /^Shipped/ })).toBeDefined()
  expect(await done.find({ type: 'Text', text: /restore list-lookup/ })).toBeDefined()
  await done.unmount()
  // Once the Ship turn has ended, Linear tools pass as before.
  await endTurn($)
  const after: any = await $.tool.call({ tool: 'mcp__aperture__Linear_save_comment', issueId: 'MAREXEC-1', body: 'x' } as any)
  expect(after.isError === true || after.deny !== undefined).toBe(false)
})

for (const surface of ['terminal', 'desktop'] as const) {
  test(`${surface}: no Start work button; Check now re-ranks; skipped items go to History and come back`, async ($, on) => {
    const { w } = await boot($, on, [ready(1), { issue: 'MAREXEC-2', title: 'Change 2', who: 'claude', why: 'will fix' }])
    const ui = await $.ui.mount({ ...PANE, surface })
    expect(await ui.find({ type: 'Button', text: 'Start work' })).toBeUndefined()
    w.submits.length = 0
    // 0.4.0: Check now re-ranks a board that changed (an unchanged one keeps its list).
    w.issues = w.issues.map(i => (i.id === 'MAREXEC-4' ? { ...i, updatedAt: '2026-12-11T11:00:00Z' } : i))
    await ui.press({ key: 'check-now' })
    expect(asked(w)).toEqual([RANK])
    // While the list is being re-ranked nothing can be shipped (0.4.0: Ship It is on the Build tab).
    await ui.press({ key: 'tab-build' })
    expect(await ui.find({ key: 'ship-MAREXEC-1' })).toBeUndefined()
    await $.tool.call({ tool: PLAN, rank: rankOf(w), items: [ready(1), { issue: 'MAREXEC-2', title: 'Change 2', who: 'claude', why: 'will fix' }] } as any)
    // 0.4.0: "Ready to ship (1)" is one Build it row; "Claude can do now (1)" is the Claude is on it row on Mine.
    expect(await ui.findAll({ type: 'Button', text: 'Build it' })).toHaveLength(1)
    await ui.press({ key: 'tab-mine' })
    expect(await ui.find({ type: 'Text', text: 'Claude is on it' })).toBeDefined()
    expect(await ui.find({ key: 'w-MAREXEC-2' })).toBeDefined()
    await ui.press({ key: 'row-MAREXEC-2' })
    await ui.press({ key: 'no-MAREXEC-2' })
    expect(await ui.find({ key: 'w-MAREXEC-2' })).toBeUndefined()
    await ui.press({ key: 'tab-history' })
    expect(await ui.find({ type: 'Text', text: /^Skipped/ })).toBeDefined()
    await ui.press({ key: 'back-MAREXEC-2' })
    expect(await ui.find({ key: 'w-MAREXEC-2' })).toBeDefined()
    await ui.unmount()
  })
}

test('G2: a go that went stale (the issue changed after ranking) is refused and the list re-ranks', async ($, on) => {
  const { w } = await boot($, on, [ready(1)])
  // Marco comments "wait, use #1202" after the ranking; the issue stays in our column.
  w.issues = w.issues.map(i => (i.id === 'MAREXEC-1' ? { ...i, updatedAt: '2026-12-11T10:30:00Z' } : i))
  w.submits.length = 0
  const ui = await pane($)
  await ui.press({ key: 'ship-MAREXEC-1' })
  expect(ships(w)).toEqual([])
  expect(asked(w)).toEqual([RANK])
  await ui.unmount()
})

test('G2: an indent change in the approved text counts as a change', async ($, on) => {
  const { w } = await boot($, on, [ready(1)])
  w.bodies.c1 = before(1) + '\n```yaml\nkeep:\n  list: 1201\n```'
  const ui = await pane($)
  await ui.press({ key: 'ship-MAREXEC-1' })
  w.bodies.c1 = before(1) + '\n```yaml\nkeep:\nlist: 1201\n```'
  const r = await $.tool.call({ tool: CHECK, issue: 'MAREXEC-1', files: [{ path: 'x', sha256: live(1) }] } as any)
  expect(result(r)).toMatch(/^STOP: the approved text changed/)
  await ui.unmount()
})

test('G3: the short prefixes printed in the post are not accepted as measured hashes', async ($, on) => {
  await boot($, on, [ready(1)])
  const ui = await pane($)
  await ui.press({ key: 'ship-MAREXEC-1' })
  const r = await $.tool.call({ tool: CHECK, issue: 'MAREXEC-1', files: [{ path: 'x', sha256: live(1).slice(0, 16) }] } as any)
  expect(result(r)).toMatch(/^STOP: drift/)
  await ui.unmount()
})

test("G8: only our own agent's before-change ships: a curly-apostrophe tag or no tag is refused", async ($, on) => {
  const { w } = await boot($, on, [ready(1), ready(2)])
  w.bodies.c1 = '**[Marco\u2019s agent]** Before-change: pin list #1201.\nsha256 ' + live(1).slice(0, 16)
  w.bodies.c2 = 'Before-change, written by Marco: pin list #1201. Joe\'s agent builds nothing here.'
  let ui = await pane($)
  await ui.press({ key: 'ship-MAREXEC-1' })
  await ui.unmount()
  ui = await pane($)
  await ui.press({ key: 'ship-MAREXEC-2' })
  expect(ships(w)).toEqual([])
  await ui.unmount()
})

test('G9: Linear stays blocked for the rest of the Ship turn, and shell and Composio routes are blocked too', async ($, on) => {
  await boot($, on, [ready(1)])
  const ui = await pane($)
  await ui.press({ key: 'ship-MAREXEC-1' })
  const denied = async (call: any) => { const r: any = await $.tool.call(call); return r.isError === true || r.deny !== undefined }
  expect(await denied({ tool: 'Bash', command: 'python scripts/marexec_ping.py --post MAREXEC-1 < reply.txt' })).toBe(true)
  expect(await denied({ tool: 'PowerShell', command: 'C:\\Workspaces\\composio-test\\aperture-call.ps1 -Tool Linear_save_comment -ArgsFile a.json' })).toBe(true)
  expect(await denied({ tool: 'mcp__aperture__composio_COMPOSIO_MULTI_EXECUTE_TOOL', tools: [{ tool_slug: 'LINEAR_CREATE_LINEAR_COMMENT' }] })).toBe(true)
  expect(await denied({ tool: 'mcp__1a2b3c__save_comment', issueId: 'MAREXEC-1', body: 'x' })).toBe(true)
  // 0.4.1: Linear's newer tool names. Writes are blocked; its reads still pass.
  for (const tool of ['mcp__aperture__Linear_PostComment', 'mcp__aperture__Linear_UpdateIssue', 'mcp__aperture__Linearjoe_CreateIssue',
    'mcp__aperture__Linear_DeleteComment', 'mcp__aperture__Linear_ArchiveProject', 'mcp__1a2b3c__PostComment',
    'mcp__1a2b3c__BatchUpdateIssues', 'mcp__1a2b3c__UpsertIssue', 'mcp__1a2b3c__CloseIssue', 'mcp__aperture__Linear_FindOrCreateIssue',
    'mcp__1a2b3c__FindOrCreateIssue', 'mcp__aperture__Linear_postComment']) {
    expect(await denied({ tool, target: { type: 'Issue', id: 'MAREXEC-1' }, body: 'x' })).toBe(true)
  }
  for (const tool of ['mcp__aperture__Linear_ListIssues', 'mcp__aperture__Linear_RetrieveEntities', 'mcp__aperture__Linear_GetCurrentUser',
    'mcp__aperture__Linear_SearchDocumentation', 'mcp__aperture__Linear_list_comments', 'mcp__1a2b3c__RetrieveEntities',
    'mcp__stats__Nonlinear_fit', 'Read', 'mcp__Claude_Browser__read_page', 'mcp__aperture__GitHub_get_file_contents',
    'mcp__DaVinci_Resolve_Studio__get_resolve_status', 'mcp__plugin_engineering_linear__get_issue']) {
    expect(await denied({ tool, issueId: 'MAREXEC-1' })).toBe(false)
  }
  await shipClean($, 1)
  // Shipped, but the same turn is still running: still blocked.
  expect(await denied({ tool: 'mcp__aperture__Linear_save_comment', issueId: 'MAREXEC-1', body: 'x' })).toBe(true)
  await endTurn($)
  expect(await denied({ tool: 'mcp__aperture__Linear_save_comment', issueId: 'MAREXEC-1', body: 'x' })).toBe(false)
  expect(await denied({ tool: 'Bash', command: 'git status' })).toBe(false)
  await ui.unmount()
})

test('a re-rank between two Ship All items waits, and the next item keeps its frozen approval', async ($, on) => {
  const { w } = await boot($, on, [ready(1), ready(2)])
  const ui = await pane($)
  await ui.press({ key: 'ship-all' })
  await shipClean($, 1)
  w.submits.length = 0
  await ui.press({ key: 'check-now' })
  expect(w.submits).toEqual([])
  await endTurn($)
  expect(ships(w)).toEqual(['MAREXEC-2'])
  // The skill re-ranks mid-Ship: MAREXEC-2 keeps its freeze and still gets GO.
  await $.tool.call({ tool: PLAN, rank: rankOf(w), items: [ready(2), ready(3)] } as any)
  expect(result(await $.tool.call({ tool: CHECK, issue: 'MAREXEC-2', files: [{ path: 'x', sha256: live(2) }] } as any))).toMatch(/^GO/)
  await ui.unmount()
})

test('G9: the Linear block never spills into a later turn that runs no Ship', async ($, on) => {
  const { w } = await boot($, on, [ready(1), ready(2)])
  const denied = async () => { const r: any = await $.tool.call({ tool: 'mcp__aperture__Linear_save_comment', issueId: 'MAREXEC-12', body: 'x' } as any); return r.isError === true || r.deny !== undefined }
  // A press refused before any Ship prompt (the approved change can't be read).
  delete w.bodies.c1
  let ui = await pane($)
  await ui.press({ key: 'ship-MAREXEC-1' })
  expect(ships(w)).toEqual([])
  expect(await denied()).toBe(false)
  await ui.unmount()
  // A Ship whose turn ended waiting for a yes, then stopped from the pane.
  ui = await pane($)
  await ui.press({ key: 'ship-MAREXEC-2' })
  expect(await denied()).toBe(true)
  await endTurn($)
  await ui.press({ key: 'ship-cancel' })
  expect(await denied()).toBe(false)
  await ui.unmount()
})

test('G2: a late answer to an older ranking request never ships, even after the board changed', { timeoutMs: 15_000 }, async ($, on) => {
  const { w, clock } = await boot($, on)
  const first = rankOf(w)
  // Marco comments while that ranking is still running; the next watch tick asks for a new one.
  w.issues = w.issues.map(i => (i.id === 'MAREXEC-1' ? { ...i, updatedAt: '2026-12-11T10:04:00Z' } : i))
  await clock.advance(10 * 60_000)
  expect(asked(w).filter(x => x === RANK)).toHaveLength(2)
  // The first ranking's list arrives late, read before the comment: nothing in it ships.
  await $.tool.call({ tool: PLAN, rank: first, items: [ready(1)] } as any)
  w.submits.length = 0
  const ui = await pane($)
  expect(await ui.find({ key: 'ship-MAREXEC-1' })).toBeUndefined()
  await ui.press({ key: 'ship-MAREXEC-1' }).catch(() => undefined)
  expect(ships(w)).toEqual([])
  // That late list doesn't end the newer ranking: Check now still waits for it.
  await ui.press({ key: 'check-now' })
  expect(asked(w)).toEqual([])
  await ui.unmount()
})

test('a list made in chat while the pane\'s ranking runs does not end that ranking', async ($, on) => {
  const { w } = await boot($, on)
  await $.tool.call({ tool: PLAN, items: [ready(1)] } as any)
  w.submits.length = 0
  const ui = await pane($)
  await ui.press({ key: 'check-now' })
  expect(asked(w)).toEqual([])
  await ui.unmount()
})

test('G2: an older ranking that answers after the newer one never ships', { timeoutMs: 15_000 }, async ($, on) => {
  const { w, clock } = await boot($, on)
  const first = rankOf(w)
  w.issues = w.issues.map(i => (i.id === 'MAREXEC-1' ? { ...i, updatedAt: '2026-12-11T10:04:00Z' } : i))
  await clock.advance(10 * 60_000)
  const second = rankOf(w)
  expect(second).not.toBe(first)
  // The newer ranking answers first, then the older one's list lands on top of it.
  await $.tool.call({ tool: PLAN, rank: second, items: [{ issue: 'MAREXEC-3', title: 'Change 3', who: 'claude', why: 'will fix' }] } as any)
  await $.tool.call({ tool: PLAN, rank: first, items: [ready(1)] } as any)
  const ui = await pane($)
  expect(await ui.find({ key: 'ship-MAREXEC-1' })).toBeUndefined()
  // The older list was dropped: the newer one is still what the pane shows (0.4.0: on Mine).
  await ui.press({ key: 'tab-mine' })
  expect(await ui.find({ key: 'w-MAREXEC-3' })).toBeDefined()
  expect(await ui.find({ key: 'w-MAREXEC-1' })).toBeUndefined()
  await ui.unmount()
})

test('G2: a comment that lands while the ranking runs (same rank) keeps the go stale', { timeoutMs: 15_000 }, async ($, on) => {
  const { w, clock } = await boot($, on)
  const rank = rankOf(w)
  // Marco comments while the ranking is still under way; Check now pulls the board but holds the ranking.
  w.issues = w.issues.map(i => (i.id === 'MAREXEC-1' ? { ...i, updatedAt: '2026-12-11T10:04:00Z' } : i))
  await clock.advance(5 * 60_000)
  const ui = await pane($)
  await ui.press({ key: 'check-now' })
  expect(asked(w).filter(x => x === RANK)).toHaveLength(1)
  // The list it asked for arrives, read before the comment: the press sees the change and refuses.
  await $.tool.call({ tool: PLAN, rank, items: [ready(1)] } as any)
  w.submits.length = 0
  // 0.4.0: Check now opens Mine; Ship It is on the Build tab.
  await ui.press({ key: 'tab-build' })
  await ui.press({ key: 'ship-MAREXEC-1' })
  expect(ships(w)).toEqual([])
  await ui.unmount()
})

test('a ranking that never answers is asked again after 10 minutes, and Check now says why it waits', { timeoutMs: 15_000 }, async ($, on) => {
  const { w, clock } = await boot($, on)
  w.submits.length = 0
  const ui = await pane($)
  await ui.press({ key: 'check-now' })
  expect(asked(w)).toEqual([])
  expect(w.toasts.some(t => t.startsWith('A ranking is already under way'))).toBe(true)
  await ui.unmount()
  // Nothing changed on the board, but the lost ranking is asked again at the next tick past 10 minutes.
  await clock.advance(10 * 60_000)
  expect(asked(w)).toEqual([RANK])
  // Still no answer (a long turn holds the queue): it is asked again only once, not every tick.
  await clock.advance(20 * 60_000)
  expect(asked(w)).toEqual([RANK])
})

test('G2: a list with no rank number (asked in chat, not by the pane) cannot ship', async ($, on) => {
  // The pane's own ranking has answered, so nothing is pending: only the missing number blocks Ship.
  await boot($, on, [{ issue: 'MAREXEC-3', title: 'Change 3', who: 'claude', why: 'will fix' }])
  await $.tool.call({ tool: PLAN, items: [ready(1)] } as any)
  const ui = await pane($)
  expect(await ui.find({ key: 'ship-MAREXEC-1' })).toBeUndefined()
  expect(await ui.find({ key: 'ship-all' })).toBeUndefined()
  await ui.unmount()
})

test('the ranking prompt carries the checker\'s ship candidates and asks for one quiet line', async ($, on) => {
  const { w } = await boot($, on, [ready(1)])
  w.ready = { 'MAREXEC-58': { comment: 'c58', replies: 1 }, 'MAREXEC-59': { comment: 'c59', replies: 1 },
    'MAREXEC-60': { comment: 'c60', replies: 1 }, 'MAREXEC-61': { comment: 'c61', replies: 1 } }
  // 0.4.0: Check now re-ranks a board that changed (an unchanged one keeps its list).
  w.issues = w.issues.map(i => (i.id === 'MAREXEC-4' ? { ...i, updatedAt: '2026-12-11T11:00:00Z' } : i))
  w.submits.length = 0
  const ui = await pane($)
  await ui.press({ key: 'check-now' })
  const text = String(w.submits.at(-1)?.text ?? '')
  expect(text).toContain('Pane refresh: after marexec_plan, say one short line in chat, not the list.')
  expect(text).toContain('MAREXEC-58 (c58)')
  // At most 3, so they never crowd the shortlist of 8.
  expect(text).not.toContain('MAREXEC-61')
  // The checker passes our agent's tag, so it can tell our before-changes from theirs.
  const run = w.runs.find(a => !a.includes('--version') && !a.includes('--comment'))!
  expect(run[run.indexOf('--agent-tag') + 1]).toBe("[Joe's agent]")
  await ui.unmount()
})

// 0.4.0: Work became Mine (and Build); an unknown saved tab opens on Mine.
test('a tab saved by 0.3.0 (the other side\'s turn) opens on Mine', async ($, on) => {
  await boot($, on, [ready(1)], undefined, 'theirs')
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  expect(await ui.find({ type: 'Text', text: 'Needs you: decisions, keys, money' })).toBeDefined()
  await ui.unmount()
})

test('Check now while a ranking is still running does not ask for a second one', async ($, on) => {
  const { w } = await boot($, on)
  const first = rankOf(w)
  w.submits.length = 0
  const ui = await pane($)
  await ui.press({ key: 'check-now' })
  expect(asked(w)).toEqual([])
  // Once that list is back, Check now asks again.
  await $.tool.call({ tool: PLAN, rank: first, items: [ready(1)] } as any)
  // 0.4.0: Check now re-ranks a board that changed (an unchanged one keeps its list).
  w.issues = w.issues.map(i => (i.id === 'MAREXEC-4' ? { ...i, updatedAt: '2026-12-11T11:00:00Z' } : i))
  await ui.press({ key: 'check-now' })
  expect(asked(w)).toEqual([RANK])
  await ui.unmount()
})

test('an interrupted turn stops the Ship instead of leaving it running', async ($, on) => {
  const { w } = await boot($, on, [ready(1), ready(2)])
  const ui = await pane($)
  await ui.press({ key: 'ship-all' })
  await endTurn($, { isAborted: true, reason: 'aborted' })
  expect(await ui.find({ key: 'ship-all' })).toBeDefined()
  expect(await ui.find({ type: 'Text', text: '1 ready to build' })).toBeDefined()
  await endTurn($)
  expect(ships(w)).toEqual(['MAREXEC-1'])
  await ui.unmount()
})

test('the band\'s Check now also re-ranks, and a Ship in progress holds the re-rank back', async ($, on) => {
  const { w } = await boot($, on, [ready(1)])
  const ui = await pane($)
  await ui.press({ key: 'ship-MAREXEC-1' })
  w.submits.length = 0
  const band = await $.ui.mount(BAND as any)
  await band.press({ key: 'check' })
  expect(w.submits).toEqual([])
  await band.unmount()
  await ui.unmount()
})

// 0.4.0 fix pass: an aborted turn takes its subagents with it, so a Do it item's Sub tag goes too.
test('an interrupted turn clears the Sub tag of a Do it item; a turn that ends normally keeps it', async ($, on) => {
  await boot($, on, [{ issue: 'MAREXEC-2', title: 'Change 2', who: 'claude', why: 'will fix' }])
  const ui = await pane($, 'mine')
  await ui.press({ key: 'do-MAREXEC-2' })
  await $.tool.call({ tool: STATUS, issue: 'MAREXEC-2', state: 'doing', worker: { kind: 'sub', model: 'Sonnet' } } as any)
  const texts = async (): Promise<string[]> => (await ui.findAll({ type: 'Text' })).map((t: any) => String(t.text))
  expect(await texts()).toContain('Sub · Sonnet')
  expect((await texts()).some(t => t.startsWith('1 subs,'))).toBe(true)
  await endTurn($)
  expect(await texts()).toContain('Sub · Sonnet')
  await endTurn($, { isAborted: true, reason: 'aborted' })
  expect(await texts()).not.toContain('Sub · Sonnet')
  expect((await texts()).some(t => t.startsWith('0 subs,'))).toBe(true)
  await ui.unmount()
})

test('a before-change nobody else has answered is refused, and nothing is sent to build it', async ($, on) => {
  const { w } = await boot($, on, [ready(1)])
  w.unanswered = true
  const ui = await pane($)
  await ui.press({ key: 'ship-MAREXEC-1' })
  await ui.unmount()
  expect(w.submits.some(s => String(s.text).startsWith('Ship MAREXEC-1'))).toBe(false)
  expect(w.toasts.at(-1)).toContain('nobody has answered this before-change yet')
})
