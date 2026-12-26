# Getting started

How to run the whole project on your own computer.

## You need

- Node.js 20 or later (22 recommended)
- PostgreSQL 16 (Docker Compose file included)

## Set it up

```bash
npm install

# 1. Database
npm run db:up                       # starts postgres:16 with user/db "nexcove"

# 2. Environment
cp apps/api/.env.example apps/api/.env
cp apps/web/.env.example apps/web/.env.local
#   edit apps/api/.env: set JWT_SECRET (32+ random characters) and SEED_FOUNDER_PASSWORD

# 3. Schema and seed data
npm run db:migrate
npm run db:seed

# 4. Run
npm run dev:api                     # http://localhost:4000
npm run dev:web                     # http://localhost:3000
```

Sign in as the Founder with `SEED_FOUNDER_EMAIL` / `SEED_FOUNDER_PASSWORD`. Management roles are asked to set up an authenticator app (TOTP) on first sign-in.

The seed is safe to run again. It always creates the chart of accounts, the bank accounts and opening FX rates. With `SEED_DEMO=true` and an empty client list, it also creates obviously fictional sample data: six clients, a converted quotation with milestones, invoices in every state, a simulated Bachs payment and payout, expenses in every state, and three unmatched bank lines to reconcile. Demo users `partner@example.com`, `finance@example.com` and `staff@example.com` share the password `Demo-Pass-2026`. Set `SEED_DEMO=false` for a real installation.

## Commands

Run these from the main folder.

| Command                                 | What it does                                                                                          |
| --------------------------------------- | ----------------------------------------------------------------------------------------------------- |
| `npm run dev:api` and `npm run dev:web` | Start the server and the website for development                                                      |
| `npm run build`                         | Build both                                                                                            |
| `npm run check`                         | Check types, formatting and the agent prompts. Run it before every commit                             |
| `npm run format`                        | Tidy the formatting                                                                                   |
| `npm run test:api`                      | 13 money tests. **Needs a fresh, seeded database, because it writes to it**                           |
| `npm run test:finance`                  | Daily finance summary tests. Needs another fresh database, which it leaves read-only                  |
| `npm run test:command`                  | Command centre and Telegram tests. Needs another fresh database                                       |
| `npm run smoke`                         | The money tests against a server that is already running (`API_URL`, default `http://localhost:4000`) |
| `npm run agents:check`                  | Check every agent prompt                                                                              |
| `npm run agents:build`                  | Write the text of each scheduled job to `agents/jobs/generated`                                       |
| `npm run agents:test`                   | Test the agents with made-up records. Uses your AI plan and takes about 6 minutes                     |

Build the API before running its tests: `npm run build -w apps/api`. Never point a test at the live database.
