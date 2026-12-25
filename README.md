# NexCove Ledger

Internal finance system for NexCove Technologies (Abuja): quotations, invoicing, online collection through Bachs, bank reconciliation, expenses with approvals, and a double-entry ledger with reports.

```
apps/api   NestJS 11 + Prisma 6 + PostgreSQL 16   (port 4000)
apps/web   Next.js 15 App Router + React 19        (port 3000)
```

The web app calls the API through its own `/api/*` path (a Next.js rewrite to `API_URL`), so the session cookie stays first-party. The client payment page lives at `/pay/[token]` in the same web app.

## Requirements

- Node.js 20 or later (22 recommended)
- PostgreSQL 16 (Docker Compose file included)

## Setup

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

## Scripts

| Command | What it does |
| --- | --- |
| `npm run build` | `prisma generate`, `nest build`, `next build` |
| `npm run typecheck` | `tsc --noEmit` in both apps |
| `npm run test:e2e` | Boots the built API on a random port and runs the 12 acceptance checks. **It writes to the database in `DATABASE_URL`**: point it at a fresh, seeded database. |
| `npm run smoke` | The same checks against an API that is already running (`API_URL`, default `http://localhost:4000`) |

## Daily finance summary

`GET /reports/finance-summary` (management roles) returns cash, revenue, expenses, unpaid invoices, a 13-week forecast and project margin, with the time it was made. It only reads.

Once a day at 04:30 UTC the scheduler calls `/finance-summary/publish`, which adds the summary as one new page in Notion. It is off (404) until `CRON_SECRET`, `NOTION_FINANCE_TOKEN` and `NOTION_FINANCE_PAGE_ID` are all set, and it refuses to publish while Ledger holds the sample data. The forecast is an estimate; its assumptions are listed with it.

`npm run test:finance` checks it. Use a fresh, seeded, local database: the test leaves that database read-only.

## Bachs (sandbox)

Online collection runs through [Bachs](https://docs.bachs.io). Build against the sandbox first; going live is a key swap.

1. In the Bachs dashboard, switch to the **sandbox**, open **Developer Portal → API keys** and create a secret key with the **View payments** and **Create & charge** scopes (`payments:read`, `payments:write`). Put it in `apps/api/.env` as `BACHS_SECRET_KEY=sk_sandbox_…`.
   A `sk_sandbox_` key talks to `https://sandbox-api.bachs.io` and a `sk_live_` key to `https://api.bachs.io`. Placeholder keys (`sk_sandbox_xxx…`) are treated as "not connected": online payment is hidden on the payment page and bank transfer still works.
2. Under **Developer Portal → Webhooks**, add an endpoint:

   ```
   https://<your public API URL>/webhooks/bachs
   ```

   Subscribe it to `collection.succeeded`, `collection.failed` and `checkout.expired`, then copy its signing secret into `BACHS_WEBHOOK_SECRET`.
3. Issue an invoice, open it, choose **Generate payment link**, then **Open as client** and pick **Pay online**. The client is sent to Bachs' hosted checkout, which offers the card, bank transfer and OPay options your Bachs account has enabled, and comes back to `/pay/[token]/complete`. Bachs refuses `localhost` return addresses, even in the sandbox, so `PAY_PORTAL_URL` must be a public address (see the tunnel below).

Payments are only booked from a signed webhook or a server-side read of the checkout session. The browser redirect never marks anything paid: the complete page polls the API's verify endpoint every 4 seconds for about a minute. Each payment is booked once (webhook events are de-duplicated on the Bachs event `id`, and payments are unique on our reference).

Webhook signatures are always checked: HMAC-SHA256 of `"{timestamp}.{raw body}"` with the endpoint's signing secret, from `X-Bachs-Signature-V2` (or the older `X-Bachs-Timestamp` and `X-Bachs-Signature`). Deliveries more than five minutes old are refused, and so is everything when `BACHS_WEBHOOK_SECRET` is empty. During a secret rotation any of the signatures Bachs sends is accepted.

Money from Bachs lands in **1150 Bachs clearing**, net of the processing fee (when you bear it), with the fee in **5900**. When Bachs pays out, select the lines under **Transactions → Awaiting settlement → Record settlement for these** to move the money to 1100.

**Collection account.** Bachs issues one permanent NGN virtual account per business, not one per client. When the **Virtual account** method is on a payment link, the payment page shows that account and asks the client to put the invoice number in the transfer narration. A deposit whose narration names exactly one open NGN invoice is applied to it automatically; anything else is posted to suspense (1190) and waits in **Reconciliation**. Turning on virtual accounts in Bachs needs a representative's name and BVN; until then the method is hidden.

Online payment is offered for NGN invoices only. USD and GBP invoices are paid by bank transfer.

### Receiving webhooks on your machine

Bachs must reach your API over HTTPS. Tunnel the local port and use the tunnel URL as the webhook URL:

```bash
cloudflared tunnel --url http://localhost:4000
# or
ngrok http 4000
```

Set `PAY_PORTAL_URL` to the public address of the web app's `/pay` path if clients will open links from other devices.

## Roles

| Role | Access |
| --- | --- |
| Founder / Studio Lead | Everything, including settings, people, period locks, and approvals above the threshold |
| Business Partner | Clients, quotations, invoices and reports; no money movements |
| Finance Admin | Payments, reconciliation, expenses, manual journals, approvals up to the threshold |
| Staff | Own expenses and project list only |

Roles are enforced by the API on every request (the user is re-read each time, so a role change or deactivation applies at once).

## Command centre

`/command-centre` is the founder's home screen: decisions, tasks, agents, money, projects and leads. Only the Founder role can open it. Money comes from this database; everything else is read from the Studio HQ lists in Notion by the API, with `NOTION_STUDIO_TOKEN`, which the browser never receives. It can record a decision, finish a task, update a lead and switch the agents' pause on or off. It cannot pay, send to a client or publish.

**Telegram.** With `TELEGRAM_BOT_TOKEN` set, the founder connects one private chat from **Notifications**. New items are sent once each: straight after a change in Ledger, when Notion calls `POST /notifications/notion` (signed with `NOTION_WEBHOOK_TOKEN`), and once a day through `GET /notifications/run` (needs `CRON_SECRET`). Telegram can only receive; nothing can be approved from it.

Test with `npm run test:command -w apps/api` against a freshly seeded local database.

## Accounting rules

- Every money change posts a balanced journal (Dr = Cr) inside the same database transaction as the document. Amounts are `Decimal(18,2)`, rounded half-up.
- Foreign-currency invoices are booked at the rate on the issue date; receipts relieve receivables at that rate and the difference goes to **4900 FX gain/loss**.
- Unknown gateway receipts go to **1190 suspense** until matched.
- Locked periods refuse postings, edits and reversals dated inside them. Only manual journals can be reversed directly; everything else is corrected from its source document (void the invoice, and so on).
- Every state change writes an audit log entry with a plain-English sentence (Team → Audit log).

## Security notes

- Session: `nc_token`, httpOnly, SameSite=Lax, 8 hours; set `COOKIE_SECURE=true` behind HTTPS.
- Passwords use bcrypt (cost 12); sign-in is rate-limited; TOTP is required for management roles.
- Payment link tokens are 128-bit random values.
- Receipts are PDF/JPG/PNG/WebP only, 4 MB maximum. They are stored in a private Vercel Blob store when `BLOB_READ_WRITE_TOKEN` is set, otherwise on disk under `UPLOAD_DIR`, outside the web root.
- Secrets live only in `.env` files, which git ignores. Commit only `.env.example`.

## Deployment on Vercel

The repository deploys as **two Vercel projects** from the same Git repository, plus a Neon Postgres database and a private Blob store.

| Project | Root Directory | What it is |
| --- | --- | --- |
| `nexcove-ledger-api` | `apps/api` | The NestJS API as one Node.js function (`api/index.js` loads the compiled `dist/`; `vercel.json` routes every path to it) |
| `nexcove-ledger-web` | `apps/web` | The Next.js app, including the payment page at `/pay/[token]` |

The browser only talks to the web project. Its `/api/*` path is rewritten to the API project, so the session cookie stays first-party and no CORS set-up is needed.

### 1. API project

1. In Vercel, **Add New → Project**, import this repository, set **Root Directory** to `apps/api`. Leave the framework as "Other"; `vercel.json` sets the build command (`npm run vercel-build`).
2. **Storage → Create → Neon (Postgres)** and connect it to this project. This adds `DATABASE_URL` (pooled) and `DATABASE_URL_UNPOOLED` (used for migrations).
3. **Storage → Create → Blob**, choose **private**, and connect it. This adds `BLOB_READ_WRITE_TOKEN`; receipts are then stored there.
4. Add environment variables (Production):

   | Variable | Value |
   | --- | --- |
   | `JWT_SECRET` | 48+ random characters |
   | `WEB_ORIGIN` | the web project's URL, e.g. `https://nexcove-ledger-web.vercel.app` |
   | `PAY_PORTAL_URL` | the web URL followed by `/pay` |
   | `COOKIE_SECURE` | `true` |
   | `BACHS_SECRET_KEY` | a `sk_sandbox_` key first, `sk_live_` when verified |
   | `BACHS_WEBHOOK_SECRET` | the webhook endpoint's signing secret |
   | `SEED_FOUNDER_EMAIL`, `SEED_FOUNDER_PASSWORD` | the first Founder account |
   | `SEED_ON_DEPLOY` | `true` for the first deployment, then `false` |
   | `SEED_DEMO` | `true` to load the fictional sample data, `false` for real use |

5. Deploy. Production builds run `prisma migrate deploy` (and the seed when `SEED_ON_DEPLOY=true`) before compiling. Previews skip migrations unless `MIGRATE_ON_PREVIEW=true`. Check `https://<api>.vercel.app/health`.

### 2. Web project

1. **Add New → Project**, same repository, **Root Directory** `apps/web` (Next.js is detected).
2. Set `API_URL` to the API project's production URL (no trailing slash). The build fails without it, because the rewrite is fixed at build time: redeploy the web project if the API URL changes.
3. Deploy and sign in with the Founder account.

### 3. After the first deploy

- In the API project, set `SEED_ON_DEPLOY=false`.
- In the Bachs Developer Portal, add the webhook endpoint `https://<api project URL>/webhooks/bachs` (events `collection.succeeded`, `collection.failed`, `checkout.expired`) and put its signing secret in `BACHS_WEBHOOK_SECRET`.
- Replace the `[PLACEHOLDERS]` under Settings → Organisation and bank details before sending the first invoice.
- To use your own domain for the payment page (for example `pay.nexcove.ng`), add it to the web project and update `PAY_PORTAL_URL` and `WEB_ORIGIN` in the API project.

### Notes and limits on Vercel

- Receipts are capped at 4 MB because Vercel functions accept request bodies up to 4.5 MB.
- The sign-in rate limit is kept in each function instance's memory, so it is per instance rather than global.
- Functions run in one region; put the Neon database in the same region as the API project (Settings → Functions → Region).
- Both projects pin Node.js 22 (`engines` in each `package.json`).

### Other hosts

The API also runs as a normal Node server (`node apps/api/dist/main.js`, after `npm run build -w apps/api` and `npm run migrate -w apps/api`) on any host with PostgreSQL 16. Receipts then go to `UPLOAD_DIR` unless `BLOB_READ_WRITE_TOKEN` is set.

## Coming soon

Recurring invoices, automatic reminders, email delivery of documents, Flutterwave, automatic daily FX rates and email invitations are shown in the interface but not implemented.
