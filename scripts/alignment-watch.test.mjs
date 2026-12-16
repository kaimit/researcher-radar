import assert from "node:assert/strict";
import test from "node:test";
import {
  ALIGNMENT_INDEXES,
  canonicalAlignmentUrl,
  planAlignmentWatch,
  readAlignmentSnapshot,
} from "../src/lib/alignment-watch.ts";

const [home, reports] = ALIGNMENT_INDEXES;
const robot = home + "2026/hhh-robots/";
const report = reports + "active-concealment-of-information/";
const now = Date.parse("2026-12-16T06:30:00Z");
const nav = '<a href="/">Articles</a><a href="/reports/">Reports</a>';
const article = '<a class="card" href="2026/hhh-robots/"><h3>Robot fixture</h3><div>Summary</div></a>';
const reportCard = (href, date, title = "Report fixture") =>
  `<a class="card" href="${href}"><h3>${title}</h3><div>Summary</div><div>Published ${date}</div></a>`;
const fetchFixture = (articleBody = article, reportsBody = reportCard(
  "active-concealment-of-information/", "December 15, 2026",
)) => async (url) => ({
  ok: true,
  html: nav + (url === home ? articleBody : reportsBody),
});
const plain = (html) => html.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();
const read = (fetch = fetchFixture()) => readAlignmentSnapshot(fetch, plain);

test("Dec 16 offline replay keeps the Dec 15 report, not the two navigation links", async () => {
  const cards = await read();
  const plan = planAlignmentWatch(cards, JSON.stringify([home, reports, robot]), false, now);
  assert.deepEqual(plan.links, [robot, report]);
  assert.deepEqual(plan.candidates.map(c => [c.url, c.publishedAt?.toISOString()]), [
    [report, "2026-12-15T00:00:00.000Z"],
  ]);
  assert.deepEqual(planAlignmentWatch(cards, JSON.stringify(plan.links), false, now).candidates, []);
});

test("both indexes deduplicate variants and retain real content titles and dates", async () => {
  const cards = await read(fetchFixture(
    article + reportCard(report + "?utm_source=archive#body", "December 15, 2026"),
    reportCard("active-concealment-of-information?variant=1", "December 15, 2026"),
  ));
  assert.deepEqual([...cards.keys()], [robot, report]);
  assert.equal(cards.get(report).title, "Report fixture");
});

test("a genuinely new article still qualifies; an already seen old URL variant does not", async () => {
  const cards = await read();
  assert.ok(planAlignmentWatch(cards, JSON.stringify([report]), false, now).candidates
    .some(item => item.url === robot));
  assert.deepEqual(planAlignmentWatch(cards, JSON.stringify([
    robot.slice(0, -1) + "?utm_medium=email#text", report,
  ]), false, now).candidates, []);
});

test("first scan and corrupt state only establish a baseline", async () => {
  const cards = await read();
  for (const [state, first] of [[null, true], ["{}", false], ["bad", false]]) {
    assert.deepEqual(planAlignmentWatch(cards, state, first, now), {
      links: [robot, report], candidates: [],
    });
  }
});

test("migration does not back-send an older Reports catalog", async () => {
  const old = reportCard("previous-report/", "November 30, 2026");
  const recent = reportCard("active-concealment-of-information/", "December 15, 2026");
  const cards = await read(fetchFixture(article, old + recent));
  const plan = planAlignmentWatch(cards, JSON.stringify([robot]), false, now);
  assert.deepEqual(plan.candidates.map(c => c.url), [report]);
  assert.ok(plan.links.includes(reports + "previous-report/"));
});

test("known URLs are retained when temporarily absent from the listing", async () => {
  const cards = await read();
  const seen = reports + "older/";
  const plan = planAlignmentWatch(cards, JSON.stringify([seen, robot]), false, now);
  assert.ok(plan.links.includes(seen));
});

test("one failed or navigation-only index cannot advance the baseline", async () => {
  await assert.rejects(read(async url => url === reports
    ? { ok: false, error: "timeout" } : { ok: true, html: article }), /timeout/);
  await assert.rejects(read(fetchFixture(article, "")), /no article\/report cards/);
});

test("external URLs and non-content paths cannot become posts", () => {
  for (const url of ["/", "/reports/", "/reports/?a=b", "https://other.example/reports/story/",
    "https://user@alignment.anthropic.com/reports/story/", "/reports/story/appendix"]) {
    assert.equal(canonicalAlignmentUrl(url), null);
  }
});
