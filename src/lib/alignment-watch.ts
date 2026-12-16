// Source-specific page watcher: index pages are discovery inputs, never posts.
const ORIGIN = "https://alignment.anthropic.com";
export const ALIGNMENT_INDEXES = [ORIGIN + "/", ORIGIN + "/reports/"] as const;
const LEAF = /^\/(?:\d{4}|reports)\/[a-z0-9][a-z0-9-]*\/?$/i;
const DAY_MS = 86_400_000;

type Candidate = { url: string; title: string; publishedAt: Date | null };
type FetchPage = (url: string) => Promise<
  { ok: true; html: string } | { ok: false; error: string }
>;
type PlainText = (html: string, max?: number) => string;

export function canonicalAlignmentUrl(raw: string, base: string = ALIGNMENT_INDEXES[0]): string | null {
  if (!raw.trim() || raw.trim().startsWith("#") || raw.trim().startsWith("?")) return null;
  try {
    const url = new URL(raw, base);
    if (url.origin !== ORIGIN || url.username || url.password || !LEAF.test(url.pathname)) return null;
    return ORIGIN + url.pathname.replace(/\/?$/, "/");
  } catch {
    return null;
  }
}

function parseCards(html: string, indexUrl: string, plainText: PlainText): Candidate[] {
  const cards: Candidate[] = [];
  const anchors = /<a\b[^>]*?\shref\s*=\s*(?:"([^"]*)"|'([^']*)')[^>]*>([\s\S]*?)<\/a\s*>/gi;
  for (const [, doubleQuoted, singleQuoted, markup] of html.matchAll(anchors)) {
    const url = canonicalAlignmentUrl(doubleQuoted ?? singleQuoted, indexUrl);
    // Both publisher indexes put an h3 title inside each content card.
    const heading = markup.match(/<h3\b[^>]*>([\s\S]*?)<\/h3\s*>/i)?.[1];
    const title = heading && plainText(heading, 200);
    if (!url || !title) continue;
    const time = markup.match(/<time\b[^>]*\sdatetime\s*=\s*["'](\d{4}-\d{2}-\d{2})(?:T[^"']*)?["']/i)?.[1];
    const published = plainText(markup, 20_000)
      .match(/\bPublished\s+([A-Za-z]+\s+\d{1,2},\s+\d{4})\s*$/i)?.[1];
    const ms = time || published ? Date.parse((time ?? published) + " UTC") : NaN;
    cards.push({ url, title, publishedAt: Number.isFinite(ms) ? new Date(ms) : null });
  }
  return cards;
}

// Don't advance the page-watch state if either index fails or its markup changes.
export async function readAlignmentSnapshot(fetchPage: FetchPage, plainText: PlainText) {
  const lists = await Promise.all(ALIGNMENT_INDEXES.map(async (indexUrl) => {
    const res = await fetchPage(indexUrl);
    if (!res.ok) throw new Error(`${indexUrl}: ${res.error}`);
    const cards = parseCards(res.html, indexUrl, plainText);
    if (!cards.length) throw new Error(`${indexUrl}: no article/report cards found`);
    return cards;
  }));
  const unique = new Map<string, Candidate>();
  for (const card of lists.flat()) {
    const prior = unique.get(card.url);
    if (!prior || (!prior.publishedAt && card.publishedAt)) unique.set(card.url, card);
  }
  return unique;
}

export function planAlignmentWatch(
  cards: ReadonlyMap<string, Candidate>,
  previousLinksJson: string | null,
  isFirstScan: boolean,
  now = Date.now(),
  maxAgeDays = 60,
) {
  let previous: Set<string> | null = null;
  try {
    const parsed: unknown = previousLinksJson ? JSON.parse(previousLinksJson) : null;
    if (Array.isArray(parsed) && parsed.every((url): url is string => typeof url === "string")) {
      previous = new Set(parsed.flatMap((url) => canonicalAlignmentUrl(url) ?? []));
    }
  } catch {
    // Treat corrupt state like the existing page watcher's missing baseline.
  }
  const links = [...new Set([...(previous ?? []), ...cards.keys()])].sort();
  if (isFirstScan || !previous) return { links, candidates: [] };
  const hadReports = [...previous].some((url) => url.startsWith(ALIGNMENT_INDEXES[1]));
  const candidates = [...cards.values()].filter(({ url, publishedAt }) => {
    if (previous.has(url)) return false;
    if (publishedAt && publishedAt.getTime() < now - maxAgeDays * DAY_MS) return false;
    // The old watcher did not crawl the Reports index. On migration, recover
    // only recently published reports instead of treating its archive as new.
    if (!hadReports && url.startsWith(ALIGNMENT_INDEXES[1])) {
      return publishedAt !== null && publishedAt.getTime() >= now - 2 * DAY_MS;
    }
    return true;
  });
  return { links, candidates };
}
