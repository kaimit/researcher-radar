import { randomBytes } from "node:crypto";
import { z } from "zod";
import { newId, updateTable } from "@/lib/store";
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

  const { token, isNew } = await updateTable(
    "subscribers",
    (rows) => {
      const existing = rows.find((s) => s.email === email);
      if (!existing) {
        const token = randomBytes(24).toString("base64url");
        rows.push({
          id: newId(),
          email,
          token,
          active: true,
          createdAt: new Date(),
          unsubscribedAt: null,
        });
        return { token, isNew: true };
      }
      if (!existing.active) {
        existing.token = randomBytes(24).toString("base64url");
        existing.active = true;
        existing.unsubscribedAt = null;
        return { token: existing.token, isNew: true };
      }
      return { token: existing.token, isNew: false };
    },
    // Already-active subscribers change nothing: skip the write.
    (r) => r.isNew,
  );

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
