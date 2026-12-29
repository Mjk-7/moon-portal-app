# Portal

Worklogs, projects, plans, hiring, onboarding and messages for every company
on the portal. A Next.js 14 app (App Router) in TypeScript.

## Architecture

| Service | What it does for the portal | Where it's used | Settings |
|---|---|---|---|
| **Next.js on Vercel** | Pages and API routes (`app/api`) run as serverless functions. Vercel Cron runs the daily jobs in `vercel.json`. | `app/`, `vercel.json` | `NEXT_PUBLIC_APP_BASE_URL`, `CRON_SECRET` |
| **MongoDB** | The database for everything: users, companies, projects, tasks, worklogs, hiring, chats. Reached through a small Prisma-style client over the MongoDB driver. | `lib/db`, `lib/mongodb`, `models/` | `DATABASE_URL`, `DATABASE_URL_FALLBACK` |
| **NextAuth + Firebase Auth** | Sign-in. Firebase does the Google sign-in in the browser; NextAuth keeps the session (JWT cookie) that pages and API routes check. Firebase Analytics logs usage events. | `lib/auth`, `middleware.ts`, `utils/services/firebase.ts` | `NEXTAUTH_SECRET`, `NEXTAUTH_URL` |
| **DigitalOcean Spaces** (S3 API) | File storage: avatars, uploads, brand kits, hiring and onboarding files, chat photos, videos and files. Private files are only shown through short-lived signed links. | `utils/services/s3FileUploadSdk.tsx`, `lib/hiring`, `lib/chat/storage.ts` | `SPACES_ENDPOINT`, `SPACES_NAME`, `SPACES_ACCESS_KEY_ID`, `SPACES_SECRET_KEY` |
| **Ably** | Live updates for Messages: new messages, delivered and read ticks, typing and online status. Browsers get short-lived tokens from `/api/chat/realtime-token`; the server publishes after each change. | `lib/chat/realtime.ts`, `components/screens/Messages/ChatProvider.tsx` | `ABLY_API_KEY` (server only) |
| **Web Push + service worker** | Push notifications (reminders, alerts, new messages), the app badge, offline page. VAPID keys sign the pushes; Serwist builds the service worker from `app/sw.ts`. Every push also goes to signed-in phones through Expo's push service (`lib/push/expo.ts`). | `lib/push`, `app/sw.ts` | `NEXT_PUBLIC_WEB_PUSH_PUBLIC_KEY`, `WEB_PUSH_PRIVATE_KEY`, `WEB_PUSH_EMAIL`, `EXPO_ACCESS_TOKEN` (optional) |
| **Resend** | Email: hiring emails and digests, meeting invites. A webhook reports delivered, opened and bounced. | `lib/hiring`, `lib/meet/emails.ts` | `RESEND_API_KEY`, `RESEND_DOMAIN`, `RESEND_WEBHOOK_SECRET` |
| **Anthropic Claude** | AI help: matching logged work to tasks and goals, reading bills for the Budget. Every call goes through `lib/ai/claude.ts`: small jobs use Haiku, big ones Opus. | `lib/ai/claude.ts`, `lib/worklogs/linker.ts`, `lib/workspace/goalFit.ts`, `lib/budget/readBill.ts` | `ANTHROPIC_API_KEY` (server only), `ANTHROPIC_SMALL_MODEL`, `ANTHROPIC_BIG_MODEL` (optional) |
| **YouTube, GitHub and Instagram APIs** | The numbers in the addon boxes on a project's KPI tab. What not everyone may see (a channel's watch time, a private repo, an Instagram account's reach) comes after someone who may signs in there once. | `lib/addons`, `components/screens/Project/addons` | `ADDONS_SECRET_KEY`, `YOUTUBE_API_KEY`, `YOUTUBE_CLIENT_ID`, `YOUTUBE_CLIENT_SECRET`, `INSTAGRAM_APP_ID`, `INSTAGRAM_APP_SECRET`, `INSTAGRAM_LOOKUP_ID`, `INSTAGRAM_LOOKUP_TOKEN`, `ADDONS_GITHUB_CLIENT_ID`, `ADDONS_GITHUB_CLIENT_SECRET`, `ADDONS_GITHUB_PRIVATE_KEY`, `ADDONS_GITHUB_TOKEN` (optional), all server only |
| **MCP server + OAuth** | Lets AI assistants (Claude) read and log work in the portal for a signed-in person. | `app/api/mcp`, `app/api/oauth`, `lib/mcp` | |
| **Mobile app API** | The Expo app in `/mobile` signs in with a sign-in code + Google (or a linked Apple ID) like the website and gets a `pmob_` token (one per phone, listed with the connections in Settings). Every API route accepts it through `getSessionUser()`. The app's own routes: Apple sign-in and linking, a task with its history, asking for account deletion (tells the admins), and the minimum and latest app versions. Portal links open in the app through `/.well-known/apple-app-site-association` and `/.well-known/assetlinks.json`. | `app/api/mobile`, `lib/mobile`, `app/.well-known`, `lib/auth/signIn.ts`, `lib/auth/appleIdToken.ts` | `APPLE_BUNDLE_IDS` (optional), `MOBILE_MIN_VERSION`, `MOBILE_LATEST_VERSION` (or `_IOS` / `_ANDROID`), `MOBILE_APP_STORE_URL`, `MOBILE_PLAY_STORE_URL` (optional), `APPLE_TEAM_ID`, `ANDROID_CERT_SHA256` (app links) |

Production and CI settings live in dotenv-vault (see the root README).

### Daily jobs (`vercel.json`)

| Job | When (UTC) | What it does |
|---|---|---|
| `/api/cron/schedules` | 01:00 | Makes the day's tasks for repeating goals. |
| `/api/cron/project-addons` | 01:30 | Reads the numbers of every KPI addon, renews Instagram sign-ins and clears readings over 30 days old. |
| `/api/cron/day-reminders` | 03:00 and 17:00 | Morning and evening worklog reminders. |
| `/api/cron/hiring-digest` | 02:30 | Hiring digest emails to hiring leads. |
| `/api/cron/chat-media` | 04:00 | Removes chat photos, videos and files older than 90 days. |

### Messages

One-to-one chats between people who share an active company; with no company
in common they can't see or message each other. MongoDB holds the messages
(`ChatConversation`, `ChatMessage`, `ChatPresence`); Ably only carries "something
changed" events, so nothing is lost when a connection drops, and without
`ABLY_API_KEY` the screens fall back to asking the server every few seconds.

- **Ticks:** one grey when saved, two grey when the other person's browser or
  service worker received it, two blue when they opened the chat.
- **Files:** browsers upload straight to Spaces with signed links (photos are
  resized and get a preview in the browser, videos get a first-frame poster),
  up to 100 MB. The bucket needs a CORS rule once:
  `node --env-file=.env scripts/chat-spaces-cors.mjs <portal origin>`.
- **Notifications:** a push for each new message unless the chat is muted,
  skipped while the portal is open in front, with a Mark as read button.

To do later: group chats, voice notes, link previews, calls; and moving
realtime from Ably to our own server on DigitalOcean once usage outgrows
Ably's plan.

### KPI addons

A project's leads add boxes to its KPI tab with the numbers of a YouTube
channel, a GitHub repo or an Instagram account, several of each if they like
(up to 20 a project). Everyone who can open the project sees them; only its
leads add, connect and remove them (`lib/addons`,
`components/screens/Project/addons`, collections `ProjectAddon` and
`AddonReading`).

- **YouTube:** subscribers, views, watch hours, top countries and gender. The
  public totals need only the portal's key. The rest needs the channel's owner
  to press Connect and sign in to Google once.
- **GitHub:** commits, merged pull requests and stars. A private repo is
  connected through the portal's own GitHub App: someone who can open the
  repo presses Connect, signs in to GitHub and picks the repos it may read.
  Only the number of that installation is kept; each reading gets a token
  that lasts an hour, can only read, and only that repo.
- **Instagram:** any account's followers, posts, views per reel, likes and
  comments, from its username alone. Total views, reach, top countries and
  gender need its owner to press Connect and sign in once. Both only work for
  professional accounts (Business or Creator).
- **Growth over 48 hours and 28 days** is the difference between two readings
  that far apart, so a new box shows "–" at first. YouTube gives watch time 2
  to 3 days late, so that has no 48-hour number.
- **Read again** when someone opens the tab and the numbers are over an hour
  old, and once a day by `/api/cron/project-addons`.
- **Sign-ins and tokens** are stored encrypted (`lib/addons/secrets.ts`) and
  never reach the browser. They go when the box is removed.

Each service works on its own; without its keys, its boxes say what is
missing. To set them up:

1. `ADDONS_SECRET_KEY`: any random text of 32 characters or more, e.g. from
   `openssl rand -base64 32`. Changing it means everyone connects again.
2. YouTube, in one Google Cloud project: switch on "YouTube Data API v3" and
   "YouTube Analytics API". Make an API key that only works for the first
   (`YOUTUBE_API_KEY`), and an OAuth client of the kind "Web application"
   with the redirect address `<portal>/api/addons/callback/google`
   (`YOUTUBE_CLIENT_ID`, `YOUTUBE_CLIENT_SECRET`). An "External" app has to be
   published: while it is in "Testing", Google ends each sign-in after 7 days.
3. Instagram, any account by its username: Meta only answers through a
   professional Instagram account of your own that is linked to a Facebook
   Page. Someone who manages that Page and has a role on your Meta app (type
   "Business", with Facebook Login) signs in to the app and allows
   `instagram_basic`, `instagram_manage_insights`, `pages_show_list` and
   `pages_read_engagement`, e.g. in Meta's Graph API Explorer. Swap that
   sign-in for a long-lived one, and ask `/me/accounts` with it for
   `access_token,instagram_business_account`: the Page's token, which has no
   end date (`INSTAGRAM_LOOKUP_TOKEN`), and the account's id
   (`INSTAGRAM_LOOKUP_ID`). A Page that belongs to a business portfolio is
   not in that list: ask `/<Page id>` for the same two fields instead.
   The token stops when that person changes their password or leaves the Page
   or the app, and Meta may want them to allow it again after 90 days. The
   boxes then say that the keys need renewing: do this step again.
4. Instagram, for an owner to connect their account: in the same Meta app, the
   Instagram product set up for "Instagram login" with the redirect address
   `<portal>/api/addons/callback/instagram` (`INSTAGRAM_APP_ID`,
   `INSTAGRAM_APP_SECRET`). Until Meta has reviewed the app, this only works
   for accounts added to it. Meta does not offer this login to newer apps;
   leave both empty then, and the boxes show what is public without asking
   anyone to connect.
5. GitHub, for private repos: a GitHub App (an organization's Settings >
   Developer settings > GitHub Apps) with
   `<portal>/api/addons/callback/github` as both its callback URL and its
   setup URL, "Redirect on update" ticked, "Request user authorization during
   installation" and the webhook off, and the repository permissions Contents
   and Pull requests on read-only. "Any account" lets it read repos of other
   organizations than its own. From its page: the client ID
   (`ADDONS_GITHUB_CLIENT_ID`), a client secret
   (`ADDONS_GITHUB_CLIENT_SECRET`) and a private key
   (`ADDONS_GITHUB_PRIVATE_KEY`, the whole file).
6. GitHub, optional but wise on Vercel: a token without any permissions
   (`ADDONS_GITHUB_TOKEN`), for public repos. GitHub then answers 5,000
   questions an hour instead of 60, which is shared by everyone behind the
   same address.

### Payments

Admin > Administration > Payments keeps each company's pay (`lib/payments`,
`components/screens/Admin/Payments`). Needs `payments:read` to see it and
`payments:edit` to set up pay or record payments; owners have both.

- **People:** each person is Paid or Unpaid (no set-up = Unpaid). Paid people
  have an amount, a cycle (monthly by default, every 2 weeks, or weekly), a
  first and optional last paid day, and their pay over time.
- **Pay dates:** monthly pay is paid on the 1st (or a day picked per person)
  for the month just ended; a Saturday or Sunday moves it to the Monday
  after. Weekly and 2-weekly pay is paid on Mondays. Part periods pay for the
  Monday-to-Friday working days worked (`lib/payments/schedule.ts`).
- **Payments:** made when the tab opens, for pay dates up to 5 weeks ahead and
  from the day pay was set up (`PayProfile` and `Payment` collections). Trial
  pay from onboarding is added for the first Monday after the trial is
  decided. A due payment can take bonuses, deductions, advances taken back
  and offsets (each with a reason), be skipped, or be marked paid with the
  method, a reference and the day.
- **Claims:** anyone asks to be paid from My pay (`/user?tab=pay`): paid back
  for something, with a photo or PDF of the bill (private storage under
  `payments/<companyId>/bills/`), or something else (`PayClaim`). Owners are
  told; they approve (the amount can change, with a reason the person sees)
  or decline with a reason, in Payments > Claims.
- **Monday payments:** approved claims, trial pay and one-off payments owners
  add are paid on the next Monday (the same day when it is a Monday). Each
  Monday with something to pay gets one task for the first owner (or whoever
  is picked under Upcoming), listing who to pay; it is done once all are
  paid or skipped (`lib/payments/followUps.ts`).
- **Daily job:** `/api/cron/payments` (08:15 IST) makes pay dates and Monday
  tasks even when nobody opens the tab, and reminds owners of a pay date the
  day before and on the day. People are told when they are paid.
- **Payslips and receipts:** marking a payment paid freezes what its PDF
  needs (company, person, PAN, where it was paid to, pay so far this April to
  March year) on the payment as `slip`, and emails the PDF from
  payroll@<RESEND_DOMAIN> (`lib/payments/slip.ts`). Pay gets a payslip, claims
  and one-off payments a receipt. The PDF is made again from that record when
  opened (`/api/payments/<id>/slip`), for the person and those with
  `payments:read`. They are listed in My pay, My documents (Payslips) and,
  for `payments:read` holders, the person's file in Agreements.
- **Bank details:** PAN, bank account and UPI, once per person (`PayBank`),
  asked (optionally) on the onboarding details form and changed in My pay.
  Shown in pay set-up and Mark paid to those with `payments:read`; never in
  the onboarding record.

### Budget

Admin > Administration > Budget shows what each company spends, for its
owners only (no permission opens it; `lib/budget`,
`components/screens/Admin/Budget`). One budget per company, in rupees, on the
April to March year, by month, quarter or year.

- **Where the numbers come from:** payments marked paid count as spent on the
  day paid (pay, trial pay and one-offs under People, claims under
  Reimbursements); payments still due count as still to pay. Expenses typed in
  here (`BudgetExpense`, bills under `budget/<companyId>/bills/`) are spent.
  Each subscription renewal (`BudgetSubscription`) is still to pay until an
  owner marks it renewed, which adds it as an expense. Payments in other
  currencies are left out and listed under the numbers.
- **Categories:** made the first time Budget opens (`BudgetCategory`), then
  renamed, reordered, given sub-categories (one level) or archived by owners.
  People and Reimbursements are filled from Payments and can't be archived.
- **Bills read by Claude:** a photo (JPG, PNG, WebP, GIF, under 5 MB) or PDF
  added to a new expense is read by the small Claude model, which fills in
  what it was, who from, the amount, the day and the category for the owner
  to check (`lib/budget/readBill.ts`). Without `ANTHROPIC_API_KEY` the form is
  filled in by hand.
- **Plan** (`BudgetPlan`, one per company and year, `lib/budget/plan.ts`): an
  amount per top-level category for each month; quarters and the year add up
  from the months. It can start from last year's spending (a year still
  running is filled out at each category's monthly average so far) or last
  year's plan, with a plus or minus % per category. Approving it keeps a copy
  as the original; later changes are revisions, logged with who and why. The
  Overview shows Planned and Left, a plan tick on each month and category.
- **People forecast:** each Paid person's pay through the year by pay date
  (payments made, then their pay set-up ahead, raises and last days
  included), plus planned hires from the month after they start. A planned
  hire linked to a job opening stops counting once someone onboarded from it
  has pay set up; owners can also mark it hired by hand.
- **Cash** (`BudgetBalance`, `lib/budget/cash.ts`): the bank balance typed in
  for the 1st of each month. Burn is the average spending of the last three
  full months, and runway is the latest balance divided by it, with no money
  coming in counted.
- **Month close** (`BudgetMonth`, `lib/budget/months.ts`): on the 1st to
  5th, whoever gets the Monday payments task also gets one to close the month
  just ended: check the bills, write one line for each category over its plan,
  then lock it. A closed month's expenses and payments can't change
  (`lib/budget/locks.ts`, also checked when payments are marked paid) until
  an owner reopens it with a reason.
- **Reports** (`BudgetReport`, `lib/budget/reports.ts`): closing a month makes
  its report, and the quarter's or year's when it ends one: planned against
  spent per category with the notes, changes from the period before, the
  people share and the runway. Kept under Budget > Reports and emailed to the
  owners from `budget@` when Resend is set up.
- **History** (`BudgetHistory`): every change to the plan, expenses,
  subscriptions, categories, balances and months, with who made it.
- **Checks and alerts** (`lib/budget/checks.ts`): approving a claim, adding a
  one-off payment or an expense shows owners what is left of that category's
  plan for the month. People and Reimbursements can be set to "Ask an owner",
  so anyone else who manages payments can't take them past the plan (the
  owners are told). Owners hear once when a category reaches 80% and 100% of
  its plan for the month or quarter.
- **Export:** a zip per period for the accountant (`lib/budget/export.ts`):
  `spending.csv`, `summary.csv` and the bills while the download stays under
  3.5 MB; any left out are linked from the spreadsheet.
- **Claude and the app:** `budget_summary`, `budget_runway` and `add_expense`
  tools for owners (`lib/mcp/budget.ts`); "Snap a bill" in the mobile app
  takes a photo, has Claude read it and saves the expense.
- **Reminders:** the daily payments job tells owners 3 days before a
  subscription renews, on the first days of a month asks owners who keep the
  bank balance here for the new month's, makes the close task and sends the
  plan alerts (`lib/budget/daily.ts`).
- **All companies:** owners of more than one company can see them side by
  side.

## Getting Started

First, run the development server:

```bash
npm run dev 
```

Open [http://localhost:3000](http://localhost:3000) with your browser to see the result.

## Database Setup

Required  `node v18.x.x`

1. `npm i`
2. `npm run dev`

## DB Schema DX Workflow

The DB contract is now split so schema/type changes are easy to find:

- `models/<domain>.ts`: model types + Zod CRUD schemas (`entity`, `create`, `update`)
- `lib/mongodb/registry.ts`: Mongo model registry (`collection`, `idField`, `objectIdFields`, `relations`)
- `types/db-client/index.ts`: public barrel used by `@db/client`
- `lib/mongodb/validation.ts`: write-path helpers (`parseCreateInput`, `parseUpdateInput`)

### Add a new model

1. Add the model type and `createCrudSchemas<YourModel>()` in the relevant `models/<domain>.ts` file.
2. Register the model in `lib/mongodb/registry.ts`.
3. Re-export from `types/db-client/index.ts` (usually automatic through `models/index.ts` exports).
4. Use `parseCreateInput` / `parseUpdateInput` in write routes before calling `db.<model>.create/update`.

### Change an existing model

1. Update the model shape in `models/<domain>.ts`.
2. If Mongo relation/object-id behavior changed, update `lib/mongodb/registry.ts`.
3. Update any route/service write parsing through `lib/mongodb/validation.ts`.
4. Run `npm run check-types` and `npm run lint`.

# Tools, Deps & Links

- PWA / service worker: Serwist <https://serwist.pages.dev/docs/next> (source in `app/sw.ts`)
- Next.js PWA guide <https://nextjs.org/docs/app/guides/progressive-web-apps>
- Manifest Generator <https://www.simicart.com/manifest-generator.html/>
- Push payload <https://github.com/mdn/serviceworker-cookbook/tree/master/push-payload>
- Offline <https://developer.mozilla.org/en-US/docs/Web/Progressive_web_apps/Tutorials/js13kGames/Offline_Service_workers>
- PWA Notifications <https://developer.mozilla.org/en-US/docs/Web/Progressive_web_apps/Tutorials/js13kGames/Re-engageable_Notifications_Push>
