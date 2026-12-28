# Moving from Vercel to Railway and Neon

Status: **in progress**. The live site still runs on Vercel. The Railway project `nexcove-ledger` has both services deployed, with an empty database:

- `web`: https://web-production-47ab9a5a.up.railway.app
- `api`: https://api-production-1d763d5b.up.railway.app

Steps 1 and 2 are done except the Bachs and Notion secrets. The first deploy was uploaded with `railway up`, because Railway cannot read the GitHub repository yet.

| Part     | From                               | To                                                           |
| -------- | ---------------------------------- | ------------------------------------------------------------ |
| API      | Vercel                             | Railway service `api`                                        |
| Website  | Vercel                             | Railway service `web`                                        |
| Database | Neon, managed through Vercel       | Neon project `nexcove-ledger` in our own account (Frankfurt) |
| Receipts | Vercel Blob (none uploaded so far) | A Railway volume on `api`                                    |

## 1. Create the two services

In one Railway project, add **two services from the GitHub repository**, branch `main`. Leave **Root Directory** empty for both: the apps share one lock file. Choose the **EU West** region.

| Setting            | `api`                                                                     | `web`                                            |
| ------------------ | ------------------------------------------------------------------------- | ------------------------------------------------ |
| Build command      | `npm run build -w apps/api`                                               | `npm run build -w apps/web`                      |
| Pre-deploy command | `sh -c 'DATABASE_URL=$DATABASE_URL_UNPOOLED npm run migrate -w apps/api'` | none                                             |
| Start command      | `node apps/api/dist/main.js`                                              | `sh -c 'cd apps/web && npx next start -p $PORT'` |
| Health check path  | `/health`                                                                 | `/login`                                         |
| Volume             | mounted at `/data`                                                        | none                                             |

Then give each service a domain under **Settings → Networking**.

## 2. Variables

Paste secrets straight into Railway, never into a chat or a file in this folder. Do not set `NODE_ENV`: it would stop the build tools being installed.

`api`:

| Variable                | Value                                                         |
| ----------------------- | ------------------------------------------------------------- |
| `RAILPACK_NODE_VERSION` | `22`                                                          |
| `DATABASE_URL`          | New Neon database, **pooled** connection string               |
| `DATABASE_URL_UNPOOLED` | New Neon database, **direct** connection string               |
| `JWT_SECRET`            | A new value of 48+ random characters. Everyone signs in again |
| `WEB_ORIGIN`            | The `web` address                                             |
| `PAY_PORTAL_URL`        | The `web` address followed by `/pay`                          |
| `COOKIE_SECURE`         | `true`                                                        |
| `UPLOAD_DIR`            | `/data`                                                       |
| `BACHS_SECRET_KEY`      | As on Vercel (from the Bachs dashboard)                       |
| `BACHS_WEBHOOK_SECRET`  | From the new webhook endpoint, step 4                         |
| `NOTION_STUDIO_TOKEN`   | As on Vercel                                                  |

`web`:

| Variable                | Value                                  |
| ----------------------- | -------------------------------------- |
| `RAILPACK_NODE_VERSION` | `22`                                   |
| `API_URL`               | The `api` address, no slash at the end |

`API_URL` is read when the website is built, so redeploy `web` after changing it.

## 3. Copy the data

Do not use the old site from this point. Put both **direct** connection strings in a file outside this folder, as `OLD_DATABASE_URL=...` and `NEW_DATABASE_URL=...`, then run:

```bash
bash scripts/move-database.sh /path/to/that-file
```

It only reads the old database, refuses to overwrite a new one that already has users, and compares row counts at the end. Delete the file afterwards.

## 4. Switch over

1. Sign in on the Railway website and check the client, the invoice and **Settings**.
2. In Bachs, add the webhook `https://<api address>/webhooks/bachs` (events `collection.succeeded`, `collection.failed`, `checkout.expired`), put its secret in `BACHS_WEBHOOK_SECRET`, then turn off the old endpoint.
3. Make one small real payment.
4. Keep the Vercel projects for a week. **Do not remove Vercel's Neon integration or storage until then: removing it deletes the old database.**

The daily finance summary and alert checks were run by Vercel's scheduler. They are off today. Before turning them on, add a Railway cron service that calls them with `CRON_SECRET`.
