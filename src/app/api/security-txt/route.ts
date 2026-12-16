import { securityTxt } from "@/lib/site-security";

export const dynamic = "force-dynamic";

export function GET() {
  // Public reporting contact approved for this site; expiry is reviewed before renewal.
  const text = securityTxt(
    process.env.SECURITY_CONTACT_EMAIL ?? "xiangk07@gmail.com",
    process.env.SECURITY_TXT_EXPIRES ?? "2027-12-01T00:00:00Z",
  );
  return new Response(text ?? "Security contact not configured.\n", {
    status: text ? 200 : 404,
    headers: {
      "Content-Type": "text/plain; charset=utf-8",
      "Cache-Control": "no-store",
    },
  });
}
