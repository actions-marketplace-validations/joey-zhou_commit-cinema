import { spawn } from "node:child_process";
import { basename, resolve } from "node:path";
import type {
  CommitTrailer,
  FileChangeStatus,
  GitTag,
  RawCommit,
  RawFileChange,
} from "../types.js";

const RECORD_START = 0x1e;
const LF = 0x0a;
const MAX_BODY_KEEP_BYTES = 64 * 1024;
const BODY_HEAD_BYTES = 4 * 1024;
const BODY_TAIL_BYTES = 8 * 1024;
const AUTO_LINE_STATS_COMMIT_THRESHOLD = 1000;

const KNOWN_TRAILER_KEYS = new Set([
  "co-authored-by",
  "authored-by",
  "signed-off-by",
  "generated-by",
  "made-with",
  "made-by",
  "created-with",
  "created-by",
  "assisted-by",
  "ai-assisted-by",
  "committed-by",
  "reviewed-by",
  "acked-by",
  "helped-by",
  "ai-tool",
  "ai-model",
  "agent",
  "model",
  "tool",
]);

const TRAILER_LINE_RE = /^[ \t]*(?:[-*>][ \t]+)?([A-Za-z][A-Za-z0-9-]{1,63}):[ \t]+(.+?)[ \t]*$/;
const RAW_HEADER_RE = /^:[0-7]{6} [0-7]{6} [0-9a-f]+ [0-9a-f]+ ([A-Z])(\d*)$/;

export type LineStatsMode = "auto" | "always" | "never";

export interface GitParseOptions {
  since?: string;
  until?: string;
  author?: string;
  branch?: string;
  maxCommits?: number;
  /** "auto" enables --numstat for <=1000 commits and uses fast tree-only --raw for larger repos. */
  lineStats?: LineStatsMode;
  /** Keep commit body text on emitted RawCommit (default false in aggregate mode to keep RAM <150MB on 50k+ commits). */
  keepBody?: boolean;
  /** Detect renames via -M (default true). */
  detectRenames?: boolean;
}

export interface ParsedGitRepository {
  repoRoot: string;
  repoName: string;
  commits: RawCommit[];
  tags: GitTag[];
  usedLineStats: boolean;
}

/**
 * Extract Git trailers from commit body.
 * Recognizes standard trailing trailer blocks and also picks up known attribution
 * trailers (such as Co-Authored-By) embedded inside squash-merge bodies.
 */
export function parseTrailers(body: string): CommitTrailer[] {
  if (!body) return [];

  const lines = body.replace(/\r\n?/g, "\n").split("\n");
  const trailers: CommitTrailer[] = [];
  const seen = new Set<string>();

  const addTrailer = (key: string, value: string): void => {
    const dedupeKey = `${key.toLowerCase()}\0${value}`;
    if (seen.has(dedupeKey)) return;
    seen.add(dedupeKey);
    trailers.push({ key, value });
  };

  // Identify the final non-empty paragraph for standard Git trailer semantics.
  let lastNonEmpty = lines.length - 1;
  while (lastNonEmpty >= 0 && lines[lastNonEmpty].trim() === "") {
    lastNonEmpty--;
  }
  let lastParagraphStart = lastNonEmpty;
  while (lastParagraphStart > 0 && lines[lastParagraphStart - 1].trim() !== "") {
    lastParagraphStart--;
  }

  for (let i = 0; i <= lastNonEmpty; i++) {
    const match = TRAILER_LINE_RE.exec(lines[i]);
    if (!match) continue;
    const key = match[1];
    const value = match[2];
    // Exclude URL schemes accidentally looking like Key: Value.
    if (value.startsWith("//")) continue;

    const lowerKey = key.toLowerCase();
    if (KNOWN_TRAILER_KEYS.has(lowerKey) || i >= lastParagraphStart) {
      addTrailer(key, value);
    }
  }

  return trailers;
}

type ParserState =
  | "EXPECT_COMMIT_OR_DIFF"
  | "HEADER_FIELD"
  | "RAW_PATH"
  | "RAW_OLD_PATH"
  | "RAW_NEW_PATH"
  | "NUMSTAT_OLD_PATH"
  | "NUMSTAT_NEW_PATH";

interface PendingCommit {
  hash: string;
  timestamp: number;
  authorName: string;
  authorEmail: string;
  committerName: string;
  committerEmail: string;
  subject: string;
  body: string;
  files: RawFileChange[];
  fileByPath: Map<string, RawFileChange>;
}

interface PendingNumstat {
  additions: number;
  deletions: number;
  isBinary: boolean;
}

function mapRawStatus(code: string): FileChangeStatus {
  if (code === "A" || code === "C") return "A";
  if (code === "D") return "D";
  if (code === "R") return "R";
  return "M";
}

function decodeBodySafely(buf: Buffer): string {
  // Preserve head + tail on giant commit bodies so trailing Co-Authored-By trailers stay intact without OOM.
  if (buf.length <= MAX_BODY_KEEP_BYTES) {
    return buf.toString("utf8");
  }
  const head = buf.subarray(0, BODY_HEAD_BYTES).toString("utf8");
  const tail = buf.subarray(buf.length - BODY_TAIL_BYTES).toString("utf8");
  return `${head}\n...\n${tail}`;
}

/**
 * Incremental NUL-delimited streaming parser for `git log -z --raw [--numstat]`.
 * Safe for arbitrary UTF-8 paths, spaces, tabs, quotes, renames, empty commits, and chunk boundaries.
 */
export class GitLogStreamParser {
  private readonly keepBody: boolean;
  private state: ParserState = "EXPECT_COMMIT_OR_DIFF";
  private headerFieldIndex = 0;
  private pendingChunks: Buffer[] = [];
  private pendingLength = 0;
  private current: PendingCommit | null = null;
  private pendingRawCode = "M";
  private pendingOldPath = "";
  private pendingNumstat: PendingNumstat | null = null;

  constructor(options?: { keepBody?: boolean }) {
    this.keepBody = options?.keepBody ?? true;
  }

  push(chunk: Buffer): RawCommit[] {
    const completed: RawCommit[] = [];
    let offset = 0;

    while (offset < chunk.length) {
      const nulIndex = chunk.indexOf(0, offset);
      if (nulIndex === -1) {
        this.appendPending(chunk.subarray(offset));
        break;
      }

      const tokenBuf = this.consumeToken(chunk.subarray(offset, nulIndex));
      this.handleToken(tokenBuf, completed);
      offset = nulIndex + 1;
    }

    return completed;
  }

  flush(): RawCommit[] {
    const completed: RawCommit[] = [];
    if (this.pendingLength > 0) {
      const tokenBuf = this.consumeToken(Buffer.alloc(0));
      this.handleToken(tokenBuf, completed);
    }
    if (this.current) {
      completed.push(this.finalizeCommit(this.current));
      this.current = null;
    }
    return completed;
  }

  private appendPending(slice: Buffer): void {
    if (slice.length === 0) return;
    // Copy slice because Node stream buffers may be pooled/reused after data callback returns.
    this.pendingChunks.push(Buffer.from(slice));
    this.pendingLength += slice.length;
  }

  private consumeToken(tail: Buffer): Buffer {
    if (this.pendingLength === 0) {
      return tail;
    }
    if (tail.length > 0) {
      this.pendingChunks.push(tail);
      this.pendingLength += tail.length;
    }
    const merged = Buffer.concat(this.pendingChunks, this.pendingLength);
    this.pendingChunks = [];
    this.pendingLength = 0;
    return merged;
  }

  private handleToken(tokenBuf: Buffer, out: RawCommit[]): void {
    switch (this.state) {
      case "HEADER_FIELD": {
        const cur = this.current!;
        switch (this.headerFieldIndex) {
          case 1:
            cur.timestamp = Number.parseInt(tokenBuf.toString("ascii"), 10) || 0;
            break;
          case 2:
            cur.authorName = tokenBuf.toString("utf8");
            break;
          case 3:
            cur.authorEmail = tokenBuf.toString("utf8");
            break;
          case 4:
            cur.committerName = tokenBuf.toString("utf8");
            break;
          case 5:
            cur.committerEmail = tokenBuf.toString("utf8");
            break;
          case 6:
            cur.subject = tokenBuf.toString("utf8");
            break;
          case 7:
            cur.body = decodeBodySafely(tokenBuf);
            this.state = "EXPECT_COMMIT_OR_DIFF";
            return;
        }
        this.headerFieldIndex++;
        return;
      }

      case "RAW_PATH": {
        const path = tokenBuf.toString("utf8");
        this.upsertRawFile(path, undefined, mapRawStatus(this.pendingRawCode));
        this.state = "EXPECT_COMMIT_OR_DIFF";
        return;
      }

      case "RAW_OLD_PATH": {
        this.pendingOldPath = tokenBuf.toString("utf8");
        this.state = "RAW_NEW_PATH";
        return;
      }

      case "RAW_NEW_PATH": {
        const newPath = tokenBuf.toString("utf8");
        const status = mapRawStatus(this.pendingRawCode);
        const prev = this.pendingRawCode === "R" ? this.pendingOldPath : undefined;
        this.upsertRawFile(newPath, prev, status);
        this.pendingOldPath = "";
        this.state = "EXPECT_COMMIT_OR_DIFF";
        return;
      }

      case "NUMSTAT_OLD_PATH": {
        this.pendingOldPath = tokenBuf.toString("utf8");
        this.state = "NUMSTAT_NEW_PATH";
        return;
      }

      case "NUMSTAT_NEW_PATH": {
        const newPath = tokenBuf.toString("utf8");
        const stat = this.pendingNumstat!;
        this.applyNumstat(newPath, this.pendingOldPath, stat);
        this.pendingOldPath = "";
        this.pendingNumstat = null;
        this.state = "EXPECT_COMMIT_OR_DIFF";
        return;
      }

      case "EXPECT_COMMIT_OR_DIFF": {
        if (tokenBuf.length === 0) return;

        if (tokenBuf[0] === RECORD_START) {
          if (this.current) {
            out.push(this.finalizeCommit(this.current));
          }
          const hash = tokenBuf.subarray(1).toString("ascii").trim();
          this.current = {
            hash,
            timestamp: 0,
            authorName: "",
            authorEmail: "",
            committerName: "",
            committerEmail: "",
            subject: "",
            body: "",
            files: [],
            fileByPath: new Map(),
          };
          this.headerFieldIndex = 1;
          this.state = "HEADER_FIELD";
          return;
        }

        if (!this.current) return;

        // Git prepends a single LF before the first diff entry of a commit under -z.
        const strippedBuf = tokenBuf[0] === LF ? tokenBuf.subarray(1) : tokenBuf;
        if (strippedBuf.length === 0) return;

        const text = strippedBuf.toString("utf8");
        if (text.startsWith(":")) {
          const rawMatch = RAW_HEADER_RE.exec(text);
          if (rawMatch) {
            this.pendingRawCode = rawMatch[1];
            this.state =
              this.pendingRawCode === "R" || this.pendingRawCode === "C"
                ? "RAW_OLD_PATH"
                : "RAW_PATH";
          }
          return;
        }

        const firstTab = text.indexOf("\t");
        if (firstTab > 0) {
          const secondTab = text.indexOf("\t", firstTab + 1);
          if (secondTab > firstTab) {
            const addStr = text.slice(0, firstTab);
            const delStr = text.slice(firstTab + 1, secondTab);
            const isBinary = addStr === "-" && delStr === "-";
            const additions = isBinary ? 0 : Number.parseInt(addStr, 10) || 0;
            const deletions = isBinary ? 0 : Number.parseInt(delStr, 10) || 0;
            const pathPart = text.slice(secondTab + 1);

            if (pathPart.length === 0) {
              this.pendingNumstat = { additions, deletions, isBinary };
              this.state = "NUMSTAT_OLD_PATH";
            } else {
              this.applyNumstat(pathPart, undefined, { additions, deletions, isBinary });
            }
          }
        }
      }
    }
  }

  private upsertRawFile(
    path: string,
    previousPath: string | undefined,
    status: FileChangeStatus,
  ): void {
    const cur = this.current!;
    const entry: RawFileChange = {
      path,
      status,
      additions: 0,
      deletions: 0,
      isBinary: false,
    };
    if (previousPath !== undefined) {
      entry.previousPath = previousPath;
    }
    cur.files.push(entry);
    cur.fileByPath.set(path, entry);
  }

  private applyNumstat(
    path: string,
    previousPath: string | undefined,
    stat: PendingNumstat,
  ): void {
    const cur = this.current!;
    const existing = cur.fileByPath.get(path);
    if (existing) {
      existing.additions = stat.additions;
      existing.deletions = stat.deletions;
      existing.isBinary = stat.isBinary;
      if (previousPath !== undefined && existing.previousPath === undefined) {
        existing.previousPath = previousPath;
      }
      return;
    }

    const entry: RawFileChange = {
      path,
      status: previousPath !== undefined ? "R" : "M",
      additions: stat.additions,
      deletions: stat.deletions,
      isBinary: stat.isBinary,
    };
    if (previousPath !== undefined) {
      entry.previousPath = previousPath;
    }
    cur.files.push(entry);
    cur.fileByPath.set(path, entry);
  }

  private finalizeCommit(pending: PendingCommit): RawCommit {
    const trailers = parseTrailers(pending.body);
    return {
      hash: pending.hash,
      shortHash: pending.hash.slice(0, 8),
      timestamp: pending.timestamp,
      authorName: pending.authorName,
      authorEmail: pending.authorEmail,
      committerName: pending.committerName,
      committerEmail: pending.committerEmail,
      subject: pending.subject,
      body: this.keepBody ? pending.body : "",
      trailers,
      files: pending.files,
    };
  }
}

function runGitCapture(
  cwd: string,
  args: string[],
): Promise<{ code: number; stdout: string; stderr: string }> {
  return new Promise((resolvePromise, reject) => {
    const child = spawn("git", ["-c", "core.quotepath=false", ...args], {
      cwd,
      stdio: ["ignore", "pipe", "pipe"],
      windowsHide: true,
    });

    const outChunks: Buffer[] = [];
    const errChunks: Buffer[] = [];

    child.stdout.on("data", (chunk: Buffer) => outChunks.push(chunk));
    child.stderr.on("data", (chunk: Buffer) => errChunks.push(chunk));
    child.on("error", reject);
    child.on("close", (code) => {
      resolvePromise({
        code: code ?? 1,
        stdout: Buffer.concat(outChunks).toString("utf8"),
        stderr: Buffer.concat(errChunks).toString("utf8"),
      });
    });
  });
}

export async function resolveGitRepoRoot(repoPath: string): Promise<string> {
  const absPath = resolve(repoPath);
  const topRes = await runGitCapture(absPath, ["rev-parse", "--show-toplevel"]);
  if (topRes.code === 0 && topRes.stdout.trim()) {
    return resolve(topRes.stdout.trim());
  }

  // Fallback for bare repositories where --show-toplevel fails.
  const bareRes = await runGitCapture(absPath, ["rev-parse", "--is-bare-repository"]);
  if (bareRes.code === 0 && bareRes.stdout.trim() === "true") {
    return absPath;
  }

  throw new Error(`Not a Git repository: ${absPath}`);
}

function sanitizeGitRef(branch?: string): string | undefined {
  const trimmed = branch?.trim();
  if (!trimmed) return undefined;
  // Reject leading dash so a branch name is never interpreted as a git CLI option.
  if (trimmed.startsWith("-")) {
    throw new Error(`Invalid Git branch/ref: ${trimmed}`);
  }
  return trimmed;
}

export async function estimateCommitCount(
  repoPath: string,
  options?: Pick<GitParseOptions, "since" | "until" | "author" | "branch" | "maxCommits">,
): Promise<number> {
  const ref = sanitizeGitRef(options?.branch);
  const args = ["rev-list", "--count"];
  if (options?.since) args.push(`--since=${options.since}`);
  if (options?.until) args.push(`--until=${options.until}`);
  if (options?.author) {
    args.push("--regexp-ignore-case", `--author=${options.author}`);
  }
  if (options?.maxCommits && options.maxCommits > 0) {
    args.push(`--max-count=${Math.floor(options.maxCommits)}`);
  }
  args.push(ref ?? "HEAD");

  const res = await runGitCapture(repoPath, args);
  if (res.code !== 0) {
    const isUnknownRef =
      res.stderr.includes("unknown revision") ||
      res.stderr.includes("does not have any commits") ||
      res.stderr.includes("bad revision");
    if (isUnknownRef && !ref) {
      // Unborn default branch (repo initialized with 0 commits).
      return 0;
    }
    if (isUnknownRef && ref) {
      throw new Error(`Unknown Git branch or ref: ${ref}`);
    }
    throw new Error(`git rev-list failed: ${res.stderr.trim()}`);
  }
  return Number.parseInt(res.stdout.trim(), 10) || 0;
}

export async function parseGitTags(repoPath: string): Promise<GitTag[]> {
  const res = await runGitCapture(repoPath, [
    "tag",
    "--sort=creatordate",
    "--format=%(refname:short)%00%(objecttype)%00%(objectname)%00%(*objectname)%00%(creatordate:unix)%00%(contents:subject)%1e",
  ]);

  if (res.code !== 0 || !res.stdout) {
    return [];
  }

  const tags: GitTag[] = [];
  const records = res.stdout.split("\x1e");
  for (const record of records) {
    const trimmed = record.replace(/^\r?\n/, "");
    if (!trimmed) continue;
    const parts = trimmed.split("\0");
    if (parts.length < 5) continue;

    const [name, objectType, objectHash, peeledHash, tsStr, messageRaw] = parts;
    // Annotated tags point to a tag object; %(*objectname) resolves the underlying commit hash.
    const commitHash = objectType === "tag" && peeledHash ? peeledHash : objectHash;
    if (!name || !commitHash) continue;

    const timestamp = Number.parseInt(tsStr, 10) || 0;
    const message = messageRaw?.replace(/\r?\n/g, " ").trim();
    tags.push({
      name,
      commitHash,
      timestamp,
      ...(message ? { message } : {}),
    });
  }

  return tags;
}

export function buildGitLogArgs(options: {
  since?: string;
  until?: string;
  author?: string;
  branch?: string;
  maxCommits?: number;
  includeLineStats: boolean;
  detectRenames: boolean;
}): string[] {
  const ref = sanitizeGitRef(options.branch);
  const args = [
    "-c",
    "core.quotepath=false",
    "log",
    "--reverse",
    "--raw",
    "-z",
    "--no-textconv",
    "--no-ext-diff",
    options.detectRenames ? "-M" : "--no-renames",
  ];

  if (options.includeLineStats) {
    args.push("--numstat");
  }
  if (options.since) {
    args.push(`--since=${options.since}`);
  }
  if (options.until) {
    args.push(`--until=${options.until}`);
  }
  if (options.author) {
    args.push("--regexp-ignore-case", `--author=${options.author}`);
  }
  if (options.maxCommits && options.maxCommits > 0) {
    args.push(`--max-count=${Math.floor(options.maxCommits)}`);
  }

  args.push("--format=tformat:%x1e%H%x00%at%x00%an%x00%ae%x00%cn%x00%ce%x00%s%x00%b");
  if (ref) {
    args.push(ref);
  }
  return args;
}

/**
 * Stream commits from a local Git repository one by one without buffering the full log in memory.
 */
export async function* streamGitCommits(
  repoPath: string,
  options: GitParseOptions = {},
): AsyncGenerator<RawCommit, { usedLineStats: boolean }, void> {
  const mode: LineStatsMode = options.lineStats ?? "auto";
  let includeLineStats: boolean;
  if (mode === "always") {
    includeLineStats = true;
  } else if (mode === "never") {
    includeLineStats = false;
  } else {
    const count = await estimateCommitCount(repoPath, options);
    if (count === 0) {
      return { usedLineStats: false };
    }
    includeLineStats = count <= AUTO_LINE_STATS_COMMIT_THRESHOLD;
  }

  const args = buildGitLogArgs({
    since: options.since,
    until: options.until,
    author: options.author,
    branch: options.branch,
    maxCommits: options.maxCommits,
    includeLineStats,
    detectRenames: options.detectRenames ?? true,
  });

  const child = spawn("git", args, {
    cwd: repoPath,
    stdio: ["ignore", "pipe", "pipe"],
    windowsHide: true,
  });

  const stderrChunks: Buffer[] = [];
  child.stderr.on("data", (chunk: Buffer) => stderrChunks.push(chunk));

  const exitPromise = new Promise<number>((resolveExit, rejectExit) => {
    child.on("error", rejectExit);
    child.on("close", (code) => resolveExit(code ?? 1));
  });

  const parser = new GitLogStreamParser({ keepBody: options.keepBody ?? false });
  let completedStdout = false;

  try {
    for await (const chunk of child.stdout) {
      const batch = parser.push(chunk as Buffer);
      for (const commit of batch) {
        yield commit;
      }
    }
    const tail = parser.flush();
    for (const commit of tail) {
      yield commit;
    }
    completedStdout = true;
  } finally {
    // Only kill git when the consumer exits early; normal EOF waits for exitPromise below.
    if (!completedStdout && child.exitCode === null && !child.killed) {
      child.kill();
    }
  }

  const exitCode = await exitPromise;
  if (exitCode !== 0) {
    const stderr = Buffer.concat(stderrChunks).toString("utf8").trim();
    if (
      stderr.includes("does not have any commits yet") ||
      stderr.includes("bad default revision")
    ) {
      return { usedLineStats: includeLineStats };
    }
    throw new Error(`git log failed (exit ${exitCode}): ${stderr}`);
  }

  return { usedLineStats: includeLineStats };
}

export async function parseGitRepository(
  repoPath: string,
  options: GitParseOptions = {},
): Promise<ParsedGitRepository> {
  const repoRoot = await resolveGitRepoRoot(repoPath);
  const repoName = basename(repoRoot).replace(/\.git$/i, "") || "repository";

  const tagsPromise = parseGitTags(repoRoot);
  const commits: RawCommit[] = [];

  const gen = streamGitCommits(repoRoot, {
    ...options,
    keepBody: options.keepBody ?? false,
  });

  let usedLineStats = false;
  try {
    while (true) {
      const step = await gen.next();
      if (step.done) {
        usedLineStats = step.value.usedLineStats;
        break;
      }
      commits.push(step.value);
    }
  } catch (err) {
    // Wait for concurrent git tag process to exit so Windows never holds a dangling cwd lock.
    await tagsPromise.catch(() => []);
    throw err;
  }

  const tags = await tagsPromise;
  return {
    repoRoot,
    repoName,
    commits,
    tags,
    usedLineStats,
  };
}
