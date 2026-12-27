# NexCove Hardware in NexCove Ledger: inspection and implementation plan

Status: **for review, no code changed yet.** Nothing in this plan will be deployed, and the live database will not be touched, until you approve it.

---

## 1. What exists today

### Architecture

| Layer      | What is there                                                                                                                                                                                                                                                                                                    |
| ---------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Monorepo   | npm workspaces: `apps/api` (NestJS 11) and `apps/web` (Next.js 15, React 19), plain CSS tokens, no UI library                                                                                                                                                                                                    |
| Database   | PostgreSQL 16 through Prisma 6 (driver adapter `pg`), 24 models, migrations in `apps/api/prisma/migrations`                                                                                                                                                                                                      |
| Hosting    | Vercel: one serverless function for the API, one Next.js project for the web app, Neon Postgres (fra1), private Vercel Blob store for expense receipts                                                                                                                                                           |
| Auth       | JWT in an httpOnly cookie, TOTP two-factor (required for finance roles), global `JwtGuard` + `RolesGuard` + rate limiting                                                                                                                                                                                        |
| Roles      | `FOUNDER`, `PARTNER` (sees finance, cannot act), `FINANCE_ADMIN`, `STAFF`                                                                                                                                                                                                                                        |
| Accounting | One posting engine, `LedgerService.post()`: balanced NGN double entry, FX rate and foreign amount on every line, client/project tags, period locks, reversals instead of deletes                                                                                                                                 |
| Numbering  | `CounterService` (QT-, INV-, RCT-, JE-, TXN-, EXP-…) inside the same transaction as the record                                                                                                                                                                                                                   |
| Audit      | `AuditService.log()` on every state change, with the user, entity and a one-line summary                                                                                                                                                                                                                         |
| Documents  | `PdfService` (pdfkit): branded invoice, quotation and receipt PDFs                                                                                                                                                                                                                                               |
| Payments   | **Bachs** (not Paystack; Paystack was removed on 22 Dec 2026). Hosted checkout via `PaymentLink` → `/pay/[token]`; signed webhooks deduplicated in `WebhookEvent`; `GatewayService.bookCollection()` books Dr 1150 Bachs clearing (net) + Dr 5900 fee, Cr 1200 receivables; unknown deposits go to 1190 suspense |
| Bank       | `Transaction` lines with matching and reconciliation                                                                                                                                                                                                                                                             |
| Expenses   | Submit → approve → pay, with receipt upload; accrual and payment journals                                                                                                                                                                                                                                        |
| Approvals  | Generic `ApprovalRequest` (expense, quotation discount, refund type exists)                                                                                                                                                                                                                                      |
| Reports    | P&L, balance sheet, AR ageing, cash flow, VAT, revenue by client, project profitability, dashboard; CSV export                                                                                                                                                                                                   |
| Tests      | One end-to-end acceptance suite (13 scenarios) run against a fresh database                                                                                                                                                                                                                                      |

### Reusable as-is

- **Posting engine, counters, audit log, FX, period locks**: every hardware transaction will post through `LedgerService.post()`.
- **Clients** as hardware customers (the model already has optional company fields; individuals just leave them blank).
- **Invoices, payment links, payments, receipts, the Bachs gateway and webhook handling** for hardware sales invoices and balance payments.
- **Expenses and approvals** for procurement-related spending and price-override approvals.
- **PDF service** (header, branding, totals) for the new document types.
- **CSV helper and report scaffolding** for hardware reports.
- **Design system**: page, card, table, mobile-list, drawer, modal, toast, chips; sidebar groups.

### Not there yet (will be new)

- Product catalogue, categories, suppliers, supplier prices.
- Enquiries, hardware quotations and orders, procurement tracking, delivery.
- Proforma invoices, credit notes, refund documents.
- **Refunds** in general: there is an approval type for them, but no refund flow or ledger posting.
- **Email sending**: there is no email provider in the app today.
- API documentation (no OpenAPI/Swagger yet).
- A public (unauthenticated) API for the hardware website.

---

## 2. Conflicts and decisions the brief raises

1. **Paystack vs Bachs.** The brief says to reuse Paystack. The app now runs on Bachs, and the Bachs integration is the reusable one. The plan reuses Bachs and adds no second gateway.
2. **When revenue is recognised.** Today, issuing an invoice posts Dr Receivables / Cr Revenue immediately. That is right for studio work but wrong for hardware, where money often arrives before procurement and delivery. Hardware needs **customer deposits held as a liability** until delivery (section 5).
3. **Payment links only point at invoices.** Today a link must belong to an invoice, and a payment always relieves receivables. Deposits on a confirmed order, before any sales invoice exists, need links that point at an order and credit the deposits liability instead. This is the one change to existing, working payment code, and it is the main risk (section 8).
4. **Roles.** The brief's ADMIN, SALES, PROCUREMENT, FINANCE and VIEWER do not match today's roles. Proposal: keep the existing four and **add** `SALES`, `PROCUREMENT` and `VIEWER`, mapping ADMIN to Founder (and Partner read-only), FINANCE to Finance Admin. Nobody's current access changes.
5. **Two kinds of quotation.** Existing quotations turn into projects and milestones. Hardware quotations turn into orders with product lines and cost snapshots. Folding both into one model would complicate the working studio flow, so hardware gets its own quotation and order models, with shared numbering, PDFs and approvals.
6. **VAT on deposits.** Nigerian VAT generally falls due when payment is received or the invoice is issued, whichever is first. Holding the whole deposit as a liability may under-report VAT. Recommended: split each deposit into its VAT element (to 2310 VAT payable) and the rest (to the deposits liability). **Please confirm with your accountant.**
7. **No inventory.** As instructed, there will be no stock quantities, warehouses or "in stock" flags anywhere. Goods bought for a confirmed order sit in a "procurement in progress" account only until that order is delivered.

---

## 3. Proposed database changes

Every change is **additive**: new tables, new enum values and new nullable columns. No column is dropped, renamed or narrowed, and no existing data is rewritten.

### New tables

| Table                                 | Purpose and key fields                                                                                                                                                                                                                                                                                                                                             |
| ------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `ProductCategory`                     | Tree of categories and subcategories (`parentId`, `name`, `slug`, `sort`, `publicVisible`) for the 17 categories                                                                                                                                                                                                                                                   |
| `Product`                             | `sku` (unique), `name`, `brand`, `model`, `categoryId`, `description`, `specs` (JSON key/value), `status` (active/archived), `availability` (`AVAILABLE_FOR_QUOTATION`, `SUPPLIER_CONFIRMATION_REQUIRED`, `TEMPORARILY_UNAVAILABLE`, `DISCONTINUED`), `publicVisible`, `publicPrice` + `showPublicPrice`, `sellingPrice`, `internalNotes`. **No quantity fields.** |
| `ProductImage`                        | `productId`, blob URL, alt text, sort                                                                                                                                                                                                                                                                                                                              |
| `ProductPriceHistory`                 | Append-only selling-price changes (old, new, who, when, reason)                                                                                                                                                                                                                                                                                                    |
| `Supplier`                            | `code`, name, contact person, phone, email, location, website, payment terms, delivery arrangements, reliability notes, remarks, active                                                                                                                                                                                                                            |
| `SupplierCategory`                    | Which categories a supplier covers                                                                                                                                                                                                                                                                                                                                 |
| `SupplierProduct`                     | The supplier–product link: supplier's model or code, MOQ, lead time in days, current availability                                                                                                                                                                                                                                                                  |
| `SupplierQuote`                       | **Append-only** price quotes on a `SupplierProduct`: price, currency, quote date, reference, valid until, availability confirmed, who entered it. Updates add a row and never overwrite one.                                                                                                                                                                       |
| `Enquiry`                             | From the website or entered by staff: customer details (or `clientId`), products or free text, source, status (`NEW`, `CONTACTED`, `QUOTED`, `CLOSED`), assignee                                                                                                                                                                                                   |
| `HardwareQuote` + `HardwareQuoteLine` | Number `HQ-`, client, validity, status (draft, sent, accepted, rejected, expired, converted). Each line carries a **cost snapshot**: supplier, supplier quote ID, supplier price, transport, handling/import, other costs, landed cost, markup type and value, selling price, estimated profit and margin                                                          |
| `HardwareOrder` + `HardwareOrderLine` | Number `HO-`, copied from the accepted quote (or entered directly), with stage, payment, procurement and delivery statuses, assignee, expected and completed dates, discounts, delivery charge, VAT, totals, amount paid, balance. Lines keep the quote's estimate and an **expected** cost at confirmation                                                        |
| `ProcurementRecord`                   | What was actually bought for an order line: supplier, quantity, unit cost, transport and other costs, supplier invoice reference, paid or unpaid, journal ID. **Actual** profit is calculated from these                                                                                                                                                           |
| `Delivery`                            | Order, date, method, cost, delivered-to, proof note                                                                                                                                                                                                                                                                                                                |
| `CreditNote` (+ lines)                | Number `CN-`, linked to an invoice or order, reason, amount, journal ID                                                                                                                                                                                                                                                                                            |
| `Refund`                              | Number `RF-`, linked to a payment, amount, method (Bachs or manual), status, Bachs refund ID, approval ID, journal ID                                                                                                                                                                                                                                              |
| `ApiClient`                           | Hashed API keys for the public website (name, key prefix, hash, allowed origins, active, last used)                                                                                                                                                                                                                                                                |

### New columns on existing tables (all nullable)

| Table         | New column                                                                           | Why                                                                                                                                           |
| ------------- | ------------------------------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------- |
| `Invoice`     | `hardwareOrderId`, `documentType` (`SALES`, `PROFORMA`; existing rows read as sales) | Link hardware invoices to their order; proformas never post to the ledger                                                                     |
| `PaymentLink` | `hardwareOrderId`, and `invoiceId` becomes optional                                  | Deposit links for an order before any sales invoice exists (exactly one of the two must be set; checked in code and by a database constraint) |
| `Payment`     | `hardwareOrderId`, and `invoiceId` becomes optional                                  | Deposits recorded against an order                                                                                                            |
| `Client`      | `kind` (`COMPANY`, `INDIVIDUAL`)                                                     | Hardware buyers are often individuals                                                                                                         |

### New enum values

- `Role`: `SALES`, `PROCUREMENT`, `VIEWER`
- `ApprovalType`: `PRICE_OVERRIDE` (`REFUND` already exists)
- `PaymentStatus`: `PENDING_VERIFICATION` for manually recorded bank transfers

### New ledger accounts (added by migration, nothing renamed)

| Code | Name                             | Type            |
| ---- | -------------------------------- | --------------- |
| 1170 | Hardware procurement in progress | Asset           |
| 2200 | Customer deposits: hardware      | Liability       |
| 4100 | Revenue: hardware sales          | Income          |
| 4190 | Hardware sales discounts         | Income (contra) |
| 5050 | Cost of hardware sold            | Expense         |
| 5060 | Hardware delivery costs          | Expense         |

Separate hardware accounts keep **hardware reporting distinct while the company P&L still consolidates everything**, with no change to how existing entries are posted.

---

## 4. Pricing engine

Worked from the brief's example:

```
supplier price        40,000
+ transport            2,000
+ import / handling        0
+ other                    0
= landed cost         42,000
markup: fixed 8,000 or 19.05 %
selling price         50,000
gross profit           8,000
gross margin          16.0 %   (profit ÷ selling price)
```

- Fixed or percentage markup. Percentage markup is on landed cost, and the margin is shown alongside, so the two are never confused.
- Changing the selling price by hand recalculates markup and margin. Going below a floor margin (a setting, default 10 %) needs a `PRICE_OVERRIDE` approval.
- **Three profit figures, each stored and never recomputed from today's prices:**
  1. _Estimated_: saved on the quote line from the supplier quote chosen at the time.
  2. _Expected_: saved on the order line when the order is confirmed.
  3. _Actual_: calculated from procurement and delivery records as they are entered.
- New supplier quotes never alter quotes or orders already made.

---

## 5. Accounting entries for a hardware sale

Example: a router sold for ₦50,000 + 7.5 % VAT (₦3,750) = ₦53,750. The customer pays a ₦26,875 deposit online (Bachs fee ₦400), the router is bought for ₦40,000 plus ₦2,000 transport, delivered at a cost of ₦1,500, and the customer pays the balance by bank transfer.

| Event                                       | Entry                                                                                                                                                                     |
| ------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Quote sent, order confirmed                 | **No entry.** Quotes and orders are not sales.                                                                                                                            |
| Proforma issued                             | **No entry.** A proforma is a request for payment, not an invoice.                                                                                                        |
| Deposit via Bachs (₦26,875)                 | Dr 1150 Bachs clearing 26,475 · Dr 5900 gateway fee 400 · Cr 2310 VAT payable 1,875 · Cr 2200 customer deposits 25,000 _(VAT split pending your accountant's view, §2.6)_ |
| Supplier paid for the router                | Dr 1170 procurement in progress 40,000 · Cr 1100 operating account 40,000 (or Cr 2100 payables if on credit)                                                              |
| Transport to get the goods                  | Dr 1170 2,000 · Cr 1100 2,000 _(landed cost)_                                                                                                                             |
| Delivered, sales invoice issued             | Dr 1200 receivables 53,750 · Cr 4100 hardware revenue 50,000 · Cr 2310 VAT 3,750 · then Dr 2200 deposits 25,000 + Dr 2310 1,875 · Cr 1200 26,875 _(apply the deposit)_    |
| Cost of sale recognised                     | Dr 5050 cost of hardware sold 42,000 · Cr 1170 42,000                                                                                                                     |
| Delivery cost                               | Dr 5060 delivery costs 1,500 · Cr 1100 1,500                                                                                                                              |
| Balance paid by transfer (₦26,875)          | Recorded as **pending verification** (no entry). On verification: Dr 1100 26,875 · Cr 1200 26,875                                                                         |
| Refund (example: ₦10,000 + VAT)             | Credit note: Dr 4100 10,000 · Dr 2310 750 · Cr 1200 10,750; money returned: Dr 1200 10,750 · Cr 1150 or 1100 10,750                                                       |
| Cancelled before delivery, deposit refunded | Dr 2200 (and 2310) · Cr 1150 or 1100. Goods already bought stay in 1170 until they are returned to the supplier or written off by an approved journal.                    |

Every entry carries `source` = `HW_ORDER` / `HW_PROCUREMENT` / `HW_DELIVERY` / `HW_REFUND`, plus `sourceId`, client tag and the order number in its narration. That way the trial balance, ledger, reconciliation and period locks keep working unchanged, and every entry traces back to its order and invoice.

---

## 6. Payment links for hardware

- Links can be created for an **order deposit**, a **sales invoice** or an **outstanding balance**, with full or partial amounts.
- Same `/pay/[token]` page and Bachs hosted checkout. Card details never touch NexCove servers.
- Payment is confirmed **only** by a signed Bachs webhook or a server-side lookup of the checkout session. The return page after paying never marks anything paid.
- Duplicate protection is reused: the webhook event ID is unique, the provider reference is unique on payments, and checkout uses an idempotency key.
- Failed and expired checkouts are logged, with no ledger entry. Reversals and refunds go through the new `Refund` flow (Bachs refund API, or manual with approval).
- Manual bank transfers are recorded as **pending verification** and post only when Finance verifies them against a bank line in reconciliation.

---

## 7. Screens (inside the existing design system)

A new **Hardware** group in the sidebar, shown according to role:

1. **Overview**: hardware KPIs for the period (sales, gross profit, margin, deposits held, open orders by stage, overdue balances)
2. **Products**: list, search, filters, bulk import and export, create/edit drawer with images, specs, visibility and price history
3. **Categories**: tree editor
4. **Suppliers**: list and detail (contacts, categories, products, quote history)
5. **Supplier pricing**: per product, a side-by-side comparison of current supplier quotes (price, landed cost, lead time, MOQ, availability, quote age) with a suggested option
6. **Enquiries**: inbox from the website and staff, convert to quote
7. **Quotations**: line editor with the pricing calculator, PDF, send, accept, convert to order
8. **Orders**: stage tracker (enquiry → quotation → approval → confirmation → payment → procurement → delivery → completed), payments, procurement, delivery, documents, audit trail
9. **Invoices**: hardware proformas, sales invoices and credit notes (filtered view of the existing invoice module)
10. **Payments**: hardware payments, links, pending verifications, refunds
11. **Expenses**: the existing expenses screen filtered to hardware categories
12. **Reports**: every report in section 8 of the brief, with day/week/month/quarter/year/custom ranges and CSV + PDF export

The main dashboard gets **one** small hardware card (sales, gross profit and open orders), visible to management only. Every screen gets loading, empty, error, confirm and toast states and the same phone layout as the rest of the app.

### Documents

Quotation, proforma invoice, sales invoice, receipt, credit note and refund note, all from the existing PDF service with the same header. They include the company's CAC/RC number, VAT number and bank details from Settings, model numbers, quote expiry and the payment link where there is one.

- **Download / print**: ready.
- **WhatsApp**: a share link that opens WhatsApp with the document summary and payment link filled in. This needs no API and is ready.
- **Email**: needs an email provider (for example Resend or Postmark, with a verified `nexcove.ng` sender). Until you choose one, the button says "Coming soon".

---

## 8. Public catalogue API

- `GET /public/v1/hardware/categories`, `GET /public/v1/hardware/products`, `GET /public/v1/hardware/products/:slug`
- `POST /public/v1/hardware/enquiries`, which creates an `Enquiry` and notifies the team
- Authenticated with a per-website API key (hashed at rest), allowed origins (CORS), rate limits, and a honeypot plus timing check on enquiries.
- Responses are built from a **whitelist** of public fields: name, brand, model, images, description, specs, category, public availability, and the public price only where it is switched on. Supplier, cost, margin, notes and customer fields are never selected from the database for these routes, so they cannot leak.
- Products without a public price show "Request a quote".
- An OpenAPI document for these endpoints and the internal hardware endpoints, served to signed-in admins.

---

## 9. Access control

| Area                                               | Founder / Partner*                 | Finance Admin | Sales              | Procurement | Viewer | Staff (today) |
| -------------------------------------------------- | ---------------------------------- | ------------- | ------------------ | ----------- | ------ | ------------- |
| Products (public fields)                           | edit                               | view          | view               | edit        | view   | none          |
| Supplier identities, supplier prices, landed costs | edit                               | view          | **see decision 3** | edit        | none   | none          |
| Margins and profit                                 | view                               | view          | **see decision 3** | none        | none   | none          |
| Enquiries, quotations, orders                      | edit                               | view          | edit               | view        | view   | none          |
| Procurement records                                | edit                               | view          | none               | edit        | none   | none          |
| Payments, verification, refunds                    | edit (refunds approved by Founder) | edit          | create links only  | none        | none   | none          |
| Hardware reports                                   | view                               | view          | sales reports only | none        | none   | none          |

\*Partner keeps today's rule: sees finance screens and cannot act on them.

Costs and margins are **removed on the server** for roles that may not see them (the API never sends them), not just hidden in the browser. Pricing updates, payment verification, order changes, cancellations and refunds are all audit-logged.

---

## 10. Phases

Each phase ends with migrations applied to a local copy of the database, its own tests, the **full existing acceptance suite re-run**, screenshots and a review stop with you before the next phase.

| Phase | Scope                                                                                                                                                                                                                                |
| ----- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| 1     | Categories, products, images, price history, suppliers, supplier products and quotes, comparison screen, bulk CSV import/export, catalogue import from your master file, roles `SALES` / `PROCUREMENT` / `VIEWER`                    |
| 2     | Enquiries, hardware quotations with the pricing engine and PDF, conversion to orders, order stages, procurement and delivery records                                                                                                 |
| 3     | Proforma and sales invoices for orders, order deposit and balance links, manual transfers with verification, receipts, credit notes and refunds                                                                                      |
| 4     | Ledger postings for every hardware event (section 5), new accounts, hardware reports (CSV + PDF), dashboard card, reconciliation checks                                                                                              |
| 5     | Public API, API keys, enquiry capture, OpenAPI document, integration guide for the website                                                                                                                                           |
| 6     | Security review (role leakage tests, public API field tests, webhook replay), performance (indexes, pagination), mobile pass, staging rehearsal of migrations on a **copy** of production, then deployment **only on your approval** |

---

## 11. Testing

- Extend the existing acceptance suite rather than replacing it. All 13 current scenarios must keep passing after every phase.
- New tests cover:
  - Pricing maths, including rounding to the kobo.
  - Supplier price history is never overwritten.
  - Quote → order conversion copies lines and costs.
  - Estimated, expected and actual profit stay separate.
  - The full order lifecycle, with the journal entries of section 5 checked line by line.
  - The trial balance stays balanced after each step.
  - Deposit → invoice → balance with Bachs webhooks: success, failure, a duplicate delivery, and an amount above the balance.
  - A manual transfer stays pending until verified.
  - Refund and credit note postings.
  - Role tests showing that Sales, Procurement and Viewer never receive costs or supplier data they shouldn't.
  - Public API tests showing only whitelisted fields are returned.
  - Period locks still block postings.

---

## 12. Risks to existing functionality

| Risk                                                                                                                | Mitigation                                                                                                                                                                                                             |
| ------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Changing `PaymentLink`/`Payment` so `invoiceId` is optional touches the live Bachs flow                             | The existing invoice path stays the default branch; the order path is a separate branch. A database check requires exactly one target. All current payment tests re-run, plus new webhook tests for both kinds of link |
| **Deploying the API runs migrations on the live database automatically** (`vercel-build` → `prisma migrate deploy`) | No deployment of any kind until you approve. Before approval, migrations are rehearsed on a Neon **branch** (a copy) of production                                                                                     |
| New roles could accidentally see more than intended                                                                 | Deny by default: every new endpoint declares its roles; server-side field stripping; tests per role                                                                                                                    |
| Hardware postings could disturb existing reports                                                                    | Hardware uses its own accounts and journal sources; existing report queries are unchanged; the P&L simply gains lines                                                                                                  |
| VAT treatment of deposits                                                                                           | Kept configurable, defaulting to the split described in §2.6, pending your accountant                                                                                                                                  |
| Large catalogue import                                                                                              | Dry run first (shows what would be created or changed and any errors), then an explicit import; re-running updates by SKU and creates no duplicates                                                                    |
| Public enquiries attracting spam                                                                                    | API key + allowed origins + rate limits + honeypot; enquiries never create clients or orders without a staff action                                                                                                    |

---

## 13. What I need from you before Phase 1

1. **The NexCove Hardware master product catalogue** (17 categories). It was "supplied separately" but hasn't reached me; a spreadsheet or CSV is ideal.
2. **The public hardware website**: where it lives (repository or URL), what it's built with, and its domain, for CORS and the integration guide.
3. **Can Sales staff see landed costs and margins** while quoting, or only selling prices, with Founder/Finance setting the prices?
4. **VAT on deposits**: OK to split VAT out at the time of each deposit (§2.6)?
5. **Email provider** for sending documents (Resend, Postmark, SMTP…), or leave email as "Coming soon" for now.
6. **Company details for documents**: CAC/RC number, VAT/TIN, address, phone, bank details for transfers, and standard terms and conditions.
7. **Minimum margin** before a price override needs approval (default 10 %).

---

## Phase 1 status (built locally, not deployed)

Decisions from review: catalogue first; no public website or public API for now; Sales see selling prices and VAT only; Zoho Mail (SMTP) for email in Phase 3; business (B2B) clients need full company details, individuals (B2C) do not; minimum margin 10%.

Built:

- Roles Sales, Procurement and Viewer. They are refused every existing finance route; costs and suppliers are removed on the server for Sales and Viewer, not just hidden.
- Categories (three levels), products with specs, images, availability, archive, CSV import (check first, all-or-nothing) and export.
- Selling prices are stored before VAT, as on invoices; every price shows its VAT and total. Changes are kept in a price history; below the minimum margin a reason is required.
- Suppliers with terms and categories; supplier prices are append-only; comparison in naira with transport/handling/other, stale and expired flags, minimum-order checks and a suggested supplier.
- Pricing calculator. Hardware settings (minimum margin, stale-quote days) under Settings → Hardware.
- Client type: Business (B2B) or Individual (B2C).
- Starter catalogue: `apps/api/prisma/data/hardware-starter-catalogue.csv` (17 categories, 161 generic product types, no brands or prices). It loads on seed when the catalogue is empty and is meant to be replaced by the master catalogue via Import.

Migration `20261227132338_hardware_catalogue` is additive only (new enum values, one defaulted column on Client, new tables, CHECK constraints). Before production: rehearse on a Neon branch, then deploy with approval.

## Phases 2 to 6 status (built on the `hardware-phases-2-6` branch, not deployed)

Built: enquiries, quotations with a minimum-margin approval, orders, purchases, delivery and invoicing, deposits, payment links, bank-transfer checking, credit notes and refunds, PDF documents and email, 14 reports, the screens, and the public catalogue API (closed until the Founder creates a key).

Where this differs from the plan above:

- A proforma is a numbered PDF on the order, not an invoice record, so it can never appear in receivables.
- Hardware is priced and invoiced in naira only.
- Hardware costs are recorded as purchases and deliveries. There is no separate hardware view of Expenses.
- Verifying a bank transfer is not linked to an imported bank line. Do not record the same money twice.
- Money sitting in suspense cannot be matched to an order that has not been invoiced yet.
- Refunds are sent by a person and then recorded. Nothing calls the payment provider.
- VAT on a deposit is moved to VAT payable when the deposit arrives. An accountant still has to confirm this.

The upgrade was rehearsed on a local database built from the live structure with sample rows, not on a copy of live data.
