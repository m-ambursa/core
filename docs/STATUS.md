# Status

Last updated: 28 December 2026

## What works now

| Part                                          | State                                                                             |
| --------------------------------------------- | --------------------------------------------------------------------------------- |
| Ledger                                        | Live at https://nexcove-ledger-web.vercel.app                                     |
| Command centre                                | Live, founder only. Money works. The other sections wait for the Notion key       |
| Sign-in popup, home screen icon, hide amounts | Live                                                                              |
| Telegram alerts                               | Built and tested with a stand-in. Off until the bot token is added                |
| Daily finance summary in Notion               | Built and tested with a stand-in. Off until its three settings are added          |
| Agents                                        | Nine written and tested. "Agents paused" is on and no job has run on its schedule |
| Scheduled tasks                               | Jobs 1, 2, 3 and 5 exist, switched off. Jobs 4 and 6 to 11 are not created        |

The live website and API have run this combined project since 26 December 2026. To go back, see [Deployment](DEPLOYMENT.md).

## Hardware and payments

NexCove Hardware (all phases) went live on 27 December 2026. Since 28 December 2026 clients pay through Bachs only, with no manual bank transfer, and every hardware sale carries VAT. Replace the `[PLACEHOLDERS]` under **Settings → Organisation** before sending the first document.

## Next steps

1. Turn on two-step sign-in for the founder.
2. Add `NOTION_STUDIO_TOKEN`, `TELEGRAM_BOT_TOKEN` and `CRON_SECRET` to the API project in Vercel, then redeploy it. Check that `WEB_ORIGIN` is the website address.
3. Test the Command centre with the real Notion lists, then connect Telegram from **Notifications**.
4. For fast alerts, add the webhook address in the Notion connection and set `NOTION_WEBHOOK_TOKEN`.
5. For the finance summary, make a second Notion connection that can only insert content, share it with Briefings and reports, then set `NOTION_FINANCE_TOKEN` and `NOTION_FINANCE_PAGE_ID`.
6. When the first summary arrives, change "not connected yet" in the chief-of-staff and finance prompts, test them, update tasks 1, 3 and 5, and create task 4.

## Decisions

- Lead service: AI integration for small businesses in Abuja.
- Agents draft only. They never send, publish, pay or set prices.
- No new paid service without the founder's approval.
- The older n8n workflows stay off.
- The 29 Abuja businesses found by the research agent are kept as real leads.

## Missing decisions

- Lowest project price
- Sales commission
- Which kind of clinic to use for the case study
- Free trial terms: first 10 businesses, or three at a time
- Where contractors' weekly updates are recorded

## Other open items

- Avast blocks both live addresses as "URL:Phishing" (seen 26 December 2026). It is probably a false alarm. Report both to Avast, and consider using our own domain. Clients who use Avast may see the warning on payment links.
- Hosting: the Vercel Hobby plan is for non-commercial use. No free alternative is chosen yet.
- Fill in and approve the ten Knowledge base pages in Notion.
- Client contract, contractor contract and privacy terms need a lawyer.
- Correct "Lagos" in the website footer.

## Not tested yet

- The Command centre with the real Notion and Telegram
- Department jobs running as scheduled tasks
- Adding the app to a real iPad home screen

## Good to know

- Agents read Notion through each list's "Default view". Never add a filter to it, or they will miss records.
- If the pause switch cannot be read, agents stop. An error never means "not paused".
- In scheduled tasks, block tools with `disallowed_tools`. The connector setting `permitted_tools` was tested and ignored.
- Agents ignore rows where **Test record** is ticked.
