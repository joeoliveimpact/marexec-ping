export type Issue = { id: string; title: string; status: string; updatedAt: string }
export type News = { id: string; text: string; isRead: boolean; at: number; status: string }
// 0.4.0: the 4-line card an owner decision opens to, and who is working an item right now.
export type Card = { does: string; why: string; risk: string; deciding: string }
export type Worker = {
  kind: 'sub' | 'side' | 'side-browser' | 'checking' | 'queued' | 'installing' | 'proof_pending'
  model?: string; session?: string; at: number
}
export type Draft = { summary: string; reply: string; handBack?: boolean; close?: boolean; error?: string; card?: Card; next?: string
  // 0.4.1: when it was drafted, from: 'side' when a side session sent it, isShipped: the after-post of a Ship that counted.
  at?: number; from?: 'side'; isShipped?: boolean
  // 0.4.1 step 4 (auto-post): kind (hold unless the agent names an auto kind); isOwnerTurn: made in a turn
  // the pane did not ask for (the person's, or one it cannot tell); isStopped: its turn stopped, errored or
  // was refused; isShipDraft: made while a Ship of its issue ran; isRiskySafe: that Ship was past GO and not
  // risky; held: why autoPost last held it ('' none); autoAt: when it posted itself or would have (Trial).
  kind?: DraftKind; isOwnerTurn?: boolean; isStopped?: boolean; isShipDraft?: boolean; isRiskySafe?: boolean
  held?: string; autoAt?: number }
// 0.4.1 step 4: what a draft is. The four auto kinds can post without a click when their switch is on.
export type AutoKind = 'after_post' | 'test_result' | 'closing_note' | 'technical'
export type DraftKind = AutoKind | 'hold'
export type Switch = 'off' | 'trial' | 'on'
export type Switches = Record<AutoKind, Switch>
// 0.4.1: a side session's draft in the store's inbox, until the top session claims it. session: the
// side session's id.
export type InboxEntry = { id: string; issue: string; draft: Draft; at: number; session: string }
export type Handled = { at: number; text: string; isMoved: boolean; note: string }
export type PlanItem = {
  issue: string; title: string; who: 'you' | 'claude'; why: string
  state: 'todo' | 'doing' | 'done' | 'needs_you' | 'skipped'; note: string; rank: number
  // Shown first, in red, under "Urgent" (0.2.6). Optional: plans saved before 0.2.6 have none.
  urgent?: boolean
  // When "Work on it together" handed it to a side session (0.2.7); absent otherwise.
  sideAt?: number
  // 0.3.0 Ship It. ship: the skill judged it ready and ours to build. theyBuild: approved, the
  // other side's agent builds it (the card offers "Post my OK"). approvedCommentId: the approved
  // before-change (a comment id, or "description"). approvedSha: sha256 of that text, frozen by
  // the pane at the press. what: one line on the change (0.4.0: on any item, what it is).
  // risky: see the start-work skill; Ship All runs only items marked risky: false.
  ship?: boolean
  theyBuild?: boolean
  approvedCommentId?: string
  approvedSha?: string
  what?: string
  risky?: boolean
  // The issue's updatedAt when the list was ranked: Ship It refuses once it has moved.
  rankedUpdatedAt?: string
  // 0.4.0: the owner decision's card, what happens next, and who has it (marexec_plan_status).
  card?: Card
  next?: string
  worker?: Worker
}
// isStamped (0.4.0): the list answered the pane's latest ranking request (its rank number), so
// Check now may keep it on an unchanged board; a list made in chat is replaced.
export type Plan = { at: number; items: PlanItem[]; isStamped?: boolean }
// 0.4.0 History (D2): every event for 30 days, newest first, kept in the mod's store so every
// session on this machine sees it. id is the row's own; issue is the MAREXEC id.
export type HistoryRow = {
  id: string; issue: string; title: string
  kind: 'posted' | 'not_posted' | 'closed' | 'close_sent' | 'shipped' | 'skipped' | 'done' | 'handed' | 'new' | 'undone' | 'side' | 'removed'
    // 0.4.1 step 4: a switch changed (issue ''), and a draft that would have posted itself (Trial).
    | 'setting' | 'auto_trial'
  text: string; at: number
  // 0.4.1 step 4: the row of a post the pane made by itself (posted, closed, close sent or not posted).
  isAuto?: boolean
  // A posted row whose hand-back move failed is false (it keeps "Move to Marco's turn").
  isMoved?: boolean
  // Kept so "Bring back" can return a skipped item as it was (revived: a closed issue a comment brought back).
  item?: PlanItem; draft?: Draft; revived?: Revived
}
export type ShippedFile = { path: string; before: string; after: string }
// One install on a box: ours from a Ship's install block, theirs parsed from the other side's
// after-post (deduped by commentId). Kept while live; undone rows 30 days after undoneAt.
export type ShippedRow = {
  issue: string; title: string; what: string; at: number; box: string; files: ShippedFile[]
  backup: string; undo: string; proof: string; go: string; isLive: boolean
  commentId?: string; source: 'ours' | 'theirs'; undoneAt?: number
  // The undo note that turned it Undone: its comment id (or issue-time) and when it was written.
  undoneBy?: string; undoNoteAt?: number
}
// A comment on a closed issue (D1): back in Mine as New until posted, skipped, done or 30 days.
export type Revived = { id: string; title: string; at: number; text: string }
// A row on the Done tab (0.3.0): what happened to an item that left Mine or Work. Pane state only.
// 0.4.0: read once, at session start, into History; then empty.
export type DoneRow = {
  issue: string; title: string; what: 'Shipped' | 'Posted' | 'Closed' | 'Skipped' | 'Done'
  at: number; note: string; isMoved?: boolean
  // Kept so "Bring back" can return a skipped item as it was.
  item?: PlanItem; draft?: Draft
}
// The Ship run (0.3.0): the issue being shipped, the ones waiting behind it (Ship All), and
// what this ship has passed so far. current '' = nothing running.
// isTurnOpen: the turn that ran a Ship has not ended yet, so Linear writes stay blocked.
export type ShipRun = { current: string; queue: string[]; isGo: boolean; isDrafted: boolean; isTurnOpen: boolean }
// 0.4.1 step 3: the ranked board, ask time and plan.at a ranking replaced; isSaved false = none kept.
export type RankSaved = { isSaved: boolean; board: string; asked: number; at: number }

declare module 'claude-code' {
  interface PluginState {
    'marexec-ping': {
      watching: boolean
      issues: Shaped<Issue[]>
      news: Shaped<News[]>
      drafts: Shaped<Record<string, Draft>>
      handled: Shaped<Record<string, Handled>>
      expanded: string
      tab: string
      showAll: boolean
      lastReadAt: number
      nextCheckAt: number
      now: number
      working: string
      plan: Shaped<Plan>
      // The one issue a side session works on (0.2.7); '' in any other session.
      focus: string
      // 0.3.0: the Done tab, the Ship run, and the board as last checked vs as last ranked.
      done: Shaped<DoneRow[]>
      ship: Shaped<ShipRun>
      board: string
      rankedBoard: string
      rankAskedAt: number
      rankRetried: boolean
      // 0.3.1: ship candidates from the checker, by issue: our before-change and how many replies follow it.
      candidates: Shaped<Record<string, { comment: string; replies: number }>>
      // 0.4.0: the newest comment per issue (the checker sends it from step 3), and History's sub-tab.
      latest: Shaped<Record<string, { who: string; at: string; text: string; auto?: boolean }>>
      histView: string
      // 0.4.0 step 3: session mirrors of the store's History and Shipped, and the closed issues back in Mine.
      history: Shaped<HistoryRow[]>
      shipped: Shaped<ShippedRow[]>
      revived: Shaped<Record<string, Revived>>
      // 0.4.1: a side session's last send and the heartbeat it last read; a watcher whose heartbeat another holds.
      sentAt: number
      topAt: number
      otherTop: boolean
      // 0.4.1 step 3: what a ranking replaced (put back when it never comes back), and its turn's id.
      rankSaved: Shaped<RankSaved>
      rankTurn: string
      // 0.4.1 step 3 fix: the board a ranking was lost on; the watch does not ask again on it.
      rankLost: string
      // 0.4.1 step 4: the store's auto-post switches as last read, and whether this turn is the person's.
      autoSet: Shaped<Switches>
      turnByPerson: boolean
      // Review fixes: when each switch reached its state, and a side session's drafts still in the inbox.
      autoSince: Shaped<Record<AutoKind, number>>
      waiting: number
    }
  }
}
