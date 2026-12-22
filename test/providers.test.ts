import { describe, expect, it } from "vitest";
import { callModel, parseModelSpec } from "../src/providers.js";
import { jsonResponse } from "./helpers.js";

const msgs = [
  { role: "system" as const, content: "sys" },
  { role: "user" as const, content: "hi" },
];

function capture(reply: unknown) {
  const calls: { url: string; headers: Record<string, string>; body: any }[] = [];
  const impl = (async (url: string, init: RequestInit) => {
    calls.push({ url, headers: init.headers as Record<string, string>, body: JSON.parse(init.body as string) });
    return jsonResponse(reply);
  }) as unknown as typeof fetch;
  return { impl, calls };
}

describe("parseModelSpec", () => {
  it("parses provider prefixes and defaults bare ids to GitHub Models", () => {
    expect(parseModelSpec("anthropic:claude-sonnet-4-5")).toEqual({ provider: "anthropic", model: "claude-sonnet-4-5" });
    expect(parseModelSpec("openrouter:meta-llama/llama-3.3-70b-instruct:free")).toEqual({
      provider: "openrouter",
      model: "meta-llama/llama-3.3-70b-instruct:free",
    });
    expect(parseModelSpec("openai/gpt-4.1")).toEqual({ provider: "github", model: "openai/gpt-4.1" });
    expect(() => parseModelSpec("openai:")).toThrow();
  });
});

describe("callModel adapters", () => {
  it("GitHub Models: models.github.ai endpoint with bearer token", async () => {
    const { impl, calls } = capture({ choices: [{ message: { content: "ok" } }] });
    const out = await callModel({ provider: "github", model: "openai/gpt-4.1" }, msgs, { keys: { github: "tok" }, fetchImpl: impl });
    expect(out).toBe("ok");
    expect(calls[0]!.url).toBe("https://models.github.ai/inference/chat/completions");
    expect(calls[0]!.headers.Authorization).toBe("Bearer tok");
    expect(calls[0]!.body.messages).toEqual(msgs);
  });

  it("OpenAI and OpenRouter use their own chat-completions URLs", async () => {
    const a = capture({ choices: [{ message: { content: "o" } }] });
    await callModel({ provider: "openai", model: "m" }, msgs, { keys: { openai: "k" }, fetchImpl: a.impl });
    expect(a.calls[0]!.url).toBe("https://api.openai.com/v1/chat/completions");
    const b = capture({ choices: [{ message: { content: "r" } }] });
    await callModel({ provider: "openrouter", model: "m" }, msgs, { keys: { openrouter: "k" }, fetchImpl: b.impl });
    expect(b.calls[0]!.url).toBe("https://openrouter.ai/api/v1/chat/completions");
  });

  it("Anthropic: system is top-level and text blocks are joined", async () => {
    const { impl, calls } = capture({ content: [{ type: "text", text: "a" }, { type: "text", text: "b" }] });
    const out = await callModel({ provider: "anthropic", model: "claude" }, msgs, { keys: { anthropic: "k" }, fetchImpl: impl });
    expect(out).toBe("ab");
    expect(calls[0]!.headers["x-api-key"]).toBe("k");
    expect(calls[0]!.body.system).toBe("sys");
    expect(calls[0]!.body.messages).toEqual([{ role: "user", content: "hi" }]);
  });

  it("Gemini: key in header (not URL), systemInstruction, parts joined", async () => {
    const { impl, calls } = capture({ candidates: [{ content: { parts: [{ text: "g1" }, { text: "g2" }] } }] });
    const out = await callModel({ provider: "gemini", model: "gemini-2.5-flash" }, msgs, { keys: { gemini: "k" }, fetchImpl: impl });
    expect(out).toBe("g1g2");
    expect(calls[0]!.url).toBe("https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent");
    expect(calls[0]!.headers["x-goog-api-key"]).toBe("k");
    expect(calls[0]!.body.systemInstruction.parts[0].text).toBe("sys");
  });

  it("fails clearly without a credential", async () => {
    await expect(callModel({ provider: "openai", model: "m" }, msgs, { keys: {} })).rejects.toThrow(/OPENAI_API_KEY/);
  });

  it("retries 429 then succeeds, but does not retry 4xx", async () => {
    let n = 0;
    const flaky = (async () => (++n === 1 ? new Response("slow down", { status: 429 }) : jsonResponse({ choices: [{ message: { content: "ok" } }] }))) as unknown as typeof fetch;
    expect(await callModel({ provider: "openai", model: "m" }, msgs, { keys: { openai: "k" }, fetchImpl: flaky, retryDelayMs: 0 })).toBe("ok");
    expect(n).toBe(2);

    let m = 0;
    const bad = (async () => (m++, new Response("nope", { status: 401 }))) as unknown as typeof fetch;
    await expect(callModel({ provider: "openai", model: "m" }, msgs, { keys: { openai: "k" }, fetchImpl: bad, retryDelayMs: 0 })).rejects.toThrow(/401/);
    expect(m).toBe(1);
  });
});
