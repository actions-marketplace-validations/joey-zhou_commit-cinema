import { describe, expect, it } from "vitest";
import { attributeCommits, classifyCommit, compileCustomPatterns } from "../src/git/attribution.js";
import type { RawCommit } from "../src/types.js";

function makeCommit(overrides: Partial<RawCommit> = {}): RawCommit {
  return {
    hash: "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
    shortHash: "aaaaaaaa",
    timestamp: 1767225600, // 2026-01-01T00:00:00Z
    authorName: "JoeyZhou",
    authorEmail: "joey@example.com",
    committerName: "JoeyZhou",
    committerEmail: "joey@example.com",
    subject: "feat: add core feature",
    body: "",
    trailers: [],
    files: [],
    ...overrides,
  };
}

describe("Human vs AI Attribution Engine", () => {
  it("classifies major 2025-2026 AI coding agents across trailers, authors, committers, and signatures", () => {
    const assistedCases: Array<{ label: string; commit: RawCommit; expectedTool: string }> = [
      {
        label: "Claude Co-Authored-By",
        commit: makeCommit({
          trailers: [{ key: "Co-Authored-By", value: "Claude Opus 4 <noreply@anthropic.com>" }],
        }),
        expectedTool: "Claude",
      },
      {
        label: "Codex Co-Authored-By",
        commit: makeCommit({
          trailers: [{ key: "Co-Authored-By", value: "OpenAI Codex <codex@openai.com>" }],
        }),
        expectedTool: "Codex",
      },
      {
        label: "Cursor Co-Authored-By",
        commit: makeCommit({
          trailers: [{ key: "Co-Authored-By", value: "Cursor <cursoragent@cursor.com>" }],
        }),
        expectedTool: "Cursor",
      },
      {
        label: "Copilot Co-Authored-By",
        commit: makeCommit({
          trailers: [
            {
              key: "Co-Authored-By",
              value: "Copilot <175728472+Copilot@users.noreply.github.com>",
            },
          ],
        }),
        expectedTool: "Copilot",
      },
      {
        label: "OpenCode Co-Authored-By",
        commit: makeCommit({
          trailers: [{ key: "Co-Authored-By", value: "OpenCode <agent@opencode.ai>" }],
        }),
        expectedTool: "OpenCode",
      },
      {
        label: "Gemini Co-Authored-By",
        commit: makeCommit({
          trailers: [{ key: "Co-Authored-By", value: "Gemini CLI <gemini-cli@google.com>" }],
        }),
        expectedTool: "Gemini",
      },
      {
        label: "Aider Co-Authored-By",
        commit: makeCommit({
          trailers: [
            { key: "Co-Authored-By", value: "aider (claude-sonnet) <aider@aider.chat>" },
          ],
        }),
        expectedTool: "Aider",
      },
      {
        label: "Cursor Made-with trailer",
        commit: makeCommit({
          trailers: [{ key: "Made-with", value: "Cursor" }],
        }),
        expectedTool: "Cursor",
      },
      {
        label: "Windsurf Generated-By",
        commit: makeCommit({
          trailers: [{ key: "Generated-By", value: "Windsurf Cascade" }],
        }),
        expectedTool: "Windsurf",
      },
      {
        label: "Claude Code explicit body signature",
        commit: makeCommit({
          body: "Implements parser\n\nGenerated with [Claude Code](https://claude.ai/code)",
        }),
        expectedTool: "Claude",
      },
      {
        label: "Human author with AI committer",
        commit: makeCommit({
          committerName: "Cursor Agent",
          committerEmail: "cursoragent@cursor.com",
        }),
        expectedTool: "Cursor",
      },
    ];

    for (const c of assistedCases) {
      const res = classifyCommit(c.commit);
      expect(res.kind, c.label).toBe("ai-assisted");
      expect(res.aiTool, c.label).toBe(c.expectedTool);
    }

    const autonomousCases: Array<{ label: string; commit: RawCommit; expectedTool: string }> = [
      {
        label: "Devin bot author",
        commit: makeCommit({
          authorName: "devin-ai-integration[bot]",
          authorEmail: "158243242+devin-ai-integration[bot]@users.noreply.github.com",
        }),
        expectedTool: "Devin",
      },
      {
        label: "Claude autonomous author",
        commit: makeCommit({
          authorName: "Claude",
          authorEmail: "noreply@anthropic.com",
        }),
        expectedTool: "Claude",
      },
      {
        label: "Google Jules autonomous author",
        commit: makeCommit({
          authorName: "google-labs-jules[bot]",
          authorEmail: "jules@google.com",
        }),
        expectedTool: "Gemini",
      },
    ];

    for (const c of autonomousCases) {
      const res = classifyCommit(c.commit);
      expect(res.kind, c.label).toBe("ai-autonomous");
      expect(res.aiTool, c.label).toBe(c.expectedTool);
    }
  });

  it("avoids false positives on human names, CI bots, and commits merely mentioning AI tools", () => {
    const humanCommits = [
      makeCommit({
        authorName: "Claude Dupont",
        authorEmail: "c.dupont@company.fr",
        subject: "feat: support claude and openai providers",
      }),
      makeCommit({
        authorName: "Devin Smith",
        authorEmail: "devin.smith@acme.org",
        subject: "fix: cursor blink speed and gemini theme palette",
      }),
      makeCommit({
        authorName: "dependabot[bot]",
        authorEmail: "49699333+dependabot[bot]@users.noreply.github.com",
        subject: "chore(deps): bump vitest from 3.0 to 3.1",
      }),
      makeCommit({
        authorName: "renovate[bot]",
        authorEmail: "29139614+renovate[bot]@users.noreply.github.com",
        subject: "chore(deps): update typescript",
      }),
      makeCommit({
        authorName: "Eric Traut",
        authorEmail: "etraut@openai.com",
        subject: "fix(codex-rs): tighten sandbox check",
      }),
      makeCommit({
        authorName: "Alice Researcher",
        authorEmail: "alice@anthropic.com",
        subject: "docs: clarify API rate limits",
      }),
      makeCommit({
        authorName: "Bob Engineer",
        authorEmail: "bob@cursor.com",
        subject: "perf: reduce editor latency",
      }),
    ];

    for (const commit of humanCommits) {
      expect(classifyCommit(commit).kind, commit.authorName).toBe("human");
    }
  });

  it("supports custom --ai-pattern rules and rejects invalid regexes", () => {
    const patterns = compileCustomPatterns(["my-internal-bot", "\\[auto-ai\\]"]);

    const customAuthor = classifyCommit(
      makeCommit({ authorName: "my-internal-bot", authorEmail: "bot@corp.internal" }),
      patterns,
    );
    expect(customAuthor).toEqual({
      kind: "ai-autonomous",
      aiTool: "Custom",
      matchedBy: "pattern:author",
    });

    const customSubject = classifyCommit(
      makeCommit({ subject: "feat: [auto-ai] generate schema bindings" }),
      patterns,
    );
    expect(customSubject).toEqual({
      kind: "ai-assisted",
      aiTool: "Custom",
      matchedBy: "pattern:message",
    });

    expect(() => compileCustomPatterns(["[unclosed"])).toThrow("Invalid --ai-pattern");
  });

  it("produces accurate global summary and chronologically sorted cumulative daily curve", () => {
    const commits: RawCommit[] = [
      // Deliberately out-of-order timestamps across two days (e.g. rebase)
      makeCommit({ timestamp: 1767312000 }), // 2026-01-02 human
      makeCommit({
        timestamp: 1767225600, // 2026-01-01 Claude assisted
        trailers: [{ key: "Co-Authored-By", value: "Claude <noreply@anthropic.com>" }],
      }),
      makeCommit({
        timestamp: 1767229200, // 2026-01-01 human
      }),
      makeCommit({
        timestamp: 1767398400, // 2026-01-03 Devin autonomous
        authorName: "devin-ai-integration[bot]",
        authorEmail: "devin@cognition.ai",
      }),
    ];

    const { summary } = attributeCommits(commits);
    expect(summary.totalCommits).toBe(4);
    expect(summary.humanCommits).toBe(2);
    expect(summary.aiAssistedCommits).toBe(1);
    expect(summary.aiAutonomousCommits).toBe(1);
    expect(summary.aiCommits).toBe(2);
    expect(summary.aiRatio).toBe(0.5);
    expect(summary.byTool).toEqual({ Claude: 1, Devin: 1 });
    expect(summary.dailyCurve).toEqual([
      {
        date: "2026-01-01",
        humanCommits: 1,
        aiCommits: 1,
        cumulativeHuman: 1,
        cumulativeAi: 1,
        cumulativeAiRatio: 0.5,
      },
      {
        date: "2026-01-02",
        humanCommits: 1,
        aiCommits: 0,
        cumulativeHuman: 2,
        cumulativeAi: 1,
        cumulativeAiRatio: 0.3333,
      },
      {
        date: "2026-01-03",
        humanCommits: 0,
        aiCommits: 1,
        cumulativeHuman: 2,
        cumulativeAi: 2,
        cumulativeAiRatio: 0.5,
      },
    ]);
  });
});
