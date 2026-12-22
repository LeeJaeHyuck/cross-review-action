# CrossReview

[![CI](https://github.com/LeeJaeHyuck/cross-review-action/actions/workflows/ci.yml/badge.svg)](https://github.com/LeeJaeHyuck/cross-review-action/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)
![Node 20+](https://img.shields.io/badge/node-20%2B-339933)
![Runtime deps: 0](https://img.shields.io/badge/runtime%20deps-0-brightgreen)

**AI code review you can trust, because a second model tries to prove the first one wrong.**

Most AI reviewers drown PRs in false positives and style nits. CrossReview runs two stages:

1. **Reviewer** model reads the PR diff and reports real bugs, security flaws and logic errors.
2. A **different Skeptic** model tries to refute each finding. False positives and style remarks get rejected.

Only issues **both models agree on** are posted. No paid API key needed: the default setup uses two different free [GitHub Models](https://docs.github.com/en/github-models) with the built-in `GITHUB_TOKEN`.

## Quick start (30 seconds)

Add `.github/workflows/cross-review.yml`:

```yaml
name: CrossReview
on: pull_request

permissions:
  contents: read
  pull-requests: write
  models: read          # lets GITHUB_TOKEN call GitHub Models

jobs:
  review:
    runs-on: ubuntu-latest
    steps:
      - uses: LeeJaeHyuck/cross-review-action@v1
        with:
          fail-on: high   # optional merge gate: none | critical | high | medium
```

Open a pull request. You get one summary comment (updated on every push, never duplicated) plus inline comments on the exact lines.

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
> Reviewer: `github:openai/gpt-4.1` · Skeptic: `github:meta/llama-3.3-70b-instruct`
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
| `github-token` | `${{ github.token }}` | Reads the PR, posts comments, calls GitHub Models |
| `reviewer` | `github:openai/gpt-4.1` | Reviewer model, `provider:model` |
| `skeptic` | `github:meta/llama-3.3-70b-instruct` | Skeptic model. Use a different one |
| `fail-on` | `none` | Fail the check at this severity or above: `none`, `critical`, `high`, `medium` |
| `inline-comments` | `true` | Post inline comments in addition to the summary |
| `exclude` | | Newline-separated globs to skip, e.g. `docs/**` |
| `max-diff-chars` | `20000` | Diff budget sent to the models |
| `max-findings` | `10` | Max findings passed to the Skeptic |
| `openai-api-key`, `anthropic-api-key`, `gemini-api-key`, `openrouter-api-key` | | Only for the matching provider |

Outputs: `confirmed-count`, `rejected-count`.

## Supported providers

| Provider | Spec prefix | Credential | Endpoint |
|---|---|---|---|
| GitHub Models (default, free) | `github:` or bare id | `GITHUB_TOKEN` | `models.github.ai/inference/chat/completions` |
| OpenAI | `openai:` | `OPENAI_API_KEY` | `api.openai.com/v1/chat/completions` |
| Anthropic | `anthropic:` | `ANTHROPIC_API_KEY` | `api.anthropic.com/v1/messages` |
| Google Gemini | `gemini:` | `GEMINI_API_KEY` | `generativelanguage.googleapis.com` |
| OpenRouter | `openrouter:` | `OPENROUTER_API_KEY` | `openrouter.ai/api/v1/chat/completions` |

Mix freely: the strongest setups pair models from different vendors.

```yaml
      - uses: LeeJaeHyuck/cross-review-action@v1
        with:
          reviewer: anthropic:claude-sonnet-4-5
          skeptic: openai:gpt-4.1
          anthropic-api-key: ${{ secrets.ANTHROPIC_API_KEY }}
          openai-api-key: ${{ secrets.OPENAI_API_KEY }}
```

## Local CLI

Review your uncommitted work before you push:

```bash
export GITHUB_TOKEN=$(gh auth token)      # or any provider key
npx --yes github:LeeJaeHyuck/cross-review-action --base main --fail-on high
```

| Flag | Meaning |
|---|---|
| `--base <ref>` | review `<ref>...HEAD`; default is uncommitted changes vs `HEAD` |
| `--staged` | review staged changes only |
| `--reviewer`, `--skeptic` | `provider:model` |
| `--fail-on <level>` | exit code 1 at or above this severity |
| `--exclude <glob>` | skip files (repeatable) |
| `--json` | machine-readable output |

Exit codes: `0` pass, `1` gate failed, `2` error.

## FAQ

**Is it really free?** The defaults use GitHub Models with the built-in token, subject to GitHub's [rate limits](https://docs.github.com/en/github-models/prototyping-with-ai-models#rate-limits). Check the current limits for your plan.

**Why is my diff truncated?** Free models have small context windows, so the default budget is 20,000 characters. Lockfiles, binaries and generated files are skipped first. Raise `max-diff-chars` if your models accept more.

**Does it work on PRs from forks?** On `pull_request`, forks get a read-only token, so comments cannot be posted and GitHub Models may be unavailable. Do not use `pull_request_target` with untrusted checkouts.

**Where does my code go?** Only the (filtered) diff is sent, only to the providers you configure.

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
