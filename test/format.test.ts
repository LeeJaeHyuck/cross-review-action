import { describe, expect, it } from "vitest";
import { fingerprint, formatInline, formatSummary, MARKER } from "../src/format.js";
import type { Finding, ReviewResult } from "../src/types.js";

const finding: Finding = { id: 1, file: "src/a.ts", line: 2, severity: "high", title: "Bad | pipe @octocat", description: "ping @someone now", suggestion: "fix it" };
const base: ReviewResult = { confirmed: [], rejected: [], unverified: [], skippedFiles: [], warnings: [], reviewer: "github:openai/gpt-4.1", skeptic: "github:meta/llama" };

describe("formatSummary", () => {
  it("always carries the dedupe marker and reports a clean result", () => {
    const md = formatSummary(base);
    expect(md.startsWith(MARKER)).toBe(true);
    expect(md).toContain("No consensus issues found");
  });

  it("renders confirmed table, rejected, unverified, skipped and warnings", () => {
    const md = formatSummary({
      ...base,
      confirmed: [finding],
      rejected: [{ finding: { ...finding, title: "nit" }, reason: "style only" }],
      unverified: [{ ...finding, title: "maybe" }],
      skippedFiles: [{ path: "yarn.lock", reason: "lockfile" }],
      warnings: ["careful"],
    });
    expect(md).toContain("| 🟠 high | `src/a.ts:2` |");
    expect(md).toContain("Bad \\| pipe");
    expect(md).toContain("rejected by the skeptic");
    expect(md).toContain("style only");
    expect(md).toContain("unverified finding(s)");
    expect(md).toContain("`yarn.lock` (lockfile)");
    expect(md).toContain("> ⚠️ careful");
  });

  it("defuses @mentions so models cannot ping users", () => {
    const md = formatSummary({ ...base, confirmed: [finding] });
    expect(md).not.toMatch(/@(octocat|someone)/);
  });
});

describe("formatInline", () => {
  it("includes severity, suggestion and a stable fingerprint marker", () => {
    const body = formatInline(finding);
    expect(body).toContain("HIGH");
    expect(body).toContain("**Suggestion:**");
    expect(body).toContain(`<!-- cross-review-action:${fingerprint(finding)} -->`);
    expect(fingerprint(finding)).toBe(fingerprint({ ...finding, id: 7 }));
    expect(fingerprint(finding)).not.toBe(fingerprint({ ...finding, line: 3 }));
  });
});
