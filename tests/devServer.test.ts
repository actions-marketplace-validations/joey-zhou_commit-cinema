import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { startDevServer } from "../src/server/devServer.js";
import type { TimelineApiResponse, TimelinePayload } from "../src/types.js";

function makeMinimalTimeline(): TimelinePayload {
  return {
    version: 1,
    meta: {
      repoName: "loopback-test",
      durationSec: 10,
      fps: 60,
      totalFrames: 600,
      startTs: 1767225600,
      endTs: 1767225600,
      folded: false,
      foldDepth: null,
      maxActiveNodes: 12000,
      peakActiveNodes: 1,
      peakRawNodes: 1,
      totalFilesTouched: 1,
    },
    authors: ["JoeyZhou"],
    paths: ["src/index.ts"],
    commits: [
      {
        hash: "12345678",
        ts: 1767225600,
        t: 0,
        frame: 0,
        authorId: 0,
        kind: "human",
        subject: "init",
        files: [{ pathId: 0, status: "A", additions: 10, deletions: 0 }],
        cumHuman: 1,
        cumAi: 0,
      },
    ],
    milestones: [],
    storyEvents: [],
    activityBins: [],
    attribution: {
      totalCommits: 1,
      humanCommits: 1,
      aiAssistedCommits: 0,
      aiAutonomousCommits: 0,
      aiCommits: 0,
      aiRatio: 0,
      byTool: {},
      dailyCurve: [
        {
          date: "2026-01-01",
          humanCommits: 1,
          aiCommits: 0,
          cumulativeHuman: 1,
          cumulativeAi: 0,
          cumulativeAiRatio: 0,
        },
      ],
    },
  };
}

describe("Loopback Dev Server", () => {
  it("binds exclusively to 127.0.0.1 ephemeral port, serves static + timeline API, and blocks traversal/disabled export", async () => {
    const dir = mkdtempSync(join(tmpdir(), "cc-server-test-"));
    writeFileSync(join(dir, "index.html"), "<!doctype html><html><body>ok</body></html>", "utf8");

    const srv = await startDevServer({
      timeline: makeMinimalTimeline(),
      viewConfig: { aspect: "16:9", theme: "obsidian", noWatermark: false },
      staticDir: dir,
      autoShutdownOnClose: false,
    });

    try {
      expect(srv.host).toBe("127.0.0.1");
      expect(srv.port).toBeGreaterThan(0);

      const indexRes = await fetch(`${srv.url}/`);
      expect(indexRes.status).toBe(200);
      expect(await indexRes.text()).toContain("<body>ok</body>");

      const apiRes = await fetch(`${srv.url}/api/timeline`);
      expect(apiRes.status).toBe(200);
      const data = (await apiRes.json()) as TimelineApiResponse;
      expect(data.timeline.meta.repoName).toBe("loopback-test");
      expect(data.config.serverExportEnabled).toBe(false);

      // Encoded directory traversal must be blocked.
      const travRes = await fetch(`${srv.url}/%2e%2e/package.json`);
      expect([403, 404]).toContain(travRes.status);

      // Export endpoint must reject uploads when --export was not configured.
      const exportDenied = await fetch(`${srv.url}/api/export`, {
        method: "POST",
        body: new Uint8Array([1, 2, 3]),
      });
      expect(exportDenied.status).toBe(403);
    } finally {
      await srv.close();
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("streams POST /api/export bytes to the locked CLI export path when configured", async () => {
    const dir = mkdtempSync(join(tmpdir(), "cc-server-export-"));
    const exportTarget = join(dir, "out", "demo.mp4");
    writeFileSync(join(dir, "index.html"), "ok", "utf8");

    let savedBytes = 0;
    const srv = await startDevServer({
      timeline: makeMinimalTimeline(),
      viewConfig: { aspect: "9:16", theme: "cyber-amber", noWatermark: true },
      staticDir: dir,
      exportPath: exportTarget,
      autoShutdownOnClose: false,
      onExportSaved: ({ bytes }) => {
        savedBytes = bytes;
      },
    });

    try {
      const fakeVideo = Buffer.from("00000018ftypmp42-commit-cinema-test", "utf8");
      const res = await fetch(`${srv.url}/api/export`, {
        method: "POST",
        body: fakeVideo,
      });
      expect(res.status).toBe(200);
      const json = (await res.json()) as { ok: boolean; bytes: number };
      expect(json.ok).toBe(true);
      expect(json.bytes).toBe(fakeVideo.length);
      expect(savedBytes).toBe(fakeVideo.length);
      expect(readFileSync(exportTarget).equals(fakeVideo)).toBe(true);
    } finally {
      await srv.close();
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
