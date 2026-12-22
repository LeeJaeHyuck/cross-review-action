# CrossReview

[![CI](https://github.com/LeeJaeHyuck/cross-review-action/actions/workflows/ci.yml/badge.svg)](https://github.com/LeeJaeHyuck/cross-review-action/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)
![Node 20+](https://img.shields.io/badge/node-20%2B-339933)
![Runtime deps: 0](https://img.shields.io/badge/runtime%20deps-0-brightgreen)

**AI code review you can trust, because a second model tries to prove the first one wrong.**

Most AI reviewers drown PRs in false positives and style nits. CrossReview runs two stages:

1. **Reviewer** model reads the PR diff and reports real bugs, security flaws and logic errors.
2. A **different Skeptic** model tries to refute each finding. False positives and style remarks get rejected.

Only issues **both models agree on** are posted. You can start for **$0**: a free OpenRouter, Groq or Gemini key in CI, or the AI CLIs you are already logged in to on your own machine.

## Quick start: GitHub Action

Pick **one** setup, add the key(s) as repository secrets (Settings → Secrets and variables → Actions), and create `.github/workflows/cross-review.yml`.

### Free: one OpenRouter key (no credit card)

Sign up at [openrouter.ai/keys](https://openrouter.ai/keys), then:

```yaml
name: CrossReview
on: pull_request

permissions:
  contents: read
  pull-requests: write

jobs:
  review:
    runs-on: ubuntu-latest
    steps:
      - uses: LeeJaeHyuck/cross-review-action@v1
        with:
          openrouter-api-key: ${{ secrets.OPENROUTER_API_KEY }}
          fail-on: high   # optional merge gate: none | critical | high | medium
```

With a single key the Reviewer is `openrouter/free` and the Skeptic a different `:free` model. Free model ids change over time; pin your own with `reviewer: openrouter:<id>:free`.

### Free: Groq + Gemini (two vendors, stronger cross-check)

```yaml
      - uses: LeeJaeHyuck/cross-review-action@v1
        with:
          groq-api-key: ${{ secrets.GROQ_API_KEY }}       # console.groq.com/keys
          gemini-api-key: ${{ secrets.GEMINI_API_KEY }}   # aistudio.google.com/apikey
```

### Pro: Anthropic + OpenAI

```yaml
      - uses: LeeJaeHyuck/cross-review-action@v1
        with:
          anthropic-api-key: ${{ secrets.ANTHROPIC_API_KEY }}
          openai-api-key: ${{ secrets.OPENAI_API_KEY }}
```

You get one summary comment (updated on every push, never duplicated) plus inline comments on the exact lines.

**Auto-selection.** If `reviewer`/`skeptic` are empty, models are chosen from the keys you provide (inputs or same-named env vars): the first two providers in the order Anthropic, OpenAI, Gemini, Groq, OpenRouter become Reviewer and Skeptic. One key gives two different models of that provider. No key at all fails with a setup guide.

## Quick start: local CLI, no API key

Already logged in to Claude Code, Codex or Gemini CLI with a subscription? Review your diff with them for $0 extra:

```bash
# two different CLIs = real cross-review
npx --yes github:LeeJaeHyuck/cross-review-action --base main --reviewer claude-cli --skeptic codex-cli
npx --yes github:LeeJaeHyuck/cross-review-action --base main --reviewer claude-cli --skeptic gemini-cli

# or let it detect what is installed
npx --yes github:LeeJaeHyuck/cross-review-action --base main
```

- `claude-cli` runs `claude -p`, `codex-cli` runs `codex exec`, `gemini-cli` runs `gemini -p`. Optionally add a model: `claude-cli:opus`.
- Auto-detect applies when no API key is set: two different CLIs are paired automatically; with only one, it is used for both stages and a warning tells you to install a second for a real cross-review.
- The diff is untrusted input, so the CLIs run with tools disabled (Claude) or a read-only sandbox (Codex), in a temp directory, with the prompt on stdin. Calls time out after 5 minutes.
- The CLIs use your subscription quota. `gemini-cli` support follows the documented `gemini -p` interface.

## How it works

```
PR diff ──► filter (lockfiles, binaries, generated, huge files)
        ──► Reviewer model ──► findings (file, line, severity)
        ──► Skeptic model  ──► confirm / reject each finding
        ──► consensus ──► summary comment + inline comments + fail-on gate
```

- The Skeptic can **lower** a severity but never raise it.
- Findings pointing at lines that are not in the diff are dropped before the Skeptic sees them.
- If the Skeptic's reply is unusable, findings are shown as **unverified** and never gate your merge.
- Diffs and model output are treated as untrusted (prompt-injection hints in the prompt, `@mentions` defused).

## Example output

> ## 🔍 CrossReview
> Reviewer: `anthropic:claude-sonnet-5-5` · Skeptic: `openai:gpt-4.1`
>
> **1 issue(s) confirmed by both models**
>
> | Severity | Location | Issue |
> |---|---|---|
> | 🟠 high | `src/pay.ts:42` | Refund amount is not validated, allowing negative values |
>
> 🛡️ 2 finding(s) rejected by the skeptic
> - `src/util.ts:10` Variable could be renamed — _style only_
> - `src/db.ts:88` Possible SQL injection — _value is a numeric literal produced by parseInt_

## Inputs

| Input | Default | Description |
|---|---|---|
| `github-token` | `${{ github.token }}` | Reads the PR and posts comments |
| `reviewer` | auto | Reviewer model, `provider:model` |
| `skeptic` | auto | Skeptic model. Use a different one |
| `fail-on` | `none` | Fail the check at this severity or above: `none`, `critical`, `high`, `medium` |
| `inline-comments` | `true` | Post inline comments in addition to the summary |
| `exclude` | | Newline-separated globs to skip, e.g. `docs/**` |
| `max-diff-chars` | `20000` | Diff budget sent to the models |
| `max-findings` | `10` | Max findings passed to the Skeptic |
| `openrouter-api-key`, `groq-api-key`, `gemini-api-key`, `openai-api-key`, `anthropic-api-key` | | Only for the matching provider. Env vars `OPENROUTER_API_KEY` etc. work too |
| `openai-base-url` | | Endpoint root for `custom:` models |

Outputs: `confirmed-count`, `rejected-count`.

## Supported providers

| Provider | Spec prefix | Credential | Notes |
|---|---|---|---|
| OpenRouter | `openrouter:` | `OPENROUTER_API_KEY` | free signup, `openrouter/free` and `:free` models |
| Groq | `groq:` | `GROQ_API_KEY` | free tier |
| Google Gemini | `gemini:` | `GEMINI_API_KEY` | Google AI Studio free tier |
| OpenAI | `openai:` | `OPENAI_API_KEY` | |
| Anthropic | `anthropic:` | `ANTHROPIC_API_KEY` | |
| OpenAI-compatible | `custom:` (or `openai-compatible:`) | `OPENAI_BASE_URL` + `OPENAI_API_KEY` (key optional) | Ollama, vLLM, Microsoft Foundry, any compatible server |
| Claude Code CLI | `claude-cli` | logged-in `claude` | local only |
| Codex CLI | `codex-cli` | logged-in `codex` | local only |
| Gemini CLI | `gemini-cli` | logged-in `gemini` | local only |

Mix freely: the strongest setups pair models from different vendors. Example with a self-hosted model:

```yaml
      - uses: LeeJaeHyuck/cross-review-action@v1
        with:
          reviewer: custom:qwen2.5-coder:32b
          skeptic: openrouter:openrouter/free
          openai-base-url: https://my-llm.example.com/v1
          openai-api-key: ${{ secrets.LLM_KEY }}
          openrouter-api-key: ${{ secrets.OPENROUTER_API_KEY }}
```

## CLI reference

| Flag | Meaning |
|---|---|
| `--base <ref>` | review `<ref>...HEAD`; default is uncommitted changes vs `HEAD` |
| `--staged` | review staged changes only |
| `--reviewer`, `--skeptic` | `provider:model`, or `claude-cli` / `codex-cli` / `gemini-cli`. Omit to auto-pick |
| `--fail-on <level>` | exit code 1 at or above this severity |
| `--exclude <glob>` | skip files (repeatable) |
| `--json` | machine-readable output |

API keys are read from the environment (`OPENROUTER_API_KEY`, `GROQ_API_KEY`, `GEMINI_API_KEY`, `OPENAI_API_KEY`, `ANTHROPIC_API_KEY`, `OPENAI_BASE_URL`). Exit codes: `0` pass, `1` gate failed, `2` error.

## FAQ

**Is it really free?** The tool is. Model usage is not always: OpenRouter `:free` models, Groq and Gemini offer free tiers with rate limits that change, and the local CLIs use your existing subscription. Check each provider's current limits.

**Why is my diff truncated?** Free models can have small context windows, so the default budget is 20,000 characters. Lockfiles, binaries and generated files are skipped first. Raise `max-diff-chars` if your models accept more.

**Does it work on PRs from forks?** On `pull_request`, forks get a read-only token, so comments cannot be posted and repository secrets are not passed to the workflow, so no model key is available. Do not use `pull_request_target` with untrusted checkouts.

**Where does my code go?** Only the (filtered) diff is sent, only to the providers you configure (or the local CLI you select).

**Can it replace human review?** No. It is a second pair of eyes that is tuned to stay quiet unless two models agree.

**Why two models?** A single model confidently reports bugs that are not there. Asking a different model to disprove each claim removes most of those.

## Development

```bash
npm ci
npm run check    # typecheck, tests, bundle
```

See [CONTRIBUTING.md](CONTRIBUTING.md). Security issues: [SECURITY.md](SECURITY.md).

## License

[MIT](LICENSE)
