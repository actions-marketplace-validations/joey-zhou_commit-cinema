import { describe, expect, it } from "vitest";
import {
  computeFrameTimestampUs,
  getExportDimensions,
  inferExportFormat,
  negotiateEncoderConfig,
} from "../src/export/webcodecsExporter.js";
import { findLocalChromiumBrowser } from "../src/server/headlessExport.js";

describe("Zero-FFmpeg Exporter & Headless Browser Discovery", () => {
  it("infers export formats and enforces even pixel dimensions for H.264/VP9 compatibility", () => {
    expect(inferExportFormat("demo.mp4")).toBe("mp4");
    expect(inferExportFormat("REEL.WEBM")).toBe("webm");
    expect(inferExportFormat("./docs/assets/demo.gif")).toBe("gif");
    expect(inferExportFormat("./recap-poster.png")).toBe("png");
    expect(inferExportFormat(undefined)).toBe("mp4");

    expect(getExportDimensions("16:9", "mp4")).toEqual({ width: 1920, height: 1080 });
    expect(getExportDimensions("9:16", "mp4")).toEqual({ width: 1080, height: 1920 });
    expect(getExportDimensions("16:9", "gif")).toEqual({ width: 680, height: 382 });
    expect(getExportDimensions("9:16", "gif")).toEqual({ width: 382, height: 680 });
    expect(getExportDimensions("16:9", "png")).toEqual({ width: 1600, height: 900 });
    expect(getExportDimensions("9:16", "png")).toEqual({ width: 1080, height: 1920 });

    // Odd custom dimensions must round up to even integers required by YUV420 encoders.
    expect(getExportDimensions("16:9", "mp4", { width: 1281, height: 721 })).toEqual({
      width: 1282,
      height: 722,
    });

    // Deterministic 60fps microsecond timestamps across a 15s (900-frame) video.
    expect(computeFrameTimestampUs(0, 60)).toBe(0);
    expect(computeFrameTimestampUs(60, 60)).toBe(1_000_000);
    expect(computeFrameTimestampUs(900, 60)).toBe(15_000_000);
  });

  it("negotiates WebCodecs encoder profiles with graceful fallback from H.264 to VP9", async () => {
    const hwPreferred = await negotiateEncoderConfig(
      "mp4",
      1920,
      1080,
      60,
      10_000_000,
      async (cfg) => ({ supported: cfg.codec === "avc1.640028" && cfg.hardwareAcceleration === "prefer-hardware" }),
    );
    expect(hwPreferred.format).toBe("mp4");
    expect(hwPreferred.muxerCodec).toBe("avc");
    expect(hwPreferred.encoderConfig.codec).toBe("avc1.640028");

    // When H.264 is unavailable (e.g. open-source Chromium without proprietary codecs), fallback to VP9 WebM.
    const vp9Fallback = await negotiateEncoderConfig(
      "mp4",
      1920,
      1080,
      60,
      10_000_000,
      async (cfg) => ({ supported: cfg.codec.startsWith("vp09") }),
    );
    expect(vp9Fallback.format).toBe("webm");
    expect(vp9Fallback.muxerCodec).toBe("V_VP9");

    await expect(
      negotiateEncoderConfig("mp4", 1920, 1080, 60, 10_000_000, async () => ({ supported: false })),
    ).rejects.toThrow("No supported WebCodecs video encoder found");
  });

  it("discovers local Chromium/Chrome/Edge binaries across platforms and honors CHROME_PATH override", () => {
    const envHit = findLocalChromiumBrowser({
      platform: "linux",
      env: { CHROME_PATH: "/custom/bin/chromium" },
      exists: (p) => p === "/custom/bin/chromium",
    });
    expect(envHit).toBe("/custom/bin/chromium");

    const winEdgeHit = findLocalChromiumBrowser({
      platform: "win32",
      env: {
        ProgramFiles: "C:\\Program Files",
        "ProgramFiles(x86)": "C:\\Program Files (x86)",
      },
      exists: (p) => p.endsWith("msedge.exe"),
    });
    expect(winEdgeHit).toContain("msedge.exe");

    const missing = findLocalChromiumBrowser({
      platform: "darwin",
      env: {},
      exists: () => false,
    });
    expect(missing).toBeNull();
  });
});
