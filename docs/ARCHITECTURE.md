# How the project fits together

```mermaid
flowchart LR
  founder([Founder]) --> web[Website<br/>apps/web]
  client([Client]) -->|payment link| web
  web --> api[API<br/>apps/api]
  api --> db[(PostgreSQL<br/>all money records)]
  api <-->|online payments| bachs[Bachs]
  api <-->|decisions, tasks, leads| notion[(Notion<br/>Studio HQ)]
  api -->|alerts only| telegram[Telegram]
  api -->|daily figures| notion
  agents[AI agents<br/>agents/] -->|add drafts and requests| notion
```

## Two sources of truth

- **Ledger's database** holds all money: quotations, invoices, payments, expenses and journals.
- **Notion** holds the studio's work: approvals, tasks, leads, projects and agent runs.

Nothing is copied between them by hand, except record numbers such as `PRJ-0001`, which link a Notion record to Ledger.

## What happens when an agent wants something done

1. A scheduled agent reads Notion and adds a request to **Approvals**.
2. The API shows it in the Command centre and sends a Telegram alert.
3. The founder approves, declines or asks for changes. Approval is refused if the request expired, changed or has gaps.
4. A person carries out the approved action. The agents have no tool to pay, send or publish.

## Command centre

`/command-centre` is the founder's home screen: decisions, tasks, agents, money, projects and leads. Only the Founder role can open it. Money comes from this database; everything else is read from the Studio HQ lists in Notion by the API, with `NOTION_STUDIO_TOKEN`, which the browser never receives. It can record a decision, finish a task, update a lead and switch the agents' pause on or off. It cannot pay, send to a client or publish.

**Telegram.** With `TELEGRAM_BOT_TOKEN` set, the founder connects one private chat from **Notifications**. New items are sent once each: straight after a change in Ledger, when Notion calls `POST /notifications/notion` (signed with `NOTION_WEBHOOK_TOKEN`), and once a day through `GET /notifications/run` (needs `CRON_SECRET`). Telegram can only receive; nothing can be approved from it.

## Where the code is

| Folder                   | What it holds                                                                                     |
| ------------------------ | ------------------------------------------------------------------------------------------------- |
| `apps/api/src/<feature>` | One folder for each feature. The controller lists the web addresses and the service does the work |
| `apps/api/src/core`      | Shared services: database, journals, audit log, exchange rates, settings                          |
| `apps/api/src/common`    | Small helpers: money, dates, sign-in and role checks                                              |
| `apps/api/prisma`        | Database tables, changes to them and sample data                                                  |
| `apps/web/app`           | One folder for each page. `(app)` needs a sign-in; `pay` is for clients                           |
| `apps/web/components`    | Parts shared by pages                                                                             |
| `apps/web/lib`           | Helpers without a screen: API calls, formatting, roles                                            |
| `agents/prompts`         | One instruction file for each agent                                                               |
| `agents/jobs`            | What runs, when, and which tools are blocked                                                      |
| `agents/tests`           | Tests for the agents                                                                              |
