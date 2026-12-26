# Website

The screens for Ledger and the Command centre, and the client payment pages. Next.js and React.

| Folder                      | What it holds                                                  |
| --------------------------- | -------------------------------------------------------------- |
| `app/(app)`                 | Pages that need a sign-in, one folder each                     |
| `app/login`                 | The sign-in popup                                              |
| `app/pay`                   | Pages clients open from a payment link                         |
| `components`                | Parts shared by pages                                          |
| `components/command-centre` | One file for each section of the Command centre                |
| `lib`                       | Helpers without a screen                                       |
| `app/globals.css`           | The black and white design: colours, spacing and shared styles |

## Helpers worth knowing

| Use                                   | For                                                                                               |
| ------------------------------------- | ------------------------------------------------------------------------------------------------- |
| `useApi` in `lib/hooks.ts`            | Loading data for a page                                                                           |
| `api`, `get`, `post` in `lib/api.ts`  | Every call to the server. If the session has ended, it opens the sign-in popup and then continues |
| `money`, `compact` in `lib/format.ts` | Every amount on screen. They also respect the hide-amounts button                                 |
| `Page` in `components/Page.tsx`       | The frame of every signed-in page                                                                 |

Never write an amount without `money` or `compact`, or it will stay visible when amounts are hidden.
