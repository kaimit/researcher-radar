import { runCheck } from "@/lib/check";

export const dynamic = "force-dynamic";
// ~40 feeds/pages + AI summaries + email can take a couple of minutes.
export const maxDuration = 300;

// Triggered by Vercel Cron (see vercel.json). Vercel sends
// `Authorization: Bearer ${CRON_SECRET}` automatically when the env var is
// set. Manual runs may pass ?key=<CRON_SECRET> instead.
export async function GET(request: Request) {
  if (process.env.VERCEL || process.env.NODE_ENV === "production") {
    const secret = process.env.CRON_SECRET;
    const auth = request.headers.get("authorization");
    const key = new URL(request.url).searchParams.get("key");
    if (!secret || (auth !== `Bearer ${secret}` && key !== secret)) {
      return new Response("Unauthorized", { status: 401 });
    }
  }

  const summary = await runCheck("cron");
  return Response.json(summary);
}
