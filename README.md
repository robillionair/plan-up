# Plan Up

**Make a plan. Send one link. Friends tap “I’m in”.**

Plan Up turns “we should do something” group-chat loops into an actual plan:
post an idea (sauna, run, coffee, board games), send one link, and friends
answer **I’m in / Maybe / Out** in the browser — **no app to install and no
account needed to answer**. That no-install link is the core idea: a plans app
is useless if your friends aren’t on it yet.

Live: https://robillionair.com/planup/

## v5/v6 Miro-simple (2026-12-31)

The Miro board is the source of truth: **PLAN / Contacts / Calendar /
Settings** bottom nav, orange = private, green = public, Make Plan /
Join Plan on top with a horizontally scrolling category row
(All / Dating / Food & Drink / Free Time / Nightlife / Sport & Fitness /
Travel / Other). Home = **New Activity +**, **Active** (plan card: group,
planner, category, title, start, location, photo, Max/Going/Maybe/Can't/
No response, chat preview that opens plan chat), **Recent** (＋ restarts
the same plan, editable), Make/Join + PRIVATE/PUBLIC segmented controls.
One obvious action per screen; dashboard/clutter hidden.

- **Creation**: category scroll row on top → subtype chips (popular first,
  search, show-all, custom) → when/where/who → details. Taxonomy: Dating
  (coffee/dinner/walk/activity/blind/double/speed/casual/serious/
  one-night stand), Food & Drink, Free Time, Nightlife, Sport (23
  subtypes), Travel, Other. Subtype auto-fills title/duration; stored as
  `category` + `subcategory` (migration 0008), shown on cards/swipe.
- **18+ gate**: Dating, Nightlife and alcohol subtypes (beer/wine/
  cocktails/bar/lounge/nightclub/…) require a logged-in account with age
  18+ in Profile — enforced in UI and API (403). Dating defaults private.
  Report plan + block organizer buttons on plan detail.
- **Add friend from the event**: ＋ Add friend on co-attendees/organizer →
  friend request (notification + Friends → Friend requests, accept/
  decline, sender pending/cancel, no duplicates, no email exposure).
  Migration 0007.
- **Calendar + Free Time, Groups + polls, plan chat, Recent → PlanGram,
  opt-in live location**: see v5 section below. Group plans default
  max-people to group size (editable smaller); plan members can add
  friends to an open plan (organizer notified).
- **Phone feel**: whole-card swipe drag from anywhere incl. text (velocity
  flick, spring-back, haptics, touch-action none), tactile press
  animations (scale under finger, spring back, chip pop, staggered lists,
  reduced-motion respected), no horizontal overflow at 360/390/412 px.
- **Install/mascot**: install UI disappears once installed and never
  returns after X unless re-enabled in Profile → Settings ("Show install
  prompt"); mascot tip X silences tips permanently ("Show mascot tips"
  toggle brings them back). Per-device persistence.
- Tests: 25/25. Migrations 0006–0008 applied to production D1.

## v5 Miro-board features (2026-12-31)

Built from Venno's Miro board (Plan / Contacts / Calendar / Settings,
Private orange / Public green, Active → Recent → ThePlanGram):

- **Calendar**: month view, Monday-first. Private day = orange, public =
  green, both = half-and-half, dots under the date, today outlined, tap a
  day to list its events. Tabs: All / Private / Public / **Free Time**.
- **Free Time**: set free/busy blocks (date range, optional weekly marker),
  share toggle (friends / groups / all / nobody), see friends'/group-mates'
  blocks and computed overlaps ("you're both free…") with one-tap Plan it.
- **Groups**: create (name, description, cover, members from friends),
  group page with members, admin/member roles, invite friends, leave,
  admin delete, group chat, make-a-plan-for-group (members auto-invited),
  and **polls** (activity or time options, vote/change vote, close poll →
  creates the plan from the winner and invites the group).
- **Plan chat**: members-only chat inside the plan (organizer/invited/
  "I'm in"), reply quotes, reactions (❤️😂👍🔥🎉), basic seen-by. Comments
  still exist below for everyone with the link.
- **Recent → ThePlanGram**: finished plans sit in Recent for 7 days
  (share / repeat / delete-from-my-view / edit, who saw the invite, who
  checked in "I was there"), then live in the PlanGram photo grid: cover +
  uploaded photos with captions, category filter, private/public toggle
  (private only your own/invited), **TOP day / week / month / all-time**
  leaderboard by likes. Note: PlanGram lists finished plans in the chosen
  period while Recent highlights the first 7 days (not a strict day-8 gate).
- **Small board items**: plan duration slider (+hours, shown on the plan),
  member-limit slider in create, invite seen-tracking (organizer sees who
  opened the plan).
- **Live location**: strictly opt-in per plan. Members only, sharing window
  opens 2 h before start and auto-expires at plan end, stop deletes the
  pin. Foreground only — the phone sends position while the plan page is
  open and sharing is on; no background tracking. Privacy copy is on the card.
- **Nav**: Home / Swipe / + / Calendar / More (My plans, Groups, Friends,
  PlanGram, Map, Profile).
- **Phone feel**: swipe card owns the screen (banner/headline hidden in
  swipe mode), `touch-action:none` (no scroll fighting), velocity flick +
  spring-back physics, haptics (`navigator.vibrate`) at the decision
  threshold / on swipe / match moment, 82 px thumb-zone ♥ button above the
  bottom nav, safe-area insets, 100dvh layouts, no horizontal overflow,
  ≥44 px tap targets, viewport-fit cover.
- **Install prompt**: disappears once installed (standalone/fullscreen/
  minimal-ui display-mode, `navigator.standalone`, `appinstalled` event,
  `getInstalledRelatedApps()` + manifest `related_applications`) and never
  shows inside the installed app. **X on the banner = gone permanently**
  (no snooze); re-enable only via Profile → Settings → "Show install
  prompt". Same for the blob: X on a mascot tip silences tips permanently,
  Profile → Settings → "Show mascot tips" brings them back. Both persist
  per device (localStorage).
- Migration `migrations/0006_v5_miro.sql` (applied to production D1,
  recorded in `d1_migrations`). Tests: 23/23.

## v4 app polish (2026-12-31)

- **Logged-in app shell**: after login you land in the app (greeting, stats,
  quick actions, up-next, notifications, public feed) — the landing page is
  for logged-out visitors. Bottom nav: Home / Swipe / + / Plans / Profile.
- **Swipe / Discover**: card deck of public plans. Drag, buttons or arrow
  keys. Right = request to join (organizer approves for real user events),
  left = not interested (persisted per account, localStorage when anonymous),
  undo last swipe, full plans can't be swiped right. Accepted joins get a
  full-screen **"It's a plan!"** match moment (confetti, cover + mascot,
  green accent, See plan / Keep swiping).
- **Tallinn seed**: 40 made-up events all over Tallinn (Kalamaja, Telliskivi,
  Kadriorg, Pirita, Lasnamäe, Mustamäe, Nõmme, …) with pins, capacities and
  who's-in counts, seeded by `migrations/0005_demo_seed.sql`. Per
  Robin-Kevin's call they carry **no demo/sample wording in the UI**;
  internally `is_demo=1` (deletion flag) + `auto_accept=1` (swipe-right is
  accepted instantly and lands in My plans; real user public events keep
  owner approval). Delete all seed:
  `DELETE FROM responses/join_requests/comments WHERE plan_id IN (SELECT id FROM plans WHERE is_demo=1); DELETE FROM plans WHERE is_demo=1;`
- **Mascot**: the coral blob from the welcome video (original SVG) is the
  guide (feature tips, empty states, PUSH ME), the favicon
  (`public/favicon.svg`) and the app icons (`public/icons/`, 192/512/
  maskable/apple-touch).
- **PWA install**: `manifest.webmanifest` (standalone, `/planup/` scope) +
  `sw.js` (shell cache, network-first navigation, `/api/` and video never
  cached). Android/Chrome: custom Install banner via `beforeinstallprompt`.
  **iPhone: yes, possible** — iOS has no install-prompt API, so the app
  detects iOS Safari and shows Share → Add to Home Screen instructions;
  it then opens full screen like a native app.
- **More features**: category picker at creation (11 categories, stored,
  used for art/chips/search), search + soonest/nearest sort on the public
  feed, in-app notifications (join requests/decisions, comments, invites,
  responses) with bell badge.
- **Photos**: event cover picker (12 preset neon scenes) + cover image URL
  + upload; profile avatar blob presets (8 colours) + photo URL + upload.
  Uploads are client-side resized/compressed to a small JPEG (≤900 px,
  ≤180 KB), auth required, server validates magic bytes + size + per-user
  cap (40), served at `/planup/api/images/<id>` (alias `/planup/media/<id>`)
  with immutable caching; replacing an avatar deletes the old image.
- **Photo storage / R2**: uploads currently store as base64 chunks in D1
  (works today, €0). Code is R2-ready: if the Worker has an R2 binding
  `MEDIA`, new uploads go to R2 automatically. **R2 is not enabled on the
  account yet** (API returns 10042 "Please enable R2 through the Cloudflare
  Dashboard"). Enabling needs a payment method on file even for the free
  tier (10 GB-month storage, 1M writes, 10M reads/month, $0 egress;
  overage $0.015/GB-month). Steps for Robin-Kevin: Cloudflare Dashboard →
  R2 Object Storage → enable/purchase R2 plan (add payment method; $0 while
  inside free tier) → create bucket `planup-media` → tell Muse, who binds
  it as `MEDIA` to Worker `planup` (keeping the D1 `DB` binding) and
  redeploys. Workers KV free tier (1 GB, 100k reads/day, 1k writes/day)
  was evaluated and not used: D1 chunks are already live and KV's write cap
  is worse for uploads. Preset art/icons ship in the repo/Worker bundle.
- UI component styling inspired by uiverse.io patterns (glass cards,
  gradient-glow buttons, neon chips, skeleton shimmer) — original CSS,
  no copied code.
- Migrations `0003_v4.sql`, `0004_images.sql`, `0005_demo_seed.sql` applied
  to production D1 2026-12-31 and recorded in `d1_migrations`. Tests 17/17.

## Design (v3, 2026-12-31)

Neon-sunset restyle (original artwork/CSS/SVG only — palm silhouettes,
neon pink/cyan/purple gradients, chrome-gloss headline type, beach-party
energy; no third-party game assets/logos/fonts): sunset hero, neon-glow
bottom nav and cards. Dark theme = neon night, light = pastel sunset;
both follow system preference with manual toggle. Home is now also a
landing page: hero + map + public plans first (app stays one tap away),
then how-it-works (3 steps), group-chat-vs-Plan-Up, feature grid, jingle
banner and CTA. Logged-in users get a My plans shortcut in the hero.

## Profiles (2026-12-31)

Optional public profile card per account: display name, bio, age
(optional, 18–120 validated), Instagram handle (optional, format
validated, links out), city, interests/tags. Edited in Profile →
"Your public profile"; shown when others tap your name on a plan
(organizer/attendees/comments/join requests) or in Friends, with
plans hosted/joined counts. Privacy: optional fields are only shown
if filled in; email and invite code are never in the public profile.
No photo upload yet — gradient initial avatar. Migration
`0002_profile.sql` applied remotely 2026-12-31 and recorded in
`d1_migrations`. API: `PATCH /api/me/profile` (own profile only),
`GET /api/users/:id/profile` (public card).

## Design (v2, 2026-12-30)

Consumer-grade redesign, original (no Marco branding/text/assets): map-first
home with category filter chips and custom emoji pins, floating bottom
navigation (Map / Plans / + New / Friends / Profile), plan cards with
category gradient art, date badges and who's-in avatar stacks, plan detail
hero art, designed empty states. **Light + dark themes**: follows the system
preference by default; the ◐/🌙/☀️ header toggle (and Profile button) switches
manually and persists the choice in localStorage (`planup_theme`); dark mode
also darkens the OSM tiles via a CSS filter. Category art is guessed
client-side from title keywords — no photos, no external assets beyond
Leaflet/OSM. API and data model unchanged from v1.

## Welcome jingle (2026-12-30)

Registering shows a full-screen sunset **PUSH ME** screen — one big
red button; tapping it plays the welcome video full screen
(`requestFullscreen` where supported, 100dvh overlay fallback e.g.
iPhone Safari, `playsinline`, `object-fit: contain` so characters and
the PLAN UP end frame are never cropped; gradient fills the bars).
Skip always available; video end returns home. First login on a
device shows it once too (localStorage `planup_jingle_seen`); replay
anytime from Profile → “🎵 Replay welcome song” or the landing-page
PUSH ME banner. Five CSS blob characters dance while the
welcome video plays with karaoke lyrics matching its script: a lonely
grey blob (“Fuck… I don't have any plans”), voice-over (“You fucked
up — because you didn't Plan Up!”), then party mode (“Don't fuck up
your night 'cause you didn't Plan Up! Plan Up! Plan Up!”).
Tap-to-play (browsers block audio autoplay), skip/close always
visible, light+dark aware, reduced-motion respected.
Playback is video-first: `public/welcome.mp4` is the 8s generated
grey-to-party clip (540×960 H.264/AAC faststart, 852,852 bytes,
SHA-256 `92347ed267b319ab13f0908c53eabce215edab1229a2496ffe9ba0985f947b97`,
compressed from the 8.3 MB 720×1280 original; swapped in 2026-12-30
replacing the first ~5s jingle clip). The frontend loads it as
`welcome.mp4?v=grey2` and the Worker edge-cache key carries the same
version, so replacing the video again means bumping that version in
both places (`public/index.html`, `scripts/build-worker.mjs`).
Embedding it in the Worker bundle was impractical (upload size), and
R2 is not enabled on the account, so production serves it from the
existing D1 database: base64 chunks in `static_asset_chunks`,
reassembled by the Worker at `/planup/welcome.mp4` with edge caching
and Range support. To replace the video, re-upload its base64 chunks
to that table (or, once Git/Pages auto-deploy exists, Pages will serve
`public/welcome.mp4` directly). If the video is absent or fails, a
WebAudio-synthesized jingle (melody + beat + bass, no audio
files/services) plays instead.

Redeploy the Worker after frontend changes:
`node scripts/build-worker.mjs` bundles API + static assets into
`/tmp/planup-worker.js`; upload it as Worker `planup` with the D1 `DB`
binding (route `robillionair.com/planup*` already set).

## Features (v1)

- **Create in under 30 seconds** — title, date/time, place, optional map pin
  (OpenStreetMap/Leaflet, free tiles), note, optional capacity, optional
  weekly/monthly repeat (materialises the next 8 weekly / 6 monthly dates).
  Creator name only; account optional. You get a shareable link
  (`?p=<code>`), copy/WhatsApp/native-share buttons.
- **Answer by link, no signup** — open the link, add your name, tap
  I’m in / Maybe / Out, optionally say what you’re bringing. Answering again
  with the same name updates your answer instead of duplicating it.
- **Accounts (optional)** — email + password signup/login, session cookie.
  Logged-in users get My plans (created + invited + answered), a friends
  list, and can invite friends to plans. **v1 limits, honestly:** no email
  verification and no password reset (no mail service yet), no rate limiting
  beyond Cloudflare’s edge — use a unique password you’ll remember.
- **Friends via code/link** — every account has an invite code and link
  (`?friend=<code>`); opening it and signing up/logging in adds you as
  friends automatically (mutual). Add by code works too.
- **Private vs public plans** — private (default) is visible only via the
  link or to invited friends, and link holders answer directly. Public plans
  appear on the public map/feed; anyone can **request to join** (name +
  optional message, account optional) and the organizer approves/declines.
  Capacity is enforced for “in” answers and approvals.
- **Public map near you** — public plans pinned on an OpenStreetMap map;
  optional “use my location” (browser permission) centres the map and sorts
  by distance. Location is used on-device only and never stored; the only
  coordinates saved are the pin a creator deliberately sets. No live tracking.
- **Comments** on each plan (name only, or your account name).
- **Who’s bringing what** — per-person “bringing” field shown in the list.
- **Split costs** — add expenses (who paid, amount, what for); the total is
  split between the organizer and everyone who’s “in”, with per-person
  paid/balance (“owes / gets back”). Organizer can delete expenses.
- **Nudges** — organizer can “nudge the maybes”; anyone can ask “Still on?”.
  Nudges show on the plan page. **v1 sends no push/email notifications** —
  re-share the link to actually reach people.
- **Add to calendar** — `.ics` download per plan.
- **Edit/cancel** — organizer only, via account ownership or the creator
  token stored on the creating device (localStorage). Cancel one occurrence
  or this-and-future repeats.
- **Demo** — one clearly labelled DEMO public plan is seeded so the map/feed
  isn’t empty on day one. Delete the `code='demo'` row in D1 to remove it.
- No ads, no tracking, English UI, phone-first, works in any modern browser.

## Architecture

No build step, no npm dependencies — Cloudflare Pages serves files as-is:

```
public/                     static frontend (relative paths, subpath-safe)
  index.html
  styles.css
  js/app.js                 UI (Leaflet via CDN for OSM maps)
functions/api/[[path]].js   Pages Function: the whole JSON API under /api/
migrations/0001_init.sql    D1 schema (+ labelled demo plan)
migrations/0002_profile.sql profile fields (bio/age/instagram/city/interests)
migrations/0003_v4.sql      categories, swipe dismissals, notifications
migrations/0004_images.sql  avatars, covers, image uploads, auto_accept
migrations/0005_demo_seed.sql 40 Tallinn seed events (is_demo=1, auto_accept=1)
public/manifest.webmanifest + sw.js + favicon.svg + icons/  PWA + mascot
tests/api.test.mjs          Node tests (node:sqlite D1 shim)
wrangler.toml               Pages + D1 binding config
```

Data lives in **Cloudflare D1** (binding `DB`): `users`, `sessions`,
`friends`, `plans`, `responses`, `plan_invites`, `join_requests`,
`comments`, `expenses`, `nudges`.

### Auth implementation

- Passwords: PBKDF2-SHA256, 100,000 iterations, per-user 16-byte random salt
  (WebCrypto). Plaintext passwords are never stored or logged.
- Sessions: opaque 32-byte random token in an `HttpOnly; Secure;
  SameSite=Lax` cookie (30 days); only its SHA-256 hash is stored in D1.
- Creator tokens (account-less organizing): random token returned once at
  creation, kept in the creator’s localStorage, SHA-256 hash stored in D1;
  sent as `x-creator-token` for edit/cancel/approve actions.
- Known v1 limits: no email verification, no password reset, no login rate
  limiting / lockout, no 2FA. Add a mail provider + rate limiting before
  promoting accounts heavily.

### API (all under `/api/`)

```
GET  /api/health
POST /api/auth/signup | /api/auth/login | /api/auth/logout
GET  /api/me                       user, friends, my/invited/answered plans, pending join requests
PATCH /api/me/profile              edit own public profile (name/bio/age/instagram/city/interests)
GET  /api/users/:id/profile        public profile card (no email/invite code)
POST /api/friends/add              {code}
POST /api/plans                    create (auth optional) -> plan, occurrences, creator_token
GET  /api/plans/public             public feed/map pins
GET  /api/plans/discover           swipe deck (excludes own/dismissed/requested)
POST /api/plans/:code/dismiss      swipe left (persisted when logged in)
POST /api/plans/:code/join-request/cancel  undo swipe right
GET  /api/me/notifications         in-app notifications
POST /api/me/notifications/read    mark read
POST /api/images                   upload photo (auth, <=180KB, R2 if bound else D1)
GET  /api/images/:id               serve uploaded photo (alias /media/:id)
POST /api/plans/by-codes           {codes[]} summaries (device My plans)
GET  /api/plans/:code              plan + responses/comments/expenses/split/nudges
POST /api/plans/:code/respond      {name,status:in|maybe|out,bringing}
POST /api/plans/:code/join-request {name,message}        (public plans)
POST /api/plans/:code/join-requests/:id/decision         (organizer)
POST /api/plans/:code/comments     {name,body}
POST /api/plans/:code/expenses     {payer_name,amount,description}
POST /api/plans/:code/expenses/:id/delete                (organizer)
POST /api/plans/:code/nudge        {type:maybe|still_on}
POST /api/plans/:code/invite-friends {friend_ids[]}      (organizer + account)
PATCH /api/plans/:code             edit (organizer)
POST /api/plans/:code/cancel       {scope:this|future}   (organizer)
GET  /api/plans/:code/ics          calendar file
```

## Hosting / deploy (Cloudflare free tier)

Production setup (2026-12-30):

1. D1 database `planup` created; `migrations/0001_init.sql` applied remotely
   and recorded in `d1_migrations`. Its ID is in `wrangler.toml` (identifier,
   not a secret).
2. **Live now** as a Cloudflare Worker named `planup` (same API code as
   `functions/api/[[path]].js`, static files embedded) with D1 binding `DB`,
   on route `robillionair.com/planup*`. No secrets/env vars needed.
3. **Source of truth:** GitHub repo
   [robillionair/plan-up](https://github.com/robillionair/plan-up)
   (created by Robin-Kevin 2026-12-31; note the hyphen). Production
   stays on the Worker above (redeploy on change via
   `scripts/build-worker.mjs`); Git-integrated Pages auto-deploy is
   deliberately not switched on yet because it would need a
   `planup-proxy` Worker in front of the existing route — evaluate
   before changing, do not break the live route. The frontend uses
   only relative paths, so it works at a domain root and under the
   subpath. `public/welcome.mp4` is in the repo but production still
   serves it from D1 chunks (see Welcome jingle).

Costs: Cloudflare Pages + D1 + Workers free tiers cover a prototype and
early real users (€0). OpenStreetMap tiles and Leaflet are free (attribution
shown). Costs only appear at real scale (hosting/tile traffic) or if native
store apps are added later (Apple €99/year, Google $25 once) — web-first
avoids both.

### Local development

```bash
npm test                                        # API tests (Node 20+)
npx wrangler d1 migrations apply planup --local
npx wrangler pages dev public                   # http://localhost:8788
```

## Roadmap / deliberately not in v1

- Push/email notifications (nudges and join requests are page-visible only).
- Email verification + password reset; login rate limiting.
- Editing a whole recurring series at once (edit is per occurrence;
  cancel supports this-and-future).
- Photo uploads (profile avatar is a gradient initial for now), chat threads, payments for split costs (balances only).
