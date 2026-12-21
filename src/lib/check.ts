// The daily check: fetch every roster feed / watched page, ingest new posts,
// and — when something genuinely new appears — record a digest and email it
// to active subscribers.
//
// First-scan semantics: a researcher's first successful scan ingests their
// existing posts as backfill (isBackfill = true, no notification). Only posts
// discovered on later scans notify, and only if published within
// NOTIFY_MAX_AGE_DAYS (guards against feed glitches resurfacing archives).
// Tweets use the much shorter X_NOTIFY_MAX_AGE_DAYS: the timeline is read in
// full every day, so anything older was either seen already or missed during
// an outage, and is kept on the site without being emailed.

import { canonicalAlignmentUrl, planAlignmentWatch, readAlignmentSnapshot } from "./alignment-watch";
import { RESEARCHERS, type Researcher } from "./researchers";
import {
  extractLinks,
  fetchFeed,
  fetchPageHtml,
  fetchTitleAndDescription,
  mapWithConcurrency,
  sha256Hex,
  stripHtml,
  type FeedItem,
} from "./feeds";
import {
  newId,
  readTable,
  saveTable,
  updateTable,
  type Digest,
  type FeedState,
  type Post,
} from "./store";
import { discoverUserTweets, tweetTitle } from "./x";
import { summarizePost } from "./ai";
import {
  digestSubject,
  emailEnabled,
  renderDigestHtml,
  sendEmails,
  unsubscribeUrl,
  type DigestEmailPost,
} from "./email";

const NOTIFY_MAX_AGE_DAYS = 60;
/** Tweets older than this go on the site but not into the digest. */
const X_NOTIFY_MAX_AGE_DAYS = 3;
const MAX_ITEMS_PER_FEED = 30;
const MAX_AI_SUMMARIES_PER_RUN = 12;
/** An active poster shouldn't dominate the digest — cap tweets per person per run. */
const MAX_NOTIFIABLE_TWEETS = 5;

interface NewPost {
  postId: string;
  researcher: Researcher;
  kind: "blog" | "x";
  title: string;
  url: string;
  publishedAt: Date | null;
  excerpt: string;
}

interface ResearcherResult {
  slug: string;
  ok: boolean;
  error?: string;
  ingested: number;
  notifiable: NewPost[];
}

export interface CheckSummary {
  trigger: string;
  tookMs: number;
  checked: number;
  ok: number;
  failed: { slug: string; error: string }[];
  ingested: number;
  newPosts: number;
  digest: null | {
    id: string;
    subject: string;
    postCount: number;
    status: string;
    sentCount: number;
  };
}

// ── In-memory working set ────────────────────────────────────────────────────
// The check loads posts and feed state once, mutates them in memory (all
// mutations are synchronous, so the concurrent per-researcher scans can't
// interleave mid-update), and saves both tables when the scans finish.

interface Session {
  posts: Post[];
  byUrl: Map<string, Post>;
  feedState: Map<string, FeedState>;
}

async function openSession(): Promise<Session> {
  const [posts, states] = await Promise.all([
    readTable("posts", { fresh: true }),
    readTable("feed_state", { fresh: true }),
  ]);
  return {
    posts,
    byUrl: new Map(posts.map((p) => [p.url, p])),
    feedState: new Map(states.map((s) => [s.slug, s])),
  };
}

async function saveSession(s: Session): Promise<void> {
  await Promise.all([
    saveTable("posts", s.posts),
    saveTable("feed_state", [...s.feedState.values()]),
  ]);
}

type NewPostValues = Pick<Post, "researcherSlug" | "title" | "url"> &
  Partial<Pick<Post, "kind" | "publishedAt" | "excerpt" | "isBackfill">>;

/** Insert unless the URL is already known; returns the new row or null. */
function insertPost(s: Session, v: NewPostValues): Post | null {
  if (s.byUrl.has(v.url)) return null;
  const row: Post = {
    id: newId(),
    researcherSlug: v.researcherSlug,
    kind: v.kind ?? "blog",
    title: v.title,
    url: v.url,
    publishedAt: v.publishedAt ?? null,
    excerpt: v.excerpt ?? "",
    summary: null,
    isBackfill: v.isBackfill ?? false,
    firstSeenAt: new Date(),
    digestId: null,
  };
  s.posts.push(row);
  s.byUrl.set(row.url, row);
  return row;
}

export async function runCheck(trigger: "cron" | "manual"): Promise<CheckSummary> {
  const started = Date.now();
  const s = await openSession();

  const results = await mapWithConcurrency(RESEARCHERS, 6, (r) =>
    checkResearcher(s, r),
  );
  await saveSession(s);

  const notifiable = results.flatMap((r) => r.notifiable);
  let digest: CheckSummary["digest"] = null;
  if (notifiable.length > 0) {
    digest = await buildAndSendDigest(s, notifiable);
  }

  return {
    trigger,
    tookMs: Date.now() - started,
    checked: results.length,
    ok: results.filter((r) => r.ok).length,
    failed: results
      .filter((r) => !r.ok)
      .map((r) => ({ slug: r.slug, error: r.error ?? "unknown" })),
    ingested: results.reduce((n, r) => n + r.ingested, 0),
    newPosts: notifiable.length,
    digest,
  };
}

// ── Per-researcher check ─────────────────────────────────────────────────────

async function checkResearcher(s: Session, r: Researcher): Promise<ResearcherResult> {
  const state = s.feedState.get(r.slug);
  const isFirstScan = !state?.baselinedAt;

  // A researcher can have several sources: feeds OR a watched page, plus an
  // optional X account. X-only entries (x.com blogUrl, no feeds) skip
  // page-watching — there's nothing to diff on x.com without JS.
  const watchTarget = r.pageUrl ?? r.blogUrl;
  const xOnly =
    Boolean(r.xHandle) && r.feeds.length === 0 && /(?:^|\/\/)(?:www\.)?x\.com/.test(watchTarget);
  const sources: Array<() => Promise<ModeResult>> = [];
  if (r.feeds.length > 0) {
    sources.push(() => checkViaFeeds(s, r, isFirstScan));
  } else if (!xOnly) {
    sources.push(() => checkViaPage(s, r, isFirstScan, state?.pageLinks ?? null));
  }
  if (r.xHandle) {
    sources.push(() => checkViaX(s, r, isFirstScan));
  }

  const outcomes = await Promise.all(
    sources.map((run) =>
      run().then(
        (value) => ({ ok: true as const, value }),
        (err) => ({
          ok: false as const,
          error: err instanceof Error ? err.message : String(err),
        }),
      ),
    ),
  );

  const succeeded = outcomes.filter((o) => o.ok);
  const errors = outcomes.filter((o) => !o.ok).map((o) => o.error);

  if (succeeded.length === 0) {
    const msg = errors.join("; ") || "all sources failed";
    upsertState(s, r.slug, {
      lastCheckedAt: new Date(),
      lastStatus: "error",
      lastError: msg.slice(0, 500),
    });
    return { slug: r.slug, ok: false, error: msg, ingested: 0, notifiable: [] };
  }

  const merged: ModeResult = {
    ingested: succeeded.reduce((n, o) => n + o.value.ingested, 0),
    notifiable: succeeded.flatMap((o) => o.value.notifiable),
    pageHash: succeeded.find((o) => o.value.pageHash !== undefined)?.value.pageHash,
    pageLinks: succeeded.find((o) => o.value.pageLinks !== undefined)?.value.pageLinks,
  };

  upsertState(s, r.slug, {
    lastCheckedAt: new Date(),
    lastOkAt: new Date(),
    lastStatus: "ok",
    // Partial source failures (e.g. X hiccup while the blog is fine) are
    // recorded without failing the researcher.
    lastError: errors.length ? errors.join("; ").slice(0, 500) : null,
    baselinedAt: state?.baselinedAt ?? new Date(),
    ...(merged.pageHash !== undefined ? { pageHash: merged.pageHash } : {}),
    ...(merged.pageLinks !== undefined ? { pageLinks: merged.pageLinks } : {}),
  });

  return {
    slug: r.slug,
    ok: true,
    ingested: merged.ingested,
    notifiable: merged.notifiable,
  };
}

/** What one researcher's scan produced, regardless of mode. */
interface ModeResult {
  ingested: number;
  notifiable: NewPost[];
  pageHash?: string;
  pageLinks?: string;
}

async function checkViaFeeds(
  s: Session,
  r: Researcher,
  isFirstScan: boolean,
): Promise<ModeResult> {
  const seen = new Map<string, FeedItem>();
  const errors: string[] = [];
  for (const feedUrl of r.feeds) {
    const res = await fetchFeed(feedUrl);
    if (!res.ok) {
      errors.push(`${feedUrl}: ${res.error}`);
      continue;
    }
    for (const item of res.feed.items.slice(0, MAX_ITEMS_PER_FEED)) {
      if (!seen.has(item.url)) seen.set(item.url, item);
    }
  }
  if (seen.size === 0) {
    throw new Error(errors.join("; ") || "no items in any feed");
  }

  const items = [...seen.values()];
  const inserted = items.flatMap(
    (it) =>
      insertPost(s, {
        researcherSlug: r.slug,
        title: it.title,
        url: it.url,
        publishedAt: it.publishedAt,
        excerpt: it.excerpt,
        isBackfill: isFirstScan,
      }) ?? [],
  );

  const cutoff = Date.now() - NOTIFY_MAX_AGE_DAYS * 24 * 60 * 60 * 1000;
  const notifiable: NewPost[] = isFirstScan
    ? []
    : inserted
        .filter((p) => p.publishedAt == null || p.publishedAt.getTime() >= cutoff)
        .map((p) => ({
          postId: p.id,
          researcher: r,
          kind: "blog" as const,
          title: p.title,
          url: p.url,
          publishedAt: p.publishedAt,
          excerpt: p.excerpt,
        }));

  return { ingested: inserted.length, notifiable };
}

/**
 * X posts from the profile timeline (see lib/x.ts for the fallback tiers).
 * New tweets from the last X_NOTIFY_MAX_AGE_DAYS are capped at
 * MAX_NOTIFIABLE_TWEETS per run for the digest; the rest are still ingested
 * and shown on the site.
 */
async function checkViaX(
  s: Session,
  r: Researcher,
  isFirstScan: boolean,
): Promise<ModeResult> {
  const tweets = await discoverUserTweets(r.xHandle!);
  // A quiet week on X (or nothing freshly indexed) is normal, not an error.
  if (tweets.length === 0) return { ingested: 0, notifiable: [] };

  const inserted = tweets.flatMap(
    (t) =>
      insertPost(s, {
        researcherSlug: r.slug,
        kind: "x",
        title: tweetTitle(t.text),
        url: t.url,
        publishedAt: t.publishedAt,
        excerpt: t.text.length > 300 ? t.text.slice(0, 299) + "…" : t.text,
        isBackfill: isFirstScan,
      }) ?? [],
  );

  const cutoff = Date.now() - X_NOTIFY_MAX_AGE_DAYS * 24 * 60 * 60 * 1000;
  const notifiable: NewPost[] = isFirstScan
    ? []
    : inserted
        .filter((p) => p.publishedAt == null || p.publishedAt.getTime() >= cutoff)
        .sort(
          (a, b) =>
            (b.publishedAt?.getTime() ?? 0) - (a.publishedAt?.getTime() ?? 0),
        )
        .slice(0, MAX_NOTIFIABLE_TWEETS)
        .map((p) => ({
          postId: p.id,
          researcher: r,
          kind: "x" as const,
          title: p.title,
          url: p.url,
          publishedAt: p.publishedAt,
          excerpt: p.excerpt,
        }));

  return { ingested: inserted.length, notifiable };
}

/**
 * Feed-less blogs: diff the set of same-host links on the page between daily
 * checks. New links are treated as new posts (their titles fetched
 * individually); text churn like vote counts or dates never fires. A large
 * jump in links (site redesign) collapses into one generic notification.
 */
async function checkViaPage(
  s: Session,
  r: Researcher,
  isFirstScan: boolean,
  prevLinksJson: string | null,
): Promise<ModeResult> {
  if (r.slug === "anthropic-alignment") {
    return checkAlignmentPages(s, r, isFirstScan, prevLinksJson);
  }

  const page = r.pageUrl ?? r.blogUrl;
  const res = await fetchPageHtml(page);
  if (!res.ok) throw new Error(`${page}: ${res.error}`);
  const links = extractLinks(res.html, page);
  if (links.length === 0) throw new Error(`${page}: no same-host links found`);
  const pageLinks = JSON.stringify(links);
  const pageHash = await sha256Hex(pageLinks);

  let prev: string[] | null = null;
  if (prevLinksJson) {
    try {
      prev = JSON.parse(prevLinksJson) as string[];
    } catch {
      prev = null;
    }
  }

  if (isFirstScan || !prev) {
    return { ingested: 0, notifiable: [], pageHash, pageLinks };
  }

  const prevSet = new Set(prev);
  const newLinks = links.filter((l) => !prevSet.has(l));
  if (newLinks.length === 0) {
    return { ingested: 0, notifiable: [], pageHash, pageLinks };
  }

  const notifiable: NewPost[] = [];
  let ingested = 0;

  if (newLinks.length <= 3) {
    // Likely actual new posts — ingest each with its real title.
    for (const link of newLinks) {
      const meta = await fetchTitleAndDescription(link);
      const title = meta.title ?? `New on ${r.blogName}`;
      const inserted = insertPost(s, {
        researcherSlug: r.slug,
        title,
        url: link,
        publishedAt: new Date(),
        excerpt: meta.description,
        isBackfill: false,
      });
      if (inserted) {
        ingested++;
        notifiable.push({
          postId: inserted.id,
          researcher: r,
          kind: "blog",
          title,
          url: link,
          publishedAt: new Date(),
          excerpt: meta.description,
        });
      }
    }
  } else {
    // Too many new links to be individual posts (redesign, nav change):
    // one generic pointer, idempotent per day via the dated URL.
    const today = new Date().toISOString().slice(0, 10);
    const url = `${r.blogUrl}#update-${today}`;
    const inserted = insertPost(s, {
      researcherSlug: r.slug,
      title: `New activity on ${r.blogName}`,
      url,
      publishedAt: new Date(),
      excerpt: `${newLinks.length} new links appeared since the last daily check — visit the blog to see what's new.`,
      isBackfill: false,
    });
    if (inserted) {
      ingested++;
      notifiable.push({
        postId: inserted.id,
        researcher: r,
        kind: "blog",
        title: `New activity on ${r.blogName}`,
        url: r.blogUrl,
        publishedAt: new Date(),
        excerpt: `Something changed on ${r.blogName} — visit the blog to see what's new.`,
      });
    }
  }

  return { ingested, notifiable, pageHash, pageLinks };
}

/** Use only verified content cards from both Anthropic Alignment Blog indexes. */
async function checkAlignmentPages(
  s: Session,
  r: Researcher,
  isFirstScan: boolean,
  prevLinksJson: string | null,
): Promise<ModeResult> {
  const cards = await readAlignmentSnapshot(fetchPageHtml, stripHtml);
  const { links, candidates } = planAlignmentWatch(
    cards, prevLinksJson, isFirstScan, Date.now(), NOTIFY_MAX_AGE_DAYS,
  );
  const pageLinks = JSON.stringify(links);
  const pageHash = await sha256Hex(pageLinks);
  const notifiable: NewPost[] = [];

  if (candidates.length) {
    // Check legacy URLs too: an older scan might have stored a URL variant.
    const existing = s.posts.filter((p) => p.researcherSlug === r.slug);
    const recorded = new Set(existing.map(({ url }) => canonicalAlignmentUrl(url)));
    for (const item of candidates) {
      if (recorded.has(item.url)) continue;
      const meta = await fetchTitleAndDescription(item.url);
      const excerpt = meta.description;
      const inserted = insertPost(s, {
        researcherSlug: r.slug,
        ...item,
        excerpt,
        isBackfill: false,
      });
      if (inserted) {
        notifiable.push({ postId: inserted.id, researcher: r, kind: "blog", ...item, excerpt });
      }
    }
  }

  return { ingested: notifiable.length, notifiable, pageHash, pageLinks };
}

function upsertState(
  s: Session,
  slug: string,
  values: Partial<Omit<FeedState, "slug">>,
): void {
  const row: FeedState = s.feedState.get(slug) ?? {
    slug,
    lastCheckedAt: null,
    lastOkAt: null,
    lastStatus: null,
    lastError: null,
    pageHash: null,
    pageLinks: null,
    baselinedAt: null,
  };
  Object.assign(row, values);
  s.feedState.set(slug, row);
}

// ── Digest ───────────────────────────────────────────────────────────────────

async function buildAndSendDigest(
  s: Session,
  newPosts: NewPost[],
): Promise<NonNullable<CheckSummary["digest"]>> {
  // Best-effort AI summaries for the first N posts. Tweets are their own
  // summary, and "new activity" pseudo-posts point at a whole blog — skip both.
  const summarizable = newPosts
    .filter((p) => p.kind !== "x" && !p.url.includes("#update-"))
    .slice(0, MAX_AI_SUMMARIES_PER_RUN);
  const summaries = await mapWithConcurrency(summarizable, 3, async (p) => ({
    postId: p.postId,
    summary: await summarizePost({
      researcherName: p.researcher.name,
      affiliation: p.researcher.affiliation,
      title: p.title,
      url: p.url,
      excerpt: p.excerpt,
    }),
  }));
  const summaryByPost = new Map(
    summaries.filter((s) => s.summary).map((s) => [s.postId, s.summary!]),
  );
  const postById = new Map(s.posts.map((p) => [p.id, p]));
  for (const [postId, summary] of summaryByPost) {
    const row = postById.get(postId);
    if (row) row.summary = summary;
  }

  const emailPosts: DigestEmailPost[] = newPosts.map((p) => ({
    researcherName: p.researcher.name,
    affiliation: p.researcher.affiliation,
    kind: p.kind,
    xHandle: p.researcher.xHandle,
    title: p.title,
    url: p.url,
    publishedAt: p.publishedAt,
    // A tweet's text is already in the title; don't repeat it as a blurb.
    blurb:
      p.kind === "x" && p.excerpt === p.title
        ? ""
        : (summaryByPost.get(p.postId) ?? p.excerpt),
  }));
  const subject = digestSubject(emailPosts);

  const digestRow: Digest = {
    id: newId(),
    createdAt: new Date(),
    subject,
    postCount: newPosts.length,
    status: "pending",
    sentCount: 0,
    error: null,
  };
  await updateTable("digests", (rows) => {
    rows.push(digestRow);
  });
  for (const p of newPosts) {
    const row = postById.get(p.postId);
    if (row) row.digestId = digestRow.id;
  }
  await saveTable("posts", s.posts);

  const subs = (await readTable("subscribers", { fresh: true })).filter(
    (sub) => sub.active,
  );

  let status: string;
  let sentCount = 0;
  let error: string | undefined;

  if (subs.length === 0) {
    status = "no_subscribers";
  } else if (!emailEnabled()) {
    status = "email_disabled";
  } else {
    const bodyTemplate = renderDigestHtml(emailPosts);
    const result = await sendEmails(
      subs.map((sub) => ({
        to: sub.email,
        subject,
        html: bodyTemplate.replaceAll("{{UNSUB_URL}}", unsubscribeUrl(sub.token)),
        headers: {
          "List-Unsubscribe": `<${unsubscribeUrl(sub.token)}>`,
          "List-Unsubscribe-Post": "List-Unsubscribe=One-Click",
        },
      })),
    );
    sentCount = result.sent;
    error = result.error;
    status =
      sentCount === 0 ? "failed" : sentCount < subs.length ? "partial" : "sent";
  }

  await updateTable("digests", (rows) => {
    const row = rows.find((g) => g.id === digestRow.id);
    if (row) {
      row.status = status;
      row.sentCount = sentCount;
      row.error = error?.slice(0, 500) ?? null;
    }
  });

  return {
    id: digestRow.id,
    subject,
    postCount: newPosts.length,
    status,
    sentCount,
  };
}
