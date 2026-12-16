import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { documentCsp, newDocumentNonce, securityTxt } from "../src/lib/site-security.ts";

const config = JSON.parse(readFileSync(new URL("../vercel.json", import.meta.url), "utf8"));
const nextConfig = readFileSync(new URL("../next.config.ts", import.meta.url), "utf8");
const at = Date.parse("2026-12-16T14:00:00Z");
const expiry = "2027-06-16T00:00:00Z";

test("production CSP uses distinct 128-bit nonces and no unsafe scripts", () => {
  const a = newDocumentNonce();
  const b = newDocumentNonce();
  assert.notEqual(a, b);
  assert.equal(Buffer.from(a, "base64").length, 16);
  for (const nonce of [a, b]) {
    const matching = documentCsp(nonce);
    assert.match(matching, /frame-ancestors 'none'/);
    assert.match(matching, /object-src 'none'/);
    assert.match(matching, /form-action 'self'/);
    assert.ok(matching.includes(`'nonce-${nonce}'`));
    assert.doesNotMatch(matching.split("; ").find(rule => rule.startsWith("script-src ")),
      /unsafe-inline|unsafe-eval/);
  }
});

test("policy refuses malformed nonce, tolerates eval in development only", () => {
  assert.throws(() => documentCsp("bad; frame-ancestors *"));
  assert.match(documentCsp(newDocumentNonce(), true), /unsafe-eval/);
});

test("Vercel config applies static response policies without changing the cron", () => {
  assert.deepEqual(config.crons, [{ path: "/api/cron/check", schedule: "30 6 * * *" }]);
  const global = config.headers.find(rule => rule.source === "/(.*)");
  const headers = Object.fromEntries(global.headers.map(({key, value}) => [key, value]));
  assert.equal(headers["X-Frame-Options"], "DENY");
  assert.equal(headers["X-Content-Type-Options"], "nosniff");
  assert.equal(headers["Access-Control-Allow-Origin"], "https://researcherdigest.com");
  assert.match(nextConfig, /poweredByHeader:\s*false/);
});

test("security.txt emits one contact and expiry and the canonical URL", () => {
  assert.equal(securityTxt("security@example.org", expiry, at),
    "Contact: mailto:security@example.org\n" +
    "Expires: 2027-06-16T00:00:00Z\n" +
    "Canonical: https://researcherdigest.com/.well-known/security.txt\n" +
    "Preferred-Languages: en, zh\n");
});

test("security.txt fails closed for missing values, newline injection and stale metadata", () => {
  for (const [email, date] of [
    [undefined, expiry], ["security@example.org", undefined],
    ["security@example.org\n", expiry], ["mail@example.org\nContact: bad@example.org", expiry],
    ["security@example.org", "2026-12-16T00:00:00Z"],
    ["security@example.org", "2027-02-30T00:00:00Z"],
    ["security@example.org", "2028-12-16T00:00:00Z"],
  ]) assert.equal(securityTxt(email, date, at), null);
});

test("security.txt has a canonical route and a legacy redirect", () => {
  assert.match(nextConfig, /source: "\/\.well-known\/security.txt", destination: "\/api\/security-txt"/);
  assert.match(nextConfig, /source: "\/security.txt", destination: "\/\.well-known\/security.txt"/);
});
