// X (Twitter) timelines without a paid X API key, via four fallback tiers:
//
//   1. api.fxtwitter.com/2/profile/<handle>/statuses — the live profile
//      timeline (~20 latest posts, reposts and replies included) as JSON.
//   2. syndication.twitter.com — Twitter's own embed-widget API. Returns the
//      profile timeline as JSON inside __NEXT_DATA__, but often a cached copy
//      that is months or years old, so a stale answer counts as a failure.
//   3. r.jina.ai — public rendering proxy; extracts status IDs from the
//      profile page, then fxtwitter fills in text + timestamps.
//   4. Brave search discovery (site:x.com/<handle>) + fxtwitter — sparse
//      (only indexed tweets) but has worked in production for other radars.
//
// No key is required for tiers 1–3; tier 4 needs BRAVE_API_KEY.
//
// All of these hosts are unreachable from cn-beijing, so egressFetch sends them through
// the relay in ap-southeast-1 (see lib/egress.ts).

import { egressFetch } from "./egress";

export interface XPost {
  id: string;
  url: string;
  text: string;
  publishedAt: Date | null;
}

const UA =
  "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36";
const MAX_TWEETS_PER_HANDLE = 12;
/** A syndication timeline whose newest tweet is older than this is a stale cache. */
const SYNDICATION_STALE_DAYS = 30;

const sameHandle = (a: string | undefined, handle: string) =>
  !!a && a.toLowerCase() === handle.toLowerCase();

// ── Tier 1: fxtwitter profile timeline ───────────────────────────────────────

interface FxStatus {
  type?: string;
  id?: string;
  text?: string;
  created_timestamp?: number;
  replying_to?: unknown;
  reposted_by?: unknown;
  author?: { screen_name?: string };
}

/**
 * fxtwitter's timeline API is unofficial and unreliable: it has short blips
 * (a retry seconds later works) and outages lasting minutes or more (500s,
 * spurious 404s, timeouts). Each handle gets one retry; once a handle has
 * used it up, later handles get a single attempt for FX_DEGRADED_MS, so an
 * outage costs about one attempt per handle instead of stalling the run.
 */
const FX_RETRY_DELAYS_MS = [5_000];
const FX_TIMEOUT_MS = 12_000;
const FX_DEGRADED_MS = 10 * 60_000;
let fxDegradedUntil = 0;

/** Test hook: forget a previous fxtwitter outage. */
export function resetXState() {
  fxDegradedUntil = 0;
}

async function fetchFxProfile(handle: string): Promise<{ code?: number; results?: FxStatus[] }> {
  const url = `https://api.fxtwitter.com/2/profile/${encodeURIComponent(handle)}/statuses`;
  const delays = Date.now() < fxDegradedUntil ? [] : FX_RETRY_DELAYS_MS;
  let lastError = "";
  for (let attempt = 0; attempt <= delays.length; attempt++) {
    if (attempt > 0) await new Promise((r) => setTimeout(r, delays[attempt - 1]));
    try {
      const res = await egressFetch(url, {
        headers: { "user-agent": "researcher-radar/0.1" },
        timeoutMs: FX_TIMEOUT_MS,
      });
      if (res.ok) {
        const json = (await res.json()) as { code?: number; results?: FxStatus[] };
        fxDegradedUntil = 0;
        return json;
      }
      lastError = `HTTP ${res.status}`;
    } catch (err) {
      lastError = err instanceof Error ? err.message : String(err);
    }
  }
  fxDegradedUntil = Date.now() + FX_DEGRADED_MS;
  const n = delays.length + 1;
  throw new Error(`fxtwitter profile ${lastError} (${n} attempt${n > 1 ? "s" : ""})`);
}

async function viaFxProfile(handle: string): Promise<XPost[]> {
  const json = await fetchFxProfile(handle);
  const results = json.results ?? [];
  if (json.code !== 200 || results.length === 0) throw new Error("fxtwitter profile: 0 statuses");
  const out: XPost[] = [];
  for (const t of results) {
    if (t.type !== "status" || !t.id || !/^\d+$/.test(t.id)) continue;
    // Reposts carry the original author; replies are conversation noise.
    if (!sameHandle(t.author?.screen_name, handle) || t.reposted_by || t.replying_to) continue;
    const text = (t.text ?? "").trim();
    if (!text || text.startsWith("@") || text.startsWith("RT @")) continue;
    out.push({
      id: t.id,
      url: `https://x.com/${handle}/status/${t.id}`,
      text,
      publishedAt: t.created_timestamp ? new Date(t.created_timestamp * 1000) : null,
    });
  }
  // Statuses came back but all were reposts/replies: a quiet account, not an error.
  return out;
}

// ── Tier 2: syndication API ──────────────────────────────────────────────────

interface SynTweet {
  id_str?: string;
  full_text?: string;
  text?: string;
  created_at?: string;
  in_reply_to_status_id_str?: string | null;
  in_reply_to_screen_name?: string | null;
  retweeted_status?: unknown;
  user?: { screen_name?: string };
}

async function viaSyndication(handle: string): Promise<XPost[]> {
  const res = await egressFetch(
    `https://syndication.twitter.com/srv/timeline-profile/screen-name/${handle}?showReplies=false`,
    { headers: { "user-agent": UA }, timeoutMs: 15_000 },
  );
  if (!res.ok) throw new Error(`syndication HTTP ${res.status}`);
  const html = await res.text();
  const m = html.match(
    /<script id="__NEXT_DATA__" type="application\/json">([\s\S]*?)<\/script>/,
  );
  if (!m) throw new Error("syndication: no __NEXT_DATA__");
  const data = JSON.parse(m[1]) as {
    props?: { pageProps?: { timeline?: { entries?: { content?: { tweet?: SynTweet } }[] } } };
  };
  const entries = data.props?.pageProps?.timeline?.entries ?? [];
  const out: XPost[] = [];
  for (const e of entries) {
    const t = e.content?.tweet;
    if (!t?.id_str) continue;
    const text = (t.full_text ?? t.text ?? "").trim();
    if (!text) continue;
    if (t.retweeted_status || text.startsWith("RT @")) continue;
    if (t.in_reply_to_status_id_str || t.in_reply_to_screen_name) continue;
    if (t.user?.screen_name && t.user.screen_name.toLowerCase() !== handle.toLowerCase())
      continue;
    out.push({
      id: t.id_str,
      url: `https://x.com/${handle}/status/${t.id_str}`,
      text,
      publishedAt: t.created_at ? new Date(t.created_at) : null,
    });
  }
  if (out.length === 0) throw new Error("syndication: 0 tweets parsed");
  const newest = Math.max(...out.map((p) => p.publishedAt?.getTime() ?? 0));
  const ageDays = Math.floor((Date.now() - newest) / 86_400_000);
  if (ageDays > SYNDICATION_STALE_DAYS) {
    throw new Error(`syndication: stale timeline (newest tweet ${ageDays}d old)`);
  }
  return out;
}

// ── fxtwitter single-status lookup (used by tiers 3 and 4) ──────────────────

interface FxTweet {
  text?: string;
  created_timestamp?: number;
  replying_to?: string | null;
  author?: { screen_name?: string };
}

async function fetchTweet(id: string): Promise<FxTweet | null> {
  try {
    const res = await egressFetch(`https://api.fxtwitter.com/i/status/${id}`, {
      headers: { "user-agent": "researcher-radar/0.1" },
      timeoutMs: 10_000,
    });
    if (!res.ok) return null;
    const json = (await res.json()) as { code?: number; tweet?: FxTweet };
    return json.code === 200 && json.tweet ? json.tweet : null;
  } catch {
    return null;
  }
}

async function enrichIds(handle: string, ids: string[]): Promise<XPost[]> {
  const out: XPost[] = [];
  for (const id of ids.slice(0, MAX_TWEETS_PER_HANDLE)) {
    const t = await fetchTweet(id);
    await new Promise((r) => setTimeout(r, 250));
    if (!t?.text) continue;
    if (t.replying_to || t.text.startsWith("@") || t.text.startsWith("RT @")) continue;
    if (t.author?.screen_name?.toLowerCase() !== handle.toLowerCase()) continue;
    out.push({
      id,
      url: `https://x.com/${handle}/status/${id}`,
      text: t.text.trim(),
      publishedAt: t.created_timestamp ? new Date(t.created_timestamp * 1000) : null,
    });
  }
  return out;
}

// ── Tier 3: jina reader ──────────────────────────────────────────────────────

async function viaJina(handle: string): Promise<XPost[]> {
  const res = await egressFetch(`https://r.jina.ai/https://x.com/${handle}`, {
    headers: { "user-agent": UA },
    timeoutMs: 25_000,
  });
  if (!res.ok) throw new Error(`jina HTTP ${res.status}`);
  const md = await res.text();
  const idRe = new RegExp(`/${handle}/status/(\\d+)`, "gi");
  const ids = [...new Set([...md.matchAll(idRe)].map((m) => m[1]))];
  if (ids.length === 0) throw new Error("jina: 0 status links found");
  const posts = await enrichIds(handle, ids);
  if (posts.length === 0) throw new Error("jina: ids found but none enriched");
  return posts;
}

// ── Tier 4: Brave discovery ──────────────────────────────────────────────────

// Brave allows ~1 request/second — serialize all calls through one chain.
let braveQueue: Promise<unknown> = Promise.resolve();
function throttledBrave<T>(fn: () => Promise<T>): Promise<T> {
  const next = braveQueue.then(fn);
  braveQueue = next.catch(() => {}).then(() => new Promise((r) => setTimeout(r, 1_100)));
  return next;
}

async function viaBrave(handle: string): Promise<XPost[]> {
  if (!process.env.BRAVE_API_KEY) throw new Error("no BRAVE_API_KEY");
  const urls = await throttledBrave(async () => {
    const params = new URLSearchParams({ q: `site:x.com/${handle}`, count: "20" });
    const res = await egressFetch(`https://api.search.brave.com/res/v1/web/search?${params}`, {
      headers: {
        Accept: "application/json",
        "X-Subscription-Token": process.env.BRAVE_API_KEY ?? "",
      },
      timeoutMs: 20_000,
    });
    if (!res.ok) throw new Error(`Brave HTTP ${res.status}`);
    const json = (await res.json()) as { web?: { results?: { url: string }[] } };
    return (json.web?.results ?? []).map((r) => r.url);
  });
  const idRe = new RegExp(`(?:x|twitter)\\.com/${handle}/status/(\\d+)`, "i");
  const ids: string[] = [];
  for (const u of urls) {
    const id = idRe.exec(u)?.[1];
    if (id && !ids.includes(id)) ids.push(id);
  }
  if (ids.length === 0) throw new Error("brave: 0 status URLs");
  return enrichIds(handle, ids);
}

// ── Public API ───────────────────────────────────────────────────────────────

/** Recent original tweets (no replies/RTs) by `handle`, newest first. */
export async function discoverUserTweets(handle: string): Promise<XPost[]> {
  const errors: string[] = [];
  for (const tier of [viaFxProfile, viaSyndication, viaJina, viaBrave]) {
    try {
      const posts = await tier(handle);
      posts.sort(
        (a, b) => (b.publishedAt?.getTime() ?? 0) - (a.publishedAt?.getTime() ?? 0),
      );
      return posts.slice(0, MAX_TWEETS_PER_HANDLE);
    } catch (err) {
      errors.push(err instanceof Error ? err.message : String(err));
    }
  }
  throw new Error(`x/${handle}: ${errors.join(" → ")}`);
}

/** One-line tweet snippet usable as a post title. */
export function tweetTitle(text: string, max = 120): string {
  const oneLine = text.replace(/\s+/g, " ").trim();
  return oneLine.length > max ? oneLine.slice(0, max - 1).trimEnd() + "…" : oneLine;
}
