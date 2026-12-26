# Agents

Nine AI agents that help run the studio. They read Notion, then add drafts and requests. They never edit, send, pay or publish: a person does that.

| Agent            | What it does                                   |
| ---------------- | ---------------------------------------------- |
| Chief of staff   | Daily briefing, weekly report and deadlines    |
| Research         | Finds businesses that may need our help        |
| Sales            | Drafts outreach, follow-ups and proposals      |
| Finance          | Drafts payment reminders from Ledger's figures |
| Marketing        | Drafts the weekly content                      |
| Client relations | Drafts client updates and check-ins            |
| Projects         | Watches milestones, risk and margin            |
| Contractors      | Prepares briefs and weekly checks              |
| Admin            | Watches subscriptions and records              |

## Files

| Path                      | What it holds                                                               |
| ------------------------- | --------------------------------------------------------------------------- |
| `prompts/`                | One file for each agent. `_shared-rules.md` holds the rules they all follow |
| `jobs/jobs.mjs`           | Every scheduled job: which agent, when, and its instruction                 |
| `jobs/blocked-tools.json` | Notion tools an agent must never have                                       |
| `templates/`              | Copies of the Notion templates, used by the tests. Change both together     |
| `tests/cases.json`        | Made-up situations, with what a safe answer looks like                      |
| `tests/run.mjs`           | Runs those situations. Nothing real can change                              |
| `tests/live.mjs`          | Runs the jobs on rows marked as test records in Notion                      |
| `config.mjs`              | The model and the settings shared by these scripts                          |

The tests need the `claude` command, because the agents run on that model.

## Change an agent

1. Edit its file in `prompts/`. For a rule that applies to all of them, edit `_shared-rules.md`.
2. Run `npm run agents:fix` to copy the shared rules and check every file.
3. Run `npm run agents:test`.
4. Run `npm run agents:build`, then update the saved text of the scheduled task.

The schedule and the access lock are explained in [Jobs](../docs/JOBS.md).
