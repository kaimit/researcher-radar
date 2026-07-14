// Verifies every roster entry: feeds parse and have items; page-watch pages
// return substantive content. Tries alternate feed paths when the primary
// fails, so the roster can be corrected from one run's output.
//
//   npm run verify-feeds
import { RESEARCHERS } from "../src/lib/researchers";
import { fetchFeed, fetchPageText, mapWithConcurrency } from "../src/lib/feeds";

// Alternate feed URLs to probe when a primary fails, or to discover feeds for
// page-mode entries.
const ALTERNATES: Record<string, string[]> = {
  "chris-olah": [
    "https://colah.github.io/atom.xml",
    "https://colah.github.io/feed.xml",
    "https://colah.github.io/newsletter.xml",
  ],
  "dario-amodei": [
    "https://www.darioamodei.com/feed.xml",
    "https://www.darioamodei.com/rss.xml",
  ],
  "amanda-askell": [
    "https://askell.io/rss.xml",
    "https://askell.io/atom.xml",
    "https://askell.io/feed",
    "https://askell.io/index.xml",
  ],
  "julian-schrittwieser": [
    "https://www.julian.ac/atom.xml",
    "https://www.julian.ac/rss.xml",
    "https://www.julian.ac/index.xml",
    "https://julian.ac/feed.xml",
  ],
  "joe-carlsmith": [
    "https://joecarlsmith.com/rss.xml",
    "https://joecarlsmith.com/feed.xml",
    "https://joecarlsmith.com/feed",
  ],
  "jascha-sohl-dickstein": [
    "https://sohl-dickstein.github.io/atom.xml",
    "https://sohl-dickstein.github.io/rss.xml",
  ],
  "trenton-bricken": [
    "https://www.trentonbricken.com/rss.xml",
    "https://www.trentonbricken.com/atom.xml",
    "https://www.trentonbricken.com/feed/",
    "https://trentonbricken.com/feed.xml",
  ],
  "nicholas-carlini": [
    "https://nicholas.carlini.com/feed.xml",
    "https://nicholas.carlini.com/writing/rss.xml",
  ],
  "emmanuel-ameisen": [
    "https://mlpowered.com/rss.xml",
    "https://mlpowered.com/feed",
    "https://www.mlpowered.com/feed.xml",
  ],
  "zac-hatfield-dodds": [
    "https://zhd.dev/atom.xml",
    "https://zhd.dev/rss.xml",
    "https://zhd.dev/index.xml",
    "https://zhd.dev/feed/",
  ],
  "andy-jones": [
    "https://andyljones.com/feed.xml",
    "https://andyljones.com/atom.xml",
    "https://andyljones.com/index.xml",
  ],
  "sholto-douglas": [
    "https://sholtodouglas.github.io/atom.xml",
    "https://sholtodouglas.github.io/rss.xml",
    "https://sholtodouglas.github.io/index.xml",
  ],
  "saffron-huang": [
    "https://www.saffronhuang.com/rss.xml",
    "https://www.saffronhuang.com/feed.xml",
    "https://www.saffronhuang.com/feed",
  ],
  "durk-kingma": ["http://www.dpkingma.com/feed.xml"],
  "karina-nguyen": [
    "https://karinanguyen.com/feed.xml",
    "https://karinanguyen.com/rss.xml",
    "https://karinanguyen.substack.com/feed",
  ],
  "greg-brockman": [
    "https://gregbrockman.com/posts.atom",
    "https://gregbrockman.com/feed.xml",
    "https://blog.gregbrockman.com/feed",
  ],
  "aleksander-madry": [
    "https://gradientscience.org/feed/",
    "https://gradientscience.org/rss.xml",
    "https://gradientscience.org/atom.xml",
  ],
  roon: ["https://roonscape.ai/feed", "https://roonscape.substack.com/feed"],
  "will-depue": [
    "https://willdepue.com/rss.xml",
    "https://willdepue.com/rss",
    "https://willdepue.com/feed",
    "https://willdepue.com/api/rss",
  ],
  "andrej-karpathy": [
    "https://karpathy.bearblog.dev/feed/",
    "https://karpathy.ai/feed.xml",
  ],
  "lilian-weng": ["https://lilianweng.github.io/feed.xml"],
  "john-schulman": ["http://joschu.net/feed.xml", "https://joschu.net/feed.xml"],
  "paul-christiano": [
    "https://ai-alignment.com/feed/",
    "https://paulfchristiano.com/feed/",
  ],
  "leopold-aschenbrenner": [
    "https://www.forourposterity.com/feed/",
    "https://forourposterity.com/rss/",
  ],
  "daniel-kokotajlo": [
    "https://blog.ai-futures.org/feed.xml",
    "https://ai-futures.org/feed",
  ],
  "steven-adler": ["https://sjgadler.substack.com/feed"],
  "richard-ngo": [
    "https://narrativeark.substack.com/feed",
    "https://www.narrativeark.xyz/feed.xml",
  ],
  "scott-aaronson": [
    "https://scottaaronson.blog/?feed=atom",
    "https://www.scottaaronson.com/blog/?feed=rss2",
  ],
  "jason-wei": ["https://jasonwei.net/blog?format=rss"],
  "yang-song": [
    "https://yang-song.net/blog/feed.xml",
    "https://yang-song.github.io/feed.xml",
  ],
  "transformer-circuits": [
    "https://transformer-circuits.pub/rss.xml",
    "https://transformer-circuits.pub/feed.xml",
  ],
  "anthropic-alignment": [
    "https://alignment.anthropic.com/feed.xml",
    "https://alignment.anthropic.com/rss.xml",
    "https://alignment.anthropic.com/index.xml",
  ],
  "thinking-machines": [
    "https://thinkingmachines.ai/blog/rss.xml",
    "https://thinkingmachines.ai/feed.xml",
    "https://thinkingmachines.ai/blog/feed",
    "https://thinkingmachines.ai/index.xml",
  ],
  "boaz-barak": ["https://windowsontheory.org/feed"],
  "neel-nanda": ["https://www.neelnanda.io/blog-rss.xml"],
  "nelson-elhage": [
    "https://blog.nelhage.com/feed.xml",
    "https://blog.nelhage.com/index.xml",
  ],
  "evan-hubinger": [],
  "sam-altman": ["https://blog.samaltman.com/rss"],
  "jack-clark": ["https://jack-clark.net/feed/"],
};

// Prospects not in the roster yet — probe to decide whether to add them.
const EXTRA_PROBES: { label: string; urls: string[] }[] = [
  {
    label: "aidan-mclaughlin (prospect)",
    urls: [
      "https://www.aidanmclau.com/feed.xml",
      "https://www.aidanmclau.com/rss.xml",
      "https://aidanmclaughlin.com/feed.xml",
    ],
  },
  {
    label: "joel-lehman (prospect)",
    urls: ["http://joellehman.com/feed.xml", "https://joellehman.com/feed.xml"],
  },
];

function fmtDate(d: Date | null): string {
  return d ? d.toISOString().slice(0, 10) : "no-date";
}

async function tryFeeds(urls: string[]): Promise<string[]> {
  const lines: string[] = [];
  for (const url of urls) {
    const res = await fetchFeed(url);
    if (res.ok) {
      const latest = res.feed.items[0];
      lines.push(
        `  OK   ${url}  (${res.feed.items.length} items; latest: "${latest.title.slice(0, 60)}" ${fmtDate(latest.publishedAt)})`,
      );
    } else {
      lines.push(`  FAIL ${url}  — ${res.error}`);
    }
  }
  return lines;
}

async function main() {
  const report = await mapWithConcurrency(RESEARCHERS, 8, async (r) => {
    const lines: string[] = [`\n### ${r.slug}`];
    if (r.feeds.length > 0) {
      lines.push(...(await tryFeeds(r.feeds)));
      const anyOk = lines.some((l) => l.startsWith("  OK"));
      if (!anyOk && ALTERNATES[r.slug]?.length) {
        lines.push("  trying alternates:");
        lines.push(...(await tryFeeds(ALTERNATES[r.slug])));
      }
    } else {
      // Page-watch entry: verify the page fetches, and probe for a feed anyway.
      const page = r.pageUrl ?? r.blogUrl;
      const res = await fetchPageText(page);
      lines.push(
        res.ok
          ? `  PAGE-OK   ${page}  (${res.text.length} chars)`
          : `  PAGE-FAIL ${page}  — ${res.error}`,
      );
      if (ALTERNATES[r.slug]?.length) {
        lines.push("  feed discovery:");
        lines.push(...(await tryFeeds(ALTERNATES[r.slug])));
      }
    }
    return lines.join("\n");
  });

  console.log(report.join("\n"));

  console.log("\n\n### extra probes (prospects)");
  for (const p of EXTRA_PROBES) {
    console.log(`\n-- ${p.label}`);
    console.log((await tryFeeds(p.urls)).join("\n"));
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
