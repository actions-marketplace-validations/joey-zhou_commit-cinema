import { basename } from "node:path";
import {
  classifyCommit,
  compileCustomPatterns,
  type AttributionOptions,
} from "../git/attribution.js";
import {
  parseGitTags,
  resolveGitRepoRoot,
  streamGitCommits,
  type GitParseOptions,
} from "../git/parser.js";
import {
  compressTimeline,
  type CompressTimelineOptions,
} from "./compressor.js";
import type {
  AttributedCommit,
  AttributionSummary,
  DailyAttributionPoint,
  TimelinePayload,
} from "../types.js";

export interface BuildTimelineOptions
  extends Omit<GitParseOptions, "keepBody">,
    AttributionOptions,
    Omit<CompressTimelineOptions, "repoName"> {}

export interface BuildTimelineResult {
  repoRoot: string;
  payload: TimelinePayload;
  elapsedMs: number;
  usedLineStats: boolean;
}

function toUtcDateString(unixSeconds: number): string {
  const date = new Date(unixSeconds * 1000);
  const y = date.getUTCFullYear();
  const m = String(date.getUTCMonth() + 1).padStart(2, "0");
  const d = String(date.getUTCDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

/**
 * End-to-end streaming pipeline: stream git log -> classify Human/AI on the fly
 * (discarding commit bodies immediately to keep memory low) -> compress timeline payload.
 */
export async function buildRepositoryTimeline(
  repoPath: string,
  options: BuildTimelineOptions = {},
): Promise<BuildTimelineResult> {
  const t0 = performance.now();
  const repoRoot = await resolveGitRepoRoot(repoPath);
  const repoName = basename(repoRoot).replace(/\.git$/i, "") || "repository";
  const compiledPatterns = compileCustomPatterns(options.customPatterns);

  const tagsPromise = parseGitTags(repoRoot);
  const attributedCommits: AttributedCommit[] = [];

  let humanCommits = 0;
  let aiAssistedCommits = 0;
  let aiAutonomousCommits = 0;
  const byTool: Record<string, number> = {};
  const dailyBuckets = new Map<string, { human: number; ai: number }>();

  // Keep body per streamed commit so attribution can inspect message signatures, then release it immediately.
  const gen = streamGitCommits(repoRoot, {
    since: options.since,
    until: options.until,
    author: options.author,
    branch: options.branch,
    maxCommits: options.maxCommits,
    lineStats: options.lineStats,
    detectRenames: options.detectRenames,
    keepBody: true,
  });

  let usedLineStats = false;
  try {
    while (true) {
      const step = await gen.next();
      if (step.done) {
        usedLineStats = step.value.usedLineStats;
        break;
      }

      const commit = step.value;
      const attribution = classifyCommit(commit, compiledPatterns);
      commit.body = "";
      attributedCommits.push({ ...commit, attribution });

      const dayKey = toUtcDateString(commit.timestamp);
      let bucket = dailyBuckets.get(dayKey);
      if (!bucket) {
        bucket = { human: 0, ai: 0 };
        dailyBuckets.set(dayKey, bucket);
      }

      if (attribution.kind === "human") {
        humanCommits++;
        bucket.human++;
      } else {
        if (attribution.kind === "ai-assisted") {
          aiAssistedCommits++;
        } else {
          aiAutonomousCommits++;
        }
        bucket.ai++;
        const toolName = attribution.aiTool ?? "AI";
        byTool[toolName] = (byTool[toolName] ?? 0) + 1;
      }
    }
  } catch (err) {
    await tagsPromise.catch(() => []);
    throw err;
  }

  const sortedDates = Array.from(dailyBuckets.keys()).sort();
  const dailyCurve: DailyAttributionPoint[] = [];
  let cumulativeHuman = 0;
  let cumulativeAi = 0;
  for (const date of sortedDates) {
    const bucket = dailyBuckets.get(date)!;
    cumulativeHuman += bucket.human;
    cumulativeAi += bucket.ai;
    const totalSoFar = cumulativeHuman + cumulativeAi;
    dailyCurve.push({
      date,
      humanCommits: bucket.human,
      aiCommits: bucket.ai,
      cumulativeHuman,
      cumulativeAi,
      cumulativeAiRatio: totalSoFar > 0 ? Number((cumulativeAi / totalSoFar).toFixed(4)) : 0,
    });
  }

  const totalCommits = attributedCommits.length;
  const aiCommits = aiAssistedCommits + aiAutonomousCommits;
  const summary: AttributionSummary = {
    totalCommits,
    humanCommits,
    aiAssistedCommits,
    aiAutonomousCommits,
    aiCommits,
    aiRatio: totalCommits > 0 ? Number((aiCommits / totalCommits).toFixed(4)) : 0,
    byTool,
    dailyCurve,
  };

  const tags = await tagsPromise;
  const payload = compressTimeline(attributedCommits, tags, summary, {
    repoName,
    durationSec: options.durationSec,
    fps: options.fps,
    maxActiveNodes: options.maxActiveNodes,
    maxSingleGapRatio: options.maxSingleGapRatio,
    clampDuration: options.clampDuration,
  });

  return {
    repoRoot,
    payload,
    elapsedMs: Number((performance.now() - t0).toFixed(1)),
    usedLineStats,
  };
}
