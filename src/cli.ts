import { execFileSync } from "node:child_process";
import { parseArgs } from "node:util";
import { formatSummary } from "./format.js";
import { installedClis } from "./providers.js";
import { keysFromEnv, resolveModels } from "./resolve.js";
import { exitCodeFor, runReview } from "./review.js";
import type { FailOn } from "./types.js";

const HELP = `cross-review - adversarial AI review of a local git diff

Usage: cross-review [--base <ref> | --staged] [options]

  --base <ref>       review <ref>...HEAD (e.g. main). Default: uncommitted changes vs HEAD
  --staged           review staged changes only
  --reviewer <spec>  provider:model, or claude-cli | codex-cli | gemini-cli (local, no API key)
  --skeptic <spec>   same format; use a different model than the reviewer
  --fail-on <level>  none | critical | high | medium (default none)
  --exclude <glob>   skip matching files (repeatable)
  --json             print the raw result as JSON

Without --reviewer/--skeptic they are chosen automatically: API keys from env
(OPENROUTER_API_KEY, GROQ_API_KEY, GEMINI_API_KEY, OPENAI_API_KEY, ANTHROPIC_API_KEY,
OPENAI_BASE_URL for custom:), else logged-in claude / codex / gemini CLIs.`;

async function main(): Promise<number> {
  const { values } = parseArgs({
    options: {
      base: { type: "string" },
      staged: { type: "boolean" },
      reviewer: { type: "string" },
      skeptic: { type: "string" },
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
  const { keys, baseUrl } = keysFromEnv(process.env);
  const hasKey = Object.keys(keys).length > 0;
  const models = resolveModels({ reviewer: values.reviewer, skeptic: values.skeptic, keys, clis: hasKey ? [] : installedClis() });
  for (const n of models.notes) console.error(`cross-review: ${n}`);
  const result = await runReview(diff, {
    reviewer: models.reviewer,
    skeptic: models.skeptic,
    keys,
    baseUrl,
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
