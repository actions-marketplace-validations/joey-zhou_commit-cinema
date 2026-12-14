import type {
  ActivityBin,
  AspectRatio,
  AttributionKind,
  CinemaTheme,
  StoryEventKind,
  StoryMilestone,
} from "../types.js";
import type {
  ActiveMilestoneCard,
  CameraState,
  ModuleCluster,
  SimulationSnapshot,
} from "./layout.js";
import { CINEMA_THEMES, type CinemaPalette } from "./themes.js";

const FONT_MONO = 'ui-monospace, "Cascadia Mono", "SFMono-Regular", Menlo, Consolas, monospace';
const FONT_SANS = '"Segoe UI", system-ui, -apple-system, BlinkMacSystemFont, sans-serif';

export interface HudRenderOptions {
  repoName: string;
  aspect: AspectRatio;
  theme: CinemaTheme;
  noWatermark: boolean;
  activityBins: readonly ActivityBin[];
  storyEvents: readonly StoryMilestone[];
  totalFrames: number;
}

interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

function formatUtcDate(unixSeconds: number): string {
  if (!unixSeconds || unixSeconds <= 0) return "---- -- --";
  const d = new Date(unixSeconds * 1000);
  const y = d.getUTCFullYear();
  const m = String(d.getUTCMonth() + 1).padStart(2, "0");
  const day = String(d.getUTCDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

function formatNumber(n: number): string {
  return n.toLocaleString("en-US");
}

function colorForKind(kind: AttributionKind, palette: CinemaPalette): string {
  if (kind === "ai-autonomous") return palette.aiAutoHex;
  if (kind === "ai-assisted") return palette.aiAssistedHex;
  return palette.humanHex;
}

function colorForStoryEvent(kind: StoryEventKind, palette: CinemaPalette): string {
  switch (kind) {
    case "genesis":
      return palette.humanHex;
    case "release":
      return palette.aiAssistedHex;
    case "module-born":
      return "#2DD4BF";
    case "ai-first":
      return palette.aiAutoHex;
    case "surge":
      return "#818CF8";
  }
}

function drawRoundedRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number,
): void {
  const radius = Math.min(r, w * 0.5, h * 0.5);
  ctx.beginPath();
  ctx.moveTo(x + radius, y);
  ctx.arcTo(x + w, y, x + w, y + h, radius);
  ctx.arcTo(x + w, y + h, x, y + h, radius);
  ctx.arcTo(x, y + h, x, y, radius);
  ctx.arcTo(x, y, x + w, y, radius);
  ctx.closePath();
}

function truncateText(ctx: CanvasRenderingContext2D, text: string, maxWidth: number): string {
  if (maxWidth <= 8) return "";
  if (ctx.measureText(text).width <= maxWidth) return text;
  let lo = 0;
  let hi = text.length;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (ctx.measureText(`${text.slice(0, mid)}…`).width <= maxWidth) {
      lo = mid;
    } else {
      hi = mid - 1;
    }
  }
  return lo > 0 ? `${text.slice(0, lo)}…` : "…";
}

function rectsOverlap(a: Rect, b: Rect, margin = 6): boolean {
  return !(
    a.x + a.w + margin < b.x ||
    b.x + b.w + margin < a.x ||
    a.y + a.h + margin < b.y ||
    b.y + b.h + margin < a.y
  );
}

function worldToScreen(
  wx: number,
  wy: number,
  cam: CameraState,
  w: number,
  h: number,
): { x: number; y: number } {
  const aspect = w / Math.max(h, 1);
  const ndcX = (wx - cam.x) / (cam.halfExtentY * aspect);
  const ndcY = (wy - cam.y) / cam.halfExtentY;
  return {
    x: (ndcX * 0.5 + 0.5) * w,
    y: (0.5 - ndcY * 0.5) * h,
  };
}

/**
 * Architectural & narrative HUD renderer:
 * World-projected module labels, live module leaderboard, story milestone spotlights with leader lines,
 * and an embedded history waveform + milestone track.
 */
export class CinemaHudRenderer {
  private readonly canvas: HTMLCanvasElement;
  private readonly ctx: CanvasRenderingContext2D;

  constructor(canvas: HTMLCanvasElement) {
    this.canvas = canvas;
    const ctx = canvas.getContext("2d");
    if (!ctx) {
      throw new Error("2D Canvas context is unavailable for HUD rendering.");
    }
    this.ctx = ctx;
  }

  resize(width: number, height: number): void {
    const w = Math.max(64, Math.floor(width));
    const h = Math.max(64, Math.floor(height));
    if (this.canvas.width !== w) this.canvas.width = w;
    if (this.canvas.height !== h) this.canvas.height = h;
  }

  render(snap: SimulationSnapshot, options: HudRenderOptions): void {
    const ctx = this.ctx;
    const w = this.canvas.width;
    const h = this.canvas.height;
    const palette = CINEMA_THEMES[options.theme];

    ctx.clearRect(0, 0, w, h);
    ctx.save();
    ctx.textBaseline = "alphabetic";

    if (options.aspect === "9:16") {
      this.renderPortraitHud(ctx, w, h, snap, options, palette);
    } else {
      this.renderLandscapeHud(ctx, w, h, snap, options, palette);
    }

    ctx.restore();
  }

  private renderLandscapeHud(
    ctx: CanvasRenderingContext2D,
    w: number,
    h: number,
    snap: SimulationSnapshot,
    options: HudRenderOptions,
    palette: CinemaPalette,
  ): void {
    const s = Math.min(w / 1920, h / 1080);
    const padX = Math.round(48 * s);
    const padY = Math.round(40 * s);

    // Reserve HUD zones so world-projected module labels never collide with panels.
    const blockedZones: Rect[] = [];

    // 1. Top-left: Repository title + live rolling date + commit/file counters.
    ctx.textAlign = "left";
    ctx.font = `700 ${Math.round(34 * s)}px ${FONT_SANS}`;
    ctx.fillStyle = palette.hudText;
    ctx.fillText(truncateText(ctx, options.repoName, w * 0.32), padX, padY + Math.round(28 * s));

    ctx.font = `600 ${Math.round(26 * s)}px ${FONT_MONO}`;
    ctx.fillStyle = palette.humanHex;
    ctx.fillText(formatUtcDate(snap.currentTs), padX, padY + Math.round(62 * s));

    ctx.font = `500 ${Math.round(15 * s)}px ${FONT_MONO}`;
    ctx.fillStyle = palette.hudMuted;
    ctx.fillText(
      `COMMITS ${formatNumber(snap.commitsApplied)} / ${formatNumber(snap.totalCommits)}  ·  FILES ${formatNumber(snap.activeFiles)}`,
      padX,
      padY + Math.round(88 * s),
    );
    blockedZones.push({ x: padX - 8, y: padY - 8, w: Math.round(420 * s), h: Math.round(115 * s) });

    // 2. Left sidebar: Top 6 Core Modules live architecture breakdown.
    const sidebarW = Math.round(305 * s);
    const sidebarY = padY + Math.round(126 * s);
    const sidebarH = this.drawModuleLeaderboard(ctx, padX, sidebarY, sidebarW, s, snap, palette, 6);
    if (sidebarH > 0) {
      blockedZones.push({ x: padX - 8, y: sidebarY - 8, w: sidebarW + 16, h: sidebarH + 16 });
    }

    // 3. Top-right: Human vs AI live dual-color attribution card.
    const cardW = Math.round(450 * s);
    const cardH = Math.round(98 * s);
    const cardX = w - padX - cardW;
    this.drawAttributionCard(ctx, cardX, padY - Math.round(4 * s), cardW, cardH, s, snap, palette);
    blockedZones.push({ x: cardX - 8, y: padY - 12, w: cardW + 16, h: cardH + 20 });

    // 4. Bottom full-width embedded Storyline Waveform + Milestones Track.
    const waveH = Math.round(74 * s);
    const waveY = h - padY - waveH + Math.round(10 * s);
    const waveW = w - padX * 2;
    this.drawStorylineWaveform(
      ctx,
      padX,
      waveY,
      waveW,
      waveH,
      s,
      snap,
      options,
      palette,
      false,
    );

    // Compact 2-line live Commit Ticker directly above the storyline track on the left.
    const tickerW = Math.min(Math.round(760 * s), waveW * 0.68);
    this.drawCommitTicker(ctx, padX, waveY - Math.round(18 * s), tickerW, s, snap, palette, 2);

    if (!options.noWatermark) {
      this.drawWatermark(ctx, w - padX, waveY - Math.round(16 * s), s, palette, "right");
    }
    blockedZones.push({ x: 0, y: waveY - Math.round(78 * s), w, h: h - (waveY - Math.round(78 * s)) });

    // 5. Top-center: Story Milestone Spotlight card (plus leader line to target module!).
    let milestoneRect: Rect | null = null;
    if (snap.activeMilestone) {
      milestoneRect = this.drawMilestoneSpotlight(
        ctx,
        w * 0.54,
        padY + Math.round(2 * s),
        s,
        w,
        h,
        snap,
        snap.activeMilestone,
        palette,
      );
      if (milestoneRect) blockedZones.push(milestoneRect);
    }

    // 6. World-projected Module Architecture Labels (collision-free over open constellation space).
    this.drawConstellationLabels(ctx, w, h, s, snap, palette, blockedZones, 9);
  }

  private renderPortraitHud(
    ctx: CanvasRenderingContext2D,
    w: number,
    h: number,
    snap: SimulationSnapshot,
    options: HudRenderOptions,
    palette: CinemaPalette,
  ): void {
    const s = Math.min(w / 1080, h / 1920);
    const padX = Math.round(46 * s);
    const topY = Math.round(58 * s);
    const blockedZones: Rect[] = [];

    // 1. Top safe zone: Centered repo title + rolling date + counters.
    ctx.textAlign = "center";
    ctx.font = `700 ${Math.round(42 * s)}px ${FONT_SANS}`;
    ctx.fillStyle = palette.hudText;
    ctx.fillText(truncateText(ctx, options.repoName, w - padX * 2), w * 0.5, topY + Math.round(32 * s));

    ctx.font = `600 ${Math.round(35 * s)}px ${FONT_MONO}`;
    ctx.fillStyle = palette.humanHex;
    ctx.fillText(formatUtcDate(snap.currentTs), w * 0.5, topY + Math.round(76 * s));

    ctx.font = `500 ${Math.round(20 * s)}px ${FONT_MONO}`;
    ctx.fillStyle = palette.hudMuted;
    ctx.fillText(
      `COMMITS ${formatNumber(snap.commitsApplied)} / ${formatNumber(snap.totalCommits)}  ·  FILES ${formatNumber(snap.activeFiles)}`,
      w * 0.5,
      topY + Math.round(110 * s),
    );
    blockedZones.push({ x: 0, y: 0, w, h: topY + Math.round(135 * s) });

    if (snap.activeMilestone) {
      const rect = this.drawMilestoneSpotlight(
        ctx,
        w * 0.5,
        topY + Math.round(136 * s),
        s * 1.06,
        w,
        h,
        snap,
        snap.activeMilestone,
        palette,
      );
      if (rect) blockedZones.push(rect);
    }

    // 2. Bottom safe zone: Human vs AI ratio card + embedded storyline waveform + 1-line ticker + watermark.
    const bottomPad = Math.round(48 * s);
    const cardW = w - padX * 2;
    const waveH = Math.round(92 * s);
    const tickerH = Math.round(36 * s);
    const attrH = Math.round(112 * s);

    const waveY = h - bottomPad - waveH - Math.round(14 * s);
    const tickerY = waveY - Math.round(16 * s);
    const attrY = tickerY - tickerH - attrH + Math.round(8 * s);

    this.drawAttributionCard(ctx, padX, attrY, cardW, attrH, s * 1.12, snap, palette);
    this.drawCommitTicker(ctx, padX, tickerY, cardW, s * 1.08, snap, palette, 1);
    this.drawStorylineWaveform(ctx, padX, waveY, cardW, waveH, s * 1.1, snap, options, palette, true);

    if (!options.noWatermark) {
      this.drawWatermark(ctx, w * 0.5, h - Math.round(20 * s), s * 1.02, palette, "center");
    }
    blockedZones.push({ x: 0, y: attrY - Math.round(18 * s), w, h: h - attrY + Math.round(18 * s) });

    // 3. World-projected top 6 module labels inside central portrait safe window.
    this.drawConstellationLabels(ctx, w, h, s * 1.12, snap, palette, blockedZones, 6);
  }

  private drawModuleLeaderboard(
    ctx: CanvasRenderingContext2D,
    x: number,
    y: number,
    w: number,
    s: number,
    snap: SimulationSnapshot,
    palette: CinemaPalette,
    maxItems: number,
  ): number {
    const activeModules = snap.modules
      .filter((m) => m.activeFiles > 0 && m.key !== "(root)")
      .sort((a, b) => b.activeFiles - a.activeFiles || b.totalTouches - a.totalTouches)
      .slice(0, maxItems);

    if (activeModules.length === 0) return 0;

    const headerH = Math.round(32 * s);
    const rowH = Math.round(34 * s);
    const pad = Math.round(14 * s);
    const totalH = headerH + activeModules.length * rowH + pad;
    const maxFiles = Math.max(1, activeModules[0].activeFiles);

    ctx.save();
    drawRoundedRect(ctx, x, y, w, totalH, 12 * s);
    ctx.fillStyle = palette.hudPanelBg;
    ctx.fill();
    ctx.lineWidth = Math.max(1, 1 * s);
    ctx.strokeStyle = palette.hudBorder;
    ctx.stroke();

    ctx.textAlign = "left";
    ctx.font = `600 ${Math.round(11.5 * s)}px ${FONT_MONO}`;
    ctx.fillStyle = palette.hudMuted;
    ctx.fillText("ARCHITECTURE MODULES", x + pad, y + Math.round(22 * s));

    const barMaxW = w - pad * 2;
    for (let i = 0; i < activeModules.length; i++) {
      const m = activeModules[i];
      const rowTop = y + headerH + i * rowH;
      const labelY = rowTop + Math.round(14 * s);
      const isHot = m.heat > 0.25;
      const hasAi = m.aiTouches > 0;
      const accent =
        m.aiGlow > 0.25
          ? colorForKind(m.lastKind, palette)
          : isHot
            ? palette.humanHex
            : palette.hudText;

      ctx.textAlign = "left";
      ctx.font = `${isHot ? 600 : 500} ${Math.round(13.5 * s)}px ${FONT_MONO}`;
      ctx.fillStyle = accent;
      ctx.fillText(truncateText(ctx, m.key, barMaxW * 0.72), x + pad, labelY);

      ctx.textAlign = "right";
      ctx.font = `500 ${Math.round(12.5 * s)}px ${FONT_MONO}`;
      ctx.fillStyle = palette.hudMuted;
      ctx.fillText(formatNumber(m.activeFiles), x + w - pad, labelY);

      // Proportional module bar with Human + AI tint.
      const barY = rowTop + Math.round(20 * s);
      const barH = Math.max(3, Math.round(4.5 * s));
      drawRoundedRect(ctx, x + pad, barY, barMaxW, barH, barH * 0.5);
      ctx.fillStyle = "rgba(255, 255, 255, 0.06)";
      ctx.fill();

      const fillW = Math.max(6 * s, (m.activeFiles / maxFiles) * barMaxW);
      const aiShare = m.totalTouches > 0 ? Math.min(1, m.aiTouches / m.totalTouches) : 0;
      const humanW = fillW * (1 - aiShare);
      const aiW = fillW - humanW;

      ctx.save();
      drawRoundedRect(ctx, x + pad, barY, fillW, barH, barH * 0.5);
      ctx.clip();
      ctx.fillStyle = isHot ? palette.humanHex : "rgba(56, 189, 248, 0.58)";
      ctx.fillRect(x + pad, barY, humanW, barH);
      if (hasAi && aiW > 0.5) {
        ctx.fillStyle = m.lastKind === "ai-autonomous" ? palette.aiAutoHex : palette.aiAssistedHex;
        ctx.fillRect(x + pad + humanW, barY, aiW, barH);
      }
      ctx.restore();
    }

    ctx.restore();
    return totalH;
  }

  private drawConstellationLabels(
    ctx: CanvasRenderingContext2D,
    w: number,
    h: number,
    s: number,
    snap: SimulationSnapshot,
    palette: CinemaPalette,
    blockedZones: readonly Rect[],
    maxLabels: number,
  ): void {
    const spotlightMod = snap.activeMilestone?.modulePath;
    const candidates = snap.modules
      .filter((m) => m.activeFiles > 0 && m.key !== "(root)")
      .sort((a, b) => {
        const aSpot = a.key === spotlightMod ? 10_000 : 0;
        const bSpot = b.key === spotlightMod ? 10_000 : 0;
        return (
          bSpot +
          b.activeFiles +
          b.heat * 60 +
          b.aiGlow * 90 -
          (aSpot + a.activeFiles + a.heat * 60 + a.aiGlow * 90)
        );
      })
      .slice(0, maxLabels + 4);

    const placed: Rect[] = [...blockedZones];
    const fontSize = Math.round(13 * s);
    const padX = Math.round(10 * s);
    const pillH = Math.round(24 * s);
    let rendered = 0;

    ctx.save();
    for (const m of candidates) {
      if (rendered >= maxLabels) break;

      const hubScreen = worldToScreen(m.x, m.y, snap.camera, w, h);
      const radiusPx = (m.radius / Math.max(snap.camera.halfExtentY, 0.001)) * (h * 0.5);
      if (
        hubScreen.x < 24 ||
        hubScreen.x > w - 24 ||
        hubScreen.y < 24 ||
        hubScreen.y > h - 24
      ) {
        continue;
      }

      const isSpotlight = m.key === spotlightMod;
      const isAiActive = m.aiGlow > 0.2;
      const countText = `${m.activeFiles}`;
      const aiTag = isAiActive && m.lastAiTool ? ` · ${m.lastAiTool}` : "";

      ctx.font = `600 ${fontSize}px ${FONT_MONO}`;
      const nameW = ctx.measureText(m.key).width;
      ctx.font = `500 ${Math.round(11.5 * s)}px ${FONT_MONO}`;
      const metaW = ctx.measureText(` ${countText}${aiTag}`).width;
      const dotSpace = Math.round(14 * s);
      const pillW = Math.round(padX * 2 + dotSpace + nameW + metaW);

      // Prefer hovering cleanly above the module perimeter ring; fallback below or sideways if blocked.
      const offsetTop = Math.min(radiusPx + 14 * s, 96 * s);
      const offsets: Array<[number, number]> = [
        [hubScreen.x - pillW * 0.5, hubScreen.y - offsetTop - pillH * 0.5],
        [hubScreen.x - pillW * 0.5, hubScreen.y + offsetTop - pillH * 0.5],
        [hubScreen.x + radiusPx * 0.65, hubScreen.y - pillH * 0.5],
        [hubScreen.x - radiusPx * 0.65 - pillW, hubScreen.y - pillH * 0.5],
      ];

      let chosenRect: Rect | null = null;
      for (const [cx, cy] of offsets) {
        const rect: Rect = {
          x: Math.max(12, Math.min(w - pillW - 12, cx)),
          y: Math.max(12, Math.min(h - pillH - 12, cy)),
          w: pillW,
          h: pillH,
        };
        if (!placed.some((p) => rectsOverlap(rect, p, Math.round(6 * s)))) {
          chosenRect = rect;
          break;
        }
      }
      if (!chosenRect) continue;

      placed.push(chosenRect);
      rendered++;

      const accent = isAiActive
        ? colorForKind(m.lastKind, palette)
        : isSpotlight
          ? palette.aiAssistedHex
          : m.heat > 0.3
            ? palette.humanHex
            : "rgba(155, 184, 223, 0.85)";

      // Subtle architectural leader line connecting label pill to module hexagonal hub.
      const anchorX = chosenRect.x + chosenRect.w * 0.5;
      const anchorY =
        chosenRect.y + chosenRect.h < hubScreen.y ? chosenRect.y + chosenRect.h : chosenRect.y;
      ctx.beginPath();
      ctx.moveTo(anchorX, anchorY);
      ctx.lineTo(hubScreen.x, hubScreen.y);
      ctx.strokeStyle = isSpotlight || isAiActive ? accent : "rgba(125, 166, 219, 0.32)";
      ctx.lineWidth = Math.max(1, 1.1 * s);
      ctx.stroke();

      // Pill backdrop.
      drawRoundedRect(ctx, chosenRect.x, chosenRect.y, chosenRect.w, chosenRect.h, 7 * s);
      ctx.fillStyle = isSpotlight ? "rgba(16, 22, 38, 0.9)" : "rgba(8, 12, 22, 0.78)";
      ctx.fill();
      ctx.lineWidth = Math.max(1, (isSpotlight || isAiActive ? 1.4 : 1) * s);
      ctx.strokeStyle = isSpotlight || isAiActive ? accent : "rgba(125, 166, 219, 0.28)";
      ctx.stroke();

      // Status dot.
      const textY = chosenRect.y + Math.round(16 * s);
      ctx.beginPath();
      ctx.arc(chosenRect.x + padX + 3.5 * s, textY - 4.5 * s, 3.2 * s, 0, Math.PI * 2);
      ctx.fillStyle = accent;
      ctx.fill();

      // Module name + active file count.
      ctx.textAlign = "left";
      ctx.font = `600 ${fontSize}px ${FONT_MONO}`;
      ctx.fillStyle = palette.hudText;
      ctx.fillText(m.key, chosenRect.x + padX + dotSpace, textY);

      ctx.font = `500 ${Math.round(11.5 * s)}px ${FONT_MONO}`;
      ctx.fillStyle = isAiActive ? accent : palette.hudMuted;
      ctx.fillText(` ${countText}${aiTag}`, chosenRect.x + padX + dotSpace + nameW, textY);
    }
    ctx.restore();
  }

  private drawStorylineWaveform(
    ctx: CanvasRenderingContext2D,
    x: number,
    y: number,
    w: number,
    h: number,
    s: number,
    snap: SimulationSnapshot,
    options: HudRenderOptions,
    palette: CinemaPalette,
    compact: boolean,
  ): void {
    const bins = options.activityBins;
    const storyEvents = options.storyEvents;
    const totalFrames = Math.max(1, options.totalFrames - 1);

    ctx.save();
    drawRoundedRect(ctx, x, y, w, h, 12 * s);
    ctx.fillStyle = palette.hudPanelBg;
    ctx.fill();
    ctx.lineWidth = Math.max(1, 1.1 * s);
    ctx.strokeStyle = palette.hudBorder;
    ctx.stroke();

    const padX = Math.round(16 * s);
    const trackX = x + padX;
    const trackW = w - padX * 2;
    const topLabelBand = Math.round(24 * s);
    const waveBottom = y + h - Math.round(10 * s);
    const waveMaxH = Math.max(14, waveBottom - (y + topLabelBand));

    // Baseline rule
    ctx.beginPath();
    ctx.moveTo(trackX, waveBottom);
    ctx.lineTo(trackX + trackW, waveBottom);
    ctx.strokeStyle = "rgba(184, 204, 232, 0.16)";
    ctx.lineWidth = Math.max(1, 1 * s);
    ctx.stroke();

    // Draw 120-bin activity spectrum: past bins illuminated (Human cyan + AI amber), future bins muted preview.
    if (bins.length > 0) {
      let peakBin = 1;
      for (const b of bins) {
        const sum = b.humanCommits + b.aiCommits;
        if (sum > peakBin) peakBin = sum;
      }

      const barGap = Math.max(1, 2 * s);
      const barW = Math.max(1.5, trackW / bins.length - barGap);

      for (let i = 0; i < bins.length; i++) {
        const b = bins[i];
        const sum = b.humanCommits + b.aiCommits;
        if (sum <= 0) continue;

        const bx = trackX + b.progress * (trackW - barW);
        const totalBarH = Math.max(2 * s, Math.pow(sum / peakBin, 0.72) * waveMaxH);
        const isPast = b.progress <= snap.progress + 0.004;

        if (!isPast) {
          ctx.fillStyle = "rgba(148, 175, 210, 0.16)";
          ctx.fillRect(bx, waveBottom - totalBarH, barW, totalBarH);
          continue;
        }

        const aiFrac = b.aiCommits / sum;
        const aiH = totalBarH * aiFrac;
        const humanH = totalBarH - aiH;

        if (humanH > 0.5) {
          ctx.fillStyle = "rgba(56, 189, 248, 0.72)";
          ctx.fillRect(bx, waveBottom - humanH, barW, humanH);
        }
        if (aiH > 0.5) {
          ctx.fillStyle = palette.aiAssistedHex;
          ctx.fillRect(bx, waveBottom - totalBarH, barW, aiH);
        }
      }
    }

    // Story Milestone flags pinned directly onto the timeline track.
    ctx.font = `600 ${Math.round((compact ? 10.5 : 11) * s)}px ${FONT_MONO}`;
    let lastLabelRight = -Infinity;
    for (const ev of storyEvents) {
      const ratio = Math.min(1, Math.max(0, ev.frame / totalFrames));
      const mx = trackX + ratio * trackW;
      const reached = ratio <= snap.progress + 0.004;
      const evColor = colorForStoryEvent(ev.kind, palette);

      ctx.beginPath();
      ctx.moveTo(mx, y + topLabelBand - 3 * s);
      ctx.lineTo(mx, waveBottom);
      ctx.strokeStyle = reached ? evColor : "rgba(184, 204, 232, 0.2)";
      ctx.lineWidth = Math.max(1, (reached ? 1.5 : 1) * s);
      ctx.stroke();

      ctx.beginPath();
      ctx.arc(mx, y + topLabelBand - 3 * s, 2.8 * s, 0, Math.PI * 2);
      ctx.fillStyle = reached ? evColor : "rgba(184, 204, 232, 0.3)";
      ctx.fill();

      const shortLabel =
        ev.kind === "genesis"
          ? "START"
          : ev.kind === "ai-first"
            ? "AI ERA"
            : ev.kind === "release"
              ? ev.title
              : ev.kind === "module-born"
                ? ev.title.split("/").pop() || ev.title
                : "SURGE";
      const labelW = ctx.measureText(shortLabel).width;
      const clampedX = Math.max(trackX + labelW * 0.5, Math.min(trackX + trackW - labelW * 0.5, mx));

      if (clampedX - labelW * 0.5 > lastLabelRight + 10 * s) {
        ctx.textAlign = "center";
        ctx.fillStyle = reached ? evColor : "rgba(184, 204, 232, 0.42)";
        ctx.fillText(shortLabel, clampedX, y + Math.round(16 * s));
        lastLabelRight = clampedX + labelW * 0.5;
      }
    }

    // Crisp glowing playhead cursor.
    const headX = trackX + Math.min(1, Math.max(0, snap.progress)) * trackW;
    ctx.beginPath();
    ctx.moveTo(headX, y + topLabelBand - 4 * s);
    ctx.lineTo(headX, waveBottom + 2 * s);
    ctx.strokeStyle = "#E0F2FE";
    ctx.lineWidth = Math.max(1.5, 2 * s);
    ctx.stroke();

    ctx.restore();
  }

  private drawAttributionCard(
    ctx: CanvasRenderingContext2D,
    x: number,
    y: number,
    w: number,
    h: number,
    s: number,
    snap: SimulationSnapshot,
    palette: CinemaPalette,
  ): void {
    const total = snap.cumHuman + snap.cumAi;
    const aiRatio = total > 0 ? snap.cumAi / total : 0;
    const humanRatio = total > 0 ? snap.cumHuman / total : 1;

    ctx.save();
    drawRoundedRect(ctx, x, y, w, h, 14 * s);
    ctx.fillStyle = palette.hudPanelBg;
    ctx.fill();
    ctx.lineWidth = Math.max(1, 1.2 * s);
    ctx.strokeStyle = palette.hudBorder;
    ctx.stroke();

    const innerPad = Math.round(18 * s);
    const barX = x + innerPad;
    const barW = w - innerPad * 2;
    const labelY = y + Math.round(28 * s);

    const dotR = Math.max(3, 4.5 * s);
    ctx.beginPath();
    ctx.arc(barX + dotR, labelY - 5 * s, dotR, 0, Math.PI * 2);
    ctx.fillStyle = palette.humanHex;
    ctx.fill();

    ctx.textAlign = "left";
    ctx.font = `600 ${Math.round(15 * s)}px ${FONT_MONO}`;
    ctx.fillStyle = palette.hudText;
    ctx.fillText(`HUMAN ${(humanRatio * 100).toFixed(1)}%`, barX + dotR * 2 + 8 * s, labelY);

    ctx.textAlign = "right";
    const aiText = `AI ${(aiRatio * 100).toFixed(1)}%`;
    ctx.fillStyle = snap.cumAi > 0 ? palette.aiAssistedHex : palette.hudMuted;
    ctx.fillText(aiText, barX + barW, labelY);

    const aiTextWidth = ctx.measureText(aiText).width;
    ctx.beginPath();
    ctx.arc(barX + barW - aiTextWidth - dotR - 8 * s, labelY - 5 * s, dotR, 0, Math.PI * 2);
    ctx.fillStyle = snap.cumAi > 0 ? palette.aiAssistedHex : palette.hudMuted;
    ctx.fill();

    const barY = y + Math.round(44 * s);
    const barH = Math.max(6, Math.round(10 * s));
    drawRoundedRect(ctx, barX, barY, barW, barH, barH * 0.5);
    ctx.fillStyle = "rgba(255, 255, 255, 0.08)";
    ctx.fill();

    ctx.save();
    drawRoundedRect(ctx, barX, barY, barW, barH, barH * 0.5);
    ctx.clip();

    const humanW = barW * humanRatio;
    if (humanW > 0.5) {
      const hg = ctx.createLinearGradient(barX, barY, barX + humanW, barY);
      hg.addColorStop(0, "rgba(56, 189, 248, 0.72)");
      hg.addColorStop(1, palette.humanHex);
      ctx.fillStyle = hg;
      ctx.fillRect(barX, barY, humanW, barH);
    }

    const aiW = barW - humanW;
    if (aiW > 0.5) {
      const ag = ctx.createLinearGradient(barX + humanW, barY, barX + barW, barY);
      ag.addColorStop(0, palette.aiAssistedHex);
      ag.addColorStop(1, palette.aiAutoHex);
      ctx.fillStyle = ag;
      ctx.fillRect(barX + humanW, barY, aiW, barH);
    }
    ctx.restore();

    const subY = y + h - Math.round(14 * s);
    ctx.font = `500 ${Math.round(13.5 * s)}px ${FONT_MONO}`;
    ctx.textAlign = "left";
    ctx.fillStyle = palette.hudMuted;

    const toolEntries = Object.entries(snap.aiByTool).sort((a, b) => b[1] - a[1]);
    if (toolEntries.length > 0) {
      const summary = toolEntries
        .slice(0, 3)
        .map(([tool, cnt]) => `${tool} ${cnt}`)
        .join(" · ");
      ctx.fillText(truncateText(ctx, summary, barW * 0.74), barX, subY);
    } else {
      ctx.fillText("HUMAN CRAFTED", barX, subY);
    }

    ctx.textAlign = "right";
    ctx.fillText(`${formatNumber(snap.cumHuman)} / ${formatNumber(snap.cumAi)}`, barX + barW, subY);
    ctx.restore();
  }

  private drawMilestoneSpotlight(
    ctx: CanvasRenderingContext2D,
    centerX: number,
    topY: number,
    s: number,
    w: number,
    h: number,
    snap: SimulationSnapshot,
    card: ActiveMilestoneCard,
    palette: CinemaPalette,
  ): Rect | null {
    const fadeIn = Math.min(1, 0.45 + (card.age / 0.14) * 0.55);
    const fadeOut = Math.min(1, Math.max(0, (card.duration - card.age) / 0.4));
    const opacity = Math.min(fadeIn, fadeOut);
    if (opacity <= 0.01) return null;

    const slideY = (1 - Math.min(1, card.age / 0.14)) * 10 * s;
    const y = topY + slideY;
    const accent = colorForStoryEvent(card.kind, palette);

    ctx.save();
    ctx.globalAlpha = opacity;

    ctx.font = `700 ${Math.round(25 * s)}px ${FONT_MONO}`;
    const titleWidth = ctx.measureText(card.tag).width;
    ctx.font = `500 ${Math.round(13.5 * s)}px ${FONT_SANS}`;
    const msgText = card.message ? truncateText(ctx, card.message, 380 * s) : "";
    const msgWidth = msgText ? ctx.measureText(msgText).width : 0;

    const cardW = Math.max(260 * s, Math.max(titleWidth, msgWidth) + 64 * s);
    const cardH = Math.round((msgText ? 86 : 66) * s);
    const x = Math.max(20, Math.min(w - cardW - 20, centerX - cardW * 0.5));
    const actualCenterX = x + cardW * 0.5;

    // Optional architectural focus laser connecting milestone spotlight card directly to target module.
    if (card.modulePath) {
      const targetMod: ModuleCluster | undefined = snap.modules.find((m) => m.key === card.modulePath);
      if (targetMod && targetMod.activeFiles > 0) {
        const pt = worldToScreen(targetMod.x, targetMod.y, snap.camera, w, h);
        if (pt.x > 30 && pt.x < w - 30 && pt.y > y + cardH + 16 && pt.y < h - 80) {
          ctx.beginPath();
          ctx.moveTo(actualCenterX, y + cardH);
          ctx.lineTo(actualCenterX, y + cardH + 18 * s);
          ctx.lineTo(pt.x, pt.y);
          ctx.strokeStyle = accent;
          ctx.globalAlpha = opacity * 0.42;
          ctx.lineWidth = Math.max(1, 1.3 * s);
          ctx.setLineDash([4 * s, 4 * s]);
          ctx.stroke();
          ctx.setLineDash([]);
          ctx.globalAlpha = opacity;

          ctx.beginPath();
          ctx.arc(pt.x, pt.y, 5 * s, 0, Math.PI * 2);
          ctx.strokeStyle = accent;
          ctx.lineWidth = Math.max(1.2, 1.6 * s);
          ctx.stroke();
        }
      }
    }

    drawRoundedRect(ctx, x, y, cardW, cardH, 14 * s);
    ctx.fillStyle = "rgba(10, 15, 29, 0.94)";
    ctx.fill();
    ctx.lineWidth = Math.max(1.2, 1.8 * s);
    ctx.strokeStyle = accent;
    ctx.stroke();

    // Accent bar on top edge
    ctx.fillStyle = accent;
    drawRoundedRect(ctx, actualCenterX - 28 * s, y + 7 * s, 56 * s, 3 * s, 2 * s);
    ctx.fill();

    ctx.textAlign = "center";
    ctx.font = `700 ${Math.round(11.5 * s)}px ${FONT_MONO}`;
    ctx.fillStyle = accent;
    ctx.fillText(card.badge, actualCenterX, y + 25 * s);

    ctx.font = `700 ${Math.round(24 * s)}px ${FONT_MONO}`;
    ctx.fillStyle = palette.hudText;
    ctx.fillText(card.tag, actualCenterX, y + 53 * s);

    if (msgText) {
      ctx.font = `500 ${Math.round(13.5 * s)}px ${FONT_SANS}`;
      ctx.fillStyle = palette.hudMuted;
      ctx.fillText(msgText, actualCenterX, y + 74 * s);
    }

    ctx.restore();
    return { x: x - 6, y: y - 6, w: cardW + 12, h: cardH + 12 };
  }

  private drawCommitTicker(
    ctx: CanvasRenderingContext2D,
    x: number,
    bottomY: number,
    maxW: number,
    s: number,
    snap: SimulationSnapshot,
    palette: CinemaPalette,
    maxLines: number,
  ): void {
    const items = snap.recentCommits.slice(0, maxLines);
    if (items.length === 0) return;

    const rowH = Math.round(26 * s);
    const fontSize = Math.round(14.5 * s);

    ctx.save();
    ctx.textAlign = "left";

    for (let i = 0; i < items.length; i++) {
      const item = items[i];
      const y = bottomY - (items.length - 1 - i) * rowH;
      const rowAlpha = Math.max(0.5, 1 - i * 0.24);
      const dotColor = colorForKind(item.kind, palette);

      ctx.globalAlpha = rowAlpha;

      const dotR = Math.max(2.5, 3.8 * s);
      ctx.beginPath();
      ctx.arc(x + dotR, y - 5 * s, dotR, 0, Math.PI * 2);
      ctx.fillStyle = dotColor;
      ctx.fill();

      let cursorX = x + dotR * 2 + 10 * s;

      // Module context badge makes every ticker entry architecturally meaningful.
      if (item.moduleKey && item.moduleKey !== "(root)") {
        ctx.font = `600 ${Math.round(12 * s)}px ${FONT_MONO}`;
        const modLabel = truncateText(ctx, item.moduleKey, maxW * 0.24);
        const modW = ctx.measureText(modLabel).width + 12 * s;
        drawRoundedRect(ctx, cursorX, y - 15 * s, modW, 19 * s, 5 * s);
        ctx.fillStyle = "rgba(56, 189, 248, 0.12)";
        ctx.fill();
        ctx.fillStyle = dotColor;
        ctx.fillText(modLabel, cursorX + 6 * s, y - 1 * s);
        cursorX += modW + 10 * s;
      }

      let badgeText: string;
      if (item.kind === "human") {
        badgeText = item.author;
      } else if (item.kind === "ai-autonomous") {
        const tool = item.aiTool ?? "AI";
        badgeText = item.author.toLowerCase().includes(tool.toLowerCase())
          ? `${tool} · Auto`
          : `${item.author} · ${tool}`;
      } else {
        badgeText = `${item.author} + ${item.aiTool ?? "AI"}`;
      }

      ctx.font = `500 ${Math.round(12.5 * s)}px ${FONT_MONO}`;
      const badgeShort = truncateText(ctx, badgeText, maxW * 0.26);
      const badgeW = ctx.measureText(badgeShort).width;

      const subjectMaxW = Math.max(80 * s, maxW - (cursorX - x) - badgeW - 18 * s);
      ctx.font = `500 ${fontSize}px ${FONT_SANS}`;
      ctx.fillStyle = i === 0 ? palette.hudText : palette.hudMuted;
      ctx.fillText(truncateText(ctx, item.subject, subjectMaxW), cursorX, y);

      ctx.textAlign = "right";
      ctx.font = `500 ${Math.round(12.5 * s)}px ${FONT_MONO}`;
      ctx.fillStyle = item.kind === "human" ? palette.hudMuted : dotColor;
      ctx.fillText(badgeShort, x + maxW, y);
      ctx.textAlign = "left";
    }

    ctx.restore();
  }

  private drawWatermark(
    ctx: CanvasRenderingContext2D,
    x: number,
    y: number,
    s: number,
    palette: CinemaPalette,
    align: CanvasTextAlign,
  ): void {
    ctx.save();
    ctx.textAlign = align;
    ctx.font = `600 ${Math.round(13.5 * s)}px ${FONT_MONO}`;
    ctx.fillStyle = palette.hudMuted;
    ctx.globalAlpha = 0.45;
    ctx.fillText("commit-cinema", x, y);
    ctx.restore();
  }
}
