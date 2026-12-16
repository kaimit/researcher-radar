/** Browser policy for dynamically rendered HTML; Next reads the nonce from the request CSP. */
export function documentCsp(nonce: string, development = false): string {
  if (!/^[A-Za-z0-9+/]{22}==$/.test(nonce)) {
    throw new Error("Expected a base64-encoded 128-bit nonce");
  }
  return [
    "default-src 'self'",
    `script-src 'self' 'nonce-${nonce}' 'strict-dynamic'${development ? " 'unsafe-eval'" : ""}`,
    // React components use inline style attributes. This is restricted to styles.
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data:",
    "font-src 'self'",
    "connect-src 'self'",
    "object-src 'none'",
    "base-uri 'none'",
    "form-action 'self'",
    "frame-ancestors 'none'",
  ].join("; ");
}

export function newDocumentNonce(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  return btoa(String.fromCharCode(...bytes));
}

const canonical = "https://researcherdigest.com/.well-known/security.txt";

/** No placeholder or silently refreshed expiry: publish only a configured contact. */
export function securityTxt(
  email?: string,
  expiry?: string,
  now = Date.now(),
): string | null {
  if (!email || /\s/.test(email) || !/^[A-Za-z0-9._+-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)+$/.test(email)) return null;
  if (!expiry || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/.test(expiry)) return null;
  const date = new Date(expiry);
  if (!Number.isFinite(date.getTime()) || date.toISOString().replace(".000", "") !== expiry
    || date.getTime() <= now || date.getTime() - now > 366 * 86_400_000) return null;
  return [
    `Contact: mailto:${email}`,
    `Expires: ${expiry}`,
    `Canonical: ${canonical}`,
    "Preferred-Languages: en, zh",
    "",
  ].join("\n");
}
