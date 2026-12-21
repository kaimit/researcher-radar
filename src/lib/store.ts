// Storage: one JSON document per table in a private Volcengine TOS bucket
// (S3-compatible). The whole dataset is a few MB, so every read loads a full
// table and every write replaces it.
//
//   <TOS_PREFIX>posts.json        every post we've ever seen, keyed by URL
//   <TOS_PREFIX>subscribers.json  digest subscribers
//   <TOS_PREFIX>digests.json      one row per digest run that found new posts
//   <TOS_PREFIX>feed_state.json   per-researcher scan state
//
// Env:
//   TOS_ENDPOINT    S3-compatible endpoint, e.g. https://tos-s3-cn-beijing.volces.com
//   TOS_REGION      e.g. cn-beijing
//   TOS_BUCKET      bucket name (keep it private)
//   TOS_PREFIX      optional key prefix, e.g. "researcher-radar/"
//   TOS_ACCESS_KEY, TOS_SECRET_KEY   an IAM key with read/write on that bucket
//   TOS_FORCE_PATH_STYLE=1           only if your endpoint needs path-style URLs
//
// Without TOS_BUCKET, local development stores the same JSON under .data/store/.
//
// Concurrency: writes to one table are serialized within an instance. Two
// instances writing the same table at the same moment would last-writer-win;
// in practice only the daily check writes posts/digests/feed_state and only
// subscribe/unsubscribe write subscribers, so they never share a document.

import { randomUUID } from "node:crypto";
import path from "node:path";
import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import {
  GetObjectCommand,
  PutObjectCommand,
  S3Client,
} from "@aws-sdk/client-s3";

export interface Post {
  id: string;
  researcherSlug: string;
  /** "blog" for articles/page-watch finds, "x" for tweets. */
  kind: string;
  title: string;
  url: string;
  publishedAt: Date | null;
  excerpt: string;
  /** AI-generated 1–2 sentence summary (may be null). */
  summary: string | null;
  /** True for posts ingested on a researcher's first-ever scan (no notify). */
  isBackfill: boolean;
  firstSeenAt: Date;
  /** Set when the post was included in a digest. */
  digestId: string | null;
}

export interface Subscriber {
  id: string;
  email: string;
  /** Opaque token for one-click unsubscribe links. */
  token: string;
  active: boolean;
  createdAt: Date;
  unsubscribedAt: Date | null;
}

export interface Digest {
  id: string;
  createdAt: Date;
  subject: string;
  postCount: number;
  /** pending | sent | partial | email_disabled | no_subscribers | failed */
  status: string;
  sentCount: number;
  error: string | null;
}

export interface FeedState {
  slug: string;
  lastCheckedAt: Date | null;
  lastOkAt: Date | null;
  /** ok | error */
  lastStatus: string | null;
  lastError: string | null;
  /** Content hash for page-watch entries. */
  pageHash: string | null;
  /** JSON array of same-host links last seen on a watched page. */
  pageLinks: string | null;
  /** Set after the first successful scan; earlier posts are backfill. */
  baselinedAt: Date | null;
}

interface Tables {
  posts: Post;
  subscribers: Subscriber;
  digests: Digest;
  feed_state: FeedState;
}
export type TableName = keyof Tables;

const DATE_FIELDS: { [K in TableName]: string[] } = {
  posts: ["publishedAt", "firstSeenAt"],
  subscribers: ["createdAt", "unsubscribedAt"],
  digests: ["createdAt"],
  feed_state: ["lastCheckedAt", "lastOkAt", "baselinedAt"],
};

export const newId = (): string => randomUUID();

// ── Backends ────────────────────────────────────────────────────────────────

type GetResult = { etag?: string; text: string } | "not-modified" | null;

interface Backend {
  get(name: string, ifNoneMatch?: string): Promise<GetResult>;
  put(name: string, text: string): Promise<string | undefined>;
}

function tosBackend(): Backend {
  const bucket = process.env.TOS_BUCKET!;
  const prefix = process.env.TOS_PREFIX ?? "";
  const s3 = new S3Client({
    region: process.env.TOS_REGION || "cn-beijing",
    endpoint: process.env.TOS_ENDPOINT,
    forcePathStyle: process.env.TOS_FORCE_PATH_STYLE === "1",
    credentials: {
      accessKeyId: process.env.TOS_ACCESS_KEY || "",
      secretAccessKey: process.env.TOS_SECRET_KEY || "",
    },
  });
  const key = (name: string) => `${prefix}${name}.json`;
  return {
    async get(name, ifNoneMatch) {
      try {
        const r = await s3.send(
          new GetObjectCommand({
            Bucket: bucket,
            Key: key(name),
            ...(ifNoneMatch ? { IfNoneMatch: ifNoneMatch } : {}),
          }),
        );
        return { etag: r.ETag, text: (await r.Body?.transformToString()) ?? "" };
      } catch (e) {
        const err = e as { name?: string; $metadata?: { httpStatusCode?: number } };
        const code = err.$metadata?.httpStatusCode;
        if (code === 304) return "not-modified";
        if (code === 404 || err.name === "NoSuchKey" || err.name === "NotFound") {
          return null;
        }
        throw e;
      }
    },
    async put(name, text) {
      const r = await s3.send(
        new PutObjectCommand({
          Bucket: bucket,
          Key: key(name),
          Body: text,
          ContentType: "application/json",
        }),
      );
      return r.ETag;
    },
  };
}

function fileBackend(): Backend {
  const dir = path.join(process.cwd(), ".data", "store");
  const file = (name: string) => path.join(dir, `${name}.json`);
  return {
    async get(name) {
      try {
        return { text: await readFile(file(name), "utf8") };
      } catch (e) {
        if ((e as NodeJS.ErrnoException).code === "ENOENT") return null;
        throw e;
      }
    },
    async put(name, text) {
      await mkdir(dir, { recursive: true });
      const tmp = `${file(name)}.${process.pid}.tmp`;
      await writeFile(tmp, text);
      await rename(tmp, file(name));
      return undefined;
    },
  };
}

let backendInstance: Backend | null = null;
function backend(): Backend {
  if (backendInstance) return backendInstance;
  if (process.env.TOS_BUCKET) {
    backendInstance = tosBackend();
  } else if (process.env.VERCEL || process.env.NODE_ENV === "production") {
    throw new Error(
      "TOS_BUCKET is not set. In production, point TOS_* at a private TOS bucket.",
    );
  } else {
    backendInstance = fileBackend();
  }
  return backendInstance;
}

// ── Table access ────────────────────────────────────────────────────────────

/** Per-instance cache with ETag revalidation: hot reads cost a 304. */
const cache = new Map<TableName, { etag?: string; rows: unknown[]; at: number }>();
const FRESH_MS = 5_000;

function revive<K extends TableName>(name: K, raw: unknown): Tables[K][] {
  if (!Array.isArray(raw)) throw new Error(`${name}.json is not an array`);
  const fields = DATE_FIELDS[name];
  for (const row of raw as Record<string, unknown>[]) {
    for (const f of fields) {
      const v = row[f];
      row[f] = v == null ? null : new Date(v as string);
    }
  }
  return raw as Tables[K][];
}

/**
 * All rows of a table. Returns a private copy: callers may mutate it freely.
 * `fresh` skips the short in-memory freshness window (still revalidates by
 * ETag) — use it before a read-modify-write.
 */
export async function readTable<K extends TableName>(
  name: K,
  opts: { fresh?: boolean } = {},
): Promise<Tables[K][]> {
  const c = cache.get(name);
  if (c && !opts.fresh && Date.now() - c.at < FRESH_MS) {
    return structuredClone(c.rows) as Tables[K][];
  }
  const r = await backend().get(name, c?.etag);
  if (r === "not-modified" && c) {
    c.at = Date.now();
    return structuredClone(c.rows) as Tables[K][];
  }
  if (r === null || r === "not-modified") {
    cache.delete(name);
    return [];
  }
  const rows = revive(name, JSON.parse(r.text));
  cache.set(name, { etag: r.etag, rows, at: Date.now() });
  return structuredClone(rows);
}

async function writeTable<K extends TableName>(
  name: K,
  rows: Tables[K][],
): Promise<void> {
  const etag = await backend().put(name, JSON.stringify(rows));
  cache.set(name, { etag, rows: structuredClone(rows), at: Date.now() });
}

const locks = new Map<TableName, Promise<unknown>>();
function withLock<T>(name: TableName, fn: () => Promise<T>): Promise<T> {
  const prev = locks.get(name) ?? Promise.resolve();
  const run = prev.then(fn, fn);
  locks.set(
    name,
    run.catch(() => {}),
  );
  return run;
}

/** Replace a table's contents (serialized with other writes to that table). */
export function saveTable<K extends TableName>(
  name: K,
  rows: Tables[K][],
): Promise<void> {
  return withLock(name, () => writeTable(name, rows));
}

/**
 * Read-modify-write one table. The mutator edits the rows in place and may
 * return a value; return `false` from `changed` to skip the write.
 */
export function updateTable<K extends TableName, T>(
  name: K,
  mutator: (rows: Tables[K][]) => T | Promise<T>,
  changed: (result: T) => boolean = () => true,
): Promise<T> {
  return withLock(name, async () => {
    const rows = await readTable(name, { fresh: true });
    const result = await mutator(rows);
    if (changed(result)) await writeTable(name, rows);
    return result;
  });
}

/** Latest of a set of nullable dates. */
export function maxDate(dates: Iterable<Date | null>): Date | null {
  let best: Date | null = null;
  for (const d of dates) {
    if (d && (!best || d.getTime() > best.getTime())) best = d;
  }
  return best;
}
