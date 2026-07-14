// Candidate expansion probe: for each prospect, fetch the homepage, show the
// self-described affiliation (first chunk of page text) and any advertised
// RSS/Atom <link> tags, then try common feed paths.
import { fetchText, fetchFeed, stripHtml } from "../src/lib/feeds";

const CANDIDATES: { name: string; urls: string[]; feedGuesses?: string[] }[] = [
  {
    name: "Shunyu Yao (ex-OpenAI, destination?)",
    urls: ["https://ysymyth.github.io/"],
    feedGuesses: ["https://ysymyth.github.io/feed.xml", "https://ysymyth.github.io/atom.xml"],
  },
  {
    name: "Kevin Lu (OpenAI? TM?)",
    urls: ["https://kevinlu.ai/"],
    feedGuesses: ["https://kevinlu.ai/feed.xml", "https://kevinlu.ai/rss.xml", "https://kevinlu.ai/rss"],
  },
  {
    name: "Jan Hendrik Kirchner (OpenAI→Anthropic)",
    urls: ["https://universalprior.substack.com/"],
    feedGuesses: ["https://universalprior.substack.com/feed"],
  },
  {
    name: "Erik Schluntz (Anthropic)",
    urls: ["https://www.erikschluntz.com/"],
    feedGuesses: ["https://www.erikschluntz.com/feed.xml", "https://www.erikschluntz.com/feed/", "https://erikschluntz.com/feed.xml"],
  },
  {
    name: "Adam Jermyn (Anthropic?)",
    urls: ["https://adamjermyn.com/"],
    feedGuesses: ["https://adamjermyn.com/feed.xml", "https://adamjermyn.com/rss.xml"],
  },
  {
    name: "Sam Bowman (Anthropic)",
    urls: ["https://sleepinyourhat.github.io/", "https://wp.nyu.edu/sbowman/"],
    feedGuesses: ["https://sleepinyourhat.github.io/feed.xml"],
  },
  {
    name: "Ethan Perez GreaterWrong",
    urls: ["https://www.greaterwrong.com/users/ethan-perez?show=posts"],
  },
  {
    name: "Fabien Roger GreaterWrong",
    urls: ["https://www.greaterwrong.com/users/fabien-roger?show=posts"],
  },
  {
    name: "Sam Bowman GreaterWrong",
    urls: ["https://www.greaterwrong.com/users/sleepinyourhat?show=posts"],
  },
  {
    name: "Joel Lehman (ex-OpenAI)",
    urls: ["https://joellehman.com/"],
  },
  {
    name: "Alex Nichol (OpenAI?)",
    urls: ["https://aqnichol.com/"],
    feedGuesses: ["https://aqnichol.com/feed/", "https://aqnichol.com/feed.xml"],
  },
  {
    name: "Joanne Jang (OpenAI) guess",
    urls: ["https://joannejang.com/"],
    feedGuesses: ["https://joannejang.com/feed.xml"],
  },
  {
    name: "Rosie Campbell (ex-OpenAI) guesses",
    urls: ["https://www.rosiecampbell.xyz/", "https://rosiecampbell.substack.com/"],
    feedGuesses: ["https://rosiecampbell.substack.com/feed"],
  },
  {
    name: "Cullen O'Keefe (ex-OpenAI) guesses",
    urls: ["https://cullenokeefe.com/", "https://jointhefray.substack.com/"],
    feedGuesses: ["https://cullenokeefe.substack.com/feed"],
  },
  {
    name: "Dan Roberts (OpenAI) guess",
    urls: ["https://danintheory.com/"],
  },
];

function findFeedLinks(html: string, base: string): string[] {
  const out: string[] = [];
  const re = /<link\s[^>]*rel\s*=\s*["']alternate["'][^>]*>/gi;
  for (const m of html.matchAll(re)) {
    const tag = m[0];
    if (!/application\/(rss|atom)\+xml/i.test(tag)) continue;
    const href = tag.match(/href\s*=\s*["']([^"']+)["']/i)?.[1];
    if (href) {
      try {
        out.push(new URL(href, base).toString());
      } catch {}
    }
  }
  return [...new Set(out)];
}

async function main() {
  for (const c of CANDIDATES) {
    console.log(`\n### ${c.name}`);
    for (const url of c.urls) {
      try {
        const { status, text } = await fetchText(url, 15_000);
        if (status < 200 || status >= 300) {
          console.log(`  PAGE ${url} → HTTP ${status}`);
          continue;
        }
        const summary = stripHtml(text, 100000).slice(0, 220);
        const feeds = findFeedLinks(text, url);
        console.log(`  PAGE ${url} → OK`);
        console.log(`    text: ${summary}`);
        if (feeds.length) console.log(`    advertised feeds: ${feeds.join(" | ")}`);
      } catch (e) {
        console.log(`  PAGE ${url} → FAIL ${e instanceof Error ? e.message : e}`);
      }
    }
    for (const f of c.feedGuesses ?? []) {
      const res = await fetchFeed(f);
      console.log(
        res.ok
          ? `  FEED ${f} → OK (${res.feed.items.length} items; latest "${res.feed.items[0].title.slice(0, 60)}" ${res.feed.items[0].publishedAt?.toISOString().slice(0, 10) ?? "no-date"})`
          : `  FEED ${f} → FAIL ${res.error}`,
      );
    }
  }
}

main().catch(console.error);
