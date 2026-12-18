import { spawn } from "node:child_process";
import { appendFileSync, existsSync, statSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const scriptDir = dirname(fileURLToPath(import.meta.url));
const actionRoot = process.env.GITHUB_ACTION_PATH
  ? resolve(process.env.GITHUB_ACTION_PATH)
  : resolve(scriptDir, "..");

function runCommand(command, args, cwd, capture = false) {
  return new Promise((resolveRun, rejectRun) => {
    const child = spawn(command, args, {
      cwd,
      stdio: capture ? ["ignore", "pipe", "pipe"] : "inherit",
      // Windows requires shell for .cmd shims (npm.cmd); Linux/macOS invoke binaries directly.
      shell: process.platform === "win32" && command.endsWith(".cmd"),
      windowsHide: true,
    });

    let stdout = "";
    let stderr = "";
    if (capture) {
      child.stdout?.on("data", (chunk) => {
        const text = chunk.toString("utf8");
        stdout += text;
        process.stdout.write(text);
      });
      child.stderr?.on("data", (chunk) => {
        const text = chunk.toString("utf8");
        stderr += text;
        process.stderr.write(text);
      });
    }

    child.on("error", rejectRun);
    child.on("close", (code) => {
      resolveRun({ code: code ?? 1, stdout, stderr });
    });
  });
}

function writeGitHubOutput(entries) {
  const outFile = process.env.GITHUB_OUTPUT;
  if (!outFile) return;
  const lines = Object.entries(entries).map(([key, value]) => `${key}=${String(value).replace(/\r?\n/g, " ")}`);
  appendFileSync(outFile, `${lines.join("\n")}\n`, "utf8");
}

function getInput(name, fallback = "") {
  const key = `INPUT_${name.toUpperCase().replace(/-/g, "_")}`;
  return (process.env[key] ?? fallback).trim();
}

async function ensureBuilt() {
  const cliPath = resolve(actionRoot, "dist", "cli.js");
  const clientHtml = resolve(actionRoot, "dist", "client", "index.html");
  if (existsSync(cliPath) && existsSync(clientHtml)) {
    return cliPath;
  }

  const npmCmd = process.platform === "win32" ? "npm.cmd" : "npm";
  console.log(`[commit-cinema-action] Installing and building commit-cinema in ${actionRoot}…`);
  const installRes = await runCommand(npmCmd, ["ci", "--no-audit", "--no-fund"], actionRoot);
  if (installRes.code !== 0) {
    throw new Error(`npm ci failed with exit code ${installRes.code}`);
  }
  const buildRes = await runCommand(npmCmd, ["run", "build"], actionRoot);
  if (buildRes.code !== 0) {
    throw new Error(`npm run build failed with exit code ${buildRes.code}`);
  }
  return cliPath;
}

async function main() {
  const cliPath = await ensureBuilt();

  const repoPath = resolve(getInput("path", "."));
  const outputPath = resolve(getInput("output", "commit-cinema-poster.png"));
  const aspect = getInput("aspect", "16:9");
  const duration = getInput("duration", "15");
  const theme = getInput("theme", "obsidian");
  const since = getInput("since");
  const until = getInput("until");
  const author = getInput("author");
  const branch = getInput("branch");
  const maxCommits = getInput("max-commits");
  const aiPatternRaw = getInput("ai-pattern");
  const noWatermark = getInput("no-watermark", "false").toLowerCase() === "true";
  const noRenames = getInput("no-renames", "false").toLowerCase() === "true";

  const cliArgs = [
    cliPath,
    repoPath,
    "--aspect",
    aspect,
    "--duration",
    duration,
    "--theme",
    theme,
    "--export",
    outputPath,
  ];

  if (since) cliArgs.push("--since", since);
  if (until) cliArgs.push("--until", until);
  if (author) cliArgs.push("--author", author);
  if (branch) cliArgs.push("--branch", branch);
  if (maxCommits) cliArgs.push("--max-commits", maxCommits);
  if (noWatermark) cliArgs.push("--no-watermark");
  if (noRenames) cliArgs.push("--no-renames");

  if (aiPatternRaw) {
    for (const line of aiPatternRaw.split(/\r?\n/)) {
      const pattern = line.trim();
      if (pattern) cliArgs.push("--ai-pattern", pattern);
    }
  }

  const runRes = await runCommand(process.execPath, cliArgs, process.cwd(), true);
  if (runRes.code !== 0) {
    throw new Error(`commit-cinema exited with code ${runRes.code}`);
  }

  if (!existsSync(outputPath) || statSync(outputPath).size === 0) {
    throw new Error(`Expected exported asset was not created or is empty: ${outputPath}`);
  }

  const attrMatch = /Attribution:\s+Human\s+(\d+)\s+\|\s+AI\s+(\d+)\s+\(([\d.]+)%/.exec(runRes.stdout);
  const humanCommits = attrMatch ? Number.parseInt(attrMatch[1], 10) : 0;
  const aiCommits = attrMatch ? Number.parseInt(attrMatch[2], 10) : 0;
  const aiRatio = attrMatch ? attrMatch[3] : "0.0";

  writeGitHubOutput({
    "output-path": outputPath,
    commits: humanCommits + aiCommits,
    "ai-commits": aiCommits,
    "ai-ratio": `${aiRatio}%`,
  });
}

main().catch((err) => {
  console.error(`[commit-cinema-action] ${err instanceof Error ? err.message : String(err)}`);
  process.exit(1);
});
