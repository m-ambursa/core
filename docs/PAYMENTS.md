# Online payments

Clients pay through [Bachs](https://docs.bachs.io) only. Payment pages and PDFs show no bank details of our own. Build against the sandbox first; going live is a key swap.

1. In the Bachs dashboard, switch to the **sandbox**, open **Developer Portal → API keys** and create a secret key with the **View payments** and **Create & charge** scopes (`payments:read`, `payments:write`). Put it in `apps/api/.env` as `BACHS_SECRET_KEY=sk_sandbox_…`.
   A `sk_sandbox_` key talks to `https://sandbox-api.bachs.io` and a `sk_live_` key to `https://api.bachs.io`. Placeholder keys (`sk_sandbox_xxx…`) are treated as "not connected": the client has no way to pay.
2. Under **Developer Portal → Webhooks**, add an endpoint:

   ```
   https://<your public API URL>/webhooks/bachs
   ```

   Subscribe it to `collection.succeeded`, `collection.failed` and `checkout.expired`, then copy its signing secret into `BACHS_WEBHOOK_SECRET`.

3. Issue an invoice, open it, choose **Generate payment link**, then **Open as client** and pick **Pay online**. The client is sent to Bachs' hosted checkout, which offers the card, bank transfer and OPay options your Bachs account has enabled, and comes back to `/pay/[token]/complete`. Bachs refuses `localhost` return addresses, even in the sandbox, so `PAY_PORTAL_URL` must be a public address (see the tunnel below).

Payments are only booked from a signed webhook or a server-side read of the checkout session. The browser redirect never marks anything paid: the complete page polls the API's verify endpoint every 4 seconds for about a minute. Each payment is booked once (webhook events are de-duplicated on the Bachs event `id`, and payments are unique on our reference).

Webhook signatures are always checked: HMAC-SHA256 of `"{timestamp}.{raw body}"` with the endpoint's signing secret, from `X-Bachs-Signature-V2` (or the older `X-Bachs-Timestamp` and `X-Bachs-Signature`). Deliveries more than five minutes old are refused, and so is everything when `BACHS_WEBHOOK_SECRET` is empty. During a secret rotation any of the signatures Bachs sends is accepted.

Money from Bachs lands in **1150 Bachs clearing**, net of the processing fee (when you bear it), with the fee in **5900**. When Bachs pays out, select the lines under **Transactions → Awaiting settlement → Record settlement for these** to move the money to 1100.

**Collection account.** Bachs issues one permanent NGN virtual account per business, not one per client. When the **Virtual account** method is on a payment link, the payment page shows that account and asks the client to put the invoice number in the transfer narration. A deposit whose narration names exactly one open NGN invoice is applied to it automatically; anything else is posted to suspense (1190) and waits in **Reconciliation**. Turning on virtual accounts in Bachs needs a representative's name and BVN; until then the method is hidden.

Bachs takes naira only, so payment links can be made for NGN invoices only. A USD or GBP invoice asks the client to email billing.

## Receiving webhooks on your machine

Bachs must reach your API over HTTPS. Tunnel the local port and use the tunnel URL as the webhook URL:

```bash
cloudflared tunnel --url http://localhost:4000
# or
ngrok http 4000
```

Set `PAY_PORTAL_URL` to the public address of the web app's `/pay` path if clients will open links from other devices.

## Hardware orders

A link made before delivery takes a deposit against the order. When the order is delivered and invoiced, the same link pays the invoice balance. Every hardware sale carries VAT at the rate in Settings, so every deposit does too.

To email hardware documents, set `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASSWORD` and `SMTP_FROM` on the API. Without them the Email buttons stay hidden.
