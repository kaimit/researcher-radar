import { desc, eq } from "drizzle-orm";
import { db } from "@/lib/db";
import { posts } from "@/lib/db/schema";
import { getResearcher } from "@/lib/researchers";
import { siteUrl } from "@/lib/email";

export const dynamic = "force-dynamic";

function esc(s: string): string {
  return s
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}

// Aggregated RSS of everything the radar picks up — for people who'd rather
// follow by feed reader than email.
export async function GET() {
  const d = await db();
  const rows = await d
    .select()
    .from(posts)
    .where(eq(posts.isBackfill, false))
    .orderBy(desc(posts.firstSeenAt))
    .limit(50);

  const items = rows
    .map((p) => {
      const r = getResearcher(p.researcherSlug);
      const author = r ? `${r.name} (${r.affiliation})` : p.researcherSlug;
      const date = (p.publishedAt ?? p.firstSeenAt).toUTCString();
      const blurb = p.summary || p.excerpt || "";
      const label = p.kind === "x" ? " on X" : "";
      return `    <item>
      <title>${esc(`${r?.name ?? p.researcherSlug}${label}: ${p.title}`)}</title>
      <link>${esc(p.url)}</link>
      <guid isPermaLink="false">${esc(p.url)}</guid>
      <pubDate>${date}</pubDate>
      <description>${esc(`${blurb}${blurb ? " — " : ""}${author}`)}</description>
    </item>`;
    })
    .join("\n");

  const xml = `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0">
  <channel>
    <title>Researcher Radar</title>
    <link>${esc(siteUrl())}</link>
    <description>New blog posts from OpenAI and Anthropic researchers, past and present.</description>
${items}
  </channel>
</rss>`;

  return new Response(xml, {
    headers: { "content-type": "application/rss+xml; charset=utf-8" },
  });
}
