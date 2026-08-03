import { desc, eq, isNotNull, sql } from "drizzle-orm";
import { Mail, Radar, Users } from "lucide-react";
import { db } from "@/lib/db";
import { digests, feedState, posts, subscribers } from "@/lib/db/schema";

export const dynamic = "force-dynamic";

// Operator dashboard, gated by the cron secret: /admin?key=<CRON_SECRET>
export default async function AdminPage({
  searchParams,
}: {
  searchParams: Promise<{ key?: string }>;
}) {
  const { key } = await searchParams;
  const secret = process.env.CRON_SECRET;
  if (process.env.VERCEL && (!secret || key !== secret)) {
    return (
      <main className="mx-auto max-w-xl px-4 py-24 text-center">
        <h1 className="text-xl font-bold">Nothing here.</h1>
        <p className="mt-2 text-[14px] text-mute">
          This page needs the operator key: <code>/admin?key=…</code>
        </p>
      </main>
    );
  }

  const d = await db();
  const subs = await d
    .select()
    .from(subscribers)
    .orderBy(subscribers.createdAt);
  const recentDigests = await d
    .select()
    .from(digests)
    .orderBy(desc(digests.createdAt))
    .limit(12);
  const [postStats] = await d
    .select({
      total: sql<number>`count(*)::int`,
      tweets: sql<number>`count(*) filter (where ${posts.kind} = 'x')::int`,
    })
    .from(posts);
  const [delivery] = await d
    .select({
      digests: sql<number>`count(*)::int`,
      emails: sql<number>`coalesce(sum(${digests.sentCount}),0)::int`,
    })
    .from(digests)
    .where(sql`${digests.status} in ('sent','partial')`);
  const unhealthy = await d
    .select()
    .from(feedState)
    .where(isNotNull(feedState.lastError));
  const [checked] = await d
    .select({ t: sql<string | null>`max(${feedState.lastCheckedAt})` })
    .from(feedState);

  const active = subs.filter((s) => s.active);

  return (
    <main className="mx-auto max-w-4xl px-4 py-12 sm:px-6">
      <h1 className="flex items-center gap-2 text-2xl font-bold tracking-tight">
        <Radar className="h-5 w-5 text-accent" /> Operator dashboard
      </h1>
      <p className="mb-8 mt-1 text-[13px] text-faint">
        Private view — the URL key is your CRON_SECRET. Last check:{" "}
        {checked?.t ? new Date(checked.t).toISOString().replace("T", " ").slice(0, 16) + " UTC" : "never"}
      </p>

      <div className="mb-10 grid grid-cols-2 gap-3 sm:grid-cols-4">
        {[
          { label: "Active subscribers", value: active.length },
          { label: "Digests delivered", value: delivery?.digests ?? 0 },
          { label: "Emails delivered", value: delivery?.emails ?? 0 },
          { label: "Posts indexed", value: `${postStats?.total ?? 0} (${postStats?.tweets ?? 0} tweets)` },
        ].map((s) => (
          <div key={s.label} className="rounded-xl border border-line bg-surface p-4">
            <p className="text-[22px] font-bold text-ink">{s.value}</p>
            <p className="text-[12px] text-mute">{s.label}</p>
          </div>
        ))}
      </div>

      <section className="mb-10">
        <h2 className="mb-3 flex items-center gap-2 text-lg font-bold">
          <Users className="h-4 w-4 text-accent" /> Subscribers
        </h2>
        <div className="overflow-x-auto rounded-xl border border-line bg-surface">
          <table className="w-full text-left text-[13.5px]">
            <thead>
              <tr className="border-b border-line text-[12px] uppercase tracking-wide text-faint">
                <th className="px-4 py-2.5">Email</th>
                <th className="px-4 py-2.5">Since</th>
                <th className="px-4 py-2.5">Status</th>
              </tr>
            </thead>
            <tbody>
              {subs.map((s) => (
                <tr key={s.id} className="border-b border-line/50 last:border-0">
                  <td className="px-4 py-2.5 text-ink">{s.email}</td>
                  <td className="px-4 py-2.5 text-mute">
                    {s.createdAt.toISOString().slice(0, 10)}
                  </td>
                  <td className="px-4 py-2.5">
                    {s.active ? (
                      <span className="text-openai">active</span>
                    ) : (
                      <span className="text-faint">
                        unsubscribed {s.unsubscribedAt?.toISOString().slice(0, 10)}
                      </span>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      <section className="mb-10">
        <h2 className="mb-3 flex items-center gap-2 text-lg font-bold">
          <Mail className="h-4 w-4 text-accent" /> Recent digests
        </h2>
        <div className="space-y-2">
          {recentDigests.map((g) => (
            <div
              key={g.id}
              className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-line bg-surface px-4 py-2.5 text-[13.5px]"
            >
              <span className="text-ink">{g.subject}</span>
              <span className="text-[12.5px] text-faint">
                {g.createdAt.toISOString().slice(0, 16).replace("T", " ")} ·{" "}
                {g.status} · {g.sentCount} sent
              </span>
            </div>
          ))}
          {recentDigests.length === 0 && (
            <p className="text-[13.5px] text-mute">No digests yet.</p>
          )}
        </div>
      </section>

      <section>
        <h2 className="mb-3 text-lg font-bold">Source health</h2>
        {unhealthy.length === 0 ? (
          <p className="text-[13.5px] text-openai">
            All sources healthy on the last check.
          </p>
        ) : (
          <div className="space-y-2">
            {unhealthy.map((u) => (
              <div
                key={u.slug}
                className="rounded-lg border border-line bg-surface px-4 py-2.5 text-[13px]"
              >
                <span className={u.lastStatus === "error" ? "font-semibold text-red-400" : "font-semibold text-accent"}>
                  {u.slug}
                </span>{" "}
                <span className="text-faint">
                  {u.lastStatus === "error" ? "failing" : "partial (some sources ok)"} — {u.lastError}
                  {u.lastOkAt && ` · last fully ok ${u.lastOkAt.toISOString().slice(0, 10)}`}
                </span>
              </div>
            ))}
          </div>
        )}
      </section>
    </main>
  );
}
