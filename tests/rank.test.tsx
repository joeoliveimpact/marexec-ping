import { expect, mock, test } from 'claude-code/testing'

// 0.4.1 step 3: "Picking the next tasks…" can't hang. A ranking whose prompt never ran (dropped,
// refused, its turn ended without a list, lost in a restart) puts the old list and mark back; a
// command's ranking is sent only once the command hook has returned; the pane says how long ago the
// list was asked for, and when it did not come back.
const PANE = {
  plugin: 'marexec-ping',
  component: 'Pane',
  requestId: 'marexec',
  props: { title: 'MAREXEC', isFocused: false, bodyColumns: 60, placement: 'dock', scroll: { offset: 0, bodyRows: 60 }, view: {} },
} as const

const PLAN = 'mcp__marexec-ping__marexec_plan'
const MINE = "Waiting on Joe's Team"
const RANK = "Use the marexec-ping:start-work skill to pick the next MAREXEC tasks. side: Joe's Team, team: Marco - Exec"
const PICKING = 'Picking the next tasks…'
const STALE = 'The list did not come back. Check now asks again.'
const LOADS = 'The list loads with the next check.'
const ENDED = 'The ranking ended without a list. Check now asks again.'
const ITEM = { issue: 'MAREXEC-2', title: 'Change 2', who: 'claude', why: 'will fix' }

// drop: the engine's answer to the next prompts ({ drop }); fail: the send rejects. status: what
// $.session.info() says the session is doing (undefined: it says nothing).
// late: the next prompt is answered with a drop only this long after it was sent (queued, then dropped).
// slowTab: saving the tab takes this long (a command hook whose last step is slow).
type World = { issues: any[]; submits: any[]; toasts: string[]; drop: string; fail: string; status?: string; late?: number; slowTab?: number }

async function boot($: any, on: any, watching = true) {
  const w: World = { issues: [1, 2, 3].map(n => ({ id: `MAREXEC-${n}`, title: `Change ${n}`, status: MINE, updatedAt: '2026-12-17T10:00:00Z' })),
    submits: [], toasts: [], drop: '', fail: '' }
  const clock = mock.clock(on, { now: 1_000_000 })
  on('command.register', () => ({ value: {} }))
  on('tool.register', () => ({ value: {} }))
  on('ui.open', () => ({ value: { isPlaced: true } }))
  on('ui.status', () => ({ value: undefined }))
  on('ui.toast', (_: any, e: any) => { w.toasts.push(String(e.text ?? e)); return { value: undefined } })
  on('ui.notify', () => ({ value: { isSent: true } }))
  on('store.get', (_: any, e: any) => ({ value: e.key === 'side' ? "Joe's Team" : undefined }))
  on('state.get', (_: any, e: any, next: any) => (e.key === 'watching' && watching ? { value: { value: true, version: 1 } } : next(e)))
  on('state.set', async (_: any, e: any, next: any) => {
    if (e.key === 'tab' && w.slowTab) await clock.sleep(w.slowTab)
    return next(e)
  })
  on('session.start', (_: any, e: any) => ({ cwd: e.cwd }))
  on('session.info', () => ({ value: { transcriptPath: '', ...(w.status ? { state: { status: w.status } } : {}) } }))
  on('tool.list', () => ({ value: [] }))
  on('prompt.submit', async (_: any, e: any) => {
    if (w.late) {
      const ms = w.late
      w.late = undefined
      await clock.sleep(ms)
      return { drop: 'dropped late' }
    }
    if (w.fail) throw new Error(w.fail)
    if (w.drop) return { drop: w.drop }
    w.submits.push(e)
    return { text: e.text }
  })
  on('env.get', () => ({ value: undefined }))
  on('fs.exists', () => ({ value: false }))
  on('fs.write', () => ({ value: undefined }))
  on('process.run', (_: any, e: any) => {
    const args: string[] = e.argv ?? e.command ?? e.args ?? e
    const ok = (out: string) => ({ value: { exitCode: 0, stdout: out, stderr: '', isStdoutTruncated: false } })
    if (args.includes('--version')) return ok('Python 3.12.0')
    return ok(JSON.stringify({ pings: [], issues: w.issues, answered: {}, ready: {} }))
  })
  on('tool.call', () => ({ result: {} }))
  on('turn.start', (_: any, e: any) => ({ turnId: e.turnId }))
  on('turn.complete', (_: any, e: any) => ({ text: e.answer }))
  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  await clock.settle()
  return { w, clock }
}

const asked = (w: World) => w.submits.map(x => String(x.text).split(', rank:')[0]).filter(t => t === RANK)
const rankOf = (w: World) => [...w.submits].reverse().map(x => String(x.text).match(/rank: (\d+)/)).find(Boolean)?.[1]
const bump = (w: World, at: string) => { w.issues = w.issues.map(i => (i.id === 'MAREXEC-3' ? { ...i, updatedAt: at } : i)) }
const texts = async (ui: any): Promise<string[]> => (await ui.findAll({ type: 'Text' })).map((t: any) => String(t.text).trim())
const mine = async ($: any) => {
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  await ui.press({ key: 'tab-mine' })
  return ui
}
const turn = async ($: any, turnId: string, text: string) => {
  await $.turn.start({ text, turnId } as any)
  return () => $.turn.complete({ answer: '', durationMs: 1, isAborted: false, turnId, reason: 'answer' } as any)
}

for (const [how, set, why] of [
  ['dropped', (w: World) => { w.drop = 'a Stop stands' }, 'dropped: a Stop stands'],
  // The kit skips a core hook that throws, so the send rejects with the kit's own reason.
  ['refused', (w: World) => { w.fail = 'the host refused it' }, 'no implementation for prompt.submit'],
] as const) {
  test(`a ranking prompt the engine ${how} puts the old list and mark back, and Check now asks again`, { options: { interval_minutes: 60 } }, async ($, on) => {
    const { w } = await boot($, on)
    await $.tool.call({ tool: PLAN, rank: rankOf(w), items: [ITEM] } as any)
    const ui = await mine($)
    bump(w, '2026-12-17T11:00:00Z')
    set(w)
    await ui.press({ key: 'check-now' })
    expect(await texts(ui)).not.toContain(PICKING)
    expect(await ui.find({ key: 'w-MAREXEC-2' })).toBeDefined()
    expect(w.toasts.some(t => t.startsWith("Couldn't ask for the list: ") && t.includes(why) && t.endsWith('. Check now asks again.'))).toBe(true)
    w.drop = w.fail = ''
    w.submits.length = 0
    await ui.press({ key: 'check-now' })
    expect(asked(w)).toEqual([RANK])
    expect(await texts(ui)).toContain(PICKING)
    await ui.unmount()
  })
}

test('the ranking\'s own turn ending without a list ends the mark at once; other turns leave it', { options: { interval_minutes: 60 } }, async ($, on) => {
  const { w } = await boot($, on)
  const text = String(w.submits[0].text)
  const ui = await mine($)
  // A turn that is not the ranking's (no rank number, or another one) leaves the mark.
  for (const [id, t] of [['chat', 'fix the README'], ['older', 'pick tasks, rank: 100000'],
    ['longer', text.replace(`rank: ${rankOf(w)}`, `rank: ${rankOf(w)}1`)]]) {
    const end = await turn($, id!, t!)
    await end()
  }
  expect(await texts(ui)).toContain(PICKING)
  expect(w.toasts).not.toContain(ENDED)
  const end = await turn($, 'rank-turn', text)
  await end()
  expect(await texts(ui)).not.toContain(PICKING)
  expect(await texts(ui)).toContain(LOADS)
  expect(w.toasts).toContain(ENDED)
  // Check now really asks again.
  w.submits.length = 0
  await ui.press({ key: 'check-now' })
  expect(asked(w)).toEqual([RANK])
  await ui.unmount()
})

test('the ranking\'s turn that sent its list ends with that list, no toast', { options: { interval_minutes: 60 } }, async ($, on) => {
  const { w } = await boot($, on)
  const end = await turn($, 'rank-turn', String(w.submits[0].text))
  await $.tool.call({ tool: PLAN, rank: rankOf(w), items: [ITEM] } as any)
  await end()
  const ui = await mine($)
  expect(await ui.find({ key: 'w-MAREXEC-2' })).toBeDefined()
  expect(await texts(ui)).not.toContain(PICKING)
  expect(w.toasts).not.toContain(ENDED)
  await ui.unmount()
})

test('an older ranking\'s turn ending, or its late drop, leaves the newer ranking\'s mark alone', { timeoutMs: 15_000 }, async ($, on) => {
  const { w, clock } = await boot($, on)
  // The first ranking's turn runs long; the watch asks again at 10 minutes.
  const end = await turn($, 'rank-1', String(w.submits[0].text))
  await clock.advance(10 * 60_000)
  expect(asked(w)).toHaveLength(2)
  await end()
  let ui = await mine($)
  expect(await texts(ui)).toContain(PICKING)
  await ui.unmount()
  expect(w.toasts).not.toContain(ENDED)
  // A ranking prompt held 15 minutes and then dropped, after the watch asked a newer one at 10.
  await clock.advance(10 * 60_000)
  w.late = 15 * 60_000
  ui = await mine($)
  await ui.press({ key: 'check-now' })
  await ui.unmount()
  await clock.advance(10 * 60_000)
  expect(asked(w)).toHaveLength(3)
  await clock.advance(5 * 60_000)
  ui = await mine($)
  expect(await texts(ui)).toContain(PICKING)
  await ui.unmount()
  expect(w.toasts.some(t => t.startsWith("Couldn't ask for the list"))).toBe(false)
})

test('a restart with a stale mark (the session idle) asks again on the first check', { options: { interval_minutes: 60 } }, async ($, on) => {
  const { w, clock } = await boot($, on)
  expect(asked(w)).toHaveLength(1)
  await clock.advance(60_000)
  w.status = 'idle'
  const ui = await mine($)
  expect(await texts(ui)).toContain(PICKING)
  await ui.unmount()
  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true } as any)
  await clock.settle()
  expect(asked(w)).toHaveLength(2)
  expect(rankOf(w)).toBe('1060000')
})

test('a restart two minutes after a lost ranking on an unchanged board still asks again at once', { options: { interval_minutes: 60 } }, async ($, on) => {
  const { w, clock } = await boot($, on)
  // An empty list: Check now asks again on the same board.
  await $.tool.call({ tool: PLAN, rank: rankOf(w), items: [] } as any)
  const ui = await mine($)
  await ui.press({ key: 'check-now' })
  expect(asked(w)).toHaveLength(2)
  await ui.unmount()
  // Two minutes later the app restarts: that ranking is gone with the old process.
  await clock.advance(2 * 60_000)
  w.status = 'idle'
  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true } as any)
  await clock.settle()
  expect(asked(w)).toHaveLength(3)
})

test('a lost ranking asked again keeps the list it first replaced', { timeoutMs: 15_000 }, async ($, on) => {
  const { w, clock } = await boot($, on)
  await $.tool.call({ tool: PLAN, rank: rankOf(w), items: [ITEM] } as any)
  let ui = await mine($)
  bump(w, '2026-12-17T11:00:00Z')
  await ui.press({ key: 'check-now' })
  await ui.unmount()
  // No answer: the watch asks again at 10 minutes, and that turn ends without a list.
  await clock.advance(10 * 60_000)
  expect(asked(w)).toHaveLength(3)
  const end = await turn($, 'rank-again', String(w.submits.at(-1).text))
  await end()
  ui = await mine($)
  expect(await ui.find({ key: 'w-MAREXEC-2' })).toBeDefined()
  expect(await texts(ui)).not.toContain(PICKING)
  expect(await texts(ui)).not.toContain(LOADS)
  await ui.unmount()
})

for (const status of ['busy', 'waiting', undefined]) {
  test(`a reload while the session is ${status ?? 'not saying what it does'} keeps the mark and does not ask twice`, { options: { interval_minutes: 60 } }, async ($, on) => {
    const { w, clock } = await boot($, on)
    await clock.advance(60_000)
    w.status = status
    await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true } as any)
    await clock.settle()
    expect(asked(w)).toHaveLength(1)
    const ui = await mine($)
    expect(await texts(ui)).toContain(PICKING)
    await ui.unmount()
  })
}

test('the pane says how long ago the list was asked for, and when it did not come back', { timeoutMs: 15_000 }, async ($, on) => {
  const { w, clock } = await boot($, on)
  let ui = await mine($)
  expect(await texts(ui)).toEqual(expect.arrayContaining([PICKING, '(asked just now)']))
  await ui.unmount()
  await clock.advance(3 * 60_000)
  ui = await mine($)
  expect(await texts(ui)).toContain('(asked 3 min ago)')
  await ui.unmount()
  // The watch asks again once at 10 minutes; past 10 more the line says the list did not come back.
  await clock.advance(17 * 60_000)
  expect(asked(w)).toHaveLength(2)
  ui = await mine($)
  expect(await texts(ui)).toContain(STALE)
  expect(await texts(ui)).not.toContain(PICKING)
  w.submits.length = 0
  await ui.press({ key: 'check-now' })
  expect(asked(w)).toEqual([RANK])
  expect(await texts(ui)).toContain(PICKING)
  expect(await texts(ui)).not.toContain(STALE)
  await ui.unmount()
})

test('/marexec asks for a lost ranking once its hook has returned (a prompt sent inside it is refused)', { options: { interval_minutes: 60 } }, async ($, on) => {
  const { w, clock } = await boot($, on)
  await clock.advance(11 * 60_000)
  w.submits.length = 0
  const r = await $.command.run({ command: 'marexec', args: '' } as any)
  expect(String((r as any)?.text ?? '')).toBe('MAREXEC pane opened.')
  await clock.advance(1_000)
  expect(asked(w)).toEqual([RANK])
  expect(w.toasts.some(t => t.startsWith("Couldn't ask for the list"))).toBe(false)
})

test('/marexec-watch turned on sends its first ranking once its hook has returned, even a slow hook', async ($, on) => {
  const { w, clock } = await boot($, on, false)
  expect(asked(w)).toEqual([])
  // The hook's last step (opening Mine) takes half a second, so a check started inside it finishes first.
  w.slowTab = 500
  const run = $.command.run({ command: 'marexec-watch', args: '' } as any)
  await clock.advance(500)
  expect(String(((await run) as any)?.text ?? '')).toContain('MAREXEC watch is on')
  await clock.advance(1_000)
  expect(asked(w)).toEqual([RANK])
  expect(w.toasts.some(t => t.startsWith("Couldn't ask for the list"))).toBe(false)
})

// 0.4.1 step 3 fix: a ranking that keeps failing is asked again once, not at every watch check.
const lostToasts = (w: World) => w.toasts.filter(t => t.startsWith("Couldn't ask for the list")).length

test('a ranking whose turn ended without a list is not asked again at every check; Check now still asks', { timeoutMs: 15_000 }, async ($, on) => {
  const { w, clock } = await boot($, on)
  const end = await turn($, 'rank-1', String(w.submits[0].text))
  await end()
  expect(w.toasts).toContain(ENDED)
  await clock.advance(30 * 60_000)
  expect(asked(w)).toHaveLength(1)
  const ui = await mine($)
  await ui.press({ key: 'check-now' })
  expect(asked(w)).toHaveLength(2)
  await ui.unmount()
})

test('a ranking that keeps being dropped is not asked again at every check; a board change and Check now still ask', { timeoutMs: 15_000 }, async ($, on) => {
  const { w, clock } = await boot($, on)
  await $.tool.call({ tool: PLAN, rank: rankOf(w), items: [ITEM] } as any)
  bump(w, '2026-12-17T11:00:00Z')
  w.drop = 'a Stop stands'
  await clock.advance(10 * 60_000)
  expect(lostToasts(w)).toBe(1)
  await clock.advance(30 * 60_000)
  expect(lostToasts(w)).toBe(1)
  // The board changes: the watch asks again (dropped again), and only once.
  bump(w, '2026-12-17T12:00:00Z')
  await clock.advance(10 * 60_000)
  expect(lostToasts(w)).toBe(2)
  await clock.advance(30 * 60_000)
  expect(lostToasts(w)).toBe(2)
  const ui = await mine($)
  await ui.press({ key: 'check-now' })
  expect(lostToasts(w)).toBe(3)
  w.drop = ''
  w.submits.length = 0
  await ui.press({ key: 'check-now' })
  expect(asked(w)).toEqual([RANK])
  await ui.unmount()
})

test('a restart\'s own ranking that is dropped is not asked again at every check', { timeoutMs: 15_000 }, async ($, on) => {
  const { w, clock } = await boot($, on)
  await clock.advance(60_000)
  w.status = 'idle'
  w.drop = 'a Stop stands'
  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true } as any)
  await clock.settle()
  expect(lostToasts(w)).toBe(1)
  await clock.advance(30 * 60_000)
  expect(lostToasts(w)).toBe(1)
})

test('a restart asks again even on the board an earlier ranking was lost on', { options: { interval_minutes: 60 } }, async ($, on) => {
  const { w, clock } = await boot($, on)
  const end = await turn($, 'rank-1', String(w.submits[0].text))
  await end()
  const ui = await mine($)
  await ui.press({ key: 'check-now' })
  await ui.unmount()
  expect(asked(w)).toHaveLength(2)
  // That ranking never answers, and the app restarts two minutes later.
  await clock.advance(2 * 60_000)
  w.status = 'idle'
  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true } as any)
  await clock.settle()
  expect(asked(w)).toHaveLength(3)
})

test('a Check now ranking on a board a ranking was lost on is still asked again once by the watch', { timeoutMs: 15_000 }, async ($, on) => {
  const { w, clock } = await boot($, on)
  const end = await turn($, 'rank-1', String(w.submits[0].text))
  await end()
  const ui = await mine($)
  await ui.press({ key: 'check-now' })
  await ui.unmount()
  expect(asked(w)).toHaveLength(2)
  // That ranking never answers: asked again once at 10 minutes, then not at every check.
  await clock.advance(10 * 60_000)
  expect(asked(w)).toHaveLength(3)
  await clock.advance(20 * 60_000)
  expect(asked(w)).toHaveLength(3)
})
