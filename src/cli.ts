#!/usr/bin/env node

import { realpathSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import type { LineStatsMode } from "./git/parser.js";
import { buildRepositoryTimeline } from "./timeline/pipeline.js";

export interface CinemaCliOptions {
  repoPath: string;
  since?: string;
  until?: string;
  maxCommits?: number;
  aiPatterns: string[];
  aspect: "16:9" | "9:16";
  durationSec: number;
  theme: "obsidian" | "cyber-amber" | "nord-frost";
  exportPath?: string;
  jsonOutputPath?: string;
  lineStats: LineStatsMode;
  noWatermark: boolean;
}

export function parseArgs(argv: string[]): CinemaCliOptions | null {
  if (argv.includes("-h") || argv.includes("--help")) {
    printHelp();
    return null;
  }
  if (argv.includes("-v") || argv.includes("--version")) {
    console.log("commit-cinema v0.1.0");
    return null;
  }

  let repoArg = ".";
  const opts: CinemaCliOptions = {
    repoPath: resolve("."),
    aiPatterns: [],
    aspect: "16:9",
    durationSec: 20,
    theme: "obsidian",
    lineStats: "auto",
    noWatermark: false,
  };

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === "--since" && argv[i + 1]) {
      opts.since = argv[++i];
    } else if (arg === "--until" && argv[i + 1]) {
      opts.until = argv[++i];
    } else if (arg === "--max-commits" && argv[i + 1]) {
      const n = Number.parseInt(argv[++i], 10);
      if (Number.isFinite(n) && n > 0) opts.maxCommits = n;
    } else if (arg === "--ai-pattern" && argv[i + 1]) {
      opts.aiPatterns.push(argv[++i]);
    } else if (arg === "--aspect" && argv[i + 1]) {
      const val = argv[++i];
      if (val === "16:9" || val === "9:16") opts.aspect = val;
    } else if (arg === "--duration" && argv[i + 1]) {
      const sec = Number(argv[++i]);
      if (Number.isFinite(sec) && sec > 0) opts.durationSec = sec;
    } else if (arg === "--theme" && argv[i + 1]) {
      const val = argv[++i];
      if (val === "obsidian" || val === "cyber-amber" || val === "nord-frost") {
        opts.theme = val;
      }
    } else if (arg === "--export" && argv[i + 1]) {
      opts.exportPath = resolve(argv[++i]);
    } else if (arg === "--json" && argv[i + 1]) {
      opts.jsonOutputPath = resolve(argv[++i]);
    } else if (arg === "--line-stats") {
      opts.lineStats = "always";
    } else if (arg === "--no-line-stats") {
      opts.lineStats = "never";
    } else if (arg === "--no-watermark") {
      opts.noWatermark = true;
    } else if (!arg.startsWith("-")) {
      repoArg = arg;
    }
  }

  opts.repoPath = resolve(repoArg);
  return opts;
}

function printHelp(): void {
  console.log(`commit-cinema v0.1.0 — Zero-FFmpeg 60fps dark-cinema Git visualizer

Usage:
  commit-cinema [repo-path] [options]

Options:
  --since <date>         Start date filter (e.g. 2026-01-01)
  --until <date>         End date filter
  --max-commits <n>      Limit to the latest N commits
  --ai-pattern <regex>   Custom AI attribution regex (repeatable)
  --aspect <ratio>       Output viewport: 16:9 | 9:16 (default: 16:9)
  --duration <sec>       Target playback duration 10–120s (default: 20)
  --theme <name>         Color theme: obsidian | cyber-amber | nord-frost
  --line-stats           Always compute per-file line additions/deletions
  --no-line-stats        Skip line diff stats for maximum parse speed
  --no-watermark         Hide minimal bottom-right watermark
  --json <file>          Write compact TimelinePayload JSON to file
  --export <file>        Export MP4/WebM directly via WebCodecs
  -v, --version          Show version
  -h, --help             Show help
`);
}

export async function main(argv: string[] = process.argv.slice(2)): Promise<void> {
  const opts = parseArgs(argv);
  if (!opts) return;

  try {
    const result = await buildRepositoryTimeline(opts.repoPath, {
      since: opts.since,
      until: opts.until,
      maxCommits: opts.maxCommits,
      customPatterns: opts.aiPatterns,
      durationSec: opts.durationSec,
      lineStats: opts.lineStats,
    });

    const { payload, elapsedMs, usedLineStats } = result;
    const { meta, attribution, milestones } = payload;
    const aiPct = (attribution.aiRatio * 100).toFixed(1);
    const toolsSummary = Object.entries(attribution.byTool)
      .sort((a, b) => b[1] - a[1])
      .map(([tool, count]) => `${tool}:${count}`)
      .join(", ");

    console.log(
      `[commit-cinema] Parsed ${meta.repoName}: ${attribution.totalCommits} commits, ${milestones.length} tags in ${elapsedMs}ms (${usedLineStats ? "raw+numstat" : "fast-raw"}).`,
    );
    console.log(
      `[commit-cinema] Attribution: Human ${attribution.humanCommits} | AI ${attribution.aiCommits} (${aiPct}%, assisted=${attribution.aiAssistedCommits}, autonomous=${attribution.aiAutonomousCommits})${toolsSummary ? ` [${toolsSummary}]` : ""}`,
    );
    console.log(
      `[commit-cinema] Timeline: ${meta.durationSec}s @ ${meta.fps}fps (${meta.totalFrames} frames), ${payload.paths.length} unique nodes, peak active=${meta.peakActiveNodes}${meta.folded ? ` (folded depth=${meta.foldDepth}, raw peak=${meta.peakRawNodes})` : ""}.`,
    );

    if (opts.jsonOutputPath) {
      writeFileSync(opts.jsonOutputPath, JSON.stringify(payload), "utf8");
      console.log(`[commit-cinema] Wrote timeline JSON to ${opts.jsonOutputPath}`);
    } else {
      console.log(
        `[commit-cinema] Ready (${opts.aspect}, theme=${opts.theme}). WebGL2 cinema preview server lands in Milestone 2.`,
      );
    }
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    console.error(`[commit-cinema] ${message}`);
    process.exitCode = 1;
  }
}

function isDirectExecution(): boolean {
  if (!process.argv[1]) return false;
  try {
    const entry = realpathSync(resolve(process.argv[1]));
    const self = realpathSync(fileURLToPath(import.meta.url));
    return process.platform === "win32"
      ? entry.toLowerCase() === self.toLowerCase()
      : entry === self;
  } catch {
    return false;
  }
}

if (isDirectExecution()) {
  void main();
}
