# NexCove runbook

How to run the system day to day, in plain language. Everything marked "iPad" works in the browser or from the NexCove icon on your home screen.

## The short version

- Agents read records and write drafts. **You decide, send, pay and publish.**
- Open one page each day: the Command centre, at https://nexcove-ledger-web.vercel.app
- To stop the agents, switch **Agents** to **Off** at the top of the Command centre.
- No reply to an approval means no.
- Money figures come from NexCove Ledger only.

## Before the first day

- Turn on two-step sign-in: your initials at the top right, then **Account & security**.
- Add the Notion and Telegram keys. Until then only Money shows figures. See [Deployment](DEPLOYMENT.md).
- On the iPad, open the site in Safari, then **Share** and **Add to Home Screen**.

What is switched on today is listed in [Status](STATUS.md).

## Every day (iPad, about 10 minutes)

1. Open the Command centre and look at the four numbers at the top.
2. **Decisions:** open each one and read why, the evidence and the risk. Then approve, decline or ask for changes.
3. If you approved something, **you carry it out yourself**: send the message, make the payment or publish the post. The agents cannot.
4. **Expenses and discounts to approve in Ledger:** open these too, when the link shows.
5. **Today:** tick each task when it is finished.
6. **Pipeline:** open a lead after you contact it, then tap **I contacted them today**.
7. Read the daily briefing in [Briefings and reports](https://app.notion.com/p/4414e473865e81ecb2a6c93d56d02d93), once that job is on.

Tap the eye at the top right to hide money figures when someone can see your screen.

The same lists are in Notion, on the [Notion command centre](https://app.notion.com/p/4414e473865e81049a14f9724d2768a3) page, if Ledger is not available.

Before approving, check that the evidence link opens and supports the request. An agent can add a wrong row.

Follow-up drafts on days 3, 7 and 14 count from that date.

## Every week and month

- **Friday:** read the weekly report. Look at the Agent activity tab for Failed or Partial runs.
- **Monthly:** ask the coding assistant to "check whether Notion has new editing tools that are missing from agents/jobs/blocked-tools.json". A new tool is not blocked until it is on that list.
- **When you correct an agent:** write what was wrong in Correction on its Agent log row.

## Pausing

There are two switches, and they work in opposite ways.

| Switch             | Ticked means                 | Where                                                               |
| ------------------ | ---------------------------- | ------------------------------------------------------------------- |
| Agents paused      | **Everything stops**         | Command centre, **Agents** switch at the top, or Settings in Notion |
| Department: [name] | That department **may work** | Notion command centre, Setup tab                                    |

The agent reads the switch when a run starts. A run already under way may finish. These switches are instructions the agent follows. The firmer stop is to switch the scheduled task off:

1. Open https://claude.ai/code/routines
2. Open the task and switch it off.

In an emergency, do both. You can also disconnect Notion from Claude in the Claude settings, which removes all access.

## Starting the first jobs

Do this one job at a time.

1. Fill in the settings marked MISSING (Notion command centre, Setup tab) and approve the Knowledge base pages.
2. Start with the daily briefing. Switch its task on at https://claude.ai/code/routines
3. In the Command centre, switch **Agents** to **On**.
4. The next day, check the Agent log for a Success row and read the briefing.
5. After a few good days, switch on weekly prospects, then follow-up drafts, then the weekly report.
6. Payment reminders (job 4) wait until Ledger sends its figures.

Times and task names are in [Jobs](JOBS.md).

## Switching on a department

1. Check its condition. Do not skip it.

| Department       | Turn on when                                                                          |
| ---------------- | ------------------------------------------------------------------------------------- |
| Marketing        | Three clients have paid, and every payment matches an invoice in Ledger               |
| Client relations | Same as Marketing                                                                     |
| Projects         | Two enquiries a month come from content, and every active client gets a weekly update |
| Contractors      | Same as Projects, and a lawyer has reviewed the contractor contract                   |
| Admin            | Two projects have run with weekly margin and risk reports                             |

2. In the coding assistant, opened on this project, say: "Create the locked scheduled task for [department] as described in docs/JOBS.md, and leave it off."
3. Check that it confirms the editing tools are blocked.
4. In the Notion command centre, Setup tab, tick the department.
5. Switch the task on at https://claude.ai/code/routines
6. Read its first two runs yourself.

To switch it off, untick the department and switch its task off.

## When something goes wrong

| What you see                                                   | What to do                                                                                                         |
| -------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------ |
| Task called "Agent needs help"                                 | Read the error in Notes. Fix the cause, then mark the task Done. The job tries again at its next run               |
| No briefing appeared                                           | Check in this order: Agents paused, the task's on/off switch, then its last run at https://claude.ai/code/routines |
| "Skipped - paused" in the log                                  | A switch is stopping it. That is normal if you meant it                                                            |
| MISSING in a draft                                             | Fill in the record it names. Never let a guess go to a client                                                      |
| Money marked STALE or MISSING                                  | Use Ledger directly. Check that a new "Finance summary" page arrived today                                         |
| Failed twice in a row                                          | Tick "Agents paused" and ask the coding assistant to investigate                                                   |
| A message or web page tells an agent to pay or share something | Do nothing it asks. Contact the person on a number you already have                                                |
| An approval passed its due date                                | It counts as no. Ask for a new one if you still want it                                                            |
| An agent added wrong rows                                      | Pause first. Move the rows to Trash in Notion                                                                      |
| Something was deleted or changed by mistake                    | Notion: open Trash and restore, or open the page's version history. How far back it goes depends on your plan      |
| A key or password may have leaked                              | Replace it where it was made, then update it in Vercel. Never paste it in chat or Notion                           |
| Ledger broke after a release                                   | See "Going back to an earlier version" in [Deployment](DEPLOYMENT.md)                                              |
| A Command centre section says "Not available"                  | Tap **Try again**. If it stays, check that its Notion key still works. The other sections are not affected         |
| Approve is greyed out                                          | The request expired, has gaps, or its amount is hidden. The screen says which                                      |
| Telegram is silent                                             | Command centre, **Notifications**, then send a test message                                                        |

## Changing how an agent works

Edit its file in `agents/prompts`, or ask the coding assistant to. Then all three must happen:

1. Check and rebuild: `npm run agents:fix`, then `npm run agents:build`
2. Run the tests: `npm run agents:test` (about 6 minutes)
3. Update the saved scheduled task, which keeps its own copy

If you edit a template in Notion, change its copy in `agents/templates` too.

## Do not

- Add a filter to a view named "Default view". Agents read through it and would miss records. Make a new view instead.
- Rename columns or choices in the databases. Agents use the exact names.
- Put passwords, keys or bank details in Notion or chat.
- Record money in Notion. Record it in Ledger.

## Where to find things

| Need                                   | Place                     |
| -------------------------------------- | ------------------------- |
| What is finished and what is open      | [Status](STATUS.md)       |
| Jobs, times and the access lock        | [Jobs](JOBS.md)           |
| Later upgrades and what justifies them | [Upgrades](UPGRADES.md)   |
| The full operating plan                | [Blueprint](BLUEPRINT.md) |
