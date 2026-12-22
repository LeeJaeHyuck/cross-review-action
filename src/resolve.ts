import { API_PROVIDERS, KEY_ENV, type ApiProvider, type CliProvider } from "./providers.js";

/** Default [reviewer, skeptic] models per provider. Free-tier model ids change; override with reviewer/skeptic. */
export const DEFAULT_MODELS: Record<Exclude<ApiProvider, "custom">, [string, string]> = {
  anthropic: ["claude-sonnet-5-5", "claude-haiku-5-5"],
  openai: ["gpt-4.1", "gpt-4.1-mini"],
  gemini: ["gemini-2.5-flash", "gemini-2.5-flash-lite"],
  groq: ["openai/gpt-oss-120b", "qwen/qwen3.8-27b"],
  openrouter: ["openrouter/free", "nvidia/nemotron-3-ultra-550b-a55b:free"],
};

// Reviewer strength order; the first two providers that have a key become reviewer and skeptic.
const AUTO_ORDER = ["anthropic", "openai", "gemini", "groq", "openrouter"] as const;

export const SETUP_HELP = `No API key or local AI CLI found. Set at least one:
  OPENROUTER_API_KEY  free, no credit card   https://openrouter.ai/keys
  GROQ_API_KEY        free tier              https://console.groq.com/keys
  GEMINI_API_KEY      free tier              https://aistudio.google.com/apikey
  OPENAI_API_KEY / ANTHROPIC_API_KEY         paid
  OPENAI_BASE_URL + OPENAI_API_KEY           any OpenAI-compatible server (Ollama, vLLM, Foundry); also pass reviewer/skeptic as custom:<model>
Locally, you can instead log in to the claude, codex or gemini CLI and use no key at all.
One key is enough (two different models of that provider are used); two providers give a stronger cross-check.`;

export function keysFromEnv(env: Record<string, string | undefined>) {
  const keys: Partial<Record<ApiProvider, string>> = {};
  for (const p of API_PROVIDERS) {
    const v = env[KEY_ENV[p]]?.trim();
    if (v) keys[p] = v;
  }
  return { keys, baseUrl: env.OPENAI_BASE_URL?.trim() || undefined };
}

const providerOf = (spec: string) => spec.split(":")[0]!;

export interface Resolved {
  reviewer: string;
  skeptic: string;
  /** Human-readable remarks about what was auto-selected. */
  notes: string[];
}

/** Fill in whichever of reviewer/skeptic is empty from the available keys, else from installed AI CLIs. */
export function resolveModels(input: {
  reviewer?: string;
  skeptic?: string;
  keys: Partial<Record<ApiProvider, string>>;
  clis?: CliProvider[];
}): Resolved {
  const notes: string[] = [];
  let reviewer = input.reviewer?.trim() || undefined;
  let skeptic = input.skeptic?.trim() || undefined;
  if (reviewer && skeptic) return { reviewer, skeptic, notes };

  const clis = input.clis ?? [];
  const avail = AUTO_ORDER.filter((p) => input.keys[p]);
  let pool: string[];
  if (avail.length >= 2) pool = [`${avail[0]}:${DEFAULT_MODELS[avail[0]!][0]}`, `${avail[1]}:${DEFAULT_MODELS[avail[1]!][0]}`];
  else if (avail.length === 1) pool = DEFAULT_MODELS[avail[0]!].map((m) => `${avail[0]}:${m}`);
  else if (clis.length >= 2) pool = [clis[0]!, clis[1]!];
  else if (clis.length === 1) {
    pool = [clis[0]!, clis[0]!];
    notes.push(`Only ${clis[0]} was found, so both stages use it. Install and log in to a second CLI (claude, codex or gemini) for a real cross-review.`);
  } else throw new Error(SETUP_HELP);

  const other = reviewer ?? skeptic;
  const pick = (taken?: string) =>
    !taken ? pool[0]! : pool.find((s) => providerOf(s) !== providerOf(taken)) ?? pool.find((s) => s !== taken) ?? pool[0]!;
  if (!reviewer) reviewer = other ? pick(other) : pool[0]!;
  if (!skeptic) skeptic = other ? pick(other) : pool[1]!;
  notes.push(`Auto-selected reviewer ${reviewer}, skeptic ${skeptic}.`);
  return { reviewer, skeptic, notes };
}
