// Outbound HTTP for the daily scan.
//
// In production this app runs in Volcengine cn-beijing, where many of the hosts it reads
// are unreachable: Substack, X and the helpers used for it, and some personal sites. Those
// requests go through the relay in ap-southeast-1 instead (mail-relay's POST /fetch, which
// shares MAIL_RELAY_URL / MAIL_RELAY_SECRET with mail):
//
//   - hosts known to be blocked skip the direct try;
//   - any other host is tried directly first; if that fails at the network level (no
//     response, or no response within DIRECT_TRY_MS), the request is retried through the
//     relay and later requests to that host in this process go straight there.
//
// An HTTP error status from a host that did answer is returned as is, never retried.
// Without the relay env (local development) every request goes direct.
//
// Env: FETCH_RELAY_URL / FETCH_RELAY_SECRET  override the mail relay settings
//      EGRESS_RELAY_HOSTS  extra comma-separated host suffixes that always use the relay

export interface EgressResponse {
  ok: boolean;
  status: number;
  /** Final URL after redirects. */
  url: string;
  viaRelay: boolean;
  text(): Promise<string>;
  json<T = unknown>(): Promise<T>;
}

export interface EgressOptions {
  headers?: Record<string, string>;
  /** Whole-request budget, direct try plus relay fallback each get up to this. */
  timeoutMs?: number;
}

const KNOWN_BLOCKED = [
  "x.com",
  "twitter.com",
  "api.fxtwitter.com",
  "r.jina.ai",
  "api.search.brave.com",
  "substack.com",
];
const DIRECT_TRY_MS = 12_000;
const RELAY_EXTRA_MS = 60_000;

/** Hosts that failed directly in this process; they use the relay from then on. */
const failedHosts = new Set<string>();

function relay(): { url: string; secret: string } | null {
  const url = process.env.FETCH_RELAY_URL || process.env.MAIL_RELAY_URL;
  const secret = process.env.FETCH_RELAY_SECRET || process.env.MAIL_RELAY_SECRET;
  return url && secret ? { url: url.replace(/\/+$/, "") + "/fetch", secret } : null;
}

function relayHosts(): string[] {
  const extra = (process.env.EGRESS_RELAY_HOSTS ?? "")
    .split(",")
    .map((s) => s.trim().toLowerCase())
    .filter(Boolean);
  return [...KNOWN_BLOCKED, ...extra];
}

const matchesSuffix = (host: string, suffixes: string[]) =>
  suffixes.some((s) => host === s || host.endsWith("." + s));

function wrap(status: number, url: string, body: string, viaRelay: boolean): EgressResponse {
  return {
    ok: status >= 200 && status < 300,
    status,
    url,
    viaRelay,
    text: async () => body,
    json: async <T>() => JSON.parse(body) as T,
  };
}

const message = (e: unknown) => (e instanceof Error ? e.message : String(e));

async function direct(url: string, opts: EgressOptions, timeoutMs: number): Promise<EgressResponse> {
  const res = await fetch(url, {
    headers: opts.headers,
    redirect: "follow",
    cache: "no-store",
    signal: AbortSignal.timeout(timeoutMs),
  });
  const body = await res.text();
  return wrap(res.status, res.url || url, body, false);
}

async function viaRelay(
  r: { url: string; secret: string },
  url: string,
  opts: EgressOptions,
  timeoutMs: number,
): Promise<EgressResponse> {
  const res = await fetch(r.url, {
    method: "POST",
    headers: { "content-type": "application/json", authorization: `Bearer ${r.secret}` },
    body: JSON.stringify({ url, headers: opts.headers ?? {}, timeoutMs }),
    cache: "no-store",
    // The relay's upstream fetch is bounded by timeoutMs. The hop back to cn-beijing is the
    // slow part (narrow cross-border bandwidth: a 3 MB feed takes ~35 s even compressed),
    // so the reply gets its own extra minute.
    signal: AbortSignal.timeout(timeoutMs + RELAY_EXTRA_MS),
  });
  let readError = "";
  const data = (await res.json().catch((e: unknown) => {
    readError = e instanceof Error ? e.name : String(e);
    return null;
  })) as {
    ok?: boolean;
    status?: number;
    finalUrl?: string;
    encoding?: "utf8" | "base64";
    body?: string;
    error?: string;
  } | null;
  if (!res.ok || !data?.ok || typeof data.status !== "number") {
    throw new Error(`relay ${res.status}: ${data?.error ?? (readError ? `reply unreadable (${readError})` : "bad response")}`);
  }
  // the relay gzips its replies (fetch decompresses them); text bodies arrive as utf8
  const body =
    data.encoding === "utf8"
      ? (data.body ?? "")
      : Buffer.from(data.body ?? "", "base64").toString("utf8");
  return wrap(data.status, data.finalUrl || url, body, true);
}

/** GET `url`, through the relay where the direct route does not work. */
export async function egressFetch(url: string, opts: EgressOptions = {}): Promise<EgressResponse> {
  const timeoutMs = opts.timeoutMs ?? 20_000;
  const host = new URL(url).hostname.toLowerCase();
  const r = relay();
  if (!r) return direct(url, opts, timeoutMs);
  if (failedHosts.has(host) || matchesSuffix(host, relayHosts())) {
    return viaRelay(r, url, opts, timeoutMs);
  }
  try {
    return await direct(url, opts, Math.min(timeoutMs, DIRECT_TRY_MS));
  } catch (err) {
    failedHosts.add(host);
    try {
      return await viaRelay(r, url, opts, timeoutMs);
    } catch (relayErr) {
      throw new Error(`${message(err)}; via relay: ${message(relayErr)}`);
    }
  }
}

/** For tests: forget hosts learned as failing. */
export function resetEgressState(): void {
  failedHosts.clear();
}
