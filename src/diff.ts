export interface DiffFile {
  path: string;
  patch: string;
  binary: boolean;
  /** New-file line numbers that can carry an inline comment (added or context lines). */
  commentableLines: Set<number>;
}

export interface FilterOptions {
  exclude: string[];
  maxFileChars: number;
  maxTotalChars: number;
}

const LOCKFILES = new Set([
  "package-lock.json", "yarn.lock", "pnpm-lock.yaml", "npm-shrinkwrap.json", "bun.lockb", "bun.lock",
  "Cargo.lock", "poetry.lock", "Pipfile.lock", "uv.lock", "go.sum", "Gemfile.lock", "composer.lock",
  "Podfile.lock", "pubspec.lock", "packages.lock.json", "gradle.lockfile", "flake.lock",
]);
const NOISE_PATTERNS = [/\.min\.(js|css)$/, /\.map$/, /\.(png|jpe?g|gif|webp|ico|pdf|zip|woff2?|ttf|eot|mp4)$/i, /(^|\/)(node_modules|vendor)\//];

export function parseDiff(raw: string): DiffFile[] {
  const files: DiffFile[] = [];
  for (const chunk of raw.split(/^diff --git /m).slice(1)) {
    const header = chunk.split("\n", 1)[0] ?? "";
    const m = / b\/(.+)$/.exec(header);
    if (!m?.[1]) continue;
    const patch = "diff --git " + chunk;
    files.push({
      path: m[1],
      patch,
      binary: /^(Binary files|GIT binary patch)/m.test(chunk),
      commentableLines: commentableLines(chunk),
    });
  }
  return files;
}

function commentableLines(chunk: string): Set<number> {
  const lines = new Set<number>();
  let next = 0;
  let inHunk = false;
  for (const line of chunk.split("\n")) {
    const h = /^@@ -\d+(?:,\d+)? \+(\d+)(?:,\d+)? @@/.exec(line);
    if (h) {
      next = Number(h[1]);
      inHunk = true;
    } else if (!inHunk || line.startsWith("\\")) {
      continue;
    } else if (line.startsWith("-")) {
      continue;
    } else if (line.startsWith("+") || line.startsWith(" ")) {
      lines.add(next++);
    }
  }
  return lines;
}

export function globToRegExp(glob: string): RegExp {
  let re = "";
  for (let i = 0; i < glob.length; i++) {
    const c = glob[i]!;
    if (c === "*" && glob[i + 1] === "*") {
      re += ".*";
      i++;
      if (glob[i + 1] === "/") i++;
    } else if (c === "*") re += "[^/]*";
    else if (c === "?") re += "[^/]";
    else re += c.replace(/[.+^${}()|[\]\\]/g, "\\$&");
  }
  return new RegExp(`^${re}$`);
}

export function filterFiles(
  files: DiffFile[],
  opts: FilterOptions,
): { kept: DiffFile[]; skipped: { path: string; reason: string }[] } {
  const excludes = opts.exclude.map(globToRegExp);
  const kept: DiffFile[] = [];
  const skipped: { path: string; reason: string }[] = [];
  let total = 0;
  for (const f of files) {
    const base = f.path.split("/").pop() ?? f.path;
    let reason: string | undefined;
    if (LOCKFILES.has(base)) reason = "lockfile";
    else if (f.binary) reason = "binary";
    else if (NOISE_PATTERNS.some((p) => p.test(f.path))) reason = "generated/asset";
    else if (excludes.some((r) => r.test(f.path))) reason = "excluded by pattern";
    else if (f.patch.length > opts.maxFileChars) reason = `too large (${f.patch.length} chars)`;
    else if (total + f.patch.length > opts.maxTotalChars) reason = "diff size budget exceeded";
    if (reason) skipped.push({ path: f.path, reason });
    else {
      kept.push(f);
      total += f.patch.length;
    }
  }
  return { kept, skipped };
}

/** Render a patch with new-file line numbers so the model can cite exact lines. */
export function numberPatch(patch: string): string {
  let next = 0;
  let inHunk = false;
  const out: string[] = [];
  for (const line of patch.split("\n")) {
    const h = /^@@ -\d+(?:,\d+)? \+(\d+)/.exec(line);
    if (h) {
      next = Number(h[1]);
      inHunk = true;
      out.push(line);
    } else if (!inHunk || line.startsWith("\\")) out.push(line);
    else if (line.startsWith("-")) out.push(`     ${line}`);
    else out.push(`${String(next++).padStart(4)} ${line}`);
  }
  return out.join("\n");
}
