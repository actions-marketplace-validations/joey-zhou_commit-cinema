import { spawn, type ChildProcess } from "node:child_process";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

export interface BrowserProbeOptions {
  platform?: NodeJS.Platform;
  env?: NodeJS.ProcessEnv;
  exists?: (path: string) => boolean;
}

/**
 * Candidate local Chromium/Chrome/Edge installation paths across Windows, macOS, and Linux.
 */
export function getChromiumCandidatePaths(
  platform: NodeJS.Platform = process.platform,
  env: NodeJS.ProcessEnv = process.env,
): string[] {
  const candidates: string[] = [];

  const envOverride = env.COMMIT_CINEMA_BROWSER || env.CHROME_PATH;
  if (envOverride) {
    candidates.push(envOverride);
  }

  if (platform === "win32") {
    const pf = env.ProgramFiles || "C:\\Program Files";
    const pf86 = env["ProgramFiles(x86)"] || "C:\\Program Files (x86)";
    const localApp = env.LOCALAPPDATA || "";
    candidates.push(
      join(pf, "Google", "Chrome", "Application", "chrome.exe"),
      join(pf86, "Google", "Chrome", "Application", "chrome.exe"),
      ...(localApp ? [join(localApp, "Google", "Chrome", "Application", "chrome.exe")] : []),
      join(pf, "Microsoft", "Edge", "Application", "msedge.exe"),
      join(pf86, "Microsoft", "Edge", "Application", "msedge.exe"),
      ...(localApp ? [join(localApp, "Microsoft", "Edge", "Application", "msedge.exe")] : []),
    );
  } else if (platform === "darwin") {
    candidates.push(
      "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
      "/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge",
      "/Applications/Chromium.app/Contents/MacOS/Chromium",
      "/Applications/Brave Browser.app/Contents/MacOS/Brave Browser",
    );
  } else {
    candidates.push(
      "/usr/bin/google-chrome",
      "/usr/bin/google-chrome-stable",
      "/usr/bin/chromium",
      "/usr/bin/chromium-browser",
      "/usr/bin/microsoft-edge",
      "/snap/bin/chromium",
    );
  }

  return candidates;
}

export function findLocalChromiumBrowser(options: BrowserProbeOptions = {}): string | null {
  const platform = options.platform ?? process.platform;
  const env = options.env ?? process.env;
  const exists = options.exists ?? existsSync;

  for (const candidate of getChromiumCandidatePaths(platform, env)) {
    if (candidate && exists(candidate)) {
      return candidate;
    }
  }
  return null;
}

export interface HeadlessSession {
  child: ChildProcess;
  browserPath: string;
  getStderrTail: () => string;
  cleanup: () => Promise<void>;
}

/**
 * Launch an isolated headless Chrome/Edge session targeting the local loopback export URL.
 * Uses a disposable temporary profile directory so the user's open browser is never affected.
 */
export function launchHeadlessExportBrowser(
  browserPath: string,
  targetUrl: string,
): HeadlessSession {
  const profileDir = mkdtempSync(join(tmpdir(), "commit-cinema-chrome-"));
  const needsNoSandbox =
    process.platform === "linux" &&
    (process.env.CI === "true" ||
      process.env.GITHUB_ACTIONS === "true" ||
      process.env.COMMIT_CINEMA_NO_SANDBOX === "1" ||
      (typeof process.getuid === "function" && process.getuid() === 0));

  const args = [
    "--headless=new",
    "--no-first-run",
    "--no-default-browser-check",
    "--disable-background-timer-throttling",
    "--disable-renderer-backgrounding",
    "--disable-backgrounding-occluded-windows",
    "--disable-dev-shm-usage",
    "--autoplay-policy=no-user-gesture-required",
    "--enable-webgl",
    "--ignore-gpu-blocklist",
    // Allow software SwiftShader WebGL2 fallback on GPU-less Linux CI runners (Chrome 130+).
    "--enable-unsafe-swiftshader",
    ...(needsNoSandbox ? ["--no-sandbox"] : []),
    "--window-size=1280,720",
    `--user-data-dir=${profileDir}`,
    targetUrl,
  ];

  const child = spawn(browserPath, args, {
    stdio: ["ignore", "ignore", "pipe"],
    windowsHide: true,
  });

  // Retain only a small stderr ring tail so pipe never stalls while still surfacing CI crash details.
  let stderrTail = "";
  child.stderr?.on("data", (chunk: Buffer) => {
    stderrTail = (stderrTail + chunk.toString("utf8")).slice(-2048);
  });

  let cleaned = false;
  const cleanup = async (): Promise<void> => {
    if (cleaned) return;
    cleaned = true;

    if (child.exitCode === null && !child.killed) {
      await new Promise<void>((resolveExit) => {
        const timer = setTimeout(() => {
          try {
            child.kill("SIGKILL");
          } catch {
            // Ignore already-dead process.
          }
          resolveExit();
        }, 2500);
        timer.unref();

        child.once("close", () => {
          clearTimeout(timer);
          resolveExit();
        });

        try {
          child.kill();
        } catch {
          clearTimeout(timer);
          resolveExit();
        }
      });
    }

    // Small delay on Windows lets Chromium release profile file handles before removing tmpdir.
    for (let attempt = 0; attempt < 4; attempt++) {
      try {
        rmSync(profileDir, { recursive: true, force: true });
        break;
      } catch {
        await new Promise((r) => setTimeout(r, 120));
      }
    }
  };

  return { child, browserPath, getStderrTail: () => stderrTail.trim(), cleanup };
}
