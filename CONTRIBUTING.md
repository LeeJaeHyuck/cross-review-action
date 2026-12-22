# Contributing

Thanks for helping! The project is intentionally small: no runtime dependencies, one file per concern in `src/`.

## Setup

```bash
git clone https://github.com/LeeJaeHyuck/cross-review-action.git
cd cross-review-action
npm ci
npm run check   # typecheck + tests + bundle
```

Requires Node 20+.

## Workflow

1. Open an issue first for anything larger than a small fix.
2. Add or update tests in `test/` (models are mocked; tests never touch the network).
3. Run `npm run check`.
4. **Commit the rebuilt `dist/`.** GitHub runs `dist/index.js` directly, and CI fails if the bundle is stale.
5. Open a pull request describing the behavior change.

## Layout

| File | Purpose |
|---|---|
| `src/diff.ts` | parse and filter diffs, line numbering |
| `src/providers.ts` | model adapters (OpenRouter, Groq, Gemini, OpenAI, Anthropic, custom OpenAI-compatible) and local AI CLIs |
| `src/resolve.ts` | auto-pick reviewer/skeptic from available API keys or installed CLIs |
| `src/review.ts` | prompts, JSON parsing, reviewer → skeptic consensus, fail-on gate |
| `src/format.ts` | PR comment markdown |
| `src/github.ts` | GitHub REST calls |
| `src/index.ts` / `src/cli.ts` | Action and CLI entry points |

## Adding a provider

Add a `case` in `buildRequest` (`src/providers.ts`), a key mapping in `src/index.ts` / `src/cli.ts`, an input in `action.yml`, and a test in `test/providers.test.ts`.
