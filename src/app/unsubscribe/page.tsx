import Link from "next/link";
import { updateTable } from "@/lib/store";

export const dynamic = "force-dynamic";

export default async function UnsubscribePage({
  searchParams,
}: {
  searchParams: Promise<{ token?: string }>;
}) {
  const { token } = await searchParams;

  let result: "done" | "invalid" = "invalid";
  if (token) {
    try {
      const found = await updateTable(
        "subscribers",
        (rows) => {
          const row = rows.find((s) => s.token === token);
          if (!row) return false;
          row.active = false;
          row.unsubscribedAt = new Date();
          return true;
        },
        (found) => found,
      );
      if (found) result = "done";
    } catch {
      result = "invalid";
    }
  }

  return (
    <main className="mx-auto max-w-xl px-4 py-24 text-center sm:px-6">
      {result === "done" ? (
        <>
          <h1 className="text-2xl font-bold tracking-tight">You're unsubscribed.</h1>
          <p className="mt-3 text-[14.5px] text-mute">
            No more emails from Researcher Radar. If this was a mistake, you can
            re-subscribe on the home page any time.
          </p>
        </>
      ) : (
        <>
          <h1 className="text-2xl font-bold tracking-tight">
            That link didn't work.
          </h1>
          <p className="mt-3 text-[14.5px] text-mute">
            The unsubscribe token is missing or no longer valid. If you're still
            getting emails, use the link in the most recent one.
          </p>
        </>
      )}
      <Link
        href="/"
        className="mt-8 inline-block rounded-lg border border-line px-4 py-2 text-[13.5px] text-mute transition hover:border-mute hover:text-ink"
      >
        ← Back to the directory
      </Link>
    </main>
  );
}
