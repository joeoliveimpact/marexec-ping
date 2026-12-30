# Changelog

## 0.4.3-marexec.1 (2026-12-30)
- The board loads again. Linear's issue list stopped sending `totalCount` and says `page.hasMore` instead (first seen 12-23), so every check failed and the pane kept its old list with no new issues or comments. The checker now takes either one, and still refuses a reply with neither, or one that says more follow but gives none, so a part of the board is never read as closed issues.
- After this update the first check gives everything that came in since the last good one, in one go.

## 0.4.2-marexec.1 (2026-12-22)
- The pane now matches arrex-ping 0.4.2. Tabs: Mine, Build, All, History and Settings. Rows open to a 4-line decision card or to what it is, the latest comment, who has it and what happens next.
- The work list loads itself when the board changes; the Start work button is gone.
- Build it: one press builds exactly the approved before-change. The pane freezes its text, and Claude must pass a check of the live files before anything changes.
- History keeps 30 days of what happened, and a Shipped list of installs with their undo step.
- Work on it together and Hand to a browser session open a side session for one issue. Its drafts come back to this pane.
- Settings: four auto-post switches. All start Off, so nothing posts without your click.
- Post confirms the new comment on a fresh read, and a row stays with a red "Not posted" when it can't.
- A comment on a closed issue now wakes the session.
- Different from arrex-ping on purpose: no prompt except Build it (or your word in chat) may change the live server, a live account or anything shared.
- Also different: Build refuses a before-change that nobody else has answered.
- Kept from 0.3.1: the Linear browser sign-in (`/marexec-login`), Aperture mode, `/marexec-connector none`, and both of Linear's tool-name sets.

## 0.3.1-marexec.1 (2026-12-22)
- Works with Linear's renamed tools, through Aperture or Linear's own server.

## 0.3.0-marexec.1 (2026-11-23)
- First version: a fork of arrex-ping 0.2.4 with Linear's own browser sign-in.
