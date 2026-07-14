import { randomBytes } from "node:crypto";
import { eq } from "drizzle-orm";
import { z } from "zod";
import { db } from "@/lib/db";
import { subscribers } from "@/lib/db/schema";
import {
  emailEnabled,
  renderWelcomeHtml,
  sendEmails,
  unsubscribeUrl,
} from "@/lib/email";

export const dynamic = "force-dynamic";

const Body = z.object({
  email: z.string().trim().toLowerCase().pipe(z.email()),
  // Honeypot: real users never fill this hidden field.
  website: z.string().max(0).optional().or(z.literal("")),
});

export async function POST(request: Request) {
  let parsed;
  try {
    parsed = Body.safeParse(await request.json());
  } catch {
    parsed = { success: false as const, error: null };
  }
  if (!parsed.success) {
    return Response.json(
      { ok: false, error: "Please enter a valid email address." },
      { status: 400 },
    );
  }
  const { email } = parsed.data;

  const d = await db();
  const existing = (
    await d.select().from(subscribers).where(eq(subscribers.email, email)).limit(1)
  )[0];

  let token: string;
  let isNew = false;
  if (!existing) {
    token = randomBytes(24).toString("base64url");
    await d.insert(subscribers).values({ email, token, active: true });
    isNew = true;
  } else if (!existing.active) {
    token = randomBytes(24).toString("base64url");
    await d
      .update(subscribers)
      .set({ active: true, token, unsubscribedAt: null })
      .where(eq(subscribers.id, existing.id));
    isNew = true;
  } else {
    token = existing.token;
  }

  // Welcome email is best-effort; subscription stands regardless.
  if (isNew && emailEnabled()) {
    await sendEmails([
      {
        to: email,
        subject: "You're subscribed to Researcher Radar",
        html: renderWelcomeHtml(unsubscribeUrl(token)),
      },
    ]).catch(() => {});
  }

  return Response.json({
    ok: true,
    message: isNew
      ? "Subscribed. You'll get an email when a tracked researcher publishes."
      : "You're already subscribed — nothing to do.",
  });
}
