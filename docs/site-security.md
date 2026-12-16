# Site security verification

The PR adds framing and MIME-sniffing protections, a per-request CSP nonce,
a site-origin CORS rule (including static/404 responses that use the Vercel
project routing rules), and disables Next.js's X-Powered-By header. It does
not disable the Vercel platform's reserved Server header.

The site has a confirmed public reporting mailbox and an explicit default
expiry (2027-12-01 UTC). No deployment settings are required. If the mailbox
or expiry changes, update the route defaults in a PR, or override them with
SECURITY_CONTACT_EMAIL and SECURITY_TXT_EXPIRES. Review the contact and renew
the expiry before it lapses; use a UTC timestamp no more than one year ahead.
The well-known URL returns 404 for invalid values or expired metadata.

Verify against a deployment, not only the source configuration:
- Fetch / and /digests twice. Confirm 200, exactly one CSP, different script
  nonces on each HTML response, no inline-script CSP violations, and a working
  Directory filter. Check the subscription form via a mocked request, not by
  adding a subscriber on production.
- Fetch /api/feed.xml and confirm RSS MIME type. Do not invoke the cron URL.
- Check a known-missing application path and the scan's exact static pathname:
  confirm 404, DENY, nosniff and no wildcard Access-Control-Allow-Origin when
  requesting with a foreign Origin. CDN-generated errors may bypass project
  rules; report this separately if observed.
- Check /.well-known/security.txt for 200 UTF-8 text/plain and valid Contact,
  Expires, and Canonical; /security.txt should redirect to the well-known URL.
- Check X-Powered-By is absent. Vercel reserves Server; if policy requires
  eliminating it, assess a separate edge/hosting change, not a Next.js override.

Local policy/config regression: `node --test scripts/site-security.test.mjs`
(Node 24).
