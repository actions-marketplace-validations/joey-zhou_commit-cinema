#!/usr/bin/env node

import { existsSync, mkdirSync, realpathSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import type { LineStatsMode } from "./git/parser.js";
import {
  openInBrowser,
  resolveDefaultStaticDir,
  startDevServer,
} from "./server/devServer.js";
import {
  findLocalChromiumBrowser,
  launchHeadlessExportBrowser,
  type HeadlessSession,
} from "./server/headlessExport.js";
import { buildRepositoryTimeline } from "./timeline/pipeline.js";
import type { AspectRatio, CinemaTheme } from "./types.js";

export interface CinemaCliOptions {
  repoPath: string;
  since?: string;
  until?: string;
  author?: string;
  branch?: string;
  maxCommits?: number;
  aiPatterns: string[];
  aspect: AspectRatio;
  durationSec: number;
  theme: CinemaTheme;
  exportPath?: string;
  jsonOutputPath?: string;
  lineStats: LineStatsMode;
  detectRenames: boolean;
  noWatermark: boolean;
  noOpen: boolean;
  noServe: boolean;
  noHeadless: boolean;
  port: number;
}

export function parseArgs(argv: string[]): CinemaCliOptions | null {
  if (argv.includes("-h") || argv.includes("--help")) {
    printHelp();
    return null;
  }
  if (argv.includes("-v") || argv.includes("--version")) {
    console.log("commit-cinema v0.2.0");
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
    detectRenames: true,
    noWatermark: false,
    noOpen: false,
    noServe: false,
    noHeadless: false,
    port: 0,
  };

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === "--since" && argv[i + 1]) {
      opts.since = argv[++i];
    } else if (arg === "--until" && argv[i + 1]) {
      opts.until = argv[++i];
    } else if (arg === "--author" && argv[i + 1]) {
      opts.author = argv[++i];
    } else if (arg === "--branch" && argv[i + 1]) {
      opts.branch = argv[++i];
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
    } else if (arg === "--port" && argv[i + 1]) {
      const p = Number.parseInt(argv[++i], 10);
      if (Number.isFinite(p) && p >= 0 && p <= 65535) opts.port = p;
    } else if (arg === "--line-stats") {
      opts.lineStats = "always";
    } else if (arg === "--no-line-stats") {
      opts.lineStats = "never";
    } else if (arg === "--no-renames") {
      opts.detectRenames = false;
    } else if (arg === "--no-watermark") {
      opts.noWatermark = true;
    } else if (arg === "--no-open") {
      opts.noOpen = true;
    } else if (arg === "--no-serve") {
      opts.noServe = true;
    } else if (arg === "--no-headless") {
      opts.noHeadless = true;
    } else if (!arg.startsWith("-")) {
      repoArg = arg;
    }
  }

  opts.repoPath = resolve(repoArg);
  return opts;
}

function printHelp(): void {
  console.log(`commit-cinema v0.2.0 — Zero-FFmpeg 60fps dark-cinema Git visualizer

Usage:
  commit-cinema [repo-path] [options]

Options:
  --since <date>         Start date filter (e.g. 2026-01-01)
  --until <date>         End date filter
  --author <pattern>     Filter commits by author name or email (case-insensitive regex)
  --branch <ref>         Git branch or ref to visualize (default: HEAD)
  --max-commits <n>      Limit to the latest N commits
  --ai-pattern <regex>   Custom AI attribution regex (repeatable)
  --aspect <ratio>       Output viewport: 16:9 | 9:16 (default: 16:9)
  --duration <sec>       Target playback duration 10–120s (default: 20)
  --theme <name>         Color theme: obsidian | cyber-amber | nord-frost
  --line-stats           Always compute per-file line additions/deletions
  --no-line-stats        Skip line diff stats for maximum parse speed
  --no-renames           Skip rename detection for ultra-large repos
  --no-watermark         Hide minimal bottom-right watermark
  --port <n>             Local preview port on 127.0.0.1 (default: random)
  --no-open              Start local preview server without launching browser
  --no-serve             Parse and print stats only without starting server
  --no-headless          Open visible browser instead of headless Chrome/Edge for --export
  --json <file>          Write compact TimelinePayload JSON and exit
  --export <file>        Export MP4, WebM, GIF, or PNG poster directly (zero FFmpeg)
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
      author: opts.author,
      branch: opts.branch,
      maxCommits: opts.maxCommits,
      customPatterns: opts.aiPatterns,
      durationSec: opts.durationSec,
      lineStats: opts.lineStats,
      detectRenames: opts.detectRenames,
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

    if (process.env.GITHUB_ACTIONS === "true" && attribution.totalCommits <= 1) {
      console.log(
        '[commit-cinema] Tip: Only <=1 commit found. In GitHub Actions, set "fetch-depth: 0" on actions/checkout to load full Git history.',
      );
    }

    if (opts.jsonOutputPath) {
      mkdirSync(dirname(opts.jsonOutputPath), { recursive: true });
      writeFileSync(opts.jsonOutputPath, JSON.stringify(payload), "utf8");
      console.log(`[commit-cinema] Wrote timeline JSON to ${opts.jsonOutputPath}`);
      return;
    }

    if (opts.noServe) {
      return;
    }

    const staticDir = resolveDefaultStaticDir();
    if (!existsSync(resolve(staticDir, "index.html"))) {
      console.error(
        `[commit-cinema] Client renderer bundle not found at ${staticDir}. Run "npm run build" first.`,
      );
      process.exitCode = 1;
      return;
    }

    const isAutoExport = Boolean(opts.exportPath);
    let resolveExit!: () => void;
    const waitForShutdown = new Promise<void>((r) => {
      resolveExit = r;
    });

    let headlessSession: HeadlessSession | null = null;
    let exportWatchdog: NodeJS.Timeout | null = null;
    let lastLoggedPercent = -10;
    const exportStartMs = performance.now();

    const finishAndClose = async (closeServerFn: () => Promise<void>): Promise<void> => {
      if (exportWatchdog) {
        clearTimeout(exportWatchdog);
        exportWatchdog = null;
      }
      if (headlessSession) {
        await headlessSession.cleanup();
        headlessSession = null;
      }
      await closeServerFn();
      resolveExit();
    };

    const running = await startDevServer({
      timeline: payload,
      viewConfig: {
        aspect: opts.aspect,
        theme: opts.theme,
        noWatermark: opts.noWatermark,
      },
      staticDir,
      port: opts.port,
      exportPath: opts.exportPath,
      // Auto-exit when the browser closes during interactive launches; stay alive under --no-open / auto-export.
      autoShutdownOnClose: !opts.noOpen && !isAutoExport,
      onExportProgress: ({ percent, frame, totalFrames }) => {
        if (percent >= lastLoggedPercent + 10 || percent === 100) {
          lastLoggedPercent = percent;
          console.log(`[commit-cinema] Exporting: ${percent}% (${frame}/${totalFrames} frames)`);
        }
      },
      onExportSaved: ({ path, bytes, codec, format }) => {
        const mb = (bytes / (1024 * 1024)).toFixed(2);
        const sec = ((performance.now() - exportStartMs) / 1000).toFixed(1);
        const codecInfo = codec ? ` [${format ?? ""}/${codec}]` : "";
        console.log(`[commit-cinema] Export saved to ${path} (${mb} MB${codecInfo}) in ${sec}s.`);
        if (isAutoExport) {
          void finishAndClose(running.close);
        }
      },
      onExportError: (errMsg) => {
        console.error(`[commit-cinema] Export failed: ${errMsg}`);
        process.exitCode = 1;
        if (isAutoExport) {
          void finishAndClose(running.close);
        }
      },
      onAutoShutdown: () => {
        console.log("[commit-cinema] Preview tab closed — shutting down cleanly.");
        resolveExit();
      },
    });

    const shutdownOnSignal = (): void => {
      process.off("SIGINT", shutdownOnSignal);
      process.off("SIGTERM", shutdownOnSignal);
      console.log("\n[commit-cinema] Stopping local preview server…");
      void finishAndClose(running.close);
    };
    process.on("SIGINT", shutdownOnSignal);
    process.on("SIGTERM", shutdownOnSignal);

    if (isAutoExport) {
      const exportUrl = `${running.url}/?autoExport=1`;
      const localBrowser = opts.noHeadless ? null : findLocalChromiumBrowser();

      if (localBrowser && !opts.noOpen) {
        console.log(
          `[commit-cinema] Headless export started (${opts.aspect}, theme=${opts.theme}) via ${localBrowser}…`,
        );
        headlessSession = launchHeadlessExportBrowser(localBrowser, exportUrl);
        headlessSession.child.once("error", (err) => {
          console.error(`[commit-cinema] Failed to launch headless browser: ${err.message}`);
          process.exitCode = 1;
          void finishAndClose(running.close);
        });
        exportWatchdog = setTimeout(() => {
          const tail = headlessSession?.getStderrTail();
          console.error(
            `[commit-cinema] Headless export timed out after 180s.${tail ? `\nBrowser stderr:\n${tail}` : ""}`,
          );
          process.exitCode = 1;
          void finishAndClose(running.close);
        }, 180_000);
        exportWatchdog.unref();
      } else {
        console.log(
          `[commit-cinema] Auto-export ready at ${exportUrl} (${opts.aspect}, theme=${opts.theme}).`,
        );
        if (!opts.noOpen) {
          openInBrowser(exportUrl);
        }
      }
    } else {
      console.log(
        `[commit-cinema] Preview live at ${running.url} (${opts.aspect}, theme=${opts.theme}, loopback-only). Press Ctrl+C to stop.`,
      );
      if (!opts.noOpen) {
        openInBrowser(running.url);
      }
    }

    await waitForShutdown;
    process.off("SIGINT", shutdownOnSignal);
    process.off("SIGTERM", shutdownOnSignal);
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
