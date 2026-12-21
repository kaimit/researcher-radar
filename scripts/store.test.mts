// Local test of the TOS/JSON store against the file backend (.data/store-test).
// Run: npx tsx scripts/store.test.mts            (fast: no network)
//      FULL=1 npx tsx scripts/store.test.mts     (also runs the real daily check twice)
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";

const dir = mkdtempSync(path.join(os.tmpdir(), "rr-store-"));
process.chdir(dir); // store writes under <cwd>/.data/store
delete process.env.TOS_BUCKET;

const store = await import("../src/lib/store");
const queries = await import("../src/lib/queries");
const { POST: subscribe } = await import("../src/app/api/subscribe/route");
const { GET: feedXml } = await import("../src/app/api/feed.xml/route");
const { default: UnsubscribePage } = await import("../src/app/unsubscribe/page");

const post = (body: unknown) =>
  subscribe(new Request("http://x/api/subscribe", { method: "POST", body: JSON.stringify(body) }));

try {
  // empty store
  assert.deepEqual(await store.readTable("posts"), []);
  assert.equal((await queries.getStats()).postCount, 0);

  // subscribe: new, repeat, invalid
  let r = await (await post({ email: "A@Example.com" })).json();
  assert.equal(r.ok, true);
  assert.match(r.message, /^Subscribed/);
  r = await (await post({ email: "a@example.com" })).json();
  assert.match(r.message, /already subscribed/);
  assert.equal((await post({ email: "nope" })).status, 400);
  let subs = await store.readTable("subscribers", { fresh: true });
  assert.equal(subs.length, 1);
  assert.ok(subs[0].createdAt instanceof Date);

  // unsubscribe by token, then bad token
  await UnsubscribePage({ searchParams: Promise.resolve({ token: subs[0].token }) });
  subs = await store.readTable("subscribers", { fresh: true });
  assert.equal(subs[0].active, false);
  assert.ok(subs[0].unsubscribedAt instanceof Date);
  await UnsubscribePage({ searchParams: Promise.resolve({ token: "bogus" }) });
  // re-subscribe gets a fresh token
  const oldToken = subs[0].token;
  r = await (await post({ email: "a@example.com" })).json();
  assert.match(r.message, /^Subscribed/);
  subs = await store.readTable("subscribers", { fresh: true });
  assert.equal(subs[0].active, true);
  assert.notEqual(subs[0].token, oldToken);
  assert.equal((await queries.getStats()).subscriberCount, 1);

  // posts + digests round-trip, ordering, digest linkage
  const t = (s: string) => new Date(s);
  const digestId = store.newId();
  await store.saveTable("posts", [
    { id: "p1", researcherSlug: "a", kind: "blog", title: "old", url: "u1", publishedAt: t("2026-01-01"), excerpt: "", summary: null, isBackfill: true, firstSeenAt: t("2026-12-01"), digestId: null },
    { id: "p2", researcherSlug: "a", kind: "x", title: "new", url: "u2", publishedAt: null, excerpt: "e", summary: "s", isBackfill: false, firstSeenAt: t("2026-12-10"), digestId },
    { id: "p3", researcherSlug: "b", kind: "blog", title: "mid", url: "u3", publishedAt: t("2026-06-01"), excerpt: "", summary: null, isBackfill: false, firstSeenAt: t("2026-12-05"), digestId: null },
  ]);
  await store.saveTable("digests", [
    { id: digestId, createdAt: t("2026-12-10"), subject: "S", postCount: 1, status: "no_subscribers", sentCount: 0, error: null },
  ]);
  await store.saveTable("feed_state", [
    { slug: "a", lastCheckedAt: t("2026-12-10T06:30:00Z"), lastOkAt: null, lastStatus: "ok", lastError: null, pageHash: null, pageLinks: null, baselinedAt: t("2026-12-01") },
    { slug: "b", lastCheckedAt: t("2026-12-11T06:30:00Z"), lastOkAt: null, lastStatus: "error", lastError: "boom", pageHash: null, pageLinks: null, baselinedAt: null },
  ]);
  const latest = await queries.getLatestPosts(10);
  assert.deepEqual(latest.map((p) => p.id), ["p2", "p3", "p1"]);
  assert.ok(latest[0].firstSeenAt instanceof Date);
  assert.equal((await queries.getLatestPostBySlug()).get("a")?.title, "new");
  const stats = await queries.getStats();
  assert.equal(stats.postCount, 3);
  assert.equal(stats.lastCheckedAt?.toISOString(), "2026-12-11T06:30:00.000Z");
  const digests = await queries.getDigests(5);
  assert.equal(digests.length, 1);
  assert.deepEqual(digests[0].posts.map((p) => p.id), ["p2"]);

  // RSS: non-backfill only, newest first-seen first
  const xml = await (await feedXml()).text();
  assert.ok(xml.indexOf("<link>u2</link>") < xml.indexOf("<link>u3</link>"));
  assert.ok(!xml.includes("<link>u1</link>"));

  // callers get private copies: mutating a result must not leak into the cache
  (await store.readTable("posts"))[0].title = "mutated";
  assert.equal((await store.readTable("posts"))[0].title, "old");

  // serialized concurrent writes: none lost
  await Promise.all(
    Array.from({ length: 20 }, (_, i) =>
      store.updateTable("digests", (rows) => {
        rows.push({ ...rows[0], id: `c${i}` });
      }),
    ),
  );
  assert.equal((await store.readTable("digests", { fresh: true })).length, 21);

  console.log("store/queries/routes: all assertions passed");

  if (process.env.FULL) {
    // Real daily check (network): first run against an empty post table
    // baselines everyone; then forget one ingested post of a baselined
    // researcher so the second run treats it as new and records a digest.
    await store.saveTable("posts", []);
    await store.saveTable("feed_state", []);
    await store.saveTable("digests", []);
    const { runCheck } = await import("../src/lib/check");
    const first = await runCheck("manual");
    console.log("first run:", { checked: first.checked, ok: first.ok, ingested: first.ingested, newPosts: first.newPosts });
    assert.ok(first.ingested > 0);
    assert.equal(first.digest, null);
    const states = await store.readTable("feed_state", { fresh: true });
    assert.ok(states.length >= first.ok);

    const posts = await store.readTable("posts", { fresh: true });
    const fresh = posts
      .filter((p) => p.kind === "blog" && p.publishedAt && Date.now() - p.publishedAt.getTime() < 30 * 864e5)
      .sort((a, b) => b.publishedAt!.getTime() - a.publishedAt!.getTime())[0];
    if (!fresh) {
      console.log("no blog post from the last 30 days to replay; skipping digest check");
    } else {
      await store.saveTable("posts", posts.filter((p) => p.id !== fresh.id));
      const second = await runCheck("manual");
      console.log("second run:", { ingested: second.ingested, newPosts: second.newPosts, digest: second.digest });
      assert.ok(second.newPosts >= 1);
      assert.ok(second.digest);
      const after = await store.readTable("posts", { fresh: true });
      const replayed = after.find((p) => p.url === fresh.url)!;
      assert.equal(replayed.isBackfill, false);
      assert.equal(replayed.digestId, second.digest!.id);
      const ds = await store.readTable("digests", { fresh: true });
      assert.equal(ds.length, 1);
      assert.equal(ds[0].status, second.digest!.status);
      assert.equal(after.length, posts.length + second.ingested - 1);
    }
    console.log("daily check: all assertions passed");
  }
} finally {
  rmSync(dir, { recursive: true, force: true });
}
