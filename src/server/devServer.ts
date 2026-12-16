import { spawn } from "node:child_process";
import { createReadStream, createWriteStream, existsSync, mkdirSync, statSync } from "node:fs";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { basename, dirname, extname, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import type { CinemaViewConfig, TimelineApiResponse, TimelinePayload } from "../types.js";

const MAX_EXPORT_BYTES = 512 * 1024 * 1024; // 512 MB safety cap for local video upload.
const PAGE_CLOSE_GRACE_MS = 1500;

const MIME_TYPES: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".ico": "image/x-icon",
  ".wasm": "application/wasm",
  ".mp4": "video/mp4",
  ".webm": "video/webm",
};

export interface DevServerOptions {
  timeline: TimelinePayload;
  viewConfig: Omit<
    CinemaViewConfig,
    "serverExportEnabled" | "serverExportFilename" | "serverExportFormat"
  >;
  /** Optional static client asset root; defaults to dist/client next to compiled server. */
  staticDir?: string;
  /** Optional explicit port (defaults to 0 = OS-assigned ephemeral port). */
  port?: number;
  /** Locked destination path for POST /api/export when CLI receives --export. */
  exportPath?: string;
  /** Automatically close server shortly after the browser tab sends POST /api/shutdown (default true). */
  autoShutdownOnClose?: boolean;
  onExportProgress?: (info: { phase: string; frame: number; totalFrames: number; percent: number }) => void;
  onExportSaved?: (info: { path: string; bytes: number; codec?: string; format?: string }) => void;
  onExportError?: (message: string) => void;
  onAutoShutdown?: () => void;
}

export interface RunningDevServer {
  url: string;
  host: "127.0.0.1";
  port: number;
  server: Server;
  close: () => Promise<void>;
}

export function resolveDefaultStaticDir(): string {
  const fromCompiled = fileURLToPath(new URL("../client", import.meta.url));
  if (existsSync(resolve(fromCompiled, "index.html"))) {
    return fromCompiled;
  }
  const fromRepoRoot = resolve(dirname(fileURLToPath(import.meta.url)), "../../dist/client");
  return fromRepoRoot;
}

function sendJson(res: ServerResponse, statusCode: number, body: unknown): void {
  const buf = Buffer.from(JSON.stringify(body), "utf8");
  res.writeHead(statusCode, {
    "Content-Type": "application/json; charset=utf-8",
    "Content-Length": buf.length,
    "Cache-Control": "no-store",
  });
  res.end(buf);
}

function safeResolveStaticFile(staticRoot: string, urlPathname: string): string | null {
  let decoded: string;
  try {
    decoded = decodeURIComponent(urlPathname);
  } catch {
    return null;
  }
  if (decoded.includes("\0")) return null;

  const rel = decoded === "/" ? "index.html" : decoded.replace(/^\/+/, "");
  const rootAbs = resolve(staticRoot);
  const candidate = resolve(rootAbs, rel);

  // Prevent directory traversal outside staticRoot.
  const rootPrefix = rootAbs.endsWith(sep) ? rootAbs : `${rootAbs}${sep}`;
  if (candidate !== rootAbs && !candidate.startsWith(rootPrefix)) {
    return null;
  }

  return candidate;
}

function inferServerExportFormat(filePath: string): "mp4" | "webm" | "gif" | "png" {
  const ext = extname(filePath).toLowerCase();
  if (ext === ".webm") return "webm";
  if (ext === ".gif") return "gif";
  if (ext === ".png") return "png";
  return "mp4";
}

function readSmallJsonBody(req: IncomingMessage, maxBytes = 64 * 1024): Promise<Record<string, unknown>> {
  return new Promise((resolveBody, rejectBody) => {
    const chunks: Buffer[] = [];
    let total = 0;
    req.on("data", (chunk: Buffer) => {
      total += chunk.length;
      if (total > maxBytes) {
        req.destroy();
        rejectBody(new Error("Payload too large"));
        return;
      }
      chunks.push(chunk);
    });
    req.on("error", rejectBody);
    req.on("end", () => {
      try {
        const text = Buffer.concat(chunks).toString("utf8");
        resolveBody(text ? (JSON.parse(text) as Record<string, unknown>) : {});
      } catch (err) {
        rejectBody(err);
      }
    });
  });
}

function handleExportUpload(
  req: IncomingMessage,
  res: ServerResponse,
  exportPath: string,
  onExportSaved?: (info: { path: string; bytes: number; codec?: string; format?: string }) => void,
): void {
  const contentLength = Number(req.headers["content-length"] ?? "0");
  if (Number.isFinite(contentLength) && contentLength > MAX_EXPORT_BYTES) {
    sendJson(res, 413, { error: "Export payload exceeds 512MB limit" });
    req.resume();
    return;
  }

  const codecHeader = typeof req.headers["x-export-codec"] === "string" ? req.headers["x-export-codec"] : undefined;
  const formatHeader = typeof req.headers["x-export-format"] === "string" ? req.headers["x-export-format"] : undefined;

  mkdirSync(dirname(exportPath), { recursive: true });
  const ws = createWriteStream(exportPath);
  let bytesWritten = 0;
  let aborted = false;

  const fail = (status: number, message: string): void => {
    if (aborted) return;
    aborted = true;
    ws.destroy();
    if (!res.headersSent) {
      sendJson(res, status, { error: message });
    }
  };

  req.on("data", (chunk: Buffer) => {
    if (aborted) return;
    bytesWritten += chunk.length;
    if (bytesWritten > MAX_EXPORT_BYTES) {
      fail(413, "Export payload exceeds 512MB limit");
      req.destroy();
      return;
    }
    if (!ws.write(chunk)) {
      req.pause();
      ws.once("drain", () => {
        if (!aborted) req.resume();
      });
    }
  });

  req.on("error", (err) => fail(500, err.message));
  ws.on("error", (err) => fail(500, err.message));

  req.on("end", () => {
    if (aborted) return;
    ws.end(() => {
      if (aborted) return;
      onExportSaved?.({
        path: exportPath,
        bytes: bytesWritten,
        codec: codecHeader,
        format: formatHeader,
      });
      sendJson(res, 200, { ok: true, path: exportPath, bytes: bytesWritten });
    });
  });
}

export async function startDevServer(options: DevServerOptions): Promise<RunningDevServer> {
  const staticDir = resolve(options.staticDir ?? resolveDefaultStaticDir());
  const exportPath = options.exportPath ? resolve(options.exportPath) : undefined;
  const autoShutdownOnClose = options.autoShutdownOnClose ?? true;

  const payloadObj: TimelineApiResponse = {
    config: {
      ...options.viewConfig,
      serverExportEnabled: Boolean(exportPath),
      ...(exportPath
        ? {
            serverExportFilename: basename(exportPath),
            serverExportFormat: inferServerExportFormat(exportPath),
          }
        : {}),
    },
    timeline: options.timeline,
  };
  const timelineJsonBuf = Buffer.from(JSON.stringify(payloadObj), "utf8");

  let shutdownTimer: NodeJS.Timeout | null = null;
  let closed = false;

  const cancelPendingShutdown = (): void => {
    if (shutdownTimer) {
      clearTimeout(shutdownTimer);
      shutdownTimer = null;
    }
  };

  const server = createServer((req, res) => {
    const method = req.method ?? "GET";
    const parsedUrl = new URL(req.url ?? "/", "http://127.0.0.1");
    const pathname = parsedUrl.pathname;

    // Any normal page/API request cancels a pending browser-unload shutdown (e.g. F5 refresh).
    if (pathname !== "/api/shutdown") {
      cancelPendingShutdown();
    }

    if (method === "GET" && (pathname === "/api/timeline" || pathname === "/api/timeline.json")) {
      res.writeHead(200, {
        "Content-Type": "application/json; charset=utf-8",
        "Content-Length": timelineJsonBuf.length,
        "Cache-Control": "no-store",
      });
      res.end(timelineJsonBuf);
      return;
    }

    if (method === "POST" && pathname === "/api/export") {
      if (!exportPath) {
        sendJson(res, 403, { error: "Server export is disabled (start CLI with --export <file>)" });
        req.resume();
        return;
      }
      handleExportUpload(req, res, exportPath, options.onExportSaved);
      return;
    }

    if (method === "POST" && pathname === "/api/export-progress") {
      void readSmallJsonBody(req)
        .then((body) => {
          options.onExportProgress?.({
            phase: typeof body.phase === "string" ? body.phase : "encoding",
            frame: Number(body.frame) || 0,
            totalFrames: Number(body.totalFrames) || 0,
            percent: Number(body.percent) || 0,
          });
          sendJson(res, 200, { ok: true });
        })
        .catch(() => sendJson(res, 400, { error: "Invalid progress payload" }));
      return;
    }

    if (method === "POST" && pathname === "/api/export-error") {
      void readSmallJsonBody(req)
        .then((body) => {
          const msg = typeof body.error === "string" ? body.error : "Unknown browser export error";
          options.onExportError?.(msg);
          sendJson(res, 200, { ok: true });
        })
        .catch(() => sendJson(res, 400, { error: "Invalid error payload" }));
      return;
    }

    if (method === "POST" && pathname === "/api/shutdown") {
      req.resume();
      sendJson(res, 200, { ok: true });
      if (autoShutdownOnClose && !closed) {
        cancelPendingShutdown();
        shutdownTimer = setTimeout(() => {
          void closeServer().then(() => options.onAutoShutdown?.());
        }, PAGE_CLOSE_GRACE_MS);
        shutdownTimer.unref();
      }
      return;
    }

    if (method !== "GET" && method !== "HEAD") {
      sendJson(res, 405, { error: "Method Not Allowed" });
      return;
    }

    const filePath = safeResolveStaticFile(staticDir, pathname);
    if (!filePath) {
      sendJson(res, 403, { error: "Forbidden" });
      return;
    }

    if (!existsSync(filePath)) {
      sendJson(res, 404, { error: "Not Found" });
      return;
    }

    const stats = statSync(filePath);
    if (!stats.isFile()) {
      sendJson(res, 404, { error: "Not Found" });
      return;
    }

    const contentType = MIME_TYPES[extname(filePath).toLowerCase()] ?? "application/octet-stream";
    res.writeHead(200, {
      "Content-Type": contentType,
      "Content-Length": stats.size,
      "Cache-Control": "no-store",
    });

    if (method === "HEAD") {
      res.end();
      return;
    }

    createReadStream(filePath).pipe(res);
  });

  const closeServer = (): Promise<void> => {
    if (closed) return Promise.resolve();
    closed = true;
    cancelPendingShutdown();
    return new Promise((resolveClose) => {
      server.close(() => resolveClose());
      // Drop keep-alive sockets immediately so Ctrl+C / browser close exits cleanly with zero hanging handles.
      server.closeAllConnections();
    });
  };

  await new Promise<void>((resolveListen, rejectListen) => {
    server.once("error", rejectListen);
    server.listen(options.port ?? 0, "127.0.0.1", () => {
      server.off("error", rejectListen);
      resolveListen();
    });
  });

  const addr = server.address() as AddressInfo;
  return {
    url: `http://127.0.0.1:${addr.port}`,
    host: "127.0.0.1",
    port: addr.port,
    server,
    close: closeServer,
  };
}

/**
 * Open a localhost preview URL in the OS default browser using argument arrays (zero shell interpolation).
 */
export function openInBrowser(url: string): boolean {
  try {
    let command: string;
    let args: string[];

    if (process.platform === "win32") {
      command = "rundll32";
      args = ["url.dll,FileProtocolHandler", url];
    } else if (process.platform === "darwin") {
      command = "open";
      args = [url];
    } else {
      command = "xdg-open";
      args = [url];
    }

    const child = spawn(command, args, {
      detached: true,
      stdio: "ignore",
      windowsHide: true,
    });
    child.unref();
    return true;
  } catch {
    return false;
  }
}
