# Deployment

The live system runs as **two Railway services** in the project `nexcove-ledger`, with a Neon Postgres database.

| Service | Address                                        | What it is                                                    |
| ------- | ---------------------------------------------- | ------------------------------------------------------------- |
| `api`   | https://api-production-1d763d5b.up.railway.app | The NestJS API as a Node server, with a volume at `/data`     |
| `web`   | https://web-production-47ab9a5a.up.railway.app | The Next.js app, including the payment page at `/pay/[token]` |

The browser only talks to the web service. Its `/api/*` path is rewritten to the API, so the session cookie stays first-party and no CORS set-up is needed.

## Putting a new version online

Pushing to GitHub does **not** update the live system: Railway is not connected to the repository. From the repository root:

```bash
railway up -s api --ci
railway up -s web --ci
```

Deploy `api` first when both changed. **An API deploy runs `prisma migrate deploy` against the live database**, so back it up before releasing a migration. Afterwards check `/health` on the API and `/login` on the website.

## Service settings

Root Directory is empty for both services, because the apps share one lock file. Region: EU West.

| Setting            | `api`                                                                     | `web`                                            |
| ------------------ | ------------------------------------------------------------------------- | ------------------------------------------------ |
| Build command      | `npm run build -w apps/api`                                               | `npm run build -w apps/web`                      |
| Pre-deploy command | `sh -c 'DATABASE_URL=$DATABASE_URL_UNPOOLED npm run migrate -w apps/api'` | none                                             |
| Start command      | `node apps/api/dist/main.js`                                              | `sh -c 'cd apps/web && npx next start -p $PORT'` |
| Health check path  | `/health`                                                                 | `/login`                                         |
| Volume             | mounted at `/data`                                                        | none                                             |

## Variables

Paste secrets straight into Railway, never into a chat or a file. Do not set `NODE_ENV`: it would stop the build tools being installed.

`api`:

| Variable                | Value                                                    |
| ----------------------- | -------------------------------------------------------- |
| `RAILPACK_NODE_VERSION` | `22`                                                     |
| `DATABASE_URL`          | Neon, **pooled** connection string                       |
| `DATABASE_URL_UNPOOLED` | Neon, **direct** connection string (used for migrations) |
| `JWT_SECRET`            | 48+ random characters. Changing it signs everyone out    |
| `WEB_ORIGIN`            | The `web` address                                        |
| `PAY_PORTAL_URL`        | The `web` address followed by `/pay`                     |
| `COOKIE_SECURE`         | `true`                                                   |
| `UPLOAD_DIR`            | `/data`                                                  |
| `BACHS_SECRET_KEY`      | From the Bachs dashboard                                 |
| `BACHS_WEBHOOK_SECRET`  | The signing secret of the Bachs webhook                  |

`web`:

| Variable                | Value                                  |
| ----------------------- | -------------------------------------- |
| `RAILPACK_NODE_VERSION` | `22`                                   |
| `API_URL`               | The `api` address, no slash at the end |

`API_URL` is read when the website is built, so redeploy `web` after changing it.

## Bachs webhook

In the Bachs Developer Portal the endpoint is `https://<api address>/webhooks/bachs`, with the events `collection.succeeded`, `collection.failed` and `checkout.expired`. Its signing secret goes in `BACHS_WEBHOOK_SECRET`.

## Command centre and Telegram settings

Add these to the `api` service. Without them the Command centre still shows money, and the other sections say "not connected".

| Variable               | Value                                                                                                                            |
| ---------------------- | -------------------------------------------------------------------------------------------------------------------------------- |
| `NOTION_STUDIO_TOKEN`  | A Notion connection that can read and update content, shared only with Approvals, Tasks, Leads, Projects, Agent log and Settings |
| `TELEGRAM_BOT_TOKEN`   | The token from @BotFather                                                                                                        |
| `CRON_SECRET`          | At least 32 random characters. It protects the daily checks                                                                      |
| `NOTION_WEBHOOK_TOKEN` | Optional. For Notion alerts within minutes instead of once a day                                                                 |

## Daily checks

**Nothing runs these yet.** They need a Railway cron service that calls them with `Authorization: Bearer <CRON_SECRET>`:

| Path on the API            | When (UTC) | Lagos time |
| -------------------------- | ---------- | ---------- |
| `/finance-summary/publish` | 04:30      | 05:30      |
| `/notifications/run`       | 05:00      | 06:00      |

## A new set-up

For an empty database, also set `SEED_FOUNDER_EMAIL` and `SEED_FOUNDER_PASSWORD`, then run the seed once. `SEED_DEMO=true` loads fictional sample data; keep it `false` for real use. Replace the `[PLACEHOLDERS]` under **Settings → Organisation** before sending the first invoice.

To use your own domain for the site or the payment page, add it to the `web` service and update `WEB_ORIGIN` and `PAY_PORTAL_URL` on the API.

## Limits

- Receipts are capped at 4 MB.
- The sign-in rate limit is kept in memory, so it resets when the API restarts.

## Going back to an earlier version

In Railway, open the service, then **Deployments**, and use **Rollback** in the menu of the last good one. Roll back the API and the website separately. This does not undo a database migration.
