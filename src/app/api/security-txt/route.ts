import { securityTxt } from "@/lib/site-security";

export const dynamic = "force-dynamic";

export function GET() {
  const text = securityTxt(process.env.SECURITY_CONTACT_EMAIL, process.env.SECURITY_TXT_EXPIRES);
  return new Response(text ?? "Security contact not configured.\n", {
    status: text ? 200 : 404,
    headers: {
      "Content-Type": "text/plain; charset=utf-8",
      "Cache-Control": "no-store",
    },
  });
}
