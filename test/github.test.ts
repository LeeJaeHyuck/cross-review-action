import { describe, expect, it } from "vitest";
import { fingerprint, MARKER } from "../src/format.js";
import { postInline, upsertSummary } from "../src/github.js";
import type { Finding } from "../src/types.js";
import { jsonResponse } from "./helpers.js";

function mockGithub(routes: Record<string, unknown>) {
  const calls: { method: string; path: string; body?: any }[] = [];
  const impl = (async (url: string, init: RequestInit = {}) => {
    const path = url.replace("https://api.github.com/repos/o/r", "").replace(/\?.*$/, "");
    const method = init.method ?? "GET";
    calls.push({ method, path, body: init.body ? JSON.parse(init.body as string) : undefined });
    return jsonResponse(routes[`${method} ${path}`] ?? {});
  }) as unknown as typeof fetch;
  return { pr: { repo: "o/r", number: 5, token: "t", fetchImpl: impl }, calls };
}

describe("upsertSummary", () => {
  it("creates a comment when none exists", async () => {
    const { pr, calls } = mockGithub({ "GET /issues/5/comments": [{ id: 1, body: "unrelated" }] });
    await upsertSummary(pr, `${MARKER}\nhi`);
    expect(calls.at(-1)).toMatchObject({ method: "POST", path: "/issues/5/comments" });
  });

  it("updates the existing marked comment instead of duplicating", async () => {
    const { pr, calls } = mockGithub({ "GET /issues/5/comments": [{ id: 42, body: `${MARKER}\nold` }] });
    await upsertSummary(pr, `${MARKER}\nnew`);
    expect(calls.at(-1)).toMatchObject({ method: "PATCH", path: "/issues/comments/42" });
  });
});

describe("postInline", () => {
  const a: Finding = { id: 1, file: "a.ts", line: 2, severity: "high", title: "A", description: "d" };
  const b: Finding = { id: 2, file: "b.ts", line: 4, severity: "low", title: "B", description: "d" };

  it("posts one review with only findings not already commented", async () => {
    const { pr, calls } = mockGithub({
      "GET /pulls/5/comments": [{ body: `x <!-- cross-review-action:${fingerprint(a)} -->` }],
      "GET /pulls/5": { head: { sha: "abc" } },
    });
    expect(await postInline(pr, [a, b])).toBe(1);
    const review = calls.find((c) => c.path === "/pulls/5/reviews")!;
    expect(review.body.commit_id).toBe("abc");
    expect(review.body.comments).toHaveLength(1);
    expect(review.body.comments[0]).toMatchObject({ path: "b.ts", line: 4, side: "RIGHT" });
  });

  it("does nothing when everything was already posted", async () => {
    const { pr, calls } = mockGithub({ "GET /pulls/5/comments": [{ body: `<!-- cross-review-action:${fingerprint(a)} -->` }] });
    expect(await postInline(pr, [a])).toBe(0);
    expect(calls.some((c) => c.path.endsWith("/reviews"))).toBe(false);
  });
});
