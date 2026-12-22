import { expect, mock, test } from 'claude-code/testing'

// 0.4.0 steps 2, 4 and 5: the demo's four tabs and Mine's groups, every row opening, and the
// who-has-it tags. One sample board covers every kind of row.
const PANE = {
  plugin: 'marexec-ping',
  component: 'Pane',
  requestId: 'marexec',
  props: { title: 'MAREXEC', isFocused: false, bodyColumns: 60, placement: 'dock', scroll: { offset: 0, bodyRows: 60 }, view: {} },
} as const

const PLAN = 'mcp__marexec-ping__marexec_plan'
const STATUS = 'mcp__marexec-ping__marexec_plan_status'
const DRAFT = 'mcp__marexec-ping__marexec_draft'
const START = 'mcp__ccd_session__start_session'
const MINE = "Waiting on Joe's Team"
const THEIRS = "Waiting on Marco's Team"
const GREEN = 'rgba(80, 170, 80, 0.18)'

const live = (n: number) => `${n.toString(16)}f3c9a1b7e4d2c8a0b5e6f1d3c7a9b2e4f6d8c0a1b3e5f7d9c2a4b6e8f0d1c3a5`.slice(0, 64)
const before = (n: number) => `[Joe's agent] Before-change for MAREXEC-${n}.\n- /root/xe/x.mjs sha256 ${live(n).slice(0, 16)}\nUndo: restore the .bak.`
const ready = (n: number, extra: any = {}) => ({ issue: `MAREXEC-${n}`, title: `Change ${n}`, who: 'claude',
  why: 'will build, check and apply', ship: true, approvedCommentId: `c${n}`, what: `change ${n}`, risky: false, ...extra })
const issue = (n: number, title: string, status = MINE) => ({ id: `MAREXEC-${n}`, title, status, updatedAt: `2026-12-16T10:${String(n).padStart(2, '0')}:00Z` })
const CARD = { does: 'Reworks the pane.', why: 'Fewer clicks.', risk: 'Auto-posts go out unread. Undo: delete the comment.', deciding: 'Marco first, or both sides?' }

type World = { issues: any[]; submits: any[]; runs: string[][]; toasts: string[]; starts: any[] }
type Opts = { savedTab?: string; latest?: Record<string, any>; tools?: string[]; start?: any; issues?: any[]; plan?: any }

async function boot($: any, on: any, opts: Opts = {}) {
  const w: World = { issues: opts.issues ?? BOARD, submits: [], runs: [], toasts: [], starts: [] }
  const clock = mock.clock(on, { now: 1_000_000 })
  // A plan seeded as an older session left it, kept with versions so the mod's writes land.
  const seeded = opts.plan ? { value: { shape: 'plan-1', value: opts.plan } as any, version: 1 } : undefined
  on('state.set', (_: any, e: any, next: any) => (seeded && e.key === 'plan'
    ? (seeded.value = e.value, seeded.version++, { value: { isSet: true, version: seeded.version } }) : next(e)))
  on('command.register', () => ({ value: {} }))
  on('tool.register', () => ({ value: {} }))
  on('ui.open', () => ({ value: { isPlaced: true } }))
  on('ui.status', () => ({ value: undefined }))
  on('ui.toast', (_: any, e: any) => { w.toasts.push(String(e.text ?? e)); return { value: undefined } })
  on('ui.notify', () => ({ value: { isSent: true } }))
  on('store.get', (_: any, e: any) => ({ value: e.key === 'side' ? "Joe's Team" : undefined }))
  on('state.get', (_: any, e: any, next: any) => (e.key === 'watching' ? { value: { value: true, version: 1 } }
    : e.key === 'tab' && opts.savedTab ? { value: { value: opts.savedTab, version: 1 } }
    : e.key === 'latest' && opts.latest ? { value: { value: { shape: 'latest-1', value: opts.latest }, version: 1 } }
    : e.key === 'plan' && seeded ? { value: { value: seeded.value, version: seeded.version } }
    : next(e)))
  on('session.start', (_: any, e: any) => ({ cwd: e.cwd }))
  on('tool.list', () => ({ value: (opts.tools ?? []).map(name => ({ name })) }))
  on('prompt.submit', (_: any, e: any) => { w.submits.push(e); return { text: e.text } })
  on('process.run', (_: any, e: any) => {
    const args: string[] = e.argv ?? e.command ?? e.args ?? e
    w.runs.push(args)
    const at = (flag: string) => args[args.indexOf(flag) + 1]!
    const ok = (out: string) => ({ value: { exitCode: 0, stdout: out, stderr: '', isStdoutTruncated: false } })
    if (args.includes('--version')) return ok('Python 3.12.0')
    if (args.includes('--comment')) return ok(JSON.stringify({ id: at('--comment-id'), body: before(Number(at('--comment').split('-')[1])), title: '', answered: true }))
    if (args.includes('--post')) return ok(JSON.stringify({ ok: true, commentId: 'c-new' }))
    if (args.includes('--move')) {
      // Linear as the next check would see it.
      const id = at('--move')
      const status = at('--status')
      w.issues = status === 'Done' ? w.issues.filter(i => i.id !== id) : w.issues.map(i => (i.id === id ? { ...i, status } : i))
      return ok(JSON.stringify({ ok: true, status, statusType: status === 'Done' ? 'completed' : 'started' }))
    }
    return ok(JSON.stringify({ pings: [], issues: w.issues, answered: {}, ready: {} }))
  })
  on('tool.call', (_: any, e: any) => {
    if (e.tool !== START) return { result: {} }
    w.starts.push(e)
    return opts.start ?? { result: {}, text: 'Started session marexec-x (local_abc123).' }
  })
  on('turn.complete', (_: any, e: any) => ({ text: e.answer }))
  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  await clock.settle()
  return { w, clock }
}

const rankOf = (w: World) => [...w.submits].reverse().map(x => String(x.text).match(/rank: (\d+)/)).find(Boolean)?.[1]
const plan = ($: any, w: World, items: any[]) => $.tool.call({ tool: PLAN, rank: rankOf(w), items } as any)
const status = ($: any, issue: string, state: string, worker?: any) => $.tool.call({ tool: STATUS, issue, state, note: '', ...(worker ? { worker } : {}) } as any)
const mount = async ($: any, tab?: string) => {
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  if (tab) await ui.press({ key: `tab-${tab}` })
  return ui
}
const texts = async (ui: any): Promise<string[]> => (await ui.findAll({ type: 'Text' })).map((t: any) => t.text as string)
const label = async (ui: any, key: string) => (await ui.find({ key }))?.props.label

// The sample board: one issue per kind of row.
const BOARD = [
  issue(10, 'Pick the list rule'), issue(11, 'Make 2 keys'), issue(12, 'Check recent rows'), issue(13, 'Health check'),
  issue(14, 'Before-change drafted'), issue(15, 'Thanks note'), issue(16, 'Shipped and proven'), issue(17, 'Brand rules'),
  issue(18, 'Old issue'), issue(19, 'Their issue', THEIRS), issue(20, 'Health page'), issue(21, 'Login token'),
]
const ITEMS = [
  { issue: 'MAREXEC-10', title: 'Pick the list rule', who: 'you', why: 'decide the rule', card: CARD },
  { issue: 'MAREXEC-11', title: 'Make 2 keys', who: 'you', why: 'add the second key in n8n' },
  { issue: 'MAREXEC-12', title: 'Check recent rows', who: 'claude', why: 'will re-check the rows', what: 'Re-check recent rows for the filter rule.' },
  { issue: 'MAREXEC-13', title: 'Health check', who: 'claude', why: "Marco's agent builds it", theyBuild: true },
  ready(20, { title: 'Health page', why: "Marco's go 12-16 · health.mjs", what: 'tailscale serve' }),
  ready(21, { title: 'Login token', risky: true }),
]
async function sample($: any, on: any, opts: Opts = {}) {
  const r = await boot($, on, opts)
  await plan($, r.w, ITEMS)
  await $.tool.call({ tool: DRAFT, issue: 'MAREXEC-14', summary: 'Marco asked for the before-change', reply: 'Before-change: one line.', card: CARD } as any)
  await $.tool.call({ tool: DRAFT, issue: 'MAREXEC-15', summary: 'Marco said thanks', reply: '' } as any)
  await $.tool.call({ tool: DRAFT, issue: 'MAREXEC-16', summary: 'Shipped and proven', reply: 'Closing: shipped and proven.', close: true } as any)
  await $.tool.call({ tool: DRAFT, issue: 'MAREXEC-17', summary: 'Marco sent v3', reply: 'OK on v3.' } as any)
  return r
}

// Which Mine group each row id is drawn under, in drawing order.
const HEADS: [RegExp, string][] = [[/^Urgent \(/, 'urgent'], [/^Needs you: decisions, keys, money$/, 'needs'],
  [/^Claude is on it$/, 'claude'], [/^Ready to close$/, 'close'], [/^Marco's turn$/, 'turn'], [/more waiting on you$/, 'more']]
async function groups(ui: any) {
  const out: Record<string, string[]> = {}
  let at = ''
  for (const s of await texts(ui)) {
    const h = HEADS.find(([re]) => re.test(s))
    if (h) { at = h[1]; out[at] ??= [] } else if (at && /^MAREXEC-\d+$/.test(s)) out[at]!.push(s)
  }
  return out
}

test('Mine: each group gets its rows from a sample board, with the demo headings and buttons', async ($, on) => {
  const { w } = await sample($, on)
  const ui = await mount($)
  // Post from the row hands MAREXEC-17 over: it lands in Marco's turn.
  await ui.press({ key: 'ok-MAREXEC-17' })
  expect(w.runs.some(a => a.includes('--move') && a.includes('MAREXEC-17'))).toBe(true)
  expect(await groups(ui)).toEqual({
    needs: ['MAREXEC-14', 'MAREXEC-15', 'MAREXEC-10', 'MAREXEC-11', 'MAREXEC-13'],
    claude: ['MAREXEC-12'],
    close: ['MAREXEC-16'],
    turn: ['MAREXEC-17'],
    more: [],
  })
  expect(await label(ui, 'tog-MAREXEC-10')).toBe('Decide')
  expect(await label(ui, 'tog-MAREXEC-11')).toBe('Work on it together')
  expect(await label(ui, 'do-MAREXEC-12')).toBe('Do it')
  expect(await label(ui, 'okay-MAREXEC-13')).toBe('Post my OK')
  expect(await label(ui, 'ok-MAREXEC-14')).toBe('Post')
  expect(await label(ui, 'skip-MAREXEC-15')).toBe('Done')
  expect(await label(ui, 'ok-MAREXEC-16')).toBe('Close')
  const all = await texts(ui)
  expect(all).toContain('Decide')
  expect(all).toContain('Hold: your OK inside')
  // The heading and MAREXEC-17's tag.
  expect(all.filter(s => s === "Marco's turn")).toHaveLength(2)
  // Build items never sit in Mine; the rest of our column folds under one line.
  expect(await ui.find({ key: 'w-MAREXEC-20' })).toBeUndefined()
  expect(await ui.find({ key: 'w-MAREXEC-18' })).toBeUndefined()
  expect(await ui.find({ type: 'Text', text: '▸ 1 more waiting on you' })).toBeDefined()
  await ui.press({ key: 'more' })
  expect((await groups(ui)).more).toEqual(['MAREXEC-18'])
  expect(await label(ui, 'ask-MAREXEC-18')).toBe('Draft a reply')
  // No 0.3.1 sections.
  expect(all.some(s => /^New since you read|^Just handled/.test(s))).toBe(false)
  await ui.unmount()
})

test('an empty group says "Nothing here."', async ($, on) => {
  const { w } = await boot($, on)
  await plan($, w, [{ issue: 'MAREXEC-11', title: 'Make 2 keys', who: 'you', why: 'add the key' }])
  const ui = await mount($)
  expect(await ui.findAll({ type: 'Text', text: 'Nothing here.' })).toHaveLength(3)
  await ui.unmount()
})

test('Ready to close is a green row with the note under its title; Close posts and closes', async ($, on) => {
  const { w } = await sample($, on)
  const ui = await mount($)
  expect((await ui.find({ key: 'w-MAREXEC-16' }))?.props.backgroundColor).toBe(GREEN)
  expect((await ui.find({ key: 'w-MAREXEC-14' }))?.props.backgroundColor).toBeUndefined()
  // The heading, and the line under MAREXEC-16's title.
  expect(await ui.findAll({ type: 'Text', text: /^Ready to close$/ })).toHaveLength(2)
  await ui.press({ key: 'ok-MAREXEC-16' })
  expect(w.runs.find(a => a.includes('--post'))?.[w.runs.find(a => a.includes('--post'))!.indexOf('--post') + 1]).toBe('MAREXEC-16')
  const mv = w.runs.find(a => a.includes('--move'))!
  expect(mv[mv.indexOf('--status') + 1]).toBe('Done')
  expect(await ui.find({ key: 'w-MAREXEC-16' })).toBeUndefined()
  expect(w.toasts).toContain('Posted on MAREXEC-16 and closed it')
  await ui.press({ key: 'tab-history' })
  expect(await texts(ui)).toContain('Closed')
  await ui.unmount()
})

test('Post posts straight from the row, without opening it', async ($, on) => {
  const { w } = await sample($, on)
  const ui = await mount($)
  expect(await ui.find({ type: 'Text', text: 'What it does' })).toBeUndefined()
  await ui.press({ key: 'ok-MAREXEC-14' })
  const post = w.runs.find(a => a.includes('--post'))!
  expect(post[post.indexOf('--post') + 1]).toBe('MAREXEC-14')
  const mv = w.runs.find(a => a.includes('--move'))!
  expect(mv[mv.indexOf('--status') + 1]).toBe(THEIRS)
  expect((await groups(ui)).turn).toEqual(['MAREXEC-14'])
  await ui.unmount()
})

test('the counts line, the pill and the tab counts', async ($, on) => {
  await sample($, on)
  const ui = await mount($)
  const all = await texts(ui)
  expect(all).toContain('0 subs, 0 side, 0 queued for box, 6 need you')
  // MAREXEC-20 is safe; MAREXEC-21 (risky) needs your yes, so Build all would run one.
  expect(all).toContain('1 ready to build')
  expect((await ui.find({ key: 'tab-mine' }))?.text).toBe('Mine 8')
  expect((await ui.find({ key: 'tab-build' }))?.text).toBe('Build 2')
  expect((await ui.find({ key: 'tab-all' }))?.text).toBe('All')
  expect((await ui.find({ key: 'tab-history' }))?.text).toBe('History')
  await ui.unmount()
})

test('the pill says "nothing to build" when nothing is ready, and the top has no Check now or Ship all', async ($, on) => {
  const { w } = await boot($, on)
  await plan($, w, [{ issue: 'MAREXEC-12', title: 'Check recent rows', who: 'claude', why: 'will check' }])
  const ui = await mount($)
  expect(await texts(ui)).toContain('nothing to build')
  // Check now is the footer's last button; nothing above the tabs presses.
  const keys = (await ui.findAll({ type: 'Button' })).map((b: any) => b.key)
  expect(keys[0]).toBe('tab-mine')
  expect(keys.at(-1)).toBe('check-now')
  expect(keys).not.toContain('ship-all')
  await ui.unmount()
})

test('Build: Build it, Your yes with Build (asks first), the go line, and Build all at the bottom', async ($, on) => {
  const { w } = await sample($, on)
  const ui = await mount($, 'build')
  const all = await texts(ui)
  expect(all).toContain('Ready to build, building, queued')
  expect(await label(ui, 'ship-MAREXEC-20')).toBe('Build it')
  expect(await label(ui, 'ship-MAREXEC-21')).toBe('Build (asks first)')
  expect(all.filter(s => s === 'Your yes')).toHaveLength(1)
  expect(all).toContain('tailscale serve · go: Marco 12-16')
  // Build rows don't open; theyBuild items are on Mine, not here.
  expect(await ui.find({ key: 'row-MAREXEC-20' })).toBeUndefined()
  expect(await ui.find({ key: 'okay-MAREXEC-13' })).toBeUndefined()
  const keys = (await ui.findAll({ type: 'Button' })).map((b: any) => b.key)
  expect(await label(ui, 'ship-all')).toBe('Build all (low-risk only)')
  expect(keys.indexOf('ship-all')).toBeGreaterThan(keys.indexOf('ship-MAREXEC-21'))
  await ui.unmount()
})

test('Build: a running Build shows Checking…, Building… and Proof pending from its worker; a queued one says Queued', async ($, on) => {
  const { w } = await boot($, on, { issues: [issue(20, 'Health page'), issue(22, 'Movers'), issue(25, 'Install')] })
  await plan($, w, [ready(20, { title: 'Health page' }), ready(22, { title: 'Movers' }),
    { issue: 'MAREXEC-25', title: 'Install', who: 'claude', why: 'install it' }])
  const ui = await mount($, 'build')
  await ui.press({ key: 'ship-all' })
  expect(w.submits.some(s => /^Ship MAREXEC-20/.test(s.text))).toBe(true)
  // A Build row's texts: its id, title, the what/go line and the state tag.
  const row = async (id: string) => {
    const found = await ui.findAll({ type: 'Text' })
    const at = found.findIndex((t: any) => t.text === id)
    return found.slice(at, at + 4).map((t: any) => t.text)
  }
  expect(await row('MAREXEC-20')).toContain('Building…')
  expect(await row('MAREXEC-22')).toContain('Queued')
  // Build all is gone while a Build runs.
  expect(await ui.find({ key: 'ship-all' })).toBeUndefined()
  for (const [kind, tag] of [['checking', 'Checking…'], ['installing', 'Building…'], ['proof_pending', 'Proof pending']]) {
    await status($, 'MAREXEC-20', 'doing', { kind })
    expect(await row('MAREXEC-20')).toContain(tag)
  }
  // An item an agent reports waiting for the box lock sits in Build as Queued for box.
  await status($, 'MAREXEC-25', 'doing', { kind: 'queued' })
  expect(await row('MAREXEC-25')).toContain('Queued for box')
  expect(await texts(ui)).toContain('0 subs, 0 side, 1 queued for box, 0 need you')
  await ui.unmount()
})

test('All: every open issue, newest first, drawn as the same rows as Mine', async ($, on) => {
  await sample($, on)
  const ui = await mount($, 'all')
  const all = await texts(ui)
  expect(all).toContain('Every open issue on the board')
  const ids = all.filter(s => /^MAREXEC-\d+$/.test(s))
  expect(ids).toEqual(BOARD.map(i => i.id).reverse())
  // Its Mine row: tag and one button; and it opens the same way.
  expect(await label(ui, 'ok-MAREXEC-14')).toBe('Post')
  expect(all).toContain('Hold: your OK inside')
  await ui.press({ key: 'row-MAREXEC-12' })
  expect(await texts(ui)).toContain('What it is')
  // An issue on Marco's side with no row in Mine: a plain row, Who has it says Marco.
  await ui.press({ key: 'row-MAREXEC-19' })
  const open = await texts(ui)
  expect(open[open.indexOf('Who has it') + 1]).toBe('Marco')
  expect(await ui.find({ key: 'main-MAREXEC-19' })).toBeUndefined()
  await ui.unmount()
})

for (const [saved, heading] of [['work', 'Needs you: decisions, keys, money'], ['done', 'Everything, newest first (kept 30 days)']] as const) {
  test(`a tab saved by 0.3.x as "${saved}" opens on ${saved === 'work' ? 'Mine' : 'History'}`, async ($, on) => {
    await boot($, on, { savedTab: saved })
    const ui = await mount($)
    expect(await texts(ui)).toContain(heading)
    await ui.unmount()
  })
}

// 0.4.0 step 3: History rows (what happened, the time under it) replace the interim Done rows.
test('History: All shows each event with its tag and time; Shipped is empty until something ships', async ($, on) => {
  await sample($, on)
  const ui = await mount($)
  await ui.press({ key: 'ok-MAREXEC-14' })
  await ui.press({ key: 'skip-MAREXEC-15' })
  await ui.press({ key: 'tab-history' })
  const all = await texts(ui)
  expect(all).toContain('Posted')
  expect(all).toContain('Done')
  expect(all.some(s => /^\d\d-\d\d \d{1,2}:\d\d (AM|PM)$/.test(s))).toBe(true)
  expect(all.map(s => s.trim())).toContain("posted (comment confirmed on Linear), now Marco's turn")
  // Newest first.
  const ids = all.filter(s => /^MAREXEC-\d+$/.test(s))
  expect(ids).toEqual(['MAREXEC-15', 'MAREXEC-14'])
  expect(await label(ui, 'hist-shipped')).toBe('Shipped 0')
  await ui.press({ key: 'hist-shipped' })
  const shipped = await texts(ui)
  expect(shipped).toContain('What changed on a box. Kept while live; click a row for files, hashes and the undo.')
  expect(shipped).toContain('Nothing shipped yet.')
  await ui.press({ key: 'hist-all' })
  expect(await texts(ui)).toContain('Everything, newest first (kept 30 days)')
  await ui.unmount()
})

test('an owner decision opens to its 4-line card with Not now; a draft keeps its reply, Edit and Skip under it', async ($, on) => {
  await sample($, on)
  const ui = await mount($)
  await ui.press({ key: 'row-MAREXEC-10' })
  let all = await texts(ui)
  for (const [k, v] of [['What it does', CARD.does], ['Why it matters', CARD.why], ['What could go wrong', CARD.risk], ["You're deciding", CARD.deciding]] as const) {
    expect(all[all.indexOf(k) + 1]).toBe(v)
  }
  expect(all).toContain('▾ ')
  expect(all).not.toContain('What it is')
  expect(await label(ui, 'main-MAREXEC-10')).toBe('Decide')
  expect((await ui.find({ key: 'main-MAREXEC-10' }))?.props.variant).toBe('primary')
  expect(await label(ui, 'fold-MAREXEC-10')).toBe('Not now')
  expect(await ui.find({ type: 'Link' })).toBeUndefined()
  await ui.press({ key: 'fold-MAREXEC-10' })
  expect(await texts(ui)).not.toContain('What it does')
  // A draft with a card: the card, then the reply text and its buttons.
  await ui.press({ key: 'row-MAREXEC-14' })
  all = await texts(ui)
  expect(all).toContain('What it does')
  expect(all).toContain('Before-change: one line.')
  expect(all).toContain('Posting hands it to Marco.')
  expect(await label(ui, 'main-MAREXEC-14')).toBe('Post')
  expect(await ui.find({ key: 'edit-MAREXEC-14' })).toBeDefined()
  expect(await ui.find({ key: 'skip-MAREXEC-14' })).toBeDefined()
  await ui.unmount()
})

test('a row without a card opens to the 4 plain fields with Open in Linear and Collapse', async ($, on) => {
  await sample($, on)
  const ui = await mount($)
  await ui.press({ key: 'row-MAREXEC-12' })
  const all = await texts(ui)
  const field = (k: string) => all[all.indexOf(k) + 1]
  expect(field('What it is')).toBe('Re-check recent rows for the filter rule.')
  expect(field('Latest')).toBe('No comment read yet.')
  expect(field('Who has it')).toBe('Claude')
  expect(field('What happens next')).toBe('will re-check the rows')
  expect(all).not.toContain('What it does')
  expect(await label(ui, 'main-MAREXEC-12')).toBe('Do it')
  expect((await ui.find({ type: 'Link' }))?.text).toBe('Open in Linear')
  expect(await label(ui, 'fold-MAREXEC-12')).toBe('Collapse')
  // 0.3.1's Not now still skips a Claude item from its open row (0.4.0: renamed Skip for now, since Not now folds a card).
  expect(await label(ui, 'no-MAREXEC-12')).toBe('Skip for now')
  // 0.4.0 step 6: a Claude is on it row offers the browser hand-off.
  expect(await label(ui, 'web-MAREXEC-12')).toBe('Hand to a browser session')
  await ui.press({ key: 'fold-MAREXEC-12' })
  expect(await texts(ui)).not.toContain('What it is')
  await ui.unmount()
})

test('Latest shows the newest comment the checker read', async ($, on) => {
  await sample($, on, { latest: { 'MAREXEC-12': { who: 'Marco', at: 'yesterday', text: 'Looks good, go ahead.' } } })
  const ui = await mount($)
  await ui.press({ key: 'row-MAREXEC-12' })
  const all = await texts(ui)
  expect(all[all.indexOf('Latest') + 1]).toBe('Marco, yesterday: Looks good, go ahead.')
  await ui.unmount()
})

test('one row is open at a time, and changing tab folds it', async ($, on) => {
  await sample($, on)
  const ui = await mount($)
  await ui.press({ key: 'row-MAREXEC-10' })
  await ui.press({ key: 'row-MAREXEC-12' })
  const all = await texts(ui)
  expect(all).not.toContain('What it does')
  expect(all).toContain('What it is')
  expect((await ui.findAll({ type: 'Button' })).filter((b: any) => String(b.key).startsWith('fold-'))).toHaveLength(1)
  expect(all.filter(s => s === '▾ ')).toHaveLength(1)
  // Pressing the open row again folds it.
  await ui.press({ key: 'row-MAREXEC-12' })
  expect(await texts(ui)).not.toContain('What it is')
  await ui.press({ key: 'row-MAREXEC-12' })
  await ui.press({ key: 'tab-build' })
  await ui.press({ key: 'tab-mine' })
  expect(await texts(ui)).not.toContain('What it is')
  await ui.unmount()
})

test("each worker kind shows the demo's tag and feeds the counts line; done and needs_you clear it", { timeoutMs: 15_000 }, async ($, on) => {
  const { w, clock } = await boot($, on, { issues: [issue(11, 'Make 2 keys'), issue(12, 'Check rows'), issue(23, 'Build plugin'), issue(24, 'Health page'), issue(25, 'Install')] })
  await plan($, w, [
    { issue: 'MAREXEC-11', title: 'Make 2 keys', who: 'you', why: 'add the key' },
    { issue: 'MAREXEC-12', title: 'Check rows', who: 'claude', why: 're-check' },
    { issue: 'MAREXEC-23', title: 'Build plugin', who: 'claude', why: 'build it on copies' },
    { issue: 'MAREXEC-24', title: 'Health page', who: 'claude', why: 'check it loads' },
    { issue: 'MAREXEC-25', title: 'Install', who: 'claude', why: 'install it' },
  ])
  await status($, 'MAREXEC-11', 'doing', { kind: 'side', session: 'local_you' })
  await status($, 'MAREXEC-12', 'doing', { kind: 'sub', model: 'Sonnet' })
  await status($, 'MAREXEC-23', 'doing', { kind: 'side', session: 'local_xyz' })
  await status($, 'MAREXEC-24', 'doing', { kind: 'side-browser' })
  await status($, 'MAREXEC-25', 'doing', { kind: 'queued' })
  const ui = await mount($)
  let all = await texts(ui)
  expect(all).toContain('Side: waiting on you')
  expect(all).toContain('Sub · Sonnet')
  expect(all).toContain('Side · local_xyz')
  expect(all).toContain('Side · browser')
  expect(all).toContain('1 subs, 3 side, 1 queued for box, 1 need you')
  expect((await groups(ui)).claude).toEqual(['MAREXEC-12', 'MAREXEC-23', 'MAREXEC-24'])
  // Who has it repeats the tag.
  await ui.press({ key: 'row-MAREXEC-23' })
  all = await texts(ui)
  expect(all[all.indexOf('Who has it') + 1]).toBe('Side · local_xyz')
  await clock.advance(4 * 60_000)
  expect(await texts(ui)).toContain('Sub · Sonnet · 4 min')
  // done clears it, and so does needs_you, even when a worker is passed with it.
  await status($, 'MAREXEC-12', 'done')
  await status($, 'MAREXEC-24', 'needs_you', { kind: 'side-browser' })
  all = await texts(ui)
  expect(all.some(s => s.startsWith('Sub ·'))).toBe(false)
  expect(all).not.toContain('Side · browser')
  expect(all).toContain('0 subs, 2 side, 1 queued for box, 2 need you')
  expect((await groups(ui)).needs).toEqual(['MAREXEC-11', 'MAREXEC-24'])
  await ui.unmount()
})

for (const [answer, tag] of [['Started session marexec-26 (local_abc123).', 'Side · local_abc123'], ['Started.', 'Side · marexec-26']] as const) {
  test(`a side session the pane opens tags the row with that session (${tag})`, async ($, on) => {
    const { w } = await boot($, on, { tools: [START], start: { result: {}, text: answer }, issues: [issue(26, 'Fix the form'), issue(27, 'Add key')] })
    await plan($, w, [{ issue: 'MAREXEC-26', title: 'Fix the form', who: 'claude', why: 'fix it' },
      { issue: 'MAREXEC-27', title: 'Add key', who: 'you', why: 'add the key' }])
    // A Claude item that needs you gets Work on it together; once handed over, Claude's side has it.
    await status($, 'MAREXEC-26', 'needs_you')
    const ui = await mount($)
    await ui.press({ key: 'tog-MAREXEC-26' })
    await ui.press({ key: 'tog-MAREXEC-27' })
    expect(w.starts).toHaveLength(2)
    const all = await texts(ui)
    expect(all).toContain(tag)
    expect(all).toContain('Side: waiting on you')
    expect(all).toContain('0 subs, 2 side, 0 queued for box, 1 need you')
    await ui.unmount()
  })
}

// --- Steps 2/4/5 follow-ups (fixed in step 6) ---

test('a status note shows as the row\'s sub-line on Build and Mine without opening; What happens next stays the plan', async ($, on) => {
  const { w } = await boot($, on, { issues: [issue(20, 'Health page'), issue(12, 'Check rows')] })
  await plan($, w, [ready(20, { title: 'Health page', why: "Marco's go 12-16 · health.mjs", what: 'tailscale serve' }),
    { issue: 'MAREXEC-12', title: 'Check rows', who: 'claude', why: 'will re-check the rows' }])
  const ui = await mount($, 'build')
  await ui.press({ key: 'ship-MAREXEC-20' })
  // A running Build shows its note in place of the go line.
  let all = await texts(ui)
  expect(all).toContain('Shipping…')
  expect(all).not.toContain('tailscale serve · go: Marco 12-16')
  // A stopped Build's reason is on its Mine row, folded.
  await ui.press({ key: 'ship-cancel' })
  await status($, 'MAREXEC-12', 'doing')
  await $.tool.call({ tool: STATUS, issue: 'MAREXEC-12', state: 'doing', note: 'Waiting for the test run' } as any)
  await ui.press({ key: 'tab-mine' })
  all = await texts(ui)
  expect(all).toContain('stopped by you')
  expect(all).toContain('Waiting for the test run')
  expect(all).not.toContain('What it is')
  await ui.press({ key: 'row-MAREXEC-12' })
  all = await texts(ui)
  expect(all[all.indexOf('What happens next') + 1]).toBe('will re-check the rows')
  expect(all.filter(s => s === 'Waiting for the test run')).toHaveLength(1)
  await ui.unmount()
})

test('Skip for now skips (key no-); Not now on a card only folds; a carded Claude or their-build item is still skippable', async ($, on) => {
  const { w } = await boot($, on, { issues: [issue(30, 'Carded Claude'), issue(31, 'Carded theirs')] })
  await plan($, w, [{ issue: 'MAREXEC-30', title: 'Carded Claude', who: 'claude', why: 'will do it', card: CARD },
    { issue: 'MAREXEC-31', title: 'Carded theirs', who: 'claude', why: "Marco's agent builds it", theyBuild: true, card: CARD }])
  const ui = await mount($)
  await ui.press({ key: 'row-MAREXEC-31' })
  expect(await label(ui, 'fold-MAREXEC-31')).toBe('Not now')
  await ui.press({ key: 'fold-MAREXEC-31' })
  expect(await ui.find({ key: 'w-MAREXEC-31' })).toBeDefined()
  expect(await texts(ui)).not.toContain('What it does')
  for (const id of ['MAREXEC-30', 'MAREXEC-31']) {
    await ui.press({ key: `row-${id}` })
    expect(await label(ui, `no-${id}`)).toBe('Skip for now')
    await ui.press({ key: `no-${id}` })
    expect(await ui.find({ key: `w-${id}` })).toBeUndefined()
  }
  await ui.press({ key: 'tab-history' })
  expect((await texts(ui)).filter(s => s === 'Skipped')).toHaveLength(2)
  await ui.unmount()
})

test('a card shows only its main button and Not now: Done it, Open in Linear and the browser hand-off stay off it', async ($, on) => {
  const { w } = await boot($, on, { issues: [issue(10, 'Pick the list rule')] })
  await plan($, w, [{ issue: 'MAREXEC-10', title: 'Pick the list rule', who: 'you', why: 'decide the rule', card: CARD }])
  const ui = await mount($)
  await ui.press({ key: 'row-MAREXEC-10' })
  const keys = (await ui.findAll({ type: 'Button' })).map((b: any) => String(b.key))
  expect(keys.filter(k => k.endsWith('MAREXEC-10'))).toEqual(['row-MAREXEC-10', 'tog-MAREXEC-10', 'main-MAREXEC-10', 'fold-MAREXEC-10'])
  expect(await ui.find({ type: 'Link' })).toBeUndefined()
  // Done it is still the row's main button once the item is being worked.
  await status($, 'MAREXEC-10', 'needs_you')
  await $.tool.call({ tool: STATUS, issue: 'MAREXEC-10', state: 'doing' } as any)
  expect(await label(ui, 'did-MAREXEC-10')).toBe('Done it')
  await ui.unmount()
})

test('a stopped Ship and an aborted Ship turn clear the item\'s who-has-it tag', async ($, on) => {
  const { w } = await boot($, on, { issues: [issue(20, 'Health page'), issue(22, 'Movers')] })
  await plan($, w, [ready(20, { title: 'Health page' }), ready(22, { title: 'Movers' })])
  const ui = await mount($, 'build')
  await ui.press({ key: 'ship-MAREXEC-20' })
  await status($, 'MAREXEC-20', 'doing', { kind: 'sub', model: 'Opus' })
  expect(await texts(ui)).toContain('1 subs, 0 side, 0 queued for box, 0 need you')
  await ui.press({ key: 'ship-cancel' })
  await ui.press({ key: 'tab-mine' })
  let all = await texts(ui)
  expect(all.some(s => s.startsWith('Sub ·'))).toBe(false)
  expect(all).toContain('0 subs, 0 side, 0 queued for box, 1 need you')
  await ui.press({ key: 'tab-build' })
  await ui.press({ key: 'ship-MAREXEC-22' })
  await status($, 'MAREXEC-22', 'doing', { kind: 'sub', model: 'Sonnet' })
  await $.turn.complete({ answer: '', durationMs: 1, isAborted: true, turnId: 't', reason: 'aborted' } as any)
  await ui.press({ key: 'tab-mine' })
  all = await texts(ui)
  expect(all.some(s => s.startsWith('Sub ·'))).toBe(false)
  expect(all).toContain('0 subs, 0 side, 0 queued for box, 2 need you')
  await ui.unmount()
})

test('Bring back drops the stored worker', async ($, on) => {
  const { w } = await boot($, on, { issues: [issue(12, 'Check rows')] })
  await plan($, w, [{ issue: 'MAREXEC-12', title: 'Check rows', who: 'claude', why: 'will re-check' }])
  await status($, 'MAREXEC-12', 'doing', { kind: 'sub', model: 'Sonnet' })
  await $.tool.call({ tool: DRAFT, issue: 'MAREXEC-12', summary: 'Checked', reply: 'All rows pass.' } as any)
  const ui = await mount($)
  expect(await texts(ui)).toContain('1 subs, 0 side, 0 queued for box, 1 need you')
  await ui.press({ key: 'row-MAREXEC-12' })
  await ui.press({ key: 'skip-MAREXEC-12' })
  await ui.press({ key: 'tab-history' })
  await ui.press({ key: 'back-MAREXEC-12' })
  const all = await texts(ui)
  expect(all.some(s => s.startsWith('Sub ·'))).toBe(false)
  expect(all).toContain('0 subs, 0 side, 0 queued for box, 1 need you')
  // Its draft comes back with it, so the row is the draft's.
  expect(await label(ui, 'ok-MAREXEC-12')).toBe('Post')
  await ui.unmount()
})

test('the counts line counts only items still in todo or doing', async ($, on) => {
  await boot($, on, { issues: [issue(11, 'Done one'), issue(12, 'Waiting one'), issue(13, 'Live one')], plan: { at: 1_000_000, items: [
    { issue: 'MAREXEC-11', title: 'Done one', who: 'claude', why: 'x', state: 'done', note: '', rank: 1, worker: { kind: 'sub', model: 'Opus', at: 1 } },
    { issue: 'MAREXEC-12', title: 'Waiting one', who: 'claude', why: 'x', state: 'needs_you', note: '', rank: 2, worker: { kind: 'side', session: 's', at: 1 } },
    { issue: 'MAREXEC-13', title: 'Live one', who: 'claude', why: 'x', state: 'doing', note: '', rank: 3, worker: { kind: 'queued', at: 1 } },
  ] } })
  const ui = await mount($)
  expect((await texts(ui)).some(s => /^0 subs, 0 side, 1 queued for box, /.test(s))).toBe(true)
  await ui.unmount()
})

test('All: a Build item keeps its Build tag and button there, and Who has it says Claude', async ($, on) => {
  const { w } = await sample($, on)
  const ui = await mount($, 'all')
  expect(await label(ui, 'ship-MAREXEC-20')).toBe('Build it')
  expect(await label(ui, 'ship-MAREXEC-21')).toBe('Build (asks first)')
  expect((await texts(ui)).filter(s => s === 'Your yes')).toHaveLength(1)
  await ui.press({ key: 'row-MAREXEC-20' })
  const all = await texts(ui)
  expect(all[all.indexOf('Who has it') + 1]).toBe('Claude')
  expect(await ui.find({ key: 'web-MAREXEC-20' })).toBeUndefined()
  // Pressing it there goes through the same Ship It guards.
  await ui.press({ key: 'ship-MAREXEC-20' })
  expect(w.submits.filter(s => /^Ship MAREXEC-20/.test(s.text))).toHaveLength(1)
  await ui.unmount()
})
