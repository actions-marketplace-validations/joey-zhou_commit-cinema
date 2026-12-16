import { GIFEncoder, applyPalette, quantize } from "gifenc";
import { ArrayBufferTarget as Mp4BufferTarget, Muxer as Mp4Muxer } from "mp4-muxer";
import { ArrayBufferTarget as WebmBufferTarget, Muxer as WebmMuxer } from "webm-muxer";
import { CinemaHudRenderer } from "../renderer/hud.js";
import { CinemaSimulation } from "../renderer/layout.js";
import { WebGLCinemaEngine } from "../renderer/webglEngine.js";
import type { AspectRatio, CinemaTheme, TimelinePayload } from "../types.js";
import { exportSummaryPosterPng } from "./posterExporter.js";

export type ExportFormat = "mp4" | "webm" | "gif" | "png";

export interface ExportDimensions {
  width: number;
  height: number;
}

export interface ExportProgress {
  phase: "preparing" | "encoding" | "muxing" | "done";
  frame: number;
  totalFrames: number;
  percent: number;
}

export interface ExportVideoOptions {
  timeline: TimelinePayload;
  aspect: AspectRatio;
  theme: CinemaTheme;
  noWatermark: boolean;
  format: ExportFormat;
  /** Optional override width/height (rounded to even integers for H.264/VP9 compatibility). */
  width?: number;
  height?: number;
  /** Target video bitrate in bps for MP4/WebM (default 10 Mbps for 1080p60). */
  bitrate?: number;
  /** GIF frame rate when format === "gif" (default 15fps for crisp <8MB README showcase loops). */
  gifFps?: number;
  signal?: AbortSignal;
  onProgress?: (progress: ExportProgress) => void;
}

export interface ExportVideoResult {
  format: ExportFormat;
  mimeType: string;
  extension: string;
  codec: string;
  width: number;
  height: number;
  fps: number;
  totalFrames: number;
  buffer: ArrayBuffer;
  elapsedMs: number;
}

export interface ResolvedCodecConfig {
  format: "mp4" | "webm";
  muxerCodec: "avc" | "vp9" | "V_VP9" | "V_VP8";
  encoderConfig: VideoEncoderConfig;
}

const DEFAULT_VIDEO_BITRATE = 10_000_000; // 10 Mbps for crisp 1080p60 dark-cinema gradients.
const MAX_ENCODE_QUEUE_SIZE = 8;

export function inferExportFormat(filename?: string): ExportFormat {
  if (!filename) return "mp4";
  const lower = filename.trim().toLowerCase();
  if (lower.endsWith(".webm")) return "webm";
  if (lower.endsWith(".gif")) return "gif";
  if (lower.endsWith(".png")) return "png";
  return "mp4";
}

function toEvenDimension(value: number): number {
  const clamped = Math.max(64, Math.round(value));
  return clamped % 2 === 0 ? clamped : clamped + 1;
}

/**
 * Resolve even-aligned export pixel dimensions for 16:9 and 9:16 across video & GIF targets.
 */
export function getExportDimensions(
  aspect: AspectRatio,
  format: ExportFormat,
  override?: { width?: number; height?: number },
): ExportDimensions {
  if (override?.width && override?.height) {
    return {
      width: toEvenDimension(override.width),
      height: toEvenDimension(override.height),
    };
  }
  if (format === "gif") {
    // 680x382 keeps 12-15s dark-cinema loops sharp while staying under GitHub's 5MB Camo proxy limit.
    return aspect === "9:16" ? { width: 382, height: 680 } : { width: 680, height: 382 };
  }
  if (format === "png") {
    return aspect === "9:16" ? { width: 1080, height: 1920 } : { width: 1600, height: 900 };
  }
  return aspect === "9:16" ? { width: 1080, height: 1920 } : { width: 1920, height: 1080 };
}

export function computeFrameTimestampUs(frameIndex: number, fps: number): number {
  return Math.round((frameIndex * 1_000_000) / fps);
}

/**
 * Build candidate WebCodecs VideoEncoderConfig entries in preference order (H.264 High -> Main -> Baseline -> VP9 -> VP8).
 */
export function buildCodecCandidates(
  requestedFormat: "mp4" | "webm",
  width: number,
  height: number,
  fps: number,
  bitrate: number,
): ResolvedCodecConfig[] {
  const mp4Candidates: ResolvedCodecConfig[] = [
    {
      format: "mp4",
      muxerCodec: "avc",
      encoderConfig: {
        codec: "avc1.640028",
        width,
        height,
        bitrate,
        framerate: fps,
        hardwareAcceleration: "prefer-hardware",
        avc: { format: "avc" },
      },
    },
    {
      format: "mp4",
      muxerCodec: "avc",
      encoderConfig: {
        codec: "avc1.640028",
        width,
        height,
        bitrate,
        framerate: fps,
        avc: { format: "avc" },
      },
    },
    {
      format: "mp4",
      muxerCodec: "avc",
      encoderConfig: {
        codec: "avc1.4d002a",
        width,
        height,
        bitrate,
        framerate: fps,
        avc: { format: "avc" },
      },
    },
    {
      format: "mp4",
      muxerCodec: "avc",
      encoderConfig: {
        codec: "avc1.42002a",
        width,
        height,
        bitrate,
        framerate: fps,
        avc: { format: "avc" },
      },
    },
  ];

  const webmCandidates: ResolvedCodecConfig[] = [
    {
      format: "webm",
      muxerCodec: "V_VP9",
      encoderConfig: {
        codec: "vp09.00.41.08",
        width,
        height,
        bitrate,
        framerate: fps,
        hardwareAcceleration: "prefer-hardware",
      },
    },
    {
      format: "webm",
      muxerCodec: "V_VP9",
      encoderConfig: {
        codec: "vp09.00.41.08",
        width,
        height,
        bitrate,
        framerate: fps,
      },
    },
    {
      format: "webm",
      muxerCodec: "V_VP8",
      encoderConfig: {
        codec: "vp8",
        width,
        height,
        bitrate,
        framerate: fps,
      },
    },
  ];

  return requestedFormat === "webm"
    ? [...webmCandidates, ...mp4Candidates]
    : [...mp4Candidates, ...webmCandidates];
}

export async function negotiateEncoderConfig(
  requestedFormat: "mp4" | "webm",
  width: number,
  height: number,
  fps: number,
  bitrate: number,
  isConfigSupported: (config: VideoEncoderConfig) => Promise<{ supported?: boolean }>,
): Promise<ResolvedCodecConfig> {
  const candidates = buildCodecCandidates(requestedFormat, width, height, fps, bitrate);
  for (const cand of candidates) {
    try {
      const support = await isConfigSupported(cand.encoderConfig);
      if (support.supported) {
        return cand;
      }
    } catch {
      // Try next codec candidate.
    }
  }
  throw new Error(
    `No supported WebCodecs video encoder found for ${width}x${height}@${fps}fps (${requestedFormat}).`,
  );
}

function yieldFrame(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 0));
}

function createOffscreenRenderRig(
  width: number,
  height: number,
  theme: CinemaTheme,
): {
  glCanvas: HTMLCanvasElement;
  hudCanvas: HTMLCanvasElement;
  compositeCanvas: HTMLCanvasElement;
  compositeCtx: CanvasRenderingContext2D;
  glEngine: WebGLCinemaEngine;
  hudRenderer: CinemaHudRenderer;
  dispose: () => void;
} {
  const glCanvas = document.createElement("canvas");
  glCanvas.width = width;
  glCanvas.height = height;

  const hudCanvas = document.createElement("canvas");
  hudCanvas.width = width;
  hudCanvas.height = height;

  const compositeCanvas = document.createElement("canvas");
  compositeCanvas.width = width;
  compositeCanvas.height = height;

  const compositeCtx = compositeCanvas.getContext("2d", { willReadFrequently: true });
  if (!compositeCtx) {
    throw new Error("Failed to acquire 2D canvas context for offscreen frame compositing.");
  }

  const glEngine = new WebGLCinemaEngine(glCanvas, theme);
  glEngine.resize(width, height);
  const hudRenderer = new CinemaHudRenderer(hudCanvas);
  hudRenderer.resize(width, height);

  return {
    glCanvas,
    hudCanvas,
    compositeCanvas,
    compositeCtx,
    glEngine,
    hudRenderer,
    dispose: () => {
      glEngine.dispose();
    },
  };
}

/**
 * Export a deterministic frame-accurate 60fps MP4 (H.264) or WebM (VP9/VP8) via WebCodecs — zero FFmpeg.
 */
async function exportWithWebCodecs(options: ExportVideoOptions): Promise<ExportVideoResult> {
  if (typeof VideoEncoder === "undefined" || typeof VideoFrame === "undefined") {
    throw new Error(
      "WebCodecs API (VideoEncoder/VideoFrame) is unavailable in this browser. Use Chromium 94+, Chrome, or Edge.",
    );
  }

  const t0 = performance.now();
  const fps = options.timeline.meta.fps || 60;
  const totalFrames = options.timeline.meta.totalFrames;
  const requestedFormat = options.format === "webm" ? "webm" : "mp4";
  const { width, height } = getExportDimensions(options.aspect, requestedFormat, {
    width: options.width,
    height: options.height,
  });
  const bitrate = options.bitrate ?? DEFAULT_VIDEO_BITRATE;

  options.onProgress?.({ phase: "preparing", frame: 0, totalFrames, percent: 0 });

  const resolved = await negotiateEncoderConfig(
    requestedFormat,
    width,
    height,
    fps,
    bitrate,
    (cfg) => VideoEncoder.isConfigSupported(cfg),
  );

  const mp4Target = resolved.format === "mp4" ? new Mp4BufferTarget() : null;
  const webmTarget = resolved.format === "webm" ? new WebmBufferTarget() : null;

  const mp4Muxer = mp4Target
    ? new Mp4Muxer({
        target: mp4Target,
        video: {
          codec: resolved.muxerCodec === "vp9" ? "vp9" : "avc",
          width,
          height,
          frameRate: fps,
        },
        fastStart: "in-memory",
      })
    : null;

  const webmMuxer = webmTarget
    ? new WebmMuxer({
        target: webmTarget,
        video: {
          codec: resolved.muxerCodec === "V_VP8" ? "V_VP8" : "V_VP9",
          width,
          height,
          frameRate: fps,
        },
      })
    : null;

  let encoderError: Error | null = null;
  const encoder = new VideoEncoder({
    output: (chunk, meta) => {
      if (mp4Muxer) {
        mp4Muxer.addVideoChunk(chunk, meta);
      } else if (webmMuxer) {
        webmMuxer.addVideoChunk(chunk, meta);
      }
    },
    error: (err) => {
      encoderError = err instanceof Error ? err : new Error(String(err));
    },
  });

  encoder.configure(resolved.encoderConfig);

  const rig = createOffscreenRenderRig(width, height, options.theme);
  const sim = new CinemaSimulation(options.timeline, options.aspect);
  const hudOpts = {
    repoName: options.timeline.meta.repoName,
    aspect: options.aspect,
    theme: options.theme,
    noWatermark: options.noWatermark,
    activityBins: options.timeline.activityBins ?? [],
    storyEvents: options.timeline.storyEvents ?? [],
    totalFrames,
  };

  const frameDurationUs = Math.round(1_000_000 / fps);
  const keyFrameInterval = fps * 2;

  try {
    for (let f = 0; f < totalFrames; f++) {
      if (options.signal?.aborted) {
        throw new Error("Export cancelled");
      }
      if (encoderError) {
        throw encoderError;
      }

      // Backpressure guard keeps GPU/encoder memory bounded on slow integrated GPUs.
      while (encoder.encodeQueueSize > MAX_ENCODE_QUEUE_SIZE) {
        if (options.signal?.aborted) throw new Error("Export cancelled");
        if (encoderError) throw encoderError;
        await new Promise((r) => setTimeout(r, 8));
      }

      const snap = sim.stepFrame();
      rig.glEngine.render(sim);
      rig.hudRenderer.render(snap, hudOpts);

      rig.compositeCtx.drawImage(rig.glCanvas, 0, 0, width, height);
      rig.compositeCtx.drawImage(rig.hudCanvas, 0, 0, width, height);

      const frame = new VideoFrame(rig.compositeCanvas, {
        timestamp: computeFrameTimestampUs(f, fps),
        duration: frameDurationUs,
      });

      encoder.encode(frame, { keyFrame: f === 0 || f % keyFrameInterval === 0 });
      frame.close();

      if (f % 8 === 0 || f === totalFrames - 1) {
        options.onProgress?.({
          phase: "encoding",
          frame: f + 1,
          totalFrames,
          percent: Math.round(((f + 1) / totalFrames) * 94),
        });
        await yieldFrame();
      }
    }

    options.onProgress?.({
      phase: "muxing",
      frame: totalFrames,
      totalFrames,
      percent: 96,
    });

    await encoder.flush();
    if (encoderError) {
      throw encoderError;
    }
    encoder.close();

    let buffer: ArrayBuffer;
    if (mp4Muxer && mp4Target) {
      mp4Muxer.finalize();
      buffer = mp4Target.buffer;
    } else if (webmMuxer && webmTarget) {
      webmMuxer.finalize();
      buffer = webmTarget.buffer;
    } else {
      throw new Error("Muxer failed to produce output buffer.");
    }

    options.onProgress?.({
      phase: "done",
      frame: totalFrames,
      totalFrames,
      percent: 100,
    });

    const isMp4 = resolved.format === "mp4";
    return {
      format: resolved.format,
      mimeType: isMp4 ? "video/mp4" : "video/webm",
      extension: isMp4 ? "mp4" : "webm",
      codec: resolved.encoderConfig.codec,
      width,
      height,
      fps,
      totalFrames,
      buffer,
      elapsedMs: Number((performance.now() - t0).toFixed(1)),
    };
  } finally {
    if (encoder.state !== "closed") {
      try {
        encoder.close();
      } catch {
        // Ignore cleanup errors on aborted encoder.
      }
    }
    rig.dispose();
  }
}

/**
 * Pure-JS looping animated GIF exporter (zero FFmpeg) using a shared representative global palette
 * to prevent palette flicker and keep 15s dark-cinema README loops well under 8MB.
 */
async function exportAsLoopingGif(options: ExportVideoOptions): Promise<ExportVideoResult> {
  const t0 = performance.now();
  const simFps = options.timeline.meta.fps || 60;
  const totalSimFrames = options.timeline.meta.totalFrames;
  const gifFps = Math.max(8, Math.min(20, options.gifFps ?? 10));
  const stepStride = Math.max(1, Math.round(simFps / gifFps));
  const actualGifFps = simFps / stepStride;
  // GIF delay resolution is 10ms centiseconds.
  const delayMs = Math.max(20, Math.round(1000 / actualGifFps / 10) * 10);

  const { width, height } = getExportDimensions(options.aspect, "gif", {
    width: options.width,
    height: options.height,
  });

  const rig = createOffscreenRenderRig(width, height, options.theme);
  const hudOpts = {
    repoName: options.timeline.meta.repoName,
    aspect: options.aspect,
    theme: options.theme,
    noWatermark: options.noWatermark,
    activityBins: options.timeline.activityBins ?? [],
    storyEvents: options.timeline.storyEvents ?? [],
    totalFrames: totalSimFrames,
  };

  try {
    options.onProgress?.({ phase: "preparing", frame: 0, totalFrames: totalSimFrames, percent: 0 });

    // Pass 1: Build a shared 95-color palette (+1 reserved transparent index for lossless inter-frame delta compression).
    const sampleFractions = [0.02, 0.35, 0.68, 0.92];
    const sampleSim = new CinemaSimulation(options.timeline, options.aspect);
    const samplePixelStride = 4;
    const perSampleBytes = Math.ceil((width * height) / samplePixelStride) * 4;
    const combinedSamples = new Uint8Array(perSampleBytes * sampleFractions.length);
    let sampleOffset = 0;

    for (const frac of sampleFractions) {
      const target = Math.min(totalSimFrames - 1, Math.floor(frac * (totalSimFrames - 1)));
      const snap = sampleSim.seekToFrame(target);
      rig.glEngine.render(sampleSim);
      rig.hudRenderer.render(snap, hudOpts);
      rig.compositeCtx.drawImage(rig.glCanvas, 0, 0, width, height);
      rig.compositeCtx.drawImage(rig.hudCanvas, 0, 0, width, height);
      const rgba = rig.compositeCtx.getImageData(0, 0, width, height).data;
      for (let p = 0; p < rgba.length && sampleOffset + 3 < combinedSamples.length; p += samplePixelStride * 4) {
        combinedSamples[sampleOffset++] = rgba[p];
        combinedSamples[sampleOffset++] = rgba[p + 1];
        combinedSamples[sampleOffset++] = rgba[p + 2];
        combinedSamples[sampleOffset++] = 255;
      }
    }

    const colorPalette = quantize(combinedSamples.subarray(0, sampleOffset), 95, { format: "rgb565" });
    const transparentIndex = colorPalette.length;
    const globalPalette = [...colorPalette, [0, 0, 0]];

    // Pass 2: Encode sampled frames with inter-frame transparency delta (unchanged background collapses under LZW).
    const sim = new CinemaSimulation(options.timeline, options.aspect);
    const gif = GIFEncoder({ initialCapacity: 1024 * 1024 });
    const pixelCount = width * height;
    let prevIndexed: Uint8Array | null = null;
    const deltaIndexed = new Uint8Array(pixelCount);
    let encodedCount = 0;

    for (let f = 0; f < totalSimFrames; f++) {
      if (options.signal?.aborted) {
        throw new Error("Export cancelled");
      }
      const snap = sim.stepFrame();
      const shouldCapture = f % stepStride === 0 || f === totalSimFrames - 1;
      if (!shouldCapture) continue;

      rig.glEngine.render(sim);
      rig.hudRenderer.render(snap, hudOpts);
      rig.compositeCtx.drawImage(rig.glCanvas, 0, 0, width, height);
      rig.compositeCtx.drawImage(rig.hudCanvas, 0, 0, width, height);

      const rgba = rig.compositeCtx.getImageData(0, 0, width, height).data;
      const indexed = applyPalette(rgba, colorPalette, "rgb565");

      const isLast = f === totalSimFrames - 1;
      if (!prevIndexed) {
        gif.writeFrame(indexed, width, height, {
          palette: globalPalette,
          delay: isLast ? 900 : delayMs,
          repeat: 0,
          transparent: false,
          dispose: 1,
        });
        prevIndexed = new Uint8Array(indexed);
      } else {
        for (let i = 0; i < pixelCount; i++) {
          const val = indexed[i];
          if (val === prevIndexed[i]) {
            deltaIndexed[i] = transparentIndex;
          } else {
            deltaIndexed[i] = val;
            prevIndexed[i] = val;
          }
        }
        gif.writeFrame(deltaIndexed, width, height, {
          palette: null,
          delay: isLast ? 900 : delayMs,
          repeat: 0,
          transparent: true,
          transparentIndex,
          dispose: 1,
        });
      }
      encodedCount++;

      if (encodedCount % 6 === 0 || isLast) {
        options.onProgress?.({
          phase: "encoding",
          frame: f + 1,
          totalFrames: totalSimFrames,
          percent: Math.round(((f + 1) / totalSimFrames) * 96),
        });
        await yieldFrame();
      }
    }

    gif.finish();
    const bytes = gif.bytes();
    const arrayBuf = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;

    options.onProgress?.({
      phase: "done",
      frame: totalSimFrames,
      totalFrames: totalSimFrames,
      percent: 100,
    });

    return {
      format: "gif",
      mimeType: "image/gif",
      extension: "gif",
      codec: "gif89a-lzw",
      width,
      height,
      fps: actualGifFps,
      totalFrames: encodedCount,
      buffer: arrayBuf,
      elapsedMs: Number((performance.now() - t0).toFixed(1)),
    };
  } finally {
    rig.dispose();
  }
}

export async function exportTimelineVideo(options: ExportVideoOptions): Promise<ExportVideoResult> {
  if (options.format === "png") {
    const t0 = performance.now();
    options.onProgress?.({ phase: "preparing", frame: 0, totalFrames: 1, percent: 25 });
    const poster = await exportSummaryPosterPng({
      timeline: options.timeline,
      aspect: options.aspect,
      theme: options.theme,
      noWatermark: options.noWatermark,
    });
    options.onProgress?.({ phase: "done", frame: 1, totalFrames: 1, percent: 100 });
    return {
      format: "png",
      mimeType: "image/png",
      extension: "png",
      codec: "png",
      width: poster.width,
      height: poster.height,
      fps: 1,
      totalFrames: 1,
      buffer: poster.buffer,
      elapsedMs: Number((performance.now() - t0).toFixed(1)),
    };
  }
  if (options.format === "gif") {
    return exportAsLoopingGif(options);
  }
  return exportWithWebCodecs(options);
}
