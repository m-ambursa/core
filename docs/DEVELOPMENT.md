# Development

How to work on this code: commands, how the parts fit, and the rules that are easy to break.

## What this is

NexCove's internal system: **Ledger** (quotes, invoices, payments, expenses, accounts), **NexCove Hardware** (catalogue, suppliers, sales, orders), the founder's **Command centre** and nine AI **agents**. npm workspaces: `apps/api` (NestJS 11, Prisma 6, PostgreSQL), `apps/web` (Next.js 15, React 19), and `agents/` (prompts and job definitions, not a service). Node 22.

## Rules that never change

- Ledger is the only source for money.
- Agents draft and ask. They never pay, send, publish, hire or set prices. No reply to a request means no.
- No keys, passwords or bank details in code, Notion or chat. The repository stays private.
- No new paid service without the founder's approval.

## Commands

Run from the repository root. Setup is in [Getting started](GETTING-STARTED.md).

**Which database a local run uses** (`apps/api/src/env.ts`): `DATABASE_URL` if set, else `apps/api/.env`, else `.env.local` from `neon deploy`, which points at the `main` branch of the Neon project `nexcove-ledger`. Tests never read `.env.local`. Migrations use `DATABASE_URL_UNPOOLED` when it is set.

```bash
npm install
npm run db:up && npm run db:migrate && npm run db:seed
npm run dev:api                  # :4000
npm run dev:web                  # :3000
npm run build                    # both apps
npm run check                    # types, Prettier, agent prompts. There is no linter. Run before committing
npm run format
npm run migrate:dev -w apps/api  # new migration after editing prisma/schema.prisma
```

### Tests

The API tests use `node:test`, boot the compiled app from `dist/`, and **write to whatever `DATABASE_URL` points at**. Build first. Each suite needs its own freshly migrated and seeded database with `SEED_DEMO=true`; the finance suite leaves its database read-only.

```bash
npm run build -w apps/api
npm run test:api                        # money flows (acceptance)
npm run test:finance                    # daily finance summary
npm run test:command                    # Command centre and Telegram
npm run test:hardware -w apps/api       # hardware sales (no root script)
```

A throwaway database for one suite (bash; `apps/api/.env` supplies the rest):

```bash
docker compose exec db createdb -U nexcove nexcove_test
export DATABASE_URL=postgresql://nexcove:nexcove@localhost:5432/nexcove_test
npm run db:migrate && npm run db:seed
```

Only the finance and command suites refuse a non-local database. Never point any test at the live one.

The test file is the unit to run. Steps inside a suite build on each other, so `--test-name-pattern` on a single later step fails. `scripts/acceptance.mjs` holds the acceptance steps, shared with `npm run smoke` (against an already running API). `npm run agents:test` runs the agents for real ([Agents](../agents/README.md)), takes about 6 minutes and spends plan usage.

## Architecture

**Request path.** The browser only calls the web app. `next.config.ts` rewrites `/api/*` to the API, which keeps the `nc_token` cookie first-party with no CORS. The rewrite is fixed at build time from `API_URL`. `middleware.ts` only checks that a cookie exists; the API is what enforces access.

**API layout.** One folder per feature in `apps/api/src`; controllers declare routes and roles, services do the work. There are no feature modules: every controller and service is registered in `app.module.ts`. `core/` is global (database, ledger, audit, counters, FX, settings). `createApp()` in `main.ts` is used by the local server, the Vercel function (`api/index.js`), the tests and, through `AppModule`, the seed scripts.

**Money.**

- Every money change posts a balanced journal through `LedgerService.post(..., tx)` in the same transaction as the document. Use `PrismaService.run(fn, tx)` so services join a caller's transaction.
- Use `Decimal` and the helpers in `common/money.ts`, never floats. Note that `isPositive()` is true for zero; use `greaterThan(0)`.
- Record numbers come from `CounterService.next(kind, tx)`, so a rollback releases them.
- Every state change writes an audit entry whose summary is a plain-English sentence.
- Locked periods refuse postings. Correct a document from its source (void, credit note) rather than editing journals.
- Posting rules, including the hardware deposit and delivery entries, are in `docs/ACCOUNTING.md`.

**Access.** Every route needs a sign-in unless `@Public()`. `@Roles()` restricts it, and the Founder always passes. `SALES`, `PROCUREMENT` and `VIEWER` are deny-by-default: a route without `@Roles` is closed to them unless marked `@AnyRole()`. Sales and Viewer must never receive supplier, cost or margin data, which includes history entries and payment fees, not just the obvious fields. The role lists in `common/decorators.ts` are mirrored by hand in `apps/web/lib/roles.ts`, including `allowedPath`.

**Validation** is global with `forbidNonWhitelisted`, so every accepted field must be declared on a DTO.

**Clients pay through Bachs only**, in naira. There is no manual bank transfer, and every hardware sale carries VAT whatever the client record says.

**Payments** are booked only from a signed Bachs webhook or a server-side read of the checkout session, never from the browser redirect. A payment link made before an order is delivered takes a deposit; after delivery the same link pays the invoice. See `docs/PAYMENTS.md`.

**Outside services** (Bachs, Notion, Telegram, SMTP) are each off until their settings exist. All settings are read in `src/config.ts`; add new ones to `apps/api/.env.example`. Tests replace Notion and Telegram with local stand-ins through `NOTION_BASE_URL` and `TELEGRAM_BASE_URL`.

**Two sources of truth.** PostgreSQL holds all money. Notion ("Studio HQ") holds approvals, tasks, leads, projects and agent runs; only record numbers such as `PRJ-0001` link them. The Command centre reads Notion server-side. `NotifyInterceptor` checks for Telegram alerts after writes to the paths in its `MONEY` regex, so a new money route outside those paths needs adding there.

**Public catalogue.** `hardware/public.controller.ts` serves the website under API-key auth; its description is in `hardware/openapi.ts`.

## Web conventions

- Load data with `useApi` (`lib/hooks.ts`); call the server with `lib/api.ts`, which handles an expired session with a sign-in popup and retries.
- Show every amount through `money` or `compact` (`lib/format.ts`), otherwise the hide-amounts button misses it.
- Signed-in pages live in `app/(app)` inside `components/Page.tsx`; `app/pay` is for clients. The design is black and white, in `app/globals.css`.
- PDFs cannot draw the naira sign: use `fmtPdf`.

## Agents

Edit `agents/prompts/<agent>.md`, or `_shared-rules.md` for all of them, then `npm run agents:fix`, `npm run agents:test` and `npm run agents:build`, and update the saved scheduled task. `check.mjs` requires fixed section headings and `State: OFF`. Text in `agents/templates` mirrors Notion templates, so change both. Scheduled tasks must block the tools in `jobs/blocked-tools.json` through `disallowed_tools` (`docs/JOBS.md`).

## Deployment

Two Vercel projects from this repository (roots `apps/api` and `apps/web`) with Neon Postgres. **A production API build runs `prisma migrate deploy` against the live database**, so back it up before releasing a migration. Previews skip migrations. Seeding is off in production (`SEED_ON_DEPLOY=false`). Roll back the API and web separately (`docs/DEPLOYMENT.md`). If a push to `main` starts no build (seen December 2026), create the deployments by hand.
