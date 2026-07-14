"use client";

import { useState } from "react";
import { Mail } from "lucide-react";

export default function SubscribeForm({ compact = false }: { compact?: boolean }) {
  const [email, setEmail] = useState("");
  const [state, setState] = useState<"idle" | "busy" | "done" | "error">("idle");
  const [message, setMessage] = useState("");

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (state === "busy") return;
    setState("busy");
    try {
      const res = await fetch("/api/subscribe", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ email, website: "" }),
      });
      const data = (await res.json()) as { ok: boolean; message?: string; error?: string };
      if (data.ok) {
        setState("done");
        setMessage(data.message ?? "Subscribed.");
        setEmail("");
      } else {
        setState("error");
        setMessage(data.error ?? "Something went wrong — try again.");
      }
    } catch {
      setState("error");
      setMessage("Network error — try again.");
    }
  }

  return (
    <div className={compact ? "" : "w-full max-w-md"}>
      <form onSubmit={submit} className="flex gap-2">
        {/* Honeypot field: hidden from humans, tempting to bots. */}
        <input
          type="text"
          name="website"
          tabIndex={-1}
          autoComplete="off"
          className="absolute -left-[9999px] h-0 w-0 opacity-0"
          aria-hidden="true"
        />
        <input
          type="email"
          required
          value={email}
          onChange={(e) => setEmail(e.target.value)}
          placeholder="you@example.com"
          className="h-11 flex-1 rounded-lg border border-line bg-surface px-3.5 text-[14px] text-ink outline-none transition placeholder:text-faint focus:border-accent/60"
        />
        <button
          type="submit"
          disabled={state === "busy"}
          className="flex h-11 items-center gap-2 rounded-lg bg-accent px-4 text-[14px] font-semibold text-black transition hover:brightness-110 disabled:opacity-60"
        >
          <Mail className="h-4 w-4" />
          {state === "busy" ? "Subscribing…" : "Subscribe"}
        </button>
      </form>
      {message && (
        <p
          className={`mt-2 text-[13px] ${state === "error" ? "text-red-400" : "text-openai"}`}
        >
          {message}
        </p>
      )}
      {!compact && !message && (
        <p className="mt-2 text-[13px] text-faint">
          One email per day at most — only when someone actually publishes.
          Unsubscribe in one click.
        </p>
      )}
    </div>
  );
}
