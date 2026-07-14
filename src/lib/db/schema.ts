import {
  boolean,
  integer,
  pgTable,
  text,
  timestamp,
  uuid,
} from "drizzle-orm/pg-core";

// Table names are prefixed rr_ so this schema can share a Postgres instance
// with the other radar apps.

/** Every blog post we've ever seen, keyed by URL. */
export const posts = pgTable("rr_posts", {
  id: uuid("id").primaryKey().defaultRandom(),
  researcherSlug: text("researcher_slug").notNull(),
  /** "blog" for articles/page-watch finds, "x" for tweets. */
  kind: text("kind").notNull().default("blog"),
  title: text("title").notNull(),
  url: text("url").notNull().unique(),
  publishedAt: timestamp("published_at", { withTimezone: true }),
  excerpt: text("excerpt").notNull().default(""),
  /** AI-generated 1–2 sentence summary (digest quality-of-life; may be null). */
  summary: text("summary"),
  /** True for posts ingested on a researcher's first-ever scan (no notify). */
  isBackfill: boolean("is_backfill").notNull().default(false),
  firstSeenAt: timestamp("first_seen_at", { withTimezone: true })
    .notNull()
    .defaultNow(),
  /** Set when the post was included in a sent digest. */
  digestId: uuid("digest_id"),
});

export const subscribers = pgTable("rr_subscribers", {
  id: uuid("id").primaryKey().defaultRandom(),
  email: text("email").notNull().unique(),
  /** Opaque token for one-click unsubscribe links. */
  token: text("token").notNull(),
  active: boolean("active").notNull().default(true),
  createdAt: timestamp("created_at", { withTimezone: true })
    .notNull()
    .defaultNow(),
  unsubscribedAt: timestamp("unsubscribed_at", { withTimezone: true }),
});

/** One row per digest run that found new posts. */
export const digests = pgTable("rr_digests", {
  id: uuid("id").primaryKey().defaultRandom(),
  createdAt: timestamp("created_at", { withTimezone: true })
    .notNull()
    .defaultNow(),
  subject: text("subject").notNull(),
  postCount: integer("post_count").notNull(),
  /** sent | partial | email_disabled | no_subscribers | failed */
  status: text("status").notNull(),
  sentCount: integer("sent_count").notNull().default(0),
  error: text("error"),
});

/** Per-researcher scan state. */
export const feedState = pgTable("rr_feed_state", {
  slug: text("slug").primaryKey(),
  lastCheckedAt: timestamp("last_checked_at", { withTimezone: true }),
  lastOkAt: timestamp("last_ok_at", { withTimezone: true }),
  /** ok | error */
  lastStatus: text("last_status"),
  lastError: text("last_error"),
  /** Content hash for page-watch entries. */
  pageHash: text("page_hash"),
  /** JSON array of same-host links last seen on a watched page. */
  pageLinks: text("page_links"),
  /**
   * Set after the first successful scan. Posts already present at that moment
   * are backfill; anything discovered later is genuinely new and notifiable.
   */
  baselinedAt: timestamp("baselined_at", { withTimezone: true }),
});
