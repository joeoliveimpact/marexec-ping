# marexec-ping

Wakes a Claude Code session when the other side posts on the shared Linear team.

When the watch is on, the mod checks the shared Linear team (default: Marco - Exec) every 10 minutes, signed in to Linear as you. It pings when either of these happens:
- someone other than you comments on an issue, or
- an issue moves into your "waiting on us" status.

Each ping sends a desktop notification and wakes the session with a prompt: read the issue, summarize what the other side said, and suggest a reply. Nothing is posted to Linear without your click, unless you turn on an auto-post switch in Settings (all start Off).

## Needs
- Claude Code (desktop app or terminal), with a session kept open.
- Python 3 on that machine (standard library only, nothing to install).
- A Linear login that can see the shared team (a guest on it is enough).

## Install (Marco)
1. Install the plugin: `/plugin install marexec-ping --marketplace joeoliveimpact/marexec-ping`. The install settings can all keep their defaults.
2. Run `/marexec-login`. Linear opens in your browser: click **Authorize**. The chat then says "Signed in to Linear as ...". You do this once; the mod renews the sign-in by itself.
3. Run `/marexec`. The pane asks **which side is this machine on?** Pick **Marco's Team**. The choice is kept across sessions (change it later with `/marexec-side joe` or `/marexec-side marco`).
4. Run `/marexec-watch` in the session that should be woken.

If the band ever says "Linear sign-in needed", run `/marexec-login` again.

The sign-in is kept in `~/.marexec-ping/auth.json`: encrypted so only your Windows login on that computer can read it, or on Mac/Linux a file only you can read. No Linear key is ever typed or pasted anywhere. Sign-in uses Linear's own self-registration, so nobody has to set up an app first. (Only if a server ever stops allowing that: Joe registers an OAuth app and you run the script with `--login --client-id <id> --port <port>`.)

## Aperture mode (Joe's side)
To keep reading the board through Aperture instead, set the install setting **Linear MCP address** to Aperture's address (`http://aperture/v1/mcp`) and name its Linear connection: `/marexec-connector Linear` (or `Linearjoe` on a machine with two Linear workspaces; `/marexec-connector none` goes back to plain names). No sign-in is needed: Aperture trusts the machine, and no token is ever sent over plain http. The choice is kept on that machine. A check that finds no open issues on the board counts as a failure (see `errors.log`), never as "nothing new", so a wrong connection can't look quiet.

## Use
In the session that should be woken, run `/marexec-watch`. Run it again to turn it off. The watch stays on in that session through reloads. Turn it on in one session only.

The first check only records what is already there and pings nothing. After that you only hear about new changes.

`/marexec` opens the MAREXEC pane. At the top: **MAREXEC** with a counts line under it ("1 subs, 2 side, 1 queued for box, 3 need you"; side counts side sessions, browser ones included), and a pill on the right, "N ready to build" or "nothing to build". Five tabs: **Mine N**, **Build N**, **All**, **History** and **Settings**. Switching tabs folds any open row. When the session wakes, Claude puts its summary and a suggested reply on that issue's row.

**Mine** has four groups, each saying "Nothing here." when empty, plus a red **Urgent** group at the top only when something is urgent:
- **Needs you: decisions, keys, money.** A reply waiting for your OK (tag "Hold: your OK inside", button **Post**), an owner decision (tag "Decide", button **Decide**), something only you can do (**Work on it together**, then **Done it**), an approved change the other side's agent builds (**Post my OK**), and a closed issue someone commented on (tag "New", **Draft a reply**).
- **Claude is on it.** Items Claude has what it needs for, tagged with who has them ("Sub · Sonnet · 4 min", "Side · local_…", "Side · browser"). **Do it** on one nobody started, **Do all Claude items** under the group.
- **Ready to close.** A green row with "Ready to close" under the title and **Close**: it posts the closing note and moves the issue to Done.
- **Marco's turn** (or Joe's, on Marco's side). Issues you posted on or handed over in the last 30 days that wait on the other side.
- Under them, a folded "N more waiting on you" line for issues on your side the ranking didn't pick.

Every row shows ▸, the id, the title, its tag and one button; a status note (a stopped Build's reason, "In its own session") shows under the title. Click the row to open it, click again to fold it; one row is open at a time.
- An owner decision opens to a 4-line card: **What it does, Why it matters, What could go wrong, You're deciding**, with its main button and **Not now** (folds it). A carded item Claude or the other side builds keeps **Skip for now** under the card.
- Everything else opens to **What it is, Latest** (the newest comment the checker read), **Who has it, What happens next**, with the main button, **Skip for now** (Claude items), **Done it**, **Open in Linear**, **Hand to a browser session** (Needs you and Claude is on it rows) and **Collapse**.
- A row with a reply also shows the reply text, what posting does (hands it to the other side, stays your turn, or closes it), **Edit** (puts it in your prompt box) and **Skip**.

**Post** posts the reply's exact text to Linear as you. The row moves only once the checker finds the new comment's id on a fresh read of the issue; otherwise it stays with a red "Not posted" and the reason, and `errors.log` gets a line. A second press counts as posted only when your own comment with that exact text is still the newest on the issue; if anyone replied after it, the text is posted again. Nothing else posts, unless you turned on an auto-post switch (see Settings below).

**Build** lists what is ready to build, building or queued, one row each: the id, the title and a line saying what it changes and who gave the go (or its status note). On the right: **Build it** for a low-risk item, "Your yes" with **Build (asks first)** for a risky one (money, logins, a service restart, no clean undo), or a tag: Checking…, Building…, Proof pending, Queued, Queued for box. **Build all (low-risk only)** sits under the list. While a Build runs, a line at the top shows it with **Stop after this one** and **Stop this Ship**.

**All** shows every open issue on the board, newest first, as the same rows as Mine.

**History** has two parts:
- **All**: everything that happened, newest first, kept 30 days, with the time and a tag: Posted, Not posted, Closed, Close sent, Shipped, Skipped (with **Bring back**), Done, Handed, Side, New, back in Mine, Undone. Closed shows only when Linear says Done or Canceled. A Posted row whose hand-over failed keeps **Move to Marco's turn**.
- **Shipped N**: one row per change installed on a box, Live or Undone. Open one for its files (before → after hash), backup, undo, proof and who gave the go. **Undo (asks first)** asks Claude to draft the undo as a before-post for you to post; nothing runs from the button.

History is kept in the mod's store on this machine, so every session sees the same History and it stays after a restart.

The footer shows the watch and the next check, **Mark all read** while something is unread, and **Check now**. Check now on a board that hasn't changed since the last ranking keeps the list and says so.

Cards clear on their own once their work is done somewhere else: when your side comments on the issue (from any session or agent), or when the issue leaves your Waiting status.

**The list loads itself.** The `start-work` skill ranks the next best issues in your Waiting status, at most 6. It re-ranks when the pane opens and at each 10-minute check, but only when the board changed since the last ranking, at most once every 10 minutes and never while a Build runs. One ranking runs at a time. Each ranking carries a rank number the skill echoes back; only the list that answers the latest one can offer Build it; a late list, or one made in chat without that number, can't, and every press still re-checks the board. While a ranking runs, the pane says how long ago it was asked for. If the ask was dropped or refused, or its turn ended without a list, the old list comes back at once with a toast, and Check now asks again (0.4.1: before, the pane could show "Picking the next tasks…" for good). A ranking that never answers reads "The list did not come back" after 10 minutes and is asked again once, not at every check; an app restart with a ranking still marked clears it and asks again. The checker also scans your whole column for your agent's before-change where the other side spoke last, and hands up to 3 of those to the ranking to judge first. A refresh says one line in chat, not the whole list.

**Build it.** An item is ready to build when it has a before-change your side builds, the other side gave the go, nothing newer changed the plan, and it is in your Waiting status. One press first re-checks the board and refuses (and re-ranks) if the issue changed since the list was ranked, then freezes the approved text (its sha256, so even an indent change counts), then asks Claude to build exactly that. Only a before-change by your own agent (or one that says your side builds it) ships, and only once someone other than its writer has answered it. Whether that answer is a go is Claude's reading, so check it before you press. Before any live change Claude must pass `marexec_ship_check`, where the mod itself re-reads the approved text and stops if it changed after the press, and stops if a file the before-post names no longer matches its before-hash (Claude then drafts a rebuilt before-change instead). On a pass Claude builds on a copy, tests, applies with the standard apply pattern, and puts the after-post (what changed, how it was checked, how to undo) on the card. You post it. While a Build runs, and until that turn ends, the agent's Linear writes are refused: Linear tools under any name, Composio's Linear actions, and the shell routes (`marexec_ping.py --post/--move`, Aperture's call script and connectors). The check needs full 64-character hashes from Claude, not the prefixes in the post.
- **Build all (low-risk only)** builds every ready, non-risky item one at a time in rank order. The next starts only after the last one passed the check, drafted its after-post and reported done. It stops at the first failure and says which item and why. Risky items are skipped and listed for your yes in chat; they keep their own Build (asks first) button.
- The watch only flags: new ready items raise a toast and show in the pill. Nothing builds until you press.

**Its own session.** In the desktop app, **Work on it together** opens a new side session for that one issue, so you can work several MAREXEC tasks at the same time while the main session keeps the board and the watch. Since 0.4.1 the side session's MAREXEC pane is one line ("Working on MAREXEC-n. Results go to the top session.", plus when it last sent one and how many are still waiting for the top session), and its drafts go to the top session's pane, the one with the watch on, where you press **Post** as for any other card. A side session's draft always waits for your click: it never posts itself, whatever the switches say. One that no session collected for 2 days goes to History as Skipped, with Bring back. When no session is watching the board, the side pane says so and keeps its cards with **Post** there. Side drafts reaching the top pane need the desktop engine 2.1.347 or later; an older engine keeps the card in the side session. If two sessions have the watch on, only one collects side drafts and the other's footer says so. The main pane tags the row with that session and drops it once the issue is answered or leaves your turn. If the app won't let the button start the session, the button asks the main session in chat instead, which starts it or shows a card you click once. Where the app can't start sessions (the terminal), the button works in the chat.

**Settings: auto-post switches.** Four switches, one per kind of reply: **After-posts, Test results, Closing notes, Technical replies**. Each button reads Off, Trial or On, and all start Off. They are kept on this machine only, so each side sets its own.
- Off: nothing posts by itself.
- Trial: nothing posts. History and the Settings list say what would have posted itself, so you can watch it for a week first.
- On: that kind posts itself at the end of a turn, with the same Post as the button (comment id confirmed, then the hand-back or close), never while a Build runs, and only in the session watching the board. It ends with "-- posted by Claude". Only drafts made after you set the switch post themselves or count in Trial: turning one On never posts the drafts already in Mine. A draft that may still post itself is tagged "Posts itself at turn end" ("Trial: would post at turn end").
- Always held for your click, whatever the switches say: a draft with a decision card; your item, a Needs you item or one the other side builds; a reply that keeps your turn; a before-change or before-post; anything from a turn you typed (or typed into), from a turn that stopped, or made outside a turn; a side session's draft; a draft a newer comment came after; a draft brought back from History; the after-post of a Build that did not count as shipped, or of a risky install; a closing note without close; and any reply that names your OK or answer, money, keys or logins, customer-facing text, a decision, or an undo or correction. A held draft whose switch is on shows why ("Held: money"). A draft is judged once: held for any reason but "busy", it stays held for your click.
- Loop breakers: one auto-post per issue until someone comments or clicks, never one in answer to an auto-post, and at most 10 a day.
- If MAREXEC was only busy, the post waits for the next turn end. A real failure becomes a normal card with the red "Not posted" line and is never tried again by itself.
- Each switch change gets a History row. Settings lists what posted itself (or would have) in the last 7 days, by day, and once a day a desktop notice says how many did since the last one.

**Hand to a browser session.** The same kind of side session, working in the app's own browser pane. It stops and asks you for any password, key, payment or CAPTCHA and never types one, and it posts nothing to Linear: what it found goes on the card for you to post. The row moves to Claude is on it as "Side · browser", and History logs the hand-off.

**Urgent:** an item that cannot wait until tomorrow (Linear priority Urgent, a due date today or past, or it blocks a live fix) shows first, in red, under "Urgent", with the same buttons as its kind. At most 2. It is a mark in the pane only and never changes Linear.

**A comment on a closed issue** wakes the session like any other ping. Claude is told the issue is closed and judges whether to reopen it or just note it; the issue comes back in Mine as New until you post, skip or finish it.

A band above the prompt box shows how long it has been since you last read, how many items are new, and a countdown to the next check, with a Check now button.

## Act first, but never on the server
Every wake-up, "Draft a reply" and Do it prompt says the same thing, on both sides: before handing an issue back, Claude asks whether it has what it needs for the next step (read, check, research, write, build and test on a copy). If yes, it does it and drafts the outcome. It hands back only when something is truly missing.

The live server, live accounts and anything shared are different. None of those prompts may change them. A change there is written up first as a before-change (what, check, undo), the other side approves it, and it is made only when you press **Build it**, or tell Claude to in chat.

## Linear's GitHub link moves issues to Done
A pull request whose title, body, branch or commits name an issue id moves that issue to In Progress when it opens and to Done when it merges, with no comment. In Linear, open the board team's settings, then Workflow, then GitHub pull request automations, and set both "on PR open" and "on PR merge" to no action. Until then, keep issue ids out of PR titles, bodies, branch names and commit messages.

## When a Post fails
Post checks Linear's answer and, since 0.4.0, reads the issue again for the new comment's id. If it isn't there, the card stays, shows the error in red, History gets a Not posted row, and a line goes to `errors.log`. Check Linear before trying again.

## Where things live
- What it has already seen: `~/.marexec-ping/state.json` (a save retries for about 2 seconds when another session or program has the file open)
- Failed checks: `~/.marexec-ping/errors.log`. A failed check never counts as "nothing new", and the next check picks up from the same point.
- The Linear sign-in: `~/.marexec-ping/auth.json` (see Install).
- Remove: uninstall the mod, then delete `~/.marexec-ping/`. To also cut the access off, remove the app under Linear's Settings, Security & access, Authorized applications.

## Keeping it cheap
- A comment on a closed issue wakes the session once, as any other ping does.
- A wake-up reads only the newest 3 comments of each changed issue, drafts nothing for a thanks or an FYI, and reports one line per issue in the chat.
- Ranking reads only its shortlist (at most 8 issues), not the whole column, and runs again only when the board changed.
- Posting text that is already on the issue (a double click, a second session) is skipped.

## Linear's two sets of tool names
Linear renamed the tools its MCP server offers (`list_issues` became `ListIssues`, `save_comment` became `PostComment`), and a connection gets one set or the other. The script asks once which set it has and works with both, with or without Aperture. Before 0.3.1, a connection on the new set showed "check failed", and Post and Move failed too.
- **Post** now counts only once the new comment is found on a fresh read of the issue. If you see "Posting on ... failed", look at the issue in Linear before pressing again.
- **To update:** update the plugin, then restart the session that has the watch on. No new sign-in is needed.

## Limits
- A ping can arrive up to 10 minutes after the change.
- Nothing happens while no session has the watch on.
- An issue you move into your own "waiting on us" status also pings you. The one exception: an issue created by this machine's Linear login since the last check, already in that status when the mod first sees it, does not ping. An issue you create in the other side's status that they move back without a comment inside the same check interval is the one hand-back this can miss.
- Each wake-up uses a little Claude usage, and so does each automatic re-rank (one per board change, at most every 10 minutes).
- Side-session drafts reach the top pane only on the desktop engine 2.1.347 or later (its versioned store). On an older engine the card stays in the side session, with Post there.
- Two things are not yet proven live: that the pane can tell its own ranking turn (if not, a ranking that ends without a list falls back to the 10-minute line and Check now), and that it can tell a turn you typed from its own (if not, every auto-post is held, never sent).
- History's save is safe for two sessions writing at once only on the desktop engine 2.1.347 or later (its versioned store). On 2.1.332 it falls back to a plain write, where two sessions saving at the same moment can lose a row.
- The before-hash check covers files whose before-post names a `sha256` on the same line. A before-post with no hashes has nothing to compare, so only the frozen text is checked.
