# NexCove Ledger

Internal finance system for NexCove Technologies (Abuja): quotations, invoicing, online collection through Paystack, bank reconciliation, expenses with approvals, and a double-entry ledger with reports.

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

The seed is safe to run again. It always creates the chart of accounts, the bank accounts and opening FX rates. With `SEED_DEMO=true` and an empty client list, it also creates obviously fictional sample data: six clients, a converted quotation with milestones, invoices in every state, a simulated Paystack payment and settlement, expenses in every state, and three unmatched bank lines to reconcile. Demo users `partner@example.com`, `finance@example.com` and `staff@example.com` share the password `Demo-Pass-2026`. Set `SEED_DEMO=false` for a real installation.

## Scripts

| Command | What it does |
| --- | --- |
| `npm run build` | `prisma generate`, `nest build`, `next build` |
| `npm run typecheck` | `tsc --noEmit` in both apps |
| `npm run test:e2e` | Boots the built API on a random port and runs the 12 acceptance checks. **It writes to the database in `DATABASE_URL`**: point it at a fresh, seeded database. |
| `npm run smoke` | The same checks against an API that is already running (`API_URL`, default `http://localhost:4000`) |

## Paystack (test mode)

1. Create a Paystack account and stay in **Test mode**.
2. Copy the test keys from **Settings → API Keys & Webhooks** into `apps/api/.env`:
   `PAYSTACK_SECRET_KEY=sk_test_…` and `PAYSTACK_PUBLIC_KEY=pk_test_…`.
   Placeholder keys (`sk_test_xxx…`) are treated as "not connected": card payment is hidden on the payment page and bank transfer still works.
3. Set the webhook URL on the same page to

   ```
   https://<your public API URL>/webhooks/paystack
   ```

4. Issue an invoice, open it, choose **Generate payment link**, then **Open as client**. Use Paystack's test cards (for example `4084 0840 8408 4081`, any future expiry, CVV `408`, PIN `0000`, OTP `123456`).

Payments are only booked from the signed webhook or a server-side verification call to Paystack. The browser redirect back to `/pay/[token]/complete` never marks anything paid: that page polls the API's verify endpoint every 4 seconds for about a minute. Each charge is booked once (webhook events are de-duplicated on `event:reference`, and payments are unique on the provider reference).

Webhook signatures (HMAC-SHA512 of the raw body with your secret key) are checked when `PAYSTACK_VERIFY_WEBHOOKS=true`. Only set it to `false` for local scripted tests; the Settings → Payments screen shows a red warning while it is off.

Card payments land in **1150 Paystack clearing**, net of fees, with the fee in **5900**. When Paystack pays out, select the lines under **Transactions → Awaiting settlement → Record settlement for these** to move the money to 1100.

Dedicated virtual accounts need DVA enabled on your Paystack business; in test mode use `PAYSTACK_DVA_PREFERRED_BANK=test-bank`.

### Receiving webhooks on your machine

Paystack must reach your API over HTTPS. Tunnel the local port and use the tunnel URL as the webhook URL:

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
- Receipts upload outside the web root (`UPLOAD_DIR`), PDF/JPG/PNG/WebP only, 10 MB maximum.
- Secrets live only in `.env` files, which git ignores. Commit only `.env.example`.

## Deployment

- **API + database**: any Node host with PostgreSQL 16 (Render, Railway, Fly.io, a VPS). Build with `npm run build -w apps/api`, run `npm run migrate -w apps/api` on each release, start with `node apps/api/dist/main.js`. Set every variable from `.env.example`, with `COOKIE_SECURE=true`, `WEB_ORIGIN` = the web app's URL and `PAY_PORTAL_URL` = its `/pay` URL (for example `https://pay.nexcove.ng` if you map a domain to it).
- **Web**: Vercel or any Node host. Set `API_URL` to the API's internal or public URL. Because the browser only talks to the web app's domain, no CORS set-up is needed.
- Point the Paystack webhook at the API's `/webhooks/paystack` and switch to live keys only after a full test-mode run.
- Replace the `[PLACEHOLDERS]` under Settings → Organisation and bank details before sending the first invoice. To use a raster logo on PDFs, set `BRAND_LOGO_PATH` (see `apps/web/public/brand/README.md`).

## Coming soon

Recurring invoices, automatic reminders, email delivery of documents, Flutterwave, automatic daily FX rates and email invitations are shown in the interface but not implemented.
