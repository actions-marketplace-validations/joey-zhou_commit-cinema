#!/usr/bin/env node

import { resolve } from "node:path";
import { existsSync } from "node:fs";

export interface CinemaCliOptions {
  repoPath: string;
  since?: string;
  until?: string;
  aspect: "16:9" | "9:16";
  durationSec: number;
  theme: "obsidian" | "cyber-amber" | "nord-frost";
  exportPath?: string;
}

function parseArgs(argv: string[]): CinemaCliOptions | null {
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
    aspect: "16:9",
    durationSec: 20,
    theme: "obsidian",
  };

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === "--since" && argv[i + 1]) {
      opts.since = argv[++i];
    } else if (arg === "--until" && argv[i + 1]) {
      opts.until = argv[++i];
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
  --since <date>       Start date filter (e.g. 2026-01-01)
  --until <date>       End date filter
  --aspect <ratio>     Output viewport: 16:9 | 9:16 (default: 16:9)
  --duration <sec>     Target playback duration in seconds (default: 20)
  --theme <name>       Color theme: obsidian | cyber-amber | nord-frost
  --export <file>      Export MP4/WebM directly via WebCodecs
  -v, --version        Show version
  -h, --help           Show help
`);
}

export async function main(argv: string[] = process.argv.slice(2)): Promise<void> {
  const opts = parseArgs(argv);
  if (!opts) return;

  if (!existsSync(resolve(opts.repoPath, ".git"))) {
    console.error(`[commit-cinema] Not a Git repository: ${opts.repoPath}`);
    process.exitCode = 1;
    return;
  }

  console.log(
    `[commit-cinema] Initialized for ${opts.repoPath} (${opts.aspect}, ${opts.durationSec}s, theme=${opts.theme}).`,
  );
  console.log("[commit-cinema] Core Git streamer & WebGL2 cinema renderer coming in M1–M2.");
}

main();
