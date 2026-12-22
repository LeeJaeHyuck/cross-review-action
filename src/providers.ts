import { spawn, spawnSync } from "node:child_process";
import { tmpdir } from "node:os";
import type { ChatMessage, FetchLike } from "./types.js";

export type ApiProvider = "openrouter" | "groq" | "gemini" | "openai" | "anthropic" | "custom";
export type CliProvider = "claude-cli" | "codex-cli" | "gemini-cli";
export type ProviderName = ApiProvider | CliProvider;

export interface ModelSpec {
  provider: ProviderName;
  model: string;
}

/** Runs a local CLI with the prompt on stdin and resolves with its stdout. */
export type CliRunner = (cmd: string, args: string[], input: string) => Promise<string>;

export interface CallOptions {
  keys: Partial<Record<ApiProvider, string>>;
  /** OpenAI-compatible endpoint root for the `custom` provider, e.g. http://localhost:11434/v1 */
  baseUrl?: string;
  fetchImpl?: FetchLike;
  runCli?: CliRunner;
  retries?: number;
  retryDelayMs?: number;
}

export const API_PROVIDERS: ApiProvider[] = ["openrouter", "groq", "gemini", "openai", "anthropic", "custom"];
export const CLI_PROVIDERS: CliProvider[] = ["claude-cli", "codex-cli", "gemini-cli"];

export const KEY_ENV: Record<ApiProvider, string> = {
  openrouter: "OPENROUTER_API_KEY",
  groq: "GROQ_API_KEY",
  gemini: "GEMINI_API_KEY",
  openai: "OPENAI_API_KEY",
  anthropic: "ANTHROPIC_API_KEY",
  custom: "OPENAI_API_KEY",
};

const CLI_BIN: Record<CliProvider, string> = { "claude-cli": "claude", "codex-cli": "codex", "gemini-cli": "gemini" };
const isCli = (p: ProviderName): p is CliProvider => (CLI_PROVIDERS as string[]).includes(p);

/**
 * "openai:gpt-4.1" -> {openai, gpt-4.1}; "openai-compatible:llama3" -> custom;
 * "claude-cli" or "claude-cli:opus" -> local CLI with an optional model.
 */
export function parseModelSpec(spec: string): ModelSpec {
  const s = spec.trim();
  if (!s) throw new Error("Empty model spec");
  const i = s.indexOf(":");
  let head = i > 0 ? s.slice(0, i) : s;
  const model = i > 0 ? s.slice(i + 1).trim() : "";
  if (head === "openai-compatible") head = "custom";
  const provider = [...API_PROVIDERS, ...CLI_PROVIDERS].find((p) => p === head);
  if (!provider) throw new Error(`Unknown provider in "${spec}". Use provider:model, e.g. openrouter:openrouter/free or claude-cli.`);
  if (isCli(provider)) {
    if (model && !/^[\w.\-:/[\]]+$/.test(model)) throw new Error(`Invalid model name in "${spec}"`);
  } else if (!model) {
    throw new Error(`Model name missing in "${spec}"`);
  }
  return { provider, model };
}

export async function callModel(spec: ModelSpec, messages: ChatMessage[], opts: CallOptions): Promise<string> {
  if (isCli(spec.provider)) return callCli(spec.provider, spec.model, messages, opts.runCli ?? runCli);
  const key = opts.keys[spec.provider];
  if (!key && spec.provider !== "custom") {
    throw new Error(`Missing credential for provider "${spec.provider}" (set ${KEY_ENV[spec.provider]})`);
  }
  const f = opts.fetchImpl ?? fetch;
  const req = buildRequest(spec, messages, key, opts.baseUrl);
  const retries = opts.retries ?? 2;
  let lastError = "";
  for (let attempt = 0; attempt <= retries; attempt++) {
    const res = await f(req.url, { method: "POST", headers: req.headers, body: JSON.stringify(req.body) });
    if (res.ok) {
      const text = req.extract(await res.json());
      if (!text) throw new Error(`${spec.provider}: empty response from ${spec.model}`);
      return text;
    }
    const detail = (await res.text()).slice(0, 300);
    lastError = `${spec.provider} ${spec.model} -> HTTP ${res.status}: ${detail}`;
    const retryable = res.status === 429 || res.status >= 500;
    if (!retryable || attempt === retries) break;
    await new Promise((r) => setTimeout(r, (opts.retryDelayMs ?? 1500) * (attempt + 1)));
  }
  throw new Error(lastError);
}

interface Built {
  url: string;
  headers: Record<string, string>;
  body: unknown;
  extract: (json: any) => string;
}

function buildRequest(spec: ModelSpec, messages: ChatMessage[], key: string | undefined, baseUrl?: string): Built {
  const json = { "Content-Type": "application/json" };
  const openaiStyle = (url: string): Built => ({
    url,
    headers: key ? { ...json, Authorization: `Bearer ${key}` } : json,
    body: { model: spec.model, messages },
    extract: (j) => j?.choices?.[0]?.message?.content ?? "",
  });
  const system = messages.filter((m) => m.role === "system").map((m) => m.content).join("\n\n");
  switch (spec.provider) {
    case "openai":
      return openaiStyle("https://api.openai.com/v1/chat/completions");
    case "openrouter":
      return openaiStyle("https://openrouter.ai/api/v1/chat/completions");
    case "groq":
      return openaiStyle("https://api.groq.com/openai/v1/chat/completions");
    case "custom":
      if (!baseUrl) throw new Error('Provider "custom" needs OPENAI_BASE_URL (e.g. http://localhost:11434/v1 for Ollama)');
      return openaiStyle(`${baseUrl.replace(/\/+$/, "")}/chat/completions`);
    case "anthropic":
      return {
        url: "https://api.anthropic.com/v1/messages",
        headers: { ...json, "x-api-key": key!, "anthropic-version": "2023-06-01" },
        body: {
          model: spec.model,
          max_tokens: 4096,
          system,
          messages: messages.filter((m) => m.role === "user").map((m) => ({ role: "user", content: m.content })),
        },
        extract: (j) => (j?.content ?? []).filter((b: any) => b.type === "text").map((b: any) => b.text).join(""),
      };
    case "gemini":
      return {
        url: `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(spec.model)}:generateContent`,
        headers: { ...json, "x-goog-api-key": key! },
        body: {
          systemInstruction: { parts: [{ text: system }] },
          contents: messages.filter((m) => m.role === "user").map((m) => ({ role: "user", parts: [{ text: m.content }] })),
        },
        extract: (j) => (j?.candidates?.[0]?.content?.parts ?? []).map((p: any) => p.text ?? "").join(""),
      };
    default:
      throw new Error(`Unsupported provider "${spec.provider}"`);
  }
}

// ---- local AI CLIs (already logged in with a subscription; no API key) ----

/** Which of the supported AI CLIs are on PATH, in claude, codex, gemini order. */
export function installedClis(): CliProvider[] {
  const finder = process.platform === "win32" ? "where" : "which";
  return CLI_PROVIDERS.filter((p) => spawnSync(finder, [CLI_BIN[p]], { stdio: "ignore" }).status === 0);
}

async function callCli(provider: CliProvider, model: string, messages: ChatMessage[], run: CliRunner): Promise<string> {
  // The diff is untrusted, so each CLI is started with tools off or read-only; the prompt goes via stdin.
  const m = model ? ["--model", model] : [];
  const prompt = messages.map((x) => x.content).join("\n\n---\n\n");
  const args =
    provider === "claude-cli" ? ["-p", "--tools", "", "--no-session-persistence", ...m]
    : provider === "codex-cli" ? ["exec", "--skip-git-repo-check", "--ephemeral", "--sandbox", "read-only", "--color", "never", ...m, "-"]
    : ["-p", "Follow the instructions given on stdin and reply with the requested output only.", ...(model ? ["-m", model] : [])];
  let out: string;
  try {
    out = (await run(CLI_BIN[provider], args, prompt)).trim();
  } catch (e) {
    throw new Error(`${provider}: ${(e as Error).message} (is "${CLI_BIN[provider]}" installed and logged in?)`);
  }
  if (!out) throw new Error(`${provider}: empty response`);
  return out;
}

const CLI_TIMEOUT_MS = 5 * 60_000;

const runCli: CliRunner = (cmd, args, input) =>
  new Promise((resolve, reject) => {
    // npm-installed CLIs are .cmd shims on Windows and need a shell; args are fixed or validated, and joined into one command string.
    const win = process.platform === "win32";
    const stdio: ["pipe", "pipe", "pipe"] = ["pipe", "pipe", "pipe"];
    const opts = { cwd: tmpdir(), windowsHide: true, stdio };
    const child = win
      ? spawn([cmd, ...args.map((a) => (a === "" ? '""' : a))].join(" "), { ...opts, shell: true })
      : spawn(cmd, args, opts);
    let stdout = "";
    let stderr = "";
    const timer = setTimeout(() => {
      child.kill();
      reject(new Error(`timed out after ${CLI_TIMEOUT_MS / 1000}s`));
    }, CLI_TIMEOUT_MS);
    child.stdout.on("data", (d) => (stdout += d));
    child.stderr.on("data", (d) => (stderr += d));
    child.on("error", (e) => { clearTimeout(timer); reject(e); });
    child.on("close", (code) => {
      clearTimeout(timer);
      if (code === 0) resolve(stdout);
      else reject(new Error(`exit code ${code}: ${(stderr || stdout).trim().slice(0, 300)}`));
    });
    child.stdin.on("error", () => {});
    child.stdin.end(input);
  });
