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

export type AspectRatio = "16:9" | "9:16";

export type CinemaTheme = "obsidian" | "cyber-amber" | "nord-frost";

export interface CinemaViewConfig {
  aspect: AspectRatio;
  theme: CinemaTheme;
  noWatermark: boolean;
  /** True when CLI launched with --export <path> so browser can POST final video bytes back to loopback server. */
  serverExportEnabled: boolean;
  serverExportFilename?: string;
  serverExportFormat?: "mp4" | "webm" | "gif" | "png";
}

export type StoryEventKind =
  | "genesis"
  | "release"
  | "module-born"
  | "ai-first"
  | "surge";

export interface StoryMilestone {
  kind: StoryEventKind;
  badge: string;
  title: string;
  detail: string;
  /** Optional module path to spotlight on the constellation map when this event fires. */
  modulePath?: string;
  commitIndex: number;
  commitHash: string;
  ts: number;
  t: number;
  frame: number;
}

export interface ActivityBin {
  /** Normalized progress along timeline [0..1]. */
  progress: number;
  humanCommits: number;
  aiCommits: number;
  filesTouched: number;
}

export interface TimelinePayload {
  version: 1;
  meta: TimelineMeta;
  authors: string[];
  paths: string[];
  commits: TimelineCommit[];
  milestones: TimelineMilestone[];
  storyEvents: StoryMilestone[];
  activityBins: ActivityBin[];
  attribution: AttributionSummary;
}

export interface TimelineApiResponse {
  config: CinemaViewConfig;
  timeline: TimelinePayload;
}
