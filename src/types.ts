export type Severity = "critical" | "high" | "medium" | "low";
export const SEVERITIES: Severity[] = ["critical", "high", "medium", "low"];
export type FailOn = "none" | "critical" | "high" | "medium";

export interface Finding {
  id: number;
  file: string;
  line: number;
  severity: Severity;
  title: string;
  description: string;
  suggestion?: string;
}

export interface Verdict {
  id: number;
  verdict: "confirm" | "reject";
  reason: string;
  severity?: Severity;
}

export interface ReviewResult {
  confirmed: Finding[];
  rejected: { finding: Finding; reason: string }[];
  /** Findings the skeptic gave no usable verdict for. Never gate, never inline. */
  unverified: Finding[];
  skippedFiles: { path: string; reason: string }[];
  warnings: string[];
  reviewer: string;
  skeptic: string;
}

export interface ChatMessage {
  role: "system" | "user";
  content: string;
}

export type FetchLike = typeof fetch;
