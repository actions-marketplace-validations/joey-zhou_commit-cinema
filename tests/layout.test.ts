import { describe, expect, it } from "vitest";
import { attributeCommits } from "../src/git/attribution.js";
import { CinemaSimulation } from "../src/renderer/layout.js";
import { compressTimeline } from "../src/timeline/compressor.js";
import type { GitTag, RawCommit, TimelinePayload } from "../src/types.js";

function buildSamplePayload(): TimelinePayload {
  const baseTs = 1767225600;
  const raw: RawCommit[] = [
    {
      hash: "1".repeat(40),
      shortHash: "11111111",
      timestamp: baseTs,
      authorName: "Alice",
      authorEmail: "alice@example.com",
      committerName: "Alice",
      committerEmail: "alice@example.com",
      subject: "feat: bootstrap core engine",
      body: "",
      trailers: [],
      files: [
        { path: "src/core/engine.ts", status: "A", additions: 120, deletions: 0, isBinary: false },
        { path: "src/core/math.ts", status: "A", additions: 60, deletions: 0, isBinary: false },
        { path: "docs/readme.md", status: "A", additions: 30, deletions: 0, isBinary: false },
      ],
    },
    {
      hash: "2".repeat(40),
      shortHash: "22222222",
      timestamp: baseTs + 3600,
      authorName: "Alice",
      authorEmail: "alice@example.com",
      committerName: "Alice",
      committerEmail: "alice@example.com",
      subject: "feat: add WebGL shaders",
      body: "",
      trailers: [{ key: "Co-Authored-By", value: "Claude Opus 4 <noreply@anthropic.com>" }],
      files: [
        { path: "src/render/shader.glsl", status: "A", additions: 90, deletions: 0, isBinary: false },
        { path: "src/core/engine.ts", status: "M", additions: 25, deletions: 4, isBinary: false },
      ],
    },
    {
      hash: "3".repeat(40),
      shortHash: "33333333",
      timestamp: baseTs + 7200,
      authorName: "Bob",
      authorEmail: "bob@example.com",
      committerName: "Bob",
      committerEmail: "bob@example.com",
      subject: "refactor: move readme and remove math",
      body: "",
      trailers: [],
      files: [
        {
          path: "notes/guide.md",
          previousPath: "docs/readme.md",
          status: "R",
          additions: 2,
          deletions: 1,
          isBinary: false,
        },
        { path: "src/core/math.ts", status: "D", additions: 0, deletions: 60, isBinary: false },
      ],
    },
  ];

  const tags: GitTag[] = [
    { name: "v1.0.0", commitHash: raw[1].hash, timestamp: raw[1].timestamp, message: "Shader milestone" },
  ];

  const { commits, summary } = attributeCommits(raw);
  return compressTimeline(commits, tags, summary, {
    repoName: "sample-cinema",
    durationSec: 10,
    fps: 60,
    clampDuration: false,
  });
}

describe("CinemaSimulation Deterministic Fixed-Timestep Layout", () => {
  it("produces bit-identical node positions, beams, and camera across repeated runs and seeks", () => {
    const payload = buildSamplePayload();
    const simA = new CinemaSimulation(payload, "16:9");
    const simB = new CinemaSimulation(payload, "16:9");

    const targetFrame = 420;
    for (let f = 0; f <= targetFrame; f++) {
      simA.stepFrame();
    }

    // Exercise forward and backward seek on simB, then land on the exact same targetFrame.
    simB.seekToFrame(550);
    simB.seekToFrame(120);
    simB.seekToFrame(targetFrame);

    expect(simA.getSnapshot()).toEqual(simB.getSnapshot());
    expect(simA.activeNodeIds).toEqual(simB.activeNodeIds);
    expect(simA.nodes.map((n) => [n.path, n.x, n.y, n.alpha, n.pulse])).toEqual(
      simB.nodes.map((n) => [n.path, n.x, n.y, n.alpha, n.pulse]),
    );
  });

  it("handles file creation, rename migration, smooth deletion fade-out, AI beam emission, and tag cards", () => {
    const payload = buildSamplePayload();
    const sim = new CinemaSimulation(payload, "16:9");

    // Step past commit 0 (frame 0)
    const snap0 = sim.stepFrame();
    expect(snap0.activeFiles).toBe(3);
    expect(snap0.cumHuman).toBe(1);
    expect(sim.beams.length).toBeGreaterThan(0);
    expect(sim.beams[0].kind).toBe("human");

    // Jump to commit 1 (first AI commit -> triggers AI ERA BEGINS story milestone)
    const c1Frame = payload.commits[1].frame;
    const snap1 = sim.seekToFrame(c1Frame);
    expect(snap1.cumAi).toBe(1);
    expect(snap1.aiByTool).toEqual({ Claude: 1 });
    expect(snap1.activeMilestone?.kind).toBe("ai-first");
    expect(snap1.activeMilestone?.badge).toBe("AI ERA BEGINS");
    expect(snap1.modules.some((m) => m.key === "src" && m.activeFiles > 0)).toBe(true);
    expect(sim.beams.some((b) => b.kind === "ai-assisted")).toBe(true);

    // Jump to commit 2 (rename docs/readme.md -> notes/guide.md, delete src/core/math.ts)
    const c2Frame = payload.commits[2].frame;
    sim.seekToFrame(c2Frame);
    const dyingMath = sim.nodes.find((n) => n.path === "src/core/math.ts");
    expect(dyingMath?.dying).toBe(true);

    // Step 45 frames (~0.75s) so deleted file and emptied old directory finish smooth fade-out.
    for (let i = 0; i < 45; i++) {
      sim.stepFrame();
    }
    expect(dyingMath?.alive).toBe(false);
    const oldDocsDir = sim.nodes.find((n) => n.path === "docs");
    expect(oldDocsDir?.alive).toBe(false);
    const renamedFile = sim.nodes.find((n) => n.path === "notes/guide.md");
    expect(renamedFile?.alive).toBe(true);
    expect(sim.getSnapshot().activeFiles).toBe(3);
  });

  it("adapts auto-camera framing for 9:16 portrait safe zones and stays fast with 2,500+ active nodes", () => {
    const raw: RawCommit[] = [];
    const baseTs = 1767225600;
    // 50 commits x 50 files = 2,500 active files across 25 directories.
    for (let c = 0; c < 50; c++) {
      const files = Array.from({ length: 50 }, (_, j) => ({
        path: `mod-${(c * 50 + j) % 25}/sub-${j % 5}/file-${c}-${j}.ts`,
        status: "A" as const,
        additions: 10,
        deletions: 0,
        isBinary: false,
      }));
      raw.push({
        hash: (c + 1).toString(16).padStart(40, "0"),
        shortHash: (c + 1).toString(16).padStart(8, "0"),
        timestamp: baseTs + c * 600,
        authorName: "Dev",
        authorEmail: "dev@example.com",
        committerName: "Dev",
        committerEmail: "dev@example.com",
        subject: `batch ${c}`,
        body: "",
        trailers: c % 3 === 0 ? [{ key: "Co-Authored-By", value: "Cursor <cursoragent@cursor.com>" }] : [],
        files,
      });
    }

    const { commits, summary } = attributeCommits(raw);
    const payload = compressTimeline(commits, [], summary, {
      repoName: "perf-2500",
      durationSec: 10,
      fps: 60,
      clampDuration: false,
    });

    const simLandscape = new CinemaSimulation(payload, "16:9");
    const simPortrait = new CinemaSimulation(payload, "9:16");

    // Warm up to the final frame (all 2,500 files active), then measure 60 consecutive 60fps simulation ticks.
    simLandscape.seekToFrame(599);
    simPortrait.seekToFrame(599);
    expect(simLandscape.getSnapshot().activeFiles).toBe(2500);

    const t0 = performance.now();
    for (let i = 0; i < 60; i++) {
      simLandscape.stepFrame();
    }
    const avgMsPerFrame = (performance.now() - t0) / 60;
    expect(avgMsPerFrame).toBeLessThan(8);

    // Portrait framing zooms out vertically to keep full horizontal galaxy span inside 9:16 bounds.
    expect(simPortrait.getSnapshot().camera.halfExtentY).toBeGreaterThan(
      simLandscape.getSnapshot().camera.halfExtentY,
    );
  });
});
