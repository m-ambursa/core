# API

The server for Ledger and the Command centre. NestJS, Prisma and PostgreSQL.

Each feature has its own folder in `src`. The **controller** lists the web addresses and who may use them. The **service** does the work.

| Folder                   | What it does                                         |
| ------------------------ | ---------------------------------------------------- |
| `auth`, `users`          | Sign-in, two-step sign-in, people and roles          |
| `clients`, `projects`    | Client and project records                           |
| `quotations`, `invoices` | Documents, from draft to paid                        |
| `payments`               | Client payment pages and Bachs, the payment provider |
| `transactions`           | Bank lines and matching                              |
| `expenses`, `approvals`  | Spending and its approval                            |
| `ledger`, `reports`      | Journals, accounts and financial reports             |
| `finance-summary`        | The daily figures sent to Notion                     |
| `command-centre`         | The founder's home screen, Notion and Telegram       |
| `pdf`                    | Invoice, quotation and receipt files                 |
| `settings`, `audit`      | Settings and the record of every change              |
| `core`                   | Services shared by all of these                      |
| `common`                 | Small helpers: money, dates, role checks             |

## Rules for changes

- Every money change posts a balanced journal in the same database transaction. See [Accounting](../../docs/ACCOUNTING.md).
- Every change writes an audit log line.
- Every address needs a sign-in unless it is marked `@Public()`. Set who may use it with `@Roles()`.
- Settings come from `src/config.ts`. Add new ones to `.env.example`.
