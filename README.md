# NexCove

Everything that runs NexCove Technologies, in one project: money, the founder's Command centre and the AI agents.

| Part               | What it does                                                                                         | Folder                              |
| ------------------ | ---------------------------------------------------------------------------------------------------- | ----------------------------------- |
| **Ledger**         | Quotations, invoices, online payments, expenses, bank matching and accounts                          | `apps/api`, `apps/web`              |
| **Command centre** | The founder's home screen: decisions, tasks, leads, projects, money and agents, with Telegram alerts | `apps/web/app/(app)/command-centre` |
| **Agents**         | Nine AI agents that research, draft and remind. A person always decides, sends and pays              | `agents`                            |
| **Guides**         | How everything works and how to run it                                                               | `docs`                              |

## Project map

```
nexcove/
├── apps/
│   ├── api/          Server: NestJS, Prisma and PostgreSQL
│   └── web/          Website: Next.js and React
├── agents/
│   ├── prompts/      One instruction file for each agent
│   ├── jobs/         The schedule and the blocked tools
│   ├── templates/    Proposals, updates, briefs and other drafts
│   └── tests/        Tests for the agents
├── docs/             Guides
└── scripts/          Checks for a running server
```

## Start it

You need Node.js 22 and Docker (or PostgreSQL 16).

```bash
npm install
npm run db:up
cp apps/api/.env.example apps/api/.env          # then set JWT_SECRET and SEED_FOUNDER_PASSWORD
cp apps/web/.env.example apps/web/.env.local
npm run db:migrate
npm run db:seed
npm run dev:api                                 # http://localhost:4000
npm run dev:web                                 # http://localhost:3000, in a second terminal
```

The full steps are in [Getting started](docs/GETTING-STARTED.md).

## Guides

| I want to                         | Read                                                                              |
| --------------------------------- | --------------------------------------------------------------------------------- |
| Run the business day to day       | [Runbook](docs/RUNBOOK.md)                                                        |
| Understand how the parts connect  | [Architecture](docs/ARCHITECTURE.md)                                              |
| Run or change the code            | [Getting started](docs/GETTING-STARTED.md) and [Development](docs/DEVELOPMENT.md) |
| Put a new version online          | [Deployment](docs/DEPLOYMENT.md)                                                  |
| Know the money rules              | [Accounting](docs/ACCOUNTING.md) and [Payments](docs/PAYMENTS.md)                 |
| Know who can do what              | [Security](docs/SECURITY.md)                                                      |
| Work with the agents              | [Agents](agents/README.md) and [Jobs](docs/JOBS.md)                               |
| See what is done and what is next | [Status](docs/STATUS.md) and [Upgrades](docs/UPGRADES.md)                         |
| Read the full business plan       | [Blueprint](docs/BLUEPRINT.md)                                                    |

## Rules that never change

1. Ledger is the only source for money.
2. Agents draft and ask. They never pay, send, publish, hire or set prices.
3. No reply to a request means no.
4. Keys and passwords never go into code, Notion or chat.
