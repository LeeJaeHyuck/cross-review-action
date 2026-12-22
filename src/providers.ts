import type { ChatMessage, FetchLike } from "./types.js";

export type ProviderName = "github" | "openai" | "anthropic" | "gemini" | "openrouter";

export interface ModelSpec {
  provider: ProviderName;
  model: string;
}

export interface CallOptions {
  keys: Partial<Record<ProviderName, string>>;
  fetchImpl?: FetchLike;
  retries?: number;
  retryDelayMs?: number;
}

const PROVIDERS: ProviderName[] = ["github", "openai", "anthropic", "gemini", "openrouter"];

export const KEY_ENV: Record<ProviderName, string> = {
  github: "GITHUB_TOKEN",
  openai: "OPENAI_API_KEY",
  anthropic: "ANTHROPIC_API_KEY",
  gemini: "GEMINI_API_KEY",
  openrouter: "OPENROUTER_API_KEY",
};

/** "openai:gpt-4.1" -> {openai, gpt-4.1}. A bare "openai/gpt-4.1" is a GitHub Models id. */
export function parseModelSpec(spec: string): ModelSpec {
  const i = spec.indexOf(":");
  const head = i > 0 ? spec.slice(0, i) : "";
  if (head && (PROVIDERS as string[]).includes(head)) {
    const model = spec.slice(i + 1).trim();
    if (!model) throw new Error(`Model name missing in "${spec}"`);
    return { provider: head as ProviderName, model };
  }
  if (!spec.trim()) throw new Error("Empty model spec");
  return { provider: "github", model: spec.trim() };
}

export async function callModel(spec: ModelSpec, messages: ChatMessage[], opts: CallOptions): Promise<string> {
  const key = opts.keys[spec.provider];
  if (!key) throw new Error(`Missing credential for provider "${spec.provider}" (set ${KEY_ENV[spec.provider]})`);
  const f = opts.fetchImpl ?? fetch;
  const req = buildRequest(spec, messages, key);
  const retries = opts.retries ?? 2;
  let lastError = "";
  for (let attempt = 0; attempt <= retries; attempt++) {
    const res = await f(req.url, { method: "POST", headers: req.headers, body: JSON.stringify(req.body) });
    if (res.ok) {
      const text = req.extract(await res.json());
      if (!text) throw new Error(`${spec.provider}: empty response from ${spec.model}`);
      return text;
    }
    const detail = (await res.text()).slice(0, 300);
    lastError = `${spec.provider} ${spec.model} -> HTTP ${res.status}: ${detail}`;
    const retryable = res.status === 429 || res.status >= 500;
    if (!retryable || attempt === retries) break;
    await new Promise((r) => setTimeout(r, (opts.retryDelayMs ?? 1500) * (attempt + 1)));
  }
  throw new Error(lastError);
}

interface Built {
  url: string;
  headers: Record<string, string>;
  body: unknown;
  extract: (json: any) => string;
}

function buildRequest(spec: ModelSpec, messages: ChatMessage[], key: string): Built {
  const json = { "Content-Type": "application/json" };
  const openaiStyle = (url: string, extra: Record<string, string> = {}): Built => ({
    url,
    headers: { ...json, Authorization: `Bearer ${key}`, ...extra },
    body: { model: spec.model, messages },
    extract: (j) => j?.choices?.[0]?.message?.content ?? "",
  });
  switch (spec.provider) {
    case "github":
      return openaiStyle("https://models.github.ai/inference/chat/completions", {
        Accept: "application/vnd.github+json",
        "X-GitHub-Api-Version": "2022-11-28",
      });
    case "openai":
      return openaiStyle("https://api.openai.com/v1/chat/completions");
    case "openrouter":
      return openaiStyle("https://openrouter.ai/api/v1/chat/completions");
    case "anthropic": {
      const system = messages.filter((m) => m.role === "system").map((m) => m.content).join("\n\n");
      return {
        url: "https://api.anthropic.com/v1/messages",
        headers: { ...json, "x-api-key": key, "anthropic-version": "2023-06-01" },
        body: {
          model: spec.model,
          max_tokens: 4096,
          system,
          messages: messages.filter((m) => m.role === "user").map((m) => ({ role: "user", content: m.content })),
        },
        extract: (j) => (j?.content ?? []).filter((b: any) => b.type === "text").map((b: any) => b.text).join(""),
      };
    }
    case "gemini": {
      const system = messages.filter((m) => m.role === "system").map((m) => m.content).join("\n\n");
      return {
        url: `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(spec.model)}:generateContent`,
        headers: { ...json, "x-goog-api-key": key },
        body: {
          systemInstruction: { parts: [{ text: system }] },
          contents: messages.filter((m) => m.role === "user").map((m) => ({ role: "user", parts: [{ text: m.content }] })),
        },
        extract: (j) => (j?.candidates?.[0]?.content?.parts ?? []).map((p: any) => p.text ?? "").join(""),
      };
    }
  }
}
