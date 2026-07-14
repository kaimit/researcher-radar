import { CalendarCheck, Radar, Rss } from "lucide-react";
import { RESEARCHERS, getResearcher } from "@/lib/researchers";
import { getLatestPostBySlug, getLatestPosts, getStats } from "@/lib/queries";
import Directory, { type LatestBySlug } from "@/components/Directory";
import SubscribeForm from "@/components/SubscribeForm";

export const dynamic = "force-dynamic";

function timeAgo(d: Date): string {
  const mins = Math.max(0, Math.round((Date.now() - d.getTime()) / 60000));
  if (mins < 60) return `${mins}m ago`;
  const hours = Math.round(mins / 60);
  if (hours < 48) return `${hours}h ago`;
  return `${Math.round(hours / 24)}d ago`;
}

export default async function Home() {
  // Tolerate a cold/unmigrated DB — the directory itself is static curation.
  let latestBySlug = new Map<
    string,
    { title: string; url: string; publishedAt: Date | null }
  >();
  let recent: Awaited<ReturnType<typeof getLatestPosts>> = [];
  let stats = { postCount: 0, subscriberCount: 0, lastCheckedAt: null as Date | null };
  try {
    [latestBySlug, recent, stats] = await Promise.all([
      getLatestPostBySlug(),
      getLatestPosts(12),
      getStats(),
    ]);
  } catch {
    // First boot before migrations — render without live data.
  }

  const latest: LatestBySlug = {};
  for (const [slug, p] of latestBySlug) {
    latest[slug] = {
      title: p.title,
      url: p.url,
      publishedAt: p.publishedAt ? p.publishedAt.toISOString() : null,
    };
  }

  const feedCount = RESEARCHERS.filter((r) => r.feeds.length > 0).length;
  const xOnlyCount = RESEARCHERS.filter(
    (r) => r.feeds.length === 0 && r.xHandle && r.blogUrl.includes("x.com"),
  ).length;
  const pageWatchedCount = RESEARCHERS.length - feedCount - xOnlyCount;

  return (
    <main>
      {/* Hero */}
      <section className="border-b border-line bg-[radial-gradient(ellipse_80%_60%_at_50%_-10%,rgba(232,176,75,0.08),transparent)]">
        <div className="mx-auto max-w-6xl px-4 py-16 sm:px-6 sm:py-20">
          <p className="mb-4 flex items-center gap-2 text-[13px] font-medium uppercase tracking-[0.18em] text-accent">
            <Radar className="h-4 w-4" /> Curated · checked daily
          </p>
          <h1
            className="max-w-3xl text-4xl font-bold leading-[1.1] tracking-tight sm:text-5xl"
            style={{ fontFamily: "var(--font-display)" }}
          >
            The people building frontier AI,
            <br className="hidden sm:block" /> in their own words.
          </h1>
          <p className="mt-5 max-w-2xl text-[15.5px] leading-relaxed text-mute">
            A hand-curated directory of personal blogs by researchers from{" "}
            <span className="text-anthropic">Anthropic</span> and{" "}
            <span className="text-openai">OpenAI</span> — current staff and
            alumni. We check every blog once a day. When someone publishes, you
            get one email with what's new.
          </p>
          <div className="mt-8">
            <SubscribeForm />
          </div>
          <div className="mt-10 flex flex-wrap gap-x-8 gap-y-3 text-[13px] text-faint">
            <span>
              <strong className="font-semibold text-ink">{RESEARCHERS.length}</strong>{" "}
              tracked blogs
            </span>
            <span>
              <strong className="font-semibold text-ink">{feedCount}</strong>{" "}
              live feeds · {pageWatchedCount} page-watched · {xOnlyCount}{" "}
              X-tracked
            </span>
            <span>
              <strong className="font-semibold text-ink">{stats.postCount}</strong>{" "}
              posts indexed
            </span>
            {stats.lastCheckedAt && (
              <span className="flex items-center gap-1.5">
                <CalendarCheck className="h-3.5 w-3.5" />
                last check {timeAgo(stats.lastCheckedAt)}
              </span>
            )}
          </div>
        </div>
      </section>

      {/* Latest posts */}
      {recent.length > 0 && (
        <section id="latest" className="border-b border-line">
          <div className="mx-auto max-w-6xl px-4 py-12 sm:px-6">
            <h2 className="mb-6 text-xl font-bold tracking-tight">
              Latest from the radar
            </h2>
            <div className="grid grid-cols-1 gap-x-8 gap-y-5 md:grid-cols-2">
              {recent.map((p) => {
                const r = getResearcher(p.researcherSlug);
                return (
                  <div key={p.id} className="flex flex-col">
                    <p className="text-[12px] text-faint">
                      <span
                        className={
                          r?.tags[0]?.startsWith("anthropic")
                            ? "font-semibold text-anthropic"
                            : "font-semibold text-openai"
                        }
                      >
                        {r?.name ?? p.researcherSlug}
                      </span>
                      {p.kind === "x" && (
                        <span className="ml-1.5 rounded border border-line px-1 align-middle text-[10px] font-bold text-faint">
                          X
                        </span>
                      )}
                      {p.publishedAt && (
                        <span> · {p.publishedAt.toISOString().slice(0, 10)}</span>
                      )}
                    </p>
                    <a
                      href={p.url}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="mt-0.5 text-[15px] font-medium leading-snug text-ink transition hover:text-accent"
                    >
                      {p.title}
                    </a>
                    {(p.summary || p.excerpt) && (
                      <p className="mt-1 line-clamp-2 text-[13px] leading-relaxed text-mute">
                        {p.summary || p.excerpt}
                      </p>
                    )}
                  </div>
                );
              })}
            </div>
            <p className="mt-8 flex items-center gap-2 text-[13px] text-faint">
              <Rss className="h-3.5 w-3.5" />
              Prefer a feed reader? Everything above is also published at{" "}
              <a href="/api/feed.xml" className="text-mute underline hover:text-ink">
                /api/feed.xml
              </a>
            </p>
          </div>
        </section>
      )}

      {/* Directory */}
      <section id="directory">
        <div className="mx-auto max-w-6xl px-4 py-12 sm:px-6">
          <h2 className="mb-1 text-xl font-bold tracking-tight">The directory</h2>
          <p className="mb-6 text-[14px] text-mute">
            Solid badge = current staff · outlined = alumni. The{" "}
            <Rss className="inline h-3 w-3" /> icon means we track a real feed;
            the eye means the blog has no feed, so we diff the page daily;{" "}
            <span className="font-bold">𝕏</span> means we track their X posts
            (via search discovery, so only tweets with some reach show up).
          </p>
          <Directory researchers={RESEARCHERS} latest={latest} />
        </div>
      </section>

      {/* Bottom subscribe */}
      <section className="border-t border-line bg-surface/50">
        <div className="mx-auto max-w-6xl px-4 py-14 sm:px-6">
          <h2
            className="text-2xl font-bold tracking-tight"
            style={{ fontFamily: "var(--font-display)" }}
          >
            Never miss a post.
          </h2>
          <p className="mb-6 mt-2 max-w-xl text-[14px] text-mute">
            These are the people whose essays move the field — and they publish
            irregularly, on scattered personal sites. Let the radar watch for
            you.
          </p>
          <SubscribeForm />
        </div>
      </section>
    </main>
  );
}
