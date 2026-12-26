# Scheduled jobs

## The five starter jobs

All times are Africa/Lagos. `npm run agents:build` writes each prompt to `agents/jobs/generated`. Four of these tasks exist (1, 2, 3 and 5), all switched off, and "Agents paused" is ON.

| Job                  | Runs                    | Prompt to paste           |
| -------------------- | ----------------------- | ------------------------- |
| 1. Daily briefing    | Monday to Friday, 07:00 | `1-daily-briefing.txt`    |
| 2. Weekly prospects  | Monday, 09:00           | `2-weekly-prospects.txt`  |
| 3. Follow-up drafts  | Monday to Friday, 08:00 | `3-follow-ups.txt`        |
| 4. Payment reminders | Monday to Friday, 08:30 | `4-payment-reminders.txt` |
| 5. Weekly report     | Friday, 16:00           | `5-weekly-report.txt`     |

Job 4 has no invoices to read until the daily finance summary is switched on.

## The six department jobs (OFF)

No scheduled task exists for these yet. Create one only when its gate is met, so the saved text is current.

| Job                         | Department       | Runs                    | Prompt                    | Gate that turns it on                                                                 |
| --------------------------- | ---------------- | ----------------------- | ------------------------- | ------------------------------------------------------------------------------------- |
| 6. Weekly content batch     | Marketing        | Wednesday, 09:00        | `6-marketing-batch.txt`   | Three clients have paid, and every payment matches an invoice in Ledger               |
| 7. Weekly client updates    | Client relations | Friday, 10:00           | `7-client-updates.txt`    | Same as Marketing                                                                     |
| 8. Daily project check      | Projects         | Monday to Friday, 08:15 | `8-project-check.txt`     | Two enquiries a month come from content, and every active client gets a weekly update |
| 9. Weekly margin and risk   | Projects         | Friday, 15:00           | `9-project-margin.txt`    | Same as the daily project check                                                       |
| 10. Weekly contractor check | Contractors      | Monday, 10:00           | `10-contractor-check.txt` | Same as Projects, and a lawyer has reviewed the contractor contract                   |
| 11. Monthly admin check     | Admin            | Day 10, 09:00           | `11-admin-check.txt`      | Two projects have run with weekly margin and risk reports                             |

**Two switches in Settings.** "Agents paused" ticked stops everyone. "Department: [name]" unticked stops that department. Both are read by the agent, so they are instructions, not locks. The lock is the blocked tools list.

**To turn a department on:** check the gate, ask the coding assistant to create its locked task from this file, tick its "Department" row, then watch the first two runs.

## Setting them up

**Use this way: the coding assistant (Claude Code) creates them.** In a session opened on this project, say: "Create the NexCove scheduled tasks, locked, as described in docs/JOBS.md." Each task must have:

- Only the Notion connector
- Every tool in `agents/jobs/blocked-tools.json` blocked by name, through `disallowed_tools`, as `mcp__Notion__notion-[name]`
- The page-publishing tools blocked too: `mcp__claude-artifacts`
- The matching prompt, and the model named in `agents/config.mjs`

**Pasting a prompt into the Claude app yourself:** Scheduled tasks, New task, paste the prompt, set the time, and leave only Notion connected. Do not rely on this for live use. We have not confirmed that the app can block tools by name, and without the block an agent can edit approvals and the pause switch.

## What the lock does and does not do

|                          |                                                                                                                                                                                                 |
| ------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Proven, 25 December 2026 | With edit tools blocked by name, a cloud task could not change an approval. The system replied "No such tool available".                                                                        |
| Proven not to work       | The connector's `permitted_tools` setting. It was ignored.                                                                                                                                      |
| Still possible           | An agent can add new rows, including a wrong one. It has no tool to send, pay or publish, and a person carries out every approved action. Check who asked and why before acting on an approval. |
| Needs a monthly check    | If Notion adds a new editing tool, it is not blocked until its name is added to the list.                                                                                                       |

## After changing an agent file

```
npm run agents:fix
npm run agents:build
npm run agents:test
```

Then update the prompt in the scheduled task.
