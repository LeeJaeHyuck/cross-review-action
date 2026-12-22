import { describe, expect, it } from "vitest";
import { DEFAULT_MODELS, keysFromEnv, resolveModels } from "../src/resolve.js";

describe("keysFromEnv", () => {
  it("collects non-empty keys and the custom base URL", () => {
    const { keys, baseUrl } = keysFromEnv({ GROQ_API_KEY: " g ", GEMINI_API_KEY: "", OPENAI_API_KEY: "o", OPENAI_BASE_URL: "http://x/v1" });
    expect(keys).toEqual({ groq: "g", openai: "o", custom: "o" });
    expect(baseUrl).toBe("http://x/v1");
  });
});

describe("resolveModels", () => {
  it("keeps explicit models untouched", () => {
    expect(resolveModels({ reviewer: "a:x", skeptic: "b:y", keys: {} })).toEqual({ reviewer: "a:x", skeptic: "b:y", notes: [] });
  });

  it("one key: two different models of that provider", () => {
    const r = resolveModels({ keys: { openrouter: "k" } });
    expect(r.reviewer).toBe(`openrouter:${DEFAULT_MODELS.openrouter[0]}`);
    expect(r.skeptic).toBe(`openrouter:${DEFAULT_MODELS.openrouter[1]}`);
    expect(r.reviewer).not.toBe(r.skeptic);
  });

  it("two keys: cross-provider, strongest provider reviews", () => {
    const r = resolveModels({ keys: { groq: "g", gemini: "m", anthropic: "a" } });
    expect(r.reviewer).toMatch(/^anthropic:/);
    expect(r.skeptic).toMatch(/^gemini:/);
  });

  it("fills only the missing side, preferring another provider", () => {
    const r = resolveModels({ reviewer: "openai:gpt-4.1", keys: { openai: "o", groq: "g" } });
    expect(r.reviewer).toBe("openai:gpt-4.1");
    expect(r.skeptic).toMatch(/^groq:/);
    const s = resolveModels({ skeptic: "groq:x", keys: { openai: "o", groq: "g" } });
    expect(s.reviewer).toMatch(/^openai:/);
  });

  it("API keys beat local CLIs; without keys two CLIs cross-review", () => {
    expect(resolveModels({ keys: { groq: "g" }, clis: ["claude-cli", "codex-cli"] }).reviewer).toMatch(/^groq:/);
    const r = resolveModels({ keys: {}, clis: ["claude-cli", "codex-cli", "gemini-cli"] });
    expect([r.reviewer, r.skeptic]).toEqual(["claude-cli", "codex-cli"]);
  });

  it("a single CLI is used for both stages with a warning note", () => {
    const r = resolveModels({ keys: {}, clis: ["codex-cli"] });
    expect([r.reviewer, r.skeptic]).toEqual(["codex-cli", "codex-cli"]);
    expect(r.notes.join()).toMatch(/Only codex-cli was found/);
  });

  it("explains setup when nothing is available", () => {
    expect(() => resolveModels({ keys: {}, clis: [] })).toThrow(/OPENROUTER_API_KEY[\s\S]*GROQ_API_KEY[\s\S]*GEMINI_API_KEY/);
  });
});
