import { Mail, MailX, Users } from "lucide-react";
import { getDigests } from "@/lib/queries";
import { getResearcher } from "@/lib/researchers";

export const dynamic = "force-dynamic";

const STATUS_LABELS: Record<string, string> = {
  sent: "emailed to subscribers",
  partial: "partially sent",
  email_disabled: "recorded (email sending not configured)",
  no_subscribers: "recorded (no subscribers yet)",
  failed: "email delivery failed",
  pending: "in progress",
};

export default async function DigestsPage() {
  let digests: Awaited<ReturnType<typeof getDigests>> = [];
  try {
    digests = await getDigests(30);
  } catch {
    // cold DB
  }

  return (
    <main className="mx-auto max-w-3xl px-4 py-12 sm:px-6">
      <h1 className="text-2xl font-bold tracking-tight">Digest archive</h1>
      <p className="mb-8 mt-2 text-[14px] text-mute">
        Every daily check that found new posts produces a digest. This is
        exactly what subscribers received, newest first.
      </p>

      {digests.length === 0 && (
        <div className="rounded-xl border border-line bg-surface p-8 text-center text-[14px] text-mute">
          No digests yet. The radar checks every morning — the first time a
          tracked researcher publishes something new, it will show up here.
        </div>
      )}

      <div className="space-y-6">
        {digests.map((d) => (
          <article key={d.id} className="rounded-xl border border-line bg-surface p-6">
            <div className="mb-1 flex flex-wrap items-center gap-x-3 gap-y-1">
              <h2 className="text-[16px] font-semibold">{d.subject}</h2>
            </div>
            <p className="mb-4 flex flex-wrap items-center gap-x-4 gap-y-1 text-[12.5px] text-faint">
              <span>{d.createdAt.toISOString().slice(0, 10)}</span>
              <span className="flex items-center gap-1.5">
                {d.status === "sent" || d.status === "partial" ? (
                  <>
                    <Mail className="h-3.5 w-3.5" /> {STATUS_LABELS[d.status]}
                    <span className="flex items-center gap-1">
                      <Users className="h-3 w-3" /> {d.sentCount}
                    </span>
                  </>
                ) : (
                  <>
                    <MailX className="h-3.5 w-3.5" />
                    {STATUS_LABELS[d.status] ?? d.status}
                  </>
                )}
              </span>
            </p>
            <ul className="space-y-3">
              {d.posts.map((p) => {
                const r = getResearcher(p.researcherSlug);
                return (
                  <li key={p.id}>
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
                      className="text-[14.5px] font-medium text-ink transition hover:text-accent"
                    >
                      {p.title}
                    </a>
                    {(p.summary || p.excerpt) && (
                      <p className="mt-0.5 text-[13px] leading-relaxed text-mute">
                        {p.summary || p.excerpt}
                      </p>
                    )}
                  </li>
                );
              })}
            </ul>
          </article>
        ))}
      </div>
    </main>
  );
}
