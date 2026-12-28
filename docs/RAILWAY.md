# The move from Vercel to Railway and Neon

Status: **done** on 28 December 2026, with the items below still open. How the system is deployed now is in [Deployment](DEPLOYMENT.md).

| Part     | Before                       | Now                                                          |
| -------- | ---------------------------- | ------------------------------------------------------------ |
| API      | Vercel                       | Railway service `api`                                        |
| Website  | Vercel                       | Railway service `web`                                        |
| Database | Neon, managed through Vercel | Neon project `nexcove-ledger` in our own account (Frankfurt) |
| Receipts | Vercel Blob (none uploaded)  | A Railway volume on `api`                                    |

The two Vercel projects, `nexcove-ledger-api` and `nexcove-ledger-web`, are **paused**, not deleted. Any `vercel.app` link to them no longer works.

## Still open

1. Confirm the Bachs webhook points to the Railway API, then turn off the old endpoint.
2. Record one real payment on the new system.
3. Add the timer for the daily checks ([Deployment](DEPLOYMENT.md#daily-checks)).
4. After a week without problems, delete the paused Vercel projects. **Do not remove Vercel's Neon integration or storage: removing it deletes the old database, which is the backup.**

## Copying a database

`scripts/move-database.sh` copied the data. Put both **direct** connection strings in a file outside this folder, as `OLD_DATABASE_URL=...` and `NEW_DATABASE_URL=...`, then run:

```bash
bash scripts/move-database.sh /path/to/that-file
```

It only reads the old database, refuses to overwrite a new one that already has users, and compares row counts at the end. Delete the file afterwards.
