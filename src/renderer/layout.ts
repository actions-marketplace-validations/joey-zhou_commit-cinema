import {
  extractModuleKey,
  resolveDominantModulePrefix,
} from "../timeline/compressor.js";
import type {
  AspectRatio,
  AttributionKind,
  StoryEventKind,
  StoryMilestone,
  TimelineCommit,
  TimelineMilestone,
  TimelinePayload,
} from "../types.js";

export const FIXED_DT = 1 / 60;

const GOLDEN_ANGLE = 2.399963229728653;
const TWO_PI = Math.PI * 2;
// Keep beams restrained and architectural rather than noisy particle spam.
const MAX_HUMAN_BEAMS_PER_COMMIT = 2;
const MAX_AI_BEAMS_PER_COMMIT = 5;
const MAX_ACTIVE_BEAMS = 180;
const BEAM_DURATION_SEC = 0.52;
const NODE_FADE_OUT_RATE = 2.6;
const NODE_FADE_IN_RATE = 5.5;
const PULSE_DECAY_RATE = 2.5;
const EDGE_HEAT_DECAY = 1.9;
const MODULE_HEAT_DECAY = 1.1;
const MODULE_AI_GLOW_DECAY = 0.55;
const STORY_CARD_DISPLAY_SEC = 2.85;
const MAX_RECENT_COMMITS = 4;

// Spring-damper physical constants tuned for crisp separated module constellations.
const MODULE_SPRING_K = 6.5;
const DIR_SPRING_K = 14.0;
const FILE_SPRING_K = 20.0;
const VELOCITY_DAMPING = Math.exp(-8.2 * FIXED_DT);
const MODULE_GAP_PADDING = 1.65;
const MODULE_REPULSION_FORCE = 34.0;
const CAMERA_POS_SMOOTH = 1 - Math.exp(-4.0 * FIXED_DT);
const CAMERA_ZOOM_SMOOTH = 1 - Math.exp(-3.2 * FIXED_DT);

export interface GraphNode {
  id: number;
  path: string;
  moduleKey: string;
  isDir: boolean;
  isModuleHub: boolean;
  depth: number;
  parentId: number;
  x: number;
  y: number;
  vx: number;
  vy: number;
  localAngle: number;
  localRadius: number;
  branchAngle: number;
  alpha: number;
  scale: number;
  pulse: number;
  edgeHeat: number;
  lastKind: AttributionKind;
  alive: boolean;
  dying: boolean;
  childCount: number;
  touchCount: number;
}

export interface ModuleCluster {
  key: string;
  hubNodeId: number;
  x: number;
  y: number;
  radius: number;
  activeFiles: number;
  totalTouches: number;
  aiTouches: number;
  heat: number;
  aiGlow: number;
  lastKind: AttributionKind;
  lastAiTool?: string;
}

export interface BeamParticle {
  startX: number;
  startY: number;
  ctrlX: number;
  ctrlY: number;
  targetNodeId: number;
  endX: number;
  endY: number;
  age: number;
  duration: number;
  kind: AttributionKind;
  intensity: number;
}

export interface RecentCommitEntry {
  hash: string;
  author: string;
  subject: string;
  moduleKey: string;
  kind: AttributionKind;
  aiTool?: string;
  filesCount: number;
  age: number;
}

export interface ActiveMilestoneCard {
  kind: StoryEventKind;
  badge: string;
  tag: string;
  message?: string;
  modulePath?: string;
  commitHash: string;
  age: number;
  duration: number;
}

export interface CameraState {
  x: number;
  y: number;
  /** World units visible along the half-height of the viewport. */
  halfExtentY: number;
}

export interface SimulationSnapshot {
  frame: number;
  timeSec: number;
  progress: number;
  currentTs: number;
  commitsApplied: number;
  totalCommits: number;
  activeFiles: number;
  activeDirs: number;
  cumHuman: number;
  cumAi: number;
  aiByTool: Record<string, number>;
  modules: readonly ModuleCluster[];
  recentCommits: readonly RecentCommitEntry[];
  activeMilestone: ActiveMilestoneCard | null;
  camera: CameraState;
}

/**
 * Deterministic 32-bit FNV-1a hash so module placement and signal arcs are 100% reproducible.
 */
export function hashString32(input: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < input.length; i++) {
    h ^= input.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}

function hashUnit(seed: string): number {
  return (hashString32(seed) % 100000) / 100000;
}

function parentDirPath(path: string): string {
  const idx = path.lastIndexOf("/");
  return idx <= 0 ? "" : path.slice(0, idx);
}

/**
 * Deterministic fixed-timestep (dt = 1/60s) modular constellation layout engine.
 * Separates major codebase modules into distinct legible star clusters with restrained signal arcs
 * and curated narrative milestones.
 */
export class CinemaSimulation {
  readonly timeline: TimelinePayload;
  readonly dominantPrefix: string | null;
  readonly nodes: GraphNode[] = [];
  readonly activeNodeIds: number[] = [];
  readonly beams: BeamParticle[] = [];
  readonly moduleClusters: ModuleCluster[] = [];

  private readonly pathToNodeId = new Map<string, number>();
  private readonly moduleMap = new Map<string, ModuleCluster>();
  private readonly storyEventsByCommit = new Map<number, StoryMilestone[]>();
  private readonly rawTagsByCommit = new Map<number, TimelineMilestone[]>();
  private readonly moduleOrderIndex = new Map<string, number>();

  private aspect: AspectRatio;
  private frame = 0;
  private commitCursor = 0;
  private currentTs = 0;
  private cumHuman = 0;
  private cumAi = 0;
  private activeFileCount = 0;
  private activeDirCount = 0;
  private aiByTool: Record<string, number> = {};
  private recentCommits: RecentCommitEntry[] = [];
  private activeMilestone: ActiveMilestoneCard | null = null;
  private camera: CameraState = { x: 0, y: 0, halfExtentY: 5.5 };

  private boundsMinX = -3.5;
  private boundsMaxX = 3.5;
  private boundsMinY = -3.5;
  private boundsMaxY = 3.5;

  constructor(timeline: TimelinePayload, aspect: AspectRatio = "16:9") {
    this.timeline = timeline;
    this.aspect = aspect;
    this.dominantPrefix = resolveDominantModulePrefix(timeline.paths);

    // Pre-rank modules by overall file footprint so major modules claim balanced inner/outer orbital sectors.
    const counts = new Map<string, number>();
    for (const p of timeline.paths) {
      const key = extractModuleKey(p, this.dominantPrefix);
      counts.set(key, (counts.get(key) ?? 0) + 1);
    }
    const ranked = Array.from(counts.entries()).sort(
      (a, b) => b[1] - a[1] || a[0].localeCompare(b[0]),
    );
    ranked.forEach(([key], idx) => this.moduleOrderIndex.set(key, idx));

    for (const ev of timeline.storyEvents ?? []) {
      let bucket = this.storyEventsByCommit.get(ev.commitIndex);
      if (!bucket) {
        bucket = [];
        this.storyEventsByCommit.set(ev.commitIndex, bucket);
      }
      bucket.push(ev);
    }

    for (const ms of timeline.milestones) {
      let bucket = this.rawTagsByCommit.get(ms.commitIndex);
      if (!bucket) {
        bucket = [];
        this.rawTagsByCommit.set(ms.commitIndex, bucket);
      }
      bucket.push(ms);
    }

    this.reset();
  }

  get currentFrame(): number {
    return this.frame;
  }

  get totalFrames(): number {
    return this.timeline.meta.totalFrames;
  }

  setAspect(aspect: AspectRatio, snapCamera = false): void {
    this.aspect = aspect;
    if (snapCamera) {
      this.snapCameraToBounds();
    }
  }

  getAspect(): AspectRatio {
    return this.aspect;
  }

  snapCameraToBounds(): void {
    const target = this.computeCameraTarget();
    this.camera.x = target.x;
    this.camera.y = target.y;
    this.camera.halfExtentY = target.halfExtentY;
  }

  reset(): void {
    this.nodes.length = 0;
    this.activeNodeIds.length = 0;
    this.beams.length = 0;
    this.moduleClusters.length = 0;
    this.pathToNodeId.clear();
    this.moduleMap.clear();

    this.frame = 0;
    this.commitCursor = 0;
    this.currentTs = this.timeline.meta.startTs;
    this.cumHuman = 0;
    this.cumAi = 0;
    this.activeFileCount = 0;
    this.activeDirCount = 0;
    this.aiByTool = {};
    this.recentCommits = [];
    this.activeMilestone = null;
    this.camera = { x: 0, y: 0, halfExtentY: 5.5 };
    this.boundsMinX = -3.5;
    this.boundsMaxX = 3.5;
    this.boundsMinY = -3.5;
    this.boundsMaxY = 3.5;

    this.createRootNode();
  }

  stepFrame(): SimulationSnapshot {
    const commits = this.timeline.commits;
    while (this.commitCursor < commits.length && commits[this.commitCursor].frame <= this.frame) {
      this.applyCommit(commits[this.commitCursor], this.commitCursor);
      this.commitCursor++;
    }

    this.stepPhysics(FIXED_DT);
    this.stepBeams(FIXED_DT);
    this.stepHudTimers(FIXED_DT);
    this.stepAutoCamera();

    const snap = this.getSnapshot();
    this.frame++;
    return snap;
  }

  seekToFrame(targetFrame: number): SimulationSnapshot {
    const clamped = Math.max(0, Math.min(this.totalFrames - 1, Math.floor(targetFrame)));
    if (clamped < this.frame) {
      this.reset();
    }
    let snap = this.getSnapshot();
    while (this.frame <= clamped) {
      snap = this.stepFrame();
    }
    return snap;
  }

  getSnapshot(): SimulationSnapshot {
    const displayedFrame = Math.max(0, Math.min(this.totalFrames - 1, this.frame));
    const duration = this.timeline.meta.durationSec;
    const timeSec = Math.min(duration, displayedFrame * FIXED_DT);
    return {
      frame: displayedFrame,
      timeSec,
      progress: this.totalFrames > 1 ? displayedFrame / (this.totalFrames - 1) : 1,
      currentTs: this.currentTs,
      commitsApplied: this.commitCursor,
      totalCommits: this.timeline.commits.length,
      activeFiles: this.activeFileCount,
      activeDirs: Math.max(0, this.activeDirCount - 1),
      cumHuman: this.cumHuman,
      cumAi: this.cumAi,
      aiByTool: this.aiByTool,
      modules: this.moduleClusters,
      recentCommits: this.recentCommits,
      activeMilestone: this.activeMilestone,
      camera: {
        x: this.camera.x,
        y: this.camera.y,
        halfExtentY: this.camera.halfExtentY,
      },
    };
  }

  private createRootNode(): GraphNode {
    const root: GraphNode = {
      id: 0,
      path: "",
      moduleKey: "(root)",
      isDir: true,
      isModuleHub: false,
      depth: 0,
      parentId: -1,
      x: 0,
      y: 0,
      vx: 0,
      vy: 0,
      localAngle: 0,
      localRadius: 0,
      branchAngle: 0,
      alpha: 1,
      scale: 1,
      pulse: 0.4,
      edgeHeat: 0,
      lastKind: "human",
      alive: true,
      dying: false,
      childCount: 0,
      touchCount: 1,
    };
    this.nodes.push(root);
    this.pathToNodeId.set("", 0);
    this.activeNodeIds.push(0);
    this.activeDirCount = 1;
    return root;
  }

  private ensureModuleCluster(moduleKey: string, kind: AttributionKind): ModuleCluster {
    const existing = this.moduleMap.get(moduleKey);
    if (existing) {
      const hub = this.nodes[existing.hubNodeId];
      if (!hub.alive || hub.dying) {
        this.reviveNode(hub, kind);
      }
      return existing;
    }

    const root = this.nodes[0];
    const rank = this.moduleOrderIndex.get(moduleKey) ?? this.moduleClusters.length;

    // Distribute architectural modules across clean golden-angle orbits with wide separation.
    const angle = (rank * GOLDEN_ANGLE + hashUnit(moduleKey) * 0.25) % TWO_PI;
    const baseOrbit =
      moduleKey === "(root)"
        ? 1.5
        : 3.1 + Math.sqrt(rank + 1) * 1.45;

    const hubX = Math.cos(angle) * baseOrbit;
    const hubY = Math.sin(angle) * baseOrbit;

    const hub: GraphNode = {
      id: this.nodes.length,
      path: moduleKey === "(root)" ? "__root_files__" : moduleKey,
      moduleKey,
      isDir: true,
      isModuleHub: true,
      depth: 1,
      parentId: root.id,
      x: hubX * 0.35,
      y: hubY * 0.35,
      vx: Math.cos(angle) * 2.2,
      vy: Math.sin(angle) * 2.2,
      localAngle: angle,
      localRadius: baseOrbit,
      branchAngle: angle,
      alpha: 0.2,
      scale: 0.35,
      pulse: 1.0,
      edgeHeat: 1.0,
      lastKind: kind,
      alive: true,
      dying: false,
      childCount: 0,
      touchCount: 1,
    };

    root.childCount++;
    this.nodes.push(hub);
    this.pathToNodeId.set(hub.path, hub.id);
    this.activeNodeIds.push(hub.id);
    this.activeDirCount++;

    const cluster: ModuleCluster = {
      key: moduleKey,
      hubNodeId: hub.id,
      x: hub.x,
      y: hub.y,
      radius: 0.9,
      activeFiles: 0,
      totalTouches: 0,
      aiTouches: 0,
      heat: 1.0,
      aiGlow: kind === "human" ? 0 : 1.0,
      lastKind: kind,
    };
    this.moduleMap.set(moduleKey, cluster);
    this.moduleClusters.push(cluster);
    return cluster;
  }

  private ensureDirectory(dirPath: string, moduleKey: string, kind: AttributionKind): GraphNode {
    const cluster = this.ensureModuleCluster(moduleKey, kind);
    if (!dirPath || dirPath === moduleKey || dirPath === this.dominantPrefix) {
      return this.nodes[cluster.hubNodeId];
    }

    const existingId = this.pathToNodeId.get(dirPath);
    if (existingId !== undefined) {
      const existing = this.nodes[existingId];
      if (!existing.alive || existing.dying) {
        this.reviveNode(existing, kind);
      }
      return existing;
    }

    const parentPath = parentDirPath(dirPath);
    const parent = this.ensureDirectory(parentPath, moduleKey, kind);
    const childIndex = parent.childCount++;
    const depth = parent.depth + 1;

    // Sub-directories branch cleanly around their owning module hub like a compact constellation arm.
    const angle = (childIndex * GOLDEN_ANGLE + hashUnit(dirPath) * 0.45) % TWO_PI;
    const radius =
      parent.isModuleHub
        ? 0.72 + Math.sqrt(childIndex + 1) * 0.36
        : Math.max(0.42, 0.86 * Math.pow(0.84, depth - 2));

    const node: GraphNode = {
      id: this.nodes.length,
      path: dirPath,
      moduleKey,
      isDir: true,
      isModuleHub: false,
      depth,
      parentId: parent.id,
      x: parent.x + Math.cos(angle) * (radius * 0.3),
      y: parent.y + Math.sin(angle) * (radius * 0.3),
      vx: Math.cos(angle) * 0.9,
      vy: Math.sin(angle) * 0.9,
      localAngle: angle,
      localRadius: radius,
      branchAngle: angle,
      alpha: 0.15,
      scale: 0.3,
      pulse: 0.85,
      edgeHeat: 0.9,
      lastKind: kind,
      alive: true,
      dying: false,
      childCount: 0,
      touchCount: 1,
    };

    this.nodes.push(node);
    this.pathToNodeId.set(dirPath, node.id);
    this.activeNodeIds.push(node.id);
    this.activeDirCount++;
    return node;
  }

  private ensureFileNode(filePath: string, kind: AttributionKind): GraphNode {
    const existingId = this.pathToNodeId.get(filePath);
    if (existingId !== undefined) {
      const existing = this.nodes[existingId];
      if (!existing.alive || existing.dying) {
        this.reviveNode(existing, kind);
      }
      return existing;
    }

    const moduleKey = extractModuleKey(filePath, this.dominantPrefix);
    const parent = this.ensureDirectory(parentDirPath(filePath), moduleKey, kind);
    const childIndex = parent.childCount++;

    // Phyllotaxis spiral inside each folder keeps thousands of files legible without overlapping blobs.
    const angle = (childIndex * GOLDEN_ANGLE + hashUnit(filePath) * 0.3) % TWO_PI;
    const radius = 0.24 + Math.sqrt(childIndex + 1) * 0.155;

    const node: GraphNode = {
      id: this.nodes.length,
      path: filePath,
      moduleKey,
      isDir: false,
      isModuleHub: false,
      depth: parent.depth + 1,
      parentId: parent.id,
      x: parent.x + Math.cos(angle) * (radius * 0.25),
      y: parent.y + Math.sin(angle) * (radius * 0.25),
      vx: Math.cos(angle) * 0.8,
      vy: Math.sin(angle) * 0.8,
      localAngle: angle,
      localRadius: radius,
      branchAngle: angle,
      alpha: 0.15,
      scale: 0.2,
      pulse: 1.0,
      edgeHeat: 1.0,
      lastKind: kind,
      alive: true,
      dying: false,
      childCount: 0,
      touchCount: 1,
    };

    this.nodes.push(node);
    this.pathToNodeId.set(filePath, node.id);
    this.activeNodeIds.push(node.id);
    this.activeFileCount++;

    const cluster = this.moduleMap.get(moduleKey);
    if (cluster) {
      cluster.activeFiles++;
    }
    return node;
  }

  private reviveNode(node: GraphNode, kind: AttributionKind): void {
    const wasDead = !node.alive;
    node.dying = false;
    node.alive = true;
    node.pulse = 1.0;
    node.edgeHeat = 1.0;
    node.lastKind = kind;

    if (wasDead) {
      node.alpha = 0.15;
      node.scale = 0.25;
      this.activeNodeIds.push(node.id);
      if (node.isDir) {
        this.activeDirCount++;
      } else {
        this.activeFileCount++;
        const cluster = this.moduleMap.get(node.moduleKey);
        if (cluster) cluster.activeFiles++;
      }
      if (node.parentId >= 0) {
        const parent = this.nodes[node.parentId];
        if (!parent.alive || parent.dying) {
          this.reviveNode(parent, kind);
        }
        parent.childCount++;
      }
    }
  }

  private markNodeDying(node: GraphNode, kind: AttributionKind): void {
    if (!node.alive || node.dying || node.id === 0) return;
    node.dying = true;
    node.pulse = 0.8;
    node.edgeHeat = 0.6;
    node.lastKind = kind;

    if (!node.isDir) {
      const cluster = this.moduleMap.get(node.moduleKey);
      if (cluster) cluster.activeFiles = Math.max(0, cluster.activeFiles - 1);
    }

    if (node.parentId >= 0) {
      const parent = this.nodes[node.parentId];
      parent.childCount = Math.max(0, parent.childCount - 1);
      if (parent.childCount === 0 && parent.id !== 0) {
        this.markNodeDying(parent, kind);
      }
    }
  }

  private renameFileNode(oldPath: string, newPath: string, kind: AttributionKind): GraphNode {
    const oldId = this.pathToNodeId.get(oldPath);
    if (oldId === undefined) {
      return this.ensureFileNode(newPath, kind);
    }

    const node = this.nodes[oldId];
    if (!node.alive || node.dying) {
      this.reviveNode(node, kind);
    }

    const existingNewId = this.pathToNodeId.get(newPath);
    if (existingNewId !== undefined && existingNewId !== oldId) {
      this.markNodeDying(node, kind);
      return this.ensureFileNode(newPath, kind);
    }

    const oldModuleKey = node.moduleKey;
    const newModuleKey = extractModuleKey(newPath, this.dominantPrefix);
    const oldParent = node.parentId >= 0 ? this.nodes[node.parentId] : null;
    const newParent = this.ensureDirectory(parentDirPath(newPath), newModuleKey, kind);

    if (oldModuleKey !== newModuleKey) {
      const oldCluster = this.moduleMap.get(oldModuleKey);
      if (oldCluster) oldCluster.activeFiles = Math.max(0, oldCluster.activeFiles - 1);
      const newCluster = this.moduleMap.get(newModuleKey);
      if (newCluster) newCluster.activeFiles++;
      node.moduleKey = newModuleKey;
    }

    if (oldParent && oldParent.id !== newParent.id) {
      oldParent.childCount = Math.max(0, oldParent.childCount - 1);
      if (oldParent.childCount === 0 && oldParent.id !== 0) {
        this.markNodeDying(oldParent, kind);
      }
      const idx = newParent.childCount++;
      node.parentId = newParent.id;
      node.depth = newParent.depth + 1;
      node.localAngle = (idx * GOLDEN_ANGLE + hashUnit(newPath) * 0.3) % TWO_PI;
      node.localRadius = 0.24 + Math.sqrt(idx + 1) * 0.155;
    }

    this.pathToNodeId.delete(oldPath);
    node.path = newPath;
    this.pathToNodeId.set(newPath, node.id);
    node.pulse = 1.0;
    node.edgeHeat = 1.0;
    node.lastKind = kind;
    node.touchCount++;
    return node;
  }

  private illuminateAncestors(node: GraphNode, kind: AttributionKind): void {
    let cursor = node.parentId;
    let boost = 0.92;
    while (cursor >= 0 && boost > 0.15) {
      const parent = this.nodes[cursor];
      parent.edgeHeat = Math.max(parent.edgeHeat, boost);
      parent.pulse = Math.max(parent.pulse, boost * 0.55);
      parent.lastKind = kind;
      cursor = parent.parentId;
      boost *= 0.72;
    }
  }

  private applyCommit(commit: TimelineCommit, commitIndex: number): void {
    this.currentTs = commit.ts;
    this.cumHuman = commit.cumHuman;
    this.cumAi = commit.cumAi;

    if (commit.kind !== "human") {
      const tool = commit.aiTool ?? "AI";
      this.aiByTool[tool] = (this.aiByTool[tool] ?? 0) + 1;
    }

    const paths = this.timeline.paths;
    const touchedNodes: GraphNode[] = [];
    const touchedModuleCounts = new Map<string, number>();

    for (const change of commit.files) {
      const filePath = paths[change.pathId];
      if (!filePath) continue;

      let node: GraphNode | null = null;
      if (change.status === "D") {
        const existingId = this.pathToNodeId.get(filePath);
        if (existingId !== undefined) {
          node = this.nodes[existingId];
          this.markNodeDying(node, commit.kind);
        }
      } else if (change.status === "R" && change.prevPathId !== undefined) {
        const prevPath = paths[change.prevPathId];
        node = prevPath
          ? this.renameFileNode(prevPath, filePath, commit.kind)
          : this.ensureFileNode(filePath, commit.kind);
      } else {
        node = this.ensureFileNode(filePath, commit.kind);
        node.pulse = 1.0;
        node.edgeHeat = 1.0;
        node.lastKind = commit.kind;
        node.touchCount++;
      }

      if (node) {
        this.illuminateAncestors(node, commit.kind);
        touchedNodes.push(node);
        touchedModuleCounts.set(node.moduleKey, (touchedModuleCounts.get(node.moduleKey) ?? 0) + 1);
      }
    }

    // Update module heat & AI glow for touched modules.
    let primaryModuleKey = "(root)";
    let maxModHits = 0;
    for (const [modKey, hits] of touchedModuleCounts) {
      if (hits > maxModHits) {
        maxModHits = hits;
        primaryModuleKey = modKey;
      }
      const cluster = this.moduleMap.get(modKey);
      if (cluster) {
        cluster.totalTouches += hits;
        cluster.heat = 1.0;
        cluster.lastKind = commit.kind;
        if (commit.kind !== "human") {
          cluster.aiTouches += hits;
          cluster.aiGlow = 1.0;
          cluster.lastAiTool = commit.aiTool ?? "AI";
        }
      }
    }

    const author = this.timeline.authors[commit.authorId] ?? "Unknown";
    this.recentCommits.unshift({
      hash: commit.hash,
      author,
      subject: commit.subject,
      moduleKey: primaryModuleKey,
      kind: commit.kind,
      aiTool: commit.aiTool,
      filesCount: commit.files.length,
      age: 0,
    });
    if (this.recentCommits.length > MAX_RECENT_COMMITS) {
      this.recentCommits.length = MAX_RECENT_COMMITS;
    }

    // Trigger curated narrative story milestone card (fallback to raw git tag if storyEvents omitted).
    const storyEvents = this.storyEventsByCommit.get(commitIndex);
    if (storyEvents && storyEvents.length > 0) {
      const ev = storyEvents[storyEvents.length - 1];
      this.activeMilestone = {
        kind: ev.kind,
        badge: ev.badge,
        tag: ev.title,
        message: ev.detail,
        modulePath: ev.modulePath ?? (primaryModuleKey !== "(root)" ? primaryModuleKey : undefined),
        commitHash: ev.commitHash,
        age: 0,
        duration: STORY_CARD_DISPLAY_SEC,
      };
      if (this.activeMilestone.modulePath) {
        const mod = this.moduleMap.get(this.activeMilestone.modulePath);
        if (mod) {
          mod.heat = 1.0;
          if (ev.kind === "ai-first") mod.aiGlow = 1.0;
        }
      }
    } else if ((this.timeline.storyEvents?.length ?? 0) === 0) {
      const tags = this.rawTagsByCommit.get(commitIndex);
      if (tags && tags.length > 0) {
        const latestTag = tags[tags.length - 1];
        this.activeMilestone = {
          kind: "release",
          badge: "RELEASE",
          tag: latestTag.tag,
          message: latestTag.message,
          commitHash: latestTag.commitHash,
          age: 0,
          duration: STORY_CARD_DISPLAY_SEC,
        };
      }
    }

    if (touchedNodes.length === 0) {
      const root = this.nodes[0];
      root.pulse = 1.0;
      root.lastKind = commit.kind;
      touchedNodes.push(root);
    }

    this.emitArchitecturalSignals(commit, touchedNodes, primaryModuleKey);
  }

  private emitArchitecturalSignals(
    commit: TimelineCommit,
    targets: readonly GraphNode[],
    primaryModuleKey: string,
  ): void {
    const isAi = commit.kind !== "human";
    const limit = isAi ? MAX_AI_BEAMS_PER_COMMIT : MAX_HUMAN_BEAMS_PER_COMMIT;
    const count = Math.min(targets.length, limit);
    const stride = targets.length / count;

    // Human edits pulse subtly from repository core out to target modules;
    // AI edits arc sharply from a dedicated perimeter beacon so AI intervention stands out unmistakably.
    const root = this.nodes[0];
    const cluster = this.moduleMap.get(primaryModuleKey);
    let startX = root.x;
    let startY = root.y;

    if (isAi) {
      const orbitRadius = Math.max(5.5, this.camera.halfExtentY * 1.08);
      const angle = cluster
        ? Math.atan2(cluster.y - root.y, cluster.x - root.x) + (hashUnit(commit.hash) - 0.5) * 0.5
        : hashUnit(commit.hash) * TWO_PI;
      startX = this.camera.x + Math.cos(angle) * orbitRadius;
      startY = this.camera.y + Math.sin(angle) * orbitRadius;
    }

    for (let i = 0; i < count; i++) {
      const target = targets[Math.min(targets.length - 1, Math.floor(i * stride))];
      const midX = (startX + target.x) * 0.5;
      const midY = (startY + target.y) * 0.5;
      const dx = target.x - startX;
      const dy = target.y - startY;
      const dist = Math.hypot(dx, dy) || 1;

      const bendSign = (hashString32(`${commit.hash}:${target.id}`) & 1) === 0 ? 1 : -1;
      const curvature = (isAi ? 0.2 : 0.14) * bendSign;
      const ctrlX = midX - (dy / dist) * dist * curvature;
      const ctrlY = midY + (dx / dist) * dist * curvature;

      const beam: BeamParticle = {
        startX,
        startY,
        ctrlX,
        ctrlY,
        targetNodeId: target.id,
        endX: target.x,
        endY: target.y,
        age: 0,
        duration: BEAM_DURATION_SEC + (i % 3) * 0.04,
        kind: commit.kind,
        intensity: isAi ? 1.05 : 0.72,
      };

      if (this.beams.length >= MAX_ACTIVE_BEAMS) {
        this.beams.shift();
      }
      this.beams.push(beam);
    }
  }

  private stepPhysics(dt: number): void {
    // 1. Fit each module's visual zone center and radius tightly to its actual live child nodes
    // so large nested clusters (like main/assets/locales) sit centered inside crisp non-overlapping rings.
    const sumX = new Map<string, number>();
    const sumY = new Map<string, number>();
    const cnt = new Map<string, number>();
    const maxR = new Map<string, number>();

    for (let i = 0; i < this.activeNodeIds.length; i++) {
      const n = this.nodes[this.activeNodeIds[i]];
      if (n.id === 0 || n.dying) continue;
      sumX.set(n.moduleKey, (sumX.get(n.moduleKey) ?? 0) + n.x);
      sumY.set(n.moduleKey, (sumY.get(n.moduleKey) ?? 0) + n.y);
      cnt.set(n.moduleKey, (cnt.get(n.moduleKey) ?? 0) + 1);
    }

    for (let i = 0; i < this.moduleClusters.length; i++) {
      const m = this.moduleClusters[i];
      const hub = this.nodes[m.hubNodeId];
      const c = cnt.get(m.key) ?? 0;
      m.x = c > 0 ? sumX.get(m.key)! / c : hub.x;
      m.y = c > 0 ? sumY.get(m.key)! / c : hub.y;
      maxR.set(m.key, 0.55);
      m.heat = Math.max(0, m.heat - MODULE_HEAT_DECAY * dt);
      m.aiGlow = Math.max(0, m.aiGlow - MODULE_AI_GLOW_DECAY * dt);
    }

    for (let i = 0; i < this.activeNodeIds.length; i++) {
      const n = this.nodes[this.activeNodeIds[i]];
      if (n.id === 0 || n.dying) continue;
      const m = this.moduleMap.get(n.moduleKey);
      if (!m) continue;
      const d = Math.hypot(n.x - m.x, n.y - m.y);
      if (d > (maxR.get(m.key) ?? 0)) {
        maxR.set(m.key, d);
      }
    }

    for (let i = 0; i < this.moduleClusters.length; i++) {
      const m = this.moduleClusters[i];
      const fitted = (maxR.get(m.key) ?? 0.55) + 0.42;
      // Smooth radius transition so rings breathe organically without jitter.
      m.radius += (Math.max(0.75, fitted) - m.radius) * 0.25;
    }

    // Pairwise module-zone separation using real fitted zone centroids & radii eliminates ring overlap.
    const mCount = this.moduleClusters.length;
    for (let i = 0; i < mCount; i++) {
      const a = this.moduleClusters[i];
      const hubA = this.nodes[a.hubNodeId];
      if (!hubA.alive) continue;

      for (let j = i + 1; j < mCount; j++) {
        const b = this.moduleClusters[j];
        const hubB = this.nodes[b.hubNodeId];
        if (!hubB.alive) continue;

        const minDist = a.radius + b.radius + MODULE_GAP_PADDING;
        const dx = a.x - b.x;
        const dy = a.y - b.y;
        const distSq = dx * dx + dy * dy;

        if (distSq < minDist * minDist) {
          const dist = Math.sqrt(distSq) || 0.01;
          const overlap = (minDist - dist) / minDist;
          const push = overlap * MODULE_REPULSION_FORCE * dt;
          const nx = (dx / dist) * push;
          const ny = (dy / dist) * push;
          hubA.vx += nx;
          hubA.vy += ny;
          hubB.vx -= nx;
          hubB.vy -= ny;
        }
      }
    }

    // 2. Integrate radial constellation springs, lifecycles, and active bounding box in one O(N) sweep.
    let minX = Infinity;
    let maxX = -Infinity;
    let minY = Infinity;
    let maxY = -Infinity;
    let writeIdx = 0;

    for (let i = 0; i < this.activeNodeIds.length; i++) {
      const id = this.activeNodeIds[i];
      const node = this.nodes[id];

      if (node.dying) {
        node.alpha -= NODE_FADE_OUT_RATE * dt;
        node.scale = Math.max(0.05, node.scale - 1.5 * dt);
        if (node.alpha <= 0.01) {
          node.alpha = 0;
          node.alive = false;
          if (node.isDir) {
            this.activeDirCount = Math.max(0, this.activeDirCount - 1);
          } else {
            this.activeFileCount = Math.max(0, this.activeFileCount - 1);
          }
          continue;
        }
      } else {
        if (node.alpha < 1) {
          node.alpha = Math.min(1, node.alpha + NODE_FADE_IN_RATE * dt);
        }
        if (node.scale < 1) {
          node.scale = Math.min(1, node.scale + 4.5 * dt);
        }
      }

      if (node.pulse > 0) {
        node.pulse = Math.max(0, node.pulse - PULSE_DECAY_RATE * dt);
      }
      if (node.edgeHeat > 0) {
        node.edgeHeat = Math.max(0, node.edgeHeat - EDGE_HEAT_DECAY * dt);
      }

      if (node.parentId >= 0) {
        const parent = this.nodes[node.parentId];
        let dynamicRadius = node.localRadius;
        let k = FILE_SPRING_K;

        if (node.isModuleHub) {
          const cluster = this.moduleMap.get(node.moduleKey);
          // Larger modules settle comfortably further from the center hub to preserve open space.
          dynamicRadius = node.localRadius + (cluster ? cluster.radius * 0.45 : 0);
          k = MODULE_SPRING_K;
        } else if (node.isDir) {
          dynamicRadius = node.localRadius + Math.min(1.5, Math.sqrt(node.childCount) * 0.16);
          k = DIR_SPRING_K;
        }

        const targetX = parent.x + Math.cos(node.localAngle) * dynamicRadius;
        const targetY = parent.y + Math.sin(node.localAngle) * dynamicRadius;
        node.vx = (node.vx + (targetX - node.x) * k * dt) * VELOCITY_DAMPING;
        node.vy = (node.vy + (targetY - node.y) * k * dt) * VELOCITY_DAMPING;
        node.x += node.vx * dt;
        node.y += node.vy * dt;
      }

      if (!node.dying) {
        if (node.x < minX) minX = node.x;
        if (node.x > maxX) maxX = node.x;
        if (node.y < minY) minY = node.y;
        if (node.y > maxY) maxY = node.y;
      }

      this.activeNodeIds[writeIdx++] = id;
    }
    this.activeNodeIds.length = writeIdx;

    // Include fitted module halo radii in camera bounds so labels and zone rings never clip at viewport edges.
    for (const m of this.moduleClusters) {
      const hub = this.nodes[m.hubNodeId];
      if (!hub.alive || hub.dying) continue;
      if (m.x - m.radius < minX) minX = m.x - m.radius;
      if (m.x + m.radius > maxX) maxX = m.x + m.radius;
      if (m.y - m.radius < minY) minY = m.y - m.radius;
      if (m.y + m.radius > maxY) maxY = m.y + m.radius;
    }

    if (Number.isFinite(minX)) {
      this.boundsMinX = minX;
      this.boundsMaxX = maxX;
      this.boundsMinY = minY;
      this.boundsMaxY = maxY;
    }
  }

  private stepBeams(dt: number): void {
    let write = 0;
    for (let i = 0; i < this.beams.length; i++) {
      const b = this.beams[i];
      b.age += dt;
      if (b.age >= b.duration) continue;

      const target = this.nodes[b.targetNodeId];
      if (target && target.alive) {
        b.endX = target.x;
        b.endY = target.y;
      }
      this.beams[write++] = b;
    }
    this.beams.length = write;
  }

  private stepHudTimers(dt: number): void {
    for (const entry of this.recentCommits) {
      entry.age += dt;
    }
    if (this.activeMilestone) {
      this.activeMilestone.age += dt;
      if (this.activeMilestone.age >= this.activeMilestone.duration) {
        this.activeMilestone = null;
      }
    }
  }

  private computeCameraTarget(): CameraState {
    const aspectRatio = this.aspect === "16:9" ? 16 / 9 : 9 / 16;

    const boxCenterX = (this.boundsMinX + this.boundsMaxX) * 0.5;
    const boxCenterY = (this.boundsMinY + this.boundsMaxY) * 0.5;
    let targetX = boxCenterX;
    let targetY = boxCenterY;

    // Gently bias camera slightly toward spotlighted milestone module if active.
    if (this.activeMilestone?.modulePath) {
      const mod = this.moduleMap.get(this.activeMilestone.modulePath);
      if (mod && this.nodes[mod.hubNodeId]?.alive) {
        targetX = boxCenterX * 0.86 + mod.x * 0.14;
        targetY = boxCenterY * 0.86 + mod.y * 0.14;
      }
    }

    const spanX = Math.max(4.0, (this.boundsMaxX - this.boundsMinX) * 0.5);
    const spanY = Math.max(4.0, (this.boundsMaxY - this.boundsMinY) * 0.5);

    // Reserve clean safe margins for architectural HUD (left module list + bottom storyline waveform in 16:9).
    const safeWidthFactor = this.aspect === "16:9" ? 0.64 : 0.8;
    const safeHeightFactor = this.aspect === "16:9" ? 0.66 : 0.54;

    const neededHalfYFromHeight = spanY / safeHeightFactor;
    const neededHalfYFromWidth = spanX / (aspectRatio * safeWidthFactor);
    const targetHalfY = Math.max(4.6, Math.max(neededHalfYFromHeight, neededHalfYFromWidth));

    if (this.aspect === "16:9") {
      // Shift galaxy slightly right & up to clear left module leaderboard and bottom storyline track.
      targetX -= targetHalfY * aspectRatio * 0.08;
      targetY -= targetHalfY * 0.05;
    } else {
      targetY -= targetHalfY * 0.04;
    }

    return { x: targetX, y: targetY, halfExtentY: targetHalfY };
  }

  private stepAutoCamera(): void {
    const target = this.computeCameraTarget();
    this.camera.x += (target.x - this.camera.x) * CAMERA_POS_SMOOTH;
    this.camera.y += (target.y - this.camera.y) * CAMERA_POS_SMOOTH;
    this.camera.halfExtentY += (target.halfExtentY - this.camera.halfExtentY) * CAMERA_ZOOM_SMOOTH;
  }
}
