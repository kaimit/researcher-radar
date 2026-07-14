import { drizzle as drizzleNeon, NeonHttpDatabase } from "drizzle-orm/neon-http";
import { neon } from "@neondatabase/serverless";
import path from "node:path";
import * as schema from "./schema";

export type Db = NeonHttpDatabase<typeof schema>;

// Cached across hot reloads / route invocations.
const g = globalThis as unknown as { __rrDb?: Promise<Db> };

export function db(): Promise<Db> {
  g.__rrDb ??= init().catch((err) => {
    // Don't memoize failures — let the next request retry the connection.
    g.__rrDb = undefined;
    throw err;
  });
  return g.__rrDb;
}

async function init(): Promise<Db> {
  const url = process.env.DATABASE_URL;
  if (url) {
    return drizzleNeon(neon(url), { schema });
  }

  if (process.env.VERCEL) {
    throw new Error(
      "DATABASE_URL is not set. In production, attach a Postgres database " +
        "(e.g. Neon) and run `npm run db:push` once.",
    );
  }

  // Local development fallback: embedded Postgres (PGlite), zero setup.
  // Schema migrations from ./drizzle are applied automatically on first use.
  const { PGlite } = await import("@electric-sql/pglite");
  const { drizzle: drizzlePglite } = await import("drizzle-orm/pglite");
  const { migrate } = await import("drizzle-orm/pglite/migrator");
  const { mkdirSync } = await import("node:fs");

  const dataDir = path.join(process.cwd(), ".data", "pglite");
  mkdirSync(dataDir, { recursive: true });
  const client = new PGlite(dataDir);
  const local = drizzlePglite(client, { schema });
  await migrate(local, {
    migrationsFolder: path.join(process.cwd(), "drizzle"),
  });
  // PGlite and neon-http expose the same Drizzle query surface for our usage
  // (select/insert/update/delete); the cast keeps one type across both drivers.
  return local as unknown as Db;
}
