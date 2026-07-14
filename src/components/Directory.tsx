"use client";

import { useMemo, useState } from "react";
import { ExternalLink, Eye, Rss, Search, Users } from "lucide-react";
import type { Researcher, Tag } from "@/lib/researchers";

type Filter = "all" | "anthropic" | "openai" | "current" | "alumni";

const FILTERS: { id: Filter; label: string }[] = [
  { id: "all", label: "All" },
  { id: "anthropic", label: "Anthropic" },
  { id: "openai", label: "OpenAI" },
  { id: "current", label: "Current staff" },
  { id: "alumni", label: "Alumni" },
];

export interface LatestBySlug {
  [slug: string]: { title: string; url: string; publishedAt: string | null };
}

function matches(r: Researcher, filter: Filter): boolean {
  switch (filter) {
    case "all":
      return true;
    case "anthropic":
      return r.tags.some((t) => t.startsWith("anthropic"));
    case "openai":
      return r.tags.some((t) => t.startsWith("openai"));
    case "current":
      return r.tags.some((t) => t.endsWith("-current"));
    case "alumni":
      return r.tags.some((t) => t.endsWith("-alumni"));
  }
}

// Static class strings — Tailwind can't extract dynamically-built names.
const BADGE_STYLES: Record<Tag, string> = {
  "anthropic-current":
    "rounded-full bg-anthropic/15 px-2 py-0.5 text-[11px] font-semibold text-anthropic ring-1 ring-anthropic/40",
  "anthropic-alumni":
    "rounded-full px-2 py-0.5 text-[11px] font-medium text-anthropic/80 ring-1 ring-anthropic/25",
  "openai-current":
    "rounded-full bg-openai/15 px-2 py-0.5 text-[11px] font-semibold text-openai ring-1 ring-openai/40",
  "openai-alumni":
    "rounded-full px-2 py-0.5 text-[11px] font-medium text-openai/80 ring-1 ring-openai/25",
};

const BADGE_LABELS: Record<Tag, string> = {
  "anthropic-current": "Anthropic",
  "anthropic-alumni": "Anthropic alumni",
  "openai-current": "OpenAI",
  "openai-alumni": "OpenAI alumni",
};

function TagBadge({ tag }: { tag: Tag }) {
  return <span className={BADGE_STYLES[tag]}>{BADGE_LABELS[tag]}</span>;
}

export default function Directory({
  researchers,
  latest,
}: {
  researchers: Researcher[];
  latest: LatestBySlug;
}) {
  const [filter, setFilter] = useState<Filter>("all");
  const [q, setQ] = useState("");

  const visible = useMemo(() => {
    const needle = q.trim().toLowerCase();
    return researchers.filter((r) => {
      if (!matches(r, filter)) return false;
      if (!needle) return true;
      const hay =
        `${r.name} ${r.blogName} ${r.affiliation} ${r.note} ${r.topics.join(" ")}`.toLowerCase();
      return hay.includes(needle);
    });
  }, [researchers, filter, q]);

  return (
    <div>
      <div className="mb-5 flex flex-wrap items-center gap-2">
        {FILTERS.map((f) => (
          <button
            key={f.id}
            onClick={() => setFilter(f.id)}
            className={
              filter === f.id
                ? "rounded-full bg-ink px-3.5 py-1.5 text-[13px] font-semibold text-bg"
                : "rounded-full border border-line px-3.5 py-1.5 text-[13px] text-mute transition hover:border-mute hover:text-ink"
            }
          >
            {f.label}
          </button>
        ))}
        <div className="relative ml-auto">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-faint" />
          <input
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder="Search people, topics…"
            className="h-9 w-56 rounded-full border border-line bg-surface pl-9 pr-3 text-[13px] text-ink outline-none transition placeholder:text-faint focus:border-accent/60"
          />
        </div>
      </div>

      <p className="mb-4 text-[13px] text-faint">
        {visible.length} of {researchers.length} tracked blogs
      </p>

      <div className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3">
        {visible.map((r) => {
          const lp = latest[r.slug];
          return (
            <article
              key={r.slug}
              className="flex flex-col rounded-xl border border-line bg-surface p-5 transition hover:border-mute/50"
            >
              <div className="mb-1.5 flex items-start justify-between gap-2">
                <h3 className="text-[16px] font-semibold leading-snug">
                  {r.name}
                  {r.kind === "team" && (
                    <span className="ml-2 inline-flex items-center gap-1 rounded bg-raise px-1.5 py-0.5 align-middle text-[10px] font-semibold uppercase tracking-wider text-mute">
                      <Users className="h-3 w-3" /> team
                    </span>
                  )}
                </h3>
                <span
                  title={
                    r.feeds.length === 0 && r.xHandle && r.blogUrl.includes("x.com")
                      ? "Tracked via their X posts"
                      : r.feeds.length > 0
                        ? "Tracked via RSS/Atom feed"
                        : "No feed — tracked by daily page diff"
                  }
                  className="mt-0.5 shrink-0 text-faint"
                >
                  {r.feeds.length === 0 && r.xHandle && r.blogUrl.includes("x.com") ? (
                    <span className="text-[13px] font-bold leading-none">𝕏</span>
                  ) : r.feeds.length > 0 ? (
                    <Rss className="h-3.5 w-3.5" />
                  ) : (
                    <Eye className="h-3.5 w-3.5" />
                  )}
                </span>
              </div>

              <p className="mb-2 text-[12.5px] text-mute">{r.affiliation}</p>

              <div className="mb-3 flex flex-wrap gap-1.5">
                {r.tags.map((t) => (
                  <TagBadge key={t} tag={t} />
                ))}
              </div>

              <p className="mb-4 text-[13px] leading-relaxed text-mute">
                {r.note}
              </p>

              <div className="mt-auto space-y-2 border-t border-line pt-3">
                <span className="flex flex-wrap items-center gap-x-3 gap-y-1">
                  <a
                    href={r.blogUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1.5 text-[13px] font-medium text-ink transition hover:text-accent"
                  >
                    {r.blogName}
                    <ExternalLink className="h-3 w-3" />
                  </a>
                  {r.xHandle && !r.blogUrl.includes("x.com") && (
                    <a
                      href={`https://x.com/${r.xHandle}`}
                      target="_blank"
                      rel="noopener noreferrer"
                      title="X posts also tracked"
                      className="text-[12px] text-faint transition hover:text-ink"
                    >
                      𝕏 @{r.xHandle}
                    </a>
                  )}
                </span>
                {lp && (
                  <p className="text-[12.5px] leading-snug text-faint">
                    Latest:{" "}
                    <a
                      href={lp.url}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="text-mute transition hover:text-ink"
                    >
                      {lp.title}
                    </a>
                    {lp.publishedAt && (
                      <span> · {lp.publishedAt.slice(0, 10)}</span>
                    )}
                  </p>
                )}
              </div>
            </article>
          );
        })}
      </div>
    </div>
  );
}
