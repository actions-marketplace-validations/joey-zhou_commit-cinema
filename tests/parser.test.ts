import { execFileSync } from "node:child_process";
import { mkdtempSync, mkdirSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  GitLogStreamParser,
  parseGitRepository,
  parseTrailers,
} from "../src/git/parser.js";

function encodeSyntheticRecord(opts: {
  hash: string;
  ts: number;
  authorName: string;
  authorEmail: string;
  subject: string;
  body?: string;
  rawEntries?: string[];
  numstatEntries?: string[];
}): Buffer {
  const parts: string[] = [
    `\x1e${opts.hash}`,
    String(opts.ts),
    opts.authorName,
    opts.authorEmail,
    opts.authorName,
    opts.authorEmail,
    opts.subject,
    opts.body ?? "",
  ];

  const diffTokens: string[] = [];
  if (opts.rawEntries && opts.rawEntries.length > 0) {
    diffTokens.push(...opts.rawEntries);
  }
  if (opts.numstatEntries && opts.numstatEntries.length > 0) {
    diffTokens.push(...opts.numstatEntries);
  }
  if (diffTokens.length > 0) {
    diffTokens[0] = `\n${diffTokens[0]}`;
  }

  return Buffer.from(`${[...parts, ...diffTokens].join("\0")}\0`, "utf8");
}

describe("GitLogStreamParser & parseTrailers", () => {
  it("parses tricky filenames, UTF-8 chunk splits, renames, binary files, empty commits, and giant bodies", () => {
    const giantBody = [
      "Refactor core pipeline.",
      "x".repeat(90_000),
      "Co-Authored-By: Claude Opus 4 <noreply@anthropic.com>",
    ].join("\n\n");

    const weirdPath = `目录/含空格 "引号" 与\t制表符 {a => b}.ts`;
    const oldRenamePath = "src/旧 模块/old name.ts";
    const newRenamePath = "src/新 模块/new => name.ts";

    const streamBuf = Buffer.concat([
      encodeSyntheticRecord({
        hash: "1111111111111111111111111111111111111111",
        ts: 1700000000,
        authorName: "Alice",
        authorEmail: "alice@example.com",
        subject: "feat: 添加中文与特殊字符文件",
        body: giantBody,
        rawEntries: [
          ":000000 100644 0000000 aaaaaaa A",
          weirdPath,
          ":000000 100644 0000000 bbbbbbb A",
          "assets/logo.png",
        ],
        numstatEntries: [`42\t3\t${weirdPath}`, "-\t-\tassets/logo.png"],
      }),
      encodeSyntheticRecord({
        hash: "2222222222222222222222222222222222222222",
        ts: 1700000100,
        authorName: "Bob",
        authorEmail: "bob@example.com",
        subject: "chore: empty milestone commit",
      }),
      encodeSyntheticRecord({
        hash: "3333333333333333333333333333333333333333",
        ts: 1700000200,
        authorName: "Alice",
        authorEmail: "alice@example.com",
        subject: "refactor: rename Chinese path",
        rawEntries: [
          ":100644 100644 ccccccc ddddddd R095",
          oldRenamePath,
          newRenamePath,
          ":100644 000000 bbbbbbb 0000000 D",
          "assets/logo.png",
        ],
        numstatEntries: [
          "5\t2\t",
          oldRenamePath,
          newRenamePath,
          "-\t-\tassets/logo.png",
        ],
      }),
    ]);

    // Feed tiny 7-byte slices to force multi-byte UTF-8 sequences and tokens across chunk boundaries.
    const parser = new GitLogStreamParser({ keepBody: true });
    const commits = [];
    for (let offset = 0; offset < streamBuf.length; offset += 7) {
      commits.push(...parser.push(streamBuf.subarray(offset, offset + 7)));
    }
    commits.push(...parser.flush());

    expect(commits).toHaveLength(3);

    expect(commits[0].shortHash).toBe("11111111");
    expect(commits[0].subject).toBe("feat: 添加中文与特殊字符文件");
    expect(commits[0].body.length).toBeLessThan(20_000);
    expect(commits[0].trailers).toEqual([
      { key: "Co-Authored-By", value: "Claude Opus 4 <noreply@anthropic.com>" },
    ]);
    expect(commits[0].files).toEqual([
      {
        path: weirdPath,
        status: "A",
        additions: 42,
        deletions: 3,
        isBinary: false,
      },
      {
        path: "assets/logo.png",
        status: "A",
        additions: 0,
        deletions: 0,
        isBinary: true,
      },
    ]);

    expect(commits[1].files).toEqual([]);

    expect(commits[2].files).toEqual([
      {
        path: newRenamePath,
        previousPath: oldRenamePath,
        status: "R",
        additions: 5,
        deletions: 2,
        isBinary: false,
      },
      {
        path: "assets/logo.png",
        status: "D",
        additions: 0,
        deletions: 0,
        isBinary: true,
      },
    ]);
  });

  it("extracts trailers from squash-merge bodies while ignoring URLs", () => {
    const body = [
      "* feat: initial parser",
      "See https://example.com/pr/12",
      "- Co-Authored-By: Cursor <cursoragent@cursor.com>",
      "",
      "More notes here.",
      "",
      "Signed-off-by: Alice <alice@example.com>",
      "Co-Authored-By: Cursor <cursoragent@cursor.com>",
    ].join("\n");

    expect(parseTrailers(body)).toEqual([
      { key: "Co-Authored-By", value: "Cursor <cursoragent@cursor.com>" },
      { key: "Signed-off-by", value: "Alice <alice@example.com>" },
    ]);
  });

  it("parses a real temporary Git repository end-to-end with Chinese paths, renames, tags, and filters", async () => {
    const repoDir = mkdtempSync(join(tmpdir(), "cc-parser-e2e-"));
    try {
      const git = (args: string[], dateIso?: string): void => {
        execFileSync("git", args, {
          cwd: repoDir,
          env: {
            ...process.env,
            ...(dateIso
              ? { GIT_AUTHOR_DATE: dateIso, GIT_COMMITTER_DATE: dateIso }
              : {}),
          },
          stdio: "ignore",
        });
      };

      git(["init", "-b", "main"]);
      git(["config", "user.name", "JoeyZhou"]);
      git(["config", "user.email", "joey@example.com"]);

      mkdirSync(join(repoDir, "src", "核心"), { recursive: true });
      writeFileSync(join(repoDir, "src", "核心", "模块 A.ts"), "export const a = 1;\n");
      writeFileSync(join(repoDir, "bin.dat"), Buffer.from([0, 255, 0, 12, 34]));
      git(["add", "."]);
      git(["commit", "-m", "feat: init repo"], "2026-01-05T10:00:00Z");
      git(["tag", "v0.1.0"]);

      git(
        ["commit", "--allow-empty", "-m", "chore: empty checkpoint"],
        "2026-02-10T10:00:00Z",
      );

      renameSync(
        join(repoDir, "src", "核心", "模块 A.ts"),
        join(repoDir, "src", "核心", "模块 B.ts"),
      );
      rmSync(join(repoDir, "bin.dat"));
      git(["add", "-A"]);
      git(
        [
          "commit",
          "-m",
          "refactor: rename module\n\nCo-Authored-By: Claude <noreply@anthropic.com>",
        ],
        "2026-03-15T10:00:00Z",
      );
      git(
        ["tag", "-a", "v1.0.0", "-m", "First major release"],
        "2026-03-15T10:05:00Z",
      );

      const full = await parseGitRepository(repoDir, { lineStats: "always" });
      expect(full.usedLineStats).toBe(true);
      expect(full.commits).toHaveLength(3);
      expect(full.commits[0].files.map((f) => f.path).sort()).toEqual([
        "bin.dat",
        "src/核心/模块 A.ts",
      ]);
      expect(full.commits[1].files).toEqual([]);
      expect(full.commits[2].files).toContainEqual({
        path: "src/核心/模块 B.ts",
        previousPath: "src/核心/模块 A.ts",
        status: "R",
        additions: 0,
        deletions: 0,
        isBinary: false,
      });
      expect(full.commits[2].files).toContainEqual({
        path: "bin.dat",
        status: "D",
        additions: 0,
        deletions: 0,
        isBinary: true,
      });
      expect(full.commits[2].trailers).toEqual([
        { key: "Co-Authored-By", value: "Claude <noreply@anthropic.com>" },
      ]);

      // Annotated tag must peel to the third commit's hash rather than the tag object hash.
      expect(full.tags).toHaveLength(2);
      expect(full.tags[0].name).toBe("v0.1.0");
      expect(full.tags[0].commitHash).toBe(full.commits[0].hash);
      expect(full.tags[1].name).toBe("v1.0.0");
      expect(full.tags[1].commitHash).toBe(full.commits[2].hash);
      expect(full.tags[1].message).toBe("First major release");

      // --max-commits returns the latest N commits in chronological (--reverse) order.
      const latestTwo = await parseGitRepository(repoDir, {
        maxCommits: 2,
        lineStats: "never",
      });
      expect(latestTwo.usedLineStats).toBe(false);
      expect(latestTwo.commits.map((c) => c.subject)).toEqual([
        "chore: empty checkpoint",
        "refactor: rename module",
      ]);

      const sinceFeb = await parseGitRepository(repoDir, {
        since: "2026-02-01T00:00:00Z",
        until: "2026-03-01T00:00:00Z",
      });
      expect(sinceFeb.commits.map((c) => c.subject)).toEqual([
        "chore: empty checkpoint",
      ]);

      // Verify --branch and --author filters on a second branch with a distinct author.
      git(["checkout", "-b", "feature/personal"]);
      git(["config", "user.name", "Alice Chen"]);
      git(["config", "user.email", "alice@example.com"]);
      writeFileSync(join(repoDir, "src", "feature.ts"), "export const f = true;\n");
      git(["add", "."]);
      git(["commit", "-m", "feat: add personal feature"], "2026-04-01T10:00:00Z");
      git(["checkout", "main"]);

      const branchOnly = await parseGitRepository(repoDir, {
        branch: "feature/personal",
      });
      expect(branchOnly.commits).toHaveLength(4);
      expect(branchOnly.commits[3].subject).toBe("feat: add personal feature");

      const aliceOnly = await parseGitRepository(repoDir, {
        branch: "feature/personal",
        author: "alice@example",
      });
      expect(aliceOnly.commits.map((c) => c.subject)).toEqual([
        "feat: add personal feature",
      ]);

      await expect(
        parseGitRepository(repoDir, { branch: "nonexistent-branch" }),
      ).rejects.toThrow("Unknown Git branch or ref");
      await expect(
        parseGitRepository(repoDir, { branch: "--all" }),
      ).rejects.toThrow("Invalid Git branch/ref");
    } finally {
      rmSync(repoDir, { recursive: true, force: true, maxRetries: 4, retryDelay: 50 });
    }
  });

  it("handles unborn empty repositories cleanly and rejects non-git directories", async () => {
    const emptyRepo = mkdtempSync(join(tmpdir(), "cc-empty-repo-"));
    const nonRepo = mkdtempSync(join(tmpdir(), "cc-non-repo-"));
    try {
      execFileSync("git", ["init", "-b", "main"], { cwd: emptyRepo, stdio: "ignore" });
      const parsed = await parseGitRepository(emptyRepo);
      expect(parsed.commits).toEqual([]);
      expect(parsed.tags).toEqual([]);

      await expect(parseGitRepository(nonRepo)).rejects.toThrow("Not a Git repository");
    } finally {
      rmSync(emptyRepo, { recursive: true, force: true });
      rmSync(nonRepo, { recursive: true, force: true });
    }
  });
});
