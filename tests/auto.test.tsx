import { expect, mock, test } from 'claude-code/testing'

// 0.4.1 step 4: the Settings tab's auto-post switches (Off, Trial, On; all Off at first) and the
// always-held list. A draft of an auto kind posts itself at the end of a main-loop turn the pane asked
// for, through the same Post as the button (comment id confirmed before any move), never during a
// Ship, and never when anything on the held list is in it.
const PANE = {
  plugin: 'marexec-ping',
  component: 'Pane',
  requestId: 'marexec',
  props: { title: 'MAREXEC', isFocused: false, bodyColumns: 60, placement: 'dock', scroll: { offset: 0, bodyRows: 60 }, view: {} },
} as const

const PLAN = 'mcp__marexec-ping__marexec_plan'
const STATUS = 'mcp__marexec-ping__marexec_plan_status'
const DRAFT = 'mcp__marexec-ping__marexec_draft'
const CHECK = 'mcp__marexec-ping__marexec_ship_check'
const FOCUS = 'mcp__marexec-ping__marexec_focus'
const MINE = "Waiting on Joe's Team"
const NOW = 50 * 24 * 3_600_000
const MARK = '-- posted by Claude'
const CLEAN = 'Ran the selftest: all 12 checks came out fine.'
// since: when each switch reached its state (review fix H1); 0 = since the start.
const SINCE0 = { after_post: 0, test_result: 0, closing_note: 0, technical: 0 }
const ALL_ON = { since: SINCE0, autopost: { after_post: 'on', test_result: 'on', closing_note: 'on', technical: 'on' } }
const KINDS = ['after_post', 'test_result', 'closing_note', 'technical']
const day = (ms: number) => { const d = new Date(ms); const p = (n: number) => String(n).padStart(2, '0'); return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}` }

const live = (n: number) => `${n.toString(16)}f3c9a1b7e4d2c8a0b5e6f1d3c7a9b2e4f6d8c0a1b3e5f7d9c2a4b6e8f0d1c3a5`.slice(0, 64)
const before = (n: number) => `[Joe's agent] Before-change for MAREXEC-${n}.\n- /root/xe/x.mjs sha256 ${live(n).slice(0, 16)}\nUndo: restore the .bak.`
const ready = (n: number, extra: Record<string, unknown> = {}) => ({ issue: `MAREXEC-${n}`, title: `Change ${n}`, who: 'claude',
  why: 'will build, check and apply', ship: true, approvedCommentId: `c${n}`, what: `change ${n}`, risky: false, ...extra })

// A versioned store in memory, as inbox.test.
// onSet runs before each store write; onState before each pane-state write (the test's hook into a window).
type Mem = { kv: Record<string, { value: any; version: number }>; onSet?: (e: any) => Promise<void> | void; onState?: (e: any) => any
  onToast?: (text: string) => void }
const mem = (entries: Record<string, unknown> = {}): Mem =>
  ({ kv: Object.fromEntries(Object.entries({ side: "Joe's Team", ...entries }).map(([k, v]) => [k, { value: v, version: 1 }])) })
const val = (m: Mem, key: string) => m.kv[key]?.value
const put = (m: Mem, key: string, value: unknown) => { m.kv[key] = { value, version: (m.kv[key]?.version ?? 0) + 1 } }

type Run = { exitCode: number; stdout: string; stderr?: string }
type World = { runs: string[][]; stdins: string[]; submits: any[]; toasts: string[]; notices: string[]; tools: any[]
  pings: any[]; latest: Record<string, any>; post: () => Run | Promise<Run>; issues: any[]; timeouts: number[] }
// The newest comment on every issue: Marco's, a minute before the start, without the mark.
const seen = (at = NOW - 60_000) => Object.fromEntries([1, 2, 3, 4, 5].map(n => [`MAREXEC-${n}`, { who: 'Marco', at: new Date(at).toISOString(), text: 'Can you test it?' }]))

async function boot($: any, on: any, m: Mem, opts: { watching?: boolean; latest?: Record<string, any> } = {}) {
  const w: World = { runs: [], stdins: [], submits: [], toasts: [], notices: [], tools: [], pings: [], latest: opts.latest ?? seen(),
    post: () => ({ exitCode: 0, stdout: JSON.stringify({ ok: true, commentId: 'c-new' }) }), timeouts: [],
    issues: [1, 2, 3, 4, 5].map(n => ({ id: `MAREXEC-${n}`, title: `Change ${n}`, status: MINE, updatedAt: '2026-12-17T10:00:00Z' })) }
  const clock = mock.clock(on, { now: NOW })
  on('store.get', (_: any, e: any) => {
    const c = m.kv[e.key]
    return e.isVersioned ? { value: c?.value, version: c?.version ?? 0 } : { value: c?.value }
  })
  on('store.set', async (_: any, e: any) => {
    await m.onSet?.(e)
    const cur = m.kv[e.key]?.version ?? 0
    if (e.ifVersion !== undefined && e.ifVersion !== cur) return { value: { isSet: false, version: cur } }
    m.kv[e.key] = { value: JSON.parse(JSON.stringify(e.value)), version: cur + 1 }
    return { value: e.ifVersion !== undefined ? { isSet: true, version: cur + 1 } : undefined }
  })
  on('command.register', () => ({ value: {} }))
  on('tool.register', (_: any, e: any) => { w.tools.push(e); return { value: {} } })
  on('ui.open', () => ({ value: { isPlaced: true } }))
  on('ui.status', () => ({ value: undefined }))
  on('ui.toast', (_: any, e: any) => { m.onToast?.(String(e.text ?? e)); w.toasts.push(String(e.text ?? e)); return { value: undefined } })
  on('ui.notify', (_: any, e: any) => { w.notices.push(String(e.text ?? e.message ?? e)); return { value: { isSent: true } } })
  on('state.set', async (_: any, e: any, next: any) => (await m.onState?.(e)) ?? next(e))
  on('state.get', (_: any, e: any, next: any) => (e.key === 'watching' && opts.watching !== false ? { value: { value: true, version: 1 } } : next(e)))
  on('session.start', (_: any, e: any) => ({ cwd: e.cwd }))
  on('session.end', (_: any, e: any) => ({ sessionId: e.sessionId }))
  on('tool.list', () => ({ value: [] }))
  on('prompt.submit', (_: any, e: any) => { w.submits.push(e); return { text: e.text } })
  on('turn.start', (_: any, e: any) => ({ turnId: e.turnId }))
  on('env.get', (_: any, e: any) => ({ value: e.name === 'MAREXEC_PING_HOME' ? '/marexec-home' : undefined }))
  on('fs.exists', () => ({ value: false }))
  on('fs.write', () => ({ value: undefined }))
  on('process.run', (_: any, e: any) => {
    const args: string[] = e.argv ?? e.command ?? e.args ?? e
    w.runs.push(args)
    const at = (flag: string) => args[args.indexOf(flag) + 1]!
    const ok = (out: string) => ({ value: { exitCode: 0, stdout: out, stderr: '', isStdoutTruncated: false } })
    if (args.includes('--version')) return ok('Python 3.12.0')
    if (args.includes('--comment')) return ok(JSON.stringify({ id: at('--comment-id'), body: before(Number(at('--comment').split('-')[1])), title: '', answered: true }))
    if (args.includes('--post')) {
      w.stdins.push(String(e.init?.stdin ?? ''))
      w.timeouts.push(Number(e.init?.timeoutMs))
      return Promise.resolve(w.post()).then(r => ({ value: { stderr: '', isStdoutTruncated: false, ...r } }))
    }
    if (args.includes('--move')) return ok(JSON.stringify({ ok: true, status: at('--status'), statusType: at('--status') === 'Done' ? 'completed' : 'started' }))
    return ok(JSON.stringify({ pings: w.pings, issues: w.issues, answered: {}, ready: {}, latest: w.latest }))
  })
  on('tool.call', () => ({ result: {} }))
  on('turn.complete', (_: any, e: any) => ({ text: e.answer }))
  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  await clock.settle()
  return { w, clock }
}

const mount = async ($: any, tab = 'tab-mine') => {
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  if (await ui.find({ key: tab })) await ui.press({ key: tab })
  return ui
}
const texts = async (ui: any): Promise<string[]> => (await ui.findAll({ type: 'Text' })).map((t: any) => String(t.text).trim()).filter(Boolean)
const label = async (ui: any, key: string) => (await ui.find({ key }))?.props.label
const result = (r: any) => String(r?.result ?? r?.text ?? '')
const rankOf = (w: World) => [...w.submits].reverse().map(x => String(x.text).match(/rank: (\d+)/)).find(Boolean)?.[1]
const posts = (w: World, id?: string) => w.runs.filter(a => a.includes('--post') && (!id || a.includes(id)))
let turns = 0
// A main-loop turn the pane asked for: a check finds Marco's comment on MAREXEC-n, the pane sends its
// prompt, and the turn starts with exactly that text.
async function paneTurn($: any, w: World, n = 1) {
  w.pings = [{ id: `MAREXEC-${n}`, text: `MAREXEC-${n} new comment from Marco: Can you test it?` }]
  const ui = await mount($)
  await ui.press({ key: 'check-now' })
  await ui.unmount()
  w.pings = []
  const wake = [...w.submits].reverse().find(s => String(s.text).startsWith('MAREXEC changed on Linear'))
  expect(wake).toBeDefined()
  const turnId = `t${++turns}`
  await $.turn.start({ text: wake.text, turnId } as any)
  return turnId
}
// A turn the person typed.
async function personTurn($: any, text = 'Draft a reply on MAREXEC-1 please') {
  const turnId = `t${++turns}`
  await $.prompt.submit({ text, origin: { kind: 'composer' }, wait: false } as any)
  await $.turn.start({ text, turnId } as any)
  return turnId
}
const endTurn = ($: any, turnId = 't', extra: any = {}) =>
  $.turn.complete({ answer: '', durationMs: 1, isAborted: false, turnId, reason: 'answer', ...extra } as any)
const draft = ($: any, n: number, extra: Record<string, unknown> = {}) =>
  $.tool.call({ tool: DRAFT, issue: `MAREXEC-${n}`, summary: 'Marco asked for a test', reply: CLEAN, kind: 'test_result', ...extra } as any)
// One draft in a turn the pane asked for, with every switch On; true when it posted itself.
async function oneDraft($: any, on: any, extra: Record<string, unknown> = {}, setup?: ($: any, w: World) => Promise<void>, end: any = {}) {
  const m = mem({ settings: ALL_ON })
  const { w, clock } = await boot($, on, m)
  if (setup) await setup($, w)
  const t = await paneTurn($, w)
  await draft($, 1, extra)
  await endTurn($, t, end)
  return { w, m, clock, isPosted: posts(w, 'MAREXEC-1').length > 0 }
}
const tagOf = async ($: any, n = 1) => {
  const ui = await mount($)
  const all = await texts(ui)
  await ui.unmount()
  return all.find(t => /^(Held|Hold): /.test(t))
}
const historyTexts = async ($: any) => {
  const ui = await mount($, 'tab-history')
  if (await ui.find({ key: 'hist-all' })) await ui.press({ key: 'hist-all' })
  const all = await texts(ui)
  await ui.unmount()
  return all
}

// --- The switches ---

test('every switch starts Off, and with all Off an auto kind from the pane\'s own turn posts nothing and writes no Trial row', async ($, on) => {
  const m = mem()
  const { w } = await boot($, on, m)
  const ui = await mount($, 'tab-settings')
  for (const k of KINDS) expect(await label(ui, `set-${k}`)).toBe('Off')
  expect(await texts(ui)).toContain('Nothing yet.')
  await ui.unmount()
  const t = await paneTurn($, w)
  await draft($, 1)
  await endTurn($, t)
  expect(posts(w)).toHaveLength(0)
  expect(await tagOf($)).toBe('Hold: your OK inside')
  expect((await historyTexts($)).some(x => /posted itself/.test(x))).toBe(false)
})

test('each switch goes Off, Trial, On, Off, kept in the store, each change with its own History row', async ($, on) => {
  const m = mem()
  await boot($, on, m)
  const ui = await mount($, 'tab-settings')
  for (const [want, stored] of [['Trial', 'trial'], ['On', 'on'], ['Off', 'off']]) {
    await ui.press({ key: 'set-test_result' })
    expect(await label(ui, 'set-test_result')).toBe(want)
    expect(val(m, 'settings').autopost.test_result).toBe(stored)
  }
  await ui.press({ key: 'set-closing_note' })
  expect(val(m, 'settings').autopost).toEqual({ after_post: 'off', test_result: 'off', closing_note: 'trial', technical: 'off' })
  await ui.unmount()
  const all = await historyTexts($)
  for (const t of ['auto-post for test results: Trial', 'auto-post for test results: On', 'auto-post for test results: Off', 'auto-post for closing notes: Trial']) {
    expect(all).toContain(t)
  }
  // Four rows named Settings, and the tab's own label.
  expect(all.filter(x => x === 'Settings')).toHaveLength(5)
  expect(all.filter(x => x === 'Setting')).toHaveLength(4)
})

test('a kind whose switch is Off never posts itself while another switch is On', async ($, on) => {
  const m = mem({ settings: { since: SINCE0, autopost: { technical: 'on' } } })
  const { w } = await boot($, on, m)
  const t = await paneTurn($, w)
  await draft($, 1)
  await draft($, 2, { kind: 'technical' })
  await endTurn($, t)
  expect(posts(w, 'MAREXEC-1')).toHaveLength(0)
  expect(posts(w, 'MAREXEC-2')).toHaveLength(1)
})

test('a switch value the pane does not know reads as Off', async ($, on) => {
  const m = mem({ settings: { since: SINCE0, autopost: { test_result: 'yes', technical: 'ON' } } })
  const { w } = await boot($, on, m)
  const ui = await mount($, 'tab-settings')
  expect(await label(ui, 'set-test_result')).toBe('Off')
  expect(await label(ui, 'set-technical')).toBe('Off')
  await ui.unmount()
  const t = await paneTurn($, w)
  await draft($, 1)
  await endTurn($, t)
  expect(posts(w)).toHaveLength(0)
})

test("a switch another session changed is read from the store at the next check", async ($, on) => {
  const m = mem()
  await boot($, on, m)
  put(m, 'settings', { since: SINCE0, autopost: { technical: 'on' } })
  let ui = await mount($)
  await ui.press({ key: 'check-now' })
  await ui.unmount()
  ui = await mount($, 'tab-settings')
  expect(await label(ui, 'set-technical')).toBe('On')
  expect(await label(ui, 'set-test_result')).toBe('Off')
  await ui.unmount()
})

test('Trial posts nothing: History and the 7-day list say it would have posted itself, once, and the card stays', async ($, on) => {
  const m = mem({ settings: { since: SINCE0, autopost: { test_result: 'trial' } } })
  const { w, clock } = await boot($, on, m)
  const t = await paneTurn($, w)
  await draft($, 1)
  await endTurn($, t)
  await clock.advance(60_000)
  await endTurn($, 'later')
  // Marco comments after it: the same draft still does not count twice.
  w.latest = { ...seen(), 'MAREXEC-1': { who: 'Marco', at: new Date(clock.now()).toISOString(), text: 'Thanks.' } }
  const t2 = await paneTurn($, w, 2)
  await endTurn($, t2)
  expect(posts(w)).toHaveLength(0)
  const all = await historyTexts($)
  expect(all.filter(x => x === 'would have posted itself (test result)')).toHaveLength(1)
  let ui = await mount($)
  expect(await label(ui, 'ok-MAREXEC-1')).toBe('Post')
  await ui.unmount()
  ui = await mount($, 'tab-settings')
  expect(await texts(ui)).toContain('MAREXEC-1 would have posted itself (test result)')
  await ui.unmount()
})

test("On: a test result from the pane's own turn posts itself at the turn end, with the mark, confirmed before the move", async ($, on) => {
  const m = mem({ settings: { since: SINCE0, autopost: { test_result: 'on' } } })
  const { w } = await boot($, on, m)
  const t = await paneTurn($, w)
  await draft($, 1)
  // Not during the turn.
  expect(posts(w)).toHaveLength(0)
  await endTurn($, t)
  expect(posts(w, 'MAREXEC-1')).toHaveLength(1)
  expect(w.stdins[0]).toBe(`${CLEAN}\n\n${MARK}`)
  const post = w.runs.findIndex(a => a.includes('--post'))
  const move = w.runs.findIndex(a => a.includes('--move'))
  expect(move).toBeGreaterThan(post)
  expect(w.runs[move]![w.runs[move]!.indexOf('--status') + 1]).toBe("Waiting on Marco's Team")
  expect(await historyTexts($)).toContain("posted itself (test result; comment confirmed on Linear), now Marco's turn")
  const ui = await mount($)
  expect(await ui.find({ key: 'ok-MAREXEC-1' })).toBeUndefined()
  await ui.unmount()
  expect(val(m, 'autoCount')).toMatchObject({ day: day(NOW), n: 1 })
})

test('a closing note posts itself and closes the issue; the 7-day list shows it', async ($, on) => {
  const { w, isPosted } = await oneDraft($, on, { kind: 'closing_note', close: true, reply: 'All done and checked on both sides.' })
  expect(isPosted).toBe(true)
  expect(w.runs.some(a => a.includes('--move') && a.includes('Done'))).toBe(true)
  const ui = await mount($, 'tab-settings')
  expect(await texts(ui)).toContain('MAREXEC-1 posted itself (closing note), closed (Linear says Done)')
  await ui.unmount()
})

test('the draft tool takes kind, hold by default, and its text says an auto kind can post without a click', async ($, on) => {
  const { w } = await boot($, on, mem())
  const tool = w.tools.find(t => t.name === 'marexec_draft')
  expect(tool.inputSchema.properties.kind.enum).toEqual([...KINDS, 'hold'])
  expect(tool.description).toContain('an auto kind can post without a click when the person turned that switch on')
  expect(tool.inputSchema.required).toEqual(['issue', 'summary', 'reply'])
})

test('the prompts that ask for drafts name kind', async ($, on) => {
  const m = mem()
  const { w } = await boot($, on, m)
  await paneTurn($, w)
  const wake = [...w.submits].reverse().find(s => String(s.text).startsWith('MAREXEC changed on Linear'))
  expect(wake.text).toContain('Give each draft a kind: test_result')
  expect(wake.text).toContain('An auto kind can post without my click when I turned that switch on')
  expect(wake.text).toContain('kind hold, hand_back true')
  // Ship: the after-post is kind after_post; Do it names the kinds too.
  await $.tool.call({ tool: PLAN, rank: rankOf(w), items: [ready(2), { issue: 'MAREXEC-3', title: 'Change 3', who: 'claude', why: 'fix it' }] } as any)
  let ui = await mount($)
  await ui.press({ key: 'do-MAREXEC-3' })
  await ui.unmount()
  expect([...w.submits].reverse().find(s => String(s.text).startsWith('Do this item')).text).toContain('Give each draft a kind')
  ui = await mount($, 'tab-build')
  await ui.press({ key: 'ship-MAREXEC-2' })
  await ui.unmount()
  expect([...w.submits].reverse().find(s => String(s.text).startsWith('Ship MAREXEC-2')).text).toContain('(kind after_post)')
  expect(result(await $.tool.call({ tool: CHECK, issue: 'MAREXEC-2', files: [{ path: '/root/xe/x.mjs', sha256: live(2) }] } as any))).toContain('(kind after_post)')
})

// --- Always held, both ways: the same draft without the reason goes through ---

const CARD = { does: 'd', why: 'w', risk: 'r', deciding: 'q' }
const plan = (item: Record<string, unknown>) => async ($: any, w: World) => {
  await $.tool.call({ tool: PLAN, rank: rankOf(w), items: [{ issue: 'MAREXEC-1', title: 'Change 1', who: 'claude', why: 'test it', ...item }] } as any)
}
const needsYou = async ($: any, w: World) => {
  await plan({})($, w)
  await $.tool.call({ tool: STATUS, issue: 'MAREXEC-1', state: 'needs_you', note: 'your login' } as any)
}
type Case = [string, string, Record<string, unknown>, Record<string, unknown>, (($: any, w: World) => Promise<void>)?, (($: any, w: World) => Promise<void>)?]
// name, reason, the draft that is held, the same draft without it, setup for held, setup for clear.
const CASES: Case[] = [
  ['a decision card', 'it has a decision card', { card: CARD }, {}],
  ['an item card', 'it has a decision card', {}, {}, plan({ card: CARD }), plan({})],
  ['your item', 'it is your item', {}, {}, plan({ who: 'you' }), plan({})],
  ['a Needs you item', 'it is your item', {}, {}, needsYou, plan({})],
  ['an item the other side builds', 'it is your item', {}, {}, plan({ theyBuild: true }), plan({})],
  ['hand_back false', 'it stays your turn', { hand_back: false }, { hand_back: true }],
  ['a before-change first line', 'a before-change', { reply: `Before-change: ${CLEAN}` }, { reply: `Change: ${CLEAN}` }],
  ['a before-post first line', 'a before-change', { reply: `**Before post**\n${CLEAN}` }, { reply: `**Result**\n${CLEAN}` }],
  ['a closing note without close', 'a closing note without close', { kind: 'closing_note' }, { kind: 'closing_note', close: true }],
  ['close without a closing note', 'it closes the issue', { close: true, kind: 'technical' }, { close: true, kind: 'closing_note' }],
  ['an after-post with no Ship', "its Ship did not count as shipped", { kind: 'after_post' }, { kind: 'technical' }],
  ['the owner OK (approve)', 'your OK or answer', { reply: `${CLEAN} Approved on our side.` }, {}],
  ["the owner's answer (Joe says)", 'your OK or answer', { reply: `${CLEAN} Joe says it is fine.` }, {}],
  ['the owner\'s answer behind a curly apostrophe', 'your OK or answer', { reply: `${CLEAN} Joe\u2019s answer is in.` }, { reply: `${CLEAN} The answer is in.` }],
  ['a non-breaking hyphen in before-change', 'a before-change', { reply: `Before\u2011change: ${CLEAN}` }, { reply: `Change: ${CLEAN}` }],
  ['a no-break space in before post', 'a before-change', { reply: `Before\u00a0post: ${CLEAN}` }, { reply: `Post: ${CLEAN}` }],
  ['a euro amount', 'money', { reply: `${CLEAN} It saves \u20ac40 a month.` }, { reply: `${CLEAN} It saves 40 a month.` }],
  ['an amount in USD', 'money', { reply: `${CLEAN} It saves 40 USD a month.` }, { reply: `${CLEAN} It saves 40 runs a month.` }],
  ['an amount in dollars', 'money', { reply: `${CLEAN} It saves 40 dollars a month.` }, { reply: `${CLEAN} It saves 40 minutes a month.` }],
  ['a key name (LINEAR_API_KEY)', 'keys or logins', { reply: `${CLEAN} Set LINEAR_API_KEY on the box.` }, { reply: `${CLEAN} Set LINEAR_TEAM on the box.` }],
  ['a key name (api_key)', 'keys or logins', { reply: `${CLEAN} The api_key field is read.` }, { reply: `${CLEAN} The team field is read.` }],
  ['a key name (apikey)', 'keys or logins', { reply: `${CLEAN} The apikey field is read.` }, { reply: `${CLEAN} The team field is read.` }],
  ['a secret format (lin_api_)', 'keys or logins', { reply: `${CLEAN} Used lin_api_abc123.` }, { reply: `${CLEAN} Used abc123.` }],
  ['a secret format (github_pat_)', 'keys or logins', { reply: `${CLEAN} Used github_pat_11AB.` }, { reply: `${CLEAN} Used 11AB.` }],
  ['a secret format (xoxb-)', 'keys or logins', { reply: `${CLEAN} Used xoxb-123-456.` }, { reply: `${CLEAN} Used 123-456.` }],
  ['a secret format (AKIA)', 'keys or logins', { reply: `${CLEAN} Used AKIAABCDEFGHIJKLMNOP.` }, { reply: `${CLEAN} Used ABCDEFGHIJKLMNOP.` }],
  ['a secret format (sk_live_)', 'keys or logins', { reply: `${CLEAN} Used sk_live_abc123.` }, { reply: `${CLEAN} Used abc123.` }],
  ['the owner OK (go ahead)', 'your OK or answer', { reply: `${CLEAN} Go ahead and apply it.` }, { reply: `${CLEAN} Apply it when ready.` }],
  ['the owner OK (LGTM)', 'your OK or answer', { reply: `${CLEAN} LGTM.` }, {}],
  ['money ($ amount)', 'money', { reply: `${CLEAN} It saves $40 a month.` }, { reply: `${CLEAN} It saves 40 minutes a month.` }],
  ['money (price)', 'money', { reply: `${CLEAN} The price stays.` }, { reply: `${CLEAN} The page stays.` }],
  ['money (invoice)', 'money', { reply: `${CLEAN} The invoice step is fixed.` }, { reply: `${CLEAN} The import step is fixed.` }],
  ['money (labor)', 'money', { reply: `${CLEAN} Labor lines now add up.` }, { reply: `${CLEAN} Lines now add up.` }],
  ['a password', 'keys or logins', { reply: `${CLEAN} The password check works.` }, { reply: `${CLEAN} The check works.` }],
  ['a token', 'keys or logins', { reply: `${CLEAN} The token is refreshed.` }, { reply: `${CLEAN} The cache is refreshed.` }],
  ['a login', 'keys or logins', { reply: `${CLEAN} Log in works again.` }, { reply: `${CLEAN} Search works again.` }],
  ['a secret pattern (ghp_)', 'keys or logins', { reply: `${CLEAN} Used ghp_abcd1234.` }, { reply: `${CLEAN} Used abcd1234.` }],
  ['a secret pattern (Bearer)', 'keys or logins', { reply: `${CLEAN} Header: Bearer x1.` }, { reply: `${CLEAN} Header: x1.` }],
  ['a secret pattern (eyJ)', 'keys or logins', { reply: `${CLEAN} Saw eyJhbGciOi in the log.` }, { reply: `${CLEAN} Saw hbGciOi in the log.` }],
  ['long hex off a hash line', 'keys or logins', { reply: `${CLEAN}\nValue 0123456789abcdef0123456789abcdef.` },
    { reply: `${CLEAN}\n- /root/x.mjs sha256 0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef` }],
  ['the customer', 'customer-facing text', { reply: `${CLEAN} The customer sees it now.` }, { reply: `${CLEAN} The pane shows it now.` }],
  ['an SMS', 'customer-facing text', { reply: `${CLEAN} The SMS goes out at 9.` }, { reply: `${CLEAN} The job runs at 9.` }],
  ['a greeting', 'customer-facing text', { reply: `${CLEAN} The greeting is shorter.` }, { reply: `${CLEAN} The log is shorter.` }],
  ['a seller', 'customer-facing text', { reply: `${CLEAN} Each seller is read once.` }, { reply: `${CLEAN} Each row is read once.` }],
  ['a decision', 'a decision', { reply: `${CLEAN} Your call on the next step.` }, { reply: `${CLEAN} Next step is on our side.` }],
  ['which option', 'a decision', { reply: `${CLEAN} Which option do you want?` }, {}],
  ['a revert', 'an undo or correction', { reply: `${CLEAN} I reverted the old line.` }, { reply: `${CLEAN} I kept the old line.` }],
  ['a correction', 'an undo or correction', { reply: `Correction: ${CLEAN}` }, { reply: `Update: ${CLEAN}` }],
  ['undo off an Undo: line', 'an undo or correction', { reply: `${CLEAN} To undo it, restore the .bak.` }, { reply: `${CLEAN}\nUndo: restore the .bak.` }],
  ['a revert on an Undo: line', 'an undo or correction', { reply: `${CLEAN}\nUndo: revert the commit.` }, { reply: `${CLEAN}\n**Undo:** restore the .bak.` }],
]
for (const [name, why, held, clear, setHeld, setClear] of CASES) {
  test(`held for ${name}`, async ($, on) => {
    const a = await oneDraft($, on, held, setHeld)
    expect(a.isPosted).toBe(false)
    expect(await tagOf($)).toBe(`Held: ${why}`)
  })
  test(`the same draft without ${name} posts itself`, async ($, on) => {
    const b = await oneDraft($, on, clear, setClear)
    expect(b.isPosted).toBe(true)
  })
}

test('the default kind is hold: never posts itself, and its tag stays "Hold: your OK inside"', async ($, on) => {
  const a = await oneDraft($, on, { kind: undefined })
  expect(a.isPosted).toBe(false)
  expect(await tagOf($)).toBe('Hold: your OK inside')
})

test("a draft from a turn the person typed is held; the same draft in the pane's own turn posts itself", async ($, on) => {
  const m = mem({ settings: ALL_ON })
  const { w } = await boot($, on, m)
  const t = await personTurn($)
  await draft($, 1)
  await endTurn($, t)
  expect(posts(w)).toHaveLength(0)
  expect(await tagOf($)).toBe('Held: you typed that turn')
  // A turn whose start the pane never saw counts as the person's too.
  await draft($, 2)
  await endTurn($, 'unseen')
  expect(posts(w)).toHaveLength(0)
  const t2 = await paneTurn($, w, 3)
  await draft($, 3)
  await endTurn($, t2)
  expect(posts(w, 'MAREXEC-3')).toHaveLength(1)
})

test("the person typing into the pane's running turn makes it the person's: held", async ($, on) => {
  const m = mem({ settings: ALL_ON })
  const { w } = await boot($, on, m)
  const t = await paneTurn($, w)
  await $.prompt.submit({ text: 'and post it now', origin: { kind: 'composer' }, turnId: t, wait: false } as any)
  await draft($, 1)
  await endTurn($, t)
  expect(posts(w)).toHaveLength(0)
  expect(await tagOf($)).toBe('Held: you typed that turn')
})

for (const [name, end] of [['interrupted', { isAborted: true, reason: 'aborted' }], ['errored', { reason: 'error' }],
  ['refused', { reason: 'refusal', refusal: { category: null, explanation: null } }]] as const) {
  test(`a turn that ${name} holds its drafts for good`, async ($, on) => {
    const a = await oneDraft($, on, {}, undefined, end)
    expect(a.isPosted).toBe(false)
    expect(await tagOf($)).toBe('Held: the turn stopped')
    await endTurn($, 'next')
    expect(posts(a.w)).toHaveLength(0)
  })
}
test('the same draft from a turn that answered posts itself', async ($, on) => {
  expect((await oneDraft($, on, {}, undefined, { reason: 'answer' })).isPosted).toBe(true)
})

// --- Ships ---

// A Ship of MAREXEC-n up to its GO, in the turn its prompt started.
async function shipToGo($: any, w: World, n: number, item: Record<string, unknown> = {}) {
  await checkNow($)
  await $.tool.call({ tool: PLAN, rank: rankOf(w), items: [ready(n, item)] } as any)
  const ui = await mount($, 'tab-build')
  await ui.press({ key: `ship-MAREXEC-${n}` })
  await ui.unmount()
  const turnId = `ship${n}`
  await $.turn.start({ text: [...w.submits].reverse().find(s => String(s.text).startsWith(`Ship MAREXEC-${n}`)).text, turnId } as any)
  expect(result(await $.tool.call({ tool: CHECK, issue: `MAREXEC-${n}`, files: [{ path: '/root/xe/x.mjs', sha256: live(n) }] } as any))).toMatch(/^GO/)
  return turnId
}
const checkNow = async ($: any) => { const ui = await mount($); await ui.press({ key: 'check-now' }); await ui.unmount() }
const AFTER = (n: number) => ({ issue: `MAREXEC-${n}`, summary: 'Shipped', reply: `Done: change ${n}.\nUndo: restore the .bak.`, kind: 'after_post' })

test("a counted Ship's after-post posts itself after the Ship turn and before the next queued Ship starts", async ($, on) => {
  const m = mem({ settings: ALL_ON })
  const { w } = await boot($, on, m)
  await checkNow($)
  await $.tool.call({ tool: PLAN, rank: rankOf(w), items: [ready(1), ready(2)] } as any)
  const ui = await mount($, 'tab-build')
  await ui.press({ key: 'ship-all' })
  await ui.unmount()
  await $.turn.start({ text: [...w.submits].reverse().find(s => String(s.text).startsWith('Ship MAREXEC-1')).text, turnId: 's1' } as any)
  expect(result(await $.tool.call({ tool: CHECK, issue: 'MAREXEC-1', files: [{ path: '/root/xe/x.mjs', sha256: live(1) }] } as any))).toMatch(/^GO/)
  await $.tool.call({ tool: DRAFT, ...AFTER(1) } as any)
  await $.tool.call({ tool: STATUS, issue: 'MAREXEC-1', state: 'done', note: 'Undo: restore x.mjs.bak' } as any)
  expect(posts(w)).toHaveLength(0)
  await endTurn($, 's1')
  const post = w.runs.findIndex(a => a.includes('--post') && a.includes('MAREXEC-1'))
  const next = w.runs.findIndex(a => a.includes('--comment') && a.includes('MAREXEC-2'))
  expect(post).toBeGreaterThan(-1)
  expect(next).toBeGreaterThan(post)
  expect(w.stdins[0]).toBe(`Done: change 1.\nUndo: restore the .bak.\n\n${MARK}`)
})

test("a stopped Ship's after-post never posts itself, nor one whose Ship did not count", async ($, on) => {
  const m = mem({ settings: ALL_ON })
  const { w } = await boot($, on, m)
  // Interrupted mid-Ship.
  let t = await shipToGo($, w, 1)
  await $.tool.call({ tool: DRAFT, ...AFTER(1) } as any)
  await endTurn($, t, { isAborted: true, reason: 'aborted' })
  // Reported needs_you: the Ship stops without counting.
  t = await shipToGo($, w, 2)
  await $.tool.call({ tool: DRAFT, ...AFTER(2) } as any)
  await $.tool.call({ tool: STATUS, issue: 'MAREXEC-2', state: 'needs_you', note: 'the restart failed' } as any)
  await endTurn($, t)
  await endTurn($, 'later')
  expect(posts(w)).toHaveLength(0)
  const ui = await mount($)
  const all = await texts(ui)
  // A stopped Ship, or one that did not count, puts its item back in Needs you, which holds first; held once, held for good.
  expect(all.filter(x => x === 'Held: it is your item')).toHaveLength(2)
  await ui.unmount()
})

test('the after-post of a risky install is held; the same Ship not risky posts itself', async ($, on) => {
  const m = mem({ settings: ALL_ON })
  const { w } = await boot($, on, m)
  const t = await shipToGo($, w, 1, { risky: true })
  await $.tool.call({ tool: DRAFT, ...AFTER(1) } as any)
  await $.tool.call({ tool: STATUS, issue: 'MAREXEC-1', state: 'done', note: 'Undo: restore x.mjs.bak' } as any)
  await endTurn($, t)
  expect(posts(w)).toHaveLength(0)
  expect(await tagOf($)).toBe('Held: a risky install')
  const t2 = await shipToGo($, w, 2)
  await $.tool.call({ tool: DRAFT, ...AFTER(2) } as any)
  await $.tool.call({ tool: STATUS, issue: 'MAREXEC-2', state: 'done', note: 'Undo: restore x.mjs.bak' } as any)
  await endTurn($, t2)
  expect(posts(w, 'MAREXEC-2')).toHaveLength(1)
})

test('any draft made while a risky Ship ran is held, whatever its kind', async ($, on) => {
  const m = mem({ settings: ALL_ON })
  const { w } = await boot($, on, m)
  const t = await shipToGo($, w, 1, { risky: true })
  await $.tool.call({ tool: DRAFT, ...AFTER(1), kind: 'technical' } as any)
  await $.tool.call({ tool: STATUS, issue: 'MAREXEC-1', state: 'done', note: 'Undo: restore x.mjs.bak' } as any)
  await endTurn($, t)
  expect(posts(w)).toHaveLength(0)
  expect(await tagOf($)).toBe('Held: a risky install')
})

test('nothing posts itself while a Ship runs: a draft made then posts after the Ship turn ends', async ($, on) => {
  const m = mem({ settings: ALL_ON })
  const { w } = await boot($, on, m)
  const t = await paneTurn($, w, 3)
  await draft($, 3)
  // The person presses Ship while that turn still runs; that turn then ends with the Ship running.
  await $.tool.call({ tool: PLAN, rank: rankOf(w), items: [ready(1)] } as any)
  const ui = await mount($, 'tab-build')
  await ui.press({ key: 'ship-MAREXEC-1' })
  await ui.unmount()
  await endTurn($, t)
  expect(posts(w)).toHaveLength(0)
  await $.turn.start({ text: [...w.submits].reverse().find(s => String(s.text).startsWith('Ship MAREXEC-1')).text, turnId: 's1' } as any)
  expect(result(await $.tool.call({ tool: CHECK, issue: 'MAREXEC-1', files: [{ path: '/root/xe/x.mjs', sha256: live(1) }] } as any))).toMatch(/^GO/)
  await $.tool.call({ tool: DRAFT, ...AFTER(1) } as any)
  await $.tool.call({ tool: STATUS, issue: 'MAREXEC-1', state: 'done', note: 'Undo: restore x.mjs.bak' } as any)
  expect(posts(w)).toHaveLength(0)
  await endTurn($, 's1')
  expect(posts(w, 'MAREXEC-3')).toHaveLength(1)
  expect(posts(w, 'MAREXEC-1')).toHaveLength(1)
})

// --- Loop breakers ---

test('one auto-post per issue until someone comments on it: then the next one posts', async ($, on) => {
  const m = mem({ settings: ALL_ON })
  const { w, clock } = await boot($, on, m)
  let t = await paneTurn($, w)
  await draft($, 1)
  await endTurn($, t)
  expect(posts(w)).toHaveLength(1)
  // The next check reads our own auto-post as the newest comment: never answered by itself.
  w.latest = { ...seen(), 'MAREXEC-1': { who: 'Joe', at: new Date(clock.now()).toISOString(), text: `${CLEAN} ${MARK}` } }
  t = await paneTurn($, w)
  await draft($, 1, { reply: 'Second result: fine too.' })
  await endTurn($, t)
  expect(posts(w)).toHaveLength(1)
  expect(await tagOf($)).toBe('Held: it answers an auto-post')
  // A newer comment with no mark (Marco answered): the next one may post.
  await clock.advance(60_000)
  w.latest = { ...seen(), 'MAREXEC-1': { who: 'Marco', at: new Date(clock.now()).toISOString(), text: 'Thanks, one more?' } }
  t = await paneTurn($, w)
  await draft($, 1, { reply: 'Third result: fine.' })
  await endTurn($, t)
  expect(posts(w)).toHaveLength(2)
})

test('the one-per-issue rule: held while no comment came after the auto-post; a click on the issue lifts it', async ($, on) => {
  const m = mem({ settings: ALL_ON })
  const { w, clock } = await boot($, on, m)
  let t = await paneTurn($, w)
  await draft($, 1)
  await endTurn($, t)
  expect(posts(w)).toHaveLength(1)
  // The checker has not read the auto-post yet: the newest comment is still Marco's from before it.
  await clock.advance(60_000)
  t = await paneTurn($, w)
  await draft($, 1, { reply: 'Second result: fine too.' })
  await endTurn($, t)
  expect(posts(w)).toHaveLength(1)
  expect(await tagOf($)).toBe('Held: one auto-post until someone answers')
  // The person posts that one: a click. The next draft may post itself.
  let ui = await mount($)
  await ui.press({ key: 'ok-MAREXEC-1' })
  await ui.unmount()
  expect(posts(w)).toHaveLength(2)
  await clock.advance(60_000)
  t = await paneTurn($, w)
  await draft($, 1, { reply: 'Third result: fine.' })
  await endTurn($, t)
  expect(posts(w)).toHaveLength(3)
})

test('never in answer to a comment carrying the mark, even when the checker cut the text short', async ($, on) => {
  const marked = async ($: any, w: World) => { w.latest = { ...seen(), 'MAREXEC-1': { who: 'Marco', at: new Date(NOW - 60_000).toISOString(), text: 'x'.repeat(200), auto: true } } }
  const a = await oneDraft($, on, {}, marked)
  expect(a.isPosted).toBe(false)
  expect(await tagOf($)).toBe('Held: it answers an auto-post')
})

test('an issue whose newest comment was never read is held', async ($, on) => {
  const { w } = await boot($, on, mem({ settings: ALL_ON }), { latest: {} })
  const t = await paneTurn($, w)
  await draft($, 1)
  await endTurn($, t)
  expect(posts(w)).toHaveLength(0)
  expect(await tagOf($)).toBe('Held: no comment on it read yet')
})

test('at most 10 a day per side: the 10th posts, the 11th is held for good; a new draft the next day posts', async ($, on) => {
  const m = mem({ settings: ALL_ON, autoCount: { day: day(NOW), n: 9 } })
  const { w, clock } = await boot($, on, m)
  let t = await paneTurn($, w, 1)
  await draft($, 1)
  await endTurn($, t)
  expect(posts(w)).toHaveLength(1)
  expect(val(m, 'autoCount')).toMatchObject({ day: day(NOW), n: 10 })
  t = await paneTurn($, w, 2)
  await draft($, 2)
  await endTurn($, t)
  expect(posts(w)).toHaveLength(1)
  expect(await tagOf($)).toBe('Held: the daily cap of 10')
  // A new day (as the store reads it): the held draft stays held; a new one posts.
  put(m, 'autoCount', { day: '1970-01-01', n: 10 })
  await endTurn($, 'next-day')
  expect(posts(w, 'MAREXEC-2')).toHaveLength(0)
  t = await paneTurn($, w, 3)
  await draft($, 3)
  await endTurn($, t)
  expect(posts(w, 'MAREXEC-3')).toHaveLength(1)
  expect(val(m, 'autoCount').n).toBe(1)
})

// --- Busy, failed, the mark ---

test('a post that finds MAREXEC busy waits ("Held: busy") and posts at the next turn end', async ($, on) => {
  const m = mem({ settings: ALL_ON })
  const { w, clock } = await boot($, on, m)
  await $.tool.call({ tool: DRAFT, issue: 'MAREXEC-2', summary: 's', reply: 'Mine to post.' } as any)
  let land!: () => void
  const held = new Promise<void>(r => { land = r })
  w.post = async () => { await held; return { exitCode: 0, stdout: JSON.stringify({ ok: true, commentId: 'c-new' }) } }
  const t = await paneTurn($, w)
  await draft($, 1)
  const ui = await mount($)
  const press = ui.press({ key: 'ok-MAREXEC-2' })
  for (let n = 0; n < 20 && !posts(w).length; n++) await clock.settle()
  await endTurn($, t)
  expect(posts(w, 'MAREXEC-1')).toHaveLength(0)
  expect(await texts(ui)).toContain('Held: busy')
  expect(val(m, 'autoCount').n).toBe(0)
  land()
  await press
  await ui.unmount()
  w.post = () => ({ exitCode: 0, stdout: JSON.stringify({ ok: true, commentId: 'c-new' }) })
  await endTurn($, 'next')
  expect(posts(w, 'MAREXEC-1')).toHaveLength(1)
})

test('a post that fails turns red and is never tried again by itself; a press posts the same marked text', async ($, on) => {
  const m = mem({ settings: ALL_ON })
  const { w } = await boot($, on, m)
  w.post = () => ({ exitCode: 1, stdout: '', stderr: 'error: Linear is down' })
  const t = await paneTurn($, w)
  await draft($, 1)
  await endTurn($, t)
  expect(posts(w)).toHaveLength(1)
  await endTurn($, 'next')
  expect(posts(w)).toHaveLength(1)
  expect(await historyTexts($)).toContain('not posted (it tried to post itself): Linear is down')
  const ui = await mount($)
  await ui.press({ key: 'row-MAREXEC-1' })
  expect((await texts(ui)).some(x => x.startsWith('Not posted: Linear is down'))).toBe(true)
  // The person presses Post: the same text, mark and all, so the checker would count one already there once.
  w.post = () => ({ exitCode: 0, stdout: JSON.stringify({ ok: true, duplicate: true, commentId: 'c-new' }) })
  await ui.press({ key: 'ok-MAREXEC-1' })
  await ui.unmount()
  expect(w.stdins).toHaveLength(2)
  expect(w.stdins[1]).toBe(w.stdins[0])
  expect(w.stdins[0]!.endsWith(MARK)).toBe(true)
})

test('a red card from a failed press is never posted by itself', async ($, on) => {
  const m = mem({ settings: ALL_ON })
  const { w } = await boot($, on, m)
  // Made while the switch was Off, then pressed: the press fails.
  put(m, 'settings', { since: SINCE0, autopost: {} })
  const t = await paneTurn($, w)
  await draft($, 1)
  await endTurn($, t)
  w.post = () => ({ exitCode: 1, stdout: '', stderr: 'error: Linear is down' })
  const ui = await mount($)
  await ui.press({ key: 'ok-MAREXEC-1' })
  await ui.unmount()
  expect(posts(w)).toHaveLength(1)
  put(m, 'settings', ALL_ON)
  w.post = () => ({ exitCode: 0, stdout: JSON.stringify({ ok: true, commentId: 'c-new' }) })
  await endTurn($, 'next')
  expect(posts(w)).toHaveLength(1)
})

test("while the watch ticks, a draft from the running turn waits for that turn's end", async ($, on) => {
  const m = mem({ settings: ALL_ON })
  const { w, clock } = await boot($, on, m, { watching: true })
  const t = await paneTurn($, w)
  await draft($, 1)
  await clock.advance(65_000)
  expect(posts(w)).toHaveLength(0)
  await endTurn($, t)
  expect(posts(w)).toHaveLength(1)
})

test('a Trial row never counts as the newest thing on its issue: Bring back stays', async ($, on) => {
  const m = mem({ settings: { since: SINCE0, autopost: { test_result: 'trial' } } })
  const { w } = await boot($, on, m)
  await $.tool.call({ tool: DRAFT, issue: 'MAREXEC-1', summary: 's', reply: 'Skip me.' } as any)
  let ui = await mount($)
  await ui.press({ key: 'row-MAREXEC-1' })
  await ui.press({ key: 'skip-MAREXEC-1' })
  await ui.unmount()
  const t = await paneTurn($, w)
  await draft($, 1)
  await endTurn($, t)
  expect(await historyTexts($)).toContain('would have posted itself (test result)')
  ui = await mount($, 'tab-history')
  await ui.press({ key: 'hist-all' })
  expect(await label(ui, 'back-MAREXEC-1')).toBe('Bring back')
  await ui.unmount()
})

// --- The daily list and notice ---

test('one desktop notice a day at the first check of a new day', async ($, on) => {
  const m = mem({ settings: ALL_ON })
  const { w, clock } = await boot($, on, m)
  const t = await paneTurn($, w, 1)
  await draft($, 1)
  await endTurn($, t)
  // The same day: the first check that finds it only starts the count; no notice yet.
  w.notices.length = 0
  let ui = await mount($)
  await ui.press({ key: 'check-now' })
  await ui.press({ key: 'check-now' })
  await ui.unmount()
  expect(w.notices.filter(x => x.includes('since the last notice'))).toHaveLength(0)
  expect(val(m, 'autoDay')).toEqual({ day: day(clock.now()), at: 0 })
  // The next day (the stored day is an old one): one notice at the first check, none at the second.
  put(m, 'autoDay', { day: '1970-01-01', at: 0 })
  ui = await mount($)
  await ui.press({ key: 'check-now' })
  await ui.press({ key: 'check-now' })
  await ui.unmount()
  expect(w.notices.filter(x => x.includes('since the last notice'))).toEqual(['MAREXEC: 1 reply posted itself since the last notice. See Settings.'])
  // The day is in the store, so another session does not send it again.
  expect(val(m, 'autoDay').day).toBe(day(clock.now()))
})

test('the Settings list shows the last 7 days of auto-posts, by day', async ($, on) => {
  const row = (n: number, at: number) => ({ id: `posted-MAREXEC-${n}-${at}`, issue: `MAREXEC-${n}`, title: `Change ${n}`, kind: 'posted',
    text: `posted itself (test result; comment confirmed on Linear), now Marco's turn`, at, isAuto: true })
  const m = mem({ history: [row(2, NOW - 60_000), row(3, NOW - 24 * 3_600_000), row(4, NOW - 8 * 24 * 3_600_000)] })
  await boot($, on, m)
  const ui = await mount($, 'tab-settings')
  const all = await texts(ui)
  await ui.unmount()
  expect(all.filter(x => /^MAREXEC-\d posted itself/.test(x)).map(x => x.split(' ')[0])).toEqual(['MAREXEC-2', 'MAREXEC-3'])
  expect(all.filter(x => /^\d\d-\d\d$/.test(x))).toHaveLength(2)
})

test('the notice counts Trial apart, and comes once whichever session checks first', async ($, on) => {
  const m = mem({ settings: { since: SINCE0, autopost: { test_result: 'trial' } } })
  const { w, clock } = await boot($, on, m)
  const t = await paneTurn($, w, 1)
  await draft($, 1)
  await endTurn($, t)
  // Another session took today's notice first.
  put(m, 'autoDay', { day: day(clock.now()), at: clock.now() })
  let ui = await mount($)
  await ui.press({ key: 'check-now' })
  await ui.unmount()
  expect(w.notices.filter(x => x.includes('since the last notice'))).toHaveLength(0)
  put(m, 'autoDay', { day: '1970-01-01', at: 0 })
  ui = await mount($)
  await ui.press({ key: 'check-now' })
  await ui.unmount()
  expect(w.notices.filter(x => x.includes('since the last notice'))).toEqual(['MAREXEC: 1 reply would have posted itself (Trial) since the last notice. See Settings.'])
})

// --- Side sessions ---

const entry = (n: number, at: number, draft: Record<string, unknown> = {}) => ({ id: `MAREXEC-${n}-${at}-abc123`, issue: `MAREXEC-${n}`,
  draft: { summary: 'From the side session', reply: CLEAN, handBack: true, close: false, at, from: 'side', kind: 'test_result', isOwnerTurn: false, ...draft },
  at, session: 'side-1' })

test('a collected side draft waits for a click whatever its kind, and the tick never posts', async ($, on) => {
  const m = mem({ settings: ALL_ON, inbox: [entry(3, NOW - 1_000)] })
  const { w, clock } = await boot($, on, m)
  expect(w.toasts).toContain('MAREXEC-3: draft from its side session is in Mine')
  await clock.advance(65_000)
  await endTurn($, 'top')
  expect(posts(w)).toHaveLength(0)
  expect(await tagOf($, 3)).toBe('Hold: your OK inside')
})

// --- Step 4 fixes ---

test('a Ship pressed while an auto-post run goes stops the rest of it; the Ship starts once the post in flight lands', async ($, on) => {
  const m = mem({ settings: ALL_ON })
  const { w, clock } = await boot($, on, m)
  const t = await paneTurn($, w, 1)
  await $.tool.call({ tool: PLAN, rank: rankOf(w), items: [ready(5)] } as any)
  await draft($, 1)
  await draft($, 2)
  let land!: () => void
  const held = new Promise<void>(r => { land = r })
  w.post = async () => { await held; return { exitCode: 0, stdout: JSON.stringify({ ok: true, commentId: 'c-new' }) } }
  const ending = endTurn($, t)
  for (let n = 0; n < 50 && !posts(w).length; n++) await clock.settle()
  expect(posts(w, 'MAREXEC-1')).toHaveLength(1)
  const ui = await mount($, 'tab-build')
  const pressing = ui.press({ key: 'ship-MAREXEC-5' })
  for (let n = 0; n < 10; n++) await clock.settle()
  // The Ship waits for the post in flight: no board check, no approved-text read, no Ship prompt yet.
  expect(w.runs.some(a => a.includes('--comment') && a.includes('MAREXEC-5'))).toBe(false)
  expect(w.submits.some(x => String(x.text).startsWith('Ship MAREXEC-5'))).toBe(false)
  land()
  await ending
  await clock.advance(1_000)
  await pressing
  await ui.unmount()
  // The rest of the run stopped at the Ship's claim; the Ship then went ahead.
  expect(posts(w, 'MAREXEC-2')).toHaveLength(0)
  expect(w.submits.some(x => String(x.text).startsWith('Ship MAREXEC-5'))).toBe(true)
})

test('two presses at once post once: the claim on the pane is read and written in one step', async ($, on) => {
  const m = mem()
  const { w } = await boot($, on, m)
  await $.tool.call({ tool: DRAFT, issue: 'MAREXEC-1', summary: 's', reply: 'Mine to post.' } as any)
  const ui = await mount($)
  await Promise.all([ui.press({ key: 'ok-MAREXEC-1' }), ui.press({ key: 'ok-MAREXEC-1' })])
  await ui.unmount()
  expect(posts(w)).toHaveLength(1)
})

test('a click and an auto-post at once post once', async ($, on) => {
  const m = mem({ settings: ALL_ON })
  const { w } = await boot($, on, m)
  const t = await paneTurn($, w)
  await draft($, 1)
  const ui = await mount($)
  await Promise.all([ui.press({ key: 'ok-MAREXEC-1' }), endTurn($, t)])
  await ui.unmount()
  expect(posts(w)).toHaveLength(1)
})

for (const [name, when] of [['before it is marked', 'store'], ['after it is marked, before the post', 'claim']] as const) {
  test(`a draft swapped in ${name} is never posted by itself unjudged; the next run judges it`, async ($, on) => {
    const m = mem({ settings: ALL_ON })
    const { w } = await boot($, on, m)
    const t = await paneTurn($, w)
    await draft($, 1)
    let isDone = false
    const swapIn = async () => {
      if (isDone) return
      isDone = true
      await draft($, 1, { reply: 'Joe says go ahead.' })
    }
    if (when === 'store') m.onSet = e => (e.key === 'autoCount' ? swapIn() : undefined)
    else m.onState = e => (e.key === 'working' && String(e.value ?? '').startsWith('Posting') ? swapIn() : undefined)
    await endTurn($, t)
    expect(isDone).toBe(true)
    expect(w.stdins.some(x => x.includes('Joe says'))).toBe(false)
    expect(posts(w)).toHaveLength(0)
    await endTurn($, 'next')
    expect(posts(w)).toHaveLength(0)
    expect(await tagOf($)).toBe('Held: you typed that turn')
    expect(val(m, 'autoCount').n).toBe(0)
  })
}

// --- Review fixes ---

test('turning a switch On never posts a draft made before it; one made after does', async ($, on) => {
  const m = mem()
  const { w, clock } = await boot($, on, m)
  const t = await paneTurn($, w)
  await draft($, 1)
  await endTurn($, t)
  await clock.advance(1_000)
  const ui = await mount($, 'tab-settings')
  await ui.press({ key: 'set-test_result' })
  await ui.press({ key: 'set-test_result' })
  expect(await label(ui, 'set-test_result')).toBe('On')
  await ui.unmount()
  expect(val(m, 'settings').since.test_result).toBe(clock.now())
  await endTurn($, 'later')
  expect(posts(w)).toHaveLength(0)
  expect(await tagOf($)).toBe('Held: made before this switch was on')
  await clock.advance(1_000)
  const t2 = await paneTurn($, w, 2)
  await draft($, 2)
  await endTurn($, t2)
  expect(posts(w, 'MAREXEC-2')).toHaveLength(1)
  expect(posts(w, 'MAREXEC-1')).toHaveLength(0)
})

test('Trial never notes a draft made before it was turned on', async ($, on) => {
  const m = mem()
  const { w, clock } = await boot($, on, m)
  const t = await paneTurn($, w)
  await draft($, 1)
  await endTurn($, t)
  await clock.advance(1_000)
  const ui = await mount($, 'tab-settings')
  await ui.press({ key: 'set-test_result' })
  await ui.unmount()
  await endTurn($, 'later')
  expect((await historyTexts($)).some(x => /would have posted itself/.test(x))).toBe(false)
})

test('a switch On with no time kept for it holds every draft of its kind', async ($, on) => {
  const { w } = await boot($, on, mem({ settings: { autopost: { test_result: 'on' } } }))
  const t = await paneTurn($, w)
  await draft($, 1)
  await endTurn($, t)
  expect(posts(w)).toHaveLength(0)
  expect(await tagOf($)).toBe('Held: made before this switch was on')
})

test('a draft a newer comment came after is held, and stays held', async ($, on) => {
  const m = mem({ settings: ALL_ON })
  const { w, clock } = await boot($, on, m)
  const t = await paneTurn($, w)
  await draft($, 1)
  // Before the turn ends a check reads Marco's newer comment.
  await clock.advance(1_000)
  w.latest = { ...seen(), 'MAREXEC-1': { who: 'Marco', at: new Date(clock.now()).toISOString(), text: 'Wait, one more thing.' } }
  const ui = await mount($)
  await ui.press({ key: 'check-now' })
  await ui.unmount()
  await endTurn($, t)
  expect(posts(w)).toHaveLength(0)
  expect(await tagOf($)).toBe('Held: a newer comment came after this draft')
})

test('a draft held once stays held for a click, even once its reason is gone', async ($, on) => {
  const m = mem({ settings: ALL_ON })
  const { w } = await boot($, on, m, { latest: {} })
  const t = await paneTurn($, w)
  await draft($, 1)
  await endTurn($, t)
  expect(await tagOf($)).toBe('Held: no comment on it read yet')
  w.latest = seen()
  const ui = await mount($)
  await ui.press({ key: 'check-now' })
  await ui.unmount()
  await endTurn($, 'later')
  expect(posts(w)).toHaveLength(0)
  expect(await tagOf($)).toBe('Held: no comment on it read yet')
})

test("the person typing into the pane's turn after a draft was made holds that draft too", async ($, on) => {
  const m = mem({ settings: ALL_ON })
  const { w } = await boot($, on, m)
  const t = await paneTurn($, w)
  await draft($, 1)
  await $.prompt.submit({ text: 'wait, not that', origin: { kind: 'composer' }, turnId: t, wait: false } as any)
  await endTurn($, t)
  expect(posts(w)).toHaveLength(0)
  expect(await tagOf($)).toBe('Held: you typed that turn')
})

test('a draft made outside a turn counts as the person\'s, even right after a turn the pane asked for', async ($, on) => {
  const m = mem({ settings: ALL_ON })
  const { w } = await boot($, on, m)
  const t = await paneTurn($, w)
  await endTurn($, t)
  await draft($, 1)
  await endTurn($, 'later')
  expect(posts(w)).toHaveLength(0)
  expect(await tagOf($)).toBe('Held: you typed that turn')
})

test('Bring back restores a skipped draft for a click only, never to post itself', async ($, on) => {
  const m = mem({ settings: ALL_ON })
  const { w } = await boot($, on, m)
  // Made while every switch was Off, skipped, then brought back with the switches On.
  put(m, 'settings', { since: SINCE0, autopost: {} })
  const t = await paneTurn($, w)
  await draft($, 1)
  await endTurn($, t)
  let ui = await mount($)
  await ui.press({ key: 'row-MAREXEC-1' })
  await ui.press({ key: 'skip-MAREXEC-1' })
  await ui.unmount()
  put(m, 'settings', ALL_ON)
  ui = await mount($, 'tab-history')
  await ui.press({ key: 'hist-all' })
  await ui.press({ key: 'back-MAREXEC-1' })
  await ui.unmount()
  await endTurn($, 'later')
  expect(posts(w)).toHaveLength(0)
  expect(await tagOf($)).toBe('Hold: your OK inside')
})

test('only the session watching the board posts by itself', async ($, on) => {
  const { w } = await boot($, on, mem({ settings: ALL_ON }), { watching: false })
  const t = await paneTurn($, w)
  await draft($, 1)
  await endTurn($, t)
  expect(posts(w)).toHaveLength(0)
})

test('an issue another session claimed for an auto-post after its newest comment is held', async ($, on) => {
  const m = mem({ settings: ALL_ON, autoCount: { day: day(NOW), n: 1, issues: { 'MAREXEC-1': NOW - 1_000 } } })
  const { w } = await boot($, on, m)
  const t = await paneTurn($, w)
  await draft($, 1)
  await draft($, 2)
  await endTurn($, t)
  expect(posts(w, 'MAREXEC-1')).toHaveLength(0)
  expect(posts(w, 'MAREXEC-2')).toHaveLength(1)
  expect(val(m, 'autoCount')).toMatchObject({ n: 2, issues: { 'MAREXEC-1': NOW - 1_000, 'MAREXEC-2': NOW } })
})

test("an auto-post's claim from before the issue's newest comment does not hold it", async ($, on) => {
  const m = mem({ settings: ALL_ON, autoCount: { day: day(NOW), n: 1, issues: { 'MAREXEC-1': NOW - 120_000 } } })
  const { w } = await boot($, on, m)
  const t = await paneTurn($, w)
  await draft($, 1)
  await endTurn($, t)
  expect(posts(w, 'MAREXEC-1')).toHaveLength(1)
})

test('the one-per-issue rule still holds the next day, when the store claim has reset', async ($, on) => {
  const m = mem({ settings: ALL_ON })
  const { w, clock } = await boot($, on, m)
  let t = await paneTurn($, w)
  await draft($, 1)
  await endTurn($, t)
  expect(posts(w)).toHaveLength(1)
  put(m, 'autoCount', { day: '1970-01-01', n: 0, issues: {} })
  await clock.advance(1_000)
  t = await paneTurn($, w)
  await draft($, 1, { reply: 'Second result: fine too.' })
  await endTurn($, t)
  expect(posts(w)).toHaveLength(1)
  expect(await tagOf($)).toBe('Held: one auto-post until someone answers')
})

test("an auto-post's post and move run with a 60-second limit; a click's keep the usual one", async ($, on) => {
  const m = mem({ settings: ALL_ON })
  const { w } = await boot($, on, m)
  const t = await paneTurn($, w)
  await draft($, 1)
  await endTurn($, t)
  await $.tool.call({ tool: DRAFT, issue: 'MAREXEC-2', summary: 's', reply: 'Mine to post.' } as any)
  const ui = await mount($)
  await ui.press({ key: 'ok-MAREXEC-2' })
  await ui.unmount()
  expect(w.timeouts).toEqual([60_000, 300_000])
})

test('a busy auto-post puts the reply back as drafted, without the mark', async ($, on) => {
  const m = mem({ settings: ALL_ON })
  const { w, clock } = await boot($, on, m)
  await $.tool.call({ tool: DRAFT, issue: 'MAREXEC-2', summary: 's', reply: 'Mine to post.' } as any)
  let land!: () => void
  const held = new Promise<void>(r => { land = r })
  w.post = async () => { await held; return { exitCode: 0, stdout: JSON.stringify({ ok: true, commentId: 'c-new' }) } }
  const t = await paneTurn($, w)
  await draft($, 1)
  const ui = await mount($)
  const press = ui.press({ key: 'ok-MAREXEC-2' })
  for (let n = 0; n < 20 && !posts(w).length; n++) await clock.settle()
  await endTurn($, t)
  await ui.press({ key: 'row-MAREXEC-1' })
  const all = await texts(ui)
  expect(all).toContain('Held: busy')
  expect(all).toContain(CLEAN)
  expect(all.some(x => x.includes(MARK))).toBe(false)
  land()
  await press
  await ui.unmount()
})

for (const [sw, tag] of [['on', 'Posts itself at turn end'], ['trial', 'Trial: would post at turn end']] as const) {
  test(`a draft that may still post itself says so (${sw}): "${tag}"`, async ($, on) => {
    const { w } = await boot($, on, mem({ settings: { since: SINCE0, autopost: { test_result: sw } } }))
    await paneTurn($, w)
    await draft($, 1)
    const ui = await mount($)
    expect(await texts(ui)).toContain(tag)
    await ui.unmount()
  })
}

test('a bad side-session entry is logged and the rest still come in', async ($, on) => {
  const side = (n: number) => ({ id: `MAREXEC-${n}-${NOW}-abc`, issue: `MAREXEC-${n}`, at: NOW - 1_000, session: 'side-1',
    draft: { summary: 's', reply: `Side reply ${n}`, handBack: true, close: false, at: NOW - 1_000, from: 'side' } })
  let isThrown = false
  const m = mem({ inbox: [side(3), side(4)] })
  m.onState = e => { if (!isThrown && e.key === 'drafts' && JSON.stringify(e.value ?? '').includes('Side reply 3')) { isThrown = true; return { deny: 'the write broke' } } }
  const { w } = await boot($, on, m)
  expect(isThrown).toBe(true)
  expect(w.toasts).toContain('MAREXEC-4: draft from its side session is in Mine')
  expect(w.toasts).not.toContain('MAREXEC-3: draft from its side session is in Mine')
})

test('an inbox entry nobody collected for 2 days goes to History as Skipped with its draft, not into Mine', async ($, on) => {
  const old = { id: `MAREXEC-3-x-abc`, issue: 'MAREXEC-3', at: NOW - 3 * 24 * 3_600_000, session: 'side-1',
    draft: { summary: 's', reply: 'Old side reply', handBack: true, close: false, at: NOW - 3 * 24 * 3_600_000, from: 'side' } }
  const m = mem({ inbox: [old] })
  const { w } = await boot($, on, m)
  expect(w.toasts).toContain('MAREXEC-3: draft from its side session not used: it waited more than 2 days for a top session. It is in History.')
  const ui = await mount($, 'tab-history')
  await ui.press({ key: 'hist-all' })
  expect(await label(ui, 'back-MAREXEC-3')).toBe('Bring back')
  await ui.unmount()
})

test('a session that ends gives up its heartbeat', async ($, on) => {
  const m = mem()
  await boot($, on, m)
  expect(val(m, 'top')).toBeDefined()
  await $.session.end({ reason: 'other', sessionId: 's', resume: {} } as any)
  expect(val(m, 'top')).toBeNull()
})

test("the side pane counts its drafts still waiting for the top session", async ($, on) => {
  const m = mem({ top: { session: 'top-1', at: NOW } })
  const { clock } = await boot($, on, m, { watching: false })
  await $.tool.call({ tool: FOCUS, issue: 'MAREXEC-3', title: 'Change 3', who: 'you', why: 'needs your login' } as any)
  await draft($, 3)
  let ui = await mount($)
  expect((await texts(ui))[0]).toMatch(/ 1 waiting for the top session\.$/)
  await ui.unmount()
  put(m, 'inbox', [])
  put(m, 'top', { session: 'top-1', at: clock.now() + 30_000 })
  await clock.advance(30_000)
  ui = await mount($)
  expect((await texts(ui))[0]).not.toContain('waiting for the top session')
  await ui.unmount()
})

// --- The ranking (review fix L6) ---

const rankText = (w: World) => [...w.submits].reverse().find(x => /rank: \d+/.test(String(x.text)))!.text

test('a list with no rank number made in the ranking turn answers it: no "ended without a list"', async ($, on) => {
  const { w } = await boot($, on, mem())
  await $.turn.start({ text: rankText(w), turnId: 'r1' } as any)
  await $.tool.call({ tool: PLAN, items: [{ issue: 'MAREXEC-2', title: 'Change 2', who: 'claude', why: 'will fix' }] } as any)
  await endTurn($, 'r1')
  expect(w.toasts.some(x => x.includes('The ranking ended without a list'))).toBe(false)
  const ui = await mount($)
  expect((await texts(ui)).some(x => x.startsWith('Picking the next tasks'))).toBe(false)
  expect(await label(ui, 'do-MAREXEC-2')).toBe('Do it')
  await ui.unmount()
})

test('a stamped list clears the board a ranking was lost on, so the watch asks again when the board comes back to it', async ($, on) => {
  const { w, clock } = await boot($, on, mem())
  // Lost on the first board: its turn ends without a list.
  await $.turn.start({ text: rankText(w), turnId: 'r1' } as any)
  await endTurn($, 'r1')
  expect(w.toasts).toContain('The ranking ended without a list. Check now asks again.')
  // Check now asks again, and that list lands.
  let ui = await mount($)
  await ui.press({ key: 'check-now' })
  await ui.unmount()
  await $.tool.call({ tool: PLAN, rank: rankOf(w), items: [] } as any)
  // The board changes, is ranked, then comes back to the first board.
  w.issues = w.issues.map(i => (i.id === 'MAREXEC-1' ? { ...i, updatedAt: '2026-12-17T11:00:00Z' } : i))
  await clock.advance(10 * 60_000 + 5_000)
  await $.tool.call({ tool: PLAN, rank: rankOf(w), items: [] } as any)
  w.issues = w.issues.map(i => (i.id === 'MAREXEC-1' ? { ...i, updatedAt: '2026-12-17T10:00:00Z' } : i))
  const asks = w.submits.filter(x => /rank: \d+/.test(String(x.text))).length
  await clock.advance(10 * 60_000 + 5_000)
  expect(w.submits.filter(x => /rank: \d+/.test(String(x.text))).length).toBe(asks + 1)
})
