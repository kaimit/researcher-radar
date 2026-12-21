import { XMLParser } from "fast-xml-parser";
import { egressFetch } from "./egress";

export interface FeedItem {
  title: string;
  url: string;
  publishedAt: Date | null;
  excerpt: string;
}

export interface ParsedFeed {
  feedTitle: string;
  items: FeedItem[];
}

const UA =
  "ResearcherRadar/1.0 (+https://researcherdigest.com; feed reader)";

// greaterwrong.com rate-limits concurrent hits (429); serialize requests to it
// with a polite gap. Other hosts fetch freely in parallel.
let gwQueue: Promise<unknown> = Promise.resolve();
function throttleForHost<T>(url: string, fn: () => Promise<T>): Promise<T> {
  if (!/(?:^|\.)greaterwrong\.com/i.test(new URL(url).host)) return fn();
  const next = gwQueue.then(fn);
  gwQueue = next.catch(() => {}).then(() => new Promise((r) => setTimeout(r, 3_000)));
  return next;
}

export async function fetchText(
  url: string,
  timeoutMs = 20_000,
): Promise<{ status: number; text: string; finalUrl: string }> {
  return throttleForHost(url, async () => {
    const res = await egressFetch(url, {
      timeoutMs,
      headers: {
        "user-agent": UA,
        accept:
          "application/rss+xml, application/atom+xml, application/xml, text/xml, text/html;q=0.9, */*;q=0.8",
      },
    });
    const text = await res.text();
    return { status: res.status, text, finalUrl: res.url || url };
  });
}

// ── XML helpers ───────────────────────────────────────────────────────────────

function toArray<T>(v: T | T[] | undefined | null): T[] {
  if (v == null) return [];
  return Array.isArray(v) ? v : [v];
}

/** Extract a plain string from fast-xml-parser's string | {#text} | nested shapes. */
function text(v: unknown): string {
  if (v == null) return "";
  if (typeof v === "string") return v;
  if (typeof v === "number" || typeof v === "boolean") return String(v);
  if (Array.isArray(v)) return v.map(text).join(" ");
  if (typeof v === "object") {
    const o = v as Record<string, unknown>;
    return text(o["#text"] ?? o["__cdata"] ?? "");
  }
  return "";
}

const ENTITIES: Record<string, string> = {
  "&amp;": "&",
  "&lt;": "<",
  "&gt;": ">",
  "&quot;": '"',
  "&#39;": "'",
  "&#039;": "'",
  "&apos;": "'",
  "&nbsp;": " ",
  "&#8217;": "’",
  "&#8216;": "‘",
  "&#8220;": "“",
  "&#8221;": "”",
  "&#8211;": "–",
  "&#8212;": "—",
  "&#38;": "&",
};

export function stripHtml(html: string, max = 300): string {
  let s = html
    .replace(/<script[\s\S]*?<\/script>/gi, " ")
    .replace(/<style[\s\S]*?<\/style>/gi, " ")
    .replace(/<!--[\s\S]*?-->/g, " ")
    .replace(/<[^>]+>/g, " ");
  s = s.replace(/&[a-zA-Z#0-9]+;/g, (m) => ENTITIES[m] ?? " ");
  s = s.replace(/\s+/g, " ").trim();
  if (s.length > max) s = s.slice(0, max - 1).trimEnd() + "…";
  return s;
}

function parseDate(v: unknown): Date | null {
  const s = text(v).trim();
  if (!s) return null;
  const d = new Date(s);
  return isNaN(d.getTime()) ? null : d;
}

function resolveUrl(href: string, base: string): string | null {
  try {
    const u = new URL(href.trim(), base);
    if (u.protocol !== "http:" && u.protocol !== "https:") return null;
    return u.toString();
  } catch {
    return null;
  }
}

// ── Feed parsing (RSS 2.0, RSS 1.0/RDF, Atom) ────────────────────────────────

export function parseFeed(xml: string, feedUrl: string): ParsedFeed | null {
  let doc: Record<string, unknown>;
  try {
    const parser = new XMLParser({
      ignoreAttributes: false,
      attributeNamePrefix: "@_",
      textNodeName: "#text",
      parseTagValue: false,
      trimValues: true,
      processEntities: true,
    });
    doc = parser.parse(xml) as Record<string, unknown>;
  } catch {
    return null;
  }

  type Node = Record<string, unknown>;
  const rss = (doc["rss"] ?? doc["rdf:RDF"]) as Node | undefined;
  const atom = doc["feed"] as Node | undefined;

  if (rss) {
    // RSS 2.0 nests items in <channel>; RSS 1.0 (RDF) has them at top level.
    const channel = (rss["channel"] ?? {}) as Node;
    const items = [...toArray(channel["item"]), ...toArray(rss["item"])] as Node[];
    const out: FeedItem[] = [];
    for (const it of items) {
      let link = text(it["link"]).trim();
      if (!link) {
        const guid = it["guid"] as Node | string | undefined;
        link = text(guid).trim();
      }
      const url = link ? resolveUrl(link, feedUrl) : null;
      if (!url) continue;
      out.push({
        title: stripHtml(text(it["title"]), 200) || url,
        url,
        publishedAt:
          parseDate(it["pubDate"]) ??
          parseDate(it["dc:date"]) ??
          parseDate(it["date"]),
        excerpt: stripHtml(
          text(it["description"]) || text(it["content:encoded"]),
          300,
        ),
      });
    }
    return { feedTitle: stripHtml(text(channel["title"]), 120), items: out };
  }

  if (atom) {
    const entries = toArray(atom["entry"]) as Node[];
    const out: FeedItem[] = [];
    for (const e of entries) {
      const links = toArray(e["link"]) as Node[];
      let href: string | undefined;
      // Prefer rel="alternate" (or unspecified rel), which is the post URL.
      const alt = links.find((l) => {
        const rel = text(l["@_rel"]);
        return !rel || rel === "alternate";
      });
      href = text(alt?.["@_href"]) || text(links[0]?.["@_href"]);
      if (!href) href = text(e["id"]);
      const url = href ? resolveUrl(href, feedUrl) : null;
      if (!url) continue;
      out.push({
        title: stripHtml(text(e["title"]), 200) || url,
        url,
        publishedAt: parseDate(e["published"]) ?? parseDate(e["updated"]),
        excerpt: stripHtml(text(e["summary"]) || text(e["content"]), 300),
      });
    }
    return { feedTitle: stripHtml(text(atom["title"]), 120), items: out };
  }

  return null;
}

export async function fetchFeed(
  feedUrl: string,
): Promise<{ ok: true; feed: ParsedFeed } | { ok: false; error: string }> {
  try {
    const { status, text: body, finalUrl } = await fetchText(feedUrl);
    if (status < 200 || status >= 300) {
      return { ok: false, error: `HTTP ${status}` };
    }
    const feed = parseFeed(body, finalUrl);
    if (!feed) return { ok: false, error: "unparseable (not RSS/Atom)" };
    if (feed.items.length === 0) return { ok: false, error: "feed has 0 items" };
    return { ok: true, feed };
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    return { ok: false, error: msg.includes("abort") ? "timeout" : msg };
  }
}

// ── Page-watch mode ───────────────────────────────────────────────────────────

/** Normalized text content of a page, for change detection by hash. */
export async function fetchPageText(
  url: string,
): Promise<{ ok: true; text: string } | { ok: false; error: string }> {
  try {
    const { status, text: body } = await fetchText(url);
    if (status < 200 || status >= 300) return { ok: false, error: `HTTP ${status}` };
    const t = stripHtml(body, 100_000);
    if (t.length < 200) return { ok: false, error: `page too thin (${t.length} chars)` };
    return { ok: true, text: t };
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    return { ok: false, error: msg.includes("abort") ? "timeout" : msg };
  }
}

/** Raw HTML of a page (page-watch link diffing needs markup, not text). */
export async function fetchPageHtml(
  url: string,
): Promise<{ ok: true; html: string } | { ok: false; error: string }> {
  try {
    const { status, text: body } = await fetchText(url);
    if (status < 200 || status >= 300) return { ok: false, error: `HTTP ${status}` };
    if (stripHtml(body, 1_000).length < 200)
      return { ok: false, error: "page too thin" };
    return { ok: true, html: body };
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    return { ok: false, error: msg.includes("abort") ? "timeout" : msg };
  }
}

/**
 * Content links on a page, normalized (absolute, no fragment, no utm_*, no
 * pagination or asset links), deduped and sorted. Diffing this set between
 * daily checks detects new posts on blogs without feeds while ignoring vote
 * counts, dates, and other text churn that plagues content-hash watching.
 *
 * Blogs usually link their posts on the same host, so we prefer same-host
 * links; portfolio-style pages (all writing published elsewhere) have almost
 * none, and there we watch the full link set instead.
 */
const normHost = (h: string) => h.replace(/^www\./, "");

const ASSET_RE = /\.(png|jpe?g|gif|svg|ico|css|js|mjs|woff2?|ttf|webp|avif|mp4|mov)$/i;

/**
 * Hosts whose pages mix post links with churning ones: on a GreaterWrong or
 * LessWrong profile, co-author and commenter profiles (/users/…) come and go.
 * Only links whose path matches count as content there.
 */
const CONTENT_PATHS: Record<string, RegExp> = {
  "greaterwrong.com": /^\/posts\//,
  "lesswrong.com": /^\/posts\//,
};

export function extractLinks(html: string, pageUrl: string): string[] {
  let host: string;
  try {
    host = normHost(new URL(pageUrl).host);
  } catch {
    return [];
  }
  const contentPath = CONTENT_PATHS[host];
  const sameHost = new Set<string>();
  const all = new Set<string>();
  const re = /<a\s[^>]*?href\s*=\s*(?:"([^"]*)"|'([^']*)')/gi;
  for (const m of html.matchAll(re)) {
    const raw = (m[1] ?? m[2] ?? "").trim();
    if (
      !raw ||
      raw.startsWith("#") ||
      raw.startsWith("javascript:") ||
      raw.startsWith("mailto:") ||
      raw.startsWith("data:")
    )
      continue;
    try {
      const u = new URL(raw, pageUrl);
      if (u.protocol !== "http:" && u.protocol !== "https:") continue;
      u.hash = "";
      for (const k of [...u.searchParams.keys()]) {
        if (k.startsWith("utm_")) u.searchParams.delete(k);
      }
      // Pagination links shift whenever content is added — not content.
      if (/[?&](page|offset|start|p)=\d+/i.test(u.search)) continue;
      if (ASSET_RE.test(u.pathname)) continue;
      const onHost = normHost(u.host) === host;
      if (contentPath && !(onHost && contentPath.test(u.pathname))) continue;
      all.add(u.toString());
      if (onHost) sameHost.add(u.toString());
    } catch {
      // ignore malformed hrefs
    }
  }
  // A real blog index has several same-host post links; a portfolio page
  // linking out to essays elsewhere doesn't — watch everything there.
  return [...(sameHost.size >= 3 ? sameHost : all)].sort();
}

/** Best-effort <title> and meta-description of a page. */
export async function fetchTitleAndDescription(
  url: string,
): Promise<{ title: string | null; description: string }> {
  try {
    const { status, text: body } = await fetchText(url, 15_000);
    if (status < 200 || status >= 300) return { title: null, description: "" };
    const titleMatch = body.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
    const descMatch =
      body.match(
        /<meta\s[^>]*name\s*=\s*["']description["'][^>]*content\s*=\s*["']([^"']*)["']/i,
      ) ??
      body.match(
        /<meta\s[^>]*property\s*=\s*["']og:description["'][^>]*content\s*=\s*["']([^"']*)["']/i,
      ) ??
      body.match(
        /<meta\s[^>]*content\s*=\s*["']([^"']*)["'][^>]*name\s*=\s*["']description["']/i,
      );
    let title = titleMatch ? stripHtml(titleMatch[1], 200) || null : null;
    // GreaterWrong (used to watch LessWrong/Alignment Forum authors) suffixes
    // every page title with its own name.
    title = title?.replace(/\s*[-–—]\s*LessWrong 2\.0 viewer$/i, "") ?? null;
    return {
      title,
      description: descMatch ? stripHtml(descMatch[1], 300) : "",
    };
  } catch {
    return { title: null, description: "" };
  }
}

export async function sha256Hex(s: string): Promise<string> {
  const data = new TextEncoder().encode(s);
  const digest = await crypto.subtle.digest("SHA-256", data);
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

/** Run `fn` over `items` with bounded concurrency, preserving order of results. */
export async function mapWithConcurrency<T, R>(
  items: T[],
  limit: number,
  fn: (item: T, index: number) => Promise<R>,
): Promise<R[]> {
  const results: R[] = new Array(items.length);
  let next = 0;
  const workers = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (next < items.length) {
      const i = next++;
      results[i] = await fn(items[i], i);
    }
  });
  await Promise.all(workers);
  return results;
}
