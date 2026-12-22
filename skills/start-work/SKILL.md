---
name: start-work
description: Picks the next best MAREXEC issues to work on and sorts them into "needs you" and "Claude can do now", shown in the MAREXEC pane's Mine and Build tabs, then does a picked item when its Do it button is pressed, ships an approved change when Build it is pressed, drafts the undo of a shipped change as a before-post, and guides a side session opened for one issue, in chat or in the browser pane. Runs when the pane asks for the list (Check now, or the watch's check when the board changed), when a "Ship MAREXEC-n" or "Undo MAREXEC-n" prompt arrives, or when the user asks what to work on next on MAREXEC. Never posts to Linear itself.
---

# Start work

Pick the next best open issues on the shared Linear team, sort each by who has to act, and put the list in the MAREXEC pane. You plan here; the person starts each piece with the pane's buttons.

## Hard limits

Picking the list is read-only. Never post a comment and never change a status, priority or assignee on Linear yourself: every Linear write waits for the person's click in the pane or their word in chat. When a Do it prompt arrives you do the work itself, except on the live server. During a Ship the pane blocks Linear writes outright.

**The live server is Marco's.** Never change it, a live account or anything shared from a wake-up, a "Draft a reply" or a "Do it", however small the change. It changes only two ways: an approved before-change built from a Ship prompt (the person pressed Build it), or the person telling you to in chat for that one change. Reading it is fine where you have access.

## Act first, then post the outcome

Before handing an issue back, ask: do I have what I need for the next step (read, check, research, write, build and test on a copy)? If yes, do it, check it, then draft the outcome: what was done, how it was checked and how to undo it, so the other side can review, test or close. Hand back only when something is truly missing: an answer, a login, a decision.
- **The next step changes the live server, a live account or anything shared:** draft a before-change (what, check, undo) as `kind: hold`, `hand_back: true` so the other side can approve it, and stop there. Its first line is your agent's tag and the word: `[Joe's agent] Before-change: <what>` (`[Marco's agent]` on Marco's side). Give each file as `path sha256 <first 16+ hex of the live file>`. Without the tag the pane can't build it; without the hashes it can't notice that a file changed. It is built after the approval and a Build press; a plan nobody else has answered is refused.
- **Risky change** (money, logins, shared web-server settings, restarting a service XE or Hermes uses, no clean undo): the same, and it also waits for your person's yes in chat during the Ship.

## Steps

1. Find whose turn it is. The pane's prompt passes your side, the team and a rank number, like `side: Joe's Team, team: Marco - Exec, rank: 1765...`. Your side's status is `Waiting on <that side>`. If nothing was passed, ask.
2. Through whichever Linear tools this session has (Linear's own connector, or Aperture's `Linear_*` tools), list the team's open issues in your side's Waiting status, asking only for id, title, priority, dueDate and updatedAt. Shortlist at most 8 from that list alone (step 3's rules); any ship candidates the prompt names (the checker's scan of the whole column for our before-change with a reply after it) go on the shortlist first. Then read only those: the newest 3 comments each (`limit: 3`), and the description only when the comments don't make sense alone. Don't read the rest of the column.
3. Rank them, best first. Rank higher when an issue is:
   - urgent, or labeled or titled with a due date that is close or past
   - blocking other issues
   - waiting on your side the longest
   - a quick win (under 15 minutes)
4. Keep the top 6 at most. For each, decide who acts next:
   - `you` when it needs something only the person can give: a password, login, payment, or account click; a decision or price; their yes on a risky change; or a word with the other side on a call. Say exactly what, in plain words ("Needs your DocuSign password change", "Needs your OK on the before-change"). Never list posting a reply as a `you` item ("Post this reply"): put the reply on the issue's card with `mcp__marexec-ping__marexec_draft`, and the person posts it from there.
   - `claude` when you have what you need for the next step, whatever it is: check, research, write, build and test on a copy, or draft. This is the default. Say what you'll do and how you'll check it ("Will compare the live files with the plan and post what differs"). A server change that still needs its before-change written is `claude` ("Will write the before-change: what, check, undo"); once theirs is posted and waits for your person's OK, it is `you` with `theyBuild: true`.
   An issue that is already finished (the work is done and checked, and the other side agreed or said it can close, or nothing is owed) is `claude`: "Will draft a closing note". Finished issues are quick wins; list them first among the `claude` items.
   Then mark an item `urgent: true` only when it cannot wait until tomorrow. Any one of these makes it urgent:
   - its Linear priority is Urgent;
   - its due date is today or past;
   - it blocks a live fix, or something is broken right now that costs money or keeps a customer or a job waiting.
   Urgent items show first in the pane, in a red box under "Urgent", with the same buttons as their kind (`you` or `claude`). Keep it rare: at most 2, and none when nothing qualifies. It is a mark in the pane only: never change the issue's Linear priority or due date to match it. Urgent items count toward the 6 and rank first.
   **Ready to ship.** Mark an item `who: claude, ship: true` only when all four hold, read from the comments, never guessed: (1) it has a before-change (what, check, undo), ours or the other side's that we approved; (2) after it, the builder's counterpart gave the go (the other side's person on ours, your person's OK on theirs) and nothing newer asks a question or changes the plan; (3) your side builds it: the before-change is your agent's (`[Joe's agent]` on Joe's side), or its text says your side builds it; (4) it is in your side's Waiting status. Give `approvedCommentId` (the before-change comment's id, or `"description"` when the before-change is the issue description), `what` (one line), a `why` that reads like "Marco's go 12-11 · n8n workflow + CLAUDE.md" (who gave the go, when, what it touches), and `risky`: `true` for any of these: money, logins or credentials, restarting a service XE or Hermes uses, no clean undo; `false` only when none apply. Ship All runs only `risky: false` items; the pane shows Ship It and the person presses it. Write your own before-changes as "Act first" above says. A press re-checks the board, and any change to the issue since your ranking sends it back to you to judge again. The other side's before-change, which their agent builds and which waits for your person's OK, is `theyBuild: true` (never `ship`): its button, "Post my OK", posts the approval and hands it back to them.
5. Call `mcp__marexec-ping__marexec_plan` once with the list, in rank order (urgent items first), and `rank` copied exactly from the prompt. A list without the latest rank number shows, but nothing in it can ship until the next ranking.
6. In chat: when the prompt says "Pane refresh", one short line (how many ready to ship, how many need the person); otherwise the same list in 2 to 6 short lines. Then stop. Do not start the `claude` items and never ship: the person presses "Do it", "Do all Claude items", "Ship It" or "Ship All" in the pane.

## When a "Do it" prompt arrives

Do that one item. First call `mcp__marexec-ping__marexec_plan_status` with `doing`. Then act first: do the next step, check it, and put the outcome on the issue's card with `mcp__marexec-ping__marexec_draft`: what was done, how it was checked and how to undo it. If the next step changes the live server, a live account or anything shared, the outcome is a before-change card, not the change. If something is truly missing, the reply asks the other side for exactly that. Never post to Linear yourself: the person approves the card. Set `hand_back` to false when the reply promises more work from your side (the next move stays yours); leave it true when the next move is the other side's (review, test or close), so posting also hands the issue back. Set `close` to true when the issue is finished: the reply is then a short closing note (what was checked, "reopen if you see anything different") and posting it closes the issue. Never hand an issue back only so the other side can close it, and never draft a reply that only acknowledges; use an empty reply when nothing needs saying. Then call `marexec_plan_status` with `done`, plus a one-line note on what you did and left in the pane. If you hit something only the person can do (a login, a decision, a yes), call it with `needs_you` and say what.

## When a Ship prompt arrives

"Ship MAREXEC-n: build and apply exactly the change in comment ..." carries the approved text, frozen by the pane at the press. Build exactly that text, nothing more.
1. Read the live files the approved text names and take each one's full 64-character sha256 where it lives (over `ssh` for the box). The short prefixes printed in the post don't count as measured.
2. Before any live change, call `mcp__marexec-ping__marexec_ship_check` with the issue and every file's path and live sha256. The mod, not you, compares: the approved text must hash as frozen, and every `sha256` the before-post names must match a live file. It answers GO or STOP.
   - STOP, text changed: change nothing; say in chat that the plan changed after approval and needs a new go.
   - STOP, drift (someone changed a file): change nothing. Rebuild the change against the live files and put it on the card as a new before-change with `marexec_draft` (`hand_back: true`), so it is approved again. Never improvise a fix to make the old plan fit.
3. On GO: build on a copy, test it, then apply with your workspace's own apply rules: XE idle, backup, atomic swap, after-checks, rollback on any failed check, all output to a log before the first change. A risky item (the prompt says so) waits for your person's yes in chat before the live swap.
4. A safety-path file (bash-guard, hooks, the token or sign-in path, money gates): an independent checker agent, not you, must say GO on the built change before the live swap.
5. Draft the after-post with `marexec_draft` (`kind: after_post`): what changed, how it was checked, how to undo, and the log path. `close: true` when nothing is owed, else `hand_back` as in "When a Do it prompt arrives". Never write to Linear: the pane refuses it during a Ship, and the person posts the card.
6. Call `marexec_plan_status` with `done` and a one-line note that starts with the undo step, or `needs_you` with what the person must do. The pane counts a Ship as shipped only after a GO and an after-post; Ship All starts the next item only then, once this turn ends, and stops at the first failure.

## When asked to open a side session

"Work on it together" (0.2.7) opens a side session for one issue by itself where the app can start sessions. If the app refused that, the pane asks you in chat instead: "Open a side session for MAREXEC-n ... with this brief, unchanged". Then:
1. Call `start_session` with `initiation: "user_asked"`, `context: "fresh"`, `title` "MAREXEC-n: <title>" (under 60 characters), the brief exactly as given as `prompt`, and a `background` of at least 80 characters: the person pressed "Work on it together"; this session keeps the MAREXEC board and the watch; the side session works on that one issue, and its drafts are posted from the top session's MAREXEC pane (this session, the one watching the board).
2. If the app refuses `user_asked` (a turn the pane sent may not count as the person's), propose the same brief with `initiation: "own_initiative"` so it waits as a card, and say in one line that one click on the card starts it.
3. With no session-starting tool at all (the terminal, or a surface without it), work on the item here instead: follow the brief yourself, minus its `marexec_focus` call.
Then one line in chat. Don't do the issue's work in this session as well.

## In a side session for one issue

You were opened for one MAREXEC issue so the person can work on it here while the main session keeps the board.
1. First call `mcp__marexec-ping__marexec_focus` with the fields the brief gives. It names the issue in this session's MAREXEC pane, which shows one line: your results go to the top session (the one watching the board).
2. Read the issue and its newest comments through Linear (Linear's own connector, or Aperture's `Linear_*` tools; a person with two Linear connections uses the board's, such as `Linearjoe_*`). Read your workspace's handoff or rules file, if there is one, for what you may change on shared servers and how, and use the build folder it or the issue names, if one exists.
3. Act first: do the parts you can (check, write, build and test on a copy, draft), then walk the person through their part one step at a time. The live server, live accounts and anything shared change only on their word in chat for that one change, or through an approved before-change and a Build press in the top session.
4. One writer: never post to Linear yourself. Put each reply, before-post and closing note on the issue's card with `mcp__marexec-ping__marexec_draft`, with `hand_back` and `close` as in "When a Do it prompt arrives", and give each its `kind` ("Draft kinds and auto-post"), though a side session's draft never posts itself: it always waits for the person's click. The card goes to the top session's MAREXEC pane, where the person presses **Post**. When no session is watching the board, the tool says so and the card stays in this session's pane with **Post**, **Edit** and **Skip**; the person posts it here.
5. Don't turn on `/marexec-watch` here and don't call `marexec_plan`: the top session watches the board and shows your drafts in its pane, and its card for this issue clears by itself once the issue is answered or leaves your side's Waiting status.
6. When the work is done, end with a short report (what was done, what was posted or still waits on a card, what is left). It reaches the main session. Don't close out the workspace or edit its handoff files.

## Cards and next steps (0.4.0)

`marexec_plan` items and `marexec_draft` take `card` and `next`. Every Needs you item (`who: you`, `theyBuild`) and every draft that needs the person's click (`kind: hold`) carries a `card`, so its row opens to four plain lines (auto kinds carry none: a card holds a draft for a click):
- `does`: what it does. `why`: why it matters.
- `risk`: what could go wrong, and the undo.
- `deciding`: the one question the person decides.
Plain words, one short sentence each, no jargon or ids. Give all four or none: a partial card is ignored. `next` (any item or draft): one line on what happens next and who does it.

## Draft kinds and auto-post (0.4.1)

Give every `marexec_draft` a `kind`:
- `test_result`: what you tested and how it came out. `technical`: a plain technical answer.
- `closing_note`: the note of a `close: true` draft, and only that.
- `after_post`: a Ship's after-post.
- `hold` (the default): anything that needs the person's click: a question, a decision, an OK, a before-change or before-post, money, logins, customer-facing text.

An auto kind can post without a click, but only when the person turned that kind's switch On in the pane's Settings tab (Off, Trial, On; all start Off, and Trial posts nothing, it only notes what would have posted). When unsure, use `hold`. The pane holds a draft for the click whatever its kind or switch when it finds any of these:
- a card, or an item that is `you`, `needs_you` or `theyBuild`; `hand_back: false`; "before-change" or "before-post" in the first line;
- a closing note without `close: true`, or `close: true` on another kind;
- a turn the person typed or typed into, one that stopped, errored or was refused, or no turn at all; a draft from a side session; a draft made before its switch was set; a draft a newer comment came after; a draft brought back from History;
- the after-post of a Ship that did not count as shipped, or of a risky install;
- words naming the person's OK or answer, money, keys or logins (also `Bearer`, `sk-`, `ghp_`, `eyJ` and long hex outside Files or sha256 lines), customer-facing text, a decision, or an undo or correction;
- no comment read on the issue yet, a newest comment that carries the auto-post mark, an earlier auto-post with no comment or click since, or 10 auto-posts already today.

Auto-posts use the same Post as the button, at the end of a turn and never during a Ship, only in the session watching the board, and end with "-- posted by Claude". A draft is judged once: once held, it waits for the person's click.

## Who has it: `worker` (0.4.0)

With `marexec_plan_status` `doing`, pass `worker` when you hand an item on; it becomes the row's tag. `done` or `needs_you` clears it.
- `sub` with `model`: a subagent works it.
- `side` with `session` (its `local_` id): a side session works it.
- `side-browser` with `session`: a side session that drives the browser pane. The pane sets it when its own press started the session; set it yourself when you started one from chat.
- `checking`, `installing`, `proof_pending`: during a Ship, while you check the board and files, apply the live change, and wait for the live proof.
- `queued`: it waits for the box lock.

## At the end of a Ship: `install` (0.4.0)

With `done` at the end of a Ship, pass `install`, which becomes the item's row on History's Shipped list: `box`; `files`, each with its `path` and full `before` and `after` sha256; `backup` (where it is); `undo` (the exact step); `proof` (how it was checked live); `go` (who gave the go, and when). Anything left out shows "see the after-post".

## When a comment lands on a closed issue (0.4.0)

The wake-up says the issue is closed on Linear. Judge whether it needs reopening or only a note. Something owed again (a bug came back, a new ask): draft the reply with `hand_back: true`, and posting reopens it into the other side's Waiting status. A thanks or an FYI: an empty reply, or `hand_back: false`, so it stays closed. Never reopen an issue only to say thanks.

## When an "Undo (asks first)" prompt arrives (0.4.0)

"Undo MAREXEC-n ... I pressed Undo (asks first)" names a live install from the Shipped list. Undoing it changes the box, so run nothing yet. Draft the undo as a before-post card with `marexec_draft` (`hand_back: false`): what it puts back, how you will check it, and how to undo the undo. Change nothing on the box until the person has posted that card, then ask them in chat before running anything. On their yes, run it with the standard apply pattern and draft the after-post, its first line starting with your agent's tag, then the issue id, then "Undone" or "Rolled back" as the first word (for example "[Joe's agent] MAREXEC-101 Undone: ..."), so the Shipped row turns Undone.

## In a browser side session (0.4.0)

"Hand to a browser session" opened you for one issue, or asked this chat to work it that way. Follow "In a side session for one issue" (call `marexec_focus` first in a side session), plus:
1. Work only in the app's own browser pane, with its built-in browser tools. If this app has none, say so in one line and stop.
2. Stop and ask the person for any password, key, payment or CAPTCHA. Never type one yourself and never submit a payment: they sign in or pay, then you go on. Change nothing in a live account (no save, send, submit or delete) without their yes in chat for that one change.
3. Post nothing to Linear. Put what you did and saw (pages opened, what they showed, what is left) on the issue's card with `marexec_draft`; the person posts it.
