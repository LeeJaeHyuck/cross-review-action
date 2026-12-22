import { createHash } from "node:crypto";
import type { Finding, ReviewResult } from "./types.js";

export const MARKER = "<!-- cross-review-action:summary -->";
const ICON: Record<string, string> = { critical: "🔴", high: "🟠", medium: "🟡", low: "🔵" };

/** Stops model output from pinging real users via @mentions. */
const defuse = (s: string) => s.replace(/@(?=[A-Za-z0-9])/g, "@​");

export const fingerprint = (f: Finding) =>
  createHash("sha1").update(`${f.file}|${f.line}|${f.title.toLowerCase()}`).digest("hex").slice(0, 12);

export function formatInline(f: Finding): string {
  const parts = [`${ICON[f.severity]} **${f.severity.toUpperCase()}: ${defuse(f.title)}**`, "", defuse(f.description)];
  if (f.suggestion) parts.push("", `**Suggestion:** ${defuse(f.suggestion)}`);
  parts.push("", `<sub>Confirmed by both reviewer and skeptic · CrossReview</sub>`, `<!-- cross-review-action:${fingerprint(f)} -->`);
  return parts.join("\n");
}

export function formatSummary(r: ReviewResult): string {
  const out = [MARKER, "## 🔍 CrossReview", ""];
  out.push(`Reviewer: \`${r.reviewer}\` · Skeptic: \`${r.skeptic}\``, "");
  if (r.confirmed.length === 0) {
    out.push("✅ **No consensus issues found.**", "");
  } else {
    out.push(`**${r.confirmed.length} issue(s) confirmed by both models**`, "", "| Severity | Location | Issue |", "|---|---|---|");
    for (const f of r.confirmed) {
      out.push(`| ${ICON[f.severity]} ${f.severity} | \`${f.file}:${f.line}\` | ${defuse(f.title).replace(/\|/g, "\\|")} |`);
    }
    out.push("");
    for (const f of r.confirmed) {
      out.push(`<details><summary>${ICON[f.severity]} <code>${f.file}:${f.line}</code> — ${defuse(f.title)}</summary>`, "", defuse(f.description));
      if (f.suggestion) out.push("", `**Suggestion:** ${defuse(f.suggestion)}`);
      out.push("", "</details>", "");
    }
  }
  if (r.rejected.length) {
    out.push(`<details><summary>🛡️ ${r.rejected.length} finding(s) rejected by the skeptic</summary>`, "");
    for (const { finding, reason } of r.rejected) out.push(`- \`${finding.file}:${finding.line}\` ${defuse(finding.title)} — _${defuse(reason || "no reason given")}_`);
    out.push("", "</details>", "");
  }
  if (r.unverified.length) {
    out.push(`<details><summary>⚠️ ${r.unverified.length} unverified finding(s) (skeptic gave no verdict; not counted)</summary>`, "");
    for (const f of r.unverified) out.push(`- \`${f.file}:${f.line}\` ${defuse(f.title)}`);
    out.push("", "</details>", "");
  }
  if (r.skippedFiles.length) {
    out.push(`<details><summary>${r.skippedFiles.length} file(s) skipped</summary>`, "");
    for (const s of r.skippedFiles) out.push(`- \`${s.path}\` (${s.reason})`);
    out.push("", "</details>", "");
  }
  for (const w of r.warnings) out.push(`> ⚠️ ${w}`);
  return out.join("\n").trimEnd() + "\n";
}
