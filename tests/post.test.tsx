import { expect, mock, test } from 'claude-code/testing'

// 0.4.0 step 1: a Post moves the card only once the checker confirms the new comment's id on a
// fresh read; a press the pane ignores leaves a trace; Check now keeps a list the board still matches.
const PANE = {
  plugin: 'marexec-ping',
  component: 'Pane',
  requestId: 'marexec',
  props: { title: 'MAREXEC', isFocused: false, bodyColumns: 60, placement: 'dock', scroll: { offset: 0, bodyRows: 60 }, view: {} },
} as const

const PLAN = 'mcp__marexec-ping__marexec_plan'
const DRAFT = 'mcp__marexec-ping__marexec_draft'
const MINE = "Waiting on Joe's Team"
const KEPT = 'Board unchanged since the last ranking; list kept.'
const RANK = "Use the marexec-ping:start-work skill to pick the next MAREXEC tasks. side: Joe's Team, team: Marco - Exec"

type Run = { exitCode: number; stdout: string; stderr?: string }
type World = { issues: any[]; submits: any[]; runs: string[][]; toasts: string[]; log: string[]; post: () => Run | Promise<Run> }

async function boot($: any, on: any) {
  const w: World = {
    issues: [1, 2, 3].map(n => ({ id: `MAREXEC-${n}`, title: `Change ${n}`, status: MINE, updatedAt: '2026-12-11T10:00:00Z' })),
    submits: [], runs: [], toasts: [], log: [],
    post: () => ({ exitCode: 0, stdout: JSON.stringify({ ok: true, commentId: 'c-new' }) }),
  }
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
  on('tool.list', () => ({ value: [] }))
  on('prompt.submit', (_: any, e: any) => { w.submits.push(e); return { text: e.text } })
  // errors.log, kept in memory: one entry per line the mod appends.
  on('env.get', (_: any, e: any) => ({ value: e.name === 'MAREXEC_PING_HOME' ? '/marexec-home' : undefined }))
  on('fs.exists', () => ({ value: false }))
  on('fs.write', (_: any, e: any) => { w.log.push(String(e.text).trim()); return { value: undefined } })
  on('process.run', async (_: any, e: any) => {
    const args: string[] = e.argv ?? e.command ?? e.args ?? e
    w.runs.push(args)
    const ok = (out: string) => ({ value: { exitCode: 0, stdout: out, stderr: '', isStdoutTruncated: false } })
    if (args.includes('--version')) return ok('Python 3.12.0')
    if (args.includes('--post')) { const r = await w.post(); return { value: { stderr: '', isStdoutTruncated: false, ...r } } }
    if (args.includes('--move')) return ok(JSON.stringify({ ok: true, status: args[args.indexOf('--status') + 1], statusType: 'started' }))
    return ok(JSON.stringify({ pings: [], issues: w.issues, answered: {}, ready: {} }))
  })
  on('tool.call', () => ({ result: {} }))
  on('turn.complete', (_: any, e: any) => ({ text: e.answer }))
  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  await clock.settle()
  return { w, clock }
}

const rankOf = (w: World) => [...w.submits].reverse().map(x => String(x.text).match(/rank: (\d+)/)).find(Boolean)?.[1]
const asked = (w: World) => w.submits.map(x => String(x.text).split(', rank:')[0]).filter(x => x === RANK)
const posts = (w: World) => w.runs.filter(a => a.includes('--post')).length
const moves = (w: World) => w.runs.filter(a => a.includes('--move'))
const bump = (w: World, id: string, at: string) => { w.issues = w.issues.map(i => (i.id === id ? { ...i, updatedAt: at } : i)) }

// A draft for MAREXEC-1, its card open in Mine with Post showing.
async function openDraft($: any) {
  await $.tool.call({ tool: DRAFT, issue: 'MAREXEC-1', summary: 'Marco asked for the fix', reply: 'Fixed and tested. Undo: restore the .bak.' } as any)
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  await ui.press({ key: 'tab-mine' })
  await ui.press({ key: 'row-MAREXEC-1' })
  expect(await ui.find({ key: 'ok-MAREXEC-1' })).toBeDefined()
  return ui
}

for (const [name, answer, why] of [
  ['no comment id in its answer', { exitCode: 0, stdout: '{"ok": true}' }, 'Linear gave back no comment id'],
  ['the re-read did not find it', { exitCode: 1, stdout: '', stderr: 'error: RuntimeError: posted but not found on re-read (MAREXEC-1)' },
    'RuntimeError: posted but not found on re-read (MAREXEC-1)'],
] as const) {
  test(`an unconfirmed post (${name}) stays in red and the issue is not moved`, async ($, on) => {
    const { w } = await boot($, on)
    w.post = () => answer
    const ui = await openDraft($)
    await ui.press({ key: 'ok-MAREXEC-1' })
    expect(posts(w)).toBe(1)
    expect(moves(w)).toEqual([])
    // The card stays, with Post, and says why in red.
    expect(await ui.find({ key: 'ok-MAREXEC-1' })).toBeDefined()
    const red = await ui.find({ type: 'Text', text: new RegExp(`^Not posted: ${why.replace(/[()]/g, '\\$&')}`) })
    expect(red?.props.color).toBe('error')
    expect(w.toasts).toContain('Posting on MAREXEC-1 failed. Check Linear before trying again.')
    expect(w.log.some(l => l.endsWith(`post not confirmed on MAREXEC-1: ${why}`))).toBe(true)
    await ui.unmount()
    // Nothing reached the Done tab either (0.4.0: History).
    const done = await $.ui.mount({ ...PANE, surface: 'desktop' })
    await done.press({ key: 'tab-history' })
    expect(await done.find({ type: 'Text', text: /^Posted/ })).toBeUndefined()
    await done.unmount()
  })
}

test('a confirmed post moves the card and hands the issue over', async ($, on) => {
  const { w } = await boot($, on)
  const ui = await openDraft($)
  await ui.press({ key: 'ok-MAREXEC-1' })
  expect(moves(w).map(a => a[a.indexOf('--status') + 1])).toEqual(["Waiting on Marco's Team"])
  expect(await ui.find({ key: 'ok-MAREXEC-1' })).toBeUndefined()
  expect(w.toasts).toContain('Posted on MAREXEC-1 and handed to Marco')
  await ui.press({ key: 'tab-history' })
  expect(await ui.find({ type: 'Text', text: /^Posted/ })).toBeDefined()
  await ui.unmount()
})

test('a second press when the text is already on the issue counts as confirmed', async ($, on) => {
  const { w } = await boot($, on)
  // The first press landed on Linear but the re-read missed it; the second finds the same text there.
  w.post = () => ({ exitCode: 1, stdout: '', stderr: 'error: RuntimeError: posted but not found on re-read (MAREXEC-1)' })
  const ui = await openDraft($)
  await ui.press({ key: 'ok-MAREXEC-1' })
  expect(moves(w)).toEqual([])
  w.post = () => ({ exitCode: 0, stdout: JSON.stringify({ ok: true, duplicate: true, commentId: 'c-first' }) })
  await ui.press({ key: 'ok-MAREXEC-1' })
  expect(posts(w)).toBe(2)
  expect(moves(w)).toHaveLength(1)
  expect(await ui.find({ key: 'ok-MAREXEC-1' })).toBeUndefined()
  expect(w.toasts).toContain('Posted on MAREXEC-1 and handed to Marco')
  await ui.unmount()
})

test('a press the pane ignores (still busy) leaves an errors.log line and a toast', async ($, on) => {
  const { w } = await boot($, on)
  let land!: () => void
  const held = new Promise<void>(r => { land = r })
  w.post = async () => { await held; return { exitCode: 0, stdout: JSON.stringify({ ok: true, commentId: 'c-new' }) } }
  const ui = await openDraft($)
  const first = ui.press({ key: 'ok-MAREXEC-1' })
  // Let the first press reach the checker before pressing again.
  for (let n = 0; n < 50 && !posts(w); n++) await new Promise(r => setTimeout(r, 1))
  expect(posts(w)).toBe(1)
  await ui.press({ key: 'ok-MAREXEC-1' })
  expect(posts(w)).toBe(1)
  expect(w.log.some(l => l.endsWith('post ignored on MAREXEC-1: MAREXEC is still busy (Posting on MAREXEC-1…)'))).toBe(true)
  expect(w.toasts).toContain('Post on MAREXEC-1 ignored: MAREXEC is still busy (Posting on MAREXEC-1…)')
  land()
  await first
  expect(moves(w)).toHaveLength(1)
  await ui.unmount()
})

test('Check now twice on an unchanged board asks for one ranking and says the list is kept', { timeoutMs: 15_000 }, async ($, on) => {
  const { w, clock } = await boot($, on)
  const item = { issue: 'MAREXEC-2', title: 'Change 2', who: 'claude', why: 'will fix' }
  await $.tool.call({ tool: PLAN, rank: rankOf(w), items: [item] } as any)
  w.submits.length = 0
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  // 0.4.0: the Work tab's items are on Mine.
  await ui.press({ key: 'tab-mine' })
  // The board changed since that ranking: the first press ranks, the second keeps the new list.
  bump(w, 'MAREXEC-3', '2026-12-11T11:00:00Z')
  await ui.press({ key: 'check-now' })
  expect(asked(w)).toEqual([RANK])
  await $.tool.call({ tool: PLAN, rank: rankOf(w), items: [item] } as any)
  await ui.press({ key: 'check-now' })
  expect(asked(w)).toEqual([RANK])
  expect(w.toasts).toContain(KEPT)
  expect(await ui.find({ key: 'w-MAREXEC-2' })).toBeDefined()
  expect(await ui.find({ type: 'Text', text: 'Picking the next tasks…' })).toBeUndefined()
  // An empty list still ranks, board unchanged or not.
  await $.tool.call({ tool: PLAN, rank: rankOf(w), items: [] } as any)
  w.toasts.length = 0
  await ui.press({ key: 'check-now' })
  expect(asked(w)).toHaveLength(2)
  expect(w.toasts).not.toContain(KEPT)
  await ui.unmount()
  // A lost ranking (no answer past 10 minutes, already asked again once by the watch) still ranks.
  await clock.advance(10 * 60_000)
  await clock.advance(20 * 60_000)
  const before = asked(w).length
  const again = await $.ui.mount({ ...PANE, surface: 'desktop' })
  await again.press({ key: 'check-now' })
  expect(asked(w)).toHaveLength(before + 1)
  await again.unmount()
})
