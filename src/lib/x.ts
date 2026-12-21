// X (Twitter) timelines without a paid X API key, via three fallback tiers:
//
//   1. syndication.twitter.com — Twitter's own embed-widget API. Returns the
//      profile timeline as JSON inside __NEXT_DATA__. Complete (~20 recent
//      tweets) but intermittently rate-limits (429).
//   2. r.jina.ai — public rendering proxy; extracts status IDs from the
//      profile page, then fxtwitter fills in text + timestamps.
//   3. Brave search discovery (site:x.com/<handle>) + fxtwitter — sparse
//      (only indexed tweets) but has worked in production for other radars.
//
// No key is required for tiers 1–2; tier 3 needs BRAVE_API_KEY.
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

// ── Tier 1: syndication API ──────────────────────────────────────────────────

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
    { headers: { "user-agent": UA }, timeoutMs: 20_000 },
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
  return out;
}

// ── fxtwitter single-status lookup (used by tiers 2 and 3) ──────────────────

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

// ── Tier 2: jina reader ──────────────────────────────────────────────────────

async function viaJina(handle: string): Promise<XPost[]> {
  const res = await egressFetch(`https://r.jina.ai/https://x.com/${handle}`, {
    headers: { "user-agent": UA },
    timeoutMs: 45_000,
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

// ── Tier 3: Brave discovery ──────────────────────────────────────────────────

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
  for (const tier of [viaSyndication, viaJina, viaBrave]) {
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
