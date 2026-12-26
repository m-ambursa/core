# Deployment

The repository deploys as **two Vercel projects** from the same Git repository, plus a Neon Postgres database and a private Blob store.

| Project              | Root Directory | What it is                                                                                                                |
| -------------------- | -------------- | ------------------------------------------------------------------------------------------------------------------------- |
| `nexcove-ledger-api` | `apps/api`     | The NestJS API as one Node.js function (`api/index.js` loads the compiled `dist/`; `vercel.json` routes every path to it) |
| `nexcove-ledger-web` | `apps/web`     | The Next.js app, including the payment page at `/pay/[token]`                                                             |

The browser only talks to the web project. Its `/api/*` path is rewritten to the API project, so the session cookie stays first-party and no CORS set-up is needed.

## 1. API project

1. In Vercel, **Add New → Project**, import this repository, set **Root Directory** to `apps/api`. Leave the framework as "Other"; `vercel.json` sets the build command (`npm run vercel-build`).
2. **Storage → Create → Neon (Postgres)** and connect it to this project. This adds `DATABASE_URL` (pooled) and `DATABASE_URL_UNPOOLED` (used for migrations).
3. **Storage → Create → Blob**, choose **private**, and connect it. This adds `BLOB_READ_WRITE_TOKEN`; receipts are then stored there.
4. Add environment variables (Production):

   | Variable                                      | Value                                                               |
   | --------------------------------------------- | ------------------------------------------------------------------- |
   | `JWT_SECRET`                                  | 48+ random characters                                               |
   | `WEB_ORIGIN`                                  | the web project's URL, e.g. `https://nexcove-ledger-web.vercel.app` |
   | `PAY_PORTAL_URL`                              | the web URL followed by `/pay`                                      |
   | `COOKIE_SECURE`                               | `true`                                                              |
   | `BACHS_SECRET_KEY`                            | a `sk_sandbox_` key first, `sk_live_` when verified                 |
   | `BACHS_WEBHOOK_SECRET`                        | the webhook endpoint's signing secret                               |
   | `SEED_FOUNDER_EMAIL`, `SEED_FOUNDER_PASSWORD` | the first Founder account                                           |
   | `SEED_ON_DEPLOY`                              | `true` for the first deployment, then `false`                       |
   | `SEED_DEMO`                                   | `true` to load the fictional sample data, `false` for real use      |

5. Deploy. Production builds run `prisma migrate deploy` (and the seed when `SEED_ON_DEPLOY=true`) before compiling. Previews skip migrations unless `MIGRATE_ON_PREVIEW=true`. Check `https://<api>.vercel.app/health`.

## 2. Web project

1. **Add New → Project**, same repository, **Root Directory** `apps/web` (Next.js is detected).
2. Set `API_URL` to the API project's production URL (no trailing slash). The build fails without it, because the rewrite is fixed at build time: redeploy the web project if the API URL changes.
3. Deploy and sign in with the Founder account.

## 3. After the first deploy

- In the API project, set `SEED_ON_DEPLOY=false`.
- In the Bachs Developer Portal, add the webhook endpoint `https://<api project URL>/webhooks/bachs` (events `collection.succeeded`, `collection.failed`, `checkout.expired`) and put its signing secret in `BACHS_WEBHOOK_SECRET`.
- Replace the `[PLACEHOLDERS]` under Settings → Organisation and bank details before sending the first invoice.
- To use your own domain for the payment page (for example `pay.nexcove.ng`), add it to the web project and update `PAY_PORTAL_URL` and `WEB_ORIGIN` in the API project.

## Notes and limits on Vercel

- Receipts are capped at 4 MB because Vercel functions accept request bodies up to 4.5 MB.
- The sign-in rate limit is kept in each function instance's memory, so it is per instance rather than global.
- Functions run in one region; put the Neon database in the same region as the API project (Settings → Functions → Region).
- Both projects pin Node.js 22 (`engines` in each `package.json`).

## Other hosts

The API also runs as a normal Node server (`node apps/api/dist/main.js`, after `npm run build -w apps/api` and `npm run migrate -w apps/api`) on any host with PostgreSQL 16. Receipts then go to `UPLOAD_DIR` unless `BLOB_READ_WRITE_TOKEN` is set.

## Command centre and Telegram settings

Add these to the **API** project, for Production, and mark each one as sensitive. Without them the Command centre still shows money, and the other sections say "not connected".

| Variable               | Value                                                                                                                            |
| ---------------------- | -------------------------------------------------------------------------------------------------------------------------------- |
| `NOTION_STUDIO_TOKEN`  | A Notion connection that can read and update content, shared only with Approvals, Tasks, Leads, Projects, Agent log and Settings |
| `TELEGRAM_BOT_TOKEN`   | The token from @BotFather                                                                                                        |
| `CRON_SECRET`          | At least 32 random characters. It turns on the daily checks                                                                      |
| `NOTION_WEBHOOK_TOKEN` | Optional. For Notion alerts within minutes instead of once a day                                                                 |

Redeploy the API after changing a setting.

## Going back to an earlier version

In Vercel, open the project, then **Deployments**, choose the last good one and use **Instant Rollback**. Roll back the API and the website separately.
