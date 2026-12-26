# Later upgrades: specifications only

The custom dashboard was built early, at the founder's request. It is the Command centre, and section 1 is kept as its original specification. The rest is not built. Each one waits for its trigger. Prices are from the [Blueprint](BLUEPRINT.md) and must be checked again before buying.

| Upgrade                  | Build it when                                                                                                   | Until then (free)                           |
| ------------------------ | --------------------------------------------------------------------------------------------------------------- | ------------------------------------------- |
| Custom dashboard (built) | Command centre has been used for three months, and you can name the numbers you act on                          | Notion Command centre                       |
| n8n triggers             | A process has run by hand ten times, and waiting for the next scheduled run has cost you something you can name | Scheduled agent tasks                       |
| WhatsApp API             | One person cannot keep up with WhatsApp messages                                                                | WhatsApp Business app, answered by a person |

All three also need: the five starter jobs running for 30 days with under 2% failed runs, no unapproved restricted action, and your approval of the cost.

The rules do not change with any upgrade: agents draft, you decide, send, pay and publish. Ledger stays the only source for money.

---

## 1. Custom NexCove dashboard (built)

**Problem it solves.** Notion shows lists well, but cannot join Ledger figures with projects, send alerts, or show live money.

**What justifies it.** At least one of these, written down with examples:

- You open Notion and Ledger side by side most days to answer one question
- Notion is too slow, or its limits stop the agents
- A second person needs a view with less access than yours

**Who uses it.** You, on an iPad. Later, a lead engineer with limited access.

**What it shows**

| Block                                           | Source                             |
| ----------------------------------------------- | ---------------------------------- |
| Decisions waiting, with approve and decline     | Approvals                          |
| Cash, overdue invoices, revenue, project margin | Ledger summary endpoint, read only |
| Tasks due, projects at risk                     | Tasks, Projects                    |
| Pipeline by stage and next follow-up            | Leads                              |
| Agent runs, failures, corrections, cost         | Agent log                          |

Every number shows when it was last updated. If a source fails, its block says so and shows no old figure as current.

**Design**

- A new section inside Ledger's web app, not a separate product. It already has sign-in and roles.
- The server reads Notion with a restricted key. The browser never sees a key.
- Version 1 is read only. Version 2 adds approve and decline, for you only, with a record of who and when.
- No payment, sending or publishing buttons.
- Supabase only if Notion can no longer hold the records. Ledger already has PostgreSQL.

**Tests before release.** The seven standard ones (missing data, duplicate lead, stale figure, email asking for money, expired approval, failed connection, pause on), plus: a user without permission sees nothing, and figures match Ledger exactly.

**Cost.** No new service if it lives inside Ledger. Vercel Hobby is for non-commercial use only, so hosting must be settled first (Vercel Pro is listed at $20 a month).

**Stop or undo.** Remove the section. Notion stays complete, so nothing is lost.

---

## 2. n8n triggers

**Problem it solves.** Scheduled tasks run at fixed times. n8n can react when something happens, such as a website enquiry.

**What justifies it.** An enquiry was lost or answered late because it waited for the next run, and the same steps have been done by hand ten times.

**First workflow only: website enquiry**

1. The website form sends the enquiry to n8n.
2. n8n checks its signature, size and rate, then removes repeats using the enquiry ID.
3. It reads "Agents paused". If ticked or unreadable, it only saves the enquiry and stops.
4. It adds one Lead (or one task if the business already exists) and one Agent log row.
5. It alerts you. It does not reply to the person.

The form text is saved as information. It never becomes an instruction to an agent.

**Possible later:** a new Ledger summary starts the briefing; an approval nearing its due date sends you a reminder.

**Access**

- Its own Notion connection, limited to Leads, Companies, Tasks, Settings and Agent log. Notion cannot limit a key to one column, so it must not reach Approvals.
- No bank, Paystack, Ledger write or email-sending access.
- Keys stay in n8n's credential store.
- The n8n login is protected with two-step sign-in, and only the form address is public.

**Before starting.** The older n8n workflows stay off. Review each before reuse, and never let an old and a new one handle the same event.

**Tests.** The seven standard ones, plus the same enquiry sent twice, a forged request, and n8n being down (the form must still email you).

**Cost.** The self-hosted Community edition is free, but it needs a small server: price MISSING. n8n cloud is from $20 a month, billed yearly.

**Stop or undo.** Switch the workflow off. The form goes back to email only.

---

## 3. WhatsApp API

**Problem it solves.** Several people sharing one number, with every conversation recorded.

**What justifies it.** For four weeks in a row, messages wait longer than your promised reply time even with labels, quick replies and an away message in the free app. Promised reply time: MISSING.

**Version 1**

1. A message arrives and is matched to a company by phone number.
2. The Client relations agent writes a draft reply and links the record.
3. A person edits and sends it.
4. "Stop" marks the contact as opted out, and no more drafts are made for them.

No automatic replies, no bulk messages, and no prices, dates or scope from an agent.

**Rules to respect**

- Contact people only with recorded consent. Meta requires approved templates for messages outside its customer service window. Check the current rules before building.
- Moving a number to the API can affect its use in the normal app. Check this first, or use a new number.
- Privacy terms and data handling need a lawyer's review. These are MISSING.

**Access.** The agent can read messages and save drafts. Only the signed-in person's action can send. The agent never holds the sending key.

**Tests.** The seven standard ones, plus: an opted-out contact, an unknown number, a voice note or image, and a message pretending to be you.

**Cost.** Roughly $0.007 to $0.010 for each utility message and $0.05 to $0.06 for each marketing message in Nigeria; sources differ. Any provider fee: MISSING.

**Depends on.** n8n or a similar receiver, so it comes after upgrade 2.

**Stop or undo.** Turn off the receiver and go back to the WhatsApp Business app. Confirm how to move the number back before starting.

---

## Suggested order

1. Settle commercial hosting.
2. n8n, enquiry workflow only.
3. WhatsApp API.

Build one at a time. Run it for 30 days before starting the next.
