# Researcher Radar

Curated directory of personal blogs by **OpenAI & Anthropic researchers — current
staff and alumni** — checked once a day. When someone publishes, subscribers get
one email digest with the new posts.

**Live:** https://researcher-radar.vercel.app

## How it works

- **The roster** ([src/lib/researchers.ts](src/lib/researchers.ts)) is the product:
  ~41 hand-curated entries (39 people + 2 team blogs) with verified feed URLs,
  affiliation tags (`anthropic/openai × current/alumni`), topics, and a note on
  why each blog matters. Edit this file to add/remove researchers, then run
  `npm run verify-feeds` to validate feeds before deploying.
- **Daily check** (Vercel cron, 06:30 UTC → `/api/cron/check`):
  - Blogs with RSS/Atom feeds are parsed properly.
  - Blogs without feeds are **page-watched**: we diff the set of content
    links on the page between checks. 1–3 new links → ingested as posts (title
    fetched from the page); more → a single "new activity" notice.
  - Researchers whose main outlet is X (`xHandle` in the roster) get their
    **original tweets tracked** (no replies/RTs, max 5 per digest, no AI
    summary) via a keyless three-tier pipeline in [src/lib/x.ts](src/lib/x.ts):
    Twitter's syndication embed API → jina reader → Brave search + fxtwitter.
    Caveat: these free mirrors lag the live timeline by weeks; truly live
    tracking needs an [xcancel.com](https://xcancel.com) RSS whitelist (email
    them the reader ID) or a paid X API tier.
  - A researcher's **first scan is a baseline**: existing posts are ingested as
    backfill and never notified. Only posts discovered on later scans (and
    published within 60 days) trigger email.
- **Digests**: new posts get a 1–2 sentence Claude summary (falls back to the
  feed excerpt), are recorded in the DB (visible at `/digests`), and are emailed
  to active subscribers via Resend with one-click unsubscribe links.
- **RSS out**: everything the radar picks up is also republished at
  `/api/feed.xml` for feed-reader users.

## Stack

Next.js 16 · Tailwind 4 · Drizzle ORM · Neon Postgres (prod, `rr_`-prefixed
tables in the shared instance) / PGlite (local dev, zero setup) · Resend ·
Anthropic API (claude-haiku summaries).

## Env vars (see .env.example)

| Var | Required | Notes |
| --- | --- | --- |
| `DATABASE_URL` | prod only | local dev uses embedded PGlite |
| `CRON_SECRET` | prod | Vercel cron auth; manual runs: `/api/cron/check?key=…` |
| `ANTHROPIC_API_KEY` | optional | enables AI summaries in digests |
| `RESEND_API_KEY` | **for email** | without it digests are recorded but not sent (`email_disabled`) |
| `EMAIL_FROM` | for email | verified sender, e.g. `Researcher Radar <radar@yourdomain.com>` |
| `SITE_URL` | prod | used in email links |

### Activating email delivery

Email sending is **not yet configured**. Two options:

**A. Full delivery to all subscribers (needs a domain you own).**
Resend (like every provider) verifies sending domains via DNS records, so the
domain must be one whose DNS you control — `researcher-radar.vercel.app`
belongs to Vercel and can never be verified. The sending domain does **not**
have to match the site's domain; any domain you own works:

1. In Resend: Domains → Add Domain (e.g. `yourdomain.com` or
   `mail.yourdomain.com`), add the DNS records it gives you at your registrar,
   wait for "Verified".
2. `vercel env add RESEND_API_KEY production` and
   `vercel env add EMAIL_FROM production` → `Researcher Radar <radar@yourdomain.com>`.
3. Redeploy. The next digest goes out; history is on `/digests`.

**B. Personal-digest mode, no domain needed (delivers only to you).**
With just `RESEND_API_KEY` set and `EMAIL_FROM` unset, the app sends from
Resend's test sender `onboarding@resend.dev`, which Resend only delivers to
the email address on your Resend account. Other subscribers won't receive
mail (their sends fail individually; yours still goes through), and digests
keep being recorded on `/digests`. Upgrade to option A any time by adding
`EMAIL_FROM`.

## Dev

```bash
npm install
npm run dev            # http://localhost:3400 via workspace launch.json (or default port)
npm run verify-feeds   # validate every roster feed / watched page
npm run db:generate    # regenerate SQL after schema changes
```

To apply schema changes to the shared production DB, run the generated SQL in
`drizzle/` manually (don't `drizzle-kit push` against the shared instance — it
would try to reconcile the other apps' tables).

## Operational notes

- First-scan baseline means a fresh DB never spams subscribers.
- Re-running the check is idempotent (URL-unique posts, daily-unique activity notices).
- Feed failures are recorded per researcher in `rr_feed_state` and reported in
  the check summary; the roster's willdepue.com entry was dropped after its
  domain began serving spam — worth re-checking links occasionally.
