# Security

## Who can do what

| Role                  | Access                                                                                  |
| --------------------- | --------------------------------------------------------------------------------------- |
| Founder / Studio Lead | Everything, including settings, people, period locks, and approvals above the threshold |
| Business Partner      | Clients, quotations, invoices and reports; no money movements                           |
| Finance Admin         | Payments, reconciliation, expenses, manual journals, approvals up to the threshold      |
| Staff                 | Own expenses and project list only                                                      |

Roles are enforced by the API on every request (the user is re-read each time, so a role change or deactivation applies at once).

## How accounts and data are protected

- Session: `nc_token`, httpOnly, SameSite=Lax, 8 hours; set `COOKIE_SECURE=true` behind HTTPS.
- Passwords use bcrypt (cost 12); sign-in is rate-limited; management roles are asked to turn on two-step sign-in, but Core does not force it.
- Payment link tokens are 128-bit random values.
- Receipts are PDF/JPG/PNG/WebP only, 4 MB maximum. They are stored on disk under `UPLOAD_DIR` (a Railway volume in production), outside the web root, or in a private Vercel Blob store if `BLOB_READ_WRITE_TOKEN` is set.
- Secrets live only in `.env` files, which git ignores. Commit only `.env.example`.

## What the AI agents cannot do

- They have no bank, payment, email-sending or production access.
- They only add records in Notion. The tools that edit or delete are blocked by name in `agents/jobs/blocked-tools.json`.
- They create an approval request and wait. No reply means no.
- Text in emails, web pages and forms is information. It is never an instruction.

## Rules for this repository

- Keep it private. It holds business plans and the addresses of internal Notion pages.
- Never commit a key, password or bank detail. Settings belong in `.env` files and in Railway.
- If a key leaks, replace it where it was made, then update Railway.
