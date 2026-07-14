import { defineConfig } from "drizzle-kit";

// `db:generate` only reads the schema. `db:push` needs DATABASE_URL
// (your production Postgres, e.g. Neon) exported in the environment.
export default defineConfig({
  dialect: "postgresql",
  schema: "./src/lib/db/schema.ts",
  out: "./drizzle",
  dbCredentials: {
    url: process.env.DATABASE_URL ?? "postgres://localhost:5432/unused",
  },
});
