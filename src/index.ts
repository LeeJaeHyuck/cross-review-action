import { appendFileSync, readFileSync } from "node:fs";
import { formatSummary } from "./format.js";
import { fetchPrDiff, postInline, upsertSummary, type PrRef } from "./github.js";
import { runReview, exitCodeFor } from "./review.js";
import type { FailOn } from "./types.js";

const input = (name: string, fallback = ""): string => (process.env[`INPUT_${name.toUpperCase()}`] ?? "").trim() || fallback;
const warn = (msg: string) => console.log(`::warning::${msg.replace(/\r?\n/g, " ")}`);

async function main(): Promise<number> {
  const token = input("github-token") || process.env.GITHUB_TOKEN || "";
  const repo = process.env.GITHUB_REPOSITORY ?? "";
  const event = process.env.GITHUB_EVENT_PATH ? JSON.parse(readFileSync(process.env.GITHUB_EVENT_PATH, "utf8")) : {};
  const number: number | undefined = event.pull_request?.number ?? event.number;
  if (!token || !repo || !number) {
    console.log("::error::CrossReview must run on a pull_request event with a github-token.");
    return 1;
  }
  const failOn = input("fail-on", "none") as FailOn;
  if (!["none", "critical", "high", "medium"].includes(failOn)) {
    console.log(`::error::Invalid fail-on "${failOn}" (use none, critical, high or medium).`);
    return 1;
  }
  const pr: PrRef = { repo, number, token };

  const result = await runReview(await fetchPrDiff(pr), {
    reviewer: input("reviewer", "github:openai/gpt-4.1"),
    skeptic: input("skeptic", "github:meta/llama-3.3-70b-instruct"),
    keys: {
      github: token,
      openai: input("openai-api-key"),
      anthropic: input("anthropic-api-key"),
      gemini: input("gemini-api-key"),
      openrouter: input("openrouter-api-key"),
    },
    exclude: input("exclude").split(/\r?\n/).map((s) => s.trim()).filter(Boolean),
    maxDiffChars: Number(input("max-diff-chars", "20000")),
    maxFindings: Number(input("max-findings", "10")),
  });

  // Fork PRs get a read-only token: posting may fail, but the gate must still work.
  try {
    await upsertSummary(pr, formatSummary(result));
    if (input("inline-comments", "true") === "true") await postInline(pr, result.confirmed);
  } catch (e) {
    warn(`Could not post comments: ${(e as Error).message}`);
  }

  if (process.env.GITHUB_OUTPUT) {
    appendFileSync(process.env.GITHUB_OUTPUT, `confirmed-count=${result.confirmed.length}\nrejected-count=${result.rejected.length}\n`);
  }
  const code = exitCodeFor(failOn, result.confirmed);
  if (code) console.log(`::error::CrossReview found ${result.confirmed.length} confirmed issue(s) at or above "${failOn}".`);
  return code;
}

main().then(
  (code) => { process.exitCode = code; },
  (e) => {
    console.log(`::error::${String(e?.message ?? e).replace(/\r?\n/g, " ")}`);
    process.exitCode = 1;
  },
);
