export type AttributionKind = "human" | "ai-assisted" | "ai-autonomous";

export type FileChangeStatus = "A" | "M" | "D" | "R";

export interface CommitTrailer {
  key: string;
  value: string;
}

export interface RawFileChange {
  path: string;
  previousPath?: string;
  status: FileChangeStatus;
  additions: number;
  deletions: number;
  isBinary: boolean;
}

export interface RawCommit {
  hash: string;
  shortHash: string;
  timestamp: number;
  authorName: string;
  authorEmail: string;
  committerName: string;
  committerEmail: string;
  subject: string;
  body: string;
  trailers: CommitTrailer[];
  files: RawFileChange[];
}

export interface GitTag {
  name: string;
  commitHash: string;
  timestamp: number;
  message?: string;
}

export interface AttributionResult {
  kind: AttributionKind;
  aiTool?: string;
  matchedBy?: string;
}

export interface AttributedCommit extends RawCommit {
  attribution: AttributionResult;
}

export interface DailyAttributionPoint {
  date: string;
  humanCommits: number;
  aiCommits: number;
  cumulativeHuman: number;
  cumulativeAi: number;
  cumulativeAiRatio: number;
}

export interface AttributionSummary {
  totalCommits: number;
  humanCommits: number;
  aiAssistedCommits: number;
  aiAutonomousCommits: number;
  aiCommits: number;
  aiRatio: number;
  byTool: Record<string, number>;
  dailyCurve: DailyAttributionPoint[];
}

export interface TimelineFileChange {
  pathId: number;
  prevPathId?: number;
  status: FileChangeStatus;
  additions: number;
  deletions: number;
  isBinary?: boolean;
}

export interface TimelineCommit {
  hash: string;
  ts: number;
  /** Mapped playback timestamp in seconds within [0, durationSec]. */
  t: number;
  /** Deterministic 60fps frame index for frame-accurate preview and export. */
  frame: number;
  authorId: number;
  kind: AttributionKind;
  aiTool?: string;
  subject: string;
  files: TimelineFileChange[];
  cumHuman: number;
  cumAi: number;
}

export interface TimelineMilestone {
  tag: string;
  commitHash: string;
  commitIndex: number;
  ts: number;
  t: number;
  frame: number;
  message?: string;
}

export interface TimelineMeta {
  repoName: string;
  durationSec: number;
  fps: number;
  totalFrames: number;
  startTs: number;
  endTs: number;
  folded: boolean;
  foldDepth: number | null;
  maxActiveNodes: number;
  peakActiveNodes: number;
  peakRawNodes: number;
  totalFilesTouched: number;
}

export interface TimelinePayload {
  version: 1;
  meta: TimelineMeta;
  authors: string[];
  paths: string[];
  commits: TimelineCommit[];
  milestones: TimelineMilestone[];
  attribution: AttributionSummary;
}
