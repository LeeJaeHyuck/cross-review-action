import { describe, expect, it } from "vitest";
import { exitCodeFor, extractJson, parseFindings, parseVerdicts, reachConsensus, runReview } from "../src/review.js";
import type { Finding } from "../src/types.js";
import { chatFetch, SAMPLE_DIFF } from "./helpers.js";

const f = (id: number, severity: Finding["severity"]): Finding => ({ id, file: "src/a.ts", line: 2, severity, title: `t${id}`, description: "d" });

describe("JSON parsing fallbacks", () => {
  it("extracts JSON from fences and surrounding prose", () => {
    expect(extractJson('Sure!\n```json\n{"a":1}\n```\nDone')).toEqual({ a: 1 });
    expect(extractJson("no json here")).toBeUndefined();
  });

  it("parseFindings normalizes, skips malformed entries, defaults severity", () => {
    const out = parseFindings(JSON.stringify({ findings: [
      { file: "b/src/a.ts", line: "2", severity: "HIGH", title: "x", description: "y" },
      { file: "src/a.ts", line: 3, severity: "bogus", title: "z" },
      { title: "no file" },
    ] }))!;
    expect(out.map((x) => [x.id, x.file, x.line, x.severity])).toEqual([[1, "src/a.ts", 2, "high"], [2, "src/a.ts", 3, "medium"]]);
    expect(parseFindings("garbage")).toBeUndefined();
  });

  it("parseVerdicts ignores invalid verdicts", () => {
    const out = parseVerdicts('{"verdicts":[{"id":1,"verdict":"CONFIRM"},{"id":"x","verdict":"reject"},{"id":2,"verdict":"maybe"}]}')!;
    expect(out).toHaveLength(1);
    expect(out[0]).toMatchObject({ id: 1, verdict: "confirm" });
  });
});

describe("reachConsensus", () => {
  it("keeps confirmed, separates rejected and unverified, sorts by severity", () => {
    const r = reachConsensus(
      [f(1, "low"), f(2, "critical"), f(3, "high"), f(4, "medium")],
      [
        { id: 1, verdict: "confirm", reason: "" },
        { id: 2, verdict: "confirm", reason: "" },
        { id: 3, verdict: "reject", reason: "handled upstream" },
      ],
    );
    expect(r.confirmed.map((x) => x.id)).toEqual([2, 1]);
    expect(r.rejected).toEqual([{ finding: f(3, "high"), reason: "handled upstream" }]);
    expect(r.unverified.map((x) => x.id)).toEqual([4]);
  });

  it("skeptic may lower severity but never raise it", () => {
    const r = reachConsensus([f(1, "high"), f(2, "low")], [
      { id: 1, verdict: "confirm", reason: "", severity: "medium" },
      { id: 2, verdict: "confirm", reason: "", severity: "critical" },
    ]);
    expect(r.confirmed.find((x) => x.id === 1)!.severity).toBe("medium");
    expect(r.confirmed.find((x) => x.id === 2)!.severity).toBe("low");
  });

  it("no verdicts at all -> everything unverified, nothing confirmed", () => {
    const r = reachConsensus([f(1, "critical")], undefined);
    expect(r.confirmed).toEqual([]);
    expect(r.unverified).toHaveLength(1);
  });
});

describe("exitCodeFor (fail-on gate)", () => {
  const found = [f(1, "high"), f(2, "low")];
  it.each([
    ["none", 0],
    ["critical", 0],
    ["high", 1],
    ["medium", 1],
  ] as const)("fail-on=%s with a high finding -> %i", (level, code) => {
    expect(exitCodeFor(level, found)).toBe(code);
  });
  it("passes when nothing is confirmed", () => {
    expect(exitCodeFor("medium", [])).toBe(0);
    expect(exitCodeFor("medium", [f(1, "low")])).toBe(0);
  });
});

describe("runReview pipeline", () => {
  const reviewerReply = JSON.stringify({ findings: [
    { file: "src/a.ts", line: 2, severity: "high", title: "Division by zero", description: "a / 0" },
    { file: "src/a.ts", line: 3, severity: "critical", title: "eval of input", description: "RCE" },
    { file: "src/a.ts", line: 99, severity: "high", title: "hallucinated line", description: "n/a" },
    { file: "nope.ts", line: 1, severity: "high", title: "unknown file", description: "n/a" },
  ] });
  const keys = { openrouter: "t", groq: "t" };

  it("runs reviewer then skeptic and returns only consensus findings", async () => {
    const { impl, calls } = chatFetch(reviewerReply, JSON.stringify({ verdicts: [
      { id: 1, verdict: "reject", reason: "input is validated" },
      { id: 2, verdict: "confirm", reason: "real" },
    ] }));
    const r = await runReview(SAMPLE_DIFF, { reviewer: "openrouter:openrouter/free", skeptic: "groq:llama", keys, fetchImpl: impl });
    expect(calls).toHaveLength(2);
    expect(JSON.parse(calls[0]!.init.body as string).model).toBe("openrouter/free");
    expect(JSON.parse(calls[1]!.init.body as string).model).toBe("llama");
    // lockfile + binary never reach the models
    expect(calls[0]!.init.body as string).not.toContain("package-lock");
    // findings are renumbered by severity: id 1 = eval (critical), id 2 = division (high)
    expect(r.confirmed.map((x) => x.title)).toEqual(["Division by zero"]);
    expect(r.rejected.map((x) => x.finding.title)).toEqual(["eval of input"]);
    expect(r.warnings.join()).toMatch(/Dropped 2 finding/);
    expect(r.skippedFiles.map((s) => s.path)).toEqual(["package-lock.json", "logo.png"]);
  });

  it("falls back safely when the skeptic output is garbage", async () => {
    const { impl } = chatFetch(reviewerReply, "I cannot comply");
    const r = await runReview(SAMPLE_DIFF, { reviewer: "openrouter:a", skeptic: "groq:b", keys, fetchImpl: impl });
    expect(r.confirmed).toEqual([]);
    expect(r.unverified).toHaveLength(2);
    expect(r.warnings.join()).toMatch(/Skeptic returned unparseable/);
  });

  it("falls back safely when the reviewer output is garbage, skipping the skeptic", async () => {
    const { impl, calls } = chatFetch("not json");
    const r = await runReview(SAMPLE_DIFF, { reviewer: "openrouter:a", skeptic: "groq:b", keys, fetchImpl: impl });
    expect(r.confirmed).toEqual([]);
    expect(calls).toHaveLength(1);
    expect(r.warnings.join()).toMatch(/Reviewer returned unparseable/);
  });

  it("makes no model calls when every file is filtered out", async () => {
    const lockOnly = SAMPLE_DIFF.split("diff --git a/package-lock.json")[1]!.split("diff --git a/logo.png")[0]!;
    const { impl, calls } = chatFetch();
    const r = await runReview("diff --git a/package-lock.json" + lockOnly, { reviewer: "openrouter:a", skeptic: "groq:b", keys, fetchImpl: impl });
    expect(calls).toHaveLength(0);
    expect(r.confirmed).toEqual([]);
  });
});

describe("extractJson", () => {
  it("ignores <think> blocks that contain braces", () => {
    expect(extractJson('<think>maybe {"a": }</think>{"findings":[]}')).toEqual({ findings: [] });
  });
});
