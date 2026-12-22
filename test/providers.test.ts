import { describe, expect, it } from "vitest";
import { callModel, parseModelSpec, type CliRunner } from "../src/providers.js";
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
  it("parses provider prefixes, aliases and optional CLI models", () => {
    expect(parseModelSpec("anthropic:claude-sonnet-5-5")).toEqual({ provider: "anthropic", model: "claude-sonnet-5-5" });
    expect(parseModelSpec("openrouter:meta-llama/llama-3.3-70b-instruct:free")).toEqual({
      provider: "openrouter",
      model: "meta-llama/llama-3.3-70b-instruct:free",
    });
    expect(parseModelSpec("groq:openai/gpt-oss-120b")).toEqual({ provider: "groq", model: "openai/gpt-oss-120b" });
    expect(parseModelSpec("openai-compatible:llama3")).toEqual({ provider: "custom", model: "llama3" });
    expect(parseModelSpec("claude-cli")).toEqual({ provider: "claude-cli", model: "" });
    expect(parseModelSpec("codex-cli:gpt-5")).toEqual({ provider: "codex-cli", model: "gpt-5" });
  });

  it("rejects missing models, unknown providers and shell-unsafe CLI models", () => {
    expect(() => parseModelSpec("openai:")).toThrow(/Model name missing/);
    expect(() => parseModelSpec("openai/gpt-4.1")).toThrow(/Unknown provider/);
    expect(() => parseModelSpec("claude-cli:x & calc")).toThrow(/Invalid model/);
  });
});

describe("callModel adapters", () => {
  it("OpenAI, OpenRouter and Groq use their own chat-completions URLs", async () => {
    const a = capture({ choices: [{ message: { content: "o" } }] });
    await callModel({ provider: "openai", model: "m" }, msgs, { keys: { openai: "k" }, fetchImpl: a.impl });
    expect(a.calls[0]!.url).toBe("https://api.openai.com/v1/chat/completions");
    const b = capture({ choices: [{ message: { content: "r" } }] });
    await callModel({ provider: "openrouter", model: "m" }, msgs, { keys: { openrouter: "k" }, fetchImpl: b.impl });
    expect(b.calls[0]!.url).toBe("https://openrouter.ai/api/v1/chat/completions");
    const c = capture({ choices: [{ message: { content: "g" } }] });
    await callModel({ provider: "groq", model: "m" }, msgs, { keys: { groq: "k" }, fetchImpl: c.impl });
    expect(c.calls[0]!.url).toBe("https://api.groq.com/openai/v1/chat/completions");
    expect(c.calls[0]!.headers.Authorization).toBe("Bearer k");
  });

  it("custom: uses OPENAI_BASE_URL, key optional, and requires the base URL", async () => {
    const { impl, calls } = capture({ choices: [{ message: { content: "ok" } }] });
    await callModel({ provider: "custom", model: "llama3" }, msgs, { keys: {}, baseUrl: "http://localhost:11434/v1/", fetchImpl: impl });
    expect(calls[0]!.url).toBe("http://localhost:11434/v1/chat/completions");
    expect(calls[0]!.headers.Authorization).toBeUndefined();
    await expect(callModel({ provider: "custom", model: "m" }, msgs, { keys: { custom: "k" }, fetchImpl: impl })).rejects.toThrow(/OPENAI_BASE_URL/);
  });

  it("CLI providers: prompt goes via stdin with locked-down flags", async () => {
    const seen: { cmd: string; args: string[]; input: string }[] = [];
    const runCli: CliRunner = async (cmd, args, input) => (seen.push({ cmd, args, input }), "  reply \n");
    const o = { keys: {}, runCli };
    expect(await callModel({ provider: "claude-cli", model: "" }, msgs, o)).toBe("reply");
    await callModel({ provider: "codex-cli", model: "m1" }, msgs, o);
    await callModel({ provider: "gemini-cli", model: "m2" }, msgs, o);
    expect(seen[0]).toMatchObject({ cmd: "claude", args: ["-p", "--tools", "", "--no-session-persistence"] });
    expect(seen[0]!.input).toBe("sys\n\n---\n\nhi");
    expect(seen[1]!.cmd).toBe("codex");
    expect(seen[1]!.args).toEqual(expect.arrayContaining(["exec", "--sandbox", "read-only", "--model", "m1", "-"]));
    expect(seen[2]!.cmd).toBe("gemini");
    expect(seen[2]!.args).toEqual(expect.arrayContaining(["-p", "-m", "m2"]));
  });

  it("CLI providers: failures and empty output are reported with the provider name", async () => {
    const fail: CliRunner = async () => { throw new Error("spawn claude ENOENT"); };
    await expect(callModel({ provider: "claude-cli", model: "" }, msgs, { keys: {}, runCli: fail })).rejects.toThrow(/claude-cli: spawn claude ENOENT/);
    const empty: CliRunner = async () => " ";
    await expect(callModel({ provider: "codex-cli", model: "" }, msgs, { keys: {}, runCli: empty })).rejects.toThrow(/empty response/);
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
