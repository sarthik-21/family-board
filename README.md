# Family Board ⭐📅🎯

A free, self-hosted Skylight-style family board: kids tick off tasks to earn stars, swap stars for rewards, a family calendar emails reminders to parents, and a yearly family vision board tracks everyone's goals.

**Stack:** Vite + React (PWA) · Hono API on Cloudflare Workers · D1 (SQLite) · Cron Trigger · Cloudflare Email
**Cost:** $0 on Cloudflare's free plan (plus a domain if you want reminder emails).

## Features
- **Tasks tab (kid tablet):** big tap-to-tick cards grouped by morning / afternoon / evening, star burst, progress bar, star balance, resets daily at Melbourne midnight
- **Rewards:** kid taps an affordable reward → parent enters PIN → stars deducted
- **Calendar tab:** next 14 days, 🔔 marks events with email reminders
- **Goals tab (vision board, per year):** a board for each family member plus a shared Family board. Categories, goals with target month and progress %, family contribution split, quote notes, progress rings, "Where we're at" summary, A4/A3 printing. Switch years with ‹ ›, start a new year with default categories, or carry over unfinished goals from last year. Editing needs the parent PIN; viewing doesn't.
- **Live updates:** screens update instantly through a GraphQL subscription; tick a task on your phone and the tablet changes straight away. A dot on the kid header shows green = live, yellow = connecting, red = reconnecting.
- **Parents tab (PIN):** manage family members, tasks (stars, weekdays, time of day), rewards and events
- **Reminder cron:** every 5 min, emails all parents with an email address before events; never sends twice; retries up to 3 times

## Project layout
```
worker/index.ts       API routes (Hono) + cron entry
worker/reminders.ts   reminder query + email (MIME) builder
worker/time.ts        Melbourne-time helpers
worker/goals.ts       yearly goals API
worker/live.ts        GraphQL subscriptions (WebSocket) in a Durable Object
worker/today.ts       shared "today's tasks" query
src/live.ts           graphql-ws client + useSubscription hook
scripts/import-vision-json.mjs   import the old vision board data.json
migrations/           D1 schema
seed.sql              sample data for local testing
src/                  React app (KidView, CalendarView, ParentView)
wrangler.jsonc        Cloudflare config (D1, cron, email, assets)
```

## Run locally
```bash
npm install
cp .dev.vars.example .dev.vars          # sets PARENT_PIN for local dev
npm run db:migrate:local
npm run db:seed:local                   # optional sample data

npm run dev:api                         # terminal 1: Worker + local D1 on :8787
npm run dev                             # terminal 2: Vite on :5173 (proxies /api)
```
Open http://localhost:5173. Parent PIN = value in `.dev.vars`.

Test the reminder cron locally (with `dev:api` running):
```bash
curl "http://localhost:8787/cdn-cgi/handler/scheduled?cron=*/5+*+*+*+*"
```
Emails aren't really sent locally; they're written as `.eml` files under `.wrangler/tmp/email/`.

## Deploy to Cloudflare
```bash
npx wrangler login
npx wrangler d1 create family-board      # paste the database_id into wrangler.jsonc
npm run db:migrate:remote
npx wrangler secret put PARENT_PIN       # choose a PIN
npm run deploy
```
Then edit `APP_URL` in `wrangler.jsonc` to your workers.dev URL and deploy again.

### Reminder emails (one-time setup)
1. Add a domain to Cloudflare (Cloudflare Registrar sells them at cost).
2. Dashboard → **Email** → enable Email Routing / Email Sending for the domain.
3. **Destination addresses** → add both parents' Gmails → click the verification link in each inbox.
4. Set `EMAIL_FROM` in `wrangler.jsonc` to an address on that domain, e.g. `board@yourdomain.com`.
5. In the app's Parents tab, add each parent with their Gmail.

Free plan = can email **verified** addresses only (fine for the family). Emailing anyone else needs Workers Paid.

## Live updates (GraphQL subscriptions)
- Endpoint: `wss://<host>/api/graphql`, protocol `graphql-transport-ws` (works with the `graphql-ws` client, GraphiQL, Altair, etc.).
- Schema:
  ```graphql
  type Subscription {
    todayChanged(memberId: Int!): Today!            # sends current value at once, then on change + after midnight
    boardChanged(kinds: [ChangeKind!]): BoardChange! # TASKS | EVENTS | GOALS | MEMBERS | REWARDS
  }
  ```
- Queries and mutations stay on the REST API. After each change the Worker calls `LiveHub.publish()`, which pushes to matching subscribers.
- One SQLite-backed Durable Object (`LiveHub`) holds the sockets using the **WebSocket Hibernation API**: idle connections cost nothing, and keep-alive pings are answered without waking it, so this fits the free plan.
- The 5-minute cron also checks for Melbourne midnight and pushes the new day's tasks to open tablets.
- The client reconnects forever with backoff; on reconnect `todayChanged` resends the current state, so nothing is missed.

## Importing the old vision board (data.json)
Deploy first and add the family members in the Parents tab, then:
```bash
npx wrangler d1 execute family-board --remote --command "select id, name from members"
node scripts/import-vision-json.mjs path/to/data.json --year 2027 --map satya=1,husband=2,son=3 > import.sql
npx wrangler d1 execute family-board --remote --file=import.sql
```
`--map` links the old board ids to the new member ids; the old `family` board maps automatically. Import into a year that has no board yet (don't press "Start 2027 board" first), or the categories will be duplicated.

## Tablet setup
- Open the URL in Safari/Chrome → **Add to Home Screen** (runs fullscreen).
- iPad: Settings → Accessibility → **Guided Access** to lock it to the app; Display → Auto-Lock → Never (keep it charging).
- Android: use **screen pinning** or a kiosk browser (e.g. Fully Kiosk).

## Notes / next ideas
- Times are stored in UTC; "today" and daily resets use `TZ` (Australia/Melbourne).
- Deleting a task/reward is a soft delete, so star history stays correct.
- The parent PIN is a light lock for a home tablet, not real security. For internet-facing use, put the app behind **Cloudflare Access** (free for up to 50 users).
- Ideas: recurring events, streaks/badges, weekly star summary email, photo screensaver, Google Calendar import, MCP server later.
