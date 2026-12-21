// Volcengine Ark (火山方舟) adapter.
//
// Exposes the small slice of the Anthropic SDK surface this app uses
// (`messages.create`, `messages.parse`, `zodOutputFormat`) on top of Ark's
// OpenAI-compatible Chat Completions API, so call sites stay unchanged.
//
// Env:
//   ARK_API_KEY     Ark API key (required)
//   ARK_MODEL       inference endpoint id (ep-xxxx) or model name (required)
//   ARK_MODEL_FAST  optional cheaper model for mechanical tasks
//   ARK_BASE_URL    default https://ark.cn-beijing.volces.com/api/v3
//   ARK_MAX_TOKENS  cap for max_tokens, default 16000 (lower it if the model rejects larger values)
import { z } from "zod";

const BASE = (process.env.ARK_BASE_URL || "https://ark.cn-beijing.volces.com/api/v3").replace(/\/+$/, "");

export function arkEnabled(): boolean {
  return Boolean(process.env.ARK_API_KEY && process.env.ARK_MODEL);
}

export function arkModel(fast = false): string {
  return (fast && process.env.ARK_MODEL_FAST) || process.env.ARK_MODEL || "";
}

export type TextBlock = { type: "text"; text: string };
export interface ArkMessage {
  content: TextBlock[];
  stop_reason: "end_turn" | "max_tokens";
  usage?: unknown;
}
export interface CreateParams {
  model?: string;
  max_tokens?: number;
  system?: string;
  messages: { role: "user" | "assistant"; content: string }[];
  temperature?: number;
  // Accepted for call-site compatibility; Ark has no equivalent, ignored.
  thinking?: unknown;
  output_config?: unknown;
}
export interface RequestOptions {
  timeout?: number;
}

export interface OutputFormat<T> {
  type: "json_schema";
  schema: z.ZodType<T>;
}
export function zodOutputFormat<T>(schema: z.ZodType<T>): OutputFormat<T> {
  return { type: "json_schema", schema };
}

const RETRY_STATUS = new Set([408, 409, 429, 500, 502, 503, 504]);
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

function stripThinking(s: string): string {
  return s.replace(/<think>[\s\S]*?<\/think>/g, "").trim();
}

async function create(params: CreateParams, opts: RequestOptions = {}): Promise<ArkMessage> {
  const apiKey = process.env.ARK_API_KEY;
  if (!apiKey) throw new Error("ARK_API_KEY is not set");
  // Ignore claude-* ids left over from the Anthropic-era call sites.
  const model = params.model && !params.model.startsWith("claude-") ? params.model : arkModel();
  if (!model) throw new Error("ARK_MODEL is not set");

  const cap = Number(process.env.ARK_MAX_TOKENS) || 16000;
  const body = {
    model,
    max_tokens: Math.min(params.max_tokens ?? 4096, cap),
    ...(params.temperature !== undefined ? { temperature: params.temperature } : {}),
    messages: [
      ...(params.system ? [{ role: "system", content: params.system }] : []),
      ...params.messages,
    ],
  };

  const deadline = Date.now() + (opts.timeout ?? 120_000);
  let lastErr: unknown;
  for (let attempt = 0; attempt < 4; attempt++) {
    const remaining = deadline - Date.now();
    if (remaining <= 1000) break;
    try {
      const res = await fetch(`${BASE}/chat/completions`, {
        method: "POST",
        headers: { Authorization: `Bearer ${apiKey}`, "Content-Type": "application/json" },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(remaining),
      });
      if (!res.ok) {
        const detail = (await res.text()).slice(0, 400);
        const err = new Error(`Ark API ${res.status}: ${detail}`);
        if (RETRY_STATUS.has(res.status) && attempt < 3) {
          lastErr = err;
          await sleep(500 * 2 ** attempt);
          continue;
        }
        throw err;
      }
      const json = (await res.json()) as {
        choices?: { message?: { content?: string | null }; finish_reason?: string }[];
        usage?: unknown;
      };
      const choice = json.choices?.[0];
      return {
        content: [{ type: "text", text: stripThinking(choice?.message?.content ?? "") }],
        stop_reason: choice?.finish_reason === "length" ? "max_tokens" : "end_turn",
        usage: json.usage,
      };
    } catch (e) {
      lastErr = e;
      const name = (e as Error)?.name;
      if (name === "TimeoutError" || name === "AbortError") break;
      if ((e as Error)?.message?.startsWith("Ark API")) throw e;
      if (attempt < 3) await sleep(500 * 2 ** attempt);
    }
  }
  throw lastErr instanceof Error ? lastErr : new Error("Ark request failed");
}

export function extractJson(text: string): unknown {
  const t = text.replace(/```(?:json)?/gi, "");
  const starts = ["{", "["].map((c) => t.indexOf(c)).filter((i) => i >= 0);
  if (!starts.length) throw new Error("no JSON in response");
  const start = Math.min(...starts);
  const open = t[start];
  const close = open === "[" ? "]" : "}";
  let depth = 0, inStr = false, esc = false;
  for (let i = start; i < t.length; i++) {
    const ch = t[i];
    if (esc) { esc = false; continue; }
    if (ch === "\\") { esc = true; continue; }
    if (ch === '"') { inStr = !inStr; continue; }
    if (inStr) continue;
    if (ch === open) depth++;
    else if (ch === close && --depth === 0) return JSON.parse(t.slice(start, i + 1));
  }
  throw new Error("unbalanced JSON in response");
}

async function parse<T>(
  params: CreateParams & { output_config: { effort?: string; format: OutputFormat<T> } },
  opts: RequestOptions = {},
): Promise<ArkMessage & { parsed_output: T }> {
  const schema = params.output_config.format.schema;
  const jsonSchema = JSON.stringify(z.toJSONSchema(schema));
  const system =
    `${params.system ?? ""}\n\nOUTPUT FORMAT: respond with ONLY one JSON value that validates against ` +
    `this JSON Schema. No markdown fences, no commentary before or after.\n${jsonSchema}`;
  const deadline = Date.now() + (opts.timeout ?? 120_000);

  let messages = params.messages;
  let lastErr = "";
  for (let attempt = 0; attempt < 2; attempt++) {
    const remaining = deadline - Date.now();
    if (remaining < 8000) break;
    const res = await create({ ...params, system, messages }, { timeout: remaining });
    const text = res.content[0]?.text ?? "";
    try {
      const parsed = schema.parse(extractJson(text));
      return { ...res, parsed_output: parsed };
    } catch (e) {
      lastErr = (e as Error).message.slice(0, 300);
      messages = [
        ...params.messages,
        { role: "assistant", content: text.slice(0, 4000) },
        { role: "user", content: `That output was invalid (${lastErr}). Return ONLY the corrected JSON.` },
      ];
    }
  }
  throw new Error(`Ark structured output failed: ${lastErr || "timed out"}`);
}

/** Drop-in for `new Anthropic(...)` at the call sites in this app. */
export default class Anthropic {
  messages = { create, parse };
}
