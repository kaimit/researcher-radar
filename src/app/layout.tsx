import type { Metadata } from "next";
import Link from "next/link";
import { connection } from "next/server";
import { Radar, Rss } from "lucide-react";
import "./globals.css";

export const metadata: Metadata = {
  title: "Researcher Radar — blogs of OpenAI & Anthropic researchers",
  description:
    "A curated directory of personal blogs from OpenAI and Anthropic researchers, current and former. Checked daily; subscribers get an email when someone publishes.",
};

export default async function RootLayout({
  children,
}: Readonly<{ children: React.ReactNode }>) {
  // The framework needs a per-request CSP nonce, so HTML cannot be prerendered.
  await connection();
  return (
    <html lang="en">
      <body className="min-h-screen">
        <header className="sticky top-0 z-40 border-b border-line bg-bg/85 backdrop-blur">
          <div className="mx-auto flex h-14 max-w-6xl items-center justify-between px-4 sm:px-6">
            <Link href="/" className="flex items-center gap-2.5">
              <Radar className="h-5 w-5 text-accent" strokeWidth={2.2} />
              <span className="text-[15px] font-semibold tracking-tight">
                Researcher Radar
              </span>
            </Link>
            <nav className="flex items-center gap-5 text-[13px] text-mute">
              <Link href="/#directory" className="transition hover:text-ink">
                Directory
              </Link>
              <Link href="/#latest" className="transition hover:text-ink">
                Latest
              </Link>
              <Link href="/digests" className="transition hover:text-ink">
                Digests
              </Link>
              <a
                href="/api/feed.xml"
                title="Aggregated RSS feed"
                className="transition hover:text-accent"
              >
                <Rss className="h-4 w-4" />
              </a>
            </nav>
          </div>
        </header>
        {children}
        <footer className="border-t border-line">
          <div className="mx-auto flex max-w-6xl flex-col gap-2 px-4 py-8 text-[13px] text-faint sm:px-6">
            <p>
              Researcher Radar watches the personal blogs of OpenAI &amp;
              Anthropic researchers — current and former — and checks them once
              a day. Subscribers get one email when something new appears.
            </p>
            <p>
              Affiliations are curated by hand and may lag reality. Follow by
              email above, or by{" "}
              <a href="/api/feed.xml" className="text-mute hover:text-ink">
                RSS
              </a>
              .
            </p>
          </div>
        </footer>
      </body>
    </html>
  );
}
