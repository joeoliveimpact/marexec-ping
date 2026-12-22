import { expect, mock, test } from 'claude-code/testing'

// What MAREXEC has that arrex-ping does not: the Linear browser sign-in, an empty connector (Linear's own
// server), Marco's side, and the rule that only a Build changes the live server.
const PANE = {
  plugin: 'marexec-ping',
  component: 'Pane',
  requestId: 'marexec',
  props: { title: 'MAREXEC', isFocused: false, bodyColumns: 60, placement: 'dock', scroll: { offset: 0, bodyRows: 60 }, view: {} },
} as const

const PLAN = 'mcp__marexec-ping__marexec_plan'
const DRAFT = 'mcp__marexec-ping__marexec_draft'
const MINE = "Waiting on Joe's Team"

type Run = { exitCode: number; stdout: string; stderr?: string }
type World = { issues: any[]; submits: any[]; runs: string[][]; toasts: string[]; log: string[]; status: string[]; saved: Record<string, any>; check?: Run; login: Run; post: () => Run | Promise<Run> }

async function boot($: any, on: any, saved: Record<string, any> = {}) {
  const w: World = {
    issues: [1, 2, 3].map(n => ({ id: `MAREXEC-${n}`, title: `Change ${n}`, status: MINE, updatedAt: '2026-12-11T10:00:00Z' })),
    submits: [], runs: [], toasts: [], log: [], status: [], saved: { side: "Joe's Team", ...saved },
    login: { exitCode: 0, stdout: 'Opening Linear in your browser.\nSigned in to Linear as Marco.' },
    post: () => ({ exitCode: 0, stdout: JSON.stringify({ ok: true, commentId: 'c-new' }) }),
  }
  const clock = mock.clock(on, { now: 1_000_000 })
  on('command.register', () => ({ value: {} }))
  on('tool.register', () => ({ value: {} }))
  on('ui.open', () => ({ value: { isPlaced: true } }))
  on('ui.status', (_: any, e: any) => { w.status.push(String(e.text ?? e.value ?? '')); return { value: undefined } })
  on('ui.toast', (_: any, e: any) => { w.toasts.push(String(e.text ?? e)); return { value: undefined } })
  on('ui.notify', () => ({ value: { isSent: true } }))
  on('store.get', (_: any, e: any) => ({ value: w.saved[e.key] }))
  on('store.set', (_: any, e: any) => { w.saved[e.key] = e.value; return { value: undefined } })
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
    if (args.includes('--login')) return { value: { stderr: '', isStdoutTruncated: false, ...w.login } }
    if (args.includes('--post')) { const r = await w.post(); return { value: { stderr: '', isStdoutTruncated: false, ...r } } }
    if (args.includes('--move')) return ok(JSON.stringify({ ok: true, status: args[args.indexOf('--status') + 1], statusType: 'started' }))
    if (w.check) return { value: { stderr: '', isStdoutTruncated: false, ...w.check } }
    return ok(JSON.stringify({ pings: [], issues: w.issues, answered: {}, ready: {} }))
  })
  on('tool.call', () => ({ result: {} }))
  on('turn.complete', (_: any, e: any) => ({ text: e.answer }))
  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  await clock.settle()
  return { w, clock }
}

const after = (args: string[], flag: string) => args[args.indexOf(flag) + 1]
const checksOf = (w: World) => w.runs.filter(a => a.includes('--waiting') && !a.includes('--login'))
const say = async (r: any) => String((await r)?.text ?? '')

test("out of the box the checker reads Linear's own server, with no connector", async ($, on) => {
  const { w } = await boot($, on)
  const a = checksOf(w)[0]!
  expect(after(a, '--server')).toBe('https://mcp.linear.app/mcp')
  expect(after(a, '--connector')).toBe('')
  expect(after(a, '--team')).toBe('Marco - Exec')
  expect(after(a, '--agent-tag')).toBe("[Joe's agent]")
})

test("on Marco's side the checker watches Marco's Waiting status and tags Marco's agent", async ($, on) => {
  const { w } = await boot($, on, { side: "Marco's Team" })
  const a = checksOf(w)[0]!
  expect(after(a, '--waiting')).toBe("Waiting on Marco's Team")
  expect(after(a, '--agent-tag')).toBe("[Marco's agent]")
})

test('a missing sign-in says which command to run', async ($, on) => {
  const { w, clock } = await boot($, on)
  w.check = { exitCode: 2, stdout: '', stderr: 'Linear sign-in needed' }
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  await ui.press({ key: 'check-now' })
  await clock.settle()
  expect(w.status.at(-1)).toBe('MAREXEC: Linear sign-in needed, run /marexec-login')
  await ui.unmount()
})

test('a Post without a sign-in stays in red and says to sign in', async ($, on) => {
  const { w } = await boot($, on)
  w.post = () => ({ exitCode: 2, stdout: '', stderr: 'Linear sign-in needed: run /marexec-login (or marexec_ping.py --login), then try again.' })
  await $.tool.call({ tool: DRAFT, issue: 'MAREXEC-1', summary: 's', reply: 'Done.' } as any)
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  await ui.press({ key: 'tab-mine' })
  await ui.press({ key: 'row-MAREXEC-1' })
  await ui.press({ key: 'ok-MAREXEC-1' })
  expect(await ui.find({ type: 'Text', text: /^Not posted: Linear sign-in needed: run \/marexec-login/ })).toBeDefined()
  expect(w.runs.some(a => a.includes('--move'))).toBe(false)
  await ui.unmount()
})

test('/marexec-login signs in and says who; a failed one says so', async ($, on) => {
  const { w, clock } = await boot($, on)
  expect(await say($.command.run({ command: 'marexec-login', args: '' } as any))).toBe('Signed in to Linear as Marco.')
  w.login = { exitCode: 1, stdout: '', stderr: 'Sign-in failed: URLError' }
  expect(await say($.command.run({ command: 'marexec-login', args: '' } as any))).toBe('MAREXEC sign-in did not finish. Sign-in failed: URLError')
  await clock.settle()
})

test('/marexec-connector sets a name, and none goes back to plain names', async ($, on) => {
  const { w, clock } = await boot($, on)
  expect(await say($.command.run({ command: 'marexec-connector', args: 'Linearjoe' } as any))).toContain('through the Linearjoe connection')
  await clock.advance(1_000)
  await clock.settle()
  expect(after(checksOf(w).at(-1)!, '--connector')).toBe('Linearjoe')
  await $.command.run({ command: 'marexec-connector', args: 'none' } as any)
  await clock.advance(1_000)
  await clock.settle()
  expect(w.saved.connector).toBe('')
  expect(after(checksOf(w).at(-1)!, '--connector')).toBe('')
})

test('/marexec-side takes marco', async ($, on) => {
  const { w, clock } = await boot($, on)
  expect(await say($.command.run({ command: 'marexec-side', args: 'marco' } as any))).toContain("Marco's Team")
  expect(w.saved.side).toBe("Marco's Team")
  await clock.settle()
})

test('Do it, Draft a reply and a wake-up all forbid changing the live server', async ($, on) => {
  const { w, clock } = await boot($, on)
  const rank = [...w.submits].reverse().map(x => String(x.text).match(/rank: (\d+)/)).find(Boolean)?.[1]
  await $.tool.call({ tool: PLAN, rank, items: [{ issue: 'MAREXEC-1', title: 'Change 1', who: 'claude', why: 'fix it' }] } as any)
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  await ui.press({ key: 'tab-mine' })
  await ui.press({ key: 'do-MAREXEC-1' })
  await ui.press({ key: 'tab-all' })
  await ui.press({ key: 'ask-MAREXEC-2' })
  w.check = { exitCode: 0, stdout: JSON.stringify({ pings: [{ id: 'MAREXEC-3', text: 'MAREXEC-3 new comment' }], issues: w.issues, answered: {}, ready: {} }) }
  await ui.press({ key: 'check-now' })
  await clock.settle()
  await ui.unmount()
  const sent = (start: string) => [...w.submits].reverse().map(x => String(x.text)).find(x => x.startsWith(start)) ?? ''
  expect(sent('Do this item')).toContain('Change nothing on the live server, in a live account or anything shared')
  expect(sent('Read MAREXEC-2')).toContain('Never change the live server')
  expect(sent('MAREXEC changed on Linear')).toContain('Never change the live server')
  // A plan drafted from these prompts carries the tag and hashes Build needs.
  for (const s of ['Read MAREXEC-2', 'MAREXEC changed on Linear']) {
    expect(sent(s)).toContain(`"[Joe's agent] Before-change: <what>"`)
    expect(sent(s)).toContain('sha256')
  }
})
