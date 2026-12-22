import { expect, mock, test } from 'claude-code/testing'

// 0.4.1 steps 1 and 2: a side session's drafts go to the top session (the one watching the board)
// through the store: a heartbeat names it, an inbox carries the drafts, and only that session
// claims them (a versioned write) before they reach Mine. With no fresh heartbeat the draft stays
// in the side session's pane with Post. A side session's pane is one line.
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
const LINE = 'Working on MAREXEC-3. Results go to the top session.'
const ALONE = 'No session is watching the board right now: results stay here.'

const live = (n: number) => `${n.toString(16)}f3c9a1b7e4d2c8a0b5e6f1d3c7a9b2e4f6d8c0a1b3e5f7d9c2a4b6e8f0d1c3a5`.slice(0, 64)
const before = (n: number) => `[Joe's agent] Before-change for MAREXEC-${n}.\n- /root/xe/x.mjs sha256 ${live(n).slice(0, 16)}\nUndo: restore the .bak.`
const ready = (n: number) => ({ issue: `MAREXEC-${n}`, title: `Change ${n}`, who: 'claude', why: 'will build, check and apply',
  ship: true, approvedCommentId: `c${n}`, what: `change ${n}`, risky: false })
// An inbox entry as a side session's marexec_draft writes it.
const entry = (n: number, at: number, extra: Record<string, unknown> = {}) => ({ id: `MAREXEC-${n}-${at}-abc123`, issue: `MAREXEC-${n}`,
  draft: { summary: 'From the side session', reply: `Side reply ${n}`, handBack: true, close: false, at, from: 'side' },
  at, isFinal: false, session: 'side-1', ...extra })

// A versioned store in memory (as history.test): a conditional write lands only while the key stands
// at that version. onSet runs before each write; fail(key) makes that key's writes reject.
// versioned: the engine passed a versioned read down (Claude Code 2.1.347 on; 2.1.332 does not).
// bare: answer as an engine before 2.1.347 does (no version, ifVersion ignored). delay: hold a read.
type Mem = { kv: Record<string, { value: any; version: number }>; onSet?: (e: any, kv: Mem['kv']) => void; fail?: (key: string) => boolean
  versioned?: boolean; bare?: boolean; delay?: (e: any) => Promise<void> | undefined }
const mem = (entries: Record<string, unknown> = {}): Mem =>
  ({ kv: Object.fromEntries(Object.entries({ side: "Joe's Team", ...entries }).map(([k, v]) => [k, { value: v, version: 1 }])) })
const val = (m: Mem, key: string) => m.kv[key]?.value
const put = (m: Mem, key: string, value: unknown) => { m.kv[key] = { value, version: (m.kv[key]?.version ?? 0) + 1 } }

type Run = { exitCode: number; stdout: string; stderr?: string }
type World = { submits: any[]; runs: string[][]; toasts: string[]; log: string[]; post: () => Run | Promise<Run> }

async function boot($: any, on: any, m: Mem, opts: { watching?: boolean; focus?: string } = {}) {
  const w: World = { submits: [], runs: [], toasts: [], log: [],
    post: () => ({ exitCode: 0, stdout: JSON.stringify({ ok: true, commentId: 'c-new' }) }) }
  const issues = [1, 2, 3, 4, 5].map(n => ({ id: `MAREXEC-${n}`, title: `Change ${n}`, status: MINE, updatedAt: '2026-12-17T10:00:00Z' }))
  const clock = mock.clock(on, { now: NOW })
  on('store.get', async (_: any, e: any) => {
    if (e.isVersioned) m.versioned = true
    await m.delay?.(e)
    const c = m.kv[e.key]
    return e.isVersioned && !m.bare ? { value: c?.value, version: c?.version ?? 0 } : { value: c?.value }
  })
  on('store.set', (_: any, e: any) => {
    if (m.fail?.(e.key)) return { deny: 'the store is locked' }
    m.onSet?.(e, m.kv)
    const cur = m.kv[e.key]?.version ?? 0
    const ifVersion = m.bare ? undefined : e.ifVersion
    if (ifVersion !== undefined && ifVersion !== cur) return { value: { isSet: false, version: cur } }
    m.kv[e.key] = { value: JSON.parse(JSON.stringify(e.value)), version: cur + 1 }
    return { value: ifVersion !== undefined ? { isSet: true, version: cur + 1 } : undefined }
  })
  on('command.register', () => ({ value: {} }))
  on('tool.register', () => ({ value: {} }))
  on('ui.open', () => ({ value: { isPlaced: true } }))
  on('ui.status', () => ({ value: undefined }))
  on('ui.toast', (_: any, e: any) => { w.toasts.push(String(e.text ?? e)); return { value: undefined } })
  on('ui.notify', () => ({ value: { isSent: true } }))
  // focus: a side session's atom as a reload finds it.
  on('state.get', (_: any, e: any, next: any) => (e.key === 'watching' && opts.watching ? { value: { value: true, version: 1 } }
    : e.key === 'focus' && opts.focus ? { value: { value: opts.focus, version: 1 } } : next(e)))
  on('session.start', (_: any, e: any) => ({ cwd: e.cwd }))
  on('tool.list', () => ({ value: [] }))
  on('prompt.submit', (_: any, e: any) => { w.submits.push(e); return { text: e.text } })
  on('env.get', (_: any, e: any) => ({ value: e.name === 'MAREXEC_PING_HOME' ? '/marexec-home' : undefined }))
  on('fs.exists', () => ({ value: false }))
  on('fs.write', (_: any, e: any) => { w.log.push(String(e.text).trim()); return { value: undefined } })
  on('process.run', (_: any, e: any) => {
    const args: string[] = e.argv ?? e.command ?? e.args ?? e
    w.runs.push(args)
    const at = (flag: string) => args[args.indexOf(flag) + 1]!
    const ok = (out: string) => ({ value: { exitCode: 0, stdout: out, stderr: '', isStdoutTruncated: false } })
    if (args.includes('--version')) return ok('Python 3.12.0')
    if (args.includes('--comment')) return ok(JSON.stringify({ id: at('--comment-id'), body: before(Number(at('--comment').split('-')[1])), title: '', answered: true }))
    if (args.includes('--post')) return Promise.resolve(w.post()).then(r => ({ value: { stderr: '', isStdoutTruncated: false, ...r } }))
    if (args.includes('--move')) return ok(JSON.stringify({ ok: true, status: at('--status'), statusType: 'started' }))
    return ok(JSON.stringify({ pings: [], issues, answered: {}, ready: {} }))
  })
  on('tool.call', () => ({ result: {} }))
  on('turn.complete', (_: any, e: any) => ({ text: e.answer }))
  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  await clock.settle()
  return { w, clock }
}

const mount = async ($: any) => {
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  if (await ui.find({ key: 'tab-mine' })) await ui.press({ key: 'tab-mine' })
  return ui
}
const texts = async (ui: any): Promise<string[]> => (await ui.findAll({ type: 'Text' })).map((t: any) => String(t.text).trim()).filter(Boolean)
const label = async (ui: any, key: string) => (await ui.find({ key }))?.props.label
const result = (r: any) => String(r?.result ?? r?.text ?? '')
const rankOf = (w: World) => [...w.submits].reverse().map(x => String(x.text).match(/rank: (\d+)/)).find(Boolean)?.[1]
const endTurn = ($: any, extra: any = {}) => $.turn.complete({ answer: '', durationMs: 1, isAborted: false, turnId: 't', reason: 'answer', ...extra } as any)
const focusOn = ($: any) => $.tool.call({ tool: FOCUS, issue: 'MAREXEC-3', title: 'Change 3', who: 'you', why: 'needs your login' } as any)
const IN_MINE = (n: number) => `MAREXEC-${n}: draft from its side session is in Mine`
const NOT_USED = (n: number, why: string) => `MAREXEC-${n}: draft from its side session not used: ${why}. It is in History.`

// One clean Ship of MAREXEC-n from the Build tab: press, GO, after-post drafted, done, turn end.
async function ship($: any, w: World, n: number) {
  await $.tool.call({ tool: PLAN, rank: rankOf(w), items: [ready(n)] } as any)
  const ui = await mount($)
  await ui.press({ key: 'tab-build' })
  await ui.press({ key: `ship-MAREXEC-${n}` })
  await ui.unmount()
  expect(result(await $.tool.call({ tool: CHECK, issue: `MAREXEC-${n}`, files: [{ path: '/root/xe/x.mjs', sha256: live(n) }] } as any))).toMatch(/^GO/)
  await $.tool.call({ tool: DRAFT, issue: `MAREXEC-${n}`, summary: 'Shipped', reply: `Done: change ${n}. Undo: restore the .bak.` } as any)
  await $.tool.call({ tool: STATUS, issue: `MAREXEC-${n}`, state: 'done', note: 'Undo: restore x.mjs.bak' } as any)
  await endTurn($)
}

test('the watching session writes the heartbeat, claims a side draft, and it lands in Mine with Post', async ($, on) => {
  const m = mem({ inbox: [entry(3, NOW - 1_000)] })
  const { w } = await boot($, on, m, { watching: true })
  expect(val(m, 'top')).toMatchObject({ at: NOW })
  expect(typeof val(m, 'top').session).toBe('string')
  expect(val(m, 'inbox')).toEqual([])
  expect(w.toasts).toContain(IN_MINE(3))
  const ui = await mount($)
  expect(await label(ui, 'ok-MAREXEC-3')).toBe('Post')
  await ui.press({ key: 'row-MAREXEC-3' })
  expect(await texts(ui)).toContain('Side reply 3')
  expect(await ui.find({ type: 'Text', text: 'Another session collects side-session drafts' })).toBeUndefined()
  await ui.unmount()
})

test('posting a collected draft confirms the comment id before it moves; an unconfirmed one stays red', async ($, on) => {
  const m = mem({ inbox: [entry(3, NOW - 1_000), entry(4, NOW - 1_000)] })
  const { w } = await boot($, on, m, { watching: true })
  let ui = await mount($)
  await ui.press({ key: 'ok-MAREXEC-3' })
  const post = w.runs.findIndex(a => a.includes('--post') && a.includes('MAREXEC-3'))
  const move = w.runs.findIndex(a => a.includes('--move') && a.includes('MAREXEC-3'))
  expect(post).toBeGreaterThan(-1)
  expect(move).toBeGreaterThan(post)
  expect(w.runs[move]![w.runs[move]!.indexOf('--status') + 1]).toBe("Waiting on Marco's Team")
  expect(await ui.find({ key: 'ok-MAREXEC-3' })).toBeUndefined()
  // No comment id on the re-read: no move, and the card stays with its red line.
  w.post = () => ({ exitCode: 0, stdout: JSON.stringify({ ok: true }) })
  await ui.press({ key: 'ok-MAREXEC-4' })
  expect(w.runs.some(a => a.includes('--move') && a.includes('MAREXEC-4'))).toBe(false)
  await ui.press({ key: 'row-MAREXEC-4' })
  expect((await texts(ui)).some(t => t.startsWith('Not posted: Linear gave back no comment id'))).toBe(true)
  await ui.unmount()
})

for (const [name, top] of [['no heartbeat', undefined], ['a heartbeat 4 minutes old', { session: 'top-1', at: NOW - 4 * 60_000 }]] as const) {
  test(`with ${name}, a side draft stays in the side pane with Post, and nothing goes to the inbox`, async ($, on) => {
    const m = mem(top ? { top } : {})
    await boot($, on, m)
    await focusOn($)
    const r = await $.tool.call({ tool: DRAFT, issue: 'MAREXEC-3', summary: 's', reply: 'Fixed and tested.' } as any)
    expect(result(r)).toContain("stays in this session's MAREXEC pane, because no session is watching the board right now")
    expect(val(m, 'inbox')).toBeUndefined()
    const ui = await mount($)
    const all = await texts(ui)
    expect(all.slice(0, 2)).toEqual([LINE, ALONE])
    expect(await label(ui, 'ok-MAREXEC-3')).toBe('Post')
    await ui.unmount()
  })
}

test('a side draft whose store write fails stays in the side pane with Post, and errors.log says why', async ($, on) => {
  const m = mem({ top: { session: 'top-1', at: NOW } })
  const { w } = await boot($, on, m)
  await focusOn($)
  m.fail = key => key === 'inbox'
  const r = await $.tool.call({ tool: DRAFT, issue: 'MAREXEC-3', summary: 's', reply: 'Fixed and tested.' } as any)
  expect(result(r)).toContain("stays in this session's MAREXEC pane, because it could not be sent to the top session")
  expect(w.log.some(l => l.includes('side-session draft for MAREXEC-3 not sent to the top session'))).toBe(true)
  const ui = await mount($)
  // The heartbeat is fresh, so there is no no-watcher line, but the card kept here shows with Post.
  const all = await texts(ui)
  expect(all[0]).toBe(LINE)
  expect(all).not.toContain(ALONE)
  expect(await label(ui, 'ok-MAREXEC-3')).toBe('Post')
  await ui.unmount()
})

test('a main session without the watch keeps its own draft, and a Ship there still makes a Shipped row', async ($, on) => {
  // Another session holds a fresh heartbeat: routing goes by "side session", never by the watch.
  const m = mem({ top: { session: 'top-1', at: NOW } })
  const { w } = await boot($, on, m)
  let ui = await mount($)
  await ui.press({ key: 'check-now' })
  await ui.unmount()
  const r = await $.tool.call({ tool: DRAFT, issue: 'MAREXEC-2', summary: 's', reply: 'Fixed.' } as any)
  expect(result(r)).toContain('is in the MAREXEC pane')
  expect(val(m, 'inbox')).toBeUndefined()
  await ship($, w, 1)
  expect(val(m, 'inbox')).toBeUndefined()
  ui = await mount($)
  expect(await label(ui, 'ok-MAREXEC-2')).toBe('Post')
  expect(await label(ui, 'ok-MAREXEC-1')).toBe('Post')
  await ui.press({ key: 'tab-history' })
  await ui.press({ key: 'hist-shipped' })
  expect(await label(ui, 'hist-shipped')).toBe('Shipped 1')
  await ui.unmount()
})

test('the claim is a versioned write: an entry another session claimed first never lands, one appended meanwhile waits a tick', async ($, on) => {
  const m = mem()
  const { w, clock } = await boot($, on, m, { watching: true })
  // The versioned branch really runs (Claude Code 2.1.347 on): the heartbeat landed through it.
  expect(m.versioned).toBe(true)
  expect(m.kv.top?.version).toBeGreaterThan(0)
  // Another collector empties the inbox between this session's read and its write.
  put(m, 'inbox', [entry(1, NOW)])
  let raced = false
  m.onSet = (e, kv) => { if (e.key === 'inbox' && !raced) { raced = true; kv.inbox = { value: [], version: kv.inbox!.version + 1 } } }
  await clock.advance(5_000)
  expect(w.toasts).not.toContain(IN_MINE(1))
  let ui = await mount($)
  expect(await ui.find({ key: 'ok-MAREXEC-1' })).toBeUndefined()
  await ui.unmount()
  // A side session appends between the read and the write: only the entries read are claimed.
  put(m, 'inbox', [entry(2, NOW)])
  raced = false
  m.onSet = (e, kv) => { if (e.key === 'inbox' && !raced) { raced = true; kv.inbox = { value: [...kv.inbox!.value, entry(5, NOW)], version: kv.inbox!.version + 1 } } }
  await clock.advance(5_000)
  expect(w.toasts.filter(t => t === IN_MINE(2))).toHaveLength(1)
  expect(w.toasts).not.toContain(IN_MINE(5))
  expect(val(m, 'inbox').map((x: any) => x.issue)).toEqual(['MAREXEC-5'])
  await clock.advance(5_000)
  expect(w.toasts.filter(t => t === IN_MINE(5))).toHaveLength(1)
  expect(val(m, 'inbox')).toEqual([])
  ui = await mount($)
  expect(await label(ui, 'ok-MAREXEC-2')).toBe('Post')
  expect(await label(ui, 'ok-MAREXEC-5')).toBe('Post')
  await ui.unmount()
})

test('a second watching session leaves the heartbeat and the inbox alone and says so, until that heartbeat goes stale', async ($, on) => {
  const other = { session: 'other-top', at: NOW - 30_000 }
  const m = mem({ top: other, inbox: [entry(1, NOW)] })
  const { w, clock } = await boot($, on, m, { watching: true })
  expect(val(m, 'top')).toEqual(other)
  expect(val(m, 'inbox')).toHaveLength(1)
  let ui = await mount($)
  expect(await ui.find({ type: 'Text', text: 'Another session collects side-session drafts' })).toBeDefined()
  await ui.unmount()
  await clock.advance(2 * 60_000)
  expect(val(m, 'top')).toEqual(other)
  expect(val(m, 'inbox')).toHaveLength(1)
  // That session stopped beating: past 3 minutes this one takes the heartbeat and collects.
  await clock.advance(60_000 + 5_000)
  expect(val(m, 'top').session).not.toBe('other-top')
  expect(val(m, 'inbox')).toEqual([])
  expect(w.toasts).toContain(IN_MINE(1))
  ui = await mount($)
  expect(await ui.find({ type: 'Text', text: 'Another session collects side-session drafts' })).toBeUndefined()
  await ui.unmount()
})

test("a collected draft replaces an older card in Mine, never a newer one, a red one, or a Ship's after-post", async ($, on) => {
  const m = mem()
  const { w, clock } = await boot($, on, m, { watching: true })
  // MAREXEC-1: a card drafted here now. A side draft from before it is not used; a later one replaces it.
  await $.tool.call({ tool: DRAFT, issue: 'MAREXEC-1', summary: 's', reply: 'Mine first' } as any)
  put(m, 'inbox', [entry(1, NOW - 1_000)])
  await clock.advance(5_000)
  expect(w.toasts).toContain(NOT_USED(1, 'the card in Mine is newer'))
  put(m, 'inbox', [entry(1, clock.now())])
  await clock.advance(5_000)
  expect(w.toasts).toContain(IN_MINE(1))
  let ui = await mount($)
  await ui.press({ key: 'row-MAREXEC-1' })
  expect(await texts(ui)).toContain('Side reply 1')
  expect(await texts(ui)).not.toContain('Mine first')
  // MAREXEC-2: a card whose Post failed keeps its red line and its text.
  w.post = () => ({ exitCode: 1, stdout: '', stderr: 'error: Linear is down' })
  await $.tool.call({ tool: DRAFT, issue: 'MAREXEC-2', summary: 's', reply: 'Red one' } as any)
  await ui.press({ key: 'ok-MAREXEC-2' })
  await ui.unmount()
  put(m, 'inbox', [entry(2, clock.now())])
  await clock.advance(5_000)
  expect(w.toasts).toContain(NOT_USED(2, 'the card in Mine has a Not posted line'))
  ui = await mount($)
  await ui.press({ key: 'row-MAREXEC-2' })
  expect(await texts(ui)).toContain('Red one')
  expect((await texts(ui)).some(t => t.startsWith('Not posted: Linear is down'))).toBe(true)
  await ui.unmount()
  // MAREXEC-4: a Ship's after-post stays as it is, after the Ship turn ended too.
  w.post = () => ({ exitCode: 0, stdout: JSON.stringify({ ok: true, commentId: 'c-new' }) })
  await ship($, w, 4)
  put(m, 'inbox', [entry(4, clock.now())])
  await clock.advance(5_000)
  expect(w.toasts).toContain(NOT_USED(4, "the card in Mine is a Ship's after-post"))
  ui = await mount($)
  await ui.press({ key: 'row-MAREXEC-4' })
  expect(await texts(ui)).toContain('Done: change 4. Undo: restore the .bak.')
  await ui.unmount()
  expect(w.log.filter(l => l.includes('not used:'))).toHaveLength(3)
})

test('the side pane keeps its line current: once the heartbeat goes stale, the no-watcher line and the cards show', async ($, on) => {
  const m = mem({ top: { session: 'top-1', at: NOW } })
  const { clock } = await boot($, on, m)
  await focusOn($)
  let ui = await mount($)
  expect(await texts(ui)).toEqual([LINE])
  expect(await ui.findAll({ type: 'Button' })).toHaveLength(0)
  await ui.unmount()
  // Only the 30 s ticker reads the heartbeat again: no tool call or press in between.
  await clock.advance(3 * 60_000 + 30_000)
  ui = await mount($)
  expect((await texts(ui)).slice(0, 2)).toEqual([LINE, ALONE])
  expect(await label(ui, 'did-MAREXEC-3')).toBe('Done it')
  await ui.unmount()
})

// --- Checker fixes (0.4.1) ---

// A Ship of MAREXEC-n up to its GO: press on the Build tab, then the gate.
async function shipToGo($: any, w: World, n: number) {
  await $.tool.call({ tool: PLAN, rank: rankOf(w), items: [ready(n)] } as any)
  const ui = await mount($)
  await ui.press({ key: 'tab-build' })
  await ui.press({ key: `ship-MAREXEC-${n}` })
  await ui.unmount()
  expect(result(await $.tool.call({ tool: CHECK, issue: `MAREXEC-${n}`, files: [{ path: '/root/xe/x.mjs', sha256: live(n) }] } as any))).toMatch(/^GO/)
}

test('while a Post runs nothing is claimed, so a side draft for that issue is never deleted by it; it lands after', async ($, on) => {
  const m = mem()
  const { w, clock } = await boot($, on, m, { watching: true })
  await $.tool.call({ tool: DRAFT, issue: 'MAREXEC-3', summary: 's', reply: 'Mine first' } as any)
  let land!: () => void
  const held = new Promise<void>(r => { land = r })
  w.post = async () => { await held; return { exitCode: 0, stdout: JSON.stringify({ ok: true, commentId: 'c-new' }) } }
  const ui = await mount($)
  const press = ui.press({ key: 'ok-MAREXEC-3' })
  for (let n = 0; n < 20 && !w.runs.some(a => a.includes('--post')); n++) await clock.settle()
  expect(w.runs.some(a => a.includes('--post'))).toBe(true)
  put(m, 'inbox', [entry(3, clock.now() + 1)])
  await clock.advance(5_000)
  // Still posting: the entry waits in the inbox.
  expect(val(m, 'inbox')).toHaveLength(1)
  land()
  await press
  await ui.unmount()
  await clock.advance(5_000)
  expect(val(m, 'inbox')).toEqual([])
  expect(w.toasts).toContain(IN_MINE(3))
  const ui2 = await mount($)
  expect(await label(ui2, 'ok-MAREXEC-3')).toBe('Post')
  await ui2.press({ key: 'row-MAREXEC-3' })
  expect(await texts(ui2)).toContain('Side reply 3')
  await ui2.unmount()
})

test('on an engine without versioned store writes, a side draft stays here and says the engine is too old', async ($, on) => {
  const m = mem({ top: { session: 'top-1', at: NOW } })
  m.bare = true
  await boot($, on, m)
  await focusOn($)
  const r = await $.tool.call({ tool: DRAFT, issue: 'MAREXEC-3', summary: 's', reply: 'Fixed and tested.' } as any)
  // 2.1.347 refuses a hook's answer to a versioned read that has no version (see history.test), so
  // the "too old" answer is reachable only on an engine before it; either way the card stays here.
  expect(result(r)).toMatch(/stays in this session's MAREXEC pane, because (this Claude Code is too old to send it to the top session safely|it could not be sent to the top session)/)
  expect(val(m, 'inbox')).toBeUndefined()
  const ui = await mount($)
  expect(await label(ui, 'ok-MAREXEC-3')).toBe('Post')
  await ui.unmount()
})

test('on an engine without versioned store writes, a watching session writes no heartbeat and claims nothing', async ($, on) => {
  const m = mem({ inbox: [entry(3, NOW)] })
  m.bare = true
  const { w, clock } = await boot($, on, m, { watching: true })
  await clock.advance(65_000)
  expect(val(m, 'top')).toBeUndefined()
  expect(val(m, 'inbox')).toHaveLength(1)
  expect(w.toasts).not.toContain(IN_MINE(3))
})

test('a side draft not used goes to History as Skipped with its draft, and Bring back puts it on the card', async ($, on) => {
  const m = mem()
  const { w, clock } = await boot($, on, m, { watching: true })
  await $.tool.call({ tool: DRAFT, issue: 'MAREXEC-1', summary: 's', reply: 'Mine first' } as any)
  put(m, 'inbox', [entry(1, NOW - 1_000)])
  await clock.advance(5_000)
  expect(w.toasts).toContain(NOT_USED(1, 'the card in Mine is newer'))
  expect(w.log.some(l => l.includes('side-session draft for MAREXEC-1 not used: the card in Mine is newer'))).toBe(true)
  const ui = await mount($)
  await ui.press({ key: 'tab-history' })
  await ui.press({ key: 'hist-all' })
  const all = await texts(ui)
  expect(all).toContain('side-session draft not used: the card in Mine is newer')
  expect(all).toContain('Skipped')
  await ui.press({ key: 'back-MAREXEC-1' })
  await ui.press({ key: 'row-MAREXEC-1' })
  expect(await texts(ui)).toContain('Side reply 1')
  await ui.unmount()
})

test('session start in a side session restarts its 30 s ticker, so its line is current after a reload', async ($, on) => {
  const m = mem({ top: { session: 'top-1', at: NOW } })
  const { clock } = await boot($, on, m, { focus: 'MAREXEC-3' })
  let ui = await mount($)
  expect(await texts(ui)).toEqual([LINE])
  await ui.unmount()
  await clock.advance(3 * 60_000 + 30_000)
  ui = await mount($)
  expect(await texts(ui)).toEqual([LINE, ALONE])
  await ui.unmount()
})

for (const [name, top, kept] of [['this session holds', undefined, false], ['another session holds', { session: 'other-top', at: NOW }, true]] as const) {
  test(`turning the watch off clears the heartbeat only when ${name === 'this session holds' ? 'it names this session' : 'another session holds it: left alone'}`, async ($, on) => {
    const m = mem(top ? { top } : {})
    await boot($, on, m, { watching: true })
    expect(val(m, 'top')).toBeDefined()
    const r = await $.command.run({ command: 'marexec-watch', args: '' } as any)
    expect(String((r as any)?.text ?? '')).toContain('MAREXEC watch is off')
    if (kept) expect(val(m, 'top')).toEqual(top)
    else expect(val(m, 'top')).toBeNull()
  })
}

test('two ticks never collect at once: while one is claiming, the next skips', async ($, on) => {
  const m = mem()
  const { w, clock } = await boot($, on, m, { watching: true })
  put(m, 'inbox', [entry(1, NOW)])
  let reads = 0
  let isHeld = false
  m.delay = e => {
    if (e.key !== 'inbox' || e.isVersioned) return undefined
    reads++
    if (isHeld) return undefined
    isHeld = true
    return clock.sleep(7_000)
  }
  await clock.advance(5_000)
  await clock.advance(5_000)
  // The first tick's read is still held at the second tick: the second never reads.
  expect(reads).toBe(1)
  await clock.advance(5_000)
  expect(w.toasts.filter(t => t === IN_MINE(1))).toHaveLength(1)
  expect(val(m, 'inbox')).toEqual([])
})

test("while a Ship runs, a side draft never replaces its after-post, and a collected draft never counts as one", async ($, on) => {
  const m = mem()
  const { w, clock } = await boot($, on, m, { watching: true })
  // MAREXEC-4: its after-post is on the card and the Ship has not reported done yet.
  await shipToGo($, w, 4)
  await $.tool.call({ tool: DRAFT, issue: 'MAREXEC-4', summary: 'Shipped', reply: 'Done: change 4.' } as any)
  put(m, 'inbox', [entry(4, clock.now() + 1)])
  await clock.advance(5_000)
  expect(w.toasts).toContain(NOT_USED(4, "the card in Mine is a Ship's after-post"))
  await $.tool.call({ tool: STATUS, issue: 'MAREXEC-4', state: 'done', note: 'Undo: restore x.mjs.bak' } as any)
  await endTurn($)
  // MAREXEC-5: GO, then a side draft lands, but the Ship drafted no after-post of its own: it stops.
  await shipToGo($, w, 5)
  put(m, 'inbox', [entry(5, clock.now() + 1)])
  await clock.advance(5_000)
  expect(w.toasts).toContain(IN_MINE(5))
  await $.tool.call({ tool: STATUS, issue: 'MAREXEC-5', state: 'done', note: 'Undo: restore x.mjs.bak' } as any)
  expect(w.toasts).toContain('Ship MAREXEC-5 stopped: no after-post was drafted')
  await endTurn($)
  const ui = await mount($)
  await ui.press({ key: 'tab-history' })
  await ui.press({ key: 'hist-shipped' })
  expect(await label(ui, 'hist-shipped')).toBe('Shipped 1')
  await ui.unmount()
})
