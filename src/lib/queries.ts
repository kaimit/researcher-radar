import { maxDate, readTable, type Post } from "./store";

export interface PostRow {
  id: string;
  researcherSlug: string;
  kind: string;
  title: string;
  url: string;
  publishedAt: Date | null;
  firstSeenAt: Date;
  excerpt: string;
  summary: string | null;
  isBackfill: boolean;
}

function toRow(p: Post): PostRow {
  return {
    id: p.id,
    researcherSlug: p.researcherSlug,
    kind: p.kind,
    title: p.title,
    url: p.url,
    publishedAt: p.publishedAt,
    firstSeenAt: p.firstSeenAt,
    excerpt: p.excerpt,
    summary: p.summary,
    isBackfill: p.isBackfill,
  };
}

const sortTime = (p: Post) => (p.publishedAt ?? p.firstSeenAt).getTime();

/** Posts ordered newest-first by published date (fallback: first seen). */
export async function getLatestPosts(limit: number): Promise<PostRow[]> {
  const all = await readTable("posts");
  return all
    .sort((a, b) => sortTime(b) - sortTime(a))
    .slice(0, limit)
    .map(toRow);
}

/** Newest tracked post per researcher, for the directory cards. */
export async function getLatestPostBySlug(): Promise<
  Map<string, { title: string; url: string; publishedAt: Date | null }>
> {
  const all = await getLatestPosts(2000);
  const map = new Map<
    string,
    { title: string; url: string; publishedAt: Date | null }
  >();
  for (const p of all) {
    if (!map.has(p.researcherSlug)) {
      map.set(p.researcherSlug, {
        title: p.title,
        url: p.url,
        publishedAt: p.publishedAt,
      });
    }
  }
  return map;
}

export async function getStats(): Promise<{
  postCount: number;
  subscriberCount: number;
  lastCheckedAt: Date | null;
}> {
  const [posts, subscribers, feedState] = await Promise.all([
    readTable("posts"),
    readTable("subscribers"),
    readTable("feed_state"),
  ]);
  return {
    postCount: posts.length,
    subscriberCount: subscribers.filter((s) => s.active).length,
    lastCheckedAt: maxDate(feedState.map((s) => s.lastCheckedAt)),
  };
}

export interface DigestWithPosts {
  id: string;
  createdAt: Date;
  subject: string;
  postCount: number;
  status: string;
  sentCount: number;
  posts: PostRow[];
}

export async function getDigests(limit: number): Promise<DigestWithPosts[]> {
  const [digests, posts] = await Promise.all([
    readTable("digests"),
    readTable("posts"),
  ]);
  const rows = digests
    .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime())
    .slice(0, limit);
  if (rows.length === 0) return [];

  const ids = new Set(rows.map((r) => r.id));
  const digestPosts = posts.filter((p) => p.digestId && ids.has(p.digestId));
  return rows.map((r) => ({
    id: r.id,
    createdAt: r.createdAt,
    subject: r.subject,
    postCount: r.postCount,
    status: r.status,
    sentCount: r.sentCount,
    posts: digestPosts.filter((p) => p.digestId === r.id).map(toRow),
  }));
}
