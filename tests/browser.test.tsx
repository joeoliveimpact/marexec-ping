import { expect, mock, test } from 'claude-code/testing'

// 0.4.0 step 6: "Hand to a browser session" on an open Needs you or Claude is on it row starts a
// side session the way Work on it together does, with the browser brief. The kit can't run the
// desktop app's start_session, so these tests answer it; a real start and a real stop at a login are live-only.
const PANE = {
  plugin: 'marexec-ping',
  component: 'Pane',
  requestId: 'marexec',
  props: { title: 'MAREXEC', isFocused: false, bodyColumns: 60, placement: 'dock', scroll: { offset: 0, bodyRows: 60 }, view: {} },
} as const

const PLAN = 'mcp__marexec-ping__marexec_plan'
const DRAFT = 'mcp__marexec-ping__marexec_draft'
const FOCUS = 'mcp__marexec-ping__marexec_focus'
const START = 'mcp__ccd_session__start_session'
const MINE = "Waiting on Joe's Team"
const CONSENT = 'The user pressed "Hand to a browser session" on MAREXEC-3 in the MAREXEC pane'
const TOAST = 'MAREXEC-3: side session starts in the browser pane. It stops for any login, key or payment.'
const CARD = { does: 'Reworks the pane.', why: 'Fewer clicks.', risk: 'Undo: delete the comment.', deciding: 'Marco first?' }
const issue = (n: number, title: string, status = MINE) => ({ id: `MAREXEC-${n}`, title, status, updatedAt: `2026-12-16T10:${String(n).padStart(2, '0')}:00Z` })
const ITEM = { issue: 'MAREXEC-3', title: 'Fix the quote form', who: 'you', why: 'needs your login' }

// check: what the next check finds besides the board (used once).
type World = { issues: any[]; submits: any[]; runs: string[][]; toasts: string[]; starts: any[]; isMoveDown: boolean; check: Record<string, any> }

async function boot($: any, on: any, opts: { tools?: string[]; start?: any } = {}) {
  const w: World = { issues: [issue(3, 'Fix the quote form'), issue(4, 'Other'), issue(14, 'Before-change drafted'),
    issue(16, 'Shipped'), issue(17, 'Brand rules'), issue(18, 'Old issue'), issue(10, 'Pick the rule')],
    submits: [], runs: [], toasts: [], starts: [], isMoveDown: false, check: {} }
  const clock = mock.clock(on, { now: 1_000_000 })
  on('command.register', () => ({ value: {} }))
  on('tool.register', () => ({ value: {} }))
  on('ui.open', () => ({ value: { isPlaced: true } }))
  on('ui.status', () => ({ value: undefined }))
  on('ui.toast', (_: any, e: any) => { w.toasts.push(String(e.text ?? e)); return { value: undefined } })
  on('ui.notify', () => ({ value: { isSent: true } }))
  on('store.get', (_: any, e: any) => ({ value: e.key === 'side' ? "Joe's Team" : undefined }))
  on('state.get', (_: any, e: any, next: any) => (e.key === 'watching' ? { value: { value: true, version: 1 } } : next(e)))
  on('session.start', (_: any, e: any) => ({ cwd: e.cwd }))
  on('tool.list', () => ({ value: (opts.tools ?? [START]).map(name => ({ name })) }))
  on('prompt.submit', (_: any, e: any) => { w.submits.push(e); return { text: e.text } })
  on('process.run', (_: any, e: any) => {
    const args: string[] = e.argv ?? e.command ?? e.args ?? e
    w.runs.push(args)
    const at = (flag: string) => args[args.indexOf(flag) + 1]!
    const ok = (out: string) => ({ value: { exitCode: 0, stdout: out, stderr: '', isStdoutTruncated: false } })
    if (args.includes('--version')) return ok('Python 3.12.0')
    if (args.includes('--post')) return ok(JSON.stringify({ ok: true, commentId: 'c-new' }))
    if (args.includes('--move')) {
      if (w.isMoveDown) return { value: { exitCode: 1, stdout: '', stderr: 'error: Linear is down', isStdoutTruncated: false } }
      const id = at('--move')
      const status = at('--status')
      w.issues = w.issues.map(i => (i.id === id ? { ...i, status } : i))
      return ok(JSON.stringify({ ok: true, status, statusType: 'started' }))
    }
    const extra = w.check
    w.check = {}
    return ok(JSON.stringify({ pings: [], issues: w.issues, answered: {}, ready: {}, ...extra }))
  })
  on('tool.call', (_: any, e: any) => {
    if (e.tool !== START) return { result: {} }
    w.starts.push(e)
    return opts.start ?? { result: {}, text: 'Started session marexec-3-browser (local_web123).' }
  })
  on('turn.complete', (_: any, e: any) => ({ text: e.answer }))
  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  await clock.settle()
  return w
}

const rankOf = (w: World) => [...w.submits].reverse().map(x => String(x.text).match(/rank: (\d+)/)).find(Boolean)?.[1]
const plan = ($: any, w: World, items: any[]) => $.tool.call({ tool: PLAN, rank: rankOf(w), items } as any)
const mount = async ($: any) => $.ui.mount({ ...PANE, surface: 'desktop' })
const texts = async (ui: any): Promise<string[]> => (await ui.findAll({ type: 'Text' })).map((t: any) => t.text as string)
const label = async (ui: any, key: string) => (await ui.find({ key }))?.props.label

const HEADS: [RegExp, string][] = [[/^Needs you: decisions, keys, money$/, 'needs'], [/^Claude is on it$/, 'claude'],
  [/^Ready to close$/, 'close'], [/^Marco's turn$/, 'turn'], [/more waiting on you$/, 'more']]
async function groups(ui: any) {
  const out: Record<string, string[]> = {}
  let at = ''
  for (const s of await texts(ui)) {
    const h = HEADS.find(([re]) => re.test(s))
    if (h) { at = h[1]; out[at] ??= [] } else if (at && /^MAREXEC-\d+$/.test(s)) out[at]!.push(s)
  }
  return out
}

// The rules every browser brief carries, word for word.
function expectBrowserRules(text: string) {
  expect(text).toContain("Work in the app's own browser pane, with its built-in browser tools.")
  expect(text).toContain('Stop and ask me for any password, key, payment or CAPTCHA, and never type one yourself.')
  expect(text).toContain(`Post nothing to Linear: put what you found on the issue's card with ${DRAFT}.`)
  expect(text).toContain('In a browser side session')
}

test('the press starts a side session with the browser brief and moves the row to Claude is on it as Side · browser', async ($, on) => {
  const w = await boot($, on)
  await plan($, w, [ITEM])
  const ui = await mount($)
  expect((await groups(ui)).needs).toContain('MAREXEC-3')
  await ui.press({ key: 'row-MAREXEC-3' })
  expect(await label(ui, 'web-MAREXEC-3')).toBe('Hand to a browser session')
  await ui.press({ key: 'web-MAREXEC-3' })
  expect(w.starts).toHaveLength(1)
  const s = w.starts[0]
  expect(s.initiation).toBe('user_asked')
  expect(s.context).toBe('fresh')
  expect(s.consent).toBe(CONSENT)
  expect(s.title).toBe('MAREXEC-3: Fix the quote form')
  expect(s.name).toBe('marexec-3-browser')
  expect(s.background.length).toBeGreaterThanOrEqual(80)
  expect(s.background).toContain('Hand to a browser session')
  // The same brief as Work on it together (marexec_focus first, the item word for word), plus the browser rules.
  expect(s.prompt).toContain(FOCUS)
  expect(s.prompt).toContain('"issue":"MAREXEC-3"')
  expect(s.prompt).toContain('"why":"needs your login"')
  expectBrowserRules(s.prompt)
  expect(w.submits.filter(x => !/rank: \d+/.test(x.text))).toHaveLength(0)
  expect(w.toasts).toContain(TOAST)
  // The row folds and moves, tagged with the browser session.
  expect(await texts(ui)).not.toContain('What it is')
  const g = await groups(ui)
  expect(g.claude).toEqual(['MAREXEC-3'])
  expect(g.needs).toEqual([])
  const all = await texts(ui)
  expect(all).toContain('Side · browser')
  expect(all).toContain('0 subs, 1 side, 0 queued for box, 0 need you')
  // The status note shows under the title; the session id is kept as the worker's.
  expect(all).toContain('In a browser side session')
  // No second session from the same row.
  await ui.press({ key: 'row-MAREXEC-3' })
  expect(await ui.find({ key: 'web-MAREXEC-3' })).toBeUndefined()
  await ui.unmount()
})

test('a refused start asks this session in chat, with the same brief and consent', async ($, on) => {
  const w = await boot($, on, { start: { result: {}, isError: true, text: "This session can't start sessions that way." } })
  await plan($, w, [ITEM])
  w.submits.length = 0
  const ui = await mount($)
  await ui.press({ key: 'row-MAREXEC-3' })
  await ui.press({ key: 'web-MAREXEC-3' })
  expect(w.starts).toHaveLength(1)
  expect(w.submits).toHaveLength(1)
  const sub = w.submits[0]
  expect(sub.text.startsWith('Open a side session for MAREXEC-3')).toBe(true)
  expect(sub.text).toContain('When asked to open a side session')
  expect(sub.text).toContain(w.starts[0].prompt)
  expectBrowserRules(sub.text)
  // The chat ask carries the same consent, but the engine never shows a prompt's consent to a hook,
  // so only the start's consent can be read here.
  expect(w.starts[0].consent).toBe(CONSENT)
  // Nothing started: no browser tag and no History row; the note says what happens.
  const all = await texts(ui)
  expect(all).not.toContain('Side · browser')
  expect(all).toContain('Asking this session to open it…')
  expect(w.toasts).not.toContain(TOAST)
  await ui.press({ key: 'tab-history' })
  expect(await texts(ui)).not.toContain('Side')
  await ui.unmount()
})

test('without a session tool it works in this chat, with the same browser rules', async ($, on) => {
  const w = await boot($, on, { tools: [] })
  await plan($, w, [ITEM])
  w.submits.length = 0
  const ui = await mount($)
  await ui.press({ key: 'row-MAREXEC-3' })
  await ui.press({ key: 'web-MAREXEC-3' })
  expect(w.starts).toHaveLength(0)
  expect(w.submits).toHaveLength(1)
  const text: string = w.submits[0].text
  expect(text.startsWith("Let's work on MAREXEC-3 (Fix the quote form) in this chat, in the browser pane")).toBe(true)
  expect(text).toContain('What needs me: needs your login')
  expectBrowserRules(text)
  expect(text).not.toContain(FOCUS)
  await ui.unmount()
})

test('a draft-only row (no plan item) still hands over: it moves to Claude is on it and keeps its draft', async ($, on) => {
  const w = await boot($, on)
  await $.tool.call({ tool: DRAFT, issue: 'MAREXEC-14', summary: 'Marco asked for the before-change', reply: 'Before-change: one line.' } as any)
  const ui = await mount($)
  expect((await groups(ui)).needs).toEqual(['MAREXEC-14'])
  expect(await texts(ui)).toContain('Hold: your OK inside')
  await ui.press({ key: 'row-MAREXEC-14' })
  await ui.press({ key: 'web-MAREXEC-14' })
  expect(w.starts).toHaveLength(1)
  expect(w.starts[0].title).toBe('MAREXEC-14: Before-change drafted')
  expect(w.starts[0].prompt).toContain('"issue":"MAREXEC-14"')
  expect(w.starts[0].prompt).toContain('What needs me: Marco asked for the before-change')
  expect(w.toasts).toContain('MAREXEC-14: side session starts in the browser pane. It stops for any login, key or payment.')
  expect((await groups(ui)).claude).toEqual(['MAREXEC-14'])
  const all = await texts(ui)
  expect(all).toContain('Side · browser')
  expect(all).not.toContain('Hold: your OK inside')
  // The draft is still there to post.
  expect(await label(ui, 'ok-MAREXEC-14')).toBe('Post')
  await ui.unmount()
})

test('History gets a Side row for the browser hand-off and for Work on it together', async ($, on) => {
  const w = await boot($, on, { start: { result: {}, text: 'Started.' } })
  await plan($, w, [ITEM, { issue: 'MAREXEC-4', title: 'Other', who: 'you', why: 'needs a click' }])
  const ui = await mount($)
  await ui.press({ key: 'row-MAREXEC-3' })
  await ui.press({ key: 'web-MAREXEC-3' })
  await ui.press({ key: 'tog-MAREXEC-4' })
  expect(w.starts).toHaveLength(2)
  await ui.press({ key: 'tab-history' })
  const all = (await texts(ui)).map(s => s.trim())
  expect(all).toContain('handed to a side session that drives the browser pane')
  expect(all).toContain('opened in its own side session')
  expect(all.filter(s => s === 'Side')).toHaveLength(2)
  await ui.unmount()
})

test('the button shows only on plain Needs you and Claude is on it rows', async ($, on) => {
  const w = await boot($, on)
  await plan($, w, [{ issue: 'MAREXEC-10', title: 'Pick the rule', who: 'you', why: 'decide', card: CARD },
    { issue: 'MAREXEC-4', title: 'Other', who: 'claude', why: 'will check' }])
  await $.tool.call({ tool: DRAFT, issue: 'MAREXEC-16', summary: 'Shipped', reply: 'Closing.', close: true } as any)
  await $.tool.call({ tool: DRAFT, issue: 'MAREXEC-17', summary: 'v3', reply: 'OK on v3.' } as any)
  const ui = await mount($)
  await ui.press({ key: 'ok-MAREXEC-17' })
  expect((await groups(ui)).turn).toEqual(['MAREXEC-17'])
  const has = async (id: string) => { await ui.press({ key: `row-${id}` }); return (await ui.find({ key: `web-${id}` })) !== undefined }
  expect(await has('MAREXEC-4')).toBe(true)
  expect(await has('MAREXEC-10')).toBe(false)
  expect(await has('MAREXEC-16')).toBe(false)
  expect(await has('MAREXEC-17')).toBe(false)
  await ui.press({ key: 'more' })
  expect(await has('MAREXEC-18')).toBe(false)
  await ui.unmount()
})

test('a hand-back move that succeeds from History writes a Handed row', async ($, on) => {
  const w = await boot($, on)
  await $.tool.call({ tool: DRAFT, issue: 'MAREXEC-17', summary: 'v3', reply: 'OK on v3.' } as any)
  w.isMoveDown = true
  const ui = await mount($)
  await ui.press({ key: 'ok-MAREXEC-17' })
  await ui.press({ key: 'tab-history' })
  expect(await texts(ui)).not.toContain('Handed')
  w.isMoveDown = false
  await ui.press({ key: 'dmove-MAREXEC-17' })
  const all = (await texts(ui)).map(s => s.trim())
  expect(all).toContain('Handed')
  expect(all).toContain("moved to Marco's turn")
  expect(await ui.find({ key: 'dmove-MAREXEC-17' })).toBeUndefined()
  await ui.unmount()
})

// 0.4.0 fix pass: a closed issue a comment brought back has no plan item; the minimal one the press
// makes must survive the next check and a re-rank, or the row offers a second session.
test('a closed issue back in Mine keeps its browser session across a check and a re-rank; no second session', async ($, on) => {
  const w = await boot($, on)
  w.check = { pings: [{ id: 'MAREXEC-9', closed: true, who: 'Marco', title: 'Nine', text: 'MAREXEC-9 new comment from Marco: Nine' }] }
  const ui = await mount($)
  await ui.press({ key: 'check-now' })
  expect((await groups(ui)).needs).toContain('MAREXEC-9')
  await ui.press({ key: 'row-MAREXEC-9' })
  await ui.press({ key: 'web-MAREXEC-9' })
  expect(w.starts).toHaveLength(1)
  expect((await groups(ui)).claude).toEqual(['MAREXEC-9'])
  // The next check (MAREXEC-9 still closed, not on the board), then a ranking that leaves it out.
  await ui.press({ key: 'check-now' })
  await plan($, w, [{ issue: 'MAREXEC-4', title: 'Other', who: 'claude', why: 'will check' }])
  for (const step of ['after the check and the re-rank', 'after one more check']) {
    expect((await groups(ui)).claude, step).toContain('MAREXEC-9')
    expect(await texts(ui), step).toContain('Side · browser')
    expect(await ui.find({ key: 'ask-MAREXEC-9' }), step).toBeUndefined()
    await ui.press({ key: 'row-MAREXEC-9' })
    expect(await ui.find({ key: 'web-MAREXEC-9' }), step).toBeUndefined()
    await ui.press({ key: 'row-MAREXEC-9' })
    await ui.press({ key: 'check-now' })
  }
  expect(w.starts).toHaveLength(1)
  await ui.unmount()
})
