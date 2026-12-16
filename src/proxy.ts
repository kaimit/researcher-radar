import { NextResponse, type NextRequest } from "next/server";
import { documentCsp, newDocumentNonce } from "./lib/site-security";

export function proxy(request: NextRequest) {
  const csp = documentCsp(newDocumentNonce(), process.env.NODE_ENV === "development");
  const headers = new Headers(request.headers);
  // Replace any caller-supplied policy rather than trusting its nonce.
  headers.set("Content-Security-Policy", csp);
  const response = NextResponse.next({ request: { headers } });
  response.headers.set("Content-Security-Policy", csp);
  // Do not reuse nonce-bearing HTML across requests.
  response.headers.set("Cache-Control", "private, no-store");
  return response;
}

export const config = {
  // Leave the RSS feed, cron and other API handlers out of document rendering,
  // as well as Next asset handlers and the security contact file.
  matcher: ["/((?!api/|api$|_next/static/|_next/image|favicon\\.ico|\\.well-known/|security\\.txt).*)"],
};
