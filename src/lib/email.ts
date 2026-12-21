// Email delivery. See ./mail.ts for how mail goes out (the Gmail relay or plain SMTP).
//
// Absent mail config -> digests are still recorded and shown on /digests,
// but no email goes out.
//   EMAIL_FROM — sender, e.g. "Researcher Radar <radar@yourdomain.com>". Through the
//                Gmail relay only the display name is used.

import { mailEnabled, sendMail } from "./mail";

export function emailEnabled(): boolean {
  return mailEnabled();
}

export function siteUrl(): string {
  if (process.env.SITE_URL) return process.env.SITE_URL.replace(/\/+$/, "");
  if (process.env.VERCEL_PROJECT_PRODUCTION_URL)
    return `https://${process.env.VERCEL_PROJECT_PRODUCTION_URL}`;
  return "http://localhost:3000";
}

function fromAddress(): string {
  return process.env.EMAIL_FROM ?? process.env.SMTP_USER ?? "";
}

interface OutgoingEmail {
  to: string;
  subject: string;
  html: string;
  headers?: Record<string, string>;
}

// Each email goes out once; a few at a time keeps a daily digest well inside the request
// timeout when every message crosses to the mail relay and back.
const PARALLEL_SENDS = 4;

/** Sends each email on its own. Returns how many were accepted and the first error. */
export async function sendEmails(
  emails: OutgoingEmail[],
): Promise<{ sent: number; error?: string }> {
  let sent = 0;
  let firstError: string | undefined;
  let next = 0;
  const from = fromAddress();
  const worker = async () => {
    while (next < emails.length) {
      const e = emails[next++];
      try {
        await sendMail({ from, to: e.to, subject: e.subject, html: e.html, headers: e.headers });
        sent++;
      } catch (err) {
        firstError ??= err instanceof Error ? err.message : String(err);
      }
    }
  };
  await Promise.all(Array.from({ length: Math.min(PARALLEL_SENDS, emails.length) }, worker));
  return { sent, error: firstError };
}

// ── Templates ────────────────────────────────────────────────────────────────

const S = {
  page: `margin:0;padding:32px 16px;background:#f4f3ef;font-family:-apple-system,'Segoe UI',Helvetica,Arial,sans-serif;color:#1d1d1b;`,
  card: `max-width:600px;margin:0 auto;background:#ffffff;border:1px solid #e5e3dc;border-radius:12px;padding:32px;`,
  brand: `font-size:12px;letter-spacing:0.18em;text-transform:uppercase;color:#8a877d;margin:0 0 4px;`,
  h1: `font-size:20px;font-weight:700;margin:0 0 24px;color:#1d1d1b;`,
  who: `font-size:15px;font-weight:700;margin:24px 0 2px;color:#1d1d1b;`,
  aff: `font-size:12px;color:#8a877d;margin:0 0 8px;`,
  postTitle: `font-size:16px;font-weight:600;color:#0f4c5c;text-decoration:none;`,
  meta: `font-size:12px;color:#8a877d;margin:2px 0 6px;`,
  body: `font-size:14px;line-height:1.55;color:#4b4a44;margin:0 0 16px;`,
  hr: `border:none;border-top:1px solid #ecebe4;margin:24px 0;`,
  footer: `font-size:12px;color:#8a877d;line-height:1.6;`,
  link: `color:#0f4c5c;`,
};

export interface DigestEmailPost {
  researcherName: string;
  affiliation: string;
  /** "blog" or "x" — tweets get a compact treatment. */
  kind?: string;
  xHandle?: string;
  title: string;
  url: string;
  publishedAt: Date | null;
  blurb: string;
}

export function digestSubject(posts: DigestEmailPost[]): string {
  const names = [...new Set(posts.map((p) => p.researcherName))];
  const shown = names.slice(0, 3).join(", ");
  const more = names.length > 3 ? ` +${names.length - 3}` : "";
  const n = posts.length;
  return `${n} new post${n === 1 ? "" : "s"}: ${shown}${more}`;
}

/**
 * Digest body with an `{{UNSUB_URL}}` placeholder so one render can be
 * personalized per subscriber.
 */
export function renderDigestHtml(posts: DigestEmailPost[]): string {
  const byResearcher = new Map<string, DigestEmailPost[]>();
  for (const p of posts) {
    const list = byResearcher.get(p.researcherName) ?? [];
    list.push(p);
    byResearcher.set(p.researcherName, list);
  }

  const sections = [...byResearcher.entries()]
    .map(([name, ps]) => {
      const items = ps
        .map((p) => {
          const date = p.publishedAt
            ? p.publishedAt.toISOString().slice(0, 10)
            : "";
          const xTag =
            p.kind === "x"
              ? `<span style="display:inline-block;border:1px solid #d5d3cb;border-radius:4px;padding:0 5px;font-size:10px;font-weight:700;color:#8a877d;margin-right:6px;vertical-align:1px;">X</span>`
              : "";
          return `
            <div style="margin:0 0 14px;">
              ${xTag}<a href="${escapeAttr(p.url)}" style="${S.postTitle}">${escapeHtml(p.title)}</a>
              <p style="${S.meta}">${date}</p>
              ${p.blurb ? `<p style="${S.body}">${escapeHtml(p.blurb)}</p>` : ""}
            </div>`;
        })
        .join("");
      const handle =
        ps[0].kind === "x" && ps[0].xHandle
          ? ` · <a href="https://x.com/${escapeAttr(ps[0].xHandle)}" style="${S.link}">@${escapeHtml(ps[0].xHandle)}</a>`
          : "";
      return `
        <p style="${S.who}">${escapeHtml(name)}</p>
        <p style="${S.aff}">${escapeHtml(ps[0].affiliation)}${handle}</p>
        ${items}`;
    })
    .join(`<hr style="${S.hr}">`);

  const today = new Date().toISOString().slice(0, 10);
  return `
  <div style="${S.page}">
    <div style="${S.card}">
      <p style="${S.brand}">Researcher Radar</p>
      <h1 style="${S.h1}">New writing from the frontier — ${today}</h1>
      ${sections}
      <hr style="${S.hr}">
      <p style="${S.footer}">
        You're receiving this because you subscribed to
        <a href="${siteUrl()}" style="${S.link}">Researcher Radar</a>,
        a daily digest of new blog posts from OpenAI &amp; Anthropic researchers,
        past and present.<br>
        <a href="{{UNSUB_URL}}" style="${S.link}">Unsubscribe</a>
      </p>
    </div>
  </div>`;
}

export function renderWelcomeHtml(unsubUrl: string): string {
  return `
  <div style="${S.page}">
    <div style="${S.card}">
      <p style="${S.brand}">Researcher Radar</p>
      <h1 style="${S.h1}">You're on the radar.</h1>
      <p style="${S.body}">
        We watch the personal blogs of researchers from OpenAI and Anthropic —
        current staff and alumni — and check them once a day. When someone
        publishes, you get one email with the new posts and a short summary of
        each. No posts, no email.
      </p>
      <p style="${S.body}">
        Browse the full list of tracked researchers any time at
        <a href="${siteUrl()}" style="${S.link}">${siteUrl().replace(/^https?:\/\//, "")}</a>.
      </p>
      <hr style="${S.hr}">
      <p style="${S.footer}">
        Not you, or changed your mind?
        <a href="${escapeAttr(unsubUrl)}" style="${S.link}">Unsubscribe</a> — one click, no questions.
      </p>
    </div>
  </div>`;
}

export function unsubscribeUrl(token: string): string {
  return `${siteUrl()}/unsubscribe?token=${encodeURIComponent(token)}`;
}

function escapeHtml(s: string): string {
  return s
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}

function escapeAttr(s: string): string {
  return escapeHtml(s);
}
