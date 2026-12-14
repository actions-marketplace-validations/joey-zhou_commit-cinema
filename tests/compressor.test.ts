import { describe, expect, it } from "vitest";
import { attributeCommits } from "../src/git/attribution.js";
import { compressTimeline, computeCompressedTimes } from "../src/timeline/compressor.js";
import type { AttributedCommit, GitTag, RawCommit, RawFileChange } from "../src/types.js";

function makeAttributedCommit(
  index: number,
  timestamp: number,
  files: RawFileChange[],
  kind: "human" | "ai-assisted" = "human",
): AttributedCommit {
  const hash = index.toString(16).padStart(40, "0");
  return {
    hash,
    shortHash: hash.slice(0, 8),
    timestamp,
    authorName: kind === "human" ? "Alice" : "Bob",
    authorEmail: "dev@example.com",
    committerName: "Alice",
    committerEmail: "dev@example.com",
    subject: `commit #${index}`,
    body: "",
    trailers: [],
    files,
    attribution: kind === "human" ? { kind: "human" } : { kind: "ai-assisted", aiTool: "Claude" },
  };
}

describe("Timeline Compressor & Directory Folding", () => {
  it("compresses long silent gaps while expanding high-velocity sprint bursts monotonically", () => {
    const base = 1704067200; // 2024-01-01T00:00:00Z
    const timestamps: number[] = [];

    // Early phase: 5 commits over 5 days
    for (let i = 0; i < 5; i++) {
      timestamps.push(base + i * 86400);
    }
    // 180-day silent gap, followed by a 100-commit 1-day sprint burst (with one out-of-order rebase ts)
    const sprintStart = base + 185 * 86400;
    for (let i = 0; i < 100; i++) {
      const jitter = i === 50 ? -600 : 0;
      timestamps.push(sprintStart + i * 600 + jitter);
    }

    const times = computeCompressedTimes(timestamps, 20);
    expect(times).toHaveLength(timestamps.length);
    expect(times[0]).toBe(0);
    expect(times[times.length - 1]).toBe(20);

    // Strictly monotonic non-decreasing even when raw timestamps contain rebase regressions.
    for (let i = 1; i < times.length; i++) {
      expect(times[i]).toBeGreaterThanOrEqual(times[i - 1]);
    }

    // 180-day gap (~97% of wall-clock time) must be compressed into a short smooth transition (<10% of video).
    const silentGapDuration = times[5] - times[4];
    expect(silentGapDuration).toBeLessThan(2.0);
    expect(silentGapDuration).toBeGreaterThan(times[6] - times[5]);

    // 100-commit sprint burst (<1% of wall-clock time) should expand to dominate playback (>75% of video).
    const sprintDuration = times[times.length - 1] - times[5];
    expect(sprintDuration).toBeGreaterThan(15.0);
  });

  it("folds deep paths automatically when active nodes exceed threshold and preserves module liveness on partial delete", () => {
    const commits: AttributedCommit[] = [];
    // Create 6 modules x 5 files = 30 active raw files (> maxActiveNodes=12)
    for (let mod = 0; mod < 6; mod++) {
      const files: RawFileChange[] = [];
      for (let f = 0; f < 5; f++) {
        files.push({
          path: `packages/mod-${mod}/src/deep/file-${f}.ts`,
          status: "A",
          additions: 10,
          deletions: 0,
          isBinary: false,
        });
      }
      commits.push(makeAttributedCommit(mod, 1767225600 + mod * 3600, files));
    }

    // Delete only 1 of 5 files in mod-0 -> folded module must emit "M", not "D".
    commits.push(
      makeAttributedCommit(6, 1767260000, [
        {
          path: "packages/mod-0/src/deep/file-0.ts",
          status: "D",
          additions: 0,
          deletions: 10,
          isBinary: false,
        },
      ]),
    );

    // Delete remaining 4 files in mod-0 -> folded module becomes empty and emits "D".
    commits.push(
      makeAttributedCommit(7, 1767270000, [
        { path: "packages/mod-0/src/deep/file-1.ts", status: "D", additions: 0, deletions: 10, isBinary: false },
        { path: "packages/mod-0/src/deep/file-2.ts", status: "D", additions: 0, deletions: 10, isBinary: false },
        { path: "packages/mod-0/src/deep/file-3.ts", status: "D", additions: 0, deletions: 10, isBinary: false },
        { path: "packages/mod-0/src/deep/file-4.ts", status: "D", additions: 0, deletions: 10, isBinary: false },
      ]),
    );

    const tags: GitTag[] = [
      { name: "v0.1.0", commitHash: commits[2].hash, timestamp: commits[2].timestamp },
      { name: "v1.0.0", commitHash: commits[7].hash, timestamp: commits[7].timestamp, message: "Release 1.0" },
      { name: "orphan-tag", commitHash: "ffffffffffffffffffffffffffffffffffffffff", timestamp: 1767280000 },
    ];

    const summary = attributeCommits(commits).summary;
    const payload = compressTimeline(commits, tags, summary, {
      repoName: "monorepo-demo",
      durationSec: 20,
      maxActiveNodes: 12,
    });

    expect(payload.meta.folded).toBe(true);
    expect(payload.meta.foldDepth).toBe(2);
    expect(payload.meta.peakRawNodes).toBe(30);
    expect(payload.meta.peakActiveNodes).toBeLessThanOrEqual(12);
    expect(payload.paths).toContain("packages/mod-0");

    // 5 files created in mod-0 within commit 0 aggregate into 1 folded change with summed additions.
    expect(payload.commits[0].files).toHaveLength(1);
    expect(payload.commits[0].files[0].status).toBe("A");
    expect(payload.commits[0].files[0].additions).toBe(50);

    // Partial delete keeps module alive ("M"); final delete removes module ("D").
    expect(payload.commits[6].files[0].status).toBe("M");
    expect(payload.commits[7].files[0].status).toBe("D");

    // Milestones attach only to in-window commits and preserve order.
    expect(payload.milestones).toHaveLength(2);
    expect(payload.milestones[0].tag).toBe("v0.1.0");
    expect(payload.milestones[0].commitIndex).toBe(2);
    expect(payload.milestones[1].tag).toBe("v1.0.0");
    expect(payload.milestones[1].message).toBe("Release 1.0");
  });

  it("caps extreme flat root repos into __other__ to strictly enforce maxActiveNodes", () => {
    const files: RawFileChange[] = Array.from({ length: 40 }, (_, i) => ({
      path: `flat-file-${i}.txt`,
      status: "A",
      additions: i + 1,
      deletions: 0,
      isBinary: false,
    }));
    const commit = makeAttributedCommit(1, 1767225600, files);
    const payload = compressTimeline([commit], [], attributeCommits([commit]).summary, {
      repoName: "flat-repo",
      maxActiveNodes: 10,
    });

    expect(payload.meta.folded).toBe(true);
    expect(payload.meta.peakActiveNodes).toBeLessThanOrEqual(10);
    expect(payload.paths).toContain("__other__");
  });

  it("handles 10,000 commits and >15,000 raw nodes within performance budget", () => {
    const rawCommits: RawCommit[] = new Array(10_000);
    const baseTs = 1700000000;

    for (let i = 0; i < 10_000; i++) {
      const top = `pkg-${i % 25}`;
      const sub = `mod-${Math.floor(i / 25) % 20}`;
      const isAi = i >= 5000 && i % 2 === 0;
      const hash = i.toString(16).padStart(40, "0");
      rawCommits[i] = {
        hash,
        shortHash: hash.slice(0, 8),
        timestamp: baseTs + i * 1800,
        authorName: "Dev",
        authorEmail: "dev@example.com",
        committerName: "Dev",
        committerEmail: "dev@example.com",
        subject: `commit ${i}`,
        body: "",
        trailers: isAi
          ? [{ key: "Co-Authored-By", value: "Claude Sonnet 4 <noreply@anthropic.com>" }]
          : [],
        files: [
          {
            path: `${top}/${sub}/file-${i}.ts`,
            status: "A",
            additions: 15,
            deletions: 2,
            isBinary: false,
          },
          {
            path: `${top}/${sub}/extra-${i}.ts`,
            status: "A",
            additions: 5,
            deletions: 0,
            isBinary: false,
          },
        ],
      };
    }

    const tags: GitTag[] = [
      { name: "v1.0.0", commitHash: rawCommits[2500].hash, timestamp: rawCommits[2500].timestamp },
      { name: "v2.0.0", commitHash: rawCommits[7500].hash, timestamp: rawCommits[7500].timestamp },
    ];

    const t0 = performance.now();
    const { commits, summary } = attributeCommits(rawCommits);
    const payload = compressTimeline(commits, tags, summary, {
      repoName: "synthetic-10k",
      durationSec: 30,
    });
    const elapsedMs = performance.now() - t0;

    expect(elapsedMs).toBeLessThan(1500);
    expect(payload.commits).toHaveLength(10_000);
    expect(payload.attribution.aiCommits).toBe(2500);
    expect(payload.attribution.aiRatio).toBe(0.25);
    expect(payload.meta.folded).toBe(true);
    expect(payload.meta.peakRawNodes).toBe(20_000);
    expect(payload.meta.peakActiveNodes).toBeLessThanOrEqual(12_000);
    expect(payload.meta.totalFrames).toBe(1800);
    expect(payload.commits[0].t).toBe(0);
    expect(payload.commits[9999].t).toBe(30);
    expect(payload.milestones).toHaveLength(2);
    expect(payload.storyEvents.some((e) => e.kind === "genesis")).toBe(true);
    expect(payload.storyEvents.some((e) => e.kind === "ai-first")).toBe(true);
    expect(payload.storyEvents.some((e) => e.kind === "release")).toBe(true);
    expect(payload.activityBins).toHaveLength(120);
  });
});
