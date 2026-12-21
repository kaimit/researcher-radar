// Mail delivery, picked by env:
//   MAIL_RELAY_URL, MAIL_RELAY_SECRET
//     POST each message to the mail relay (../mail-relay, Volcengine ap-southeast-1), which
//     sends it through Gmail; Gmail's servers are unreliable to reach from cn-beijing.
//   SMTP_HOST, SMTP_PORT (default 465; 465 = implicit TLS), SMTP_USER, SMTP_PASS
//     send over SMTP directly.
// The relay wins when both are configured.
import nodemailer from "nodemailer";

interface Message {
  from: string;
  to: string;
  subject: string;
  html: string;
  headers?: Record<string, string>;
}

function relay(): { url: string; secret: string } | null {
  const url = process.env.MAIL_RELAY_URL;
  const secret = process.env.MAIL_RELAY_SECRET;
  return url && secret ? { url: url.replace(/\/+$/, "") + "/send", secret } : null;
}

export function mailEnabled(): boolean {
  return Boolean(relay() || (process.env.SMTP_HOST && process.env.SMTP_USER && process.env.SMTP_PASS));
}

let transporter: nodemailer.Transporter | null = null;

function transport(): nodemailer.Transporter {
  if (!transporter) {
    const port = Number(process.env.SMTP_PORT) || 465;
    transporter = nodemailer.createTransport({
      host: process.env.SMTP_HOST,
      port,
      secure: port === 465,
      auth: { user: process.env.SMTP_USER, pass: process.env.SMTP_PASS },
      pool: true,
      maxConnections: 3,
    });
  }
  return transporter;
}

// Retries cover the cross-border hop and Gmail hiccups (the relay answers 5xx when Gmail
// refused); a 4xx answer such as a bad address or the daily limit will not change.
async function viaRelay(r: { url: string; secret: string }, m: Message): Promise<void> {
  let last = "";
  for (let attempt = 0; attempt < 3; attempt++) {
    if (attempt) await new Promise((resolve) => setTimeout(resolve, 2000 * attempt));
    try {
      const res = await fetch(r.url, {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${r.secret}` },
        body: JSON.stringify(m),
        signal: AbortSignal.timeout(30_000),
      });
      if (res.ok) return;
      last = `mail relay ${res.status}: ${(await res.text()).slice(0, 300)}`;
      if (res.status < 500) break;
    } catch (err) {
      last = `mail relay unreachable: ${err instanceof Error ? err.message : String(err)}`;
    }
  }
  throw new Error(last);
}

export async function sendMail(m: Message): Promise<void> {
  const r = relay();
  if (r) return viaRelay(r, m);
  await transport().sendMail(m);
}
