import Anthropic from "@anthropic-ai/sdk";
import { fetchText, stripHtml } from "./feeds";

// Only honor ANTHROPIC_MODEL if it's actually a Claude model id. Developer
// machines may export gateway-specific values meant for other tooling; those
// 404 against the real API.
const MODEL = process.env.ANTHROPIC_MODEL?.startsWith("claude-")
  ? process.env.ANTHROPIC_MODEL
  : "claude-haiku-4-5-20251001";

export function aiEnabled(): boolean {
  return Boolean(process.env.ANTHROPIC_API_KEY);
}

function client(): Anthropic {
  // Pin the official endpoint: shell profiles on dev machines may export
  // ANTHROPIC_BASE_URL for an internal gateway that our key doesn't work with.
  return new Anthropic({ baseURL: "https://api.anthropic.com" });
}

/**
 * 1–2 sentence summary of a blog post for the digest email. Fetches the post
 * itself for context; returns null on any failure (the digest falls back to
 * the feed excerpt).
 */
export async function summarizePost(input: {
  researcherName: string;
  affiliation: string;
  title: string;
  url: string;
  excerpt: string;
}): Promise<string | null> {
  if (!aiEnabled()) return null;
  try {
    let content = input.excerpt;
    try {
      const page = await fetchText(input.url, 15_000);
      if (page.status >= 200 && page.status < 300) {
        const text = stripHtml(page.text, 7_000);
        if (text.length > content.length) content = text;
      }
    } catch {
      // fall back to the excerpt
    }
    if (!content) return null;

    const res = await client().messages.create({
      model: MODEL,
      max_tokens: 200,
      system:
        "You write one-to-two sentence summaries of blog posts for a daily digest read by people who follow frontier-AI researchers. Plain prose, max 45 words, no preamble, no 'this post' or 'the author' — start with the substance itself.",
      messages: [
        {
          role: "user",
          content: `Post by ${input.researcherName} (${input.affiliation}), titled "${input.title}".\n\nContent (may be truncated):\n${content}`,
        },
      ],
    });
    const text = res.content
      .filter((b) => b.type === "text")
      .map((b) => b.text)
      .join(" ")
      .trim();
    return text || null;
  } catch {
    return null;
  }
}
