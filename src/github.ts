import { fingerprint, formatInline, MARKER } from "./format.js";
import type { FetchLike, Finding } from "./types.js";

export interface PrRef {
  repo: string; // owner/name
  number: number;
  token: string;
  fetchImpl?: FetchLike;
}

async function gh(pr: PrRef, path: string, init: RequestInit & { accept?: string } = {}): Promise<Response> {
  const f = pr.fetchImpl ?? fetch;
  const res = await f(`https://api.github.com/repos/${pr.repo}${path}`, {
    ...init,
    headers: {
      Authorization: `Bearer ${pr.token}`,
      Accept: init.accept ?? "application/vnd.github+json",
      "X-GitHub-Api-Version": "2022-11-28",
      "Content-Type": "application/json",
    },
  });
  if (!res.ok) throw new Error(`GitHub ${init.method ?? "GET"} ${path} -> HTTP ${res.status}: ${(await res.text()).slice(0, 200)}`);
  return res;
}

export async function fetchPrDiff(pr: PrRef): Promise<string> {
  return (await gh(pr, `/pulls/${pr.number}`, { accept: "application/vnd.github.v3.diff" })).text();
}

async function listAll(pr: PrRef, path: string): Promise<any[]> {
  const items: any[] = [];
  for (let page = 1; page <= 10; page++) {
    const batch = (await (await gh(pr, `${path}?per_page=100&page=${page}`)).json()) as any[];
    items.push(...batch);
    if (batch.length < 100) break;
  }
  return items;
}

/** Create the summary comment, or update the one from a previous run. */
export async function upsertSummary(pr: PrRef, body: string): Promise<void> {
  const existing = (await listAll(pr, `/issues/${pr.number}/comments`)).find((c) => c.body?.includes(MARKER));
  if (existing) await gh(pr, `/issues/comments/${existing.id}`, { method: "PATCH", body: JSON.stringify({ body }) });
  else await gh(pr, `/issues/${pr.number}/comments`, { method: "POST", body: JSON.stringify({ body }) });
}

/** Post findings as one review of inline comments, skipping ones already posted on earlier runs. */
export async function postInline(pr: PrRef, findings: Finding[]): Promise<number> {
  const old = await listAll(pr, `/pulls/${pr.number}/comments`);
  const fresh = findings.filter((f) => !old.some((c) => c.body?.includes(`cross-review-action:${fingerprint(f)}`)));
  if (fresh.length === 0) return 0;
  const info = (await (await gh(pr, `/pulls/${pr.number}`)).json()) as any;
  await gh(pr, `/pulls/${pr.number}/reviews`, {
    method: "POST",
    body: JSON.stringify({
      commit_id: info.head.sha,
      event: "COMMENT",
      comments: fresh.map((f) => ({ path: f.file, line: f.line, side: "RIGHT", body: formatInline(f) })),
    }),
  });
  return fresh.length;
}
