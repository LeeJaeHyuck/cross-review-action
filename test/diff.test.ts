import { describe, expect, it } from "vitest";
import { filterFiles, globToRegExp, numberPatch, parseDiff } from "../src/diff.js";
import { SAMPLE_DIFF } from "./helpers.js";

const opts = { exclude: [], maxFileChars: 10000, maxTotalChars: 10000 };

describe("parseDiff", () => {
  it("splits files, detects binary, and tracks commentable new-side lines", () => {
    const files = parseDiff(SAMPLE_DIFF);
    expect(files.map((f) => f.path)).toEqual(["src/a.ts", "package-lock.json", "logo.png"]);
    expect(files[2]!.binary).toBe(true);
    // context line 1, added lines 2 and 3, context line 4; removed line has no new number
    expect([...files[0]!.commentableLines]).toEqual([1, 2, 3, 4]);
  });
});

describe("filterFiles", () => {
  it("drops lockfiles and binaries but keeps source", () => {
    const { kept, skipped } = filterFiles(parseDiff(SAMPLE_DIFF), opts);
    expect(kept.map((f) => f.path)).toEqual(["src/a.ts"]);
    expect(skipped).toEqual([
      { path: "package-lock.json", reason: "lockfile" },
      { path: "logo.png", reason: "binary" },
    ]);
  });

  it("applies exclude globs, per-file size and total budget", () => {
    const big = (name: string, n: number) => `diff --git a/${name} b/${name}\n--- a/${name}\n+++ b/${name}\n@@ -0,0 +1 @@\n+${"x".repeat(n)}\n`;
    const files = parseDiff(big("docs/a.md", 10) + big("src/huge.ts", 500) + big("src/one.ts", 60) + big("src/two.ts", 60));
    const { kept, skipped } = filterFiles(files, { exclude: ["docs/**"], maxFileChars: 300, maxTotalChars: 200 });
    expect(kept.map((f) => f.path)).toEqual(["src/one.ts"]);
    expect(skipped.map((s) => s.reason.split(" ")[0])).toEqual(["excluded", "too", "diff"]);
  });
});

describe("globToRegExp", () => {
  it("supports *, ** and ?", () => {
    expect(globToRegExp("*.md").test("README.md")).toBe(true);
    expect(globToRegExp("*.md").test("docs/README.md")).toBe(false);
    expect(globToRegExp("docs/**").test("docs/a/b.md")).toBe(true);
    expect(globToRegExp("**/*.snap").test("x/y/z.snap")).toBe(true);
    expect(globToRegExp("a?.ts").test("ab.ts")).toBe(true);
  });
});

describe("numberPatch", () => {
  it("prefixes new-file line numbers and leaves removed lines unnumbered", () => {
    const out = numberPatch(parseDiff(SAMPLE_DIFF)[0]!.patch);
    expect(out).toContain("   2 +const b = a / 0;");
    expect(out).toContain("     -const b = 2;");
  });
});
