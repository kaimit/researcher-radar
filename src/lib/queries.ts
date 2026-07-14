import { desc, eq, inArray, sql } from "drizzle-orm";
import { db } from "./db";
import { digests, feedState, posts, subscribers } from "./db/schema";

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

/** Posts ordered newest-first by published date (fallback: first seen). */
export async function getLatestPosts(limit: number): Promise<PostRow[]> {
  const d = await db();
  return d
    .select({
      id: posts.id,
      researcherSlug: posts.researcherSlug,
      kind: posts.kind,
      title: posts.title,
      url: posts.url,
      publishedAt: posts.publishedAt,
      firstSeenAt: posts.firstSeenAt,
      excerpt: posts.excerpt,
      summary: posts.summary,
      isBackfill: posts.isBackfill,
    })
    .from(posts)
    .orderBy(desc(sql`coalesce(${posts.publishedAt}, ${posts.firstSeenAt})`))
    .limit(limit);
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
  const d = await db();
  const [postCount] = await d
    .select({ n: sql<number>`count(*)::int` })
    .from(posts);
  const [subCount] = await d
    .select({ n: sql<number>`count(*)::int` })
    .from(subscribers)
    .where(eq(subscribers.active, true));
  const [checked] = await d
    .select({ t: sql<string | null>`max(${feedState.lastCheckedAt})` })
    .from(feedState);
  return {
    postCount: postCount?.n ?? 0,
    subscriberCount: subCount?.n ?? 0,
    lastCheckedAt: checked?.t ? new Date(checked.t) : null,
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
  const d = await db();
  const rows = await d
    .select()
    .from(digests)
    .orderBy(desc(digests.createdAt))
    .limit(limit);
  if (rows.length === 0) return [];

  const digestPosts = await d
    .select()
    .from(posts)
    .where(
      inArray(
        posts.digestId,
        rows.map((r) => r.id),
      ),
    );
  return rows.map((r) => ({
    id: r.id,
    createdAt: r.createdAt,
    subject: r.subject,
    postCount: r.postCount,
    status: r.status,
    sentCount: r.sentCount,
    posts: digestPosts.filter((p) => p.digestId === r.id),
  }));
}
