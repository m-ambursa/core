# Accounting rules

The rules the money code must always follow.

- Every money change posts a balanced journal (Dr = Cr) inside the same database transaction as the document. Amounts are `Decimal(18,2)`, rounded half-up.
- Foreign-currency invoices are booked at the rate on the issue date; receipts relieve receivables at that rate and the difference goes to **4900 FX gain/loss**.
- Unknown gateway receipts go to **1190 suspense** until matched.
- Locked periods refuse postings, edits and reversals dated inside them. Only manual journals can be reversed directly; everything else is corrected from its source document (void the invoice, and so on).
- Every state change writes an audit log entry with a plain-English sentence (Team → Audit log).

## Daily finance summary

`GET /reports/finance-summary` (management roles) returns cash, revenue, expenses, unpaid invoices, a 13-week forecast and project margin, with the time it was made. It only reads.

Once a day at 04:30 UTC the scheduler calls `/finance-summary/publish`, which adds the summary as one new page in Notion. It is off (404) until `CRON_SECRET`, `NOTION_FINANCE_TOKEN` and `NOTION_FINANCE_PAGE_ID` are all set, and it refuses to publish while Ledger holds the sample data. The forecast is an estimate; its assumptions are listed with it.

## Hardware sales

| When                | Debit                                 | Credit                                   |
| ------------------- | ------------------------------------- | ---------------------------------------- |
| Deposit received    | Bank or Bachs balance (fee to 5900)   | 2200 Customer deposits, VAT part to 2310 |
| Goods bought        | 1170 Procurement in progress          | Bank, petty cash or 2100                 |
| Delivered (invoice) | 1200 Receivables; discount to 4190    | 4100 Hardware revenue, 2310 VAT          |
| Deposit applied     | 2200 and 2310                         | 1200                                     |
| Cost of the goods   | 5050                                  | 1170                                     |
| Delivery cost       | 5060                                  | Bank or petty cash                       |
| Credit note         | 4100 and 2310                         | 1200                                     |
| Refund sent         | 1200 (or 2200 and 2310 for a deposit) | Bank, petty cash or Bachs balance        |

The **Ledger checks** hardware report compares deposits held and procurement in progress with their accounts. Both should read "Agrees".

## Not built yet

Recurring invoices, automatic reminders, email delivery of documents, Flutterwave, automatic daily FX rates and email invitations are shown in the interface but not implemented.
