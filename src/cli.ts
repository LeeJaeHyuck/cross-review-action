import { execFileSync } from "node:child_process";
import { parseArgs } from "node:util";
import { formatSummary } from "./format.js";
import { exitCodeFor, runReview } from "./review.js";
import type { FailOn } from "./types.js";

const HELP = `cross-review - adversarial AI review of a local git diff

Usage: cross-review [--base <ref> | --staged] [options]

  --base <ref>       review <ref>...HEAD (e.g. main). Default: uncommitted changes vs HEAD
  --staged           review staged changes only
  --reviewer <spec>  default github:openai/gpt-4.1       (provider:model)
  --skeptic <spec>   default github:meta/llama-3.3-70b-instruct
  --fail-on <level>  none | critical | high | medium (default none)
  --exclude <glob>   skip matching files (repeatable)
  --json             print the raw result as JSON

Credentials come from env: GITHUB_TOKEN (or GH_TOKEN), OPENAI_API_KEY,
ANTHROPIC_API_KEY, GEMINI_API_KEY, OPENROUTER_API_KEY.`;

async function main(): Promise<number> {
  const { values } = parseArgs({
    options: {
      base: { type: "string" },
      staged: { type: "boolean" },
      reviewer: { type: "string", default: "github:openai/gpt-4.1" },
      skeptic: { type: "string", default: "github:meta/llama-3.3-70b-instruct" },
      "fail-on": { type: "string", default: "none" },
      exclude: { type: "string", multiple: true, default: [] },
      json: { type: "boolean" },
      help: { type: "boolean", short: "h" },
    },
  });
  if (values.help) {
    console.log(HELP);
    return 0;
  }
  const failOn = values["fail-on"] as FailOn;
  if (!["none", "critical", "high", "medium"].includes(failOn)) throw new Error(`Invalid --fail-on "${failOn}"`);

  const gitArgs = values.base ? ["diff", `${values.base}...HEAD`] : values.staged ? ["diff", "--staged"] : ["diff", "HEAD"];
  const diff = execFileSync("git", gitArgs, { encoding: "utf8", maxBuffer: 64 * 1024 * 1024 });
  if (!diff.trim()) {
    console.log("No changes to review.");
    return 0;
  }
  const env = process.env;
  const result = await runReview(diff, {
    reviewer: values.reviewer!,
    skeptic: values.skeptic!,
    keys: {
      github: env.GITHUB_TOKEN || env.GH_TOKEN,
      openai: env.OPENAI_API_KEY,
      anthropic: env.ANTHROPIC_API_KEY,
      gemini: env.GEMINI_API_KEY,
      openrouter: env.OPENROUTER_API_KEY,
    },
    exclude: values.exclude as string[],
  });
  console.log(values.json ? JSON.stringify(result, null, 2) : formatSummary(result));
  return exitCodeFor(failOn, result.confirmed);
}

main().then(
  (code) => { process.exitCode = code; },
  (e) => {
    console.error(`cross-review: ${e?.message ?? e}`);
    process.exitCode = 2;
  },
);
