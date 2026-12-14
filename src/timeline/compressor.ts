import type {
  ActivityBin,
  AttributedCommit,
  AttributionSummary,
  GitTag,
  RawFileChange,
  StoryMilestone,
  TimelineCommit,
  TimelineFileChange,
  TimelineMilestone,
  TimelinePayload,
} from "../types.js";

export const DEFAULT_DURATION_SEC = 20;
export const MIN_DURATION_SEC = 10;
export const MAX_DURATION_SEC = 120;
export const DEFAULT_FPS = 60;
export const DEFAULT_MAX_ACTIVE_NODES = 12_000;

const IDLE_THRESHOLD_SEC = 3 * 24 * 3600; // Gaps > 3 days enter saturated idle-compression segment.
const HOUR_SEC = 3600;
const DAY_SEC = 86400;
const ACTIVE_GAP_SCALE = 0.45;
const IDLE_GAP_SLOPE = 0.28;
const MAX_GAP_WEIGHT = 4.0;
const TAG_BREATHING_WEIGHT = 0.6;
const MAX_SUBJECT_LENGTH = 160;
const FOLD_CANDIDATE_DEPTHS = [2, 1] as const;
const ACTIVITY_BIN_COUNT = 120;

/**
 * Determine the meaningful module key for each file path.
 * If one wrapper directory (like `src/` or `main/`) owns >55% of files and contains multiple subdirectories,
 * promote its immediate children (e.g. `main/boards`, `main/audio`) into top-level architectural modules.
 */
export function resolveDominantModulePrefix(paths: readonly string[]): string | null {
  if (paths.length < 12) return null;
  const topCounts = new Map<string, number>();
  const secondLevelByTop = new Map<string, Set<string>>();

  for (const p of paths) {
    const clean = normalizePath(p);
    const parts = clean.split("/");
    if (parts.length < 2) continue;
    const top = parts[0];
    topCounts.set(top, (topCounts.get(top) ?? 0) + 1);
    if (parts.length >= 3) {
      let subs = secondLevelByTop.get(top);
      if (!subs) {
        subs = new Set();
        secondLevelByTop.set(top, subs);
      }
      subs.add(parts[1]);
    }
  }

  let bestTop: string | null = null;
  let bestCount = 0;
  for (const [top, count] of topCounts) {
    if (count > bestCount) {
      bestTop = top;
      bestCount = count;
    }
  }

  if (
    bestTop &&
    bestCount / paths.length >= 0.55 &&
    (secondLevelByTop.get(bestTop)?.size ?? 0) >= 3
  ) {
    return bestTop;
  }
  return null;
}

export function extractModuleKey(rawPath: string, dominantPrefix: string | null): string {
  const clean = normalizePath(rawPath);
  const parts = clean.split("/");
  if (parts.length <= 1) return "(root)";
  if (dominantPrefix && parts[0] === dominantPrefix && parts.length >= 3) {
    return `${parts[0]}/${parts[1]}`;
  }
  return parts[0];
}

function buildActivityBins(
  commits: readonly TimelineCommit[],
  totalFrames: number,
): ActivityBin[] {
  const bins: ActivityBin[] = Array.from({ length: ACTIVITY_BIN_COUNT }, (_, idx) => ({
    progress: ACTIVITY_BIN_COUNT > 1 ? idx / (ACTIVITY_BIN_COUNT - 1) : 0,
    humanCommits: 0,
    aiCommits: 0,
    filesTouched: 0,
  }));
  const maxFrame = Math.max(1, totalFrames - 1);

  for (const c of commits) {
    const idx = Math.min(
      ACTIVITY_BIN_COUNT - 1,
      Math.max(0, Math.floor((c.frame / maxFrame) * (ACTIVITY_BIN_COUNT - 1))),
    );
    const bin = bins[idx];
    if (c.kind === "human") {
      bin.humanCommits++;
    } else {
      bin.aiCommits++;
    }
    bin.filesTouched += c.files.length;
  }

  return bins;
}

function semverImportance(tagName: string): number {
  const m = /^v?(\d+)\.(\d+)(?:\.(\d+))?$/.exec(tagName.trim());
  if (!m) return 0;
  if (m[2] === "0" && (!m[3] || m[3] === "0")) return 2; // Major release (v1.0.0, v2.0.0)
  if (!m[3] || m[3] === "0") return 1; // Minor release (v1.5.0)
  return 0;
}

function curateStoryMilestones(
  commits: readonly TimelineCommit[],
  paths: readonly string[],
  milestones: readonly TimelineMilestone[],
  totalFrames: number,
): StoryMilestone[] {
  if (commits.length === 0) return [];

  const dominantPrefix = resolveDominantModulePrefix(paths);
  const candidates: Array<StoryMilestone & { priority: number }> = [];

  // 1. Genesis milestone at commit 0 (mark AI-native if commit 0 itself was AI-authored).
  const first = commits[0];
  const isAiNativeGenesis = first.kind !== "human";
  candidates.push({
    kind: "genesis",
    badge: isAiNativeGenesis ? "GENESIS · AI" : "GENESIS",
    title: isAiNativeGenesis ? `AI-Native Start (${first.aiTool ?? "AI"})` : "Repository Created",
    detail: first.subject || `Initial commit (${first.files.length} files)`,
    commitIndex: 0,
    commitHash: first.hash,
    ts: first.ts,
    t: first.t,
    frame: first.frame,
    priority: 100,
  });

  // 2. First AI collaboration milestone (when a human repo transitions into AI-assisted coding).
  const firstAiIdx = commits.findIndex((c) => c.kind !== "human");
  if (firstAiIdx > 0) {
    const c = commits[firstAiIdx];
    const modCounts = new Map<string, number>();
    for (const f of c.files) {
      const p = paths[f.pathId];
      if (!p) continue;
      const mod = extractModuleKey(p, dominantPrefix);
      modCounts.set(mod, (modCounts.get(mod) ?? 0) + 1);
    }
    const topMod = Array.from(modCounts.entries()).sort((a, b) => b[1] - a[1])[0]?.[0];
    candidates.push({
      kind: "ai-first",
      badge: "AI ERA BEGINS",
      title: `First ${c.aiTool ?? "AI"} Commit`,
      detail: c.subject,
      ...(topMod && topMod !== "(root)" ? { modulePath: topMod } : {}),
      commitIndex: firstAiIdx,
      commitHash: c.hash,
      ts: c.ts,
      t: c.t,
      frame: c.frame,
      priority: 98,
    });
  }

  // 3. Curated Git Tag releases: always favor major releases (v1.0.0, v2.0.0) plus well-spaced minor/latest tags.
  const majorTags = milestones.filter((m) => semverImportance(m.tag) === 2);
  const minorTags = milestones.filter((m) => semverImportance(m.tag) >= 1);
  const tagPool = minorTags.length >= 2 ? minorTags : milestones;

  const pushTag = (ms: TimelineMilestone, priority: number): void => {
    if (candidates.some((c) => c.kind === "release" && c.title === ms.tag)) return;
    const c = commits[ms.commitIndex];
    candidates.push({
      kind: "release",
      badge: "RELEASE",
      title: ms.tag,
      detail: ms.message || c?.subject || `Milestone ${ms.tag}`,
      commitIndex: ms.commitIndex,
      commitHash: ms.commitHash,
      ts: ms.ts,
      t: ms.t,
      frame: ms.frame,
      priority,
    });
  };

  for (const ms of majorTags) {
    pushTag(ms, 96);
  }
  const maxTagEvents = 6;
  const tagStride = Math.max(1, Math.ceil(tagPool.length / maxTagEvents));
  for (let i = 0; i < tagPool.length; i += tagStride) {
    pushTag(tagPool[i], 86);
  }
  if (tagPool.length > 0) {
    pushTag(tagPool[tagPool.length - 1], 90);
  }

  // 4. Key architectural module births (largest eventual modules).
  const moduleStats = new Map<string, { firstCommit: number; uniqueFiles: Set<number> }>();
  for (let i = 0; i < commits.length; i++) {
    for (const f of commits[i].files) {
      const p = paths[f.pathId];
      if (!p) continue;
      const mod = extractModuleKey(p, dominantPrefix);
      if (mod === "(root)") continue;
      let stat = moduleStats.get(mod);
      if (!stat) {
        stat = { firstCommit: i, uniqueFiles: new Set() };
        moduleStats.set(mod, stat);
      }
      stat.uniqueFiles.add(f.pathId);
    }
  }

  const topModules = Array.from(moduleStats.entries())
    .filter(([, s]) => s.firstCommit > 0 && s.uniqueFiles.size >= 4)
    .sort((a, b) => b[1].uniqueFiles.size - a[1].uniqueFiles.size)
    .slice(0, 6);

  for (const [modName, stat] of topModules) {
    const c = commits[stat.firstCommit];
    candidates.push({
      kind: "module-born",
      badge: "MODULE BORN",
      title: modName,
      detail: `Grows to ${stat.uniqueFiles.size} files · ${c.subject}`,
      modulePath: modName,
      commitIndex: stat.firstCommit,
      commitHash: c.hash,
      ts: c.ts,
      t: c.t,
      frame: c.frame,
      priority: 80,
    });
  }

  // 5. Peak single-commit architectural surge (excluding commit 0).
  if (commits.length >= 6) {
    let bestSurgeIdx = -1;
    let bestSurgeFiles = 8;
    for (let i = 1; i < commits.length; i++) {
      if (commits[i].files.length > bestSurgeFiles) {
        bestSurgeFiles = commits[i].files.length;
        bestSurgeIdx = i;
      }
    }
    if (bestSurgeIdx > 0) {
      const c = commits[bestSurgeIdx];
      const modCounts = new Map<string, number>();
      for (const f of c.files) {
        const p = paths[f.pathId];
        if (!p) continue;
        const mod = extractModuleKey(p, dominantPrefix);
        modCounts.set(mod, (modCounts.get(mod) ?? 0) + 1);
      }
      const topMod = Array.from(modCounts.entries()).sort((a, b) => b[1] - a[1])[0]?.[0];
      candidates.push({
        kind: "surge",
        badge: "MAJOR SURGE",
        title: `${bestSurgeFiles} Files Changed`,
        detail: c.subject,
        ...(topMod && topMod !== "(root)" ? { modulePath: topMod } : {}),
        commitIndex: bestSurgeIdx,
        commitHash: c.hash,
        ts: c.ts,
        t: c.t,
        frame: c.frame,
        priority: 84,
      });
    }
  }

  // Space out selected story milestones cleanly (~6.5% of video) so cards stay legible without dead stretches.
  const minFrameGap = Math.max(40, Math.floor(totalFrames * 0.065));
  const selected: StoryMilestone[] = [];
  const byPriority = [...candidates].sort((a, b) => b.priority - a.priority || a.frame - b.frame);

  for (const cand of byPriority) {
    if (selected.length >= 9) break;
    const tooClose = selected.some((existing) => Math.abs(existing.frame - cand.frame) < minFrameGap);
    if (tooClose) continue;
    const { priority: _unused, ...clean } = cand;
    selected.push(clean);
  }

  selected.sort((a, b) => a.frame - b.frame || a.commitIndex - b.commitIndex);
  return selected;
}

export interface CompressTimelineOptions {
  repoName: string;
  durationSec?: number;
  fps?: number;
  maxActiveNodes?: number;
  /** Cap any single silent gap to at most this fraction of total duration (default 0.08). */
  maxSingleGapRatio?: number;
  /** Clamp durationSec to [10, 120] (default true for CLI ergonomics). */
  clampDuration?: boolean;
}

export function normalizePath(rawPath: string): string {
  return rawPath.replace(/\\/g, "/").replace(/^\/+/, "");
}

export function foldPathToDepth(rawPath: string, depth: number): string {
  const clean = normalizePath(rawPath);
  if (depth <= 0) return clean;
  const parts = clean.split("/");
  if (parts.length <= depth) return clean;
  return parts.slice(0, depth).join("/");
}

function truncateSubject(subject: string): string {
  if (subject.length <= MAX_SUBJECT_LENGTH) return subject;
  return `${subject.slice(0, MAX_SUBJECT_LENGTH - 1)}…`;
}

/**
 * Compute piecewise non-linear interval weight between consecutive commits.
 * Active bursts receive a steady per-commit baseline weight while multi-week idle gaps saturate cleanly.
 */
export function computeIntervalWeight(deltaSec: number, hasPrecedingTag: boolean): number {
  const safeDelta = Math.max(0, deltaSec);
  let gapWeight: number;

  if (safeDelta <= IDLE_THRESHOLD_SEC) {
    gapWeight = ACTIVE_GAP_SCALE * Math.log1p(safeDelta / HOUR_SEC);
  } else {
    const activeEdge = Math.log1p(IDLE_THRESHOLD_SEC / HOUR_SEC);
    const excessDays = (safeDelta - IDLE_THRESHOLD_SEC) / DAY_SEC;
    gapWeight = ACTIVE_GAP_SCALE * (activeEdge + IDLE_GAP_SLOPE * Math.log1p(excessDays));
  }

  const clampedGap = Math.min(MAX_GAP_WEIGHT, gapWeight);
  const tagBonus = hasPrecedingTag ? TAG_BREATHING_WEIGHT : 0;
  return 1.0 + clampedGap + tagBonus;
}

/**
 * Map commit timestamps to monotonically increasing playback times in [0, durationSec].
 */
export function computeCompressedTimes(
  timestamps: readonly number[],
  durationSec: number,
  taggedIndices: ReadonlySet<number> = new Set(),
  maxSingleGapRatio = 0.08,
): number[] {
  const n = timestamps.length;
  if (n === 0) return [];
  if (n === 1) return [0];

  const weights = new Float64Array(n - 1);
  let totalWeight = 0;
  let monotonicPrev = timestamps[0];

  for (let i = 1; i < n; i++) {
    const currentTs = Math.max(monotonicPrev, timestamps[i]);
    const deltaSec = currentTs - monotonicPrev;
    monotonicPrev = currentTs;

    const w = computeIntervalWeight(deltaSec, taggedIndices.has(i - 1));
    weights[i - 1] = w;
    totalWeight += w;
  }

  // Enforce a hard ceiling on any single gap's share of total duration when there are enough commits.
  if (n > 2 && maxSingleGapRatio > 0 && maxSingleGapRatio < 1) {
    const minFeasibleShare = 1 / (n - 1);
    const effectiveMaxShare = Math.max(maxSingleGapRatio, minFeasibleShare * 1.5);
    const maxAllowedWeight = effectiveMaxShare * totalWeight;
    let cappedTotal = 0;
    for (let i = 0; i < weights.length; i++) {
      if (weights[i] > maxAllowedWeight) {
        weights[i] = maxAllowedWeight;
      }
      cappedTotal += weights[i];
    }
    totalWeight = cappedTotal;
  }

  const times: number[] = new Array(n);
  times[0] = 0;
  let acc = 0;

  for (let i = 1; i < n; i++) {
    acc += weights[i - 1];
    times[i] = i === n - 1 ? durationSec : Number(((acc / totalWeight) * durationSec).toFixed(4));
  }

  return times;
}

function measurePeakActiveNodes(
  commits: readonly AttributedCommit[],
  depth: number | null,
): number {
  const activeRaw = new Set<string>();
  const folderCounts = depth !== null ? new Map<string, number>() : null;
  let peak = 0;

  const incFolder = (raw: string): void => {
    if (!folderCounts) return;
    const key = foldPathToDepth(raw, depth!);
    folderCounts.set(key, (folderCounts.get(key) ?? 0) + 1);
  };

  const decFolder = (raw: string): void => {
    if (!folderCounts) return;
    const key = foldPathToDepth(raw, depth!);
    const next = (folderCounts.get(key) ?? 0) - 1;
    if (next <= 0) {
      folderCounts.delete(key);
    } else {
      folderCounts.set(key, next);
    }
  };

  for (const commit of commits) {
    for (const file of commit.files) {
      const cleanPath = normalizePath(file.path);
      if (file.status === "D") {
        if (activeRaw.delete(cleanPath)) {
          decFolder(cleanPath);
        }
      } else if (file.status === "R") {
        if (file.previousPath) {
          const cleanPrev = normalizePath(file.previousPath);
          if (activeRaw.delete(cleanPrev)) {
            decFolder(cleanPrev);
          }
        }
        if (!activeRaw.has(cleanPath)) {
          activeRaw.add(cleanPath);
          incFolder(cleanPath);
        }
      } else {
        if (!activeRaw.has(cleanPath)) {
          activeRaw.add(cleanPath);
          incFolder(cleanPath);
        }
      }
    }

    const currentActive = folderCounts ? folderCounts.size : activeRaw.size;
    if (currentActive > peak) {
      peak = currentActive;
    }
  }

  return peak;
}

interface FoldedCommitTransform {
  commitsFiles: TimelineFileChange[][];
  paths: string[];
  folded: boolean;
  foldDepth: number | null;
  peakRawNodes: number;
  peakActiveNodes: number;
  totalFilesTouched: number;
}

function selectFoldDepth(
  commits: readonly AttributedCommit[],
  maxActiveNodes: number,
): { peakRawNodes: number; foldDepth: number | null; needsOverflowBucket: boolean } {
  const peakRawNodes = measurePeakActiveNodes(commits, null);
  if (peakRawNodes <= maxActiveNodes) {
    return { peakRawNodes, foldDepth: null, needsOverflowBucket: false };
  }

  for (const depth of FOLD_CANDIDATE_DEPTHS) {
    const peakAtDepth = measurePeakActiveNodes(commits, depth);
    if (peakAtDepth <= maxActiveNodes) {
      return { peakRawNodes, foldDepth: depth, needsOverflowBucket: false };
    }
  }

  // Deepest fallback: fold to top-level modules, then cap remaining overflow into __other__.
  return { peakRawNodes, foldDepth: 1, needsOverflowBucket: true };
}

function buildHotPathAllowList(
  commits: readonly AttributedCommit[],
  foldDepth: number,
  maxActiveNodes: number,
): Set<string> | null {
  const heat = new Map<string, number>();
  for (const commit of commits) {
    for (const f of commit.files) {
      const folded = foldPathToDepth(f.path, foldDepth);
      heat.set(folded, (heat.get(folded) ?? 0) + 1 + f.additions + f.deletions);
    }
  }
  if (heat.size <= maxActiveNodes) {
    return null;
  }

  const keepCount = Math.max(1, maxActiveNodes - 1);
  const topEntries = Array.from(heat.entries())
    .sort((a, b) => b[1] - a[1])
    .slice(0, keepCount);
  return new Set(topEntries.map(([p]) => p));
}

function buildCompactFileChanges(
  commits: readonly AttributedCommit[],
  maxActiveNodes: number,
): FoldedCommitTransform {
  const { peakRawNodes, foldDepth, needsOverflowBucket } = selectFoldDepth(commits, maxActiveNodes);
  const folded = foldDepth !== null;
  const allowList =
    needsOverflowBucket && foldDepth !== null
      ? buildHotPathAllowList(commits, foldDepth, maxActiveNodes)
      : null;

  const mapNodePath = (raw: string): string => {
    const clean = normalizePath(raw);
    if (foldDepth === null) return clean;
    const candidate = foldPathToDepth(clean, foldDepth);
    if (allowList && !allowList.has(candidate)) {
      return "__other__";
    }
    return candidate;
  };

  const paths: string[] = [];
  const pathToId = new Map<string, number>();
  const internPath = (p: string): number => {
    let id = pathToId.get(p);
    if (id === undefined) {
      id = paths.length;
      paths.push(p);
      pathToId.set(p, id);
    }
    return id;
  };

  // Track exact active child paths per folded node so deleting one file never removes a still-live module.
  const activeMembersByNode = new Map<string, Set<string>>();
  let peakActiveNodes = 0;
  let totalFilesTouched = 0;
  const commitsFiles: TimelineFileChange[][] = new Array(commits.length);

  const addMember = (nodePath: string, rawPath: string): boolean => {
    let set = activeMembersByNode.get(nodePath);
    const wasEmpty = !set || set.size === 0;
    if (!set) {
      set = new Set();
      activeMembersByNode.set(nodePath, set);
    }
    set.add(rawPath);
    return wasEmpty;
  };

  const removeMember = (nodePath: string, rawPath: string): boolean => {
    const set = activeMembersByNode.get(nodePath);
    if (!set) return false;
    set.delete(rawPath);
    if (set.size === 0) {
      activeMembersByNode.delete(nodePath);
      return true;
    }
    return false;
  };

  for (let i = 0; i < commits.length; i++) {
    const rawFiles: readonly RawFileChange[] = commits[i].files;
    totalFilesTouched += rawFiles.length;

    if (!folded) {
      const compact: TimelineFileChange[] = new Array(rawFiles.length);
      for (let j = 0; j < rawFiles.length; j++) {
        const f = rawFiles[j];
        const cleanPath = normalizePath(f.path);
        const pathId = internPath(cleanPath);
        const item: TimelineFileChange = {
          pathId,
          status: f.status,
          additions: f.additions,
          deletions: f.deletions,
        };
        if (f.isBinary) item.isBinary = true;

        if (f.status === "D") {
          removeMember(cleanPath, cleanPath);
        } else if (f.status === "R") {
          if (f.previousPath) {
            const cleanPrev = normalizePath(f.previousPath);
            item.prevPathId = internPath(cleanPrev);
            removeMember(cleanPrev, cleanPrev);
          }
          addMember(cleanPath, cleanPath);
        } else {
          addMember(cleanPath, cleanPath);
        }
        compact[j] = item;
      }
      commitsFiles[i] = compact;
    } else {
      // Aggregate multiple child file edits in the same commit into a single folded module pulse.
      const mergedByNode = new Map<string, TimelineFileChange>();
      const wasAliveBefore = new Map<string, boolean>();

      const recordNodeTouch = (
        nodePath: string,
        additions: number,
        deletions: number,
        isBinary: boolean,
      ): void => {
        if (!wasAliveBefore.has(nodePath)) {
          wasAliveBefore.set(nodePath, activeMembersByNode.has(nodePath));
        }
        const existing = mergedByNode.get(nodePath);
        if (existing) {
          existing.additions += additions;
          existing.deletions += deletions;
          if (isBinary) existing.isBinary = true;
          return;
        }
        const entry: TimelineFileChange = {
          pathId: internPath(nodePath),
          status: "M",
          additions,
          deletions,
        };
        if (isBinary) entry.isBinary = true;
        mergedByNode.set(nodePath, entry);
      };

      for (const f of rawFiles) {
        const cleanPath = normalizePath(f.path);
        const targetNode = mapNodePath(cleanPath);

        if (f.status === "D") {
          recordNodeTouch(targetNode, f.additions, f.deletions, f.isBinary);
          removeMember(targetNode, cleanPath);
        } else if (f.status === "R") {
          if (f.previousPath) {
            const cleanPrev = normalizePath(f.previousPath);
            const prevNode = mapNodePath(cleanPrev);
            if (prevNode !== targetNode) {
              recordNodeTouch(prevNode, 0, 0, false);
            }
            removeMember(prevNode, cleanPrev);
          }
          recordNodeTouch(targetNode, f.additions, f.deletions, f.isBinary);
          addMember(targetNode, cleanPath);
        } else {
          recordNodeTouch(targetNode, f.additions, f.deletions, f.isBinary);
          addMember(targetNode, cleanPath);
        }
      }

      // Derive folded module status from before/after liveness so multi-file commits are order-independent.
      for (const [nodePath, entry] of mergedByNode) {
        const aliveBefore = wasAliveBefore.get(nodePath) ?? false;
        const aliveAfter = activeMembersByNode.has(nodePath);
        if (!aliveBefore && aliveAfter) {
          entry.status = "A";
        } else if (aliveBefore && !aliveAfter) {
          entry.status = "D";
        } else {
          entry.status = "M";
        }
      }

      commitsFiles[i] = Array.from(mergedByNode.values());
    }

    if (activeMembersByNode.size > peakActiveNodes) {
      peakActiveNodes = activeMembersByNode.size;
    }
  }

  return {
    commitsFiles,
    paths,
    folded,
    foldDepth,
    peakRawNodes,
    peakActiveNodes,
    totalFilesTouched,
  };
}

export function compressTimeline(
  commits: readonly AttributedCommit[],
  tags: readonly GitTag[],
  attribution: AttributionSummary,
  options: CompressTimelineOptions,
): TimelinePayload {
  const rawDuration = options.durationSec ?? DEFAULT_DURATION_SEC;
  const shouldClamp = options.clampDuration ?? true;
  const durationSec = shouldClamp
    ? Math.min(MAX_DURATION_SEC, Math.max(MIN_DURATION_SEC, rawDuration))
    : Math.max(1, rawDuration);
  const fps = options.fps ?? DEFAULT_FPS;
  const totalFrames = Math.max(1, Math.round(durationSec * fps));
  const maxActiveNodes = Math.max(2, options.maxActiveNodes ?? DEFAULT_MAX_ACTIVE_NODES);

  const hashToIndex = new Map<string, number>();
  for (let i = 0; i < commits.length; i++) {
    hashToIndex.set(commits[i].hash, i);
  }

  const matchedTags: Array<{ tag: GitTag; commitIndex: number }> = [];
  const taggedIndices = new Set<number>();
  for (const tag of tags) {
    const idx = hashToIndex.get(tag.commitHash);
    if (idx !== undefined) {
      matchedTags.push({ tag, commitIndex: idx });
      taggedIndices.add(idx);
    }
  }
  matchedTags.sort((a, b) => a.commitIndex - b.commitIndex || a.tag.timestamp - b.tag.timestamp);

  const timestamps = commits.map((c) => c.timestamp);
  const compressedTimes = computeCompressedTimes(
    timestamps,
    durationSec,
    taggedIndices,
    options.maxSingleGapRatio ?? 0.08,
  );

  const fileTransform = buildCompactFileChanges(commits, maxActiveNodes);

  const authors: string[] = [];
  const authorToId = new Map<string, number>();
  const internAuthor = (name: string): number => {
    const key = name || "Unknown";
    let id = authorToId.get(key);
    if (id === undefined) {
      id = authors.length;
      authors.push(key);
      authorToId.set(key, id);
    }
    return id;
  };

  const timelineCommits: TimelineCommit[] = new Array(commits.length);
  let cumHuman = 0;
  let cumAi = 0;

  for (let i = 0; i < commits.length; i++) {
    const c = commits[i];
    const t = compressedTimes[i];
    const frame = Math.min(totalFrames - 1, Math.round(t * fps));

    if (c.attribution.kind === "human") {
      cumHuman++;
    } else {
      cumAi++;
    }

    const entry: TimelineCommit = {
      hash: c.shortHash,
      ts: c.timestamp,
      t,
      frame,
      authorId: internAuthor(c.authorName),
      kind: c.attribution.kind,
      subject: truncateSubject(c.subject),
      files: fileTransform.commitsFiles[i],
      cumHuman,
      cumAi,
    };
    if (c.attribution.aiTool) {
      entry.aiTool = c.attribution.aiTool;
    }
    timelineCommits[i] = entry;
  }

  const milestones: TimelineMilestone[] = matchedTags.map(({ tag, commitIndex }) => {
    const tc = timelineCommits[commitIndex];
    return {
      tag: tag.name,
      commitHash: tc.hash,
      commitIndex,
      ts: tag.timestamp || tc.ts,
      t: tc.t,
      frame: tc.frame,
      ...(tag.message ? { message: truncateSubject(tag.message) } : {}),
    };
  });

  let startTs = 0;
  let endTs = 0;
  if (commits.length > 0) {
    startTs = commits[0].timestamp;
    endTs = commits[commits.length - 1].timestamp;
    for (const c of commits) {
      if (c.timestamp < startTs) startTs = c.timestamp;
      if (c.timestamp > endTs) endTs = c.timestamp;
    }
  }

  const activityBins = buildActivityBins(timelineCommits, totalFrames);
  const storyEvents = curateStoryMilestones(
    timelineCommits,
    fileTransform.paths,
    milestones,
    totalFrames,
  );

  return {
    version: 1,
    meta: {
      repoName: options.repoName,
      durationSec,
      fps,
      totalFrames,
      startTs,
      endTs,
      folded: fileTransform.folded,
      foldDepth: fileTransform.foldDepth,
      maxActiveNodes,
      peakActiveNodes: fileTransform.peakActiveNodes,
      peakRawNodes: fileTransform.peakRawNodes,
      totalFilesTouched: fileTransform.totalFilesTouched,
    },
    authors,
    paths: fileTransform.paths,
    commits: timelineCommits,
    milestones,
    storyEvents,
    activityBins,
    attribution,
  };
}
