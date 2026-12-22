# Security Policy

## Reporting a vulnerability

Please **do not open a public issue** for security problems. Use GitHub's private
reporting instead: **Security → Report a vulnerability** on this repository.

You can expect an acknowledgement within a few days. Please include the affected
version, reproduction steps and impact.

## Scope and design notes

- Pull request diffs and model output are treated as untrusted. Prompts tell the
  models to ignore instructions found in the diff, and `@mentions` in model output
  are defused before posting.
- Your diff is sent to the model providers you configure. With the defaults that is
  GitHub Models only; other providers receive it only if you set their API key.
- Never put API keys in workflow files. Use repository secrets.
- On `pull_request` events from forks, GitHub gives a read-only token, so comments may not be posted.
  Do not switch to `pull_request_target` with a checkout of untrusted code to work around this.
