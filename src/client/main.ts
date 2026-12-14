import "./style.css";
import { CinemaHudRenderer } from "../renderer/hud.js";
import { CinemaSimulation, FIXED_DT } from "../renderer/layout.js";
import { WebGLCinemaEngine } from "../renderer/webglEngine.js";
import type {
  AspectRatio,
  CinemaTheme,
  CinemaViewConfig,
  TimelineApiResponse,
  TimelinePayload,
} from "../types.js";

declare global {
  interface Window {
    __COMMIT_CINEMA__?: {
      seekToFrame: (frame: number) => void;
      setAspect: (aspect: AspectRatio) => void;
      setTheme: (theme: CinemaTheme) => void;
      setPlaying: (playing: boolean) => void;
      compositeFrameTo: (targetCtx: CanvasRenderingContext2D) => void;
      getState: () => {
        frame: number;
        totalFrames: number;
        fps: number;
        aspect: AspectRatio;
        theme: CinemaTheme;
        activeFiles: number;
        cumHuman: number;
        cumAi: number;
        beams: number;
      };
    };
  }
}

function getPreviewResolution(
  aspect: AspectRatio,
  frameEl: HTMLElement,
): { width: number; height: number } {
  // Match displayed viewport resolution (capped at 1080p) so preview hits 60fps even on integrated GPUs.
  const rect = frameEl.getBoundingClientRect();
  const dpr = Math.min(window.devicePixelRatio || 1, 1.5);
  const maxW = aspect === "9:16" ? 1080 : 1920;
  const maxH = aspect === "9:16" ? 1920 : 1080;

  if (rect.width >= 100 && rect.height >= 100) {
    const targetRatio = aspect === "9:16" ? 9 / 16 : 16 / 9;
    const h = Math.min(maxH, Math.max(480, Math.round(rect.height * dpr)));
    const w = Math.min(maxW, Math.max(360, Math.round(h * targetRatio)));
    return { width: w, height: h };
  }
  return aspect === "9:16" ? { width: 720, height: 1280 } : { width: 1280, height: 720 };
}

class CinemaApp {
  private readonly viewportFrame = document.getElementById("viewport-frame") as HTMLDivElement;
  private readonly glCanvas = document.getElementById("gl-canvas") as HTMLCanvasElement;
  private readonly hudCanvas = document.getElementById("hud-canvas") as HTMLCanvasElement;
  private readonly statusOverlay = document.getElementById("status-overlay") as HTMLDivElement;
  private readonly statusText = document.getElementById("status-text") as HTMLDivElement;

  private readonly btnPlay = document.getElementById("btn-play") as HTMLButtonElement;
  private readonly playIcon = document.getElementById("play-icon") as HTMLSpanElement;
  private readonly btnRestart = document.getElementById("btn-restart") as HTMLButtonElement;
  private readonly scrubber = document.getElementById("scrubber") as HTMLInputElement;
  private readonly milestonesTrack = document.getElementById("scrubber-milestones") as HTMLDivElement;
  private readonly timeReadout = document.getElementById("time-readout") as HTMLSpanElement;
  private readonly fpsReadout = document.getElementById("fps-readout") as HTMLSpanElement;
  private readonly btnExport = document.getElementById("btn-export") as HTMLButtonElement;

  private sim!: CinemaSimulation;
  private glEngine!: WebGLCinemaEngine;
  private hudRenderer!: CinemaHudRenderer;
  private timeline!: TimelinePayload;
  private config!: CinemaViewConfig;

  private playing = true;
  private speed = 1;
  private rafId = 0;
  private lastRafTime = 0;
  private accumulator = 0;
  private fpsFrameCount = 0;
  private fpsSampleStart = 0;
  private measuredFps = 60;
  private isScrubbing = false;

  async init(): Promise<void> {
    this.showStatus("Loading local repository timeline…");

    try {
      const response = await fetch("/api/timeline", { cache: "no-store" });
      if (!response.ok) {
        throw new Error(`Failed to fetch /api/timeline (${response.status})`);
      }
      const data = (await response.json()) as TimelineApiResponse;
      this.timeline = data.timeline;
      this.config = data.config;

      document.title = `commit-cinema — ${this.timeline.meta.repoName}`;

      this.sim = new CinemaSimulation(this.timeline, this.config.aspect);
      this.glEngine = new WebGLCinemaEngine(this.glCanvas, this.config.theme);
      this.hudRenderer = new CinemaHudRenderer(this.hudCanvas);

      this.applyAspect(this.config.aspect);
      this.applyTheme(this.config.theme);
      this.populateMilestoneTicks();
      this.bindControls();
      this.exposeAutomationHook();

      // Render frame 0 immediately so the first paint is crisp and populated.
      this.sim.stepFrame();
      this.renderCurrentFrame();
      this.hideStatus();

      this.lastRafTime = performance.now();
      this.fpsSampleStart = this.lastRafTime;
      this.rafId = requestAnimationFrame((now) => this.loop(now));

      // Notify loopback CLI server when preview tab closes so process exits cleanly.
      window.addEventListener("pagehide", () => {
        navigator.sendBeacon?.("/api/shutdown");
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      this.showStatus(`Error: ${msg}`);
    }
  }

  private showStatus(text: string): void {
    this.statusText.textContent = text;
    this.statusOverlay.classList.remove("hidden");
  }

  private hideStatus(): void {
    this.statusOverlay.classList.add("hidden");
  }

  private applyAspect(aspect: AspectRatio): void {
    this.config.aspect = aspect;
    this.viewportFrame.dataset.aspect = aspect;
    // Snap camera immediately on aspect switch so paused portrait views never clip the galaxy edges.
    this.sim.setAspect(aspect, true);

    const { width, height } = getPreviewResolution(aspect, this.viewportFrame);
    this.glEngine.resize(width, height);
    this.hudRenderer.resize(width, height);

    document.querySelectorAll<HTMLButtonElement>("[data-aspect-btn]").forEach((btn) => {
      btn.classList.toggle("active", btn.dataset.aspectBtn === aspect);
    });

    this.renderCurrentFrame();
  }

  private applyTheme(theme: CinemaTheme): void {
    this.config.theme = theme;
    this.glEngine.setTheme(theme);

    document.querySelectorAll<HTMLButtonElement>("[data-theme-btn]").forEach((btn) => {
      btn.classList.toggle("active", btn.dataset.themeBtn === theme);
    });

    this.renderCurrentFrame();
  }

  private setPlaying(next: boolean): void {
    this.playing = next;
    this.playIcon.textContent = next ? "❚❚" : "▶";
    if (next) {
      if (this.sim.currentFrame >= this.sim.totalFrames) {
        this.sim.reset();
      }
      this.lastRafTime = performance.now();
      this.accumulator = 0;
    }
  }

  private populateMilestoneTicks(): void {
    this.milestonesTrack.innerHTML = "";
    const total = Math.max(1, this.timeline.meta.totalFrames - 1);
    const events = this.timeline.storyEvents?.length
      ? this.timeline.storyEvents
      : this.timeline.milestones.map((m) => ({
          kind: "release" as const,
          badge: "RELEASE",
          title: m.tag,
          detail: m.message ?? "",
          frame: m.frame,
        }));

    for (const ev of events) {
      const tick = document.createElement("div");
      tick.className = "milestone-tick";
      tick.style.left = `${(ev.frame / total) * 100}%`;
      tick.title = `${ev.badge}: ${ev.title}${ev.detail ? ` — ${ev.detail}` : ""}`;
      if (ev.kind === "ai-first") {
        tick.style.background = "#a855f7";
      } else if (ev.kind === "module-born") {
        tick.style.background = "#2dd4bf";
      }
      this.milestonesTrack.appendChild(tick);
    }
    this.scrubber.max = String(Math.max(1, this.timeline.meta.totalFrames - 1));
  }

  private bindControls(): void {
    this.btnPlay.addEventListener("click", () => this.setPlaying(!this.playing));

    this.btnRestart.addEventListener("click", () => {
      this.sim.reset();
      this.sim.stepFrame();
      this.renderCurrentFrame();
      this.setPlaying(true);
    });

    this.scrubber.addEventListener("pointerdown", () => {
      this.isScrubbing = true;
    });
    window.addEventListener("pointerup", () => {
      this.isScrubbing = false;
    });

    this.scrubber.addEventListener("input", () => {
      const targetFrame = Number.parseInt(this.scrubber.value, 10) || 0;
      this.sim.seekToFrame(targetFrame);
      this.renderCurrentFrame();
    });

    document.querySelectorAll<HTMLButtonElement>("[data-aspect-btn]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const val = btn.dataset.aspectBtn;
        if (val === "16:9" || val === "9:16") {
          this.applyAspect(val);
        }
      });
    });

    document.querySelectorAll<HTMLButtonElement>("[data-theme-btn]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const val = btn.dataset.themeBtn;
        if (val === "obsidian" || val === "cyber-amber" || val === "nord-frost") {
          this.applyTheme(val);
        }
      });
    });

    document.querySelectorAll<HTMLButtonElement>("[data-speed-btn]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const nextSpeed = Number(btn.dataset.speedBtn);
        if (Number.isFinite(nextSpeed) && nextSpeed > 0) {
          this.speed = nextSpeed;
          document.querySelectorAll<HTMLButtonElement>("[data-speed-btn]").forEach((b) => {
            b.classList.toggle("active", b === btn);
          });
        }
      });
    });

    this.btnExport.addEventListener("click", () => {
      const original = this.btnExport.textContent;
      this.btnExport.textContent = "WebCodecs Export (M3)";
      setTimeout(() => {
        this.btnExport.textContent = original;
      }, 2200);
    });

    window.addEventListener("keydown", (e) => {
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) {
        return;
      }
      if (e.code === "Space") {
        e.preventDefault();
        this.setPlaying(!this.playing);
      } else if (e.key === "r" || e.key === "R") {
        this.sim.reset();
        this.sim.stepFrame();
        this.renderCurrentFrame();
        this.setPlaying(true);
      }
    });

    window.addEventListener("resize", () => {
      const { width, height } = getPreviewResolution(this.config.aspect, this.viewportFrame);
      this.glEngine.resize(width, height);
      this.hudRenderer.resize(width, height);
      this.renderCurrentFrame();
    });
  }

  private exposeAutomationHook(): void {
    window.__COMMIT_CINEMA__ = {
      seekToFrame: (frame: number) => {
        this.setPlaying(false);
        this.sim.seekToFrame(frame);
        this.renderCurrentFrame();
      },
      setAspect: (aspect: AspectRatio) => this.applyAspect(aspect),
      setTheme: (theme: CinemaTheme) => this.applyTheme(theme),
      setPlaying: (playing: boolean) => this.setPlaying(playing),
      compositeFrameTo: (targetCtx: CanvasRenderingContext2D) => {
        targetCtx.drawImage(this.glCanvas, 0, 0);
        targetCtx.drawImage(this.hudCanvas, 0, 0);
      },
      getState: () => {
        const snap = this.sim.getSnapshot();
        return {
          frame: snap.frame,
          totalFrames: this.sim.totalFrames,
          fps: this.measuredFps,
          aspect: this.config.aspect,
          theme: this.config.theme,
          activeFiles: snap.activeFiles,
          cumHuman: snap.cumHuman,
          cumAi: snap.cumAi,
          beams: this.sim.beams.length,
        };
      },
    };
  }

  private loop(now: number): void {
    const rawDeltaSec = Math.min(0.1, Math.max(0, (now - this.lastRafTime) / 1000));
    this.lastRafTime = now;

    if (this.playing && !this.isScrubbing) {
      this.accumulator += rawDeltaSec * this.speed;
      // Fixed-timestep stepping guarantees exact parity between live preview and 60fps export.
      let steps = 0;
      while (this.accumulator >= FIXED_DT && steps < 4) {
        if (this.sim.currentFrame >= this.sim.totalFrames) {
          this.sim.reset();
        }
        this.sim.stepFrame();
        this.accumulator -= FIXED_DT;
        steps++;
      }
      if (steps > 0) {
        this.renderCurrentFrame();
      }
    }

    this.fpsFrameCount++;
    const fpsElapsed = now - this.fpsSampleStart;
    if (fpsElapsed >= 400) {
      this.measuredFps = Math.round((this.fpsFrameCount * 1000) / fpsElapsed);
      this.fpsReadout.textContent = `${this.measuredFps} fps`;
      this.fpsFrameCount = 0;
      this.fpsSampleStart = now;
    }

    this.rafId = requestAnimationFrame((t) => this.loop(t));
  }

  private renderCurrentFrame(): void {
    const snap = this.sim.getSnapshot();
    this.glEngine.render(this.sim);
    this.hudRenderer.render(snap, {
      repoName: this.timeline.meta.repoName,
      aspect: this.config.aspect,
      theme: this.config.theme,
      noWatermark: this.config.noWatermark,
      activityBins: this.timeline.activityBins ?? [],
      storyEvents: this.timeline.storyEvents ?? [],
      totalFrames: this.timeline.meta.totalFrames,
    });

    if (!this.isScrubbing) {
      this.scrubber.value = String(snap.frame);
    }
    const dur = this.timeline.meta.durationSec.toFixed(1);
    const cur = snap.timeSec.toFixed(1).padStart(4, "0");
    this.timeReadout.textContent = `${cur}s / ${dur}s`;
  }

  dispose(): void {
    cancelAnimationFrame(this.rafId);
    this.glEngine?.dispose();
  }
}

const app = new CinemaApp();
void app.init();
